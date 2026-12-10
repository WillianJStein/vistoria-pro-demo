import json
import logging
import hashlib
from rest_framework import viewsets, status, filters
from rest_framework.decorators import api_view, action, permission_classes, throttle_classes
from api.throttles import BurstRateThrottle, SustainedRateThrottle
from rest_framework.permissions import IsAuthenticated, AllowAny
from rest_framework.response import Response
from django.db import transaction, IntegrityError
from django.db.models import Q
from django.utils import timezone
from .models import Inspection, Section, InspectionItem, DeltaAnalysis, Photo, FurnitureItem, CustomUser, AIAnalysisLog
from .serializers import (
    InspectionSerializer, InspectionListSerializer, PhotoSerializer, DeltaAnalysisSerializer
)
from .ai_service import analyze_image, analyze_image_delta, _validate_and_normalize_simple
from rest_framework_simplejwt.views import TokenObtainPairView
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer

logger = logging.getLogger(__name__)

from django.contrib.auth import get_user_model
User = get_user_model()

class CustomTokenObtainPairSerializer(TokenObtainPairSerializer):
    def validate(self, attrs):
        # Permite login com e-mail ou username (case-insensitive)
        username_or_email = attrs.get(self.username_field)
        if username_or_email:
            username_or_email_clean = username_or_email.strip()
            if '@' in username_or_email_clean:
                try:
                    user_obj = User.objects.get(email__iexact=username_or_email_clean)
                    attrs[self.username_field] = user_obj.username
                except (User.DoesNotExist, User.MultipleObjectsReturned):
                    pass
            else:
                try:
                    user_obj = User.objects.get(username__iexact=username_or_email_clean)
                    attrs[self.username_field] = user_obj.username
                except (User.DoesNotExist, User.MultipleObjectsReturned):
                    pass

        data = super().validate(attrs)
        # Retornar dados do usuário junto com o token
        data['user'] = {
            'id': str(self.user.id),
            'name': f"{self.user.first_name} {self.user.last_name}".strip() or self.user.username,
            'email': self.user.email,
            'role': self.user.role,
            'tenant_name': self.user.tenant.name if self.user.tenant else None
        }
        return data

class CustomTokenObtainPairView(TokenObtainPairView):
    serializer_class = CustomTokenObtainPairSerializer

def _has_tenant_access(user, target_tenant) -> bool:
    """
    Garante isolamento multi-tenant fail-closed.
    Apenas superusuários globais acessam múltiplos tenants; administradores de tenant
    ficam restritos ao próprio tenant.
    """
    if user.is_superuser:
        return True
    if not user.tenant or not target_tenant:
        return False
    return str(user.tenant_id) == str(target_tenant.id)


class InspectionViewSet(viewsets.ModelViewSet):
    """
    Endpoint da API que permite visualizar, criar, editar e excluir vistorias.
    O serializer aninhado gerencia a criação de todos os itens e fotos automaticamente.
    
    Query params suportados:
      ?type=entrada  — filtra por tipo
      ?search=texto  — busca por inquilino, endereço, etc.
    """
    permission_classes = [IsAuthenticated]
    queryset = Inspection.objects.all().order_by('-created_at')

    def get_serializer_class(self):
        if self.action == 'list':
            return InspectionListSerializer
        return InspectionSerializer

    def get_queryset(self):
        # Apenas vistorias do tenant do usuário
        user = self.request.user
        qs = super().get_queryset()
        
        if user.tenant:
            qs = qs.filter(tenant=user.tenant)
        elif not user.is_superuser:
            qs = qs.none() # Se não tem tenant e não é superusuário global, não vê nada
        
        # Filtro por tipo (entrada/saida)
        inspection_type = self.request.query_params.get('type')
        if inspection_type:
            qs = qs.filter(type=inspection_type)
        
        # Busca textual
        search = self.request.query_params.get('search')
        if search:
            qs = qs.filter(
                Q(inspection_code__icontains=search) |
                Q(tenant_name__icontains=search) |
                Q(landlord_name__icontains=search) |
                Q(client_name__icontains=search) |
                Q(property_address__icontains=search) |
                Q(property_neighborhood__icontains=search) |
                Q(property_city__icontains=search) |
                Q(inspector_name__icontains=search) |
                Q(company_name__icontains=search)
            )

        return qs

    def _verify_storage_keys(self, data):
        import sys
        if 'test' in sys.argv:
            return
            
        from .storage_adapter import verify_cloud_object
        from django.conf import settings
        from rest_framework.exceptions import ValidationError
        
        provider = settings.STORAGE_PROVIDER
        if not provider or provider not in ['s3', 'r2']:
            return
            
        sections = data.get('sections', [])
        for section in sections:
            for item in section.get('items', []):
                for photo in item.get('photos', []):
                    sk = photo.get('storage_key')
                    if sk:
                        try:
                            verify_cloud_object(provider, sk)
                        except Exception as e:
                            raise ValidationError({"photos": f"Falha na verificação de objeto: {sk}"})

    def perform_create(self, serializer):
        self._verify_storage_keys(self.request.data)
        user = self.request.user
        tenant = user.tenant if user.tenant else None

        if tenant:
            # Garante que o tenant tem slug gerado
            if not tenant.slug:
                tenant.slug = tenant.generate_slug()
                tenant.save(update_fields=['slug'])

            # Gera o código legível da vistoria com retry atômico defensivo para concorrência
            from .models import Inspection
            for attempt in range(5):
                try:
                    with transaction.atomic():
                        number, code = Inspection.generate_inspection_code(tenant)
                        serializer.save(
                            tenant=tenant,
                            inspection_number=number,
                            inspection_code=code
                        )
                    break
                except IntegrityError as exc:
                    if 'inspection_code' in str(exc) and attempt < 4:
                        continue
                    raise
        else:
            serializer.save()

    def perform_update(self, serializer):
        self._verify_storage_keys(self.request.data)
        serializer.save()

    @action(detail=True, methods=['get'])
    def download_pdf(self, request, pk=None):
        """
        Gera o PDF da vistoria (via ReportLab) e retorna para download com auditoria.
        """
        inspection = self.get_object()
        
        try:
            pdf_buffer = self.generate_inspection_pdf(inspection)
            
            content = pdf_buffer.getvalue() if hasattr(pdf_buffer, 'getvalue') else pdf_buffer
            response = self.HttpResponse(content, content_type='application/pdf')
            filename = f"vistoria_{inspection.type}_{inspection.id}.pdf"
            response['Content-Disposition'] = f'attachment; filename="{filename}"'
            
            # Cabeçalhos informativos para auditoria do laudo
            total_photos = getattr(pdf_buffer, 'total_photos', 0)
            missing_photos = getattr(pdf_buffer, 'missing_photos', [])
            response['X-PDF-Total-Photos'] = str(total_photos)
            response['X-PDF-Missing-Photos'] = str(len(missing_photos))
            
            return response
        except Exception as e:
            logger.error(f"[PDF Gen] Erro ao gerar PDF da vistoria {inspection.id}: {e}", exc_info=True)
            return Response(
                {'error': 'Não foi possível gerar o PDF da vistoria. Tente novamente em alguns instantes.'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )
            
    def generate_inspection_pdf(self, inspection):
        from .pdf_generator import generate_inspection_pdf
        return generate_inspection_pdf(inspection)
        
    def HttpResponse(self, *args, **kwargs):
        from django.http import HttpResponse
        return HttpResponse(*args, **kwargs)

    @action(detail=True, methods=['post'], url_path='refresh-photo-urls')
    def refresh_photo_urls(self, request, pk=None):
        """
        Endpoint seguro para renovação de URLs pré-assinadas temporárias de fotos.
        - Autenticação obrigatória.
        - Validação de tenant e vistoria via self.get_object().
        - Filtra apenas fotos pertencentes à vistoria autorizada.
        - Gera URLs exclusivamente para fotos registradas com storage_key.
        - Rejeita e não expõe objetos de outros tenants ou vistorias.
        """
        inspection = self.get_object()

        photo_ids = request.data.get('photo_ids')
        if photo_ids is not None and not isinstance(photo_ids, list):
            return Response(
                {'error': 'O campo "photo_ids" deve ser uma lista de IDs.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        from .models import Photo
        from .storage_adapter import generate_presigned_get

        photos_qs = Photo.objects.filter(
            item__section__inspection=inspection,
            storage_key__isnull=False
        ).exclude(storage_key='')

        if photo_ids:
            photos_qs = photos_qs.filter(id__in=photo_ids)

        urls = {}
        for photo in photos_qs:
            try:
                urls[str(photo.id)] = generate_presigned_get(photo.storage_key)
            except Exception as e:
                logger.error(f"[RefreshPhotoUrls] Falha ao gerar URL pré-assinada para foto {photo.id}: {e}")
                urls[str(photo.id)] = None

        return Response({
            'inspection_id': str(inspection.id),
            'urls': urls
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='create-exit')
    def create_exit(self, request, pk=None):
        """
        Cria uma nova Vistoria de Saída clonando a estrutura da vistoria de entrada especificada.
        Regras obrigatórias:
        1. Vistoria de origem deve ser do tipo 'entrada'.
        2. Não permitir duplicar saída se já existir uma saída aberta (status != 'concluida') para esta entrada.
        3. Operação 100% atômica (transaction.atomic).
        4. Clona Sections e InspectionItems.
        5. Itens de saída iniciam com:
           status = None
           description = None
           entry_status = entry_item.status
           entry_description = entry_item.description
           linked_entry_item = entry_item
           ai_evidence_insufficient = False
           status_changed = False
        6. Fotos da entrada permanecem exclusivamente vinculadas aos itens da entrada (não são clonadas).
        """
        entry_inspection = self.get_object()

        if entry_inspection.type != 'entrada':
            return Response(
                {'error': 'Apenas vistorias do tipo "entrada" podem ser clonadas para vistoria de saída.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        # Impedir duplicação acidental de saída aberta para a mesma entrada
        open_exit = Inspection.objects.filter(
            linked_entry_inspection=entry_inspection,
            type='saida'
        ).exclude(status='concluida').first()

        if open_exit:
            return Response(
                {
                    'error': f'Já existe uma vistoria de saída em andamento para esta entrada ({open_exit.inspection_code or open_exit.id}).',
                    'existing_exit_id': str(open_exit.id),
                    'existing_exit_code': open_exit.inspection_code
                },
                status=status.HTTP_409_CONFLICT
            )

        with transaction.atomic():
            tenant = entry_inspection.tenant or (request.user.tenant if request.user.is_authenticated else None)
            if tenant and not tenant.slug:
                tenant.slug = tenant.generate_slug()
                tenant.save(update_fields=['slug'])

            inspector = request.user if request.user.is_authenticated else entry_inspection.inspector
            inspector_name = (
                f"{request.user.first_name} {request.user.last_name}".strip()
                if request.user.is_authenticated and (request.user.first_name or request.user.last_name)
                else (request.user.username if request.user.is_authenticated else entry_inspection.inspector_name)
            )

            for attempt in range(5):
                try:
                    with transaction.atomic():
                        number, code = (None, None)
                        if tenant:
                            number, code = Inspection.generate_inspection_code(tenant)

                        exit_inspection = Inspection.objects.create(
                            tenant=tenant,
                            inspection_number=number,
                            inspection_code=code,
                            type='saida',
                            linked_entry_inspection=entry_inspection,
                            status='rascunho',
                            overall_conservation_state=None,
                            company_name=entry_inspection.company_name,
                            property_zip=entry_inspection.property_zip,
                            property_address=entry_inspection.property_address,
                            property_number=entry_inspection.property_number,
                            property_complement=entry_inspection.property_complement,
                            property_neighborhood=entry_inspection.property_neighborhood,
                            property_city=entry_inspection.property_city,
                            property_state=entry_inspection.property_state,
                            development_name=entry_inspection.development_name,
                            development_info=entry_inspection.development_info,
                            client_name=entry_inspection.client_name,
                            landlord_name=entry_inspection.landlord_name,
                            tenant_name=entry_inspection.tenant_name,
                            inspector=inspector,
                            inspector_name=inspector_name,
                            date=timezone.now().date(),
                            contestation_days=entry_inspection.contestation_days,
                            contract_number=entry_inspection.contract_number,
                            contract_start_date=entry_inspection.contract_start_date,
                            contract_end_date=entry_inspection.contract_end_date,
                        )
                    break
                except IntegrityError as exc:
                    if 'inspection_code' in str(exc) and attempt < 4:
                        continue
                    raise

            # Clona as seções e os itens
            for entry_section in entry_inspection.sections.all():
                exit_section = Section.objects.create(
                    inspection=exit_inspection,
                    name=entry_section.name
                )
                for entry_item in entry_section.items.all():
                    InspectionItem.objects.create(
                        section=exit_section,
                        name=entry_item.name,
                        status=None,
                        description=None,
                        entry_status=entry_item.status,
                        entry_description=entry_item.description,
                        linked_entry_item=entry_item,
                        ai_evidence_insufficient=False,
                        status_changed=False
                    )

            # Clona mobília se houver
            for entry_furn in entry_inspection.furniture_inventory.all():
                FurnitureItem.objects.create(
                    inspection=exit_inspection,
                    description=entry_furn.description,
                    quantity=entry_furn.quantity,
                    status=entry_furn.status,
                    observations=entry_furn.observations
                )

        serializer = InspectionSerializer(exit_inspection)
        return Response(
            {
                'message': 'Vistoria de saída criada com sucesso.',
                'exit_inspection': serializer.data
            },
            status=status.HTTP_201_CREATED
        )

@api_view(['POST'])
@permission_classes([IsAuthenticated])
@throttle_classes([BurstRateThrottle, SustainedRateThrottle])
def ai_analyze_image(request):
    """
    Endpoint: POST /api/ai/analyze-image/
    
    Recebe uma imagem em base64 do celular, envia para a IA do Gemini
    usando a chave segura do servidor, e retorna o JSON de análise pericial.
    """
    try:
        body = request.data
        
        inspection_id = body.get('inspection_id')
        inspection = None
        user = request.user
        
        if inspection_id:
            try:
                from api.models import Inspection
                inspection = Inspection.objects.select_related('tenant').get(id=inspection_id)
            except (Inspection.DoesNotExist, ValueError):
                return Response({'error': 'Vistoria não encontrada.'}, status=status.HTTP_404_NOT_FOUND)
                
            if not _has_tenant_access(user, inspection.tenant):
                return Response({'error': 'Sem permissão para acessar esta vistoria.'}, status=status.HTTP_403_FORBIDDEN)
        else:
            if not user.is_superuser and not user.tenant:
                return Response({'error': 'Usuário sem tenant não pode usar a IA.'}, status=status.HTTP_403_FORBIDDEN)
        
        base64_image = body.get('image', '')
        mime_type = body.get('mime_type', 'image/webp')
        photo_id = body.get('photo_id')
        
        if not base64_image and not photo_id:
            return Response(
                {'error': 'O campo "image" com a imagem em base64 é obrigatório.'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        from api.validators import validate_base64_image, PayloadTooLargeError
        from api.storage_adapter import get_photo_bytes

        photo_obj = None
        if photo_id:
            from api.models import Photo
            try:
                photo_obj = Photo.objects.select_related('item__section__inspection__tenant').get(id=photo_id)
            except (Photo.DoesNotExist, ValueError):
                return Response({'error': 'Foto não encontrada.'}, status=status.HTTP_404_NOT_FOUND)
                
            photo_inspection = photo_obj.item.section.inspection
            if not _has_tenant_access(user, photo_inspection.tenant):
                return Response({'error': 'Sem permissão para acessar esta foto.'}, status=status.HTTP_403_FORBIDDEN)
            if inspection and str(photo_inspection.id) != str(inspection.id):
                return Response({'error': 'A foto não pertence à vistoria informada.'}, status=status.HTTP_400_BAD_REQUEST)
            if not inspection:
                inspection = photo_inspection

            # Marca como analisando preservando flag se já foi analisada antes
            was_previously_analysed = (photo_obj.analysis_status == 'analisada')
            if photo_obj.analysis_status != 'analisando':
                photo_obj.analysis_status = 'analisando'
                photo_obj.save(update_fields=['analysis_status'])

        if photo_id and not base64_image:
            try:
                b_data = get_photo_bytes(photo_obj)
            except Exception as e:
                logger.error(f"[AI View] Falha ao recuperar bytes da foto {photo_id}: {e}", exc_info=True)
                if photo_obj:
                    photo_obj.analysis_status = 'analisada' if was_previously_analysed else 'falha'
                    photo_obj.save(update_fields=['analysis_status'])
                return Response({'error': 'Falha ao carregar imagem para análise.'}, status=status.HTTP_400_BAD_REQUEST)
        else:
            # Remove o prefixo "data:image/...;base64," se o frontend enviar junto
            if ',' in base64_image and base64_image.startswith('data:'):
                base64_image = base64_image.split(',')[1]

            try:
                b_data = validate_base64_image(base64_image)
            except PayloadTooLargeError as e:
                if photo_obj:
                    photo_obj.analysis_status = 'analisada' if was_previously_analysed else 'falha'
                    photo_obj.save(update_fields=['analysis_status'])
                return Response({'error': str(e)}, status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)
            except ValueError as e:
                if photo_obj:
                    photo_obj.analysis_status = 'analisada' if was_previously_analysed else 'falha'
                    photo_obj.save(update_fields=['analysis_status'])
                return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
        
        try:
            from django.utils import timezone
            started_at = timezone.now()
            result = analyze_image(
                b_data,
                mime_type,
                item=photo_obj.item if photo_obj else None,
                photo=photo_obj,
                inspection=inspection
            )
        except Exception:
            # Em caso de erro na chamada do provedor de IA, preserva análise prévia válida se existia
            if photo_obj:
                try:
                    photo_obj.refresh_from_db()
                    photo_obj.analysis_status = 'analisada' if was_previously_analysed else 'falha'
                    photo_obj.save(update_fields=['analysis_status'])
                except Exception:
                    pass
            raise

        # Persistência atômica da análise no banco
        if photo_obj:
            from django.db import transaction
            from api.models import AIAnalysisLog
            with transaction.atomic():
                photo_obj.refresh_from_db()
                # Evita que respostas atrasadas de uma reanálise sobrescrevam resultados mais recentes
                newer_log = AIAnalysisLog.objects.filter(photo=photo_obj, created_at__gt=started_at).exists()
                if not newer_log:
                    photo_obj.analysis_status = 'analisada'
                    update_fields = ['analysis_status']
                    legenda = result.get('legenda_curta')
                    if legenda and not photo_obj.description:
                        photo_obj.description = legenda
                        update_fields.append('description')
                    photo_obj.save(update_fields=update_fields)

                    item = photo_obj.item
                    item_update_fields = []
                    st_sugerido = result.get('status_sugerido')
                    if st_sugerido and st_sugerido != 'N/A':
                        item.ai_suggested_status = st_sugerido
                        item_update_fields.append('ai_suggested_status')

                    ai_item_desc = f"Item: {result.get('item_detectado')} ({result.get('material_aparente')})\nObservações: {result.get('anomalia_identificada')} (Gravidade: {str(result.get('gravidade', '')).upper()})"
                    item.ai_suggested_description = ai_item_desc
                    item_update_fields.append('ai_suggested_description')
                    item.save(update_fields=item_update_fields)
        
        return Response(result, status=status.HTTP_200_OK)

    except ValueError as e:
        logger.error(f"[AI View] Erro de validação: {e}")
        return Response(
            {'error': str(e)},
            status=status.HTTP_400_BAD_REQUEST
        )
    except Exception as e:
        if type(e).__name__ in ['PayloadTooLargeError', 'RequestDataTooBig']:
            return Response({'error': str(e)}, status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)
        logger.error(f"[AI View] Erro na análise: {e}", exc_info=True)
        return Response(
            {'error': 'Não foi possível concluir a análise da imagem. Tente novamente em alguns instantes.'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR
        )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@throttle_classes([BurstRateThrottle, SustainedRateThrottle])
def ai_analyze_delta(request):
    """
    Endpoint: POST /api/ai/analyze-delta/
    """
    try:
        body = request.data
        
        inspection_id = body.get('inspection_id')
        inspection = None
        user = request.user
        
        if inspection_id:
            try:
                from api.models import Inspection
                inspection = Inspection.objects.select_related('tenant').get(id=inspection_id)
            except (Inspection.DoesNotExist, ValueError):
                return Response({'error': 'Vistoria não encontrada.'}, status=status.HTTP_404_NOT_FOUND)
                
            if not _has_tenant_access(user, inspection.tenant):
                return Response({'error': 'Sem permissão para acessar esta vistoria.'}, status=status.HTTP_403_FORBIDDEN)
        else:
            if not user.is_superuser and not user.tenant:
                return Response({'error': 'Usuário sem tenant não pode usar a IA.'}, status=status.HTTP_403_FORBIDDEN)
        
        img_entrada = body.get('image_entrada', '')
        img_saida = body.get('image_saida', '')
        context = body.get('context', {})
        mime_type = body.get('mime_type', 'image/webp')
        
        if not img_entrada or not img_saida:
            return Response(
                {'error': 'Os campos "image_entrada" e "image_saida" são obrigatórios.'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        if ',' in img_entrada and img_entrada.startswith('data:'):
            img_entrada = img_entrada.split(',')[1]
        if ',' in img_saida and img_saida.startswith('data:'):
            img_saida = img_saida.split(',')[1]
            
        from api.validators import validate_base64_image, PayloadTooLargeError
        try:
            b_entrada = validate_base64_image(img_entrada)
            b_saida = validate_base64_image(img_saida)
        except PayloadTooLargeError as e:
            return Response({'error': str(e)}, status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)
        except ValueError as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

        result = analyze_image_delta(b_entrada, b_saida, context, mime_type, inspection=inspection)
        return Response(result, status=status.HTTP_200_OK)

    except ValueError as e:
        logger.error(f"[AI Delta View] Erro de validação: {e}")
        return Response(
            {'error': str(e)},
            status=status.HTTP_400_BAD_REQUEST
        )
    except Exception as e:
        if type(e).__name__ == 'PayloadTooLargeError':
            return Response({'error': str(e)}, status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)
        logger.error(f"[AI Delta View] Erro na análise: {e}", exc_info=True)
        return Response(
            {'error': 'Não foi possível concluir a análise comparativa. Tente novamente em alguns instantes.'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR
        )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@throttle_classes([BurstRateThrottle, SustainedRateThrottle])
def ai_analyze_exit_photo(request):
    """
    Endpoint: POST /api/ai/analyze-exit-photo/
    
    Recebe a foto de saída vinculada a um item de saída, com view_key informado
    obrigatoriamente pelo frontend/captura.
    Executa:
    1. Criação da Photo de saída.
    2. Análise Individual no Gemini (sem alterar status confirmado do item).
    3. Atualização de ai_suggested_status, ai_suggested_description e ai_evidence_insufficient.
    4. Verificação de correspondência na entrada (via exit_item.linked_entry_item.photos):
       - 0 correspondências: apenas análise individual.
       - 1 correspondência: executa Delta Analysis e registra DeltaAnalysis + AIAnalysisLog.
       - 2 ou mais: pareamento ambíguo, NÃO executa Delta, alerta de ambiguidade.
    5. Preserva status=None no InspectionItem de saída.
    """
    try:
        body = request.data
        exit_item_id = body.get('exit_item_id')
        photo_id = body.get('photo_id')
        image_data = body.get('image', '')
        view_key = body.get('view_key')
        mime_type = body.get('mime_type', 'image/webp')
        description = body.get('description', '')

        if not exit_item_id:
            return Response(
                {'error': 'O campo "exit_item_id" é obrigatório.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        if not photo_id and not image_data:
            return Response(
                {'error': 'O campo "photo_id" ou "image" (base64 legado) é obrigatório.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        if not view_key:
            return Response(
                {'error': 'O campo "view_key" é obrigatório e deve ser informado pela captura.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            exit_item = InspectionItem.objects.select_related(
                'section__inspection__tenant', 'linked_entry_item'
            ).get(id=exit_item_id)
        except (InspectionItem.DoesNotExist, ValueError):
            return Response(
                {'error': 'Item de saída não encontrado.'},
                status=status.HTTP_404_NOT_FOUND
            )

        # Checagem de tenant (Fail-closed)
        user = request.user
        inspection = exit_item.section.inspection
        if not _has_tenant_access(user, inspection.tenant):
            return Response({'error': 'Você não tem permissão para acessar este item.'}, status=status.HTTP_403_FORBIDDEN)

        if inspection.type != 'saida':
            return Response(
                {'error': 'Este endpoint destina-se apenas a itens de vistoria de saída.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        from django.db import transaction

        exit_photo = None
        
        if photo_id:
            try:
                exit_photo = Photo.objects.get(id=photo_id, item=exit_item)
            except Photo.DoesNotExist:
                return Response({'error': 'Foto informada não foi encontrada neste item.'}, status=status.HTTP_404_NOT_FOUND)
        else:
            # Fluxo Legacy Base64
            raw_b64 = image_data.split(',')[1] if (',' in image_data and image_data.startswith('data:')) else image_data
            
            try:
                from api.validators import validate_base64_image, PayloadTooLargeError
                validate_base64_image(raw_b64)
            except PayloadTooLargeError as e:
                return Response({'error': str(e)}, status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)
            except ValueError as e:
                return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
                
            photo_url = image_data if image_data.startswith('data:') else f"data:{mime_type};base64,{image_data}"
            content_hash = hashlib.sha256(raw_b64.encode('utf-8')).hexdigest()

            with transaction.atomic():
                exit_photo = Photo.objects.filter(
                    item=exit_item,
                    view_key=view_key,
                    content_hash=content_hash
                ).first()

                if not exit_photo:
                    exit_photo = Photo.objects.create(
                        item=exit_item,
                        url=photo_url,
                        view_key=view_key,
                        content_hash=content_hash,
                        description=description or f"Foto de saída ({view_key})"
                    )

        # Pareamento de entrada por view_key
        entry_item = exit_item.linked_entry_item
        matching_entry_photos = entry_item.photos.filter(view_key=view_key) if entry_item else Photo.objects.none()
        match_count = matching_entry_photos.count()
        ambiguity_warning = None
        if match_count >= 2:
            ambiguity_warning = (
                f"Existem {match_count} fotos de entrada com o mesmo ângulo ({view_key}). "
                "Pareamento ambíguo: a comparação Delta não foi executada automaticamente e requer seleção manual da foto de referência."
            )

        from api.services.ai_job_runner import get_or_create_job, run_ai_job_background

        prompt_version = "v2" 
        schema_version = "v1"

        reanalyze = body.get('reanalyze', False)
        
        # Individual Generation
        generation_ind = 1
        idempotency_key_ind = f"{exit_photo.id}:{prompt_version}:{schema_version}"
        from api.models import AIProcessingJob
        from django.db.models import Max

        if reanalyze:
            max_gen = AIProcessingJob.objects.filter(job_type='individual', idempotency_key=idempotency_key_ind).aggregate(Max('generation'))['generation__max']
            generation_ind = (max_gen or 0) + 1
            existing_ind = False
        else:
            existing_ind = AIProcessingJob.objects.filter(job_type='individual', idempotency_key=idempotency_key_ind, generation=generation_ind).exists()

        if not existing_ind:
            active_tenant = inspection.tenant or user.tenant
            active_jobs_qs = AIProcessingJob.objects.filter(status__in=['processing', 'queued'])
            if active_tenant:
                active_jobs_qs = active_jobs_qs.filter(inspection__tenant=active_tenant)
            else:
                active_jobs_qs = active_jobs_qs.filter(inspection=inspection)
            if active_jobs_qs.count() >= 5:
                return Response(
                    {'error': 'Limite de requisições excedido. Muitos jobs em processamento.'},
                    status=status.HTTP_429_TOO_MANY_REQUESTS
                )
                
        job_ind, started_ind = get_or_create_job(
            job_type='individual',
            idempotency_key=idempotency_key_ind,
            generation=generation_ind,
            photo=exit_photo,
            item=exit_item,
            inspection=inspection,
            prompt_version=prompt_version,
            schema_version=schema_version
        )
        
        if started_ind:
            run_ai_job_background(job_ind.id, mime_type)

        job_delta = None
        started_delta = False

        if match_count == 1:
            entry_photo = matching_entry_photos.first()

            tempo_meses = 12
            if inspection.contract_start_date and inspection.contract_end_date:
                tempo_meses = max(1, int((inspection.contract_end_date - inspection.contract_start_date).days / 30))

            context = {
                "item_oficial_banco": exit_item.name,
                "item_detectado_entrada": exit_item.name,
                "material_aparente_entrada": "",
                "status_entrada_confirmado": exit_item.entry_status or "Bom",
                "anomalia_identificada_entrada": exit_item.entry_description or "Sem anomalias registradas na entrada",
                "tempo_locacao_meses": tempo_meses,
                "entry_photo_id": str(entry_photo.id)
            }

            generation_delta = 1
            idempotency_key_delta = f"{entry_photo.id}:{exit_photo.id}:{prompt_version}:{schema_version}"
            
            if reanalyze:
                from api.models import AIProcessingJob
                from django.db.models import Max
                max_gen = AIProcessingJob.objects.filter(job_type='delta', idempotency_key=idempotency_key_delta).aggregate(Max('generation'))['generation__max']
                generation_delta = (max_gen or 0) + 1

            job_delta, started_delta = get_or_create_job(
                job_type='delta',
                idempotency_key=idempotency_key_delta,
                generation=generation_delta,
                photo=exit_photo,
                item=exit_item,
                inspection=inspection,
                prompt_version=prompt_version,
                schema_version=schema_version
            )
            
            if started_delta:
                run_ai_job_background(job_delta.id, mime_type, context)

        # Montar a resposta consolidada inicial
        response_data = {
            "individual": {
                "status": job_ind.status,
                "job_id": str(job_ind.id),
                "result": job_ind.result_log.raw_response if job_ind.status == 'completed' and job_ind.result_log else None,
                "error": job_ind.error_message if job_ind.status == 'failed' else None
            },
            "delta": {
                "status": "not_applicable",
            },
            "photo": PhotoSerializer(exit_photo).data,
            "pairing_status": "ambiguous" if match_count >= 2 else ("paired" if match_count == 1 else "no_match"),
            "match_count": match_count,
            "ai_evidence_insufficient": exit_item.ai_evidence_insufficient,
            "item_status": exit_item.status,
            "reused_existing": not started_ind,
            "ambiguity_warning": ambiguity_warning
        }
        
        if job_delta:
            from api.serializers import DeltaAnalysisSerializer
            response_data["delta"] = {
                "status": job_delta.status,
                "job_id": str(job_delta.id),
                "result": DeltaAnalysisSerializer(job_delta.result_delta).data if job_delta.status == 'completed' and job_delta.result_delta else None,
                "error": job_delta.error_message if job_delta.status == 'failed' else None
            }
            if not started_delta:
                response_data["reused_existing"] = True

        if job_ind.status == 'processing' or (job_delta and job_delta.status == 'processing'):
            http_status = status.HTTP_202_ACCEPTED
        elif job_ind.status == 'completed' and (not job_delta or job_delta.status == 'completed'):
            http_status = status.HTTP_200_OK
        else:
            http_status = status.HTTP_207_MULTI_STATUS

        return Response(response_data, status=http_status)

    except ValueError as e:
        logger.error(f"[Analyze Exit Photo] Erro de configuração: {e}", exc_info=True)
        return Response(
            {'error': 'Não foi possível processar a análise da foto de saída.'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR
        )
    except Exception as e:
        logger.error(f"[Analyze Exit Photo] Erro na análise: {e}", exc_info=True)
        return Response(
            {'error': 'Não foi possível processar a análise da foto de saída.'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR
        )


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def ai_jobs_status(request, job_id):
    """
    Endpoint: GET /api/ai/jobs/<job_id>/
    Consulta o andamento de um Job de IA.
    """
    try:
        from api.models import AIProcessingJob
        job = AIProcessingJob.objects.select_related('inspection__tenant').get(id=job_id)
        
        user = request.user
        job_tenant = job.inspection.tenant if job.inspection else None
        if not _has_tenant_access(user, job_tenant):
            return Response({'error': 'Sem permissão.'}, status=status.HTTP_403_FORBIDDEN)

        response_data = {
            "job_id": str(job.id),
            "status": job.status,
            "job_type": job.job_type
        }
        
        if job.status == 'processing':
            response_data['message'] = "A inteligência artificial está analisando a imagem."
        elif job.status == 'completed':
            if job.job_type == 'individual' and job.result_log:
                response_data['result'] = job.result_log.raw_response
            elif job.job_type == 'delta' and job.result_delta:
                from api.serializers import DeltaAnalysisSerializer
                response_data['result'] = DeltaAnalysisSerializer(job.result_delta).data
        elif job.status == 'failed':
            response_data['error_category'] = job.error_category or 'unknown'
            response_data['message'] = job.error_message or 'Falha desconhecida.'
            
        return Response(response_data, status=status.HTTP_200_OK)
    except (AIProcessingJob.DoesNotExist, ValueError):
        return Response({'error': 'Job não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
    except Exception as e:
        logger.error(f"[AI Job Status] Erro ao consultar job {job_id}: {e}", exc_info=True)
        return Response({'error': 'Erro ao consultar status do processamento.'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


from .serializers import PhotoUploadIntentSerializer
from .storage_adapter import generate_presigned_put
from django.conf import settings

@api_view(['POST'])
@permission_classes([IsAuthenticated])
def photo_upload_intent(request):
    """
    Gera intenção de upload para Cloud Storage (R2/S3).
    Valida a vistoria, o tenant e as permissões do usuário antes da emissão.
    Registra novas fotos no banco sob o item/vistoria correspondente.
    """
    user = request.user

    serializer = PhotoUploadIntentSerializer(data=request.data)
    if not serializer.is_valid():
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    data = serializer.validated_data
    draft_id = str(data['draft_inspection_id'])
    photo_id = str(data['photo_id'])
    item_id = data.get('item_id')
    mime_type = data['mime_type']
    file_size = data['file_size']
    extension = data['extension']
    content_hash = data.get('content_hash')
    image_processing_version = data.get('image_processing_version')

    from .models import Inspection, Section, InspectionItem, Photo, Tenant

    # 1. Validar a Vistoria
    try:
        inspection = Inspection.objects.select_related('tenant').get(id=draft_id)
    except (Inspection.DoesNotExist, ValueError):
        return Response({"error": "Vistoria não encontrada."}, status=status.HTTP_404_NOT_FOUND)

    # 2. Validar Tenant e Permissões (Fail-Closed)
    if not inspection.tenant:
        if not user.is_superuser:
            return Response({"error": "Acesso negado: vistoria sem tenant associado."}, status=status.HTTP_403_FORBIDDEN)
        if user.tenant:
            inspection.tenant = user.tenant
            inspection.save(update_fields=['tenant'])

    tenant = user.tenant or inspection.tenant
    if not tenant:
        return Response({"error": "Usuário não possui tenant associado."}, status=status.HTTP_403_FORBIDDEN)

    tenant_id = str(tenant.id)

    if not user.is_superuser:
        if not user.tenant or not inspection.tenant or str(inspection.tenant.id) != str(user.tenant.id):
            return Response({"error": "Acesso negado à vistoria (outro tenant)."}, status=status.HTTP_403_FORBIDDEN)

    # 3. Validar se a vistoria já está concluída
    if inspection.status == 'concluida':
        return Response({"error": "Vistoria concluída não permite novos uploads."}, status=status.HTTP_403_FORBIDDEN)

    storage_key = f"tenant/{tenant_id}/inspection/{draft_id}/photo/{photo_id}.{extension}"

    # 4. Validar ou Registrar a Foto no banco
    if Photo.objects.filter(id=photo_id).exists():
        photo = Photo.objects.select_related('item__section__inspection__tenant').get(id=photo_id)
        if str(photo.item.section.inspection.id) != draft_id:
            return Response({"error": "Foto pertence a outra vistoria."}, status=status.HTTP_403_FORBIDDEN)
        if not _has_tenant_access(user, photo.item.section.inspection.tenant):
            return Response({"error": "Acesso negado à foto (outro tenant)."}, status=status.HTTP_403_FORBIDDEN)
    else:
        # Foto nova: registra previamente vinculada à vistoria/item autorizados
        target_item = None
        if item_id:
            try:
                target_item = InspectionItem.objects.select_related('section__inspection').get(id=item_id)
                if str(target_item.section.inspection.id) != draft_id:
                    return Response({"error": "Item pertence a outra vistoria."}, status=status.HTTP_403_FORBIDDEN)
            except (InspectionItem.DoesNotExist, ValueError):
                return Response({"error": "Item da vistoria não encontrado."}, status=status.HTTP_404_NOT_FOUND)
        else:
            target_item = InspectionItem.objects.filter(section__inspection=inspection).first()
            if not target_item:
                section = Section.objects.filter(inspection=inspection).first()
                if not section:
                    section = Section.objects.create(inspection=inspection, name="Geral")
                target_item = InspectionItem.objects.create(section=section, name="Geral")

        Photo.objects.create(
            id=photo_id,
            item=target_item,
            storage_key=storage_key,
            storage_provider=getattr(settings, 'STORAGE_PROVIDER', 'r2') or 'r2',
            mime_type=mime_type,
            file_size=file_size,
            content_hash=content_hash,
            image_processing_version=image_processing_version
        )

    try:
        url = generate_presigned_put(storage_key=storage_key, mime_type=mime_type)
    except Exception as e:
        logger.error(f"[Upload Intent] Erro ao gerar presigned PUT: {e}")
        return Response({"error": "Configuração de storage inválida ou indisponível."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    expires_in = getattr(settings, 'AWS_QUERYSTRING_EXPIRE', 3600)
    expires_at = (timezone.now() + timezone.timedelta(seconds=expires_in)).isoformat()

    return Response({
        "upload_url": url,
        "storage_key": storage_key,
        "expires_at": expires_at,
        "photo_id": photo_id,
        "draft_inspection_id": draft_id
    }, status=status.HTTP_200_OK)
