import uuid
from django.test import TestCase
from django.utils import timezone
from api.models import Tenant, Inspection, CustomUser
from rest_framework.test import APIClient

class InspectionCodeGenerationTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.tenant_a = Tenant.objects.create(name="Imobiliária Alpha", slug="ALPHA")
        self.tenant_b = Tenant.objects.create(name="Imobiliária Beta", slug="BETA")

        self.user_a = CustomUser.objects.create_user(
            username="user_a",
            email="user_a@alpha.com",
            password="password123",
            tenant=self.tenant_a,
            role="vistoriador"
        )
        self.user_b = CustomUser.objects.create_user(
            username="user_b",
            email="user_b@beta.com",
            password="password123",
            tenant=self.tenant_b,
            role="vistoriador"
        )

    def test_1_create_delete_and_create_again_no_collision(self):
        """
        1. Cria vistoria 1 e 2.
        Exclui a vistoria 1 (deixando apenas a vistoria 2 no banco).
        Cria uma nova vistoria e confirma que não tenta reutilizar o código da 2
        nem falha com colisão de unicidade.
        """
        num1, code1 = Inspection.generate_inspection_code(self.tenant_a)
        insp1 = Inspection.objects.create(
            tenant=self.tenant_a,
            inspection_number=num1,
            inspection_code=code1,
            property_address="Rua A, 10"
        )
        self.assertEqual(num1, 1)

        num2, code2 = Inspection.generate_inspection_code(self.tenant_a)
        insp2 = Inspection.objects.create(
            tenant=self.tenant_a,
            inspection_number=num2,
            inspection_code=code2,
            property_address="Rua A, 20"
        )
        self.assertEqual(num2, 2)

        # Exclui a vistoria 1
        insp1.delete()
        self.assertEqual(Inspection.objects.filter(tenant=self.tenant_a).count(), 1)

        # Próxima geração: agora a contagem é 1, mas o maior número já usado foi 2
        num3, code3 = Inspection.generate_inspection_code(self.tenant_a)
        self.assertEqual(num3, 3)
        self.assertNotEqual(code3, code2)

        insp3 = Inspection.objects.create(
            tenant=self.tenant_a,
            inspection_number=num3,
            inspection_code=code3,
            property_address="Rua A, 30"
        )
        self.assertEqual(insp3.inspection_number, 3)
        self.assertEqual(insp3.inspection_code, code3)

    def test_2_create_multiple_sequentially_for_same_tenant(self):
        """
        2. Criar várias vistorias sequencialmente para o mesmo tenant.
        """
        numbers = []
        codes = []
        for i in range(5):
            num, code = Inspection.generate_inspection_code(self.tenant_a)
            Inspection.objects.create(
                tenant=self.tenant_a,
                inspection_number=num,
                inspection_code=code,
                property_address=f"Rua A, {i}"
            )
            numbers.append(num)
            codes.append(code)

        self.assertEqual(numbers, [1, 2, 3, 4, 5])
        self.assertEqual(len(set(codes)), 5)
        for code in codes:
            self.assertTrue(code.startswith("VST-ALPHA-"))

    def test_3_independent_codes_for_different_tenants(self):
        """
        3. Garantir códigos independentes para tenants diferentes.
        """
        num_a1, code_a1 = Inspection.generate_inspection_code(self.tenant_a)
        Inspection.objects.create(
            tenant=self.tenant_a,
            inspection_number=num_a1,
            inspection_code=code_a1
        )

        num_b1, code_b1 = Inspection.generate_inspection_code(self.tenant_b)
        Inspection.objects.create(
            tenant=self.tenant_b,
            inspection_number=num_b1,
            inspection_code=code_b1
        )

        self.assertEqual(num_a1, 1)
        self.assertEqual(num_b1, 1)
        self.assertTrue(code_a1.startswith("VST-ALPHA-0001/"))
        self.assertTrue(code_b1.startswith("VST-BETA-0001/"))
        self.assertNotEqual(code_a1, code_b1)

    def test_4_collision_avoidance_and_clean_rollback(self):
        """
        4. Verificar que caso exista código previamente inserido manualmente ou histórico,
        o gerador pula automaticamente e atribui código livre sem deixar registros corrompidos.
        """
        year_short = str(timezone.now().year)[-2:]
        
        # Insere vistoria 1
        Inspection.objects.create(
            tenant=self.tenant_a,
            inspection_number=1,
            inspection_code=f"VST-ALPHA-0001/{year_short}"
        )

        # Insere registro que colidiria com o próximo código sequencial (0002) sem número
        Inspection.objects.create(
            tenant=self.tenant_a,
            inspection_number=None,
            inspection_code=f"VST-ALPHA-0002/{year_short}"
        )

        # O Max(inspection_number) seria 1, logo o candidato seria 2.
        # Mas como VST-ALPHA-0002/26 já existe, o gerador avança para 3.
        num, code = Inspection.generate_inspection_code(self.tenant_a)
        self.assertEqual(num, 3)
        self.assertEqual(code, f"VST-ALPHA-0003/{year_short}")

        # Via API perform_create:
        self.client.force_authenticate(user=self.user_a)
        res = self.client.post('/api/inspections/', {
            'property_address': 'Avenida Central, 500',
            'type': 'entrada'
        }, format='json')
        self.assertEqual(res.status_code, 201)
        data = res.json()
        self.assertEqual(data['inspection_number'], 3)
        self.assertEqual(data['inspection_code'], f"VST-ALPHA-0003/{year_short}")
