import uuid
import base64
from unittest.mock import patch, MagicMock
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework import status
from api.models import (
    Tenant, CustomUser, Inspection, Section, InspectionItem, Photo, DeltaAnalysis, AIAnalysisLog
)



def fake_thread_start(self):
    self._target(*self._args, **self._kwargs)


from api.models import AIAnalysisLog, DeltaAnalysis, Photo

def create_mock_ai_log(ret_dict):
    correlation_id = ret_dict.get('correlation_id')
    if correlation_id:
        log = AIAnalysisLog.objects.create(
            correlation_id=correlation_id,
            photo_id=Photo.objects.last().id if Photo.objects.exists() else None,
            raw_response=ret_dict,
            prompt_version='v2',
            schema_version='v1',
            status='success',
            model_used='gemini'
        )
    return ret_dict

def create_mock_delta_log(ret_dict):
    correlation_id = ret_dict.get('correlation_id')
    if correlation_id:
        log = AIAnalysisLog.objects.create(
            correlation_id=correlation_id,
            photo_id=Photo.objects.last().id if Photo.objects.exists() else None,
            raw_response=ret_dict,
            prompt_version='v2',
            schema_version='v1',
            status='success',
            model_used='gemini',
            analysis_type='delta'
        )
    return ret_dict

class AnalyzeExitPhotoTest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.tenant = Tenant.objects.create(name="Imobiliária Teste", slug="IBTEST")
        self.user = CustomUser.objects.create_user(
            username="vistoriador_exit",
            email="exit@teste.com",
            password="password123",
            tenant=self.tenant,
            first_name="Lucas",
            last_name="Medeiros"
        )
        self.client.force_authenticate(user=self.user)

        # 1. Vistoria de Entrada
        self.entry_inspection = Inspection.objects.create(
            tenant=self.tenant,
            type='entrada',
            status='concluida',
            company_name='Imobiliária Teste',
            property_address='Av. Paulista, 1000',
            date=timezone.now().date(),
            overall_conservation_state='Bom'
        )
        self.entry_section = Section.objects.create(
            inspection=self.entry_inspection,
            name='Quarto Principal'
        )
        self.entry_item = InspectionItem.objects.create(
            section=self.entry_section,
            name='Porta de Entrada',
            status='Bom',
            description='Porta de madeira envernizada sem marcas.'
        )

        # 2. Vistoria de Saída
        self.exit_inspection = Inspection.objects.create(
            tenant=self.tenant,
            type='saida',
            linked_entry_inspection=self.entry_inspection,
            status='rascunho',
            overall_conservation_state=None,
            property_address='Av. Paulista, 1000'
        )
        self.exit_section = Section.objects.create(
            inspection=self.exit_inspection,
            name='Quarto Principal'
        )
        self.exit_item = InspectionItem.objects.create(
            section=self.exit_section,
            name='Porta de Entrada',
            status=None,
            description=None,
            entry_status=self.entry_item.status,
            entry_description=self.entry_item.description,
            linked_entry_item=self.entry_item,
            ai_evidence_insufficient=False,
            status_changed=False
        )

        self.fake_image_b64 = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCABkAGQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD2Kiiivw09MKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA//Z"
        self.url = "/api/ai/analyze-exit-photo/"
        patcher = patch('threading.Thread.start', new=fake_thread_start)
        self.addCleanup(patcher.stop)
        self.mock_thread = patcher.start()

    def assert_async_flow(self, payload, expected_status=status.HTTP_202_ACCEPTED, expect_delta=False, expect_error=False, force_post_status=None):
        response = self.client.post(self.url, data=payload, format='json')
        if force_post_status:
            self.assertEqual(response.status_code, force_post_status)
        else:
            self.assertEqual(response.status_code, expected_status)
        
        data = response.json()
        
        if response.status_code == status.HTTP_500_INTERNAL_SERVER_ERROR:
            return data
            
        if expected_status == status.HTTP_202_ACCEPTED or expected_status == status.HTTP_200_OK:
            self.assertIn("individual", data)
            self.assertIn("delta", data)
            
            job_ind_id = data["individual"]["job_id"]
            status_resp = self.client.get(f"/api/ai/jobs/{job_ind_id}/")
            self.assertEqual(status_resp.status_code, status.HTTP_200_OK)
            ind_data = status_resp.json()
            if not expect_error:
                self.assertEqual(ind_data["status"], "completed", f"JOB FAILED: {ind_data.get('error')} | msg: {ind_data.get('message')}")
            data["individual"]["result"] = ind_data.get("result")
            
            if expect_delta and data["delta"]["status"] != "not_applicable":
                job_delta_id = data["delta"]["job_id"]
                if job_delta_id:
                    delta_resp = self.client.get(f"/api/ai/jobs/{job_delta_id}/")
                    self.assertEqual(delta_resp.status_code, status.HTTP_200_OK)
                    delta_data = delta_resp.json()
                    self.assertEqual(delta_data["status"], "completed")
                    data["delta"]["result"] = delta_data.get("result")

                    
        return data


    @patch('api.services.ai_job_runner.analyze_image_delta')
    @patch('api.services.ai_job_runner.analyze_image')
    def test_a_photo_exit_no_match(self, mock_individual, mock_delta):
        """A. Foto de saída sem correspondente na entrada -> executa individual, não executa Delta."""
        mock_individual.side_effect = lambda *args, **kwargs: create_mock_ai_log({
            "item_detectado": "porta de madeira",
            "material_aparente": "madeira",
            "anomalia_identificada": "risco superficial",
            "status_sugerido": "Regular",
            "legenda_curta": "Porta com risco leve",
            "gravidade": "baixa",
            "requires_human_review": False,
            "correlation_id": str(uuid.uuid4())
        })

        payload = {
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "superior",
            "mime_type": "image/webp"
        }

        data = self.assert_async_flow(payload)
        self.assertEqual(data["pairing_status"], "no_match")
        self.assertEqual(data["match_count"], 0)
        self.assertEqual(data["delta"]["status"], "not_applicable")
        self.assertIsNotNone(data["individual"]["result"])

        mock_individual.assert_called_once()
        mock_delta.assert_not_called()

        # Verifica criação da foto
        self.assertEqual(Photo.objects.filter(item=self.exit_item, view_key="superior").count(), 1)

    @patch('api.services.ai_job_runner.analyze_image_delta')
    @patch('api.services.ai_job_runner.analyze_image')
    def test_b_exactly_one_match(self, mock_individual, mock_delta):
        """B. Exatamente uma correspondente na entrada -> executa individual + Delta."""
        # Criar exatamente 1 foto de entrada com view_key='frontal'
        Photo.objects.create(
            item=self.entry_item,
            url=f"data:image/webp;base64,{self.fake_image_b64}",
            view_key="frontal",
            description="Foto frontal da entrada"
        )

        mock_individual.side_effect = lambda *args, **kwargs: create_mock_ai_log({
            "item_detectado": "porta de madeira",
            "material_aparente": "madeira",
            "anomalia_identificada": "desgaste na fechadura",
            "status_sugerido": "Regular",
            "legenda_curta": "Fechadura com folga",
            "gravidade": "baixa",
            "requires_human_review": False,
            "correlation_id": str(uuid.uuid4())
        })

        delta_corr_id = str(uuid.uuid4())
        mock_delta.side_effect = lambda *args, **kwargs: create_mock_delta_log({
            "comparacao_possivel": True,
            "classificacao_comparativa": "novo",
            "desgaste_natural": "sim",
            "descricao_comparativa": "Desgaste leve novo na fechadura",
            "observacao_para_revisao_humana": "Compatível com tempo de uso",
            "correlation_id": delta_corr_id
        })

        payload = {
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "frontal",
            "mime_type": "image/webp"
        }

        data = self.assert_async_flow(payload, expect_delta=True)
        self.assertEqual(data["pairing_status"], "paired")
        self.assertEqual(data["match_count"], 1)
        
        self.assertEqual(data["delta"]["result"]["classificacao_comparativa"], "novo")

        mock_individual.assert_called_once()
        mock_delta.assert_called_once()

        # Verifica se DeltaAnalysis foi criado no banco
        self.assertEqual(DeltaAnalysis.objects.filter(item=self.exit_item).count(), 1)

    @patch('api.services.ai_job_runner.analyze_image_delta')
    @patch('api.services.ai_job_runner.analyze_image')
    def test_c_two_matches_ambiguity_block(self, mock_individual, mock_delta):
        """C. Duas correspondentes com mesmo view_key -> bloqueio por ambiguidade, Delta não executa."""
        # Criar 2 fotos de entrada com mesmo view_key='frontal'
        Photo.objects.create(item=self.entry_item, url="http://foto1.jpg", view_key="frontal")
        Photo.objects.create(item=self.entry_item, url="http://foto2.jpg", view_key="frontal")

        mock_individual.side_effect = lambda *args, **kwargs: create_mock_ai_log({
            "item_detectado": "porta de madeira",
            "material_aparente": "madeira",
            "anomalia_identificada": "nenhuma anomalia",
            "status_sugerido": "Bom",
            "legenda_curta": "Porta em bom estado",
            "gravidade": "baixa",
            "requires_human_review": False,
            "correlation_id": str(uuid.uuid4())
        })

        payload = {
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "frontal",
            "mime_type": "image/webp"
        }

        data = self.assert_async_flow(payload)
        self.assertEqual(data["pairing_status"], "ambiguous")
        self.assertEqual(data["match_count"], 2)
        self.assertIn("ambiguity_warning", data)
        self.assertEqual(data["delta"]["status"], "not_applicable")

        mock_individual.assert_called_once()
        mock_delta.assert_not_called()
        self.assertEqual(DeltaAnalysis.objects.filter(item=self.exit_item).count(), 0)

    @patch('api.services.ai_job_runner.analyze_image')
    def test_d_ai_returns_na_sets_evidence_insufficient(self, mock_individual):
        """D. IA retorna N/A por evidência insuficiente -> ai_evidence_insufficient=True."""
        mock_individual.side_effect = lambda *args, **kwargs: create_mock_ai_log({
            "item_detectado": "não identificável",
            "material_aparente": "não identificável",
            "anomalia_identificada": "Foto desfocada e escura",
            "status_sugerido": "N/A",
            "legenda_curta": "Imagem insuficiente para avaliar",
            "gravidade": "baixa",
            "requires_human_review": True,
            "correlation_id": str(uuid.uuid4())
        })

        payload = {
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "detalhe",
            "mime_type": "image/webp"
        }

        data = self.assert_async_flow(payload)

        self.exit_item.refresh_from_db()
        self.assertTrue(self.exit_item.ai_evidence_insufficient)
        self.assertEqual(self.exit_item.ai_suggested_status, "N/A")
        self.assertIsNone(self.exit_item.status) # Continua None

    @patch.dict('os.environ', {'GEMINI_API_KEY': 'fake-test-key'})
    @patch('api.ai_service.genai.Client')
    def test_e_gemini_error_logs_error(self, mock_genai_client):
        """E. Erro no Gemini -> registra AIAnalysisLog com status='error' e correlation_id."""
        mock_instance = MagicMock()
        mock_instance.models.generate_content.side_effect = Exception("503 Service Unavailable: overloaded")
        mock_genai_client.return_value = mock_instance

        payload = {
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "frontal",
            "mime_type": "image/webp"
        }

        initial_error_logs = AIAnalysisLog.objects.filter(status="error").count()
        data = self.assert_async_flow(payload, expect_error=True)

        final_error_logs = AIAnalysisLog.objects.filter(status="error").count()
        self.assertGreater(final_error_logs, initial_error_logs)

        last_error_log = AIAnalysisLog.objects.filter(status="error").last()
        self.assertIn("503 Service Unavailable", last_error_log.error_message)
        self.assertEqual(last_error_log.item, self.exit_item)

    @patch('api.services.ai_job_runner.analyze_image_delta')
    @patch('api.services.ai_job_runner.analyze_image')
    def test_f_exit_item_status_remains_none(self, mock_individual, mock_delta):
        """F. Item de saída continua com status=None após toda a análise da IA."""
        Photo.objects.create(item=self.entry_item, url="http://foto.jpg", view_key="frontal")

        mock_individual.side_effect = lambda *args, **kwargs: create_mock_ai_log({
            "item_detectado": "porta",
            "material_aparente": "madeira",
            "anomalia_identificada": "nenhuma",
            "status_sugerido": "Bom",
            "legenda_curta": "Em bom estado",
            "gravidade": "baixa",
            "requires_human_review": False,
            "correlation_id": str(uuid.uuid4())
        })
        mock_delta.side_effect = lambda *args, **kwargs: create_mock_delta_log({
            "comparacao_possivel": True,
            "classificacao_comparativa": "sem_alteracao_relevante",
            "desgaste_natural": "indeterminado",
            "descricao_comparativa": "Sem alterações observadas",
            "observacao_para_revisao_humana": "",
            "correlation_id": str(uuid.uuid4())
        })

        payload = {
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "frontal"
        }

        data = self.assert_async_flow(payload)

        self.exit_item.refresh_from_db()
        self.assertIsNone(self.exit_item.status)
        self.assertIsNone(self.exit_item.description)
        self.assertEqual(self.exit_item.ai_suggested_status, "Bom")

    @patch('api.services.ai_job_runner.analyze_image')
    def test_g_no_ai_call_fills_item_status_automatically(self, mock_individual):
        """G. Nenhuma chamada da IA deve preencher automaticamente InspectionItem.status (para qualquer sugestão)."""
        for suggested in ["Bom", "Regular", "Ruim", "Não Conforme"]:
            mock_individual.side_effect = lambda *args, **kwargs: create_mock_ai_log({
                "item_detectado": "porta",
                "material_aparente": "madeira",
                "anomalia_identificada": f"teste {suggested}",
                "status_sugerido": suggested,
                "legenda_curta": f"Status {suggested}",
                "gravidade": "media" if suggested in ["Regular", "Ruim"] else "baixa",
                "requires_human_review": False,
                "correlation_id": str(uuid.uuid4())
        })

            payload = {
                "exit_item_id": str(self.exit_item.id),
                "image": self.fake_image_b64,
                "view_key": f"detalhe_{suggested}"
            }

            data = self.assert_async_flow(payload)

            self.exit_item.refresh_from_db()
            self.assertIsNone(
                self.exit_item.status,
                f"Falha de integridade: status preenchido automaticamente com {self.exit_item.status} quando IA sugeriu {suggested}!"
            )
            self.assertEqual(self.exit_item.ai_suggested_status, suggested)

    # =========================================================================
    # AJUSTE 1: Separação de requires_human_review e ai_evidence_insufficient
    # =========================================================================

    @patch('api.services.ai_job_runner.analyze_image')
    def test_review_por_linguagem_proibida_nao_marca_evidence_insufficient(self, mock_individual):
        """Review por linguagem proibida não deve marcar evidence_insufficient."""
        mock_individual.side_effect = lambda *args, **kwargs: create_mock_ai_log({
            "item_detectado": "parede de alvenaria",
            "material_aparente": "alvenaria",
            "anomalia_identificada": "Fissura causada por culpa do locatário",
            "status_sugerido": "N/A",
            "legenda_curta": "Dano do inquilino",
            "gravidade": "baixa",
            "requires_human_review": True,
            "prohibited_language_detected": True,
            "visual_evidence_insufficient": False,
            "correlation_id": str(uuid.uuid4())
        })

        payload = {
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "detalhe"
        }

        data = self.assert_async_flow(payload)

        self.exit_item.refresh_from_db()
        self.assertFalse(self.exit_item.ai_evidence_insufficient)
        
        self.assertTrue(data["individual"]["result"]["requires_human_review"])
        self.assertTrue(data["individual"]["result"]["prohibited_language_detected"])

    @patch('api.services.ai_job_runner.analyze_image')
    def test_review_por_item_mismatch_nao_marca_evidence_insufficient(self, mock_individual):
        """Review por item mismatch não deve marcar evidence_insufficient."""
        mock_individual.side_effect = lambda *args, **kwargs: create_mock_ai_log({
            "item_detectado": "janela de vidro",
            "material_aparente": "vidro",
            "anomalia_identificada": "vidro trincado",
            "status_sugerido": "Ruim",
            "legenda_curta": "Janela trincada",
            "gravidade": "alta",
            "requires_human_review": True,
            "item_context_mismatch": True,
            "visual_evidence_insufficient": False,
            "correlation_id": str(uuid.uuid4())
        })

        payload = {
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "detalhe"
        }

        data = self.assert_async_flow(payload)

        self.exit_item.refresh_from_db()
        self.assertFalse(self.exit_item.ai_evidence_insufficient)
        
        self.assertTrue(data["individual"]["result"]["requires_human_review"])
        self.assertTrue(data["individual"]["result"]["item_context_mismatch"])

    @patch('api.services.ai_job_runner.analyze_image')
    def test_na_por_evidencia_visual_insuficiente_marca_evidence_insufficient(self, mock_individual):
        """N/A por evidência visual insuficiente deve marcar evidence_insufficient."""
        mock_individual.side_effect = lambda *args, **kwargs: create_mock_ai_log({
            "item_detectado": "Não identificável",
            "material_aparente": "Não identificável",
            "anomalia_identificada": "Imagem escura e desfocada",
            "status_sugerido": "N/A",
            "legenda_curta": "Imagem inconclusiva",
            "gravidade": "baixa",
            "requires_human_review": False,
            "visual_evidence_insufficient": True,
            "correlation_id": str(uuid.uuid4())
        })

        payload = {
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "detalhe"
        }

        data = self.assert_async_flow(payload)

        self.exit_item.refresh_from_db()
        self.assertTrue(self.exit_item.ai_evidence_insufficient)
        

    @patch('api.services.ai_job_runner.analyze_image_delta')
    @patch('api.services.ai_job_runner.analyze_image')
    def test_delta_comparacao_impossivel_nao_marca_evidence_insufficient(self, mock_individual, mock_delta):
        """Delta comparacao_possivel=False não deve definir ai_evidence_insufficient=True se a foto individual for suficiente."""
        Photo.objects.create(
            item=self.entry_item,
            url=f"data:image/webp;base64,{self.fake_image_b64}",
            view_key="frontal"
        )

        mock_individual.side_effect = lambda *args, **kwargs: create_mock_ai_log({
            "item_detectado": "porta de madeira",
            "material_aparente": "madeira",
            "anomalia_identificada": "nenhuma",
            "status_sugerido": "Bom",
            "legenda_curta": "Porta em bom estado",
            "gravidade": "baixa",
            "requires_human_review": False,
            "visual_evidence_insufficient": False,
            "correlation_id": str(uuid.uuid4())
        })

        mock_delta.side_effect = lambda *args, **kwargs: create_mock_delta_log({
            "comparacao_possivel": False,
            "classificacao_comparativa": "indeterminado",
            "desgaste_natural": "indeterminado",
            "descricao_comparativa": "Comparação não realizada — enquadramento incompatível",
            "observacao_para_revisao_humana": "Ângulos divergentes entre entrada e saída",
            "correlation_id": str(uuid.uuid4())
        })

        payload = {
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "frontal"
        }

        data = self.assert_async_flow(payload, expect_delta=True)

        self.exit_item.refresh_from_db()
        self.assertFalse(self.exit_item.ai_evidence_insufficient)
        
        self.assertFalse(data["delta"]["result"].get("comparacao_possivel", False))
        self.assertEqual(data["delta"]["result"]["classificacao_comparativa"], "indeterminado")

    # =========================================================================
    # AJUSTE 2: Idempotência da análise de foto
    # =========================================================================

    @patch('api.services.ai_job_runner.analyze_image')
    def test_mesma_foto_repetida_nao_cria_photo_duplicada(self, mock_individual):
        """1. Mesma imagem + mesmo item + mesmo view_key + análise concluída: não cria nova Photo, reutiliza Photo e resultados."""
        corr_id = str(uuid.uuid4())

        def side_effect_analyze(image_bytes, mime_type, item_contexto, item, photo, inspection):
            AIAnalysisLog.objects.create(
                correlation_id=corr_id,
                analysis_type="simple",
                model_used="gemini-3.8-flash",
                status="success",
                raw_response={
                    "status_sugerido": "Bom",
                    "anomalia_identificada": "Sem danos",
                    "legenda_curta": "Em bom estado",
                    "gravidade": "baixa"
                },
                photo=photo,
                item=item,
                inspection=inspection
            )
            return {
                "item_detectado": "porta",
                "material_aparente": "madeira",
                "anomalia_identificada": "Sem danos",
                "status_sugerido": "Bom",
                "legenda_curta": "Em bom estado",
                "gravidade": "baixa",
                "requires_human_review": False,
                "visual_evidence_insufficient": False,
                "correlation_id": corr_id,
                "raw_response": {"status_sugerido": "Bom"}
            }

        mock_individual.side_effect = side_effect_analyze

        payload = {
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "frontal"
        }

        # Primeira requisição: cria Photo e executa análise
        data1 = self.assert_async_flow(payload)
        self.assertEqual(Photo.objects.filter(item=self.exit_item, view_key="frontal").count(), 1)
        first_photo = Photo.objects.get(item=self.exit_item, view_key="frontal")
        self.assertEqual(mock_individual.call_count, 1)

        # Segunda requisição idêntica: não cria nova Photo, reutiliza resultados
        data2 = self.assert_async_flow(payload, expected_status=status.HTTP_200_OK)
        self.assertEqual(Photo.objects.filter(item=self.exit_item, view_key="frontal").count(), 1)
        self.assertEqual(data2["photo"]["id"], str(first_photo.id))
        self.assertTrue(data2.get("reused_existing"))
        self.assertEqual(mock_individual.call_count, 1) # NÃO chamou a IA novamente!

    @patch('api.services.ai_job_runner.analyze_image')
    def test_retry_de_foto_que_falhou_reutiliza_mesma_photo(self, mock_individual):
        """2. Mesma imagem + mesmo item + mesmo view_key + análise anterior falhou: reutiliza mesma Photo, gera novo correlation_id e novo log."""
        # 1ª tentativa: falha
        mock_individual.side_effect = Exception("Falha simulada do Gemini 503")

        payload = {
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "lateral_dir"
        }

        data1 = self.assert_async_flow(payload, expect_error=True)

        # A Photo foi criada antes da chamada da IA
        self.assertEqual(Photo.objects.filter(item=self.exit_item, view_key="lateral_dir").count(), 1)
        initial_photo = Photo.objects.get(item=self.exit_item, view_key="lateral_dir")

        # Registra log de erro da 1ª tentativa (como o ai_service faria em produção)
        corr_id_err = str(uuid.uuid4())
        AIAnalysisLog.objects.create(
            correlation_id=corr_id_err,
            analysis_type="simple",
            model_used="gemini-3.8-flash",
            status="error",
            error_message="Falha simulada do Gemini 503",
            photo=initial_photo,
            item=self.exit_item,
            inspection=self.exit_inspection
        )

        # 2ª tentativa (Retry): agora tem sucesso
        corr_id_succ = str(uuid.uuid4())
        def retry_success(image_bytes, mime_type, item_contexto, item, photo, inspection):
            AIAnalysisLog.objects.create(
                correlation_id=corr_id_succ,
                analysis_type="simple",
                model_used="gemini-3.8-flash",
                status="success",
                raw_response={"status_sugerido": "Bom"},
                photo=photo,
                item=item,
                inspection=inspection
            )
            return {
                "item_detectado": "porta",
                "material_aparente": "madeira",
                "anomalia_identificada": "nenhuma",
                "status_sugerido": "Bom",
                "legenda_curta": "Em bom estado",
                "gravidade": "baixa",
                "requires_human_review": False,
                "visual_evidence_insufficient": False,
                "correlation_id": corr_id_succ,
                "raw_response": {"status_sugerido": "Bom"}
            }

        mock_individual.side_effect = retry_success

        data2 = self.assert_async_flow(payload) # Because it reused completed job

        # NÃO criou nova Photo - reutilizou a mesma!
        self.assertEqual(Photo.objects.filter(item=self.exit_item, view_key="lateral_dir").count(), 1)
        self.assertEqual(data2["photo"]["id"], str(initial_photo.id))

        # Novo AIAnalysisLog foi criado para a mesma Photo
        logs = AIAnalysisLog.objects.filter(photo=initial_photo).order_by('created_at')
        self.assertEqual(logs.count(), 2)
        self.assertEqual(logs[0].status, 'error')
        self.assertEqual(logs[1].status, 'success')
        self.assertNotEqual(logs[0].correlation_id, logs[1].correlation_id)

    @patch('api.services.ai_job_runner.analyze_image')
    def test_mesma_imagem_com_outro_view_key_cria_nova_captura(self, mock_individual):
        """3. Mesma imagem + mesmo item + view_key diferente: tratar como nova captura lógica (cria nova Photo)."""
        mock_individual.side_effect = lambda *args, **kwargs: create_mock_ai_log({
            "item_detectado": "porta",
            "material_aparente": "madeira",
            "anomalia_identificada": "nenhuma",
            "status_sugerido": "Bom",
            "legenda_curta": "Em bom estado",
            "gravidade": "baixa",
            "requires_human_review": False,
            "visual_evidence_insufficient": False,
            "correlation_id": str(uuid.uuid4())
        })

        # 1. Enviar com view_key="frontal"
        data1 = self.assert_async_flow({
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "frontal"
        })
        # 2. Enviar mesma imagem com view_key="detalhe"
        data2 = self.assert_async_flow({
            "exit_item_id": str(self.exit_item.id),
            "image": self.fake_image_b64,
            "view_key": "detalhe"
        })
        # Deve haver 2 Photos distintas criadas no banco
        self.assertEqual(Photo.objects.filter(item=self.exit_item).count(), 2)
        self.assertTrue(Photo.objects.filter(item=self.exit_item, view_key="frontal").exists())
        self.assertTrue(Photo.objects.filter(item=self.exit_item, view_key="detalhe").exists())

    @patch('api.services.ai_job_runner.analyze_image')
    def test_imagem_diferente_cria_nova_photo(self, mock_individual):
        """4. Conteúdo da imagem diferente cria nova Photo."""
        mock_individual.side_effect = lambda *args, **kwargs: create_mock_ai_log({
            "item_detectado": "porta",
            "material_aparente": "madeira",
            "anomalia_identificada": "nenhuma",
            "status_sugerido": "Bom",
            "legenda_curta": "Em bom estado",
            "gravidade": "baixa",
            "requires_human_review": False,
            "visual_evidence_insufficient": False,
            "correlation_id": str(uuid.uuid4())
        })

        img1 = self.fake_image_b64
        img2 = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCABkAGQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDi6KKK+ZP3EKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA//Z"

        # Foto 1
        data1 = self.assert_async_flow({
            "exit_item_id": str(self.exit_item.id),
            "image": img1,
            "view_key": "superior"
        })
        # Foto 2 com imagem diferente no mesmo view_key
        data2 = self.assert_async_flow({
            "exit_item_id": str(self.exit_item.id),
            "image": img2,
            "view_key": "superior"
        })
        # Devem existir 2 Photos com hashes diferentes
        photos = Photo.objects.filter(item=self.exit_item, view_key="superior")
        self.assertEqual(photos.count(), 2)
        p1, p2 = photos[0], photos[1]
        self.assertNotEqual(p1.id, p2.id)
        self.assertNotEqual(p1.content_hash, p2.content_hash)

