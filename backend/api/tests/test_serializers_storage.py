from unittest.mock import patch
from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient
from api.models import Photo, InspectionItem, Section, Inspection, Tenant
from api.serializers import PhotoSerializer, InspectionSerializer
from api.storage_adapter import get_photo_bytes

User = get_user_model()

class SerializerStorageTest(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name="Tenant A")
        self.inspection = Inspection.objects.create(tenant=self.tenant, type='entrada')
        self.section = Section.objects.create(inspection=self.inspection, name="Sala")
        self.item = InspectionItem.objects.create(section=self.section, name="Porta")

    def test_a_legacy_photo_serializer_returns_base64(self):
        """A. legacy Photo -> serializer retorna Base64."""
        photo = Photo.objects.create(item=self.item, url="data:image/jpeg;base64,ABC")
        serializer = PhotoSerializer(photo)
        self.assertEqual(serializer.data['url'], "data:image/jpeg;base64,ABC")

    @patch('api.serializers.generate_presigned_get')
    def test_b_cloud_photo_serializer_returns_presigned(self, mock_generate):
        """B. cloud Photo -> serializer retorna presigned URL."""
        mock_generate.return_value = "https://s3.amazonaws.com/temporaria"
        photo = Photo.objects.create(
            item=self.item, 
            storage_key="s3://meu-bucket/foto.jpg"
        )
        serializer = PhotoSerializer(photo)
        self.assertEqual(serializer.data['url'], "https://s3.amazonaws.com/temporaria")
        mock_generate.assert_called_once_with("s3://meu-bucket/foto.jpg")

    @patch('api.serializers.generate_presigned_get')
    def test_c_cloud_photo_tenant_authorization(self, mock_generate):
        """
        C. Usuário de outro tenant (mesmo com role='admin') recebe 404 na API
        e nunca dispara geração de URL pré-assinada para fotos do Tenant A.
        """
        mock_generate.return_value = "https://s3.amazonaws.com/should-not-be-called"
        tenant_b = Tenant.objects.create(name="Tenant B", slug="TB")
        admin_b = User.objects.create_user(
            username="admin_b_ser", email="admin_b_ser@example.com", password="pwd",
            tenant=tenant_b, role="admin"
        )
        Photo.objects.create(
            item=self.item,
            storage_key=f"tenant/{self.tenant.id}/inspection/{self.inspection.id}/photo/secret.jpg"
        )

        client = APIClient()
        client.force_authenticate(user=admin_b)
        res = client.get(f"/api/inspections/{self.inspection.id}/")
        self.assertEqual(res.status_code, status.HTTP_404_NOT_FOUND)
        mock_generate.assert_not_called()

    @patch('api.serializers.generate_presigned_get')
    def test_d_storage_key_without_auth_never_generates_url(self, mock_generate):
        """D. Requisição não autenticada recebe 401 e nunca gera URL pré-assinada."""
        mock_generate.return_value = "https://s3.amazonaws.com/should-not-be-called"
        Photo.objects.create(
            item=self.item,
            storage_key=f"tenant/{self.tenant.id}/inspection/{self.inspection.id}/photo/unauth.jpg"
        )

        client = APIClient()
        res = client.get(f"/api/inspections/{self.inspection.id}/")
        self.assertEqual(res.status_code, status.HTTP_401_UNAUTHORIZED)
        mock_generate.assert_not_called()

    @patch('api.serializers.generate_presigned_get')
    def test_e_presigned_url_not_persisted(self, mock_generate):
        """E. URL assinada não é persistida no banco."""
        mock_generate.return_value = "https://s3.amazonaws.com/temp2"
        photo = Photo.objects.create(
            item=self.item, 
            storage_key="teste-e.jpg"
        )
        data = PhotoSerializer(photo).data
        self.assertEqual(data['url'], "https://s3.amazonaws.com/temp2")
        
        # Validar DB
        photo.refresh_from_db()
        self.assertIsNone(photo.url) # Banco continua nulo

    @patch('api.serializers.generate_presigned_get')
    def test_f_mixed_legacy_and_cloud_coexist(self, mock_generate):
        """F. Inspection com mixed legacy + cloud -> ambas funcionam."""
        mock_generate.return_value = "https://s3.amazonaws.com/temp-mix"
        
        photo_legacy = Photo.objects.create(item=self.item, url="base64-antiga")
        photo_cloud = Photo.objects.create(item=self.item, storage_key="key-nova")
        
        serializer = InspectionSerializer(self.inspection)
        data = serializer.data
        
        # Procura as fotos no payload aninhado
        photos = data['sections'][0]['items'][0]['photos']
        self.assertEqual(len(photos), 2)
        
        urls = [p['url'] for p in photos]
        self.assertIn("base64-antiga", urls)
        self.assertIn("https://s3.amazonaws.com/temp-mix", urls)

    def test_g_missing_both_keys_controlled_error(self):
        """G. ausência de storage_key e url -> comportamento controlado."""
        photo = Photo.objects.create(item=self.item)
        serializer = PhotoSerializer(photo)
        # O serializer deve retornar None (pois url nativo do BD é None e não há storage_key)
        self.assertIsNone(serializer.data['url'])

    @patch('api.serializers.generate_presigned_get')
    def test_h_presigned_generation_failure_controlled_error(self, mock_generate):
        """H. falha ao gerar presigned URL -> erro controlado."""
        mock_generate.side_effect = Exception("AWS API Down")
        photo = Photo.objects.create(item=self.item, storage_key="foto-bug.jpg")
        
        serializer = PhotoSerializer(photo)
        self.assertIsNone(serializer.data['url'])

    @patch('api.serializers.generate_presigned_get')
    @patch('boto3.client')
    def test_i_multiple_photos_no_get_object(self, mock_boto, mock_generate):
        """I. múltiplas fotos cloud -> não acessar o objeto via get_object."""
        # Durante a serialização, apenas generate_presigned_get deve ser chamado.
        # boto3.client().get_object() NUNCA deve ser chamado!
        mock_generate.return_value = "url"
        
        Photo.objects.create(item=self.item, storage_key="p1.jpg")
        Photo.objects.create(item=self.item, storage_key="p2.jpg")
        
        data = InspectionSerializer(self.inspection).data
        
        # boto3_client().get_object() não foi chamado
        mock_boto().get_object.assert_not_called()

    def test_j_content_hash_remains_intact(self):
        """J. content_hash continua intacto."""
        photo = Photo.objects.create(item=self.item, storage_key="k.jpg", content_hash="hhh")
        serializer = PhotoSerializer(photo)
        self.assertEqual(serializer.data['content_hash'], "hhh")
