from django.db.models.signals import pre_delete
from django.dispatch import receiver
from .models import Photo, PendingStoragePurge

@receiver(pre_delete, sender=Photo)
def queue_photo_for_purge(sender, instance, **kwargs):
    """
    Quando uma foto é deletada do banco (seja isoladamente ou em cascata),
    salvamos seu storage_key na fila de exclusão para que uma rotina em lote
    faça a remoção segura do Cloud Storage (S3/R2).
    """
    if instance.storage_key:
        # Usar get_or_create para garantir idempotência caso o objeto seja apagado novamente
        # (embora pre_delete ocorra só uma vez, previne erros).
        PendingStoragePurge.objects.get_or_create(
            storage_key=instance.storage_key
        )
