from unittest.mock import patch, MagicMock
from django.test import TestCase
from api.models import Photo, InspectionItem, Section, Inspection, Tenant
from api.services.ai_job_runner import _process_ai_job, AIProcessingJob
from api.pdf_generator import generate_inspection_pdf
import base64
import inspect

class AIPDFStorageTest(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name="Tenant AI")
        self.inspection = Inspection.objects.create(tenant=self.tenant, type='entrada')
        self.section = Section.objects.create(inspection=self.inspection, name="Sala")
        self.item = InspectionItem.objects.create(section=self.section, name="Parede")

        # Pixel vermelho 1x1 em base64 e bytes
        self.b64_img = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
        self.img_bytes = base64.b64decode(self.b64_img)

    @patch('api.services.ai_job_runner.analyze_image')
    def test_a_ia_legacy_photo(self, mock_analyze):
        """A. IA + Legacy Photo"""
        photo = Photo.objects.create(item=self.item, url=f"data:image/png;base64,{self.b64_img}")
        job = AIProcessingJob.objects.create(
            job_type='individual', photo=photo, item=self.item, inspection=self.inspection
        )
        
        _process_ai_job(job.id, "image/png", None)
        
        # Confirma que a IA foi chamada e com BYTES decodificados
        mock_analyze.assert_called_once()
        args, kwargs = mock_analyze.call_args
        self.assertEqual(kwargs['image_bytes'], self.img_bytes)

    @patch('api.storage_adapter.boto3.client')
    @patch('api.services.ai_job_runner.analyze_image')
    def test_b_ia_cloud_photo(self, mock_analyze, mock_boto):
        """B. IA + Cloud Photo"""
        # Mock do S3 get_object
        mock_s3 = MagicMock()
        mock_s3.get_object.return_value = {'Body': MagicMock(read=lambda: self.img_bytes)}
        mock_boto.return_value = mock_s3

        photo = Photo.objects.create(item=self.item, storage_key="s3://b/f.png")
        job = AIProcessingJob.objects.create(
            job_type='individual', photo=photo, item=self.item, inspection=self.inspection
        )
        
        _process_ai_job(job.id, "image/png", None)
        
        mock_analyze.assert_called_once()
        args, kwargs = mock_analyze.call_args
        self.assertEqual(kwargs['image_bytes'], self.img_bytes)

    @patch('api.storage_adapter.boto3.client')
    def test_c_ia_erro_s3(self, mock_boto):
        """C. IA + erro S3: Falha não silenciosa"""
        mock_s3 = MagicMock()
        mock_s3.get_object.side_effect = Exception("S3 Down")
        mock_boto.return_value = mock_s3

        photo = Photo.objects.create(item=self.item, storage_key="s3://b/err.png", url="base64-antigo-nao-usar")
        job = AIProcessingJob.objects.create(
            job_type='individual', photo=photo, item=self.item, inspection=self.inspection
        )
        
        _process_ai_job(job.id, "image/png", None)
        
        # Confere que o job falhou
        job.refresh_from_db()
        self.assertEqual(job.status, 'failed')
        self.assertIn("S3 Down", job.error_message)

    @patch('api.services.ai_job_runner.analyze_image_delta')
    def test_d_delta_duas_legacy(self, mock_delta):
        """D. Delta + duas Legacy Photos"""
        p_in = Photo.objects.create(item=self.item, url=f"data:image/png;base64,{self.b64_img}")
        p_out = Photo.objects.create(item=self.item, url=f"data:image/png;base64,{self.b64_img}")
        
        job = AIProcessingJob.objects.create(
            job_type='delta', photo=p_out, item=self.item, inspection=self.inspection
        )
        
        context = {'entry_photo_id': str(p_in.id)}
        _process_ai_job(job.id, "image/png", context)
        
        mock_delta.assert_called_once()
        args, kwargs = mock_delta.call_args
        self.assertEqual(kwargs['img_entrada_bytes'], self.img_bytes)
        self.assertEqual(kwargs['img_saida_bytes'], self.img_bytes)

    @patch('api.storage_adapter.boto3.client')
    @patch('api.services.ai_job_runner.analyze_image_delta')
    def test_e_delta_duas_cloud(self, mock_delta, mock_boto):
        """E. Delta + duas Cloud Photos"""
        mock_s3 = MagicMock()
        mock_s3.get_object.return_value = {'Body': MagicMock(read=lambda: self.img_bytes)}
        mock_boto.return_value = mock_s3

        p_in = Photo.objects.create(item=self.item, storage_key="in.png")
        p_out = Photo.objects.create(item=self.item, storage_key="out.png")
        
        job = AIProcessingJob.objects.create(
            job_type='delta', photo=p_out, item=self.item, inspection=self.inspection
        )
        
        context = {'entry_photo_id': str(p_in.id)}
        _process_ai_job(job.id, "image/png", context)
        
        mock_delta.assert_called_once()

    @patch('api.storage_adapter.boto3.client')
    @patch('api.services.ai_job_runner.analyze_image_delta')
    def test_f_delta_mixed(self, mock_delta, mock_boto):
        """F. Delta mixed: entry Legacy, exit Cloud"""
        mock_s3 = MagicMock()
        mock_s3.get_object.return_value = {'Body': MagicMock(read=lambda: self.img_bytes)}
        mock_boto.return_value = mock_s3

        p_in = Photo.objects.create(item=self.item, url=f"data:image/png;base64,{self.b64_img}")
        p_out = Photo.objects.create(item=self.item, storage_key="out.png")
        
        job = AIProcessingJob.objects.create(
            job_type='delta', photo=p_out, item=self.item, inspection=self.inspection
        )
        
        context = {'entry_photo_id': str(p_in.id)}
        _process_ai_job(job.id, "image/png", context)
        
        mock_delta.assert_called_once()
        args, kwargs = mock_delta.call_args
        self.assertEqual(kwargs['img_entrada_bytes'], self.img_bytes)
        self.assertEqual(kwargs['img_saida_bytes'], self.img_bytes)

    def test_g_pdf_legacy(self):
        """G. PDF + Legacy Photo"""
        Photo.objects.create(item=self.item, url=f"data:image/png;base64,{self.b64_img}")
        buffer = generate_inspection_pdf(self.inspection)
        self.assertTrue(len(buffer.read()) > 100)

    @patch('api.storage_adapter.boto3.client')
    def test_h_pdf_cloud(self, mock_boto):
        """H. PDF + Cloud Photo"""
        mock_s3 = MagicMock()
        mock_s3.get_object.return_value = {'Body': MagicMock(read=lambda: self.img_bytes)}
        mock_boto.return_value = mock_s3

        Photo.objects.create(item=self.item, storage_key="s3.png")
        buffer = generate_inspection_pdf(self.inspection)
        self.assertTrue(len(buffer.read()) > 100)

    @patch('api.storage_adapter.boto3.client')
    def test_i_pdf_mixed(self, mock_boto):
        """I. PDF mixed"""
        mock_s3 = MagicMock()
        mock_s3.get_object.return_value = {'Body': MagicMock(read=lambda: self.img_bytes)}
        mock_boto.return_value = mock_s3

        Photo.objects.create(item=self.item, url=f"data:image/png;base64,{self.b64_img}")
        Photo.objects.create(item=self.item, storage_key="s3.png")
        
        buffer = generate_inspection_pdf(self.inspection)
        self.assertTrue(len(buffer.read()) > 100)

    def test_j_photo_erro_controlado(self):
        """J. Photo sem Base64 e sem storage_key -> erro controlado no PDF"""
        Photo.objects.create(item=self.item) # Vazia
        # Deve gerar o PDF normalmente informando que não foi possível carregar imagem
        buffer = generate_inspection_pdf(self.inspection)
        self.assertTrue(len(buffer.read()) > 100)

    def test_k_ai_service_does_not_depend_on_photo_url(self):
        """K. confirmar que ai_service.py não depende diretamente de photo.url"""
        import api.ai_service as ai
        src = inspect.getsource(ai)
        self.assertNotIn('photo.url', src)
        self.assertNotIn('b64decode(photo.url)', src)

    def test_l_pdf_generator_does_not_depend_on_base64_directly(self):
        """L. confirmar que pdf_generator.py não depende diretamente de Base64"""
        import api.pdf_generator as pdf_gen
        src = inspect.getsource(pdf_gen)
        # Deve usar get_photo_bytes, não b64decode diretamente em photo.url
        self.assertNotIn('b64decode(photo.url)', src)

    @patch('api.storage_adapter.boto3.client')
    def test_m_no_permanent_files_created(self, mock_boto):
        """M. nenhum arquivo permanente criado para leitura Cloud"""
        # Em api.storage_adapter, get_photo_bytes retorna um buffer de memória (read()).
        # Não usamos `open()` ou tempfile persistente.
        import api.storage_adapter as sa
        src = inspect.getsource(sa)
        self.assertNotIn('open(', src)
        self.assertNotIn('tempfile', src)
