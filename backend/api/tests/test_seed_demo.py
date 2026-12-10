from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings
from django.contrib.auth import get_user_model
from api.models import Tenant, Inspection, DeltaAnalysis

User = get_user_model()


class SeedDemoCommandTests(TestCase):
    @override_settings(IS_PRODUCTION=False, DEBUG=True)
    def test_seed_demo_is_idempotent_and_creates_fictional_data(self):
        call_command("seed_demo")
        self.assertEqual(Tenant.objects.filter(slug="DEMO").count(), 1)
        self.assertTrue(User.objects.filter(email="admin@vistoria.com", role="admin").exists())
        self.assertTrue(User.objects.filter(email="vistoriador@vistoria.com", role="vistoriador").exists())
        self.assertEqual(Inspection.objects.filter(tenant__slug="DEMO").count(), 2)
        self.assertEqual(DeltaAnalysis.objects.count(), 1)

        # Segunda execução não deve duplicar dados
        call_command("seed_demo")
        self.assertEqual(Tenant.objects.filter(slug="DEMO").count(), 1)
        self.assertEqual(Inspection.objects.filter(tenant__slug="DEMO").count(), 2)
        self.assertEqual(DeltaAnalysis.objects.count(), 1)

    @override_settings(IS_PRODUCTION=True, DEBUG=False)
    def test_seed_demo_refuses_to_run_in_production(self):
        with self.assertRaises(CommandError):
            call_command("seed_demo")
