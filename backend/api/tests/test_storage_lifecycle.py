import os
from datetime import timedelta
from unittest.mock import patch, MagicMock
from django.test import TransactionTestCase
from django.utils import timezone
from django.db import transaction
from django.core.management import call_command
from django.conf import settings
from api.models import Tenant, Inspection, Section, InspectionItem, Photo, PendingStoragePurge

class StorageLifecycleTestCase(TransactionTestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name="Tenant Lifecycle")
        self.inspection = Inspection.objects.create(tenant=self.tenant, type='entrada')
        self.section = Section.objects.create(inspection=self.inspection, name="Sala")
        self.item = InspectionItem.objects.create(section=self.section, name="Porta")

    def test_normal_photo_deletion_queues_purge(self):
        photo = Photo.objects.create(
            item=self.item, 
            storage_key=f"tenant/{self.tenant.id}/inspection/{self.inspection.id}/photo/1.jpg"
        )
        self.assertEqual(PendingStoragePurge.objects.count(), 0)
        
        photo.delete()
        self.assertEqual(PendingStoragePurge.objects.count(), 1)
        purge = PendingStoragePurge.objects.first()
        self.assertEqual(purge.storage_key, photo.storage_key)

    def test_cascade_deletion_queues_purge(self):
        p1 = Photo.objects.create(
            item=self.item, 
            storage_key=f"tenant/{self.tenant.id}/inspection/{self.inspection.id}/photo/p1.jpg"
        )
        p2 = Photo.objects.create(
            item=self.item, 
            storage_key=f"tenant/{self.tenant.id}/inspection/{self.inspection.id}/photo/p2.jpg"
        )
        
        # Apagar a vistoria (cascade em sections, items e photos)
        self.inspection.delete()
        
        self.assertEqual(PendingStoragePurge.objects.count(), 2)
        keys = PendingStoragePurge.objects.values_list('storage_key', flat=True)
        self.assertIn(p1.storage_key, keys)
        self.assertIn(p2.storage_key, keys)

    def test_rollback_prevents_purge(self):
        photo = Photo.objects.create(
            item=self.item, 
            storage_key=f"tenant/{self.tenant.id}/inspection/{self.inspection.id}/photo/rb.jpg"
        )
        
        photo_id = photo.id
        try:
            with transaction.atomic():
                photo.delete()
                self.assertEqual(PendingStoragePurge.objects.count(), 1)
                raise ValueError("Forcing Rollback!")
        except ValueError:
            pass
            
        # O photo não foi apagado
        self.assertTrue(Photo.objects.filter(id=photo_id).exists())
        # O queue de purge sofreu rollback junto e não existe
        self.assertEqual(PendingStoragePurge.objects.count(), 0)

    @patch('api.management.commands.storage_cleanup.delete_cloud_object')
    def test_storage_cleanup_processes_queue_successfully(self, mock_delete):
        PendingStoragePurge.objects.create(storage_key="test/1.jpg")
        self.assertEqual(PendingStoragePurge.objects.count(), 1)
        
        call_command('storage_cleanup', limit=10, max_orphans=0)
        
        expected_provider = getattr(settings, 'STORAGE_PROVIDER', 's3')
        mock_delete.assert_called_once_with(expected_provider, 'test/1.jpg') # fallback default from settings
        self.assertEqual(PendingStoragePurge.objects.count(), 0)

    @patch('api.management.commands.storage_cleanup.delete_cloud_object')
    def test_storage_cleanup_handles_deletion_failure(self, mock_delete):
        mock_delete.side_effect = Exception("AWS Down")
        purge = PendingStoragePurge.objects.create(storage_key="test/fail.jpg")
        
        call_command('storage_cleanup', limit=10, max_orphans=0)
        
        purge.refresh_from_db()
        self.assertEqual(purge.attempt_count, 1)
        self.assertEqual(purge.last_error, "AWS Down")
        # Item continua na fila
        self.assertEqual(PendingStoragePurge.objects.count(), 1)

    @patch('api.management.commands.storage_cleanup.get_s3_client')
    @patch('api.management.commands.storage_cleanup.delete_cloud_object')
    def test_storage_cleanup_orphaned_uploads(self, mock_delete, mock_get_client):
        # Configurar mock client e paginator
        mock_client = MagicMock()
        mock_get_client.return_value = mock_client
        mock_paginator = MagicMock()
        mock_client.get_paginator.return_value = mock_paginator
        
        old_date = timezone.now() - timedelta(hours=48)
        recent_date = timezone.now() - timedelta(hours=2)
        
        mock_paginator.paginate.return_value = [{
            'Contents': [
                {'Key': 'orphan/old.jpg', 'LastModified': old_date},
                {'Key': 'orphan/recent.jpg', 'LastModified': recent_date},
                {'Key': 'valid/old.jpg', 'LastModified': old_date},
            ]
        }]
        
        # Uma dessas chaves existe no DB
        Photo.objects.create(item=self.item, storage_key='valid/old.jpg')
        
        # O recente é ignorado pela idade (2h < 24h)
        # O 'valid/old.jpg' existe no BD -> ignorado
        # O 'orphan/old.jpg' deve ser deletado
        
        call_command('storage_cleanup', limit=10, max_orphans=100, age_hours=24)
        
        mock_delete.assert_called_once()
        args, kwargs = mock_delete.call_args
        self.assertEqual(args[1], 'orphan/old.jpg')

    @patch('api.management.commands.storage_cleanup.get_s3_client')
    @patch('api.management.commands.storage_cleanup.delete_cloud_object')
    def test_dry_run_no_deletion(self, mock_delete, mock_get_client):
        # Configurar mock client e paginator para orphan
        mock_client = MagicMock()
        mock_get_client.return_value = mock_client
        mock_paginator = MagicMock()
        mock_client.get_paginator.return_value = mock_paginator
        mock_paginator.paginate.return_value = [{
            'Contents': [
                {'Key': 'orphan/dry_run.jpg', 'LastModified': timezone.now() - timedelta(hours=48)},
            ]
        }]

        purge = PendingStoragePurge.objects.create(storage_key="test/dry_run.jpg")
        
        call_command('storage_cleanup', limit=10, max_orphans=100, age_hours=24, dry_run=True)
        
        # O mock de exclusão NUNCA deve ser chamado em dry-run
        mock_delete.assert_not_called()
        
        # Os objetos devem continuar no banco
        self.assertTrue(PendingStoragePurge.objects.filter(id=purge.id).exists())

    @patch('api.management.commands.storage_cleanup.delete_cloud_object')
    def test_revalidation_preserves_recovered_key(self, mock_delete):
        # 1. Simular uma chave que entrou na fila de purge (ex: deleção falhou ou foi abortada mas queue rodou)
        purge = PendingStoragePurge.objects.create(storage_key="test/recovered.jpg")
        
        # 2. Simular que, antes do worker do purge rodar, a chave foi REUTILIZADA num upload válido
        Photo.objects.create(item=self.item, storage_key="test/recovered.jpg")
        
        # 3. Rodar a limpeza
        call_command('storage_cleanup', limit=10, max_orphans=0)
        
        # O cloud object NÃO pode ser apagado pois a foto está ativa
        mock_delete.assert_not_called()
        
        # Mas a pendência deve ser resolvida (removida) para não travar a fila futuramente
        self.assertFalse(PendingStoragePurge.objects.filter(id=purge.id).exists())

    @patch('api.management.commands.storage_cleanup.delete_cloud_object')
    def test_max_retries_prevent_infinite_loop(self, mock_delete):
        # Criar um item que já falhou MAX_RETRIES vezes (default 3)
        purge = PendingStoragePurge.objects.create(storage_key="test/poison_pill.jpg", attempt_count=3)
        
        call_command('storage_cleanup', limit=10, max_orphans=0, max_retries=3)
        
        # Não deve sequer tentar apagar
        mock_delete.assert_not_called()
        
        # E o item continua no banco aguardando intervenção manual
        self.assertTrue(PendingStoragePurge.objects.filter(id=purge.id).exists())
