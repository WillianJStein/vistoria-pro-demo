import uuid
from unittest.mock import patch, MagicMock
from django.test import TestCase
from rest_framework.test import APIClient
from rest_framework import status
from api.models import Tenant, CustomUser, Inspection, Section, InspectionItem, Photo

class CrossTenantSecurityTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        
        # Tenants
        self.tenant_a = Tenant.objects.create(name="Tenant Alpha", slug="alpha")
        self.tenant_b = Tenant.objects.create(name="Tenant Beta", slug="beta")

        # Usuários regulares
        self.user_a = CustomUser.objects.create_user(
            username="user_alpha", email="alpha@example.com", password="pwd",
            tenant=self.tenant_a, role="vistoriador"
        )
        self.user_b = CustomUser.objects.create_user(
            username="user_beta", email="beta@example.com", password="pwd",
            tenant=self.tenant_b, role="vistoriador"
        )

        # Usuários admin de tenant
        self.admin_b = CustomUser.objects.create_user(
            username="admin_beta", email="admin_beta@example.com", password="pwd",
            tenant=self.tenant_b, role="admin"
        )

        # Superusuário global (sem tenant associado)
        self.superuser = CustomUser.objects.create_superuser(
            username="super_root", email="root@example.com", password="pwd"
        )

        # Vistoria legítima do Tenant A com seções, itens e foto
        self.inspection_a = Inspection.objects.create(
            tenant=self.tenant_a,
            client_name="Cliente Original Alpha",
            property_address="Rua das Flores, 100",
            status="rascunho",
            type="entrada"
        )
        self.section_a = Section.objects.create(
            inspection=self.inspection_a, name="Sala"
        )
        self.item_a = InspectionItem.objects.create(
            section=self.section_a, name="Porta Principal"
        )
        self.photo_a = Photo.objects.create(
            item=self.item_a,
            storage_key=f"tenant/{self.tenant_a.id}/inspection/{self.inspection_a.id}/photo/p1.jpeg",
            mime_type="image/jpeg"
        )

    def test_1_user_a_can_update_own_legitimate_inspection(self):
        """1. Um usuário do Tenant A pode atualizar a própria vistoria legítima."""
        self.client.force_authenticate(user=self.user_a)
        payload = {
            "id": str(self.inspection_a.id),
            "client_name": "Cliente Alpha Atualizado",
            "property_address": "Rua das Flores, 105"
        }
        res = self.client.post('/api/inspections/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.inspection_a.refresh_from_db()
        self.assertEqual(self.inspection_a.client_name, "Cliente Alpha Atualizado")
        self.assertEqual(self.inspection_a.property_address, "Rua das Flores, 105")
        self.assertEqual(self.inspection_a.tenant, self.tenant_a)

    def test_2_user_b_cannot_update_tenant_a_inspection_via_post_existing_id(self):
        """2. Um usuário do Tenant B não pode atualizar uma vistoria do Tenant A por meio de POST com ID existente."""
        self.client.force_authenticate(user=self.user_b)
        malicious_payload = {
            "id": str(self.inspection_a.id),
            "client_name": "Hacked by Beta",
            "property_address": "Rua Invasora, 666"
        }
        res = self.client.post('/api/inspections/', malicious_payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_3_user_cannot_alter_tenant_via_put_or_patch(self):
        """3. Um usuário não pode alterar o tenant por meio de PUT ou PATCH."""
        self.client.force_authenticate(user=self.user_a)
        
        # Tentativa de transferir para Tenant B via PUT
        put_payload = {
            "client_name": "Tentativa Troca Tenant",
            "tenant": str(self.tenant_b.id)
        }
        res_put = self.client.put(f'/api/inspections/{self.inspection_a.id}/', put_payload, format='json')
        self.assertIn(res_put.status_code, [status.HTTP_200_OK, status.HTTP_400_BAD_REQUEST])
        self.inspection_a.refresh_from_db()
        self.assertEqual(self.inspection_a.tenant, self.tenant_a)

        # Tentativa via PATCH
        res_patch = self.client.patch(f'/api/inspections/{self.inspection_a.id}/', {"tenant": str(self.tenant_b.id)}, format='json')
        self.assertIn(res_patch.status_code, [status.HTTP_200_OK, status.HTTP_400_BAD_REQUEST])
        self.inspection_a.refresh_from_db()
        self.assertEqual(self.inspection_a.tenant, self.tenant_a)

    def test_4_rejected_attempt_leaves_original_inspection_completely_intact(self):
        """4. Uma tentativa recusada não altera o tenant, cliente, endereço, itens nem fotos da vistoria original."""
        self.client.force_authenticate(user=self.user_b)
        malicious_payload = {
            "id": str(self.inspection_a.id),
            "client_name": "Sobrescrita Maliciosa",
            "property_address": "Endereco Malicioso",
            "sections": [
                {
                    "name": "Nova Secao Falsa",
                    "items": [
                        {"name": "Item Falso", "photos": []}
                    ]
                }
            ]
        }
        res = self.client.post('/api/inspections/', malicious_payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

        # Verifica integridade estrita de todos os dados originais
        self.inspection_a.refresh_from_db()
        self.assertEqual(self.inspection_a.tenant, self.tenant_a)
        self.assertEqual(self.inspection_a.client_name, "Cliente Original Alpha")
        self.assertEqual(self.inspection_a.property_address, "Rua das Flores, 100")
        self.assertEqual(self.inspection_a.sections.count(), 1)
        self.assertEqual(self.inspection_a.sections.first().name, "Sala")
        self.assertEqual(self.inspection_a.sections.first().items.count(), 1)
        self.assertEqual(self.inspection_a.sections.first().items.first().name, "Porta Principal")
        self.assertEqual(self.inspection_a.sections.first().items.first().photos.count(), 1)

    def test_5_normal_creation_of_new_inspection_continues_working(self):
        """5. A criação normal de uma nova vistoria continua funcionando."""
        self.client.force_authenticate(user=self.user_b)
        new_id = str(uuid.uuid4())
        payload = {
            "id": new_id,
            "client_name": "Novo Cliente Beta",
            "property_address": "Avenida Brasil, 500"
        }
        res = self.client.post('/api/inspections/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        new_insp = Inspection.objects.get(id=new_id)
        self.assertEqual(new_insp.tenant, self.tenant_b)
        self.assertEqual(new_insp.client_name, "Novo Cliente Beta")

    def test_6_legitimate_sync_of_drafts_with_precreated_id_works(self):
        """6. A sincronização legítima de rascunhos com ID previamente criado continua funcionando."""
        self.client.force_authenticate(user=self.user_a)
        draft_id = str(uuid.uuid4())
        
        # Primeiro envio (cria rascunho)
        p1 = {"id": draft_id, "client_name": "Rascunho Inicial", "property_address": "Rua Inicial"}
        res1 = self.client.post('/api/inspections/', p1, format='json')
        self.assertEqual(res1.status_code, status.HTTP_201_CREATED)

        # Segundo envio com mesmo ID (sincronização de rascunho legítimo do mesmo tenant)
        p2 = {"id": draft_id, "client_name": "Rascunho Sincronizado", "property_address": "Rua Inicial Alterada"}
        res2 = self.client.post('/api/inspections/', p2, format='json')
        self.assertEqual(res2.status_code, status.HTTP_201_CREATED)

        synced = Inspection.objects.get(id=draft_id)
        self.assertEqual(synced.client_name, "Rascunho Sincronizado")
        self.assertEqual(synced.tenant, self.tenant_a)

    def test_7_admin_users_follow_explicit_tenant_isolation(self):
        """7. Usuários administradores de um tenant não podem sequestrar vistorias de outro tenant."""
        # admin_b tem role='admin' mas pertence ao Tenant B
        self.client.force_authenticate(user=self.admin_b)
        
        payload = {
            "id": str(self.inspection_a.id),
            "client_name": "Admin Beta Tentando Modificar Alpha"
        }
        res = self.client.post('/api/inspections/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

        # Vistoria original A continua intacta
        self.inspection_a.refresh_from_db()
        self.assertEqual(self.inspection_a.tenant, self.tenant_a)
        self.assertEqual(self.inspection_a.client_name, "Cliente Original Alpha")

    def test_8_user_cannot_update_tenantless_inspection_via_create(self):
        """8. Um usuário comum não consegue atualizar uma vistoria cujo tenant seja nulo."""
        insp_null = Inspection.objects.create(
            tenant=None,
            client_name="Vistoria Sem Tenant",
            property_address="Rua Sem Dono, 0"
        )
        sec_null = Section.objects.create(inspection=insp_null, name="SecNull")
        item_null = InspectionItem.objects.create(section=sec_null, name="ItemNull")

        self.client.force_authenticate(user=self.user_a)
        payload = {
            "id": str(insp_null.id),
            "client_name": "Tentativa Invasao Tenantless",
            "property_address": "Rua Modificada"
        }
        res = self.client.post('/api/inspections/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

        # Dados da vistoria nula permanecem 100% intactos
        insp_null.refresh_from_db()
        self.assertIsNone(insp_null.tenant)
        self.assertEqual(insp_null.client_name, "Vistoria Sem Tenant")
        self.assertEqual(insp_null.property_address, "Rua Sem Dono, 0")
        self.assertEqual(insp_null.sections.count(), 1)
        self.assertEqual(insp_null.sections.first().items.count(), 1)

    def test_9_user_cannot_update_tenantless_inspection_via_put(self):
        """9. Um usuário comum não consegue atualizar uma vistoria sem tenant via PUT/PATCH."""
        insp_null = Inspection.objects.create(
            tenant=None,
            client_name="Vistoria Sem Tenant PUT",
            property_address="Rua Sem Dono, 10"
        )
        self.client.force_authenticate(user=self.user_a)
        res = self.client.put(f'/api/inspections/{insp_null.id}/', {"client_name": "Hack PUT"}, format='json')
        self.assertIn(res.status_code, [status.HTTP_403_FORBIDDEN, status.HTTP_404_NOT_FOUND])

        insp_null.refresh_from_db()
        self.assertEqual(insp_null.client_name, "Vistoria Sem Tenant PUT")

    def test_10_admin_without_tenant_has_no_implicit_access_over_other_tenants(self):
        """10. Um administrador sem tenant não recebe permissões implícitas sobre vistorias de outros tenants."""
        admin_no_tenant = CustomUser.objects.create_user(
            username="admin_sem_tenant", email="admin_notenant@example.com", password="pwd",
            tenant=None, role="admin"
        )
        self.client.force_authenticate(user=admin_no_tenant)
        payload = {
            "id": str(self.inspection_a.id),
            "client_name": "Admin Sem Tenant Tentando Alterar Alpha"
        }
        res = self.client.post('/api/inspections/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

        self.inspection_a.refresh_from_db()
        self.assertEqual(self.inspection_a.tenant, self.tenant_a)
        self.assertEqual(self.inspection_a.client_name, "Cliente Original Alpha")

    def test_11_admin_without_tenant_cannot_claim_tenantless_inspection(self):
        """11. Um administrador sem tenant não pode se apropriar de vistoria sem tenant."""
        admin_no_tenant = CustomUser.objects.create_user(
            username="admin_notenant_claim", email="admin_claim@example.com", password="pwd",
            tenant=None, role="admin"
        )
        insp_null = Inspection.objects.create(
            tenant=None,
            client_name="Vistoria Orfa",
            property_address="Rua Orfa, 99"
        )
        self.client.force_authenticate(user=admin_no_tenant)
        payload = {
            "id": str(insp_null.id),
            "client_name": "Admin Sem Tenant Reivindicando"
        }
        res = self.client.post('/api/inspections/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

        insp_null.refresh_from_db()
        self.assertIsNone(insp_null.tenant)
        self.assertEqual(insp_null.client_name, "Vistoria Orfa")

    def test_12_legitimate_admin_with_explicit_tenant_syncs_own_inspection(self):
        """12. Um administrador com tenant explícito sincroniza normalmente as vistorias do seu próprio tenant."""
        admin_a = CustomUser.objects.create_user(
            username="admin_alpha_legit", email="admin_alpha@example.com", password="pwd",
            tenant=self.tenant_a, role="admin"
        )
        self.client.force_authenticate(user=admin_a)
        payload = {
            "id": str(self.inspection_a.id),
            "client_name": "Cliente Alpha Sincronizado pelo Admin A",
            "property_address": "Rua das Flores, 110"
        }
        res = self.client.post('/api/inspections/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)

        self.inspection_a.refresh_from_db()
        self.assertEqual(self.inspection_a.tenant, self.tenant_a)
        self.assertEqual(self.inspection_a.client_name, "Cliente Alpha Sincronizado pelo Admin A")
        self.assertEqual(self.inspection_a.property_address, "Rua das Flores, 110")

    def test_13_cross_tenant_isolation_across_all_resource_endpoints(self):
        """
        13. Revalidação multi-tenant completa em todos os endpoints com ID de recurso:
        listagem, detalhe, PUT/PATCH, DELETE, create-exit, refresh-photo-urls e download_pdf
        para vistoriador_b, admin_b, admin_a e superuser.
        """
        admin_a = CustomUser.objects.create_user(
            username="admin_alpha_full", email="admin_a_full@example.com", password="pwd",
            tenant=self.tenant_a, role="admin"
        )
        # Usuários de outro tenant (vistoriador_b e admin_b) nunca veem, alteram, clonam ou apagam Alpha
        for foreign_user in (self.user_b, self.admin_b):
            self.client.force_authenticate(user=foreign_user)

            list_res = self.client.get('/api/inspections/')
            self.assertEqual(list_res.status_code, status.HTTP_200_OK)
            items = list_res.json()
            ids = [i['id'] for i in (items.get('results', items) if isinstance(items, dict) else items)]
            self.assertNotIn(str(self.inspection_a.id), ids)

            self.assertEqual(self.client.get(f'/api/inspections/{self.inspection_a.id}/').status_code, status.HTTP_404_NOT_FOUND)
            self.assertEqual(self.client.patch(f'/api/inspections/{self.inspection_a.id}/', {'client_name': 'Hack'}, format='json').status_code, status.HTTP_404_NOT_FOUND)
            self.assertEqual(self.client.delete(f'/api/inspections/{self.inspection_a.id}/').status_code, status.HTTP_404_NOT_FOUND)
            self.assertEqual(self.client.post(f'/api/inspections/{self.inspection_a.id}/create-exit/').status_code, status.HTTP_404_NOT_FOUND)
            self.assertEqual(self.client.post(f'/api/inspections/{self.inspection_a.id}/refresh-photo-urls/', {}, format='json').status_code, status.HTTP_404_NOT_FOUND)
            self.assertEqual(self.client.get(f'/api/inspections/{self.inspection_a.id}/download_pdf/').status_code, status.HTTP_404_NOT_FOUND)

            # Nada foi criado, modificado ou excluído em Tenant A
            self.assertTrue(Inspection.objects.filter(id=self.inspection_a.id).exists())
            self.assertEqual(Inspection.objects.filter(linked_entry_inspection=self.inspection_a).count(), 0)
            self.inspection_a.refresh_from_db()
            self.assertEqual(self.inspection_a.client_name, "Cliente Original Alpha")

        # Admin do próprio Tenant A e superusuário global têm acesso legítimo aos endpoints de leitura/ação
        with patch('api.storage_adapter.generate_presigned_get', return_value='https://mock-r2/signed.jpg'):
            for authorized_user in (admin_a, self.superuser):
                self.client.force_authenticate(user=authorized_user)
                self.assertEqual(self.client.get(f'/api/inspections/{self.inspection_a.id}/').status_code, status.HTTP_200_OK)
                urls_res = self.client.post(f'/api/inspections/{self.inspection_a.id}/refresh-photo-urls/', {}, format='json')
                self.assertEqual(urls_res.status_code, status.HTTP_200_OK)
                self.assertIn(str(self.photo_a.id), urls_res.json()['urls'])

                with patch('api.pdf_generator.get_photo_bytes', side_effect=Exception("skip")):
                    pdf_res = self.client.get(f'/api/inspections/{self.inspection_a.id}/download_pdf/')
                    self.assertEqual(pdf_res.status_code, status.HTTP_200_OK)

        # Admin do próprio Tenant A consegue criar saída; superuser consegue excluir vistoria
        self.client.force_authenticate(user=admin_a)
        exit_res = self.client.post(f'/api/inspections/{self.inspection_a.id}/create-exit/')
        self.assertEqual(exit_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(Inspection.objects.filter(linked_entry_inspection=self.inspection_a).count(), 1)

        self.client.force_authenticate(user=self.superuser)
        del_res = self.client.delete(f'/api/inspections/{self.inspection_a.id}/')
        self.assertEqual(del_res.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(Inspection.objects.filter(id=self.inspection_a.id).exists())

