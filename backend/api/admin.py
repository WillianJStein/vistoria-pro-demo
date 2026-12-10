from django.contrib import admin
from unfold.admin import ModelAdmin, TabularInline, StackedInline
from .models import (
    Tenant, Inspection, Section, InspectionItem, Photo, DeltaAnalysis,
    FurnitureItem, Witness, GeneralCommentTopic, GeneralCommentPoint, CustomUser
)
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin
from unfold.forms import UserChangeForm, UserCreationForm, AdminPasswordChangeForm


# ===========================================================================
# INLINES — usados para exibir itens filhos dentro da tela pai
# ===========================================================================

class PhotoInline(TabularInline):
    model = Photo
    extra = 0
    readonly_fields = ('id', 'created_at')
    fields = ('id', 'description', 'url', 'created_at')
    show_change_link = True


class DeltaAnalysisInline(StackedInline):
    model = DeltaAnalysis
    extra = 0
    readonly_fields = ('id', 'created_at')
    fields = (
        'id', 'comparacao_possivel', 'classificacao_comparativa',
        'desgaste_natural', 'descricao_comparativa',
        'observacao_para_revisao_humana', 'entry_photo', 'exit_photo', 'created_at'
    )
    show_change_link = True


class InspectionItemInline(StackedInline):
    model = InspectionItem
    extra = 0
    readonly_fields = ('id',)
    fields = ('id', 'name', 'status', 'description')
    show_change_link = True


class SectionInline(StackedInline):
    model = Section
    extra = 0
    readonly_fields = ('id',)
    fields = ('id', 'name')
    show_change_link = True


class FurnitureItemInline(TabularInline):
    model = FurnitureItem
    extra = 0
    readonly_fields = ('id',)
    fields = ('id', 'description', 'quantity', 'status', 'observations')


class WitnessInline(TabularInline):
    model = Witness
    extra = 0
    readonly_fields = ('id',)
    fields = ('id', 'name', 'cpf', 'rg')


class GeneralCommentPointInline(TabularInline):
    model = GeneralCommentPoint
    extra = 0
    readonly_fields = ('id',)
    fields = ('id', 'text')


# ===========================================================================
# TENANT (Empresa / Imobiliária)
# ===========================================================================

@admin.register(Tenant)
class TenantAdmin(ModelAdmin):
    list_display = ('id', 'name', 'cnpj', 'email', 'phone', 'created_at')
    search_fields = ('name', 'cnpj', 'email')
    readonly_fields = ('id', 'created_at')
    fieldsets = (
        ('Identificacao', {
            'fields': ('id', 'name', 'cnpj')
        }),
        ('Contato', {
            'fields': ('email', 'phone', 'address')
        }),
        ('Identidade Visual', {
            'fields': ('logo_url',)
        }),
        ('Metadados', {
            'fields': ('created_at',),
            'classes': ('collapse',)
        }),
    )


# ===========================================================================
# INSPECTION (Vistoria)
# ===========================================================================

@admin.register(Inspection)
class InspectionAdmin(ModelAdmin):
    list_display = (
        'id', 'tenant', 'type', 'property_address', 'property_city',
        'property_state', 'tenant_name', 'inspector_name', 'date',
        'overall_conservation_state', 'created_at'
    )
    list_display_links = ('id', 'tenant')
    list_filter = ('tenant', 'type', 'overall_conservation_state', 'property_state', 'property_city', 'date')
    search_fields = (
        'id', 'tenant__name', 'property_address', 'property_neighborhood',
        'property_city', 'tenant_name', 'landlord_name', 'inspector_name', 'client_name'
    )
    readonly_fields = ('id', 'created_at', 'updated_at')
    date_hierarchy = 'date'
    inlines = [SectionInline, FurnitureItemInline, WitnessInline]

    fieldsets = (
        ('Empresa (Tenant)', {
            'fields': ('id', 'tenant', 'company_name')
        }),
        ('Imóvel', {
            'fields': (
                'type', 'linked_entry_inspection',
                'property_zip', 'property_address', 'property_number',
                'property_complement', 'property_neighborhood',
                'property_city', 'property_state',
            )
        }),
        ('Empreendimento', {
            'fields': ('development_name', 'development_info'),
            'classes': ('collapse',)
        }),
        ('Pessoas', {
            'fields': ('inspector', 'inspector_name', 'client_name', 'landlord_name', 'tenant_name')
        }),
        ('Status', {
            'fields': ('date', 'overall_conservation_state', 'contestation_days')
        }),
        ('Metadados', {
            'fields': ('created_at', 'updated_at'),
            'classes': ('collapse',)
        }),
    )


# ===========================================================================
# SECTION (Ambiente / Comodo)
# ===========================================================================

@admin.register(Section)
class SectionAdmin(ModelAdmin):
    list_display = ('id', 'name', 'get_tenant', 'get_inspection_type', 'get_address', 'inspection')
    list_display_links = ('id', 'name')
    list_filter = ('inspection__tenant', 'inspection__type', 'inspection__property_city')
    search_fields = ('id', 'name', 'inspection__property_address', 'inspection__tenant__name')
    readonly_fields = ('id',)
    inlines = [InspectionItemInline]

    @admin.display(description='Empresa', ordering='inspection__tenant__name')
    def get_tenant(self, obj):
        return obj.inspection.tenant if obj.inspection.tenant else '—'

    @admin.display(description='Tipo', ordering='inspection__type')
    def get_inspection_type(self, obj):
        return obj.inspection.get_type_display()

    @admin.display(description='Endereco', ordering='inspection__property_address')
    def get_address(self, obj):
        return obj.inspection.property_address or '—'


# ===========================================================================
# INSPECTION ITEM (Item do Ambiente)
# ===========================================================================

@admin.register(InspectionItem)
class InspectionItemAdmin(ModelAdmin):
    list_display = ('id', 'name', 'status', 'ai_evidence_insufficient', 'get_section', 'get_tenant', 'get_address')
    list_display_links = ('id', 'name')
    list_filter = ('status', 'ai_evidence_insufficient', 'section__inspection__tenant', 'section__inspection__type')
    search_fields = ('id', 'name', 'section__name', 'section__inspection__property_address', 'section__inspection__tenant__name')
    readonly_fields = ('id',)
    inlines = [PhotoInline, DeltaAnalysisInline]

    @admin.display(description='Ambiente', ordering='section__name')
    def get_section(self, obj):
        return obj.section.name

    @admin.display(description='Empresa', ordering='section__inspection__tenant__name')
    def get_tenant(self, obj):
        return obj.section.inspection.tenant if obj.section.inspection.tenant else '—'

    @admin.display(description='Endereco', ordering='section__inspection__property_address')
    def get_address(self, obj):
        return obj.section.inspection.property_address or '—'


# ===========================================================================
# DELTA ANALYSIS (Resultado da IA — Saída)
# ===========================================================================

@admin.register(DeltaAnalysis)
class DeltaAnalysisAdmin(ModelAdmin):
    list_display = (
        'id', 'get_item_name', 'classificacao_comparativa',
        'desgaste_natural', 'comparacao_possivel', 'get_tenant', 'created_at'
    )
    list_display_links = ('id', 'get_item_name')
    list_filter = ('classificacao_comparativa', 'desgaste_natural', 'comparacao_possivel')
    search_fields = ('id', 'item__name', 'descricao_comparativa')
    readonly_fields = ('id', 'created_at')

    @admin.display(description='Item', ordering='item__name')
    def get_item_name(self, obj):
        return obj.item.name

    @admin.display(description='Empresa')
    def get_tenant(self, obj):
        try:
            return obj.item.section.inspection.tenant
        except Exception:
            return '—'


# ===========================================================================
# PHOTO (Foto)
# ===========================================================================

@admin.register(Photo)
class PhotoAdmin(ModelAdmin):
    list_display = ('id', 'description', 'get_item', 'get_section', 'get_tenant', 'created_at')
    list_display_links = ('id', 'description')
    list_filter = ('item__section__inspection__tenant', 'item__section__inspection__type')
    search_fields = ('id', 'description', 'item__name', 'item__section__name', 'item__section__inspection__tenant__name')
    readonly_fields = ('id', 'created_at')

    @admin.display(description='Item', ordering='item__name')
    def get_item(self, obj):
        return obj.item.name

    @admin.display(description='Ambiente', ordering='item__section__name')
    def get_section(self, obj):
        return obj.item.section.name

    @admin.display(description='Empresa', ordering='item__section__inspection__tenant__name')
    def get_tenant(self, obj):
        return obj.item.section.inspection.tenant if obj.item.section.inspection.tenant else '—'


# ===========================================================================
# GENERAL COMMENT (Comentarios Gerais)
# ===========================================================================

@admin.register(GeneralCommentTopic)
class GeneralCommentTopicAdmin(ModelAdmin):
    list_display = ('id', 'title', 'get_tenant', 'get_address', 'inspection')
    list_display_links = ('id', 'title')
    list_filter = ('inspection__tenant',)
    search_fields = ('id', 'title', 'inspection__tenant__name')
    readonly_fields = ('id',)
    inlines = [GeneralCommentPointInline]

    @admin.display(description='Empresa', ordering='inspection__tenant__name')
    def get_tenant(self, obj):
        return obj.inspection.tenant if obj.inspection.tenant else '—'

    @admin.display(description='Endereco', ordering='inspection__property_address')
    def get_address(self, obj):
        return obj.inspection.property_address or '—'


@admin.register(GeneralCommentPoint)
class GeneralCommentPointAdmin(ModelAdmin):
    list_display = ('id', 'text', 'get_topic', 'get_tenant')
    readonly_fields = ('id',)
    search_fields = ('id', 'text', 'topic__title', 'topic__inspection__tenant__name')

    @admin.display(description='Topico', ordering='topic__title')
    def get_topic(self, obj):
        return obj.topic.title

    @admin.display(description='Empresa', ordering='topic__inspection__tenant__name')
    def get_tenant(self, obj):
        return obj.topic.inspection.tenant if obj.topic.inspection.tenant else '—'


# ===========================================================================
# CUSTOM USER (Usuarios do Sistema)
# ===========================================================================

@admin.register(CustomUser)
class CustomUserAdmin(BaseUserAdmin, ModelAdmin):
    form = UserChangeForm
    add_form = UserCreationForm
    change_password_form = AdminPasswordChangeForm

    list_display = ('id', 'username', 'email', 'first_name', 'last_name', 'role', 'tenant', 'is_active', 'is_staff')
    list_display_links = ('id', 'username')
    list_filter = ('role', 'tenant', 'is_staff', 'is_superuser', 'is_active')
    search_fields = ('id', 'username', 'email', 'first_name', 'last_name', 'tenant__name')
    readonly_fields = ('id',)

    fieldsets = BaseUserAdmin.fieldsets + (
        ('Empresa e Perfil', {'fields': ('id', 'tenant', 'role')}),
    )
    add_fieldsets = BaseUserAdmin.add_fieldsets + (
        ('Empresa e Perfil', {'fields': ('tenant', 'role')}),
    )

