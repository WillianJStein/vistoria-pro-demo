import base64
import boto3
from django.conf import settings

def get_s3_client():
    """Retorna um client S3 do boto3 utilizando as configurações do Django."""
    return boto3.client(
        's3',
        aws_access_key_id=settings.AWS_ACCESS_KEY_ID,
        aws_secret_access_key=settings.AWS_SECRET_ACCESS_KEY,
        region_name=settings.AWS_S3_REGION_NAME,
        endpoint_url=settings.AWS_S3_ENDPOINT_URL,
        config=boto3.session.Config(
            signature_version=settings.AWS_S3_SIGNATURE_VERSION,
            s3={'addressing_style': settings.AWS_S3_ADDRESSING_STYLE}
        )
    )

def get_photo_bytes(photo):
    """
    Adapter universal para leitura de bytes de fotos.
    Se a foto possuir `storage_key`, tenta obter do provedor em nuvem.
    Caso contrário, decodifica do campo `url` que contém a string Base64 legada.
    """
    if photo.storage_key:
        return _get_cloud_bytes(photo.storage_provider or settings.STORAGE_PROVIDER, photo.storage_key)
    elif photo.url:
        base64_data = photo.url
        if ',' in base64_data:
            base64_data = base64_data.split(',')[1]
        return base64.b64decode(base64_data)
    else:
        raise ValueError("Foto não possui storage_key nem url (legacy base64).")

def _get_cloud_bytes(provider, key, max_retries=1):
    """
    Realiza o download em memória da imagem armazenada no Cloud Storage com retry controlado.
    """
    if provider in ['s3', 'r2']:
        client = get_s3_client()
        last_error = None
        for attempt in range(max_retries + 1):
            try:
                response = client.get_object(Bucket=settings.AWS_STORAGE_BUCKET_NAME, Key=key)
                return response['Body'].read()
            except Exception as e:
                last_error = e
                if attempt < max_retries:
                    import time
                    time.sleep(0.3)
                    continue
                raise last_error
    else:
        raise ValueError(f"Storage provider '{provider}' desconhecido.")

def verify_cloud_object(provider, key):
    """
    Verifica a existência e obtém metadados (como ContentLength e ContentType)
    do objeto no Cloud Storage usando um request HEAD.
    Retorna um dicionário com os metadados. Lança exceção se não existir.
    """
    if provider == 's3' or provider == 'r2':
        client = get_s3_client()
        response = client.head_object(Bucket=settings.AWS_STORAGE_BUCKET_NAME, Key=key)
        return {
            'content_length': response.get('ContentLength'),
            'content_type': response.get('ContentType')
        }
    else:
        raise ValueError(f"Storage provider '{provider}' desconhecido.")

def delete_cloud_object(provider, key):
    """
    Remove fisicamente o objeto do Cloud Storage.
    Deve ser chamado apenas por rotinas de limpeza seguras ou background jobs.
    """
    if not key:
        return
        
    if provider == 's3' or provider == 'r2':
        client = get_s3_client()
        client.delete_object(Bucket=settings.AWS_STORAGE_BUCKET_NAME, Key=key)
    else:
        raise ValueError(f"Storage provider '{provider}' desconhecido.")

def generate_presigned_get(storage_key, expires=None):
    """
    Gera uma URL temporária (GET) para acessar a foto diretamente no bucket.
    O acesso direto ao bucket deve estar bloqueado; a assinatura libera o recurso.
    """
    if not expires:
        expires = settings.AWS_QUERYSTRING_EXPIRE

    client = get_s3_client()
    url = client.generate_presigned_url(
        ClientMethod='get_object',
        Params={
            'Bucket': settings.AWS_STORAGE_BUCKET_NAME,
            'Key': storage_key
        },
        ExpiresIn=expires
    )
    return url

def generate_presigned_put(storage_key, mime_type, expires=None):
    """
    Gera uma intenção de upload (PUT) assinada para o bucket configurado.
    """
    if not expires:
        expires = settings.AWS_QUERYSTRING_EXPIRE

    client = get_s3_client()
    
    url = client.generate_presigned_url(
        ClientMethod='put_object',
        Params={
            'Bucket': settings.AWS_STORAGE_BUCKET_NAME,
            'Key': storage_key,
            'ContentType': mime_type
        },
        ExpiresIn=expires
    )
    
    return url
