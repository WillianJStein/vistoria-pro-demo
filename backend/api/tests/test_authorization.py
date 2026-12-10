import uuid
from unittest.mock import patch, MagicMock
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase
from django.contrib.auth import get_user_model
from api.models import (
    Tenant, Inspection, Section, InspectionItem, Photo,
    AIProcessingJob, AIAnalysisLog, AIUsageLedger
)

User = get_user_model()

class AuthorizationTests(APITestCase):
    def setUp(self):
        self.tenant_a = Tenant.objects.create(name="Tenant A")
        self.tenant_b = Tenant.objects.create(name="Tenant B")
        
        self.user_a = User.objects.create_user(username="usera", email="a@a.com", password="pwd", role="vistoriador")
        self.user_a.tenant = self.tenant_a
        self.user_a.save()
        
        self.user_b = User.objects.create_user(username="userb", email="b@b.com", password="pwd", role="vistoriador")
        self.user_b.tenant = self.tenant_b
        self.user_b.save()
        
        self.user_no_tenant = User.objects.create_user(username="user_no_tenant", email="c@c.com", password="pwd", role="vistoriador")

        self.admin_a = User.objects.create_user(
            username="admin_a", email="admin_a@a.com", password="pwd", role="admin", tenant=self.tenant_a
        )
        self.admin_b = User.objects.create_user(
            username="admin_b", email="admin_b@b.com", password="pwd", role="admin", tenant=self.tenant_b
        )
        self.admin_no_tenant = User.objects.create_user(
            username="admin_no_tenant", email="admin_nt@nt.com", password="pwd", role="admin", tenant=None
        )
        self.superuser = User.objects.create_superuser(
            username="super_global", email="super@global.com", password="pwd"
        )
        
        self.inspection_a = Inspection.objects.create(tenant=self.tenant_a, type="entrada")
        self.section_a = Section.objects.create(inspection=self.inspection_a, name="Sala")
        self.item_a = InspectionItem.objects.create(section=self.section_a, name="Porta")
        self.photo_a = Photo.objects.create(
            item=self.item_a,
            storage_key=f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/{uuid.uuid4()}.jpg",
            analysis_status="nao_analisada",
            description="Foto original A"
        )
        
        self.inspection_b = Inspection.objects.create(tenant=self.tenant_b, type="entrada")
        self.section_b = Section.objects.create(inspection=self.inspection_b, name="Quarto")
        self.item_b = InspectionItem.objects.create(section=self.section_b, name="Janela")
        
        self.inspection_no_tenant = Inspection.objects.create(tenant=None, type="entrada")
        self.section_nt = Section.objects.create(inspection=self.inspection_no_tenant, name="Sala")
        self.item_nt = InspectionItem.objects.create(section=self.section_nt, name="Porta")

        self.job_b = AIProcessingJob.objects.create(
            job_type="individual",
            idempotency_key="test-b",
            inspection=self.inspection_b,
            item=self.item_b,
            status="completed"
        )
        
        self.job_no_tenant = AIProcessingJob.objects.create(
            job_type="individual",
            idempotency_key="test-nt",
            inspection=self.inspection_no_tenant,
            item=self.item_nt,
            status="completed"
        )

        self.analyze_image_url = reverse('ai-analyze-image')
        self.analyze_delta_url = reverse('ai-analyze-delta')
        self.analyze_exit_url = reverse('ai-analyze-exit-photo')
        self.upload_intent_url = reverse('photo-upload-intent')
        self.valid_b64_png = (
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
            "YAAAAAYAAjCB0C8AAAAASUVORK5CYII="
        )

    def test_user_a_access_inspection_a_allowed(self):
        self.client.force_authenticate(user=self.user_a)
        response = self.client.post(self.analyze_image_url, {
            'inspection_id': str(self.inspection_a.id),
            'image': 'dummy_base64'
        }, format='json')
        # It should pass auth and return 200 or hit the provider error (400 if provider fails, but not 403/404)
        self.assertNotEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertNotEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_user_a_access_inspection_b_forbidden(self):
        self.client.force_authenticate(user=self.user_a)
        response = self.client.post(self.analyze_image_url, {
            'inspection_id': str(self.inspection_b.id),
            'image': 'dummy_base64'
        }, format='json')
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_user_no_tenant_access_forbidden(self):
        self.client.force_authenticate(user=self.user_no_tenant)
        response = self.client.post(self.analyze_image_url, {
            'inspection_id': str(self.inspection_a.id),
            'image': 'dummy_base64'
        }, format='json')
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_job_b_accessed_by_user_a_forbidden(self):
        self.client.force_authenticate(user=self.user_a)
        url = reverse('ai-jobs-status', kwargs={'job_id': self.job_b.id})
        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        
    def test_analyze_exit_photo_other_tenant_forbidden(self):
        self.client.force_authenticate(user=self.user_a)
        response = self.client.post(self.analyze_exit_url, {
            'exit_item_id': str(self.item_a.id),
            'image': 'dummy', 'view_key': 'geral'
        }, format='json')
        self.assertNotEqual(response.status_code, status.HTTP_403_FORBIDDEN)

        # Now try to access item_nt (no tenant) or item_b
        response = self.client.post(self.analyze_exit_url, {
            'exit_item_id': str(self.item_b.id),
            'image': 'dummy', 'view_key': 'geral'
        }, format='json')
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        
    def test_analyze_delta_other_tenant_forbidden(self):
        self.client.force_authenticate(user=self.user_a)
        response = self.client.post(self.analyze_delta_url, {
            'inspection_id': str(self.inspection_b.id),
            'image_entrada': 'dummy',
            'image_saida': 'dummy',
            'context': {}
        }, format='json')
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_tenant_absent_in_inspection_forbidden(self):
        self.client.force_authenticate(user=self.user_a)
        response = self.client.post(self.analyze_image_url, {
            'inspection_id': str(self.inspection_no_tenant.id),
            'image': 'dummy_base64'
        }, format='json')
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        
        response = self.client.post(self.analyze_exit_url, {
            'exit_item_id': str(self.item_nt.id),
            'image': 'dummy', 'view_key': 'geral'
        }, format='json')
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_tenant_absent_in_user_forbidden(self):
        self.client.force_authenticate(user=self.user_no_tenant)
        response = self.client.post(self.analyze_image_url, {
            'inspection_id': str(self.inspection_a.id),
            'image': 'dummy_base64'
        }, format='json')
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_uuids_not_leaking_info(self):
        # A nonexistent UUID should return 404
        self.client.force_authenticate(user=self.user_a)
        fake_uuid = str(uuid.uuid4())
        response = self.client.post(self.analyze_image_url, {
            'inspection_id': fake_uuid,
            'image': 'dummy_base64'
        }, format='json')
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        
        response = self.client.post(self.analyze_exit_url, {
            'exit_item_id': fake_uuid,
            'image': 'dummy', 'view_key': 'geral'
        }, format='json')
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_user_a_access_image_draft_allowed(self):
        self.client.force_authenticate(user=self.user_a)
        response = self.client.post(self.analyze_image_url, {
            'image': 'dummy_base64'
        }, format='json')
        # It should not return 400 or 403 (should be 200 or 500/provider error)
        self.assertNotEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertNotEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        
    def test_user_no_tenant_access_image_draft_forbidden(self):
        self.client.force_authenticate(user=self.user_no_tenant)
        response = self.client.post(self.analyze_image_url, {
            'image': 'dummy_base64'
        }, format='json')
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    @patch('api.views.analyze_image')
    def test_tenant_admin_cannot_access_other_tenant_ai_analyze_image(self, mock_analyze):
        """Regressão: admin do Tenant B não pode analisar vistoria ou foto do Tenant A nem mutar estado."""
        self.client.force_authenticate(user=self.admin_b)

        res_by_insp = self.client.post(self.analyze_image_url, {
            'inspection_id': str(self.inspection_a.id),
            'image': self.valid_b64_png,
            'mime_type': 'image/png'
        }, format='json')
        self.assertEqual(res_by_insp.status_code, status.HTTP_403_FORBIDDEN)

        res_by_photo = self.client.post(self.analyze_image_url, {
            'photo_id': str(self.photo_a.id),
            'image': self.valid_b64_png,
            'mime_type': 'image/png'
        }, format='json')
        self.assertEqual(res_by_photo.status_code, status.HTTP_403_FORBIDDEN)

        mock_analyze.assert_not_called()
        self.photo_a.refresh_from_db()
        self.item_a.refresh_from_db()
        self.assertEqual(self.photo_a.analysis_status, 'nao_analisada')
        self.assertEqual(self.photo_a.description, 'Foto original A')
        self.assertIsNone(self.item_a.ai_suggested_status)
        self.assertIsNone(self.item_a.ai_suggested_description)
        self.assertEqual(AIAnalysisLog.objects.count(), 0)
        self.assertEqual(AIUsageLedger.objects.count(), 0)

    @patch('api.views.analyze_image_delta')
    def test_tenant_admin_cannot_access_other_tenant_ai_analyze_delta(self, mock_delta):
        """Regressão: admin do Tenant B não pode executar análise delta vinculada à vistoria do Tenant A."""
        self.client.force_authenticate(user=self.admin_b)

        res = self.client.post(self.analyze_delta_url, {
            'inspection_id': str(self.inspection_a.id),
            'image_entrada': self.valid_b64_png,
            'image_saida': self.valid_b64_png,
            'mime_type': 'image/png',
            'context': {}
        }, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)
        mock_delta.assert_not_called()
        self.assertEqual(AIAnalysisLog.objects.count(), 0)
        self.assertEqual(AIUsageLedger.objects.count(), 0)

    def test_tenant_admin_cannot_access_other_tenant_exit_job_or_upload_intent(self):
        """Regressão: admin do Tenant B não acessa exit-photo, jobs nem upload-intent do Tenant A."""
        self.client.force_authenticate(user=self.admin_b)

        job_a = AIProcessingJob.objects.create(
            job_type="individual",
            idempotency_key="job-a-isolation",
            inspection=self.inspection_a,
            item=self.item_a,
            status="completed"
        )

        res_exit = self.client.post(self.analyze_exit_url, {
            'exit_item_id': str(self.item_a.id),
            'image': self.valid_b64_png,
            'view_key': 'frontal'
        }, format='json')
        self.assertEqual(res_exit.status_code, status.HTTP_403_FORBIDDEN)

        res_job = self.client.get(reverse('ai-jobs-status', kwargs={'job_id': job_a.id}))
        self.assertEqual(res_job.status_code, status.HTTP_403_FORBIDDEN)

        res_intent = self.client.post(self.upload_intent_url, {
            'draft_inspection_id': str(self.inspection_a.id),
            'photo_id': str(self.photo_a.id),
            'mime_type': 'image/jpeg',
            'file_size': 1024,
            'extension': 'jpeg'
        }, format='json')
        self.assertEqual(res_intent.status_code, status.HTTP_403_FORBIDDEN)

    @patch('api.views.analyze_image')
    @patch('api.views.analyze_image_delta')
    def test_admin_without_tenant_blocked_on_ai_endpoints(self, mock_delta, mock_analyze):
        """Regressão: admin sem tenant (não superusuário) é bloqueado nos endpoints de IA."""
        self.client.force_authenticate(user=self.admin_no_tenant)

        res_img_insp = self.client.post(self.analyze_image_url, {
            'inspection_id': str(self.inspection_a.id),
            'image': self.valid_b64_png,
            'mime_type': 'image/png'
        }, format='json')
        self.assertEqual(res_img_insp.status_code, status.HTTP_403_FORBIDDEN)

        res_img_draft = self.client.post(self.analyze_image_url, {
            'image': self.valid_b64_png,
            'mime_type': 'image/png'
        }, format='json')
        self.assertEqual(res_img_draft.status_code, status.HTTP_403_FORBIDDEN)

        res_delta = self.client.post(self.analyze_delta_url, {
            'inspection_id': str(self.inspection_a.id),
            'image_entrada': self.valid_b64_png,
            'image_saida': self.valid_b64_png,
            'mime_type': 'image/png'
        }, format='json')
        self.assertEqual(res_delta.status_code, status.HTTP_403_FORBIDDEN)

        mock_analyze.assert_not_called()
        mock_delta.assert_not_called()

    @patch('api.views.analyze_image')
    @patch('api.views.analyze_image_delta')
    @patch('api.storage_adapter.boto3.client')
    def test_legitimate_tenant_admin_and_superuser_authorized(self, mock_boto, mock_delta, mock_analyze):
        """Admin do próprio tenant e superusuário global têm acesso autorizado."""
        mock_analyze.return_value = {
            'item_detectado': 'Porta',
            'material_aparente': 'Madeira',
            'anomalia_identificada': 'Nenhuma anomalia aparente',
            'status_sugerido': 'Bom',
            'legenda_curta': 'Porta em bom estado',
            'gravidade': 'baixa'
        }
        mock_delta.return_value = {
            'comparacao_possivel': True,
            'classificacao_comparativa': 'sem_alteracao_relevante',
            'desgaste_natural': 'indeterminado',
            'descricao_comparativa': 'Sem alteração relevante',
            'observacao_para_revisao_humana': ''
        }
        mock_s3 = MagicMock()
        mock_s3.generate_presigned_url.return_value = "https://mock-r2/put"
        mock_boto.return_value = mock_s3

        # Admin do próprio Tenant A
        self.client.force_authenticate(user=self.admin_a)
        res_img = self.client.post(self.analyze_image_url, {
            'inspection_id': str(self.inspection_a.id),
            'photo_id': str(self.photo_a.id),
            'image': self.valid_b64_png,
            'mime_type': 'image/png'
        }, format='json')
        self.assertEqual(res_img.status_code, status.HTTP_200_OK)

        res_delta = self.client.post(self.analyze_delta_url, {
            'inspection_id': str(self.inspection_a.id),
            'image_entrada': self.valid_b64_png,
            'image_saida': self.valid_b64_png,
            'mime_type': 'image/png'
        }, format='json')
        self.assertEqual(res_delta.status_code, status.HTTP_200_OK)

        res_intent = self.client.post(self.upload_intent_url, {
            'draft_inspection_id': str(self.inspection_a.id),
            'photo_id': str(self.photo_a.id),
            'mime_type': 'image/jpeg',
            'file_size': 1024,
            'extension': 'jpeg'
        }, format='json')
        self.assertEqual(res_intent.status_code, status.HTTP_200_OK)

        # Superusuário global pode acessar Tenant A
        self.client.force_authenticate(user=self.superuser)
        res_super_img = self.client.post(self.analyze_image_url, {
            'inspection_id': str(self.inspection_a.id),
            'image': self.valid_b64_png,
            'mime_type': 'image/png'
        }, format='json')
        self.assertEqual(res_super_img.status_code, status.HTTP_200_OK)

        res_super_delta = self.client.post(self.analyze_delta_url, {
            'inspection_id': str(self.inspection_a.id),
            'image_entrada': self.valid_b64_png,
            'image_saida': self.valid_b64_png,
            'mime_type': 'image/png'
        }, format='json')
        self.assertEqual(res_super_delta.status_code, status.HTTP_200_OK)

    @patch('api.views.analyze_image')
    @patch('api.views.analyze_image_delta')
    def test_internal_errors_do_not_leak_exceptions(self, mock_delta, mock_analyze):
        """Erros internos 500 não devem vazar detalhes técnicos ou credenciais na resposta HTTP."""
        mock_analyze.side_effect = RuntimeError("SECRET_KEY_LEAK_AIzaFakeToken C:\\internal\\path")
        mock_delta.side_effect = RuntimeError("DEEPSEEK_SECRET_sk-fake12345 internal stack")

        self.client.force_authenticate(user=self.user_a)

        res_img = self.client.post(self.analyze_image_url, {
            'inspection_id': str(self.inspection_a.id),
            'image': self.valid_b64_png,
            'mime_type': 'image/png'
        }, format='json')
        self.assertEqual(res_img.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)
        self.assertNotIn("SECRET_KEY_LEAK", res_img.json()['error'])
        self.assertNotIn("internal\\path", res_img.json()['error'])

        res_delta = self.client.post(self.analyze_delta_url, {
            'inspection_id': str(self.inspection_a.id),
            'image_entrada': self.valid_b64_png,
            'image_saida': self.valid_b64_png,
            'mime_type': 'image/png'
        }, format='json')
        self.assertEqual(res_delta.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)
        self.assertNotIn("DEEPSEEK_SECRET", res_delta.json()['error'])
        self.assertNotIn("sk-fake12345", res_delta.json()['error'])
