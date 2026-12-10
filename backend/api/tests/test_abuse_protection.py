import json
import base64
import uuid
from io import BytesIO
from PIL import Image
from rest_framework.test import APITestCase, APIClient
from rest_framework import status
from django.core.cache import cache
from unittest.mock import patch
import os
from api.models import CustomUser, Tenant, Inspection, Section, InspectionItem, Photo, AIProcessingJob, AIUsageLedger, AIAnalysisLog

class AbuseProtectionTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.tenant = Tenant.objects.create(name="Tenant 1")
        self.user = CustomUser.objects.create_user(username="test", email="test@t1.com", password="pw", tenant=self.tenant)
        
        self.inspection = Inspection.objects.create(tenant=self.tenant, type="saida")
        self.section = Section.objects.create(inspection=self.inspection, name="Sala")
        self.item = InspectionItem.objects.create(section=self.section, name="Porta", entry_status="Bom")
        
        self.client.force_authenticate(user=self.user)
        
        # Helper to generate a valid valid base64 image
        self.valid_img_b64 = self._generate_image_b64(100, 100)

    def _generate_image_b64(self, width, height, color="red"):
        img = Image.new('RGB', (width, height), color)
        buffer = BytesIO()
        img.save(buffer, format="JPEG")
        return base64.b64encode(buffer.getvalue()).decode('utf-8')

    def test_c_base64_invalido_rejeitado(self):
        # C. base64 inválido → rejeitado
        data = {
            "inspection_id": str(self.inspection.id),
            "image": "not-base64!!!!",
            "mime_type": "image/jpeg"
        }
        res = self.client.post('/api/ai/analyze-image/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("inválid", res.data['error'])

    def test_d_imagem_invalida_rejeitada(self):
        # D. imagem inválida → rejeitada
        b64_invalid_img = base64.b64encode(b"not an image data").decode('utf-8')
        data = {
            "inspection_id": str(self.inspection.id),
            "image": b64_invalid_img,
            "mime_type": "image/jpeg"
        }
        res = self.client.post('/api/ai/analyze-image/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_b_base64_acima_limite_rejeitado(self):
        # B. base64 acima do limite → rejeitado (PayloadTooLargeError)
        huge_b64 = "a" * (13 * 1024 * 1024) # 13 MB
        data = {
            "inspection_id": str(self.inspection.id),
            "image": huge_b64,
            "mime_type": "image/jpeg"
        }
        res = self.client.post('/api/ai/analyze-image/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)

    def test_f_imagem_dimensoes_excessivas(self):
        # F. imagem > 4096x4096 → rejeitada
        huge_img_b64 = self._generate_image_b64(4500, 4500)
        data = {
            "inspection_id": str(self.inspection.id),
            "image": huge_img_b64,
            "mime_type": "image/jpeg"
        }
        res = self.client.post('/api/ai/analyze-image/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Dimensões", res.data['error'])

    @patch.dict('os.environ', {'GEMINI_API_KEY': 'test-gemini-key'})
    @patch('api.ai_service.genai.Client')
    def test_g_imagem_valida_fluxo_normal(self, mock_client):
        # Mock Gemini
        mock_model = mock_client.return_value.models.generate_content
        mock_response = mock_model.return_value
        mock_response.text = '{"status_sugerido": "Bom"}'
        mock_response.usage.prompt_tokens = 10
        mock_response.usage.completion_tokens = 10

        data = {
            "inspection_id": str(self.inspection.id),
            "image": self.valid_img_b64,
            "mime_type": "image/jpeg"
        }
        res = self.client.post('/api/ai/analyze-image/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)

    @patch('api.ai_service.genai.Client')
    def test_h_base64_invalido_zero_chamadas_ai(self, mock_client):
        # H. base64 inválido → zero chamadas DeepSeek/Gemini
        data = {
            "inspection_id": str(self.inspection.id),
            "image": "invalid===",
            "mime_type": "image/jpeg"
        }
        res = self.client.post('/api/ai/analyze-image/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        mock_client.return_value.models.generate_content.assert_not_called()
        # Ensure AIUsageLedger was not created
        self.assertEqual(AIUsageLedger.objects.count(), 0)
        # Ensure AIAnalysisLog is 0 since view catches it early now
        self.assertEqual(AIAnalysisLog.objects.count(), 0)

    def test_i_limite_de_burst(self):
        # Burst is 20/min. Send 21 requests.
        for i in range(20):
            data = {
                "inspection_id": str(self.inspection.id),
                "image": "invalid==", # Fails validation but counts towards throttle
                "mime_type": "image/jpeg"
            }
            res = self.client.post('/api/ai/analyze-image/', data, format='json')
            
        # 21st should fail with 429
        res = self.client.post('/api/ai/analyze-image/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_429_TOO_MANY_REQUESTS)
        self.assertIn('Retry-After', res.headers)
        self.assertEqual(res.data['error'], 'Limite de requisições excedido.')

    def test_k_concorrencia_jobs(self):
        # 5 active jobs -> 429
        for i in range(5):
            AIProcessingJob.objects.create(
                job_type='individual',
                idempotency_key=f"test-k-{i}",
                status='processing',
                item=self.item,
                inspection=self.inspection
            )
            
        data = {
            "exit_item_id": str(self.item.id),
            "image": self.valid_img_b64,
            "view_key": "front"
        }
        res = self.client.post('/api/ai/analyze-exit-photo/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_429_TOO_MANY_REQUESTS)

    @patch('api.services.ai_job_runner.run_ai_job_background')
    def test_l_concorrencia_jobs_permitido(self, mock_run_bg):
        # 4 active jobs -> Allowed
        for i in range(4):
            AIProcessingJob.objects.create(
                job_type='individual',
                idempotency_key=f"test-l-{i}",
                status='processing',
                item=self.item,
                inspection=self.inspection
            )
            
        data = {
            "exit_item_id": str(self.item.id),
            "image": self.valid_img_b64,
            "view_key": "front2"
        }
        res = self.client.post('/api/ai/analyze-exit-photo/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_202_ACCEPTED)
        mock_run_bg.assert_called_once()

    @patch('api.services.ai_job_runner.run_ai_job_background')
    def test_m_reuso_idempotente_permitido_com_jobs(self, mock_run_bg):
        # 5 active jobs, but one of them is the EXACT one being requested again
        # We need to create the existing photo first to have the exact idempotency key
        content_hash = "fakehash"
        import hashlib
        raw_b64 = self.valid_img_b64
        real_hash = hashlib.sha256(raw_b64.encode('utf-8')).hexdigest()
        
        photo = Photo.objects.create(item=self.item, url="fake", view_key="front3", content_hash=real_hash)
        idem_key = f"{photo.id}:v2:v1"
        
        AIProcessingJob.objects.create(
            job_type='individual',
            idempotency_key=idem_key,
            generation=1,
            status='processing',
            item=self.item,
            inspection=self.inspection
        )
        
        # 4 other random active jobs
        for i in range(4):
            AIProcessingJob.objects.create(
                job_type='individual',
                idempotency_key=f"test-m-{i}",
                status='processing',
                item=self.item,
                inspection=self.inspection
            )
            
        data = {
            "exit_item_id": str(self.item.id),
            "image": self.valid_img_b64,
            "view_key": "front3"
        }
        res = self.client.post('/api/ai/analyze-exit-photo/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_202_ACCEPTED)
        mock_run_bg.assert_not_called()

    def test_blob_url_rejeitado_como_base64_malformado(self):
        # Blob URL direto no backend é rejeitado como base64 malformado
        data = {
            "inspection_id": str(self.inspection.id),
            "image": "blob:http://localhost:3000/8d89e4c1-4fd5-46aa-b2b5-412e8c237c38",
            "mime_type": "image/webp"
        }
        res = self.client.post('/api/ai/analyze-image/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("base64 malformado", res.data['error'])

    @patch.dict('os.environ', {'GEMINI_API_KEY': 'test-gemini-key'})
    @patch('api.ai_service.genai.Client')
    def test_data_url_prefixo_valido_aceito(self, mock_client):
        # Prefixo data:image/...;base64, é removido e aceito
        mock_model = mock_client.return_value.models.generate_content
        mock_response = mock_model.return_value
        mock_response.text = '{"status_sugerido": "Bom"}'
        mock_response.usage.prompt_tokens = 10
        mock_response.usage.completion_tokens = 10

        data_url = f"data:image/jpeg;base64,{self.valid_img_b64}"
        data = {
            "inspection_id": str(self.inspection.id),
            "image": data_url,
            "mime_type": "image/jpeg"
        }
        res = self.client.post('/api/ai/analyze-image/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)

    @patch.dict('os.environ', {'GEMINI_API_KEY': 'test-gemini-key'})
    @patch('api.ai_service.genai.Client')
    @patch('api.storage_adapter.get_photo_bytes')
    def test_analise_via_photo_id_mesmo_tenant(self, mock_get_bytes, mock_client):
        # Permite analisar via photo_id usando get_photo_bytes
        mock_model = mock_client.return_value.models.generate_content
        mock_response = mock_model.return_value
        mock_response.text = '{"status_sugerido": "Bom"}'
        mock_response.usage.prompt_tokens = 10
        mock_response.usage.completion_tokens = 10

        from io import BytesIO
        img = Image.new('RGB', (100, 100), 'blue')
        buf = BytesIO()
        img.save(buf, format='JPEG')
        mock_get_bytes.return_value = buf.getvalue()

        photo = Photo.objects.create(item=self.item, storage_key="tenant/1/insp/1/photo/1.jpeg")
        data = {
            "inspection_id": str(self.inspection.id),
            "photo_id": str(photo.id),
            "mime_type": "image/jpeg"
        }
        res = self.client.post('/api/ai/analyze-image/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        mock_get_bytes.assert_called_once_with(photo)

    def test_analise_via_photo_id_outro_tenant_rejeitada(self):
        # Foto de outro tenant rejeitada com 403
        tenant2 = Tenant.objects.create(name="Tenant 2")
        insp2 = Inspection.objects.create(tenant=tenant2, type="entrada")
        sec2 = Section.objects.create(inspection=insp2, name="Sec2")
        item2 = InspectionItem.objects.create(section=sec2, name="Item2")
        photo2 = Photo.objects.create(item=item2, storage_key="tenant/2/insp/2/photo/2.jpeg")

        data = {
            "photo_id": str(photo2.id),
            "mime_type": "image/jpeg"
        }
        res = self.client.post('/api/ai/analyze-image/', data, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)
