import uuid
from unittest.mock import patch
from django.test import TestCase
from rest_framework.test import APIClient
from rest_framework import status

from api.models import CustomUser, Tenant, Inspection, Section, InspectionItem, Photo
from api.serializers import PhotoSerializer, InspectionItemSerializer


class PhotoAnalysisAndRefreshUrlsTest(TestCase):
    def setUp(self):
        self.client = APIClient()

        # Tenant A
        self.tenant_a = Tenant.objects.create(name="Tenant A")
        self.user_a = CustomUser.objects.create_user(
            username="user_a",
            email="user_a@test.com",
            password="password123",
            role="vistoriador",
            tenant=self.tenant_a
        )

        # Tenant B
        self.tenant_b = Tenant.objects.create(name="Tenant B")
        self.user_b = CustomUser.objects.create_user(
            username="user_b",
            email="user_b@test.com",
            password="password123",
            role="vistoriador",
            tenant=self.tenant_b
        )

        # Inspection Tenant A
        self.inspection_a = Inspection.objects.create(
            tenant=self.tenant_a,
            type='entrada',
            inspector=self.user_a
        )
        self.section_a = Section.objects.create(inspection=self.inspection_a, name="Sala")
        self.item_a = InspectionItem.objects.create(section=self.section_a, name="Porta Principal")

        # Photos Tenant A
        self.photo_a1 = Photo.objects.create(
            item=self.item_a,
            storage_key=f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/{uuid.uuid4()}.jpg",
            analysis_status='nao_analisada'
        )
        self.photo_a2 = Photo.objects.create(
            item=self.item_a,
            storage_key=f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/{uuid.uuid4()}.jpg",
            analysis_status='analisada'
        )
        self.photo_legacy_a = Photo.objects.create(
            item=self.item_a,
            url="data:image/jpeg;base64,LEGACY",
            storage_key=None,
            analysis_status='nao_analisada'
        )

        # Inspection Tenant B
        self.inspection_b = Inspection.objects.create(
            tenant=self.tenant_b,
            type='entrada',
            inspector=self.user_b
        )
        self.section_b = Section.objects.create(inspection=self.inspection_b, name="Quarto")
        self.item_b = InspectionItem.objects.create(section=self.section_b, name="Janela")
        self.photo_b = Photo.objects.create(
            item=self.item_b,
            storage_key=f"tenant/{self.tenant_b.id}/inspection/{self.inspection_b.id}/photo/{uuid.uuid4()}.jpg",
            analysis_status='nao_analisada'
        )

    # =========================================================================
    # 1. TESTES DO MODELO E SERIALIZER: Photo.analysis_status
    # =========================================================================
    def test_photo_default_analysis_status_is_nao_analisada(self):
        """Nova Photo deve ter status 'nao_analisada' por padrão."""
        new_photo = Photo.objects.create(item=self.item_a)
        self.assertEqual(new_photo.analysis_status, 'nao_analisada')

    def test_photo_serializer_includes_analysis_status(self):
        """PhotoSerializer deve expor analysis_status."""
        self.photo_a1.analysis_status = 'analisando'
        self.photo_a1.save()
        data = PhotoSerializer(self.photo_a1).data
        self.assertEqual(data.get('analysis_status'), 'analisando')

    # =========================================================================
    # 2. TESTES DO SERIALIZER: InspectionItemSerializer.analysis_status derivado
    # =========================================================================
    def test_item_analysis_status_when_no_photos(self):
        """Item sem fotos deve retornar 'nao_analisada'."""
        empty_item = InspectionItem.objects.create(section=self.section_a, name="Teto")
        data = InspectionItemSerializer(empty_item).data
        self.assertEqual(data.get('analysis_status'), 'nao_analisada')

    def test_item_analysis_status_when_photo_analyzing(self):
        """Se qualquer foto estiver 'analisando', status do item deve ser 'analisando'."""
        item = InspectionItem.objects.create(section=self.section_a, name="Piso")
        Photo.objects.create(item=item, analysis_status='nao_analisada')
        Photo.objects.create(item=item, analysis_status='analisando')
        data = InspectionItemSerializer(item).data
        self.assertEqual(data.get('analysis_status'), 'analisando')

    def test_item_analysis_status_when_photo_failed(self):
        """Se houver foto em 'falha' e nenhuma 'analisando', item deve indicar 'falha'."""
        item = InspectionItem.objects.create(section=self.section_a, name="Tomada")
        Photo.objects.create(item=item, analysis_status='analisada')
        Photo.objects.create(item=item, analysis_status='falha')
        data = InspectionItemSerializer(item).data
        self.assertEqual(data.get('analysis_status'), 'falha')

    def test_item_analysis_status_when_photos_analyzed(self):
        """Se fotos estiverem 'analisada' sem falhas ou em andamento, item deve ser 'analisada'."""
        item = InspectionItem.objects.create(section=self.section_a, name="Fechadura")
        Photo.objects.create(item=item, analysis_status='analisada')
        data = InspectionItemSerializer(item).data
        self.assertEqual(data.get('analysis_status'), 'analisada')

    # =========================================================================
    # 3. TESTES DE SEGURANÇA E MULTI-TENANT: refresh_photo_urls
    # =========================================================================
    def test_refresh_urls_unauthenticated_returns_401(self):
        """Acesso não autenticado deve retornar 401."""
        url = f"/api/inspections/{self.inspection_a.id}/refresh-photo-urls/"
        res = self.client.post(url, {}, format='json')
        self.assertEqual(res.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_refresh_urls_cross_tenant_access_blocked_404(self):
        """Usuário do Tenant B não pode renovar URLs de fotos da vistoria do Tenant A (404)."""
        self.client.force_authenticate(user=self.user_b)
        url = f"/api/inspections/{self.inspection_a.id}/refresh-photo-urls/"
        res = self.client.post(url, {}, format='json')
        self.assertEqual(res.status_code, status.HTTP_404_NOT_FOUND)

    @patch('api.storage_adapter.generate_presigned_get')
    def test_refresh_urls_success_authorized_tenant(self, mock_presigned):
        """Usuário autorizado recebe URLs pré-assinadas apenas para fotos com storage_key."""
        mock_presigned.side_effect = lambda key: f"https://mock-r2/{key}?signed=true"

        self.client.force_authenticate(user=self.user_a)
        url = f"/api/inspections/{self.inspection_a.id}/refresh-photo-urls/"
        res = self.client.post(url, {}, format='json')

        self.assertEqual(res.status_code, status.HTTP_200_OK)
        data = res.json()
        self.assertEqual(data['inspection_id'], str(self.inspection_a.id))
        urls = data['urls']

        # photo_a1 e photo_a2 devem estar presentes com URLs geradas
        self.assertIn(str(self.photo_a1.id), urls)
        self.assertIn(str(self.photo_a2.id), urls)
        self.assertTrue(urls[str(self.photo_a1.id)].startswith("https://mock-r2/"))
        
        # photo_legacy_a não possui storage_key, portanto não deve receber URL pré-assinada
        self.assertNotIn(str(self.photo_legacy_a.id), urls)
        
        # Foto do Tenant B NUNCA deve estar na resposta
        self.assertNotIn(str(self.photo_b.id), urls)

    @patch('api.storage_adapter.generate_presigned_get')
    def test_refresh_urls_filter_by_photo_ids(self, mock_presigned):
        """Pode solicitar renovação de IDs específicos da vistoria."""
        mock_presigned.side_effect = lambda key: f"https://mock-r2/{key}?signed=true"

        self.client.force_authenticate(user=self.user_a)
        url = f"/api/inspections/{self.inspection_a.id}/refresh-photo-urls/"
        payload = {"photo_ids": [str(self.photo_a1.id)]}
        res = self.client.post(url, payload, format='json')

        self.assertEqual(res.status_code, status.HTTP_200_OK)
        urls = res.json()['urls']
        self.assertIn(str(self.photo_a1.id), urls)
        self.assertNotIn(str(self.photo_a2.id), urls)

    @patch('api.storage_adapter.generate_presigned_get')
    def test_refresh_urls_ignores_foreign_photo_ids(self, mock_presigned):
        """Se o cliente enviar ID de foto pertencente a outro tenant, o ID é ignorado e não vaza."""
        mock_presigned.side_effect = lambda key: f"https://mock-r2/{key}?signed=true"

        self.client.force_authenticate(user=self.user_a)
        url = f"/api/inspections/{self.inspection_a.id}/refresh-photo-urls/"
        
        # Tenta injetar o ID da foto do Tenant B
        payload = {"photo_ids": [str(self.photo_a1.id), str(self.photo_b.id), str(uuid.uuid4())]}
        res = self.client.post(url, payload, format='json')

        self.assertEqual(res.status_code, status.HTTP_200_OK)
        urls = res.json()['urls']
        self.assertIn(str(self.photo_a1.id), urls)
        self.assertNotIn(str(self.photo_b.id), urls) # Bloqueado/ignorado estritamente

    def test_refresh_urls_invalid_photo_ids_format_returns_400(self):
        """photo_ids inválido (não lista) deve retornar 400 Bad Request."""
        self.client.force_authenticate(user=self.user_a)
        url = f"/api/inspections/{self.inspection_a.id}/refresh-photo-urls/"
        res = self.client.post(url, {"photo_ids": "not-a-list"}, format='json')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    # =========================================================================
    # 4. TESTES DA ETAPA 2: PERSISTÊNCIA, REANÁLISE E CONCORRÊNCIA NA IA
    # =========================================================================
    @patch('api.views.analyze_image')
    def test_ai_analyze_image_persistence_and_status(self, mock_analyze):
        """Sucesso na análise persiste status 'analisada', legenda e sugestões no banco."""
        mock_analyze.return_value = {
            'item_detectado': 'Fechadura Digital',
            'material_aparente': 'Metal escovado',
            'anomalia_identificada': 'Desgaste superficial no leitor',
            'status_sugerido': 'Regular',
            'legenda_curta': 'Fechadura em estado regular',
            'gravidade': 'baixa'
        }

        self.client.force_authenticate(user=self.user_a)
        url = "/api/ai/analyze-image/"
        payload = {
            "inspection_id": str(self.inspection_a.id),
            "photo_id": str(self.photo_a1.id),
            "image": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        }
        res = self.client.post(url, payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)

        self.photo_a1.refresh_from_db()
        self.assertEqual(self.photo_a1.analysis_status, 'analisada')
        self.assertEqual(self.photo_a1.description, 'Fechadura em estado regular')

        self.item_a.refresh_from_db()
        self.assertEqual(self.item_a.ai_suggested_status, 'Regular')
        self.assertIn('Fechadura Digital', self.item_a.ai_suggested_description)
        # item.description original do usuário não deve ser corrompido
        self.assertIsNone(self.item_a.description)

    @patch('api.views.analyze_image')
    def test_ai_analyze_image_reanalysis_failure_preserves_previous_status(self, mock_analyze):
        """Reanálise com falha deve PRESERVAR a análise anterior válida da foto."""
        self.photo_a2.analysis_status = 'analisada'
        self.photo_a2.description = 'Legenda prévia consolidada'
        self.photo_a2.save()

        mock_analyze.side_effect = RuntimeError("Falha simulada na API de IA")

        self.client.force_authenticate(user=self.user_a)
        url = "/api/ai/analyze-image/"
        payload = {
            "inspection_id": str(self.inspection_a.id),
            "photo_id": str(self.photo_a2.id),
            "image": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        }
        res = self.client.post(url, payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)

        self.photo_a2.refresh_from_db()
        # DEVE continuar 'analisada' e com a legenda anterior preservada!
        self.assertEqual(self.photo_a2.analysis_status, 'analisada')
        self.assertEqual(self.photo_a2.description, 'Legenda prévia consolidada')

    @patch('api.views.analyze_image')
    def test_ai_analyze_image_first_failure_sets_falha(self, mock_analyze):
        """Primeira análise que falha transita de 'nao_analisada' para 'falha'."""
        self.photo_a1.analysis_status = 'nao_analisada'
        self.photo_a1.save()

        mock_analyze.side_effect = RuntimeError("Erro no provedor")

        self.client.force_authenticate(user=self.user_a)
        url = "/api/ai/analyze-image/"
        payload = {
            "inspection_id": str(self.inspection_a.id),
            "photo_id": str(self.photo_a1.id),
            "image": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        }
        res = self.client.post(url, payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)

        self.photo_a1.refresh_from_db()
        self.assertEqual(self.photo_a1.analysis_status, 'falha')

    @patch('api.views.analyze_image')
    def test_ai_analyze_four_photos_concurrently_associated_correctly(self, mock_analyze):
        """Simula 4 fotos analisadas e confirma que cada resultado fica com a foto/item correto."""
        # Cria 4 itens e 4 fotos distintas
        items = []
        photos = []
        for i in range(4):
            it = InspectionItem.objects.create(section=self.section_a, name=f"Item {i+1}")
            ph = Photo.objects.create(
                item=it,
                storage_key=f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/{uuid.uuid4()}.jpg",
                analysis_status='nao_analisada'
            )
            items.append(it)
            photos.append(ph)

        def mock_side_effect(b_data, mime_type, **kwargs):
            ph = kwargs.get('photo')
            return {
                'item_detectado': f"Detectado {ph.id}",
                'material_aparente': 'Madeira',
                'anomalia_identificada': f"Anomalia {ph.id}",
                'status_sugerido': 'Bom',
                'legenda_curta': f"Legenda {ph.id}",
                'gravidade': 'baixa'
            }
        mock_analyze.side_effect = mock_side_effect

        self.client.force_authenticate(user=self.user_a)
        url = "/api/ai/analyze-image/"

        # Dispara as 4 análises
        for i in range(4):
            ph = photos[i]
            res = self.client.post(url, {
                "inspection_id": str(self.inspection_a.id),
                "photo_id": str(ph.id),
                "image": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
            }, format='json')
            self.assertEqual(res.status_code, status.HTTP_200_OK)

        # Confirma que cada foto e item mantém seus dados isolados
        for i in range(4):
            ph = photos[i]
            it = items[i]
            ph.refresh_from_db()
            it.refresh_from_db()
            self.assertEqual(ph.analysis_status, 'analisada')
            self.assertEqual(ph.description, f"Legenda {ph.id}")
            self.assertIn(f"Detectado {ph.id}", it.ai_suggested_description)
            self.assertIn(f"Anomalia {ph.id}", it.ai_suggested_description)

    @patch('api.views.analyze_image')
    def test_ai_analyze_failure_of_one_while_others_succeed(self, mock_analyze):
        """Simula falha de uma análise enquanto outras três têm sucesso."""
        photos = []
        for i in range(4):
            it = InspectionItem.objects.create(section=self.section_a, name=f"Item Multi {i+1}")
            ph = Photo.objects.create(item=it, analysis_status='nao_analisada')
            photos.append(ph)

        def mock_side_effect(b_data, mime_type, **kwargs):
            ph = kwargs.get('photo')
            if ph.id == photos[2].id:
                raise RuntimeError("Falha exclusiva na foto 3")
            return {
                'item_detectado': f"Item {ph.id}",
                'material_aparente': 'Vidro',
                'anomalia_identificada': 'Trinca',
                'status_sugerido': 'Ruim',
                'legenda_curta': f"Legenda {ph.id}",
                'gravidade': 'media'
            }
        mock_analyze.side_effect = mock_side_effect

        self.client.force_authenticate(user=self.user_a)
        url = "/api/ai/analyze-image/"

        # Executa as 4
        res0 = self.client.post(url, {"inspection_id": str(self.inspection_a.id), "photo_id": str(photos[0].id), "image": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="}, format='json')
        res1 = self.client.post(url, {"inspection_id": str(self.inspection_a.id), "photo_id": str(photos[1].id), "image": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="}, format='json')
        res2 = self.client.post(url, {"inspection_id": str(self.inspection_a.id), "photo_id": str(photos[2].id), "image": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="}, format='json')
        res3 = self.client.post(url, {"inspection_id": str(self.inspection_a.id), "photo_id": str(photos[3].id), "image": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="}, format='json')

        self.assertEqual(res0.status_code, status.HTTP_200_OK)
        self.assertEqual(res1.status_code, status.HTTP_200_OK)
        self.assertEqual(res2.status_code, status.HTTP_500_INTERNAL_SERVER_ERROR)
        self.assertEqual(res3.status_code, status.HTTP_200_OK)

        photos[0].refresh_from_db()
        photos[1].refresh_from_db()
        photos[2].refresh_from_db()
        photos[3].refresh_from_db()

        self.assertEqual(photos[0].analysis_status, 'analisada')
        self.assertEqual(photos[1].analysis_status, 'analisada')
        self.assertEqual(photos[2].analysis_status, 'falha') # Foto 3 falhou
        self.assertEqual(photos[3].analysis_status, 'analisada')

    def test_ai_analyze_cross_tenant_isolation_forbidden(self):
        """Usuário do Tenant B não pode solicitar análise de foto do Tenant A (403)."""
        self.client.force_authenticate(user=self.user_b)
        url = "/api/ai/analyze-image/"
        payload = {
            "inspection_id": str(self.inspection_a.id),
            "photo_id": str(self.photo_a1.id),
            "image": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        }
        res = self.client.post(url, payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

        self.photo_a1.refresh_from_db()
        # Permanece inalterada
        self.assertEqual(self.photo_a1.analysis_status, 'nao_analisada')

    def test_inspection_fetch_persists_photo_analysis_status(self):
        """Ao buscar a vistoria completa, status da foto e derivado do item refletem o banco."""
        self.photo_a1.analysis_status = 'analisada'
        self.photo_a1.save()

        self.client.force_authenticate(user=self.user_a)
        url = f"/api/inspections/{self.inspection_a.id}/"
        res = self.client.get(url)
        self.assertEqual(res.status_code, status.HTTP_200_OK)

        data = res.json()
        section_data = data['sections'][0]
        item_data = section_data['items'][0]
        self.assertEqual(item_data['analysis_status'], 'analisada')

        photo_data_1 = next(p for p in item_data['photos'] if p['id'] == str(self.photo_a1.id))
        self.assertEqual(photo_data_1['analysis_status'], 'analisada')

