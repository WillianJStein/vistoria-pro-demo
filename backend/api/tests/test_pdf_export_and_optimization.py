import io
import inspect
from unittest.mock import patch, MagicMock
from PIL import Image
from django.test import TestCase
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient
from pypdf import PdfReader

from api.models import Inspection, Section, InspectionItem, Photo, Tenant
from api.pdf_generator import generate_inspection_pdf, NumberedCanvas

User = get_user_model()

def make_test_image_bytes(width=100, height=100, color=(120, 160, 200), format='JPEG'):
    """Gera bytes de imagem em memória para testes."""
    img = Image.new('RGB', (width, height), color=color)
    buf = io.BytesIO()
    img.save(buf, format=format, quality=90)
    return buf.getvalue()

class PDFExportAndOptimizationTests(TestCase):
    def setUp(self):
        self.tenant_a = Tenant.objects.create(name="Imobiliária Central", slug="CENTRAL")
        self.tenant_b = Tenant.objects.create(name="Outra Imobiliária", slug="OUTRA")

        self.user_a = User.objects.create_user(
            username="vistoriador_a",
            email="visto_a@teste.com",
            password="password123",
            tenant=self.tenant_a,
            role="vistoriador"
        )
        self.user_b = User.objects.create_user(
            username="vistoriador_b",
            email="visto_b@teste.com",
            password="password123",
            tenant=self.tenant_b,
            role="vistoriador"
        )

        self.inspection = Inspection.objects.create(
            tenant=self.tenant_a,
            inspector=self.user_a,
            inspector_name="Carlos Silva",
            client_name="Maria Oliveira",
            landlord_name="João Santos",
            tenant_name="Fernanda Lima",
            property_address="Rua das Palmeiras",
            property_number="120",
            property_neighborhood="Jardins",
            property_city="São Paulo",
            property_state="SP",
            type="entrada"
        )

        self.section = Section.objects.create(
            inspection=self.inspection,
            name="Sala de Estar"
        )

        self.item = InspectionItem.objects.create(
            section=self.section,
            name="Pintura e Paredes",
            status="Bom",
            description="Paredes com pintura nova em látex branco sem manchas."
        )

        self.client = APIClient()

    def test_pdf_few_photos(self):
        """1. PDF com poucas fotos: gera com sucesso e paginação válida"""
        img_bytes_1 = make_test_image_bytes(400, 300, (200, 100, 100))
        img_bytes_2 = make_test_image_bytes(400, 300, (100, 200, 100))

        Photo.objects.create(
            item=self.item,
            storage_key="photos/few_1.jpg",
            description="Vista geral da parede frontal"
        )
        Photo.objects.create(
            item=self.item,
            storage_key="photos/few_2.jpg",
            description="Detalhe do rodapé sem avarias"
        )

        with patch('api.storage_adapter.boto3.client') as mock_boto:
            mock_s3 = MagicMock()
            mock_s3.get_object.side_effect = [
                {'Body': MagicMock(read=lambda: img_bytes_1)},
                {'Body': MagicMock(read=lambda: img_bytes_2)},
            ]
            mock_boto.return_value = mock_s3

            pdf_buffer = generate_inspection_pdf(self.inspection)
            pdf_bytes = pdf_buffer.getvalue()

            self.assertTrue(len(pdf_bytes) > 1000)
            self.assertEqual(pdf_buffer.total_photos, 2)
            self.assertEqual(pdf_buffer.successful_photos, 2)
            self.assertEqual(len(pdf_buffer.missing_photos), 0)

            reader = PdfReader(io.BytesIO(pdf_bytes))
            self.assertGreaterEqual(len(reader.pages), 1)

    def test_pdf_50_photos_stress(self):
        """2. PDF com 50 fotos simuladas: testa estabilidade de memória e tamanho compacto"""
        # Cria seções adicionais para distribuir 50 fotos
        photos_to_create = []
        for s_idx in range(5):
            sec = Section.objects.create(inspection=self.inspection, name=f"Ambiente {s_idx+1}")
            for i_idx in range(5):
                item = InspectionItem.objects.create(section=sec, name=f"Item {i_idx+1}", status="Bom")
                for p_idx in range(2):
                    photos_to_create.append(Photo(
                        item=item,
                        storage_key=f"photos/stress_{s_idx}_{i_idx}_{p_idx}.jpg",
                        description=f"Foto {len(photos_to_create)+1} de 50"
                    ))
        Photo.objects.bulk_create(photos_to_create)
        self.assertEqual(len(photos_to_create), 50)

        # Imagem simulada de alta resolução (2000x1500)
        high_res_bytes = make_test_image_bytes(2000, 1500, (80, 120, 160))

        with patch('api.storage_adapter.boto3.client') as mock_boto:
            mock_s3 = MagicMock()
            mock_s3.get_object.return_value = {'Body': MagicMock(read=lambda: high_res_bytes)}
            mock_boto.return_value = mock_s3

            pdf_buffer = generate_inspection_pdf(self.inspection)
            pdf_bytes = pdf_buffer.getvalue()

            # 50 fotos otimizadas devem produzir PDF bem abaixo de 15MB
            pdf_size_mb = len(pdf_bytes) / (1024 * 1024)
            self.assertLess(pdf_size_mb, 15.0)
            self.assertEqual(pdf_buffer.total_photos, 50)
            self.assertEqual(pdf_buffer.successful_photos, 50)
            self.assertEqual(len(pdf_buffer.missing_photos), 0)

            reader = PdfReader(io.BytesIO(pdf_bytes))
            self.assertGreater(len(reader.pages), 3)

    def test_pdf_large_images_portrait_and_landscape(self):
        """3. Imagens grandes, retrato e paisagem: preservação de proporção e orientação"""
        # Foto Paisagem (4000x3000)
        landscape_bytes = make_test_image_bytes(4000, 3000, (200, 150, 100))
        # Foto Retrato (3000x4000)
        portrait_bytes = make_test_image_bytes(3000, 4000, (100, 150, 200))

        Photo.objects.create(
            item=self.item,
            storage_key="photos/landscape_4k.jpg",
            description="Foto Paisagem Alta Resolução"
        )
        Photo.objects.create(
            item=self.item,
            storage_key="photos/portrait_4k.jpg",
            description="Foto Retrato Alta Resolução"
        )

        with patch('api.storage_adapter.boto3.client') as mock_boto:
            mock_s3 = MagicMock()
            mock_s3.get_object.side_effect = [
                {'Body': MagicMock(read=lambda: landscape_bytes)},
                {'Body': MagicMock(read=lambda: portrait_bytes)}
            ]
            mock_boto.return_value = mock_s3

            pdf_buffer = generate_inspection_pdf(self.inspection)
            pdf_bytes = pdf_buffer.getvalue()

            self.assertTrue(len(pdf_bytes) > 1000)
            self.assertEqual(pdf_buffer.successful_photos, 2)

    def test_pdf_corrupted_image_handling(self):
        """4. Imagem corrompida: não interrompe a geração e registra ressalva visual"""
        # Bytes de imagem corrompidos/inválidos
        corrupted_bytes = b"NOT_A_VALID_JPEG_HEADER_CORRUPTED_DATA_12345"

        Photo.objects.create(
            item=self.item,
            storage_key="photos/corrupted.jpg",
            description="Foto que corrompeu no envio"
        )

        with patch('api.storage_adapter.boto3.client') as mock_boto:
            mock_s3 = MagicMock()
            mock_s3.get_object.return_value = {'Body': MagicMock(read=lambda: corrupted_bytes)}
            mock_boto.return_value = mock_s3

            pdf_buffer = generate_inspection_pdf(self.inspection)
            pdf_bytes = pdf_buffer.getvalue()

            self.assertTrue(len(pdf_bytes) > 500)
            self.assertEqual(pdf_buffer.total_photos, 1)
            self.assertEqual(pdf_buffer.successful_photos, 0)
            self.assertEqual(len(pdf_buffer.missing_photos), 1)

            # Verifica se o texto de alerta foi impresso no PDF
            reader = PdfReader(io.BytesIO(pdf_bytes))
            full_text = "".join(p.extract_text() or "" for p in reader.pages)
            self.assertIn("FOTO INDISPON", full_text)
            self.assertIn("RESSALVA DE INTEGRIDADE", full_text)

    def test_pdf_storage_failure_or_expired_url(self):
        """5. Falha de acesso ao armazenamento (S3 down / NoSuchKey): erro controlado com ressalva"""
        Photo.objects.create(
            item=self.item,
            storage_key="photos/missing_in_r2.jpg",
            description="Foto que foi apagada do bucket"
        )

        with patch('api.storage_adapter.boto3.client') as mock_boto:
            mock_s3 = MagicMock()
            from botocore.exceptions import ClientError
            mock_s3.get_object.side_effect = ClientError({'Error': {'Code': 'NoSuchKey'}}, 'GetObject')
            mock_boto.return_value = mock_s3

            pdf_buffer = generate_inspection_pdf(self.inspection)
            pdf_bytes = pdf_buffer.getvalue()

            self.assertTrue(len(pdf_bytes) > 500)
            self.assertEqual(len(pdf_buffer.missing_photos), 1)
            self.assertIn("photos/missing_in_r2.jpg", str(mock_s3.get_object.call_args))

    def test_pdf_pending_upload_identified(self):
        """6. Foto com upload pendente (sem storage_key e sem url): identificada explicitamente"""
        Photo.objects.create(
            item=self.item,
            storage_key=None,
            url=None,
            description="Foto que o vistoriador tirou mas ainda não enviou"
        )

        pdf_buffer = generate_inspection_pdf(self.inspection)
        pdf_bytes = pdf_buffer.getvalue()

        self.assertTrue(len(pdf_bytes) > 500)
        self.assertEqual(pdf_buffer.total_photos, 1)
        self.assertEqual(len(pdf_buffer.missing_photos), 1)
        self.assertIn("Upload pendente", pdf_buffer.missing_photos[0]['reason'])

        reader = PdfReader(io.BytesIO(pdf_bytes))
        full_text = "".join(p.extract_text() or "" for p in reader.pages)
        self.assertIn("UPLOAD PENDENTE", full_text)

    def test_pdf_order_captions_and_pagination(self):
        """7. Preservação da ordem dos itens, legendas e paginação (Página X de Y)"""
        item_2 = InspectionItem.objects.create(
            section=self.section,
            name="Porta Principal",
            status="Regular",
            description="Fechadura funcionando porém com leve folga."
        )

        img_bytes = make_test_image_bytes(300, 200, (150, 150, 150))
        Photo.objects.create(
            item=self.item,
            storage_key="photos/p1.jpg",
            description="LEGENDA_ESPECIFICA_PAREDE_123"
        )
        Photo.objects.create(
            item=item_2,
            storage_key="photos/p2.jpg",
            description="LEGENDA_ESPECIFICA_PORTA_456"
        )

        with patch('api.storage_adapter.boto3.client') as mock_boto:
            mock_s3 = MagicMock()
            mock_s3.get_object.return_value = {'Body': MagicMock(read=lambda: img_bytes)}
            mock_boto.return_value = mock_s3

            pdf_buffer = generate_inspection_pdf(self.inspection)
            pdf_bytes = pdf_buffer.getvalue()

            reader = PdfReader(io.BytesIO(pdf_bytes))
            full_text = "".join(p.extract_text() or "" for p in reader.pages)

            # Legendas preservadas
            self.assertIn("LEGENDA_ESPECIFICA_PAREDE_123", full_text)
            self.assertIn("LEGENDA_ESPECIFICA_PORTA_456", full_text)

            # Ordem preservada: "Pintura e Paredes" antes de "Porta Principal"
            pos_item1 = full_text.find("Pintura e Paredes")
            pos_item2 = full_text.find("Porta Principal")
            self.assertTrue(pos_item1 < pos_item2)

            # Paginação presente em todas as páginas
            for p in reader.pages:
                page_text = p.extract_text() or ""
                self.assertRegex(page_text, r"P.gina \d+ de \d+")

    def test_download_pdf_view_tenant_isolation_and_headers(self):
        """8. Endpoint download_pdf: isolamento multi-tenant e cabeçalhos informativos"""
        img_bytes = make_test_image_bytes(300, 200)
        Photo.objects.create(item=self.item, storage_key="photos/iso.jpg")

        with patch('api.storage_adapter.boto3.client') as mock_boto:
            mock_s3 = MagicMock()
            mock_s3.get_object.return_value = {'Body': MagicMock(read=lambda: img_bytes)}
            mock_boto.return_value = mock_s3

            # Usuário do mesmo tenant -> 200 OK com cabeçalhos informativos
            self.client.force_authenticate(user=self.user_a)
            res_a = self.client.get(f"/api/inspections/{self.inspection.id}/download_pdf/")
            self.assertEqual(res_a.status_code, 200)
            self.assertEqual(res_a['Content-Type'], 'application/pdf')
            self.assertEqual(res_a['X-PDF-Total-Photos'], '1')
            self.assertEqual(res_a['X-PDF-Missing-Photos'], '0')

            # Usuário de OUTRO tenant -> 404 Not Found (isolamento absoluto)
            self.client.force_authenticate(user=self.user_b)
            res_b = self.client.get(f"/api/inspections/{self.inspection.id}/download_pdf/")
            self.assertEqual(res_b.status_code, 404)

            # Usuário não autenticado -> 401 Unauthorized
            self.client.logout()
            res_anon = self.client.get(f"/api/inspections/{self.inspection.id}/download_pdf/")
            self.assertEqual(res_anon.status_code, 401)

    def test_png_transparency_composited_on_white_background(self):
        """9. Imagem PNG com transparência: composta sobre fundo branco (sem pixels pretos)"""
        # Cria imagem RGBA de 100x100:
        # Metade esquerda: azul opaco (0, 0, 255, 255)
        # Metade direita: totalmente transparente (0, 0, 0, 0)
        img_rgba = Image.new('RGBA', (100, 100), (0, 0, 0, 0))
        for x in range(50):
            for y in range(100):
                img_rgba.putpixel((x, y), (0, 0, 255, 255))

        buf = io.BytesIO()
        img_rgba.save(buf, format='PNG')
        png_bytes = buf.getvalue()

        photo = MagicMock()
        photo.id = "photo-transparent-png"
        photo.storage_key = "photos/transparent.png"
        photo.url = None

        with patch('api.pdf_generator.get_photo_bytes', return_value=png_bytes):
            from reportlab.pdfgen import canvas
            test_canvas = canvas.Canvas(io.BytesIO())

            captured_image = []
            def capture_draw(img_reader, x, y, w, h):
                # No momento de drawImage, img_temp ainda está aberto
                captured_image.append(img_reader._image.copy())

            with patch.object(test_canvas, 'drawImage', side_effect=capture_draw):
                from api.pdf_generator import optimize_and_draw_photo
                success, err = optimize_and_draw_photo(test_canvas, photo, 0, 0, 100, 100)
                self.assertTrue(success)
                self.assertIsNone(err)

                self.assertEqual(len(captured_image), 1)
                processed_pil = captured_image[0]

                # A metade direita (que era transparente) deve ser branca e NÃO preta (0, 0, 0)
                pixel_right = processed_pil.getpixel((80, 50))
                self.assertGreaterEqual(pixel_right[0], 250)
                self.assertGreaterEqual(pixel_right[1], 250)
                self.assertGreaterEqual(pixel_right[2], 250)

                # A metade esquerda deve permanecer azul
                pixel_left = processed_pil.getpixel((20, 50))
                self.assertGreaterEqual(pixel_left[2], 200)
                self.assertLess(pixel_left[0], 50)

    def test_download_pdf_view_error_response_does_not_leak_internal_exception(self):
        """10. Resposta de erro 500 do download_pdf: mensagem genérica segura sem vazar str(e)"""
        self.client.force_authenticate(user=self.user_a)

        with patch('api.views.InspectionViewSet.generate_inspection_pdf') as mock_gen:
            mock_gen.side_effect = RuntimeError("DATABASE_PASSWORD_SECRET_LEAK_LOCAL_PATH_C:/secret.key")
            response = self.client.get(f"/api/inspections/{self.inspection.id}/download_pdf/")

            self.assertEqual(response.status_code, 500)
            data = response.json()
            self.assertIn('error', data)
            # A mensagem deve ser amigável e segura
            self.assertEqual(data['error'], 'Não foi possível gerar o PDF da vistoria. Tente novamente em alguns instantes.')
            # Confirma que a exceção interna com o segredo NÃO foi vazada
            self.assertNotIn("DATABASE_PASSWORD_SECRET_LEAK", data['error'])
            self.assertNotIn("secret.key", data['error'])

    def test_pdf_header_uses_tenant_or_vistoria_pro_fallback(self):
        """11. Cabeçalho e rodapé do PDF usam o nome da empresa/Tenant dinamicamente com fallback Vistoria Pro."""
        # Caso 1: company_name preenchido na vistoria
        self.inspection.company_name = "Imobiliária Horizonte"
        self.inspection.save()
        buf_custom = generate_inspection_pdf(self.inspection)
        text_custom = "".join(p.extract_text() or "" for p in PdfReader(io.BytesIO(buf_custom.getvalue())).pages)
        self.assertIn("IMOBILIÁRIA HORIZONTE", text_custom)
        self.assertNotIn("TRICASE", text_custom.upper())

        # Caso 2: sem company_name e sem tenant -> fallback "Vistoria Pro"
        insp_fallback = Inspection.objects.create(
            tenant=None,
            company_name="",
            property_address="Rua Teste, 10",
            type="entrada"
        )
        buf_fallback = generate_inspection_pdf(insp_fallback)
        text_fallback = "".join(p.extract_text() or "" for p in PdfReader(io.BytesIO(buf_fallback.getvalue())).pages)
        self.assertIn("VISTORIA PRO", text_fallback)
        self.assertNotIn("TRICASE", text_fallback.upper())

