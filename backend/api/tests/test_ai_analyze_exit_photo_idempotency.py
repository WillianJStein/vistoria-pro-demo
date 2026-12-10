import json
import threading
from unittest.mock import patch, MagicMock
from django.test import TestCase, TransactionTestCase
from django.contrib.auth import get_user_model
User = get_user_model()
from rest_framework.test import APIClient
from rest_framework import status
import hashlib
from django.utils import timezone
from datetime import timedelta

from api.models import Tenant, Inspection, Section, InspectionItem, Photo, AIAnalysisLog, DeltaAnalysis, AIProcessingJob
from api.services.ai_job_runner import get_or_create_job, ZOMBIE_TTL_SECONDS

class AIJobsArchitectureTest(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name="Test Tenant")
        self.user = User.objects.create_user(username="testuser", password="password", tenant=self.tenant)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

        self.inspection = Inspection.objects.create(
            tenant=self.tenant,
            type='saida',
            status='em_andamento'
        )
        self.section = Section.objects.create(inspection=self.inspection, name="Sala")
        
        self.entry_inspection = Inspection.objects.create(tenant=self.tenant, type='entrada', status='concluida')
        self.entry_section = Section.objects.create(inspection=self.entry_inspection, name="Sala")
        self.entry_item = InspectionItem.objects.create(section=self.entry_section, name="Porta", entry_status="Bom")
        self.entry_photo = Photo.objects.create(
            item=self.entry_item,
            url="data:image/webp;base64,ENTRYB64",
            view_key="porta_frente",
            content_hash="entryhash"
        )

        self.exit_item = InspectionItem.objects.create(
            section=self.section,
            name="Porta",
            linked_entry_item=self.entry_item
        )

        self.base64_data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
        self.url = '/api/ai/analyze-exit-photo/'

    @patch('api.services.ai_job_runner.run_ai_job_background')
    def test_primeiro_request_cria_job(self, mock_run_bg):
        """primeiro request cria Job; processing retorna 202"""
        payload = {
            "exit_item_id": self.exit_item.id,
            "image": self.base64_data,
            "view_key": "porta_frente",
            "mime_type": "image/png"
        }

        response = self.client.post(self.url, payload, format='json')
        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED)
        
        jobs = AIProcessingJob.objects.all()
        self.assertEqual(jobs.count(), 2) # 1 individual, 1 delta
        
        ind_job = jobs.get(job_type='individual')
        self.assertEqual(ind_job.status, 'processing')
        
        # garante que a API de background foi chamada
        self.assertEqual(mock_run_bg.call_count, 2)

    @patch('api.services.ai_job_runner.run_ai_job_background')
    def test_segundo_request_concorrente_nao_cria_segundo_job(self, mock_run_bg):
        """segundo request concorrente não cria segundo Job"""
        payload = {
            "exit_item_id": self.exit_item.id,
            "image": self.base64_data,
            "view_key": "porta_frente",
            "mime_type": "image/png"
        }
        
        # Primeiro request
        self.client.post(self.url, payload, format='json')
        self.assertEqual(AIProcessingJob.objects.count(), 2)
        
        # Simulando segundo request concorrente (banco já possui os jobs em processing)
        response2 = self.client.post(self.url, payload, format='json')
        self.assertEqual(response2.status_code, status.HTTP_202_ACCEPTED)
        
        # Não criou jobs novos
        self.assertEqual(AIProcessingJob.objects.count(), 2)
        
        # mock_run_bg NÃO deve ter sido chamado novamente
        # 2 do primeiro request, 0 do segundo request (já iniciados)
        self.assertEqual(mock_run_bg.call_count, 2)

    def test_retry_de_failed_reutiliza_generation(self):
        """retry de failed reutiliza generation"""
        # Criar job failed
        photo = Photo.objects.create(item=self.exit_item, view_key="porta_frente", content_hash="hash")
        job = AIProcessingJob.objects.create(
            job_type='individual',
            idempotency_key=f"{photo.id}:v2:v1",
            generation=1,
            photo=photo,
            item=self.exit_item,
            inspection=self.inspection,
            status='failed',
            attempt_count=1
        )
        
        # Chama a função de criação
        job_ret, started = get_or_create_job(
            'individual', job.idempotency_key, 1, photo, self.exit_item, self.inspection, 'v2', 'v1'
        )
        
        self.assertTrue(started)
        self.assertEqual(job_ret.id, job.id) # Reutilizou
        self.assertEqual(job_ret.generation, 1) # Mesma generation
        self.assertEqual(job_ret.status, 'processing')
        self.assertEqual(job_ret.attempt_count, 2)

    def test_reanalise_manual_cria_generation_nova(self):
        """reanálise manual cria generation nova"""
        content_hash = hashlib.sha256(self.base64_data.encode('utf-8')).hexdigest()
        photo = Photo.objects.create(item=self.exit_item, view_key="porta_frente", content_hash=content_hash)
        # Job antigo completado
        AIProcessingJob.objects.create(
            job_type='individual',
            idempotency_key=f"{photo.id}:v2:v1",
            generation=1,
            photo=photo,
            item=self.exit_item,
            inspection=self.inspection,
            status='completed'
        )
        
        payload = {
            "exit_item_id": self.exit_item.id,
            "image": self.base64_data,
            "view_key": "porta_frente",
            "mime_type": "image/png",
            "reanalyze": True
        }
        
        with patch('api.services.ai_job_runner.run_ai_job_background'):
            response = self.client.post(self.url, payload, format='json')
            self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED)
            
            jobs = AIProcessingJob.objects.filter(job_type='individual')
            self.assertEqual(jobs.count(), 2)
            self.assertTrue(jobs.filter(generation=2).exists())


class AIZombieRecoveryTest(TransactionTestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name="Test Tenant")
        self.inspection = Inspection.objects.create(tenant=self.tenant, type='saida', status='em_andamento')
        self.section = Section.objects.create(inspection=self.inspection, name="Sala")
        self.exit_item = InspectionItem.objects.create(section=self.section, name="Porta")
        self.photo = Photo.objects.create(item=self.exit_item, view_key="porta_frente", content_hash="hash")
        
    def test_zombie_pode_ser_recuperado(self):
        """zombie pode ser recuperado uma única vez"""
        job = AIProcessingJob.objects.create(
            job_type='individual',
            idempotency_key=f"{self.photo.id}:v2:v1",
            generation=1,
            photo=self.photo,
            item=self.exit_item,
            inspection=self.inspection,
            status='processing',
            attempt_count=1
        )
        # Força o updated_at para estar fora do TTL
        expired_time = timezone.now() - timedelta(seconds=ZOMBIE_TTL_SECONDS + 10)
        AIProcessingJob.objects.filter(id=job.id).update(updated_at=expired_time)
        
        job_ret, started = get_or_create_job(
            'individual', job.idempotency_key, 1, self.photo, self.exit_item, self.inspection, 'v2', 'v1'
        )
        self.assertTrue(started)
        self.assertEqual(job_ret.attempt_count, 2)
        
        # Testar se tenta recuperar de novo logo em seguida (agora updated_at é recente)
        job_ret2, started2 = get_or_create_job(
            'individual', job.idempotency_key, 1, self.photo, self.exit_item, self.inspection, 'v2', 'v1'
        )
        self.assertFalse(started2) # Dois workers tentando: apenas um vence. O segundo vê update_at recente e não recupera.

class AIFetchJobStatusTest(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name="Test Tenant")
        self.user = User.objects.create_user(username="testuser", password="password", tenant=self.tenant)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)
        self.inspection = Inspection.objects.create(tenant=self.tenant, type='saida', status='em_andamento')
        self.section = Section.objects.create(inspection=self.inspection, name="Sala")
        self.exit_item = InspectionItem.objects.create(section=self.section, name="Porta")
        
    def test_status_completed(self):
        """completed retorna resultado"""
        job = AIProcessingJob.objects.create(
            job_type='individual',
            idempotency_key="mock",
            item=self.exit_item,
            inspection=self.inspection,
            status='completed'
        )
        log = AIAnalysisLog.objects.create(analysis_type='simple', status='success', raw_response={"mock": "data"})
        job.result_log = log
        job.save()

        res = self.client.get(f'/api/ai/jobs/{job.id}/')
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['status'], 'completed')
        self.assertEqual(data['result'], {"mock": "data"})
        
    def test_status_failed(self):
        """failed retorna erro"""
        job = AIProcessingJob.objects.create(
            job_type='individual',
            idempotency_key="mock2",
            item=self.exit_item,
            inspection=self.inspection,
            status='failed',
            error_message="Erro timeout"
        )
        res = self.client.get(f'/api/ai/jobs/{job.id}/')
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['status'], 'failed')
        self.assertEqual(data['message'], "Erro timeout")


class AIBackgroundThreadConnectionsTest(TransactionTestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name="Thread Tenant")
        self.inspection = Inspection.objects.create(tenant=self.tenant, type='saida', status='rascunho')
        self.section = Section.objects.create(inspection=self.inspection, name="Sala")
        self.item = InspectionItem.objects.create(section=self.section, name="Parede")
        self.photo = Photo.objects.create(
            item=self.item,
            url="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
            view_key="frontal",
            content_hash="threadhash"
        )

    @patch('api.services.ai_job_runner.close_old_connections')
    @patch('api.services.ai_job_runner.analyze_image')
    def test_process_ai_job_calls_close_old_connections_on_success_and_failure(self, mock_analyze, mock_close):
        """Em contexto não-atômico (thread real), close_old_connections() é chamado na entrada e no finally."""
        from api.services.ai_job_runner import _process_ai_job

        mock_analyze.return_value = {
            "status_sugerido": "Bom",
            "legenda_curta": "Parede preservada",
            "visual_evidence_insufficient": False,
            "correlation_id": "corr-thread-ok",
        }
        job_ok = AIProcessingJob.objects.create(
            job_type='individual',
            idempotency_key=f"{self.photo.id}:v2:v1",
            generation=1,
            photo=self.photo,
            item=self.item,
            inspection=self.inspection,
            prompt_version='v2',
            schema_version='v1',
            status='processing'
        )
        _process_ai_job(job_ok.id, "image/png", None)
        job_ok.refresh_from_db()
        self.assertEqual(job_ok.status, 'completed')
        self.assertGreaterEqual(mock_close.call_count, 2)

        mock_close.reset_mock()
        mock_analyze.side_effect = RuntimeError("Provider down")
        job_err = AIProcessingJob.objects.create(
            job_type='individual',
            idempotency_key=f"{self.photo.id}:v2:v1",
            generation=2,
            photo=self.photo,
            item=self.item,
            inspection=self.inspection,
            prompt_version='v2',
            schema_version='v1',
            status='processing'
        )
        _process_ai_job(job_err.id, "image/png", None)
        job_err.refresh_from_db()
        self.assertEqual(job_err.status, 'failed')
        self.assertEqual(job_err.error_category, 'exception')
        self.assertGreaterEqual(mock_close.call_count, 2)

    def test_concurrent_get_or_create_job_starts_only_once(self):
        """Múltiplas threads concorrentes na mesma chave iniciam o job exatamente uma única vez."""
        results = []
        lock = threading.Lock()
        barrier = threading.Barrier(4)
        idem_key = f"{self.photo.id}:concurrent:v1"

        def worker():
            from django.db import close_old_connections
            try:
                barrier.wait(timeout=5)
                _, started = get_or_create_job(
                    'individual', idem_key, 1, self.photo, self.item, self.inspection, 'v2', 'v1'
                )
                with lock:
                    results.append(started)
            finally:
                close_old_connections()

        threads = [threading.Thread(target=worker) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=10)

        self.assertEqual(len(results), 4)
        self.assertEqual(results.count(True), 1)
        self.assertEqual(results.count(False), 3)
        self.assertEqual(AIProcessingJob.objects.filter(idempotency_key=idem_key).count(), 1)

