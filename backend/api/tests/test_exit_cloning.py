import uuid
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework import status
from api.models import (
    Tenant, CustomUser, Inspection, Section, InspectionItem, Photo, FurnitureItem
)

class ExitInspectionCloningTest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.tenant = Tenant.objects.create(name="Imobiliária Teste", slug="IBTEST")
        self.user = CustomUser.objects.create_user(
            username="vistoriador_teste",
            email="vistoriador@teste.com",
            password="password123",
            tenant=self.tenant,
            first_name="Carlos",
            last_name="Silva"
        )
        self.client.force_authenticate(user=self.user)

        # Criar Vistoria de Entrada completa com seções, itens e fotos
        self.entry_inspection = Inspection.objects.create(
            tenant=self.tenant,
            type='entrada',
            status='concluida',
            company_name='Imobiliária Teste',
            property_address='Rua das Flores',
            property_number='123',
            property_city='São Paulo',
            property_state='SP',
            tenant_name='João Locatário',
            landlord_name='Maria Proprietária',
            inspector=self.user,
            inspector_name='Carlos Silva',
            date=timezone.now().date(),
            overall_conservation_state='Bom'
        )

        self.section_sala = Section.objects.create(
            inspection=self.entry_inspection,
            name='Sala de Estar'
        )

        self.item_parede = InspectionItem.objects.create(
            section=self.section_sala,
            name='Paredes e Pintura',
            status='Bom',
            description='Pintura látex branca em bom estado, sem manchas.'
        )

        # Adicionar fotos à entrada
        self.photo1 = Photo.objects.create(
            item=self.item_parede,
            url='https://r2.storage.com/foto1.jpg',
            description='Foto frontal da parede',
            view_key='frontal'
        )
        self.photo2 = Photo.objects.create(
            item=self.item_parede,
            url='https://r2.storage.com/foto2.jpg',
            description='Detalhe do rodapé',
            view_key='detalhe'
        )

    def test_create_exit_success(self):
        """Testa o fluxo completo e bem-sucedido de clonagem da entrada para saída."""
        url = f"/api/inspections/{self.entry_inspection.id}/create-exit/"
        response = self.client.post(url)

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        data = response.json()
        self.assertIn('exit_inspection', data)
        exit_data = data['exit_inspection']

        # 1. Validações da Vistoria de Saída
        exit_id = exit_data['id']
        exit_obj = Inspection.objects.get(id=exit_id)

        self.assertEqual(exit_obj.type, 'saida')
        self.assertEqual(exit_obj.linked_entry_inspection, self.entry_inspection)
        self.assertEqual(exit_obj.status, 'rascunho')
        self.assertIsNone(exit_obj.overall_conservation_state)
        self.assertEqual(exit_obj.property_address, 'Rua das Flores')
        self.assertEqual(exit_obj.tenant_name, 'João Locatário')

        # 2. Validações de Seção
        self.assertEqual(exit_obj.sections.count(), 1)
        exit_section = exit_obj.sections.first()
        self.assertEqual(exit_section.name, 'Sala de Estar')

        # 3. Validações de Itens
        self.assertEqual(exit_section.items.count(), 1)
        exit_item = exit_section.items.first()

        self.assertEqual(exit_item.name, 'Paredes e Pintura')
        self.assertIsNone(exit_item.status)
        self.assertIsNone(exit_item.description)
        self.assertEqual(exit_item.entry_status, 'Bom')
        self.assertEqual(exit_item.entry_description, 'Pintura látex branca em bom estado, sem manchas.')
        self.assertEqual(exit_item.linked_entry_item, self.item_parede)
        self.assertFalse(exit_item.ai_evidence_insufficient)
        self.assertFalse(exit_item.status_changed)

        # 4. Validações de Fotos (Regra estrita: fotos NÃO são clonadas)
        self.assertEqual(exit_item.photos.count(), 0)
        self.assertEqual(self.item_parede.photos.count(), 2)

        # 5. Serializer expõe entry_photos referenciadas
        self.assertEqual(len(exit_data['sections'][0]['items'][0]['entry_photos']), 2)

    def test_create_exit_not_found(self):
        """Testa tentativa de clonar ID inexistente -> 404."""
        random_id = uuid.uuid4()
        url = f"/api/inspections/{random_id}/create-exit/"
        response = self.client.post(url)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_create_exit_from_non_entry(self):
        """Testa tentativa de clonar uma vistoria que já é de saída -> 400."""
        saida = Inspection.objects.create(
            tenant=self.tenant,
            type='saida',
            status='rascunho',
            property_address='Rua Teste'
        )
        url = f"/api/inspections/{saida.id}/create-exit/"
        response = self.client.post(url)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('Apenas vistorias do tipo "entrada"', response.json()['error'])

    def test_create_exit_duplicate_prevention(self):
        """Testa que não é permitido criar uma segunda saída em aberto para a mesma entrada -> 409."""
        url = f"/api/inspections/{self.entry_inspection.id}/create-exit/"
        
        # Primeira chamada: sucesso
        resp1 = self.client.post(url)
        self.assertEqual(resp1.status_code, status.HTTP_201_CREATED)

        # Segunda chamada: bloqueio por duplicação
        resp2 = self.client.post(url)
        self.assertEqual(resp2.status_code, status.HTTP_409_CONFLICT)
        self.assertIn('Já existe uma vistoria de saída em andamento', resp2.json()['error'])
