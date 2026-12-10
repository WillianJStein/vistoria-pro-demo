import threading
import time
from django.db import IntegrityError, OperationalError, transaction, models, close_old_connections, connection
from django.utils import timezone
from api.models import AIProcessingJob, AIAnalysisLog, DeltaAnalysis, Photo, InspectionItem
from api.ai_service import analyze_image, analyze_image_delta
import logging

logger = logging.getLogger(__name__)

# Configuração baseada no tempo máximo de execução possível do JOB COMPLETO
# Individual: Gemini (~60s)
# Delta: DeepSeek (~60s) + Gemini Fallback (~60s)
# Margem de segurança de rede: 30s
# Total = 150s. Vamos arredondar para 180s para garantir que a transação expirou.
ZOMBIE_TTL_SECONDS = 180

def get_or_create_job(job_type, idempotency_key, generation, photo, item, inspection, prompt_version, schema_version):
    """
    Tenta criar um job de IA. Se falhar por concorrência (IntegrityError), busca o existente.
    Verifica se é um zombie e faz o takeover, se possível.
    """
    for lock_attempt in range(5):
        try:
            with transaction.atomic():
                job = AIProcessingJob.objects.create(
                    job_type=job_type,
                    idempotency_key=idempotency_key,
                    generation=generation,
                    photo=photo,
                    item=item,
                    inspection=inspection,
                    prompt_version=prompt_version,
                    schema_version=schema_version,
                    status='processing',
                    attempt_count=1
                )
                return job, True
        except IntegrityError:
            # Job já existe
            break
        except OperationalError as exc:
            # Contenção de escrita em SQLite sob múltiplas threads simultâneas
            if "locked" in str(exc).lower() and lock_attempt < 4:
                time.sleep(0.05 * (lock_attempt + 1))
                continue
            raise

    # Tenta recuperar o job
    job = AIProcessingJob.objects.get(
        job_type=job_type,
        idempotency_key=idempotency_key,
        generation=generation
    )

    if job.status == 'failed':
        # Tenta reativar o job failed
        rows = AIProcessingJob.objects.filter(
            id=job.id, status='failed'
        ).update(
            status='processing',
            updated_at=timezone.now(),
            attempt_count=models.F('attempt_count') + 1,
            error_message=None,
            error_category=None
        )
        if rows > 0:
            job.refresh_from_db()
            return job, True
        return AIProcessingJob.objects.get(id=job.id), False
        
    elif job.status == 'processing':
        cutoff = timezone.now() - timezone.timedelta(seconds=ZOMBIE_TTL_SECONDS)
        if job.updated_at < cutoff:
            # Zombie recovery
            rows = AIProcessingJob.objects.filter(
                id=job.id, status='processing', updated_at__lt=cutoff
            ).update(
                updated_at=timezone.now(),
                attempt_count=models.F('attempt_count') + 1,
                error_message=None,
                error_category=None
            )
            if rows > 0:
                job.refresh_from_db()
                return job, True

    return job, False


def run_ai_job_background(job_id, mime_type, context=None):
    """
    Executa o trabalho da IA em uma thread de background.
    Não mantém locks de transação do banco abertos durante a requisição externa.
    """
    thread = threading.Thread(
        target=_process_ai_job,
        args=(job_id, mime_type, context)
    )
    thread.daemon = True
    thread.start()


def _process_ai_job(job_id, mime_type, context):
    # Em threads de background reais, limpa conexões antigas fora de blocos atômicos de teste.
    if not connection.in_atomic_block:
        close_old_connections()
    try:
        from api.storage_adapter import get_photo_bytes
        job = AIProcessingJob.objects.get(id=job_id)
        
        if job.job_type == 'individual':
            image_bytes = get_photo_bytes(job.photo)
            result = analyze_image(
                image_bytes=image_bytes,
                mime_type=mime_type,
                item_contexto=job.item.name,
                item=job.item,
                photo=job.photo,
                inspection=job.inspection
            )
            
            with transaction.atomic():
                log = AIAnalysisLog.objects.filter(correlation_id=result.get('correlation_id')).first()
                if log:
                    job.result_log = log
                
                # Salvar análise no item de saída (apenas se for o primeiro a concluir)
                # ou sobrescrever? A regra de negócio anterior sobrescrevia.
                exit_item = job.item
                exit_item.ai_suggested_status = result.get('status_sugerido')
                exit_item.ai_suggested_description = result.get('legenda_curta') or result.get('anomalia_identificada') or ''
                
                is_evidence_insufficient = result.get('visual_evidence_insufficient')
                if is_evidence_insufficient is None:
                    is_evidence_insufficient = (
                        result.get('status_sugerido') == 'N/A'
                        and not result.get('prohibited_language_detected', False)
                        and not result.get('item_context_mismatch', False)
                    )
                exit_item.ai_evidence_insufficient = bool(is_evidence_insufficient)
                exit_item.save(update_fields=['ai_suggested_status', 'ai_suggested_description', 'ai_evidence_insufficient'])

                job.status = 'completed'
                job.save(update_fields=['status', 'result_log', 'updated_at'])

        elif job.job_type == 'delta':
            img_saida_bytes = get_photo_bytes(job.photo)
            entry_photo = Photo.objects.get(id=context.get('entry_photo_id'))
            img_entrada_bytes = get_photo_bytes(entry_photo)

            result = analyze_image_delta(
                img_entrada_bytes=img_entrada_bytes,
                img_saida_bytes=img_saida_bytes,
                context=context,
                mime_type=mime_type,
                item=job.item,
                photo=job.photo,
                inspection=job.inspection
            )
            
            with transaction.atomic():
                entry_photo = Photo.objects.get(id=context.get('entry_photo_id')) if context and context.get('entry_photo_id') else None
                
                delta_record = DeltaAnalysis.objects.create(
                    item=job.item,
                    entry_photo=entry_photo,
                    exit_photo=job.photo,
                    comparacao_possivel=result.get('comparacao_possivel', True),
                    classificacao_comparativa=result.get('classificacao_comparativa', 'indeterminado'),
                    desgaste_natural=result.get('desgaste_natural', 'indeterminado'),
                    descricao_comparativa=result.get('descricao_comparativa', ''),
                    observacao_para_revisao_humana=result.get('observacao_para_revisao_humana', '')
                )
                
                delta_corr_id = result.get('correlation_id')
                log = None
                if delta_corr_id:
                    log = AIAnalysisLog.objects.filter(correlation_id=delta_corr_id).first()
                    if log:
                        log.delta_analysis = delta_record
                        log.save(update_fields=['delta_analysis'])
                
                job.result_delta = delta_record
                job.result_log = log
                job.status = 'completed'
                job.save(update_fields=['status', 'result_delta', 'result_log', 'updated_at'])
                
    except Exception as e:
        logger.error(f"Erro no processamento do Job {job_id}: {e}")
        try:
            AIProcessingJob.objects.filter(id=job_id).update(
                status='failed',
                error_message=str(e),
                error_category='exception',
                updated_at=timezone.now()
            )
        except Exception as inner_e:
            logger.error(f"Falha ao salvar erro no Job {job_id}: {inner_e}")
    finally:
        if not connection.in_atomic_block:
            close_old_connections()
