import copy
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from django.db import transaction
from django.conf import settings
from .models import (
    Tenant, Inspection, Section, InspectionItem, Photo, DeltaAnalysis,
    FurnitureItem, Witness, GeneralCommentTopic, GeneralCommentPoint
)
from .storage_adapter import generate_presigned_get

class PhotoSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(required=False)
    class Meta:
        model = Photo
        fields = [
            'id', 'url', 'storage_key', 'storage_provider',
            'mime_type', 'file_size', 'width', 'height', 'image_processing_version',
            'description', 'view_key', 'content_hash', 'analysis_status'
        ]
        extra_kwargs = {
            'url': {'required': False, 'allow_null': True, 'allow_blank': True},
            'storage_key': {'required': False, 'allow_null': True, 'allow_blank': True, 'validators': []},
            'analysis_status': {'required': False},
        }

    def validate(self, attrs):
        attrs = super().validate(attrs)
        sk = attrs.get('storage_key')
        if sk:
            instance = getattr(self, 'instance', None)
            photo_id = attrs.get('id')
            query = Photo.objects.filter(storage_key=sk)
            if instance:
                query = query.exclude(id=instance.id)
            elif photo_id:
                try:
                    query = query.exclude(id=photo_id)
                except (ValueError, TypeError):
                    pass
            if query.exists():
                raise serializers.ValidationError({"storage_key": "photo com este storage key já existe."})
        return attrs

    def to_representation(self, instance):
        ret = super().to_representation(instance)
        if instance.storage_key:
            try:
                ret['url'] = generate_presigned_get(instance.storage_key)
            except Exception:
                # Falha ao gerar presigned URL -> erro controlado (None ou manter o legado)
                ret['url'] = None
        return ret

def validate_storage_key(storage_key, tenant_id, inspection_id, photo_id):
    """
    Valida estritamente se o storage_key possui o prefixo esperado,
    garantindo que um usuário não possa vincular sua foto a um arquivo 
    de outra inspeção/tenant (IDOR).
    Formato esperado: tenant/<tenant_id>/inspection/<inspection_id>/photo/<photo_id>.<ext>
    """
    if not storage_key:
        return True
        
    parts = storage_key.split('/')
    if len(parts) != 6:
        return False
        
    if parts[0] != 'tenant' or parts[2] != 'inspection' or parts[4] != 'photo':
        return False
        
    if parts[1] != str(tenant_id) or parts[3] != str(inspection_id):
        return False
        
    photo_file = parts[5]
    if '.' not in photo_file:
        return False
        
    extracted_photo_id = photo_file.rsplit('.', 1)[0]
    if extracted_photo_id != str(photo_id):
        return False
        
    # Rejeita path traversal ou protocolos extras
    if '..' in storage_key or '://' in storage_key or '?' in storage_key:
        return False
        
    return True

class DeltaAnalysisSerializer(serializers.ModelSerializer):
    class Meta:
        model = DeltaAnalysis
        fields = [
            'id', 'entry_photo', 'exit_photo',
            'comparacao_possivel', 'classificacao_comparativa',
            'desgaste_natural', 'descricao_comparativa',
            'observacao_para_revisao_humana', 'created_at'
        ]
        read_only_fields = ['id', 'created_at']

class InspectionItemSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(required=False)
    photos = PhotoSerializer(many=True, required=False)
    entry_photos = serializers.SerializerMethodField()
    delta_analyses = DeltaAnalysisSerializer(many=True, required=False, read_only=True)
    delta_summary = serializers.SerializerMethodField()
    analysis_status = serializers.SerializerMethodField()

    class Meta:
        model = InspectionItem
        fields = [
            'id', 'name', 'status', 'description',
            'entry_status', 'entry_description', 'status_changed',
            'linked_entry_item', 'ai_evidence_insufficient',
            'ai_suggested_status', 'ai_suggested_description',
            'analysis_status',
            'photos', 'entry_photos', 'delta_analyses', 'delta_summary'
        ]

    def get_analysis_status(self, obj):
        photos = obj.photos.all()
        if not photos.exists():
            return 'nao_analisada'
        statuses = set(photos.values_list('analysis_status', flat=True))
        if 'analisando' in statuses:
            return 'analisando'
        if 'falha' in statuses:
            return 'falha'
        if 'analisada' in statuses:
            return 'analisada'
        return 'nao_analisada'

    def get_entry_photos(self, obj):
        if obj.linked_entry_item:
            return PhotoSerializer(obj.linked_entry_item.photos.all(), many=True).data
        return []

    def get_delta_summary(self, obj):
        analyses = obj.delta_analyses.all()
        if not analyses.exists():
            return None
        classifications = {d.classificacao_comparativa for d in analyses}
        if 'agravamento' in classifications:
            return 'agravamento'
        if 'novo' in classifications:
            return 'novo'
        if 'preexistente_sem_alteracao' in classifications:
            return 'preexistente_sem_alteracao'
        if 'sem_alteracao_relevante' in classifications:
            return 'sem_alteracao_relevante'
        return 'indeterminado'

class SectionSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(required=False)
    items = InspectionItemSerializer(many=True, required=False)

    class Meta:
        model = Section
        fields = ['id', 'name', 'items']

class GeneralCommentPointSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(required=False)
    class Meta:
        model = GeneralCommentPoint
        fields = ['id', 'text']

class GeneralCommentTopicSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(required=False)
    points = GeneralCommentPointSerializer(many=True, required=False)

    class Meta:
        model = GeneralCommentTopic
        fields = ['id', 'title', 'points']

class FurnitureItemSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(required=False)
    class Meta:
        model = FurnitureItem
        fields = ['id', 'description', 'quantity', 'status', 'observations']

class WitnessSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(required=False)
    class Meta:
        model = Witness
        fields = ['id', 'name', 'cpf', 'rg']

class InspectionListSerializer(serializers.ModelSerializer):
    """Serializer leve para listagem/busca de vistorias (sem fotos pesadas)."""
    section_count = serializers.SerializerMethodField()

    class Meta:
        model = Inspection
        fields = [
            'id', 'inspection_code', 'inspection_number', 'type', 'status', 'company_name',
            'property_address', 'property_number', 'property_complement', 'property_neighborhood',
            'property_city', 'property_state',
            'client_name', 'tenant_name', 'landlord_name', 'inspector_name',
            'date', 'overall_conservation_state',
            'created_at', 'updated_at', 'section_count'
        ]

    def get_section_count(self, obj):
        return obj.sections.count()

class InspectionSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(required=False)
    sections = SectionSerializer(many=True, required=False)
    general_comments = GeneralCommentTopicSerializer(many=True, required=False)
    furniture_inventory = FurnitureItemSerializer(many=True, required=False)
    witnesses = WitnessSerializer(many=True, required=False)

    class Meta:
        model = Inspection
        fields = '__all__'

    def create(self, validated_data):
        validated_data = copy.deepcopy(validated_data)
        insp_id = validated_data.get('id')
        if insp_id and Inspection.objects.filter(id=insp_id).exists():
            existing = Inspection.objects.select_related('tenant').get(id=insp_id)

            request = self.context.get('request')
            req_user = request.user if request and hasattr(request, 'user') else None
            is_superuser = req_user.is_superuser if req_user else False

            authorized_tenant = validated_data.get('tenant')
            if not authorized_tenant and req_user and hasattr(req_user, 'tenant'):
                authorized_tenant = req_user.tenant

            if existing.tenant:
                if not authorized_tenant and not is_superuser:
                    raise PermissionDenied("Acesso negado: esta vistoria pertence a outro tenant.")
                if authorized_tenant and str(existing.tenant_id) != str(authorized_tenant.id):
                    raise PermissionDenied("Acesso negado: esta vistoria pertence a outro tenant.")
                if req_user and not is_superuser:
                    if not req_user.tenant or str(existing.tenant_id) != str(req_user.tenant_id):
                        raise PermissionDenied("Acesso negado: esta vistoria pertence a outro tenant.")
            else:
                # Vistoria sem tenant: apenas superusuário global pode gerenciar vistorias sem tenant
                if not is_superuser:
                    raise PermissionDenied("Acesso negado: vistoria sem tenant associado não pode ser atualizada por este usuário.")

            # Tenant é imutável: nunca permitir sobrescrita de tenant existente
            validated_data.pop('tenant', None)
            return self.update(existing, validated_data)

        sections_data = validated_data.pop('sections', [])
        comments_data = validated_data.pop('general_comments', [])
        furniture_data = validated_data.pop('furniture_inventory', [])
        witnesses_data = validated_data.pop('witnesses', [])
        
        # O tenant já é injetado pelo views.py no perform_create

        inspection = Inspection.objects.create(**validated_data)

        # Handle Sections -> Items -> Photos
        for section_data in sections_data:
            items_data = section_data.pop('items', [])
            s_id = section_data.pop('id', None)
            if s_id:
                section_data['id'] = s_id
            section = Section.objects.create(inspection=inspection, **section_data)
            
            for item_data in items_data:
                photos_data = item_data.pop('photos', [])
                delta_data = item_data.pop('delta_analysis', None)
                delta_analyses_data = item_data.pop('delta_analyses', [])
                i_id = item_data.pop('id', None)
                if i_id:
                    item_data['id'] = i_id
                item = InspectionItem.objects.create(section=section, **item_data)
                
                for photo_data in photos_data:
                    photo_data.pop('storage_provider', None)
                    if settings.STORAGE_PROVIDER:
                        photo_data['storage_provider'] = settings.STORAGE_PROVIDER
                        
                    sk = photo_data.get('storage_key')
                    p_id = photo_data.get('id')
                    
                    if sk:
                        if not p_id:
                            raise serializers.ValidationError({"photos": "ID de armazenamento inválido para esta vistoria."})
                        if not validate_storage_key(sk, inspection.tenant_id, inspection.id, p_id):
                            raise serializers.ValidationError({"photos": "ID de armazenamento inválido para esta vistoria."})
                            
                    if p_id and Photo.objects.filter(id=p_id).exists():
                        photo_obj = Photo.objects.select_related('item__section__inspection').get(id=p_id)
                        if photo_obj.item.section.inspection_id != inspection.id:
                            raise serializers.ValidationError({"photos": "ID de recurso inválido para esta vistoria."})
                        photo_obj.item = item
                        for k, v in photo_data.items():
                            setattr(photo_obj, k, v)
                        photo_obj.save()
                    else:
                        Photo.objects.create(item=item, **photo_data)

                # Criar DeltaAnalysis se vier no payload (vistoria de saída)
                if delta_data:
                    DeltaAnalysis.objects.create(item=item, **delta_data)
                for d in delta_analyses_data:
                    DeltaAnalysis.objects.create(item=item, **d)

        # Handle General Comments -> Points
        for topic_data in comments_data:
            points_data = topic_data.pop('points', [])
            topic = GeneralCommentTopic.objects.create(inspection=inspection, **topic_data)
            
            for point_data in points_data:
                GeneralCommentPoint.objects.create(topic=topic, **point_data)

        # Handle Furniture
        for furniture in furniture_data:
            FurnitureItem.objects.create(inspection=inspection, **furniture)

        # Handle Witnesses
        for witness in witnesses_data:
            Witness.objects.create(inspection=inspection, **witness)

        return inspection

    @transaction.atomic
    def update(self, instance, validated_data):
        # 1. Imutabilidade do tenant: nunca permitir alteração de tenant via payload do cliente
        validated_data.pop('tenant', None)

        # 2. Se o usuário autenticado for fornecido no context, validar isolamento
        request = self.context.get('request')
        if request and hasattr(request, 'user'):
            user = request.user
            if not user.is_superuser:
                if instance.tenant:
                    if not user.tenant or str(instance.tenant_id) != str(user.tenant.id):
                        raise PermissionDenied("Acesso negado: esta vistoria pertence a outro tenant.")
                else:
                    raise PermissionDenied("Acesso negado: vistoria sem tenant associado não pode ser atualizada por este usuário.")

        sections_data = validated_data.pop('sections', None)
        comments_data = validated_data.pop('general_comments', None)
        furniture_data = validated_data.pop('furniture_inventory', None)
        witnesses_data = validated_data.pop('witnesses', None)

        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        instance.save()

        if sections_data is not None:
            current_sections = {str(s.id): s for s in instance.sections.all()}
            incoming_sec_ids = [str(s['id']) for s in sections_data if 'id' in s]
            
            for s_id, s_obj in current_sections.items():
                if s_id not in incoming_sec_ids:
                    s_obj.delete()

            for s_data in sections_data:
                s_id = str(s_data.pop('id')) if 'id' in s_data else None
                items_data = s_data.pop('items', None)
                
                if s_id and s_id in current_sections:
                    section = current_sections[s_id]
                    for k, v in s_data.items():
                        setattr(section, k, v)
                    section.save()
                else:
                    if s_id:
                        if Section.objects.filter(id=s_id).exists():
                            existing_sec = Section.objects.get(id=s_id)
                            if existing_sec.inspection_id != instance.id:
                                raise serializers.ValidationError({"sections": "ID de recurso inválido para esta vistoria."})
                            section = existing_sec
                            for k, v in s_data.items():
                                setattr(section, k, v)
                            section.save()
                        else:
                            s_data['id'] = s_id
                            section = Section.objects.create(inspection=instance, **s_data)
                    else:
                        section = Section.objects.create(inspection=instance, **s_data)

                if items_data is not None:
                    current_items = {str(i.id): i for i in section.items.all()}
                    incoming_item_ids = [str(i['id']) for i in items_data if 'id' in i]

                    for i_id, i_obj in current_items.items():
                        if i_id not in incoming_item_ids:
                            i_obj.delete()

                    for i_data in items_data:
                        i_id = str(i_data.pop('id')) if 'id' in i_data else None
                        photos_data = i_data.pop('photos', None)
                        i_data.pop('delta_analysis', None)
                        i_data.pop('delta_analyses', None)

                        if i_id and i_id in current_items:
                            item = current_items[i_id]
                            for k, v in i_data.items():
                                setattr(item, k, v)
                            item.save()
                        else:
                            if i_id:
                                if InspectionItem.objects.filter(id=i_id).exists():
                                    existing_it = InspectionItem.objects.select_related('section').get(id=i_id)
                                    if existing_it.section.inspection_id != instance.id:
                                        raise serializers.ValidationError({"items": "ID de recurso inválido para esta vistoria."})
                                    item = existing_it
                                    item.section = section
                                    for k, v in i_data.items():
                                        setattr(item, k, v)
                                    item.save()
                                else:
                                    i_data['id'] = i_id
                                    item = InspectionItem.objects.create(section=section, **i_data)
                            else:
                                item = InspectionItem.objects.create(section=section, **i_data)

                        if photos_data is not None:
                            current_photos = {str(p.id): p for p in item.photos.all()}
                            incoming_photo_ids = [str(p['id']) for p in photos_data if 'id' in p]

                            for p_id, p_obj in current_photos.items():
                                if p_id not in incoming_photo_ids:
                                    p_obj.delete()

                            for p_data in photos_data:
                                p_id = str(p_data.pop('id')) if 'id' in p_data else None
                                sk = p_data.get('storage_key')
                                
                                p_data.pop('storage_provider', None)
                                if settings.STORAGE_PROVIDER and sk:
                                    p_data['storage_provider'] = settings.STORAGE_PROVIDER

                                if p_id and p_id in current_photos:
                                    photo = current_photos[p_id]
                                    if sk and sk != photo.storage_key:
                                        if not validate_storage_key(sk, instance.tenant_id, instance.id, p_id):
                                            raise serializers.ValidationError({"photos": "ID de armazenamento inválido para esta vistoria."})
                                    for k, v in p_data.items():
                                        setattr(photo, k, v)
                                    photo.save()
                                else:
                                    if p_id:
                                        existing_photo = Photo.objects.select_related('item__section__inspection').filter(id=p_id).first()
                                        if existing_photo:
                                            if existing_photo.item.section.inspection_id != instance.id:
                                                raise serializers.ValidationError({"photos": "ID de recurso inválido para esta vistoria."})
                                            if sk and sk != existing_photo.storage_key:
                                                if not validate_storage_key(sk, instance.tenant_id, instance.id, p_id):
                                                    raise serializers.ValidationError({"photos": "ID de armazenamento inválido para esta vistoria."})
                                            existing_photo.item = item
                                            for k, v in p_data.items():
                                                setattr(existing_photo, k, v)
                                            existing_photo.save()
                                            continue
                                        p_data['id'] = p_id
                                        
                                    if sk:
                                        if not p_id:
                                            raise serializers.ValidationError({"photos": "ID de armazenamento inválido para esta vistoria."})
                                        if not validate_storage_key(sk, instance.tenant_id, instance.id, p_id):
                                            raise serializers.ValidationError({"photos": "ID de armazenamento inválido para esta vistoria."})
                                            
                                    Photo.objects.create(item=item, **p_data)

        if comments_data is not None:
            current_topics = {str(t.id): t for t in instance.general_comments.all()}
            incoming_topic_ids = [str(t['id']) for t in comments_data if 'id' in t]
            for t_id, t_obj in current_topics.items():
                if t_id not in incoming_topic_ids:
                    t_obj.delete()
                    
            for t_data in comments_data:
                t_id = str(t_data.pop('id')) if 'id' in t_data else None
                points_data = t_data.pop('points', None)
                
                if t_id and t_id in current_topics:
                    topic = current_topics[t_id]
                    for k, v in t_data.items():
                        setattr(topic, k, v)
                    topic.save()
                else:
                    if t_id:
                        if GeneralCommentTopic.objects.filter(id=t_id).exists():
                            raise serializers.ValidationError({"general_comments": "ID de recurso inválido para esta vistoria."})
                        t_data['id'] = t_id
                    topic = GeneralCommentTopic.objects.create(inspection=instance, **t_data)
                    
                if points_data is not None:
                    current_points = {str(p.id): p for p in topic.points.all()}
                    incoming_point_ids = [str(p['id']) for p in points_data if 'id' in p]
                    for p_id, p_obj in current_points.items():
                        if p_id not in incoming_point_ids:
                            p_obj.delete()
                            
                    for p_data in points_data:
                        p_id = str(p_data.pop('id')) if 'id' in p_data else None
                        if p_id and p_id in current_points:
                            point = current_points[p_id]
                            for k, v in p_data.items():
                                setattr(point, k, v)
                            point.save()
                        else:
                            if p_id:
                                if GeneralCommentPoint.objects.filter(id=p_id).exists():
                                    raise serializers.ValidationError({"points": "ID de recurso inválido para esta vistoria."})
                                p_data['id'] = p_id
                            GeneralCommentPoint.objects.create(topic=topic, **p_data)

        if furniture_data is not None:
            current_furnitures = {str(f.id): f for f in instance.furniture_inventory.all()}
            incoming_furniture_ids = [str(f['id']) for f in furniture_data if 'id' in f]
            for f_id, f_obj in current_furnitures.items():
                if f_id not in incoming_furniture_ids:
                    f_obj.delete()
                    
            for f_data in furniture_data:
                f_id = str(f_data.pop('id')) if 'id' in f_data else None
                if f_id and f_id in current_furnitures:
                    furn = current_furnitures[f_id]
                    for k, v in f_data.items():
                        setattr(furn, k, v)
                    furn.save()
                else:
                    if f_id:
                        if FurnitureItem.objects.filter(id=f_id).exists():
                            raise serializers.ValidationError({"furniture_inventory": "ID de recurso inválido para esta vistoria."})
                        f_data['id'] = f_id
                    FurnitureItem.objects.create(inspection=instance, **f_data)

        if witnesses_data is not None:
            current_witnesses = {str(w.id): w for w in instance.witnesses.all()}
            incoming_witness_ids = [str(w['id']) for w in witnesses_data if 'id' in w]
            for w_id, w_obj in current_witnesses.items():
                if w_id not in incoming_witness_ids:
                    w_obj.delete()
                    
            for w_data in witnesses_data:
                w_id = str(w_data.pop('id')) if 'id' in w_data else None
                if w_id and w_id in current_witnesses:
                    wit = current_witnesses[w_id]
                    for k, v in w_data.items():
                        setattr(wit, k, v)
                    wit.save()
                else:
                    if w_id:
                        if Witness.objects.filter(id=w_id).exists():
                            raise serializers.ValidationError({"witnesses": "ID de recurso inválido para esta vistoria."})
                        w_data['id'] = w_id
                    Witness.objects.create(inspection=instance, **w_data)

        return instance

class PhotoUploadIntentSerializer(serializers.Serializer):
    draft_inspection_id = serializers.UUIDField()
    photo_id = serializers.UUIDField()
    item_id = serializers.UUIDField(required=False, allow_null=True)
    mime_type = serializers.ChoiceField(choices=['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
    file_size = serializers.IntegerField(min_value=1, max_value=10 * 1024 * 1024) # 10MB limit
    extension = serializers.CharField(max_length=10, required=False, default="jpg")
    content_hash = serializers.CharField(max_length=64, required=False, allow_blank=True, allow_null=True)
    image_processing_version = serializers.CharField(max_length=20, required=False, allow_blank=True, allow_null=True)

    def validate_extension(self, value):
        if value.startswith('.'):
            value = value[1:]
        value = value.replace('/', '').replace('\\', '').replace('.', '')
        return value.lower()
