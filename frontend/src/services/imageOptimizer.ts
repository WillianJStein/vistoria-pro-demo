/**
 * Utilitário de conversão e otimização de imagens para análise por IA e upload.
 */

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Converte qualquer formato de imagem suportado (URL blob:, URL remota http(s),
 * ou Base64 puro) em um Data URL Base64 válido (data:image/...;base64,...).
 */
export async function resolveImageToBase64(input: string): Promise<string> {
  if (!input || typeof input !== 'string') {
    throw new Error('Nenhuma imagem fornecida para análise.');
  }

  const trimmed = input.trim();

  // 1. Já é Data URL Base64
  if (trimmed.startsWith('data:image/')) {
    const mimeMatch = trimmed.match(/^data:(image\/[a-zA-Z0-9.+_-]+);base64,/);
    if (mimeMatch) {
      const mime = mimeMatch[1].toLowerCase();
      if (!ALLOWED_MIME_TYPES.includes(mime)) {
        throw new Error(`Formato de imagem não suportado (${mime}). Apenas JPEG, PNG e WebP são aceitos.`);
      }
      return trimmed;
    }
    throw new Error('Formato de imagem inválido (base64 malformado).');
  }

  // 2. URL local 'blob:'
  if (trimmed.startsWith('blob:')) {
    const response = await fetch(trimmed);
    if (!response.ok) {
      throw new Error(`Falha ao ler blob da imagem local: HTTP ${response.status}`);
    }
    const blob = await response.blob();
    if (blob.type && !ALLOWED_MIME_TYPES.includes(blob.type.toLowerCase())) {
      throw new Error(`Formato de imagem não suportado (${blob.type}). Apenas JPEG, PNG e WebP são aceitos.`);
    }
    return blobToDataUrl(blob);
  }

  // 3. URL remota 'http://' ou 'https://'
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    const response = await fetch(trimmed);
    if (!response.ok) {
      throw new Error(`Falha ao obter imagem remota: HTTP ${response.status}`);
    }
    const blob = await response.blob();
    if (blob.type && !ALLOWED_MIME_TYPES.includes(blob.type.toLowerCase())) {
      throw new Error(`Formato de imagem não suportado (${blob.type}). Apenas JPEG, PNG e WebP são aceitos.`);
    }
    return blobToDataUrl(blob);
  }

  // 4. Base64 sem prefixo data:
  // Detecta se é Base64 alfanumérico padrão
  if (/^[A-Za-z0-9+/=]+$/.test(trimmed) && trimmed.length > 20) {
    let mime = 'image/jpeg';
    if (trimmed.startsWith('iVBORw')) mime = 'image/png';
    else if (trimmed.startsWith('UklGR')) mime = 'image/webp';
    return `data:${mime};base64,${trimmed}`;
  }

  throw new Error('Formato de imagem inválido (base64 malformado ou URL inacessível).');
}

/**
 * Auxiliar para converter Blob em Data URL via FileReader
 */
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Falha ao decodificar blob da imagem.'));
      }
    };
    reader.onerror = () => reject(new Error('Erro de leitura do blob da imagem.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Redimensiona e comprime uma imagem no cliente para acelerar
 * a transmissão e economizar custos de tokens da IA sem perder detalhes de danos imobiliários.
 */
export const optimizeImage = async (
  imageInput: string,
  maxWidth = 1600,
  maxHeight = 1600,
  quality = 0.8
): Promise<string> => {
  // Garante que a entrada seja um Data URL Base64 válido
  const dataUrl = await resolveImageToBase64(imageInput);

  return new Promise((resolve) => {
    if (typeof Image === 'undefined' || typeof document === 'undefined') {
      return resolve(dataUrl);
    }

    let finished = false;
    const finish = (result: string) => {
      if (!finished) {
        finished = true;
        resolve(result);
      }
    };

    // Em ambientes de teste jsdom, imagens não carregam naturalmente via decodificador nativo
    const isJsdom = typeof navigator !== 'undefined' && (/jsdom/i.test(navigator.userAgent) || !navigator.userAgent);
    const timeoutMs = isJsdom ? 150 : 15000; // 15 segundos para celulares reais com fotos de alta resolução

    const timeout = setTimeout(() => {
      finish(dataUrl);
    }, timeoutMs);

    const img = new Image();
    // NÃO definir img.crossOrigin para data: URLs (evita falhas de segurança/CORS no Safari/WebKit móvel)

    img.onload = () => {
      clearTimeout(timeout);
      try {
        const canvas = document.createElement('canvas');
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;

        if (width === 0 || height === 0) {
          return finish(dataUrl);
        }

        // Mantém a proporção limitando ao maxWidth/maxHeight
        if (width > height) {
          if (width > maxWidth) {
            height = Math.round(height * (maxWidth / width));
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round(width * (maxHeight / height));
            height = maxHeight;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { alpha: false });

        if (!ctx) {
          return finish(dataUrl);
        }

        // Fundo branco caso a imagem original tivesse transparência
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        // Tenta exportar como WebP com qualidade balanceada (0.8)
        let compressed = canvas.toDataURL('image/webp', quality);

        // Safari fallback: se o navegador retornar PNG (WebKit antigo/Safari não suportava toDataURL WebP),
        // fallback para JPEG que comprime com perdas eficientemente sem estourar o limite de 4MB
        if (!compressed || compressed.startsWith('data:image/png')) {
          compressed = canvas.toDataURL('image/jpeg', quality);
        }

        // Se ainda assim o Base64 for muito pesado (> 3.5MB), re-comprime com qualidade 0.65
        const MAX_OPTIMIZED_CHARS = 3.5 * 1024 * 1024;
        if (compressed && compressed.length > MAX_OPTIMIZED_CHARS) {
          compressed = canvas.toDataURL('image/jpeg', 0.65);
        }

        if (compressed && compressed.startsWith('data:image/')) {
          finish(compressed);
        } else {
          finish(dataUrl);
        }
      } catch (e) {
        console.warn('Erro na compressão no canvas, mantendo original:', e);
        finish(dataUrl);
      }
    };

    img.onerror = () => {
      clearTimeout(timeout);
      console.warn('Erro ao carregar a imagem para o canvas, mantendo original.');
      finish(dataUrl);
    };

    img.src = dataUrl;
  });
};
