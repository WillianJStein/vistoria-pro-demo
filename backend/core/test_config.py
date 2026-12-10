import os
import subprocess
import unittest

def run_settings_with_env(env_vars):
    # Prepare environment, inheriting current to get python paths etc
    env = os.environ.copy()
    env.update(env_vars)
    # We use a short script to print out some variables
    script = """
import sys
try:
    from core import settings
    print(f"DEBUG={settings.DEBUG}")
    print(f"SECRET_KEY={settings.SECRET_KEY}")
    print(f"ALLOWED_HOSTS={settings.ALLOWED_HOSTS}")
    print(f"CORS_ALLOW_ALL_ORIGINS={settings.CORS_ALLOW_ALL_ORIGINS}")
    print(f"SESSION_COOKIE_SECURE={settings.SESSION_COOKIE_SECURE}")
    print(f"DATABASES={settings.DATABASES['default']['ENGINE']}")
except Exception as e:
    print(f"ERROR: {e}")
    sys.exit(1)
"""
    result = subprocess.run(["python", "-c", script], env=env, capture_output=True, text=True)
    return result

class TestConfig(unittest.TestCase):
    
    def test_a_development_starts_correctly(self):
        res = run_settings_with_env({'ENVIRONMENT': 'development'})
        self.assertEqual(res.returncode, 0)
        self.assertIn("DEBUG=True", res.stdout)
        
    def test_b_production_without_secret_key_fails(self):
        res = run_settings_with_env({'ENVIRONMENT': 'production', 'SECRET_KEY': ''})
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("SECRET_KEY obrigatória", res.stdout)
        
    def test_c_production_with_debug_true_fails(self):
        res = run_settings_with_env({
            'ENVIRONMENT': 'production', 
            'SECRET_KEY': '1234', 
            'DEBUG': 'True'
        })
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("DEBUG=True não é permitido", res.stdout)
        
    def test_d_production_without_allowed_hosts_fails(self):
        res = run_settings_with_env({
            'ENVIRONMENT': 'production', 
            'SECRET_KEY': '1234', 
            'DEBUG': 'False',
            'ALLOWED_HOSTS': ''
        })
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("ALLOWED_HOSTS deve estar explícito", res.stdout)

        res_asterisk = run_settings_with_env({
            'ENVIRONMENT': 'production', 
            'SECRET_KEY': '1234', 
            'DEBUG': 'False',
            'ALLOWED_HOSTS': '*'
        })
        self.assertNotEqual(res_asterisk.returncode, 0)
        self.assertIn("ALLOWED_HOSTS deve estar explícito", res_asterisk.stdout)

    def test_e_cors_wildcard_not_allowed_in_production(self):
        res = run_settings_with_env({
            'ENVIRONMENT': 'production', 
            'SECRET_KEY': '1234', 
            'DEBUG': 'False',
            'ALLOWED_HOSTS': 'api.com',
            'CORS_ALLOWED_ORIGINS': '*'
        })
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("CORS_ALLOWED_ORIGINS deve ser explícito", res.stdout)
        
    def test_f_cookies_secure_active_in_production(self):
        res = run_settings_with_env({
            'ENVIRONMENT': 'production', 
            'SECRET_KEY': '1234', 
            'DEBUG': 'False',
            'ALLOWED_HOSTS': 'api.com',
            'CORS_ALLOWED_ORIGINS': 'http://app.com',
            'DATABASE_URL': 'postgres://u:p@h/d'
        })
        self.assertEqual(res.returncode, 0)
        self.assertIn("SESSION_COOKIE_SECURE=True", res.stdout)

    def test_g_database_url_provided_in_production(self):
        res = run_settings_with_env({
            'ENVIRONMENT': 'production', 
            'SECRET_KEY': '1234', 
            'DEBUG': 'False',
            'ALLOWED_HOSTS': 'api.com',
            'CORS_ALLOWED_ORIGINS': 'http://app.com',
            'DATABASE_URL': 'postgres://u:p@h/d'
        })
        self.assertEqual(res.returncode, 0)
        self.assertIn("DATABASES=django.db.backends.postgresql", res.stdout)
        
    def test_h_development_uses_sqlite(self):
        res = run_settings_with_env({'ENVIRONMENT': 'development'})
        self.assertEqual(res.returncode, 0)
        self.assertIn("DATABASES=django.db.backends.sqlite3", res.stdout)

if __name__ == '__main__':
    unittest.main()
