import unittest
from api.ai_service import _validate_and_normalize_delta

class TestDeltaGuardrailsV2(unittest.TestCase):

    def test_a_mudanca_iluminacao(self):
        # A) mesma condição com mudança de iluminação → sem_alteracao_relevante
        raw = {
            "comparacao_possivel": True,
            "classificacao_comparativa": "sem_alteracao_relevante",
            "desgaste_natural": "indeterminado",
            "descricao_comparativa": "Variação de iluminação apenas",
            "observacao_para_revisao_humana": ""
        }
        res = _validate_and_normalize_delta(raw)
        self.assertEqual(res["classificacao_comparativa"], "sem_alteracao_relevante")
        self.assertFalse(res["requires_human_review"])

    def test_b_angulo_impede_comparacao(self):
        # B) ângulo diferente que impede comparação → indeterminado
        raw = {
            "comparacao_possivel": False,
            "classificacao_comparativa": "indeterminado",
            "desgaste_natural": "indeterminado",
            "descricao_comparativa": "Ângulo diferente impede comparação",
            "observacao_para_revisao_humana": "Requer nova foto"
        }
        res = _validate_and_normalize_delta(raw)
        self.assertEqual(res["classificacao_comparativa"], "indeterminado")
        self.assertFalse(res["comparacao_possivel"])
        self.assertTrue(res["requires_human_review"])

    def test_c_alteracao_fisica_clara(self):
        # C) alteração física claramente nova → novo
        raw = {
            "comparacao_possivel": True,
            "classificacao_comparativa": "novo",
            "desgaste_natural": "nao",
            "descricao_comparativa": "Furo evidente na parede",
            "observacao_para_revisao_humana": ""
        }
        res = _validate_and_normalize_delta(raw)
        self.assertEqual(res["classificacao_comparativa"], "novo")

    def test_d_dano_agravado(self):
        # D) dano preexistente claramente pior → agravamento
        raw = {
            "comparacao_possivel": True,
            "classificacao_comparativa": "agravamento",
            "desgaste_natural": "sim",
            "descricao_comparativa": "Mancha cresceu consideravelmente",
            "observacao_para_revisao_humana": ""
        }
        res = _validate_and_normalize_delta(raw)
        self.assertEqual(res["classificacao_comparativa"], "agravamento")

    def test_e_dano_sem_mudanca(self):
        # E) dano preexistente sem mudança → preexistente_sem_alteracao
        raw = {
            "comparacao_possivel": True,
            "classificacao_comparativa": "preexistente_sem_alteracao",
            "desgaste_natural": "indeterminado",
            "descricao_comparativa": "Trinca antiga intacta",
            "observacao_para_revisao_humana": ""
        }
        res = _validate_and_normalize_delta(raw)
        self.assertEqual(res["classificacao_comparativa"], "preexistente_sem_alteracao")

    def test_f_diferenca_perspectiva(self):
        # F) diferença que pode ser apenas perspectiva → indeterminado
        raw = {
            "comparacao_possivel": True,
            "classificacao_comparativa": "indeterminado",
            "desgaste_natural": "indeterminado",
            "descricao_comparativa": "Possível mancha, mas parece sombra",
            "observacao_para_revisao_humana": "Revisar se é sombra"
        }
        res = _validate_and_normalize_delta(raw)
        self.assertEqual(res["classificacao_comparativa"], "indeterminado")
        # Nao testamos requires_human_review aqui pq a validacao se comparacao_possivel=True nao forca, 
        # mas o status é preservado.
