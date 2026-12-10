from django.test import TestCase
from rest_framework.test import APIClient
from api.models import Tenant, Inspection, Section, InspectionItem, Photo
import uuid

from django.contrib.auth import get_user_model
User = get_user_model()

class CrossInspectionSecurityTest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(username="testuser", password="123")
        self.client.force_authenticate(user=self.user)
        
        self.tenant_a = Tenant.objects.create(name="Tenant A", slug="tenant-a")
        self.tenant_b = Tenant.objects.create(name="Tenant B", slug="tenant-b")
        
        self.user.tenant = self.tenant_a
        self.user.save()
        
        self.inspection_a = Inspection.objects.create(tenant=self.tenant_a, property_address="Address A", type="entrada", status="rascunho", client_name="A")
        self.section_a = Section.objects.create(inspection=self.inspection_a, name="Section A")
        self.item_a = InspectionItem.objects.create(section=self.section_a, name="Item A")
        self.photo_a = Photo.objects.create(item=self.item_a, url="base64a")

        self.inspection_b = Inspection.objects.create(tenant=self.tenant_a, property_address="Address B", type="entrada", status="rascunho", client_name="B")

        self.inspection_c = Inspection.objects.create(tenant=self.tenant_b, property_address="Address C", type="entrada", status="rascunho", client_name="C")
        self.section_c = Section.objects.create(inspection=self.inspection_c, name="Section C")

    def test_a_photo_cross_inspection_400(self):
        url = f"/api/inspections/{self.inspection_b.id}/"
        payload = {
            "id": str(self.inspection_b.id),
            "property_address": "Address B Mod",
            "type": "entrada", "status": "rascunho", "client_name": "B",
            "sections": [
                {
                    "name": "Section B",
                    "items": [
                        {
                            "name": "Item B",
                            "photos": [
                                {
                                    "id": str(self.photo_a.id),
                                    "url": "newbase64"
                                }
                            ]
                        }
                    ]
                }
            ]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Inspection.objects.get(id=self.inspection_a.id).property_address, "Address A")
        self.assertEqual(Photo.objects.get(id=self.photo_a.id).item.id, self.item_a.id)

    def test_b_section_cross_inspection_400(self):
        url = f"/api/inspections/{self.inspection_b.id}/"
        payload = {
            "id": str(self.inspection_b.id),
            "property_address": "Address B Mod",
            "type": "entrada", "status": "rascunho", "client_name": "B",
            "sections": [
                {
                    "id": str(self.section_a.id),
                    "name": "Section A Hijacked"
                }
            ]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Section.objects.get(id=self.section_a.id).name, "Section A")

    def test_c_item_cross_inspection_400(self):
        url = f"/api/inspections/{self.inspection_b.id}/"
        payload = {
            "id": str(self.inspection_b.id),
            "property_address": "Address B Mod",
            "type": "entrada", "status": "rascunho", "client_name": "B",
            "sections": [
                {
                    "name": "Section B",
                    "items": [
                        {
                            "id": str(self.item_a.id),
                            "name": "Item A Hijacked"
                        }
                    ]
                }
            ]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(InspectionItem.objects.get(id=self.item_a.id).name, "Item A")

    def test_d_uuid_novo_legitimo(self):
        url = f"/api/inspections/{self.inspection_b.id}/"
        new_uuid = str(uuid.uuid4())
        payload = {
            "id": str(self.inspection_b.id),
            "property_address": "Address B Mod",
            "type": "entrada", "status": "rascunho", "client_name": "B",
            "sections": [
                {
                    "id": new_uuid,
                    "name": "New Offline Section"
                }
            ]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(Section.objects.filter(id=new_uuid).exists())

    def test_e_uuid_existente_na_propria_inspection(self):
        url = f"/api/inspections/{self.inspection_a.id}/"
        payload = {
            "id": str(self.inspection_a.id),
            "property_address": "Address A Updated",
            "type": "entrada", "status": "rascunho", "client_name": "A",
            "sections": [
                {
                    "id": str(self.section_a.id),
                    "name": "Section A Updated"
                }
            ]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(Section.objects.get(id=self.section_a.id).name, "Section A Updated")

    def test_f_uuid_existente_outro_tenant(self):
        url = f"/api/inspections/{self.inspection_b.id}/"
        payload = {
            "id": str(self.inspection_b.id),
            "property_address": "Address B Mod",
            "type": "entrada", "status": "rascunho", "client_name": "B",
            "sections": [
                {
                    "id": str(self.section_c.id),
                    "name": "Cross Tenant Hijack"
                }
            ]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Section.objects.get(id=self.section_c.id).name, "Section C")

    def test_g_payload_completo(self):
        url = f"/api/inspections/{self.inspection_a.id}/"
        payload = {
            "id": str(self.inspection_a.id),
            "property_address": "Address A Updated",
            "type": "entrada", "status": "rascunho", "client_name": "A",
            "sections": [
                {
                    "id": str(self.section_a.id),
                    "name": "Section A Updated",
                    "items": [
                        {
                            "id": str(self.item_a.id),
                            "name": "Item A Updated",
                            "photos": [
                                {
                                    "id": str(self.photo_a.id),
                                    "url": "updatedbase64"
                                }
                            ]
                        }
                    ]
                }
            ]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(Inspection.objects.get(id=self.inspection_a.id).property_address, "Address A Updated")
        self.assertEqual(Photo.objects.get(id=self.photo_a.id).url, "updatedbase64")

    def test_h_erro_em_nested_faz_rollback_completo(self):
        url = f"/api/inspections/{self.inspection_b.id}/"
        # Alterar property_address e tentar injetar section cruzada
        payload = {
            "id": str(self.inspection_b.id),
            "property_address": "THIS SHOULD ROLLBACK",
            "type": "entrada", "status": "rascunho", "client_name": "B",
            "sections": [
                {
                    "id": str(self.section_a.id),
                    "name": "Hijack"
                }
            ]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 400)
        
        # Inspection B deve ter rolado para trás, não adotando a property_address
        self.assertEqual(Inspection.objects.get(id=self.inspection_b.id).property_address, "Address B")

    def test_i_storage_key_propria_permitida(self):
        url = f"/api/inspections/{self.inspection_a.id}/"
        payload = {
            "id": str(self.inspection_a.id),
            "property_address": "Address A", "type": "entrada", "status": "rascunho", "client_name": "A",
            "sections": [{
                "id": str(self.section_a.id),
                "name": "Section A",
                "items": [{
                    "id": str(self.item_a.id),
                    "name": "Item A",
                    "photos": [{
                        "id": str(self.photo_a.id),
                        "storage_key": f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/{self.photo_a.id}.jpg"
                    }]
                }]
            }]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 200)
        self.photo_a.refresh_from_db()
        self.assertEqual(self.photo_a.storage_key, payload["sections"][0]["items"][0]["photos"][0]["storage_key"])

    def test_j_storage_key_outra_photo_mesma_inspection(self):
        photo_b = Photo.objects.create(item=self.item_a)
        url = f"/api/inspections/{self.inspection_a.id}/"
        payload = {
            "id": str(self.inspection_a.id),
            "property_address": "Address A", "type": "entrada", "status": "rascunho", "client_name": "A",
            "sections": [{
                "id": str(self.section_a.id),
                "name": "Section A",
                "items": [{
                    "id": str(self.item_a.id),
                    "name": "Item A",
                    "photos": [{
                        "id": str(self.photo_a.id),
                        "storage_key": f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/{photo_b.id}.jpg"
                    }]
                }]
            }]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 400)
        self.photo_a.refresh_from_db()
        self.assertNotEqual(self.photo_a.storage_key, payload["sections"][0]["items"][0]["photos"][0]["storage_key"])

    def test_k_storage_key_outra_inspection_mesmo_tenant(self):
        url = f"/api/inspections/{self.inspection_b.id}/"
        payload = {
            "id": str(self.inspection_b.id),
            "property_address": "Address B", "type": "entrada", "status": "rascunho", "client_name": "B",
            "sections": [{
                "name": "Nova",
                "items": [{
                    "name": "Novo item",
                    "photos": [{
                        "id": str(uuid.uuid4()),
                        "storage_key": f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/{self.photo_a.id}.jpg"
                    }]
                }]
            }]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 400)

    def test_l_storage_key_outro_tenant(self):
        url = f"/api/inspections/{self.inspection_a.id}/"
        payload = {
            "id": str(self.inspection_a.id),
            "property_address": "Address A", "type": "entrada", "status": "rascunho", "client_name": "A",
            "sections": [{
                "id": str(self.section_a.id),
                "name": "Section A",
                "items": [{
                    "id": str(self.item_a.id),
                    "name": "Item A",
                    "photos": [{
                        "id": str(self.photo_a.id),
                        "storage_key": f"tenant/{self.tenant_b.id}/inspection/{self.inspection_a.id}/photo/{self.photo_a.id}.jpg"
                    }]
                }]
            }]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 400)

    def test_m_storage_key_inventada_formatos_errados(self):
        url = f"/api/inspections/{self.inspection_a.id}/"
        inventadas = [
            f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/123", # sem extensão
            f"qualquer_coisa/{self.photo_a.id}.jpg",
            f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/../{self.photo_a.id}.jpg",
            f"s3://bucket/tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/{self.photo_a.id}.jpg"
        ]
        
        for inv in inventadas:
            payload = {
                "id": str(self.inspection_a.id),
                "property_address": "Address A", "type": "entrada", "status": "rascunho", "client_name": "A",
                "sections": [{
                    "id": str(self.section_a.id),
                    "name": "Section A",
                    "items": [{
                        "id": str(self.item_a.id),
                        "name": "Item A",
                        "photos": [{
                            "id": str(self.photo_a.id),
                            "storage_key": inv
                        }]
                    }]
                }]
            }
            response = self.client.put(url, payload, format='json')
            self.assertEqual(response.status_code, 400)

    def test_n_storage_provider_ignorado(self):
        url = f"/api/inspections/{self.inspection_a.id}/"
        payload = {
            "id": str(self.inspection_a.id),
            "property_address": "Address A", "type": "entrada", "status": "rascunho", "client_name": "A",
            "sections": [{
                "id": str(self.section_a.id),
                "name": "Section A",
                "items": [{
                    "id": str(self.item_a.id),
                    "name": "Item A",
                    "photos": [{
                        "id": str(self.photo_a.id),
                        "storage_key": f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/{self.photo_a.id}.jpg",
                        "storage_provider": "hacker_provider"
                    }]
                }]
            }]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 200)
        self.photo_a.refresh_from_db()
        self.assertNotEqual(self.photo_a.storage_provider, "hacker_provider")

    def test_o_photo_offline_local_uuid(self):
        url = f"/api/inspections/{self.inspection_a.id}/"
        new_photo_id = str(uuid.uuid4())
        payload = {
            "id": str(self.inspection_a.id),
            "property_address": "Address A", "type": "entrada", "status": "rascunho", "client_name": "A",
            "sections": [{
                "id": str(self.section_a.id),
                "name": "Section A",
                "items": [{
                    "id": str(self.item_a.id),
                    "name": "Item A",
                    "photos": [{
                        "id": new_photo_id,
                        "storage_key": f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/{new_photo_id}.jpg"
                    }]
                }]
            }]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(Photo.objects.filter(id=new_photo_id).exists())

    def test_p_update_existing_photo_with_storage_key_does_not_fail_unique_validation(self):
        """Atualizar uma vistoria contendo fotos que já possuem storage_key no banco não deve colidir no validador de unicidade."""
        # 1. Foto já possui storage_key gravada no banco (simula upload-intent prévio)
        valid_sk = f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/{self.photo_a.id}.jpg"
        self.photo_a.storage_key = valid_sk
        self.photo_a.save()

        url = f"/api/inspections/{self.inspection_a.id}/"
        payload = {
            "id": str(self.inspection_a.id),
            "property_address": "Address A Re-save",
            "type": "entrada",
            "status": "rascunho",
            "client_name": "A",
            "sections": [{
                "id": str(self.section_a.id),
                "name": "Section A",
                "items": [{
                    "id": str(self.item_a.id),
                    "name": "Item A",
                    "photos": [{
                        "id": str(self.photo_a.id),
                        "storage_key": valid_sk,
                        "description": "Legenda atualizada"
                    }]
                }]
            }]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 200)
        self.photo_a.refresh_from_db()
        self.assertEqual(self.photo_a.storage_key, valid_sk)
        self.assertEqual(self.photo_a.description, "Legenda atualizada")

    def test_q_reuse_another_photo_storage_key_fails_400(self):
        """Uma foto não pode roubar ou duplicar a storage_key de outra foto existente no banco."""
        # Cria uma segunda foto legítima
        photo2_id = str(uuid.uuid4())
        sk2 = f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/{photo2_id}.jpg"
        Photo.objects.create(id=photo2_id, item=self.item_a, storage_key=sk2)

        # Tentativa de uma terceira foto tentar usar o sk2
        photo3_id = str(uuid.uuid4())
        url = f"/api/inspections/{self.inspection_a.id}/"
        payload = {
            "id": str(self.inspection_a.id),
            "property_address": "Address A Hijack Key",
            "type": "entrada",
            "status": "rascunho",
            "client_name": "A",
            "sections": [{
                "id": str(self.section_a.id),
                "name": "Section A",
                "items": [{
                    "id": str(self.item_a.id),
                    "name": "Item A",
                    "photos": [{
                        "id": photo3_id,
                        "storage_key": sk2
                    }]
                }]
            }]
        }
        response = self.client.put(url, payload, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertFalse(Photo.objects.filter(id=photo3_id).exists())

