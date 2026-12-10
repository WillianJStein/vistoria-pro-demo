import logging
from datetime import timedelta
from django.utils import timezone
from django.core.management.base import BaseCommand
from django.conf import settings
from django.db.models import Exists, OuterRef
from api.models import Photo, PendingStoragePurge
from api.storage_adapter import delete_cloud_object, get_s3_client

logger = logging.getLogger(__name__)

class Command(BaseCommand):
    help = "Limpeza segura de arquivos órfãos no Cloudflare R2 / S3"

    def add_arguments(self, parser):
        parser.add_argument('--limit', type=int, default=500, help="Limite de arquivos na queue para processar.")
        parser.add_argument('--max-orphans', type=int, default=1000, help="Limite de objetos avaliados no bucket R2.")
        parser.add_argument('--age-hours', type=int, default=24, help="Idade mínima (horas) para apagar uploads órfãos.")
        parser.add_argument('--max-retries', type=int, default=3, help="Limite de tentativas para objetos pendentes.")
        parser.add_argument('--dry-run', action='store_true', help="Apenas exibe contagens, sem realizar nenhuma operação destrutiva no R2.")

    def handle(self, *args, **options):
        limit = options['limit']
        max_orphans = options['max_orphans']
        age_hours = options['age_hours']
        max_retries = options['max_retries']
        dry_run = options['dry_run']
        
        mode = "[DRY-RUN] " if dry_run else ""
        self.stdout.write(f"{mode}Iniciando Storage Cleanup...")

        # 1. PROCESSAR FILA DE PURGE (DELEÇÕES CONHECIDAS)
        pendings = PendingStoragePurge.objects.filter(attempt_count__lt=max_retries)[:limit]
        pending_evaluated = 0
        deleted_count = 0
        error_count = 0
        recovered_count = 0
        
        for pending in pendings:
            pending_evaluated += 1
            # Revalidação: Se o storage_key foi reaproveitado e agora pertence a uma Photo válida
            if Photo.objects.filter(storage_key=pending.storage_key).exists():
                self.stdout.write(self.style.WARNING(f"{mode}Chave referenciada: {pending.storage_key} ressuscitou no banco. Abortando purge."))
                recovered_count += 1
                if not dry_run:
                    # Resolvemos a pendência apenas descartando-a, pois a foto agora é válida
                    pending.delete()
                continue

            try:
                if not dry_run:
                    delete_cloud_object(settings.STORAGE_PROVIDER, pending.storage_key)
                    pending.delete()
                deleted_count += 1
            except Exception as e:
                error_count += 1
                logger.error(f"Erro ao deletar object {pending.storage_key}: {e}")
                if not dry_run:
                    pending.attempt_count += 1
                    pending.last_error = str(e)
                    pending.save()

        self.stdout.write(self.style.SUCCESS(f"{mode}Purge Queue: {pending_evaluated} avaliados, {deleted_count} apagados, {recovered_count} recuperados, {error_count} erros."))

        # 2. GARBAGE COLLECTION PARA UPLOADS ABANDONADOS NO BUCKET
        client = get_s3_client()
        paginator = client.get_paginator('list_objects_v2')
        pages = paginator.paginate(Bucket=settings.AWS_STORAGE_BUCKET_NAME)

        cutoff = timezone.now() - timedelta(hours=age_hours)
        processed_orphans = 0
        deleted_orphans = 0

        self.stdout.write(f"{mode}Buscando uploads abandonados mais antigos que {cutoff}...")

        try:
            for page in pages:
                if 'Contents' not in page:
                    continue
                    
                for obj in page['Contents']:
                    if processed_orphans >= max_orphans:
                        self.stdout.write(self.style.WARNING(f"Limite max_orphans={max_orphans} atingido."))
                        return

                    key = obj['Key']
                    last_modified = obj['LastModified']
                    
                    # Ignorar arquivos muito recentes (pode ser um upload em andamento)
                    if last_modified > cutoff:
                        continue
                        
                    processed_orphans += 1
                    
                    # Verificação idempotente: O objeto existe no banco como Photo ativo?
                    # E existe na fila de Purge? (se estiver na fila, deixa a fila lidar)
                    if not Photo.objects.filter(storage_key=key).exists() and not PendingStoragePurge.objects.filter(storage_key=key).exists():
                        # Objeto existe apenas no R2 e é antigo. É um upload abandonado!
                        try:
                            if not dry_run:
                                delete_cloud_object(settings.STORAGE_PROVIDER, key)
                            deleted_orphans += 1
                        except Exception as e:
                            logger.error(f"Erro ao limpar orphan object {key}: {e}")

        except Exception as e:
            self.stdout.write(self.style.ERROR(f"Erro ao listar objetos do bucket: {e}"))

        self.stdout.write(self.style.SUCCESS(f"{mode}GC Concluído: {processed_orphans} verificados, {deleted_orphans} candidatos a deleção/apagados."))
