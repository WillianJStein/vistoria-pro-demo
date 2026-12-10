import uuid
import re
from django.db import models, transaction
from django.contrib.auth.models import AbstractUser
from django.utils import timezone

class Tenant(models.Model):
    """
    Representa a Imobiliária / Vistoriador dono da conta SaaS
    """
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=255, verbose_name="Nome da Empresa")
    slug = models.CharField(
        max_length=6, blank=True,
        verbose_name="Código Empresa",
        help_text="Até 6 letras maiúsculas — identificador legível da empresa (ex: IBGY)"
    )
    cnpj = models.CharField(max_length=20, blank=True, null=True, verbose_name="CNPJ")
    phone = models.CharField(max_length=20, blank=True, null=True, verbose_name="Telefone")
    email = models.EmailField(blank=True, null=True, verbose_name="E-mail Contato")
    address = models.CharField(max_length=255, blank=True, null=True, verbose_name="Endereço Sede")
    
    logo_url = models.URLField(max_length=1000, blank=True, null=True, verbose_name="URL da Logo")
    created_at = models.DateTimeField(auto_now_add=True)

    def generate_slug(self):
        """Gera um slug de até 6 letras a partir do nome da empresa."""
        words = re.sub(r'[^a-zA-Z ]', '', self.name).upper().split()
        if len(words) == 1:
            return words[0][:6]
        # Usa as primeiras letras de cada palavra, ex: 'VISTORIA PRO' -> 'VP' -> 'VISVP'
        # Se poucas letras, completa com mais letras da primeira palavra
        acronym = ''.join(w[0] for w in words)
        if len(acronym) < 4:
            acronym = words[0][:6 - len(acronym)] + acronym
        return acronym[:6]

    def save(self, *args, **kwargs):
        if not self.slug and self.name:
            self.slug = self.generate_slug()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.name} [{self.slug}]"

class CustomUser(AbstractUser):
    """
    Usuário do Sistema SaaS (Administrador da Imobiliária ou Vistoriador)
    """
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name='users', null=True, blank=True)
    
    ROLE_CHOICES = (
        ('admin', 'Administrador'),
        ('vistoriador', 'Vistoriador'),
    )
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default='vistoriador')

    def __str__(self):
        return f"{self.first_name} {self.last_name} ({self.get_role_display()})"

class Inspection(models.Model):
    INSPECTION_TYPES = (
        ('entrada', 'Entrada'),
        ('saida', 'Saída'),
    )
    CONSERVATION_STATES = (
        ('Novo', 'Novo'),
        ('Ótimo', 'Ótimo'),
        ('Bom', 'Bom'),
        ('Regular', 'Regular'),
        ('Ruim', 'Ruim'),
    )

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)

    # --- Código Legível da Vistoria (ex: VST-DEMO-0001/26) ---
    inspection_number = models.IntegerField(
        null=True, blank=True,
        verbose_name="Número da Vistoria",
        help_text="Sequencial por empresa/ano. Gerado automaticamente."
    )
    inspection_code = models.CharField(
        max_length=30, blank=True, null=True, unique=True,
        verbose_name="Código da Vistoria",
        help_text="Código legível ex: VST-IBGY-0001/26"
    )

    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name='inspections', null=True, blank=True)
    type = models.CharField(max_length=20, choices=INSPECTION_TYPES, default='entrada')
    linked_entry_inspection = models.ForeignKey('self', on_delete=models.SET_NULL, null=True, blank=True, related_name='exit_inspections')
    
    company_name = models.CharField(max_length=255, blank=True, null=True)
    
    # Endereço Detalhado
    property_zip = models.CharField(max_length=20, blank=True, null=True)
    property_address = models.CharField(max_length=255, blank=True, null=True)
    property_number = models.CharField(max_length=50, blank=True, null=True)
    property_complement = models.CharField(max_length=255, blank=True, null=True)
    property_neighborhood = models.CharField(max_length=255, blank=True, null=True)
    property_city = models.CharField(max_length=255, blank=True, null=True)
    property_state = models.CharField(max_length=5, blank=True, null=True)
    
    development_name = models.CharField(max_length=255, blank=True, null=True)
    development_info = models.CharField(max_length=500, blank=True, null=True)
    
    inspector = models.ForeignKey(CustomUser, on_delete=models.SET_NULL, null=True, related_name='inspections_performed')
    inspector_name = models.CharField(max_length=255, blank=True, null=True)
    client_name = models.CharField(max_length=255, blank=True, null=True)
    landlord_name = models.CharField(max_length=255, blank=True, null=True)
    tenant_name = models.CharField(max_length=255, blank=True, null=True)
    
    date = models.DateField(blank=True, null=True)
    overall_conservation_state = models.CharField(max_length=20, choices=CONSERVATION_STATES, blank=True, null=True)
    contestation_days = models.IntegerField(default=15)
    
    # Status Operacional
    INSPECTION_STATUS_CHOICES = (
        ('rascunho', 'Rascunho'),
        ('pendente', 'Pendente de Sincronização'),
        ('aguardando_revisao', 'Aguardando Revisão'),
        ('concluida', 'Concluída'),
        ('falha_analise', 'Falha na Análise'),
    )
    status = models.CharField(max_length=30, choices=INSPECTION_STATUS_CHOICES, default='rascunho')

    # Contrato
    contract_number = models.CharField(max_length=100, blank=True, null=True)
    contract_start_date = models.DateField(blank=True, null=True)
    contract_end_date = models.DateField(blank=True, null=True)

    # Convocação / Saída
    tenant_present = models.BooleanField(null=True, blank=True, verbose_name="Locatário Presente?")
    notice_date = models.DateField(blank=True, null=True, verbose_name="Data da Convocação")
    notice_method = models.CharField(max_length=100, blank=True, null=True, verbose_name="Meio de Convocação")
    tenant_remarks = models.TextField(blank=True, null=True, verbose_name="Ressalvas do Locatário")

    # Auditoria de assinaturas
    inspector_signature_date = models.DateTimeField(null=True, blank=True)
    tenant_signature_date = models.DateTimeField(null=True, blank=True)
    landlord_signature_date = models.DateTimeField(null=True, blank=True)
    
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    @classmethod
    def generate_inspection_code(cls, tenant):
        """
        Gera o próximo código de vistoria para um dado tenant no ano atual.
        Usa o maior número efetivamente utilizado (Max('inspection_number')) + 1
        e garante que o código gerado seja único, evitando colisões mesmo após exclusões.
        Formato: VST-SLUG-NNNN/AA  (ex: VST-DEMO-0042/26)
        """
        current_year = timezone.now().year
        year_short = str(current_year)[-2:]  # '2026' -> '26'
        slug = (tenant.slug or 'VST').upper()

        with transaction.atomic():
            # Obtém o maior número de vistoria já utilizado para este tenant no ano atual
            max_num = cls.objects.select_for_update().filter(
                tenant=tenant,
                created_at__year=current_year
            ).aggregate(max_val=models.Max('inspection_number'))['max_val']
            
            next_number = (max_num or 0) + 1
            code = f"VST-{slug}-{next_number:04d}/{year_short}"

            # Garante que não haja colisão com nenhum código existente no banco (mesmo de anos anteriores ou histórico)
            while cls.objects.filter(inspection_code=code).exists():
                next_number += 1
                code = f"VST-{slug}-{next_number:04d}/{year_short}"

        return next_number, code

    def __str__(self):
        return self.inspection_code or str(self.id)

class GeneralCommentTopic(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    inspection = models.ForeignKey(Inspection, on_delete=models.CASCADE, related_name='general_comments')
    title = models.CharField(max_length=255)

class GeneralCommentPoint(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    topic = models.ForeignKey(GeneralCommentTopic, on_delete=models.CASCADE, related_name='points')
    text = models.TextField()

class FurnitureItem(models.Model):
    STATUS_CHOICES = (
        ('Bom', 'Bom'),
        ('Regular', 'Regular'),
        ('Ruim', 'Ruim'),
        ('N/A', 'N/A'),
    )
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    inspection = models.ForeignKey(Inspection, on_delete=models.CASCADE, related_name='furniture_inventory')
    description = models.CharField(max_length=255)
    quantity = models.CharField(max_length=50)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES)
    observations = models.TextField(blank=True, null=True)

class Witness(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    inspection = models.ForeignKey(Inspection, on_delete=models.CASCADE, related_name='witnesses')
    name = models.CharField(max_length=255)
    cpf = models.CharField(max_length=20)
    rg = models.CharField(max_length=20)

class Section(models.Model):
    """ Ambiente (Ex: Sala de Estar, Cozinha) """
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    inspection = models.ForeignKey(Inspection, on_delete=models.CASCADE, related_name='sections')
    name = models.CharField(max_length=255)

class InspectionItem(models.Model):
    """ Item do Ambiente (Ex: Porta, Janela, Piso) """
    STATUS_CHOICES = (
        ('Bom', 'Bom'),
        ('Regular', 'Regular'),
        ('Ruim', 'Ruim'),
        ('Não Conforme', 'Não Conforme'),
        ('N/A', 'N/A'),
    )
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    section = models.ForeignKey(Section, on_delete=models.CASCADE, related_name='items')
    name = models.CharField(max_length=255)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, null=True, blank=True)
    description = models.TextField(blank=True, null=True)
    
    # Vistoria de Saída e Auditoria
    entry_status = models.CharField(max_length=20, choices=STATUS_CHOICES, blank=True, null=True)
    entry_description = models.TextField(blank=True, null=True)
    status_changed = models.BooleanField(default=False)
    
    linked_entry_item = models.ForeignKey('self', on_delete=models.SET_NULL, null=True, blank=True, related_name='exit_items')
    ai_suggested_status = models.CharField(max_length=20, choices=STATUS_CHOICES, blank=True, null=True)
    ai_suggested_description = models.TextField(blank=True, null=True)
    ai_evidence_insufficient = models.BooleanField(default=False, verbose_name="Evidência IA Insuficiente")
    
    confirmed_by = models.ForeignKey(CustomUser, on_delete=models.SET_NULL, null=True, blank=True)
    confirmed_at = models.DateTimeField(null=True, blank=True)

class Photo(models.Model):
    """ Foto anexada a um Item da Vistoria """
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    item = models.ForeignKey(InspectionItem, on_delete=models.CASCADE, related_name='photos')
    
    # --- LEGACY BASE64 ---
    url = models.TextField(blank=True, null=True) # R2 URL ou blob
    
    # --- CLOUD STORAGE ---
    storage_key = models.CharField(max_length=500, blank=True, null=True, unique=True, db_index=True)
    storage_provider = models.CharField(max_length=50, blank=True, null=True)
    mime_type = models.CharField(max_length=100, blank=True, null=True)
    file_size = models.IntegerField(blank=True, null=True)
    width = models.IntegerField(blank=True, null=True)
    height = models.IntegerField(blank=True, null=True)
    image_processing_version = models.CharField(max_length=20, blank=True, null=True, db_index=True)
    
    # --- METADADOS COMUNS ---
    description = models.CharField(max_length=500, blank=True, null=True)
    
    VIEW_CHOICES = (
        ('frontal', 'Frontal'),
        ('lateral_esq', 'Lateral Esquerda'),
        ('lateral_dir', 'Lateral Direita'),
        ('superior', 'Superior'),
        ('inferior', 'Inferior'),
        ('geral', 'Geral'),
        ('detalhe', 'Detalhe'),
    )
    view_key = models.CharField(max_length=30, choices=VIEW_CHOICES, blank=True, null=True)
    content_hash = models.CharField(max_length=64, blank=True, null=True, db_index=True, verbose_name="Hash do Conteúdo")

    ANALYSIS_STATUS_CHOICES = (
        ('nao_analisada', 'Não analisada'),
        ('analisando', 'Analisando'),
        ('analisada', 'Analisada'),
        ('falha', 'Falha na análise'),
    )
    analysis_status = models.CharField(
        max_length=20,
        choices=ANALYSIS_STATUS_CHOICES,
        default='nao_analisada',
        db_index=True,
        verbose_name="Status da Análise IA"
    )
    created_at = models.DateTimeField(auto_now_add=True)


class DeltaAnalysis(models.Model):
    """
    Resultado da análise comparativa (IA) entre a foto de entrada e a foto de saída
    de um mesmo item. Vinculado ao InspectionItem da VISTORIA DE SAÍDA.
    """
    CLASSIFICACAO_CHOICES = (
        ('sem_alteracao_relevante', 'Sem alteração relevante'),
        ('preexistente_sem_alteracao', 'Preexistente sem alteração'),
        ('novo', 'Dano novo'),
        ('agravamento', 'Agravamento'),
        ('indeterminado', 'Indeterminado'),
    )
    DESGASTE_CHOICES = (
        ('sim', 'Sim'),
        ('nao', 'Não'),
        ('indeterminado', 'Indeterminado'),
    )

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    item = models.ForeignKey(InspectionItem, on_delete=models.CASCADE, related_name='delta_analyses')

    # Referência às fotos usadas na comparação
    entry_photo = models.ForeignKey(Photo, on_delete=models.SET_NULL, null=True, blank=True, related_name='+', verbose_name='Foto de Entrada')
    exit_photo = models.ForeignKey(Photo, on_delete=models.SET_NULL, null=True, blank=True, related_name='+', verbose_name='Foto de Saída')

    # Resultados da IA
    comparacao_possivel = models.BooleanField(default=True, verbose_name='Comparação possível')
    classificacao_comparativa = models.CharField(
        max_length=50, choices=CLASSIFICACAO_CHOICES, default='indeterminado',
        verbose_name='Classificação comparativa'
    )
    desgaste_natural = models.CharField(
        max_length=20, choices=DESGASTE_CHOICES, default='indeterminado',
        verbose_name='Desgaste natural'
    )
    descricao_comparativa = models.TextField(blank=True, verbose_name='Descrição comparativa')
    observacao_para_revisao_humana = models.TextField(blank=True, verbose_name='Observação para revisão')

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'Análise Delta (Saída)'
        verbose_name_plural = 'Análises Delta (Saída)'

    def __str__(self):
        return f"Delta: {self.item.name} — {self.get_classificacao_comparativa_display()}"


class AIAnalysisLog(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    inspection = models.ForeignKey(Inspection, on_delete=models.CASCADE, related_name='ai_logs', null=True, blank=True)
    item = models.ForeignKey(InspectionItem, on_delete=models.SET_NULL, null=True, blank=True)
    photo = models.ForeignKey(Photo, on_delete=models.SET_NULL, null=True, blank=True)
    delta_analysis = models.ForeignKey('DeltaAnalysis', on_delete=models.SET_NULL, null=True, blank=True, related_name='ai_logs')
    
    analysis_type = models.CharField(max_length=20, choices=(('simple', 'Simples'), ('delta', 'Delta Comparativo')))
    model_used = models.CharField(max_length=100)
    model_version = models.CharField(max_length=100, blank=True, null=True)
    prompt_version = models.CharField(max_length=50)
    schema_version = models.CharField(max_length=50)
    correlation_id = models.CharField(max_length=100, db_index=True)
    response_id = models.CharField(max_length=100, blank=True, null=True)
    
    raw_response = models.JSONField(blank=True, null=True)
    
    input_tokens = models.IntegerField(default=0)
    cached_content_tokens = models.IntegerField(default=0)
    output_tokens = models.IntegerField(default=0)
    thoughts_tokens = models.IntegerField(default=0)
    tool_use_prompt_tokens = models.IntegerField(default=0)
    total_tokens = models.IntegerField(default=0)
    
    status = models.CharField(max_length=20, choices=(('success', 'Sucesso'), ('error', 'Erro')))
    error_message = models.TextField(blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)


class AIProcessingJob(models.Model):
    JOB_TYPE_CHOICES = (
        ('individual', 'Análise Individual'),
        ('delta', 'Análise Delta Comparativa'),
    )
    STATUS_CHOICES = (
        ('processing', 'Em Processamento'),
        ('completed', 'Concluído'),
        ('failed', 'Falhou'),
    )

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)

    job_type = models.CharField(max_length=20, choices=JOB_TYPE_CHOICES)
    idempotency_key = models.CharField(max_length=255, db_index=True)
    generation = models.IntegerField(default=1)

    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='processing')
    error_message = models.TextField(blank=True, null=True)
    error_category = models.CharField(max_length=50, blank=True, null=True)
    attempt_count = models.IntegerField(default=0)

    photo = models.ForeignKey(Photo, on_delete=models.SET_NULL, null=True, blank=True)
    item = models.ForeignKey(InspectionItem, on_delete=models.SET_NULL, null=True, blank=True)
    inspection = models.ForeignKey(Inspection, on_delete=models.SET_NULL, null=True, blank=True)

    prompt_version = models.CharField(max_length=50)
    schema_version = models.CharField(max_length=50)

    result_log = models.ForeignKey(AIAnalysisLog, on_delete=models.SET_NULL, null=True, blank=True, related_name='job')
    result_delta = models.ForeignKey(DeltaAnalysis, on_delete=models.SET_NULL, null=True, blank=True, related_name='job')

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['job_type', 'idempotency_key', 'generation'],
                name='unique_ai_processing_job'
            ),
        ]



class MeterReading(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    inspection = models.ForeignKey(Inspection, on_delete=models.CASCADE, related_name='meters')
    type = models.CharField(max_length=20, choices=(('agua', 'Água'), ('energia', 'Energia'), ('gas', 'Gás')))
    reading_value = models.CharField(max_length=100)
    photo = models.ForeignKey(Photo, on_delete=models.SET_NULL, null=True, blank=True)


class KeyAndControl(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    inspection = models.ForeignKey(Inspection, on_delete=models.CASCADE, related_name='keys')
    description = models.CharField(max_length=255)
    expected_quantity = models.IntegerField(default=0)
    returned_quantity = models.IntegerField(default=0)
    tested = models.BooleanField(null=True, blank=True)

class AIUsageLedger(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    
    # Identidade e Agrupamento
    attempt_id = models.UUIDField(unique=True, help_text="Identidade única da exata chamada/evento à API")
    correlation_id = models.CharField(max_length=255, help_text="Agrupa múltiplas tentativas/fallbacks do mesmo Job")
    
    # Relações de Domínio
    processing_job = models.ForeignKey('AIProcessingJob', on_delete=models.SET_NULL, null=True, blank=True, related_name='ledger_entries')
    analysis_log = models.ForeignKey('AIAnalysisLog', on_delete=models.SET_NULL, null=True, blank=True, related_name='ledger_entries')
    tenant = models.ForeignKey('Tenant', on_delete=models.SET_NULL, null=True, blank=True)
    inspection = models.ForeignKey('Inspection', on_delete=models.SET_NULL, null=True, blank=True)
    
    # Detalhes da Execução
    provider = models.CharField(max_length=50) # 'deepseek', 'gemini'
    model_used = models.CharField(max_length=100)
    analysis_type = models.CharField(max_length=50) # 'individual' ou 'delta'
    provider_request_id = models.CharField(max_length=255, null=True, blank=True)
    
    # Status
    status = models.CharField(max_length=50)
    error_category = models.CharField(max_length=100, null=True, blank=True)
    
    # Contabilização Técnica de Tokens
    input_tokens = models.IntegerField(default=0, null=True, blank=True)
    cached_input_tokens = models.IntegerField(default=0, null=True, blank=True)
    output_tokens = models.IntegerField(default=0, null=True, blank=True)
    reasoning_tokens = models.IntegerField(default=0, null=True, blank=True)
    total_tokens = models.IntegerField(default=0, null=True, blank=True)
    
    # Precificação Técnica
    pricing_mode = models.CharField(max_length=50, default='fixed')
    price_table_reference = models.CharField(max_length=100, null=True, blank=True)
    pricing_timestamp = models.DateTimeField(null=True, blank=True)
    
    unit_price_input = models.DecimalField(max_digits=10, decimal_places=6, default=0)
    unit_price_output = models.DecimalField(max_digits=10, decimal_places=6, default=0)
    
    input_cost_usd = models.DecimalField(max_digits=10, decimal_places=6, default=0)
    output_cost_usd = models.DecimalField(max_digits=10, decimal_places=6, default=0)
    total_cost_usd = models.DecimalField(max_digits=10, decimal_places=6, default=0)
    currency = models.CharField(max_length=10, default='USD')
    
    cost_state = models.CharField(
        max_length=30, 
        choices=[('measured', 'Medido'), ('estimated', 'Estimado'), ('unknown', 'Desconhecido')],
        default='unknown'
    )
    
    # Consumo Comercial
    billing_event_type = models.CharField(
        max_length=50, 
        choices=[('chargeable', 'Cobrável'), ('non_chargeable_fallback', 'Fallback não cobrável'), ('internal_error', 'Erro interno')],
        default='chargeable'
    )
    billable_units = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    
    created_at = models.DateTimeField(auto_now_add=True)
    
    class Meta:
        db_table = 'api_ai_usage_ledger'
        indexes = [
            models.Index(fields=['tenant', 'created_at']),
            models.Index(fields=['inspection', 'created_at']),
            models.Index(fields=['correlation_id']),
            models.Index(fields=['status']),
            models.Index(fields=['cost_state']),
            models.Index(fields=['billing_event_type']),
        ]

class PendingStoragePurge(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    storage_key = models.CharField(max_length=500, unique=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    attempt_count = models.IntegerField(default=0)
    last_error = models.TextField(blank=True, null=True)

    class Meta:
        db_table = 'api_pending_storage_purge'
        indexes = [
            models.Index(fields=['created_at']),
        ]

