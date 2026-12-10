"""
Django settings for core project.
"""

import os
import urllib.parse
from pathlib import Path
from dotenv import load_dotenv

# Build paths inside the project like this: BASE_DIR / 'subdir'.
BASE_DIR = Path(__file__).resolve().parent.parent

# Carrega as variáveis de ambiente do .env
load_dotenv(BASE_DIR / '.env')

# 1. AMBIENTES
ENVIRONMENT = os.environ.get('ENVIRONMENT', 'development')
IS_PRODUCTION = (ENVIRONMENT == 'production')

# 2. DEBUG
if IS_PRODUCTION:
    DEBUG = False
    if os.environ.get('DEBUG', 'False').lower() == 'true':
        raise ValueError("DEBUG=True não é permitido em ambiente de produção.")
else:
    DEBUG = os.environ.get('DEBUG', 'True').lower() == 'true'

# 3. SECRET_KEY
if IS_PRODUCTION:
    SECRET_KEY = os.environ.get('SECRET_KEY')
    if not SECRET_KEY:
        raise ValueError("SECRET_KEY obrigatória no ambiente de produção.")
else:
    # Em development, exige SECRET_KEY via .env ou usa chave efêmera local apenas para execução demo
    SECRET_KEY = os.environ.get('SECRET_KEY') or 'dev-only-local-demo-key-change-in-env'

# 4. ALLOWED_HOSTS
env_hosts = os.environ.get('ALLOWED_HOSTS', '')
if IS_PRODUCTION:
    if not env_hosts or env_hosts == '*':
        raise ValueError("ALLOWED_HOSTS deve estar explícito e não pode ser '*' em produção.")
    ALLOWED_HOSTS = [h.strip() for h in env_hosts.split(',') if h.strip()]
else:
    ALLOWED_HOSTS = [h.strip() for h in env_hosts.split(',') if h.strip()] if env_hosts else ['*']

# 5. CORS
if IS_PRODUCTION:
    CORS_ALLOW_ALL_ORIGINS = False
    env_cors = os.environ.get('CORS_ALLOWED_ORIGINS', '')
    if env_cors == '*' or not env_cors:
        raise ValueError("CORS_ALLOWED_ORIGINS deve ser explícito e não pode ser '*' em produção.")
    CORS_ALLOWED_ORIGINS = [o.strip() for o in env_cors.split(',') if o.strip()]
else:
    env_cors = os.environ.get('CORS_ALLOWED_ORIGINS', '')
    if env_cors:
        CORS_ALLOW_ALL_ORIGINS = False
        CORS_ALLOWED_ORIGINS = [o.strip() for o in env_cors.split(',') if o.strip()]
    else:
        CORS_ALLOW_ALL_ORIGINS = True

# 6. CSRF
env_csrf = os.environ.get('CSRF_TRUSTED_ORIGINS', '')
if env_csrf:
    CSRF_TRUSTED_ORIGINS = [o.strip() for o in env_csrf.split(',') if o.strip()]
elif not IS_PRODUCTION:
    CSRF_TRUSTED_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000']

# 7. COOKIES & HTTPS & 8. SECURITY HEADERS
if IS_PRODUCTION:
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_SSL_REDIRECT = os.environ.get('SECURE_SSL_REDIRECT', 'False').lower() == 'true'
    SECURE_CONTENT_TYPE_NOSNIFF = True
    X_FRAME_OPTIONS = 'DENY'
    # HSTS só se ativado explicitamente, pois depende de HTTPS
    hsts_seconds = os.environ.get('SECURE_HSTS_SECONDS')
    if hsts_seconds:
        SECURE_HSTS_SECONDS = int(hsts_seconds)
        SECURE_HSTS_INCLUDE_SUBDOMAINS = True
        SECURE_HSTS_PRELOAD = True
else:
    SESSION_COOKIE_SECURE = False
    CSRF_COOKIE_SECURE = False
    SECURE_SSL_REDIRECT = False
    X_FRAME_OPTIONS = 'SAMEORIGIN'

# Payload Limits
DATA_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024

# Application definition
INSTALLED_APPS = [
    'unfold',
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    
    'rest_framework',
    'rest_framework_simplejwt',
    'corsheaders',
    
    'api',
]

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': (
        'rest_framework_simplejwt.authentication.JWTAuthentication',
    ),
    'DEFAULT_PERMISSION_CLASSES': [
        'rest_framework.permissions.IsAuthenticated',
    ],
    'DEFAULT_THROTTLE_RATES': {
        'burst': '20/min',
        'sustained': '300/hour',
    },
    'EXCEPTION_HANDLER': 'api.throttles.custom_exception_handler'
}

from datetime import timedelta
SIMPLE_JWT = {
    'ACCESS_TOKEN_LIFETIME': timedelta(days=1),
    'REFRESH_TOKEN_LIFETIME': timedelta(days=7),
    'AUTH_HEADER_TYPES': ('Bearer',),
}

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'core.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'core.wsgi.application'

# 11. DATABASE
def parse_db_url(url):
    urllib.parse.uses_netloc.append("postgres")
    urllib.parse.uses_netloc.append("sqlite")
    url_obj = urllib.parse.urlparse(url)
    
    if url_obj.scheme == "sqlite":
        path = url_obj.path.lstrip('/') if url_obj.path else 'db.sqlite3'
        return {
            'ENGINE': 'django.db.backends.sqlite3',
            'NAME': BASE_DIR / path,
        }
    elif url_obj.scheme in ("postgres", "postgresql"):
        return {
            'ENGINE': 'django.db.backends.postgresql',
            'NAME': url_obj.path.lstrip('/'),
            'USER': url_obj.username,
            'PASSWORD': url_obj.password,
            'HOST': url_obj.hostname,
            'PORT': url_obj.port,
        }
    return {}

db_url = os.environ.get('DATABASE_URL')
if IS_PRODUCTION:
    if not db_url:
        raise ValueError("DATABASE_URL obrigatória no ambiente de produção.")
    DATABASES = {'default': parse_db_url(db_url)}
else:
    if db_url:
        DATABASES = {'default': parse_db_url(db_url)}
    else:
        DATABASES = {
            'default': {
                'ENGINE': 'django.db.backends.sqlite3',
                'NAME': BASE_DIR / 'db.sqlite3',
            }
        }

AUTH_PASSWORD_VALIDATORS = [
    { 'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator', },
    { 'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator', },
    { 'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator', },
    { 'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator', },
]

LANGUAGE_CODE = 'pt-br'
TIME_ZONE = 'America/Sao_Paulo'
USE_I18N = True
USE_TZ = True

STATIC_URL = 'static/'

# 10. EMAIL
if IS_PRODUCTION:
    _email_backend = os.environ.get('EMAIL_BACKEND', 'django.core.mail.backends.smtp.EmailBackend')
    _email_host = os.environ.get('EMAIL_HOST', '')
    _email_port = int(os.environ.get('EMAIL_PORT', 587))
    _email_use_tls = os.environ.get('EMAIL_USE_TLS', 'True').lower() == 'true'
    _email_user = os.environ.get('EMAIL_HOST_USER', '')
    _email_password = os.environ.get('EMAIL_HOST_PASSWORD', '')
    
    MAILERS = {
        'default': {
            'BACKEND': _email_backend,
            'HOST': _email_host,
            'PORT': _email_port,
            'USE_TLS': _email_use_tls,
            'USER': _email_user,
            'PASSWORD': _email_password,
        },
    }
else:
    MAILERS = {
        'default': {
            'BACKEND': 'django.core.mail.backends.console.EmailBackend',
        },
    }

AUTH_USER_MODEL = 'api.CustomUser'

# 12. LOGGING
LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {
        'verbose': {
            'format': '[{asctime}] {levelname} [{name}:{lineno}] {message}',
            'style': '{',
        },
        'simple': {
            'format': '{levelname} {message}',
            'style': '{',
        },
    },
    'handlers': {
        'console': {
            'level': 'INFO',
            'class': 'logging.StreamHandler',
            'formatter': 'verbose'
        },
    },
    'loggers': {
        'django': {
            'handlers': ['console'],
            'level': 'INFO',
            'propagate': True,
        },
        'api': {
            'handlers': ['console'],
            'level': 'INFO',
            'propagate': False,
        },
    }
}

# 14. STORAGE (S3/Cloudflare R2)
_default_storage = 'r2' if (os.environ.get('R2_ACCESS_KEY_ID') or os.environ.get('R2_ACCOUNT_ID')) else 's3'
STORAGE_PROVIDER = os.environ.get('STORAGE_PROVIDER', _default_storage)
AWS_ACCESS_KEY_ID = os.environ.get('R2_ACCESS_KEY_ID', os.environ.get('AWS_ACCESS_KEY_ID', ''))
AWS_SECRET_ACCESS_KEY = os.environ.get('R2_SECRET_ACCESS_KEY', os.environ.get('AWS_SECRET_ACCESS_KEY', ''))
AWS_STORAGE_BUCKET_NAME = os.environ.get('R2_BUCKET_NAME', os.environ.get('AWS_STORAGE_BUCKET_NAME', ''))
AWS_S3_REGION_NAME = os.environ.get('R2_REGION_NAME', os.environ.get('AWS_S3_REGION_NAME', 'auto'))
R2_ACCOUNT_ID = os.environ.get('R2_ACCOUNT_ID', '')

if STORAGE_PROVIDER == 'r2' and R2_ACCOUNT_ID:
    if "r2.cloudflarestorage.com" in R2_ACCOUNT_ID:
        # Usuário pode ter colado a URL inteira no R2_ACCOUNT_ID
        if R2_ACCOUNT_ID.startswith("http"):
            AWS_S3_ENDPOINT_URL = R2_ACCOUNT_ID
        else:
            AWS_S3_ENDPOINT_URL = f"https://{R2_ACCOUNT_ID}"
    else:
        AWS_S3_ENDPOINT_URL = f"https://{R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
else:
    AWS_S3_ENDPOINT_URL = os.environ.get('AWS_S3_ENDPOINT_URL', None)

AWS_S3_SIGNATURE_VERSION = os.environ.get('AWS_S3_SIGNATURE_VERSION', 's3v4')
AWS_S3_ADDRESSING_STYLE = os.environ.get('AWS_S3_ADDRESSING_STYLE', 'virtual')
AWS_QUERYSTRING_EXPIRE = int(os.environ.get('AWS_QUERYSTRING_EXPIRE', 900)) # 15 minutos

if IS_PRODUCTION and STORAGE_PROVIDER == 'r2':
    if not all([AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_STORAGE_BUCKET_NAME, AWS_S3_ENDPOINT_URL]):
        raise ValueError("Configuração de Cloudflare R2 incompleta no ambiente de produção.")
