import base64
from io import BytesIO
from PIL import Image

class PayloadTooLargeError(ValueError):
    pass

def validate_base64_image(b64_str, max_bytes=8*1024*1024, max_dims=(4096, 4096)):
    if not b64_str:
        raise ValueError("Imagem não fornecida.")
        
    if len(b64_str) > 12 * 1024 * 1024:
        raise PayloadTooLargeError("Payload de imagem excede o limite permitido.")
        
    try:
        b_data = base64.b64decode(b64_str, validate=True)
    except Exception:
        raise ValueError("Formato de imagem inválido (base64 malformado).")
        
    if len(b_data) > max_bytes:
        raise PayloadTooLargeError("Tamanho da imagem excede o limite permitido após decodificação.")
        
    try:
        img = Image.open(BytesIO(b_data))
        img.verify()
    except Exception:
        raise ValueError("Conteúdo da imagem inválido ou corrompido.")
        
    if img.format not in ['JPEG', 'PNG', 'WEBP', 'GIF']:
        raise ValueError("Formato de imagem não suportado. Apenas JPEG, PNG, WEBP e GIF são aceitos.")
        
    if img.width > max_dims[0] or img.height > max_dims[1]:
        raise ValueError(f"Dimensões da imagem excedem o limite de {max_dims[0]}x{max_dims[1]}.")
        
    pixels = img.width * img.height
    if pixels > 4096 * 4096:
        raise ValueError("Imagem muito densa (risco de decompression bomb).")
        
    return b_data
