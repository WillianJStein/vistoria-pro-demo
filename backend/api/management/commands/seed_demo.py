import os
from datetime import date, timedelta
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from api.models import (
    Tenant,
    Inspection,
    Section,
    InspectionItem,
    DeltaAnalysis,
    FurnitureItem,
    GeneralCommentTopic,
    GeneralCommentPoint,
)

User = get_user_model()


class Command(BaseCommand):
    help = "Popula dados fictícios e seguros para demonstração local (bloqueado em produção)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--demo-password",
            default=os.environ.get("DEMO_USER_PASSWORD", "Demo@2026!"),
            help="Senha fictícia aplicada apenas aos usuários de demonstração em ambiente de desenvolvimento.",
        )

    def handle(self, *args, **options):
        if getattr(settings, "IS_PRODUCTION", False) or not getattr(settings, "DEBUG", False):
            raise CommandError("seed_demo só pode ser executado em ambiente de desenvolvimento (DEBUG=True).")

        demo_password = options["demo_password"]

        with transaction.atomic():
            tenant, _ = Tenant.objects.get_or_create(
                slug="DEMO",
                defaults={
                    "name": "Imobiliária Vistoria Pro Demo",
                    "cnpj": "00.000.000/0001-00",
                    "phone": "(11) 0000-0000",
                    "email": "contato@vistoriapro.example.com",
                    "address": "Av. Exemplo, 1000 - São Paulo/SP",
                },
            )

            admin_user, created_admin = User.objects.get_or_create(
                username="admin_demo",
                defaults={
                    "email": "admin@vistoria.com",
                    "first_name": "Admin",
                    "last_name": "Demo",
                    "role": "admin",
                    "tenant": tenant,
                },
            )
            if created_admin:
                admin_user.set_password(demo_password)
                admin_user.save()

            inspector_user, created_insp = User.objects.get_or_create(
                username="vistoriador_demo",
                defaults={
                    "email": "vistoriador@vistoria.com",
                    "first_name": "Carlos",
                    "last_name": "Vistoriador",
                    "role": "vistoriador",
                    "tenant": tenant,
                },
            )
            if created_insp:
                inspector_user.set_password(demo_password)
                inspector_user.save()

            entry_code = "VST-DEMO-0001/26"
            entry_insp, created_entry = Inspection.objects.get_or_create(
                inspection_code=entry_code,
                defaults={
                    "tenant": tenant,
                    "inspection_number": 1,
                    "type": "entrada",
                    "status": "concluida",
                    "company_name": tenant.name,
                    "property_zip": "01001-000",
                    "property_address": "Rua das Acácias",
                    "property_number": "250",
                    "property_complement": "Apto 42",
                    "property_neighborhood": "Centro",
                    "property_city": "São Paulo",
                    "property_state": "SP",
                    "inspector": inspector_user,
                    "inspector_name": "Carlos Vistoriador",
                    "client_name": "Imobiliária Vistoria Pro Demo",
                    "landlord_name": "Roberto Almeida (Fictício)",
                    "tenant_name": "Mariana Costa (Fictícia)",
                    "date": date.today() - timedelta(days=365),
                    "overall_conservation_state": "Bom",
                    "contestation_days": 15,
                    "contract_number": "DEMO-2025-001",
                    "contract_start_date": date.today() - timedelta(days=365),
                    "contract_end_date": date.today(),
                },
            )

            if created_entry:
                sec_sala = Section.objects.create(inspection=entry_insp, name="Sala de Estar")
                item_parede_in = InspectionItem.objects.create(
                    section=sec_sala,
                    name="Pintura e Paredes",
                    status="Bom",
                    description="Pintura acrílica branca uniforme, sem manchas ou fissuras aparentes.",
                )
                InspectionItem.objects.create(
                    section=sec_sala,
                    name="Piso Laminado",
                    status="Bom",
                    description="Réguas alinhadas sem riscos profundos ou estufamento.",
                )

                sec_cozinha = Section.objects.create(inspection=entry_insp, name="Cozinha")
                item_pia_in = InspectionItem.objects.create(
                    section=sec_cozinha,
                    name="Pia e Bancada",
                    status="Regular",
                    description="Pequeno desgaste superficial no rejunte próximo à cuba.",
                )

                FurnitureItem.objects.create(
                    inspection=entry_insp,
                    description="Armário planejado cozinha",
                    quantity="1",
                    status="Bom",
                    observations="Portas e dobradiças alinhadas.",
                )

                topic = GeneralCommentTopic.objects.create(
                    inspection=entry_insp,
                    title="Observações Gerais da Entrega",
                )
                GeneralCommentPoint.objects.create(
                    topic=topic,
                    text="Imóvel entregue limpo, com chaves testadas na presença das partes.",
                )

                exit_code = "VST-DEMO-0002/26"
                exit_insp = Inspection.objects.create(
                    tenant=tenant,
                    inspection_number=2,
                    inspection_code=exit_code,
                    type="saida",
                    linked_entry_inspection=entry_insp,
                    status="aguardando_revisao",
                    company_name=tenant.name,
                    property_zip=entry_insp.property_zip,
                    property_address=entry_insp.property_address,
                    property_number=entry_insp.property_number,
                    property_complement=entry_insp.property_complement,
                    property_neighborhood=entry_insp.property_neighborhood,
                    property_city=entry_insp.property_city,
                    property_state=entry_insp.property_state,
                    inspector=inspector_user,
                    inspector_name="Carlos Vistoriador",
                    client_name=entry_insp.client_name,
                    landlord_name=entry_insp.landlord_name,
                    tenant_name=entry_insp.tenant_name,
                    date=date.today(),
                    contestation_days=entry_insp.contestation_days,
                    contract_number=entry_insp.contract_number,
                    contract_start_date=entry_insp.contract_start_date,
                    contract_end_date=entry_insp.contract_end_date,
                )

                exit_sala = Section.objects.create(inspection=exit_insp, name="Sala de Estar")
                exit_parede = InspectionItem.objects.create(
                    section=exit_sala,
                    name="Pintura e Paredes",
                    status=None,
                    description=None,
                    entry_status=item_parede_in.status,
                    entry_description=item_parede_in.description,
                    linked_entry_item=item_parede_in,
                    ai_suggested_status="Regular",
                    ai_suggested_description="Marcas pontuais de atrito na parede lateral para revisão humana.",
                )
                DeltaAnalysis.objects.create(
                    item=exit_parede,
                    comparacao_possivel=True,
                    classificacao_comparativa="novo",
                    desgaste_natural="sim",
                    descricao_comparativa="Marcas leves de atrito visíveis na saída.",
                    observacao_para_revisao_humana="Sugestão automática para conferência do vistoriador.",
                )

                exit_cozinha = Section.objects.create(inspection=exit_insp, name="Cozinha")
                InspectionItem.objects.create(
                    section=exit_cozinha,
                    name="Pia e Bancada",
                    status=None,
                    description=None,
                    entry_status=item_pia_in.status,
                    entry_description=item_pia_in.description,
                    linked_entry_item=item_pia_in,
                )

        self.stdout.write(
            self.style.SUCCESS(
                "Dados fictícios de demonstração garantidos com sucesso (admin@vistoria.com / vistoriador@vistoria.com)."
            )
        )
