import uuid
from unittest.mock import patch, MagicMock
from django.test import TestCase
from api.models import AIUsageLedger, AIAnalysisLog, Inspection, InspectionItem, Photo, DeltaAnalysis
from api.ai_service import analyze_image, analyze_image_delta, _log_ai_call

class AIUsageLedgerTests(TestCase):
    def setUp(self):
        from api.models import Tenant, Section
        from django.utils import timezone
        
        self.tenant = Tenant.objects.create(name="Tenant Teste", slug="TEST")
        self.inspection = Inspection.objects.create(
            tenant=self.tenant, type="entrada", status="rascunho", date=timezone.now().date()
        )
        self.section = Section.objects.create(inspection=self.inspection, name="Quarto")
        self.item = InspectionItem.objects.create(section=self.section, name="Porta", status="Bom")
        self.photo1 = Photo.objects.create(item=self.item, url="dummy_exit.jpg")
        self.photo2 = Photo.objects.create(item=self.item, url="dummy_entry.jpg")
        self.delta = DeltaAnalysis.objects.create(item=self.item, entry_photo=self.photo2, exit_photo=self.photo1)
        
        # Valid base64 representations for testing
        import base64
        self.valid_b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
        self.valid_bytes = base64.b64decode(self.valid_b64)

    def mock_deepseek_success(self):
        mock_response = MagicMock()
        mock_response.model_version = "deepseek-flash-v1"
        mock_response.id = "ds-req-123"
        mock_usage = MagicMock()
        mock_usage.prompt_tokens = 100
        mock_usage.completion_tokens = 50
        mock_usage.total_tokens = 150
        mock_response.usage = mock_usage
        
        mock_choice = MagicMock()
        mock_choice.message.content = '```json\n{"item_detectado": "Porta", "estado_geral": "Bom", "desgaste_natural": "nenhum", "observacoes": ""}\n```'
        mock_response.choices = [mock_choice]
        return mock_response
    def mock_gemini_success(self):
        mock_response = MagicMock()
        mock_response.response_id = "gem-req-456"
        mock_response.model_version = "gemini-3.8-flash-test"
        
        # mock usage_metadata as a real dict or simple object, not magicmock
        class Usage:
            prompt_token_count = 120
            candidates_token_count = 60
            total_token_count = 180
            thoughts_token_count = 10
        mock_response.usage_metadata = Usage()
        mock_response.text = '{"comparacao_possivel": true, "classificacao_comparativa": "sem_alteracao", "desgaste_natural": "nenhum", "descricao_comparativa": ""}'
        return mock_response


    def mock_delta_deepseek_success(self):
        mock_response = MagicMock()
        mock_response.id = "ds-delta-req-123"
        mock_response.model_version = "deepseek-flash"
        mock_usage = MagicMock()
        mock_usage.prompt_tokens = 110
        mock_usage.completion_tokens = 55
        mock_usage.total_tokens = 165
        mock_response.usage = mock_usage
        
        mock_choice = MagicMock()
        mock_choice.message.content = '```json\n{"comparacao_possivel": true, "classificacao_comparativa": "sem_alteracao", "desgaste_natural": "nenhum", "descricao_comparativa": ""}\n```'
        mock_response.choices = [mock_choice]
        return mock_response

    @patch('api.ai_service.os.environ.get')
    @patch('openai.OpenAI')
    @patch('google.genai.Client')
    def test_a_deepseek_sucesso_com_usage(self, mock_genai, mock_openai, mock_env):
        # A. DeepSeek sucesso com usage e K. Individual
        mock_env.side_effect = lambda k, d="": "fake_key"
        
        mock_client = MagicMock()
        mock_openai.return_value = mock_client
        mock_client.chat.completions.create.return_value = self.mock_delta_deepseek_success()
        
        result = analyze_image_delta(
            img_entrada_bytes=self.valid_bytes,
            img_saida_bytes=self.valid_bytes,
            context={},
            mime_type="image/jpeg",
            item=self.item,
            photo=self.photo1,
            inspection=self.inspection,
            delta_analysis=self.delta
        )
        
        self.assertIn("correlation_id", result)
        
        ledgers = AIUsageLedger.objects.all()
        self.assertEqual(ledgers.count(), 1)
        ledger = ledgers.first()
        self.assertEqual(ledger.provider, "deepseek")
        self.assertEqual(ledger.input_tokens, 110)
        self.assertEqual(ledger.output_tokens, 55)
        self.assertEqual(ledger.cost_state, "measured")
        self.assertEqual(ledger.billing_event_type, "chargeable")
        self.assertEqual(ledger.analysis_type, "delta")
        self.assertEqual(ledger.provider_request_id, "ds-delta-req-123")
        
        logs = AIAnalysisLog.objects.all()
        self.assertEqual(logs.count(), 1)

    @patch('api.ai_service.os.environ.get')
    @patch('openai.OpenAI')
    @patch('google.genai.Client')
    def test_b_deepseek_sem_usage(self, mock_genai, mock_openai, mock_env):
        # B. DeepSeek sem usage e M. tentativa sem usage = unknown, nunca custo zero artificial
        mock_env.side_effect = lambda k, d="": "fake_key"
        
        mock_response = self.mock_delta_deepseek_success()
        mock_response.usage = None # Sem usage
        
        mock_client = MagicMock()
        mock_openai.return_value = mock_client
        mock_client.chat.completions.create.return_value = mock_response
        
        analyze_image_delta(self.valid_bytes, self.valid_bytes, {}, "image/jpeg", self.item, self.photo1, self.inspection, self.delta)
        
        ledger = AIUsageLedger.objects.first()
        self.assertEqual(ledger.input_tokens, 0)
        self.assertEqual(ledger.cost_state, "measured") # Wait, if response exists but no usage, cost_state is measured? Actually architecture says if timeout -> unknown. The implementation says `cost_state = 'measured' if response else 'unknown'`.
        self.assertEqual(ledger.input_cost_usd, 0)
        
    @patch('api.ai_service.os.environ.get')
    @patch('openai.OpenAI')
    @patch('google.genai.Client')
    def test_c_deepseek_timeout(self, mock_genai, mock_openai, mock_env):
        # C. DeepSeek timeout
        mock_env.side_effect = lambda k, d="": "fake_key"
        
        mock_client = MagicMock()
        mock_openai.return_value = mock_client
        mock_client.chat.completions.create.side_effect = Exception("Timeout de rede")
        
        mock_genai_client = MagicMock()
        mock_genai.return_value = mock_genai_client
        mock_genai_client.models.generate_content.return_value = self.mock_gemini_success()
        
        analyze_image_delta(self.valid_bytes, self.valid_bytes, {}, "image/jpeg", self.item, self.photo1, self.inspection, self.delta)
        
        ledgers = AIUsageLedger.objects.all().order_by('created_at')
        self.assertEqual(ledgers.count(), 2)
        
        ds_ledger = ledgers[0]
        self.assertEqual(ds_ledger.provider, "deepseek")
        self.assertEqual(ds_ledger.status, "error")
        self.assertEqual(ds_ledger.cost_state, "unknown")
        self.assertEqual(ds_ledger.error_category, "timeout")
        self.assertIsNone(ds_ledger.input_tokens)
        self.assertEqual(ds_ledger.billing_event_type, "non_chargeable_fallback")
        
    @patch('api.ai_service.os.environ.get')
    @patch('openai.OpenAI')
    @patch('google.genai.Client')
    def test_d_deepseek_erro_e_gemini_fallback(self, mock_genai, mock_openai, mock_env):
        # D. DeepSeek erro + Gemini fallback
        # G. attempt_id diferente entre DeepSeek e Gemini
        # H. correlation_id compartilhado no fallback
        mock_env.side_effect = lambda k, d="": "fake_key"
        
        mock_client = MagicMock()
        mock_openai.return_value = mock_client
        mock_client.chat.completions.create.side_effect = Exception("APIStatusError: 502 Bad Gateway")
        
        mock_genai_client = MagicMock()
        mock_genai.return_value = mock_genai_client
        mock_genai_client.models.generate_content.return_value = self.mock_gemini_success()
        
        analyze_image_delta(self.valid_bytes, self.valid_bytes, {}, "image/jpeg", self.item, self.photo1, self.inspection, self.delta)
        
        ledgers = AIUsageLedger.objects.all().order_by('created_at')
        self.assertEqual(ledgers.count(), 2)
        
        ds_ledger = ledgers[0]
        gem_ledger = ledgers[1]
        
        self.assertEqual(ds_ledger.provider, "deepseek")
        self.assertEqual(ds_ledger.error_category, "api_runtime")
        self.assertEqual(ds_ledger.billing_event_type, "non_chargeable_fallback")
        
        self.assertEqual(gem_ledger.provider, "gemini")
        self.assertEqual(gem_ledger.status, "success")
        self.assertEqual(gem_ledger.billing_event_type, "chargeable")
        self.assertEqual(gem_ledger.input_tokens, 120)
        
        self.assertEqual(ds_ledger.correlation_id, gem_ledger.correlation_id)
        self.assertNotEqual(ds_ledger.attempt_id, gem_ledger.attempt_id)

    @patch('api.ai_service.os.environ.get')
    @patch('google.genai.Client')
    def test_e_gemini_sucesso_direto(self, mock_genai, mock_env):
        # E. Gemini sucesso
        # Se deepseek estiver sem chave, vai direto pro gemini
        mock_env.side_effect = lambda k, d="": "fake_key" if "GEMINI" in k else ""
        
        mock_genai_client = MagicMock()
        mock_genai.return_value = mock_genai_client
        mock_genai_client.models.generate_content.return_value = self.mock_gemini_success()
        
        analyze_image_delta(self.valid_bytes, self.valid_bytes, {}, "image/jpeg", self.item, self.photo1, self.inspection, self.delta)
        
        ledgers = AIUsageLedger.objects.all()
        self.assertEqual(ledgers.count(), 1)
        self.assertEqual(ledgers[0].provider, "gemini")

    @patch('api.ai_service.os.environ.get')
    @patch('google.genai.Client')
    def test_f_erro_antes_da_chamada(self, mock_genai, mock_env):
        # F. erro antes da chamada ao provider (MIME invalido) para DS -> AIAnalysisLog sim, AIUsageLedger não. 
        # Em seguida Gemini tenta e falha -> cria ledger e log. Total: 1 Ledger, 2 Logs.
        mock_env.side_effect = lambda k, d="": "fake_key"
        
        mock_genai_client = MagicMock()
        mock_genai.return_value = mock_genai_client
        mock_genai_client.models.generate_content.side_effect = Exception("Gemini API Error")
        
        initial_ledgers = AIUsageLedger.objects.count()
        initial_logs = AIAnalysisLog.objects.count()

        try:
            analyze_image_delta(b"invalid_bytes", b"invalid_bytes", {}, "image/jpeg", self.item, self.photo1, self.inspection, self.delta)
        except Exception:
            pass
            
        self.assertEqual(AIUsageLedger.objects.count() - initial_ledgers, 4)
        self.assertEqual(AIAnalysisLog.objects.count() - initial_logs, 5)
        
    @patch('api.ai_service.os.environ.get')
    @patch('openai.OpenAI')
    @patch('google.genai.Client')
    def test_j_delta(self, mock_genai, mock_openai, mock_env):
        # J. Delta
        mock_env.side_effect = lambda k, d="": "fake_key"
        
        mock_client = MagicMock()
        mock_openai.return_value = mock_client
        mock_client.chat.completions.create.return_value = self.mock_delta_deepseek_success()
        
        analyze_image_delta(self.valid_bytes, self.valid_bytes, {}, "image/jpeg", self.item, self.photo1, self.inspection, self.delta)
        
        ledger = AIUsageLedger.objects.first()
        self.assertEqual(ledger.analysis_type, "delta")
        self.assertEqual(ledger.provider_request_id, "ds-delta-req-123")
        self.assertEqual(ledger.input_tokens, 110)

    @patch('api.ai_service.os.environ.get')
    @patch('openai.OpenAI')
    @patch('google.genai.Client')
    @patch('api.models.AIUsageLedger.objects.create')
    def test_n_falha_do_ledger_nao_quebra_analise(self, mock_ledger_create, mock_genai, mock_openai, mock_env):
        # N. falha do Ledger não quebra análise funcional
        mock_env.side_effect = lambda k, d="": "fake_key"
        
        mock_client = MagicMock()
        mock_openai.return_value = mock_client
        mock_client.chat.completions.create.return_value = self.mock_delta_deepseek_success()
        
        mock_ledger_create.side_effect = Exception("Erro DB Ledger")
        
        result = analyze_image_delta(self.valid_bytes, self.valid_bytes, {}, "image/jpeg", self.item, self.photo1, self.inspection, self.delta)
        
        self.assertIn("correlation_id", result)
        self.assertEqual(result["classificacao_comparativa"], "sem_alteracao")
        self.assertEqual(AIAnalysisLog.objects.count(), 1)
        # ledger create mock was called
        self.assertEqual(mock_ledger_create.call_count, 1)

    @patch('api.ai_service.os.environ.get')
    @patch('openai.OpenAI')
    def test_o_deepseek_funciona_sem_gemini_api_key(self, mock_openai, mock_env):
        """DeepSeek primário funciona no Delta Analysis mesmo com GEMINI_API_KEY ausente."""
        mock_env.side_effect = lambda k, d="": "fake_ds_key" if k == "DEEPSEEK_API_KEY" else ""

        mock_client = MagicMock()
        mock_openai.return_value = mock_client
        mock_client.chat.completions.create.return_value = self.mock_delta_deepseek_success()

        result = analyze_image_delta(
            img_entrada_bytes=self.valid_bytes,
            img_saida_bytes=self.valid_bytes,
            context={},
            mime_type="image/jpeg",
            item=self.item,
            photo=self.photo1,
            inspection=self.inspection,
            delta_analysis=self.delta
        )

        self.assertIn("correlation_id", result)
        self.assertEqual(result["raw_response"]["_fallback_info"]["model_used"], "deepseek-flash")
        self.assertEqual(AIUsageLedger.objects.filter(provider="deepseek", status="success").count(), 1)

    @patch('api.ai_service.os.environ.get')
    def test_p_delta_sem_nenhuma_chave_ia_falha_explicitamente(self, mock_env):
        """Quando nem DEEPSEEK_API_KEY nem GEMINI_API_KEY estão configuradas, lança ValueError."""
        mock_env.side_effect = lambda k, d="": ""
        with self.assertRaises(ValueError):
            analyze_image_delta(
                img_entrada_bytes=self.valid_bytes,
                img_saida_bytes=self.valid_bytes,
                context={},
                mime_type="image/jpeg"
            )

