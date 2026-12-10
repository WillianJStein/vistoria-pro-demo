import uuid
from django.test import TestCase
from rest_framework.test import APIClient
from django.contrib.auth import get_user_model
from api.models import Tenant, Inspection, Section, InspectionItem, Photo

User = get_user_model()

class InspectionLifecycleTest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.tenant_1 = Tenant.objects.create(name="Imobiliaria Alfa", slug="alfa")
        self.tenant_2 = Tenant.objects.create(name="Imobiliaria Beta", slug="beta")

        self.user_1 = User.objects.create_user(
            username="user_alfa",
            email="user@alfa.com",
            password="password123",
            tenant=self.tenant_1,
            role="vistoriador"
        )
        self.user_2 = User.objects.create_user(
            username="user_beta",
            email="user@beta.com",
            password="password123",
            tenant=self.tenant_2,
            role="vistoriador"
        )

    def test_1_save_new_inspection_and_appear_in_listing(self):
        """1. Uma nova vistoria é salva e aparece na listagem com dados completos."""
        self.client.force_authenticate(user=self.user_1)

        new_id = str(uuid.uuid4())
        payload = {
            "id": new_id,
            "type": "entrada",
            "client_name": "João da Silva",
            "property_address": "Av. Brasil",
            "property_number": "1500",
            "property_neighborhood": "Centro",
            "property_city": "Florianópolis",
            "property_state": "SC",
            "overall_conservation_state": "Bom",
            "sections": [
                {
                    "name": "Sala",
                    "items": [
                        {
                            "name": "Piso",
                            "status": "Bom",
                            "description": "Piso cerâmico sem avarias",
                            "photos": []
                        }
                    ]
                }
            ]
        }

        # Salva nova vistoria
        response = self.client.post("/api/inspections/", payload, format="json")
        self.assertEqual(response.status_code, 201)
        data = response.json()
        self.assertEqual(data["id"], new_id)
        self.assertEqual(data["client_name"], "João da Silva")
        self.assertTrue(data["inspection_code"].startswith("VST-ALFA-"))

        # Confirma que aparece na listagem
        list_response = self.client.get("/api/inspections/")
        self.assertEqual(list_response.status_code, 200)
        list_data = list_response.json()
        results = list_data.get("results", list_data) if isinstance(list_data, dict) else list_data
        
        found = next((item for item in results if item["id"] == new_id), None)
        self.assertIsNotNone(found, "A nova vistoria salva deve aparecer na listagem de vistorias.")
        self.assertEqual(found["client_name"], "João da Silva")
        self.assertEqual(found["property_address"], "Av. Brasil")
        self.assertEqual(found["status"], "rascunho")
        self.assertEqual(found["type"], "entrada")
        self.assertTrue("created_at" in found)
        self.assertTrue("updated_at" in found)

    def test_2_reopen_inspection_with_correct_data(self):
        """2. A vistoria pode ser aberta novamente com os dados corretos."""
        self.client.force_authenticate(user=self.user_1)

        insp_id = str(uuid.uuid4())
        inspection = Inspection.objects.create(
            id=insp_id,
            tenant=self.tenant_1,
            type="entrada",
            status="rascunho",
            client_name="Maria Santos",
            property_address="Rua das Palmeiras",
            property_number="42",
            date="2026-10-15"
        )
        section = Section.objects.create(inspection=inspection, name="Cozinha")
        item = InspectionItem.objects.create(section=section, name="Pia", status="Regular", description="Torneira gotejando")
        photo = Photo.objects.create(item=item, url="data:image/jpeg;base64,teste", description="Foto da torneira")

        # Abre novamente a vistoria salva
        response = self.client.get(f"/api/inspections/{insp_id}/")
        self.assertEqual(response.status_code, 200)
        data = response.json()

        self.assertEqual(data["id"], insp_id)
        self.assertEqual(data["client_name"], "Maria Santos")
        self.assertEqual(data["property_address"], "Rua das Palmeiras")
        self.assertEqual(len(data["sections"]), 1)
        self.assertEqual(data["sections"][0]["name"], "Cozinha")
        self.assertEqual(len(data["sections"][0]["items"]), 1)
        self.assertEqual(data["sections"][0]["items"][0]["name"], "Pia")
        self.assertEqual(data["sections"][0]["items"][0]["description"], "Torneira gotejando")
        self.assertEqual(len(data["sections"][0]["items"][0]["photos"]), 1)
        self.assertEqual(data["sections"][0]["items"][0]["photos"][0]["id"], str(photo.id))

    def test_3_edit_existing_inspection_does_not_create_duplicates(self):
        """3. Editar uma vistoria existente atualiza o registro correspondente, sem criar duplicatas."""
        self.client.force_authenticate(user=self.user_1)

        insp_id = str(uuid.uuid4())
        inspection = Inspection.objects.create(
            id=insp_id,
            tenant=self.tenant_1,
            type="entrada",
            status="rascunho",
            client_name="Cliente Inicial",
            property_address="Rua Antiga"
        )
        
        initial_count = Inspection.objects.filter(tenant=self.tenant_1).count()

        # Edição via PUT
        payload = {
            "id": insp_id,
            "type": "entrada",
            "client_name": "Cliente Editado",
            "property_address": "Rua Nova 999",
            "status": "aguardando_revisao",
            "sections": []
        }
        response = self.client.put(f"/api/inspections/{insp_id}/", payload, format="json")
        self.assertEqual(response.status_code, 200)

        # Contagem não deve aumentar (sem duplicação)
        final_count = Inspection.objects.filter(tenant=self.tenant_1).count()
        self.assertEqual(initial_count, final_count)

        inspection.refresh_from_db()
        self.assertEqual(inspection.client_name, "Cliente Editado")
        self.assertEqual(inspection.property_address, "Rua Nova 999")
        self.assertEqual(inspection.status, "aguardando_revisao")

    def test_7_tenant_isolation_cannot_access_or_modify_other_tenant(self):
        """7. Usuários de um tenant não conseguem acessar ou alterar vistorias de outro tenant."""
        # Cria vistoria no Tenant 1
        insp_tenant_1 = Inspection.objects.create(
            tenant=self.tenant_1,
            type="entrada",
            status="rascunho",
            client_name="Segredo Tenant 1",
            property_address="Rua Confidencial 1"
        )

        # Autentica como Usuário do Tenant 2
        self.client.force_authenticate(user=self.user_2)

        # 1. Não aparece na listagem do Tenant 2
        list_res = self.client.get("/api/inspections/")
        self.assertEqual(list_res.status_code, 200)
        items = list_res.json()
        ids = [i["id"] for i in (items.get("results", items) if isinstance(items, dict) else items)]
        self.assertNotIn(str(insp_tenant_1.id), ids)

        # 2. Não consegue ler diretamente por ID (retorna 404 por isolamento de queryset)
        detail_res = self.client.get(f"/api/inspections/{insp_tenant_1.id}/")
        self.assertEqual(detail_res.status_code, 404)

        # 3. Não consegue sobrescrever via PUT
        put_res = self.client.put(
            f"/api/inspections/{insp_tenant_1.id}/",
            {"id": str(insp_tenant_1.id), "client_name": "Tentativa Invasão"},
            format="json"
        )
        self.assertIn(put_res.status_code, [403, 404])

        # Confirma integridade no banco
        insp_tenant_1.refresh_from_db()
        self.assertEqual(insp_tenant_1.client_name, "Segredo Tenant 1")
