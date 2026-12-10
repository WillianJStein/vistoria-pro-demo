from django.test import TestCase
from api.ai_service import _validate_and_normalize_simple, _validate_and_normalize_delta, _detect_prohibited_language

class AIGuardrailsTest(TestCase):
    def test_prohibited_language_detection(self):
        # Termos proibidos
        self.assertTrue(_detect_prohibited_language("causado por culpa do locatário"))
        self.assertTrue(_detect_prohibited_language("dano estrutural visível"))
        self.assertTrue(_detect_prohibited_language("deve ser cobrado do inquilino"))
        self.assertTrue(_detect_prohibited_language("responsabilidade do proprietário"))
        self.assertTrue(_detect_prohibited_language("devido a mau uso"))
        self.assertTrue(_detect_prohibited_language("obrigação de reparar o dano"))

        # Termos permitidos
        self.assertFalse(_detect_prohibited_language("parede com rachadura"))
        self.assertFalse(_detect_prohibited_language("piso quebrado"))
        self.assertFalse(_detect_prohibited_language("mancha de água no teto"))

    def test_simple_guardrails_status_gravity_mismatch(self):
        # Bom com alta -> deve forçar baixa e pedir revisão
        raw = {"status_sugerido": "Bom", "gravidade": "alta"}
        norm = _validate_and_normalize_simple(raw)
        self.assertEqual(norm["gravidade"], "baixa")
        self.assertTrue(norm["requires_human_review"])

        # Não Conforme com baixa -> deve forçar alta e pedir revisão
        raw = {"status_sugerido": "Não Conforme", "gravidade": "baixa"}
        norm = _validate_and_normalize_simple(raw)
        self.assertEqual(norm["gravidade"], "alta")
        self.assertTrue(norm["requires_human_review"])

    def test_simple_guardrails_prohibited_language(self):
        raw = {
            "status_sugerido": "Ruim", 
            "gravidade": "alta", 
            "anomalia_identificada": "dano estrutural causado pelo locatário"
        }
        norm = _validate_and_normalize_simple(raw)
        self.assertTrue(norm["requires_human_review"])
        self.assertTrue(norm["prohibited_language_detected"])
        self.assertEqual(norm["status_sugerido"], "N/A")
        self.assertEqual(norm["gravidade"], "baixa")

    def test_simple_guardrails_item_contexto_mismatch(self):
        # 1. Total mismatch (piso vs janela)
        raw = {
            "item_detectado": "janela de vidro",
            "status_sugerido": "Bom",
            "gravidade": "baixa",
            "_item_contexto_injetado": "piso"
        }
        norm = _validate_and_normalize_simple(raw)
        self.assertTrue(norm["requires_human_review"])
        self.assertTrue(norm.get("item_context_mismatch"))
        
        # 2. Total mismatch 2 (porta vs armario)
        raw_mismatch = {
            "item_detectado": "armário embutido",
            "status_sugerido": "Bom",
            "gravidade": "baixa",
            "_item_contexto_injetado": "porta"
        }
        norm_m = _validate_and_normalize_simple(raw_mismatch)
        self.assertTrue(norm_m["requires_human_review"])
        self.assertTrue(norm_m.get("item_context_mismatch"))

        # 3. Match com palavras diferentes mas raiz/contexto compatível (semanticamente aprovado pelo overlap)
        # Ex: "revestimento de banheiro" vs "revestimento de parede"
        raw_match1 = {
            "item_detectado": "revestimento de parede",
            "status_sugerido": "Bom",
            "gravidade": "baixa",
            "_item_contexto_injetado": "revestimento de banheiro"
        }
        norm_match1 = _validate_and_normalize_simple(raw_match1)
        self.assertFalse(norm_match1["requires_human_review"])
        self.assertFalse(norm_match1.get("item_context_mismatch"))

        # 4. Match 2: "piso cerâmico" vs "revestimento cerâmico"
        raw_match2 = {
            "item_detectado": "revestimento cerâmico",
            "status_sugerido": "Bom",
            "gravidade": "baixa",
            "_item_contexto_injetado": "piso cerâmico"
        }
        norm_match2 = _validate_and_normalize_simple(raw_match2)
        self.assertFalse(norm_match2["requires_human_review"])
        self.assertFalse(norm_match2.get("item_context_mismatch"))

        # 5. Match 3: "porta de madeira" vs "porta interna"
        raw_match3 = {
            "item_detectado": "porta interna",
            "status_sugerido": "Bom",
            "gravidade": "baixa",
            "_item_contexto_injetado": "porta de madeira"
        }
        norm_match3 = _validate_and_normalize_simple(raw_match3)
        self.assertFalse(norm_match3["requires_human_review"])
        self.assertFalse(norm_match3.get("item_context_mismatch"))

    def test_delta_guardrails_comparacao_possivel_false(self):
        raw = {
            "comparacao_possivel": False,
            "classificacao_comparativa": "novo",
            "desgaste_natural": "nao",
            "descricao_comparativa": "O dano aumentou"
        }
        norm = _validate_and_normalize_delta(raw)
        self.assertTrue(norm["requires_human_review"])
        self.assertEqual(norm["classificacao_comparativa"], "indeterminado")
        self.assertEqual(norm["desgaste_natural"], "indeterminado")
        self.assertEqual(norm["descricao_comparativa"], "Comparação não realizada — imagem inconclusiva")

    def test_delta_guardrails_desgaste_natural_rule(self):
        raw = {
            "comparacao_possivel": True,
            "classificacao_comparativa": "sem_alteracao_relevante",
            "desgaste_natural": "sim"
        }
        norm = _validate_and_normalize_delta(raw)
        self.assertEqual(norm["desgaste_natural"], "indeterminado")
        self.assertFalse(norm["requires_human_review"])
