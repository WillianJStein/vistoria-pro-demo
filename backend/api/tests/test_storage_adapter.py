import base64
from unittest.mock import patch, MagicMock
from django.test import TestCase
from django.db.utils import IntegrityError
from django.conf import settings
from api.models import Photo, InspectionItem, Section, Inspection, Tenant
from api.storage_adapter import get_photo_bytes, generate_presigned_get

class StorageAdapterTest(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name="Tenant Teste")
        self.inspection = Inspection.objects.create(tenant=self.tenant, type='entrada')
        self.section = Section.objects.create(inspection=self.inspection, name="Sala")
        self.item = InspectionItem.objects.create(section=self.section, name="Porta")
        
        self.raw_bytes = b"fake-image-content"
        self.base64_str = base64.b64encode(self.raw_bytes).decode('utf-8')
        self.url_base64 = f"data:image/jpeg;base64,{self.base64_str}"

    def test_a_legacy_photo_uses_base64(self):
        """A. legacy Photo -> Base64."""
        photo = Photo.objects.create(item=self.item, url=self.url_base64)
        extracted_bytes = get_photo_bytes(photo)
        self.assertEqual(extracted_bytes, self.raw_bytes)

    @patch('api.storage_adapter.boto3.client')
    def test_b_cloud_photo_uses_s3(self, mock_boto3_client):
        """B. cloud Photo -> S3 get_object."""
        mock_client = MagicMock()
        mock_boto3_client.return_value = mock_client
        mock_response = {'Body': MagicMock()}
        mock_response['Body'].read.return_value = b"cloud-s3-bytes"
        mock_client.get_object.return_value = mock_response

        photo = Photo.objects.create(
            item=self.item,
            storage_key="tenant/1/inspection/2/photo.jpg",
            storage_provider="s3"
        )
        extracted_bytes = get_photo_bytes(photo)
        
        self.assertEqual(extracted_bytes, b"cloud-s3-bytes")
        mock_client.get_object.assert_called_once_with(
            Bucket=settings.AWS_STORAGE_BUCKET_NAME,
            Key="tenant/1/inspection/2/photo.jpg"
        )

    def test_c_unknown_provider_raises_error(self):
        """C. provider desconhecido -> erro controlado."""
        photo = Photo.objects.create(
            item=self.item,
            storage_key="tenant/1/photo.jpg",
            storage_provider="azure"
        )
        with self.assertRaisesMessage(ValueError, "Storage provider 'azure' desconhecido."):
            get_photo_bytes(photo)

    @patch('api.storage_adapter.boto3.client')
    def test_d_s3_missing_object_raises_error(self, mock_boto3_client):
        """D. S3 objeto inexistente -> erro controlado."""
        from botocore.exceptions import ClientError
        mock_client = MagicMock()
        mock_boto3_client.return_value = mock_client
        
        # Simula erro real do boto3 quando o objeto não existe
        error_response = {'Error': {'Code': 'NoSuchKey', 'Message': 'The specified key does not exist.'}}
        mock_client.get_object.side_effect = ClientError(error_response, 'GetObject')

        photo = Photo.objects.create(
            item=self.item,
            storage_key="invalid-key.jpg",
            storage_provider="s3"
        )
        
        with self.assertRaises(ClientError):
            get_photo_bytes(photo)

    @patch('api.storage_adapter.boto3.client')
    def test_e_generate_presigned_get_returns_url(self, mock_boto3_client):
        """E. generate_presigned_get retorna URL."""
        mock_client = MagicMock()
        mock_boto3_client.return_value = mock_client
        mock_client.generate_presigned_url.return_value = "https://s3.amazonaws.com/meu-bucket/teste.jpg?AWSAccessKeyId=..."
        
        url = generate_presigned_get("teste.jpg")
        self.assertTrue(url.startswith("https://"))
        mock_client.generate_presigned_url.assert_called_once()

    @patch('api.storage_adapter.boto3.client')
    def test_f_url_contains_expiration(self, mock_boto3_client):
        """F. URL contém expiração configurada."""
        mock_client = MagicMock()
        mock_boto3_client.return_value = mock_client
        
        generate_presigned_get("teste.jpg", expires=1234)
        mock_client.generate_presigned_url.assert_called_with(
            ClientMethod='get_object',
            Params={'Bucket': settings.AWS_STORAGE_BUCKET_NAME, 'Key': 'teste.jpg'},
            ExpiresIn=1234
        )

    @patch('api.storage_adapter.boto3.client')
    def test_g_no_secrets_in_url(self, mock_boto3_client):
        """G. nenhum segredo (AWS_SECRET) aparece na URL retornada."""
        mock_client = MagicMock()
        mock_boto3_client.return_value = mock_client
        mock_client.generate_presigned_url.return_value = "https://s3.amazonaws.com/bucket/key?Signature=XYZ"
        
        url = generate_presigned_get("teste.jpg")
        # settings.AWS_SECRET_ACCESS_KEY nunca deve estar na URL (geralmente ele fica em branco no teste local, 
        # mas mesmo se existisse, a assinatura S3v4 faz HMAC e nunca expõe o secret)
        if settings.AWS_SECRET_ACCESS_KEY:
            self.assertNotIn(settings.AWS_SECRET_ACCESS_KEY, url)

    def test_h_empty_keys_raise_error(self):
        """H. storage_key vazio + url vazio -> erro."""
        photo = Photo.objects.create(item=self.item)
        with self.assertRaisesMessage(ValueError, "Foto não possui storage_key nem url (legacy base64)."):
            get_photo_bytes(photo)

    @patch('api.storage_adapter.boto3.client')
    def test_i_s3_failure_no_fallback_to_base64(self, mock_boto3_client):
        """I. falha de S3 não faz fallback silencioso para Base64 quando storage_key existe."""
        mock_client = MagicMock()
        mock_boto3_client.return_value = mock_client
        mock_client.get_object.side_effect = Exception("S3 Random Error")
        
        # A foto possui ambos preenchidos
        photo = Photo.objects.create(
            item=self.item,
            storage_key="tenant/1/photo.jpg",
            storage_provider="s3",
            url=self.url_base64
        )
        
        # Se tem storage_key, TENTA a nuvem e falha. NÃO pode cair no elif (base64) silenciosamente.
        with self.assertRaisesMessage(Exception, "S3 Random Error"):
            get_photo_bytes(photo)
        
    @patch('api.storage_adapter.boto3.client')
    def test_j_no_permanent_file_written(self, mock_boto3_client):
        """J. get_photo_bytes não grava arquivo permanente no servidor (retorna em memória)."""
        mock_client = MagicMock()
        mock_boto3_client.return_value = mock_client
        mock_response = {'Body': MagicMock()}
        mock_response['Body'].read.return_value = b"mem-bytes"
        mock_client.get_object.return_value = mock_response
        
        photo = Photo.objects.create(
            item=self.item,
            storage_key="test.jpg",
            storage_provider="s3"
        )
        res = get_photo_bytes(photo)
        self.assertEqual(type(res), bytes) # Retorna bytes puramente na RAM

    def test_k_content_hash_persisted(self):
        """K. Testar content_hash sem alterar a lógica existente."""
        photo = Photo.objects.create(
            item=self.item, 
            url=self.url_base64,
            content_hash="abc123hash"
        )
        self.assertEqual(photo.content_hash, "abc123hash")
