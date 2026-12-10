import uuid
from unittest.mock import patch, MagicMock
from django.test import TestCase
from rest_framework.test import APIClient
from rest_framework import status
from api.models import CustomUser, Tenant

class UploadIntentTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.tenant1 = Tenant.objects.create(name="Tenant 1", slug="t1")
        self.user_with_tenant = CustomUser.objects.create_user(
            username="user_t1", email="user_t1@example.com", password="pwd",
            tenant=self.tenant1
        )
        self.user_without_tenant = CustomUser.objects.create_user(
            username="user_no_t", email="user_no_t@example.com", password="pwd"
        )
        
        from api.models import Inspection, Section, InspectionItem, Photo
        
        self.inspection = Inspection.objects.create(
            tenant=self.tenant1, type="entrada", status="rascunho", company_name="C"
        )
        self.section = Section.objects.create(inspection=self.inspection, name="S")
        self.item = InspectionItem.objects.create(section=self.section, name="I")
        self.photo = Photo.objects.create(item=self.item, mime_type="image/jpeg")
        
        self.draft_id = str(self.inspection.id)
        self.photo_id = str(self.photo.id)
        self.valid_payload = {
            "draft_inspection_id": self.draft_id,
            "photo_id": self.photo_id,
            "mime_type": "image/jpeg",
            "file_size": 1024 * 500, # 500KB
            "extension": "jpeg"
        }

    @patch('api.storage_adapter.boto3.client')
    def test_a_user_with_tenant(self, mock_boto):
        # A. usuário com tenant -> intent permitido (PUT)
        mock_s3 = MagicMock()
        mock_s3.generate_presigned_url.return_value = "https://fake-s3.url/tenant/photo.jpeg?AWSAccessKeyId=..."
        mock_boto.return_value = mock_s3

        self.client.force_authenticate(user=self.user_with_tenant)
        res = self.client.post('/api/photos/upload-intent/', self.valid_payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn("upload_url", res.data)
        self.assertEqual(res.data["upload_url"], "https://fake-s3.url/tenant/photo.jpeg?AWSAccessKeyId=...")
        self.assertNotIn("fields", res.data)
        self.assertIn("storage_key", res.data)
        self.assertIn("expires_at", res.data)
        # G. storage_key construído pelo backend
        expected_key = f"tenant/{self.tenant1.id}/inspection/{self.draft_id}/photo/{self.photo_id}.jpeg"
        self.assertEqual(res.data["storage_key"], expected_key)

    def test_b_user_without_tenant(self):
        # B. usuário sem tenant -> 403
        self.client.force_authenticate(user=self.user_without_tenant)
        res = self.client.post('/api/photos/upload-intent/', self.valid_payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_c_mime_invalido(self):
        # C. MIME inválido -> 400
        self.client.force_authenticate(user=self.user_with_tenant)
        payload = self.valid_payload.copy()
        payload["mime_type"] = "application/pdf"
        res = self.client.post('/api/photos/upload-intent/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_d_tamanho_excedido(self):
        # D. tamanho excedido -> 400
        self.client.force_authenticate(user=self.user_with_tenant)
        payload = self.valid_payload.copy()
        payload["file_size"] = 10 * 1024 * 1024 + 1 # > 10MB
        res = self.client.post('/api/photos/upload-intent/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        
        # E file size 0
        payload["file_size"] = 0
        res = self.client.post('/api/photos/upload-intent/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_e_uuid_invalido(self):
        # E. UUID inválido -> 400
        self.client.force_authenticate(user=self.user_with_tenant)
        payload = self.valid_payload.copy()
        payload["draft_inspection_id"] = "not-a-uuid"
        res = self.client.post('/api/photos/upload-intent/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    @patch('api.storage_adapter.boto3.client')
    def test_f_tenant_id_ignorado(self, mock_boto):
        # F. tenant_id enviado pelo cliente não altera destino
        mock_s3 = MagicMock()
        mock_s3.generate_presigned_url.return_value = "https://fake-s3.url/put"
        mock_boto.return_value = mock_s3

        self.client.force_authenticate(user=self.user_with_tenant)
        payload = self.valid_payload.copy()
        payload["tenant_id"] = str(uuid.uuid4()) # client tries to inject tenant_id
        res = self.client.post('/api/photos/upload-intent/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn(str(self.tenant1.id), res.data["storage_key"])

    @patch('api.storage_adapter.boto3.client')
    def test_h_nome_arquivo_malicioso(self, mock_boto):
        # H. nome de arquivo malicioso não entra na key
        mock_s3 = MagicMock()
        mock_s3.generate_presigned_url.return_value = "https://fake-s3.url/put"
        mock_boto.return_value = mock_s3

        self.client.force_authenticate(user=self.user_with_tenant)
        payload = self.valid_payload.copy()
        payload["extension"] = "../mal"
        res = self.client.post('/api/photos/upload-intent/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        # Should sanitize extension
        self.assertNotIn("..", res.data["storage_key"])
        self.assertTrue(res.data["storage_key"].endswith(".mal"))
        
    @patch('api.storage_adapter.boto3.client')
    def test_i_idempotencia(self, mock_boto):
        # I. duas requisições idênticas -> mesma intenção/storage_key
        mock_s3 = MagicMock()
        mock_s3.generate_presigned_url.return_value = "https://fake-s3.url/put"
        mock_boto.return_value = mock_s3

        self.client.force_authenticate(user=self.user_with_tenant)
        res1 = self.client.post('/api/photos/upload-intent/', self.valid_payload, format='json')
        res2 = self.client.post('/api/photos/upload-intent/', self.valid_payload, format='json')
        self.assertEqual(res1.data["storage_key"], res2.data["storage_key"])

    def test_k_provider_invalido(self):
        # K. provider inválido -> erro controlado
        with patch('api.views.generate_presigned_put', side_effect=Exception("Storage Down")):
            self.client.force_authenticate(user=self.user_with_tenant)
            res = self.client.post('/api/photos/upload-intent/', self.valid_payload, format='json')
            self.assertEqual(res.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)

    @patch('api.storage_adapter.boto3.client')
    def test_l_m_segredos(self, mock_boto):
        # L. nenhum segredo AWS aparece na resposta
        # M. nenhuma URL pública é gerada
        mock_s3 = MagicMock()
        mock_s3.generate_presigned_url.return_value = "https://s3.amazonaws.com/bucket/key?Signature=XYZ"
        mock_boto.return_value = mock_s3

        self.client.force_authenticate(user=self.user_with_tenant)
        res = self.client.post('/api/photos/upload-intent/', self.valid_payload, format='json')
        self.assertNotIn("AWS_SECRET_ACCESS_KEY", str(res.data))
        self.assertTrue("upload_url" in res.data)
        self.assertNotIn("fields", res.data)
        
    @patch('api.storage_adapter.boto3.client')
    def test_n_sem_photo_definitiva(self, mock_boto):
        # N. nenhuma Photo definitiva é criada prematuramente
        from api.models import Photo
        initial_count = Photo.objects.count()
        mock_s3 = MagicMock()
        mock_s3.generate_presigned_url.return_value = "https://fake-s3.url/put"
        mock_boto.return_value = mock_s3

        self.client.force_authenticate(user=self.user_with_tenant)
        self.client.post('/api/photos/upload-intent/', self.valid_payload, format='json')
        self.assertEqual(Photo.objects.count(), initial_count)

    @patch('api.storage_adapter.boto3.client')
    def test_o_cross_tenant_impossivel(self, mock_boto):
        # O. cross-tenant não é possível
        mock_s3 = MagicMock()
        mock_s3.generate_presigned_url.return_value = "https://fake-s3.url/put"
        mock_boto.return_value = mock_s3
        
        tenant2 = Tenant.objects.create(name="Tenant 2", slug="t2")
        # user belongs to tenant1
        self.client.force_authenticate(user=self.user_with_tenant)
        
        # O cliente até pode enviar request, mas a key sempre será forçada para tenant1
        res = self.client.post('/api/photos/upload-intent/', self.valid_payload, format='json')
        self.assertIn(str(self.tenant1.id), res.data["storage_key"])
        self.assertNotIn(str(tenant2.id), res.data["storage_key"])

    @patch('api.storage_adapter.boto3.client')
    def test_p_nova_foto_registrada_e_autorizada(self, mock_boto):
        # 1. Foto nova: é registrada e autorizada previamente no banco
        from api.models import Photo
        mock_s3 = MagicMock()
        mock_s3.generate_presigned_url.return_value = "https://fake-s3.url/put"
        mock_boto.return_value = mock_s3

        new_photo_id = str(uuid.uuid4())
        self.assertFalse(Photo.objects.filter(id=new_photo_id).exists())

        payload = {
            "draft_inspection_id": self.draft_id,
            "photo_id": new_photo_id,
            "item_id": str(self.item.id),
            "mime_type": "image/webp",
            "file_size": 1024 * 200,
            "extension": "webp"
        }

        self.client.force_authenticate(user=self.user_with_tenant)
        res = self.client.post('/api/photos/upload-intent/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn("upload_url", res.data)
        self.assertTrue(Photo.objects.filter(id=new_photo_id).exists())
        created_photo = Photo.objects.get(id=new_photo_id)
        self.assertEqual(created_photo.item.id, self.item.id)
        self.assertEqual(created_photo.storage_key, res.data["storage_key"])

    @patch('api.storage_adapter.boto3.client')
    def test_q_reenvio_foto_existente(self, mock_boto):
        # Reenvio (retry) da mesma foto já existente
        mock_s3 = MagicMock()
        mock_s3.generate_presigned_url.return_value = "https://fake-s3.url/put"
        mock_boto.return_value = mock_s3

        self.client.force_authenticate(user=self.user_with_tenant)
        res = self.client.post('/api/photos/upload-intent/', self.valid_payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data["photo_id"], self.photo_id)

    def test_r_vistoria_inexistente_retorna_404(self):
        # Tentativa de upload em vistoria inexistente -> 404
        self.client.force_authenticate(user=self.user_with_tenant)
        payload = self.valid_payload.copy()
        payload["draft_inspection_id"] = str(uuid.uuid4())
        res = self.client.post('/api/photos/upload-intent/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_404_NOT_FOUND)

    def test_s_acesso_vistoria_outro_tenant_negado(self):
        # Tentativa de acesso a vistoria de outro tenant -> 403
        from api.models import Inspection
        other_tenant = Tenant.objects.create(name="Other Tenant", slug="ot")
        other_inspection = Inspection.objects.create(tenant=other_tenant, type="entrada", status="rascunho")

        self.client.force_authenticate(user=self.user_with_tenant)
        payload = self.valid_payload.copy()
        payload["draft_inspection_id"] = str(other_inspection.id)
        res = self.client.post('/api/photos/upload-intent/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_t_vistoria_concluida_bloqueia_uploads(self):
        # Vistoria concluída não permite novos uploads -> 403
        self.inspection.status = 'concluida'
        self.inspection.save()

        self.client.force_authenticate(user=self.user_with_tenant)
        res = self.client.post('/api/photos/upload-intent/', self.valid_payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_u_item_de_outra_vistoria_rejeitado(self):
        # Item pertencente a outra vistoria -> 403
        from api.models import Inspection, Section, InspectionItem
        other_insp = Inspection.objects.create(tenant=self.tenant1, type="entrada")
        other_sec = Section.objects.create(inspection=other_insp, name="Sec2")
        other_item = InspectionItem.objects.create(section=other_sec, name="Item2")

        payload = self.valid_payload.copy()
        payload["photo_id"] = str(uuid.uuid4())
        payload["item_id"] = str(other_item.id)

        self.client.force_authenticate(user=self.user_with_tenant)
        res = self.client.post('/api/photos/upload-intent/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    @patch('api.storage_adapter.boto3.client')
    def test_v_superuser_without_tenant_fallback(self, mock_boto):
        # Superusuário sem tenant associado herda tenant ativo e consegue emitir intent
        mock_s3 = MagicMock()
        mock_s3.generate_presigned_url.return_value = "https://fake-s3.url/super.jpeg"
        mock_boto.return_value = mock_s3

        superuser = CustomUser.objects.create_superuser(
            username="superadmin", email="superadmin@example.com", password="pwd"
        )
        self.client.force_authenticate(user=superuser)
        res = self.client.post('/api/photos/upload-intent/', self.valid_payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn("upload_url", res.data)

