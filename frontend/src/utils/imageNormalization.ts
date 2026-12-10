/**
 * Image Normalization V1
 * Processa a imagem no frontend de forma determinística antes do upload.
 */

export const IMAGE_PROCESSING_VERSION = "v1";

const MAX_FILE_SIZE_BYTES = 40 * 1024 * 1024; // 40 MB
const MAX_IMAGE_MEGAPIXELS = 40 * 1000 * 1000; // 40 MP
const MAX_DIMENSION = 2560; // 2560px
const JPEG_QUALITY = 0.84;

export interface NormalizedImageResult {
  blob: Blob;
  hash: string;
  width: number;
  height: number;
  size: number;
  mimeType: string;
  extension: string;
}

export async function calculateSHA256(blob: Blob): Promise<string> {
  const arrayBuffer = await blob.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

// Leitura manual leve do EXIF para garantir determinismo de orientação
function getOrientation(file: File | Blob): Promise<number> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const view = new DataView(e.target?.result as ArrayBuffer);
      if (view.byteLength < 2 || view.getUint16(0, false) !== 0xFFD8) return resolve(1);
      
      const length = view.byteLength;
      let offset = 2;
      
      while (offset < length) {
        if (offset + 4 > length) return resolve(1);
        const marker = view.getUint16(offset, false);
        offset += 2;
        
        if (marker === 0xFFE1) {
          if (offset + 8 > length || view.getUint32(offset += 2, false) !== 0x45786966) return resolve(1);
          const little = view.getUint16(offset += 6, false) === 0x4949;
          offset += view.getUint32(offset + 4, little);
          if (offset + 2 > length) return resolve(1);
          const tags = view.getUint16(offset, little);
          offset += 2;
          
          for (let i = 0; i < tags; i++) {
            if (offset + (i * 12) + 10 > length) break;
            if (view.getUint16(offset + (i * 12), little) === 0x0112) {
              return resolve(view.getUint16(offset + (i * 12) + 8, little));
            }
          }
          return resolve(1);
        } else if ((marker & 0xFF00) !== 0xFF00) {
          break;
        } else {
          offset += view.getUint16(offset, false);
        }
      }
      return resolve(1);
    };
    reader.onerror = () => resolve(1);
    reader.readAsArrayBuffer(file.slice(0, 64 * 1024));
  });
}

export async function normalizeImageForUpload(file: File | Blob): Promise<NormalizedImageResult> {
  if (file.type === 'image/gif') {
    throw new Error('Formato GIF não é permitido. Apenas JPEG, PNG e WebP.');
  }

  // 1. Initial Validation: Size
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error(`Imagem excede o limite máximo de ${MAX_FILE_SIZE_BYTES / (1024 * 1024)}MB.`);
  }

  // Obter orientação EXIF (1 a 8)
  const orientation = await getOrientation(file);

  // Load image to get dimensions and draw to canvas
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    if (typeof URL === 'undefined' || !URL.createObjectURL) {
      return reject(new Error("URL.createObjectURL não suportado no ambiente atual."));
    }

    const url = URL.createObjectURL(file);
    const image = new Image();
    let finished = false;

    const finish = (result: HTMLImageElement | Error) => {
      if (finished) return;
      finished = true;
      try { URL.revokeObjectURL(url); } catch {}
      if (result instanceof Error) reject(result);
      else resolve(result);
    };

    image.onload = () => finish(image);
    image.onerror = () => finish(new Error("Falha ao carregar a imagem."));
    
    image.src = url;
  });

  let originalWidth = img.naturalWidth || img.width;
  let originalHeight = img.naturalHeight || img.height;

  

  // 2. Initial Validation: Megapixels
  const totalPixels = originalWidth * originalHeight;
  if (totalPixels > MAX_IMAGE_MEGAPIXELS) {
    throw new Error(`Imagem excede o limite máximo de resolução (40 Megapixels).`);
  }

  // 3. Normalization: Dimensions (Max 2560px)
  let targetWidth = originalWidth;
  let targetHeight = originalHeight;

  if (targetWidth > MAX_DIMENSION || targetHeight > MAX_DIMENSION) {
    const ratio = Math.min(MAX_DIMENSION / targetWidth, MAX_DIMENSION / targetHeight);
    targetWidth = Math.round(targetWidth * ratio);
    targetHeight = Math.round(targetHeight * ratio);
  }

  // Se a orientação for 5, 6, 7 ou 8, as dimensões finais do canvas são invertidas
  const isSwapped = orientation >= 5 && orientation <= 8;
  const canvasWidth = isSwapped ? targetHeight : targetWidth;
  const canvasHeight = isSwapped ? targetWidth : targetHeight;

  // 4. Normalization: Canvas drawing (RGB + Strip EXIF + Rotation)
  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error("Não foi possível inicializar o canvas 2D.");
  }

  // Fill white background to ensure RGB (no transparency)
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  // Apply EXIF transformation
  ctx.save();
  if (orientation > 1) {
    ctx.translate(canvasWidth / 2, canvasHeight / 2);
    
    switch (orientation) {
      case 2: ctx.transform(-1, 0, 0, 1, 0, 0); break;
      case 3: ctx.transform(-1, 0, 0, -1, 0, 0); break;
      case 4: ctx.transform(1, 0, 0, -1, 0, 0); break;
      case 5: ctx.transform(0, 1, 1, 0, 0, 0); break;
      case 6: ctx.transform(0, 1, -1, 0, 0, 0); break;
      case 7: ctx.transform(0, -1, -1, 0, 0, 0); break;
      case 8: ctx.transform(0, -1, 1, 0, 0, 0); break;
    }
    
    // Desenha a imagem compensada pelo translate para o centro (0,0 atual)
    ctx.drawImage(img, -targetWidth / 2, -targetHeight / 2, targetWidth, targetHeight);
  } else {
    // Orientação normal (1)
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
  }
  ctx.restore();

  // 5. Export to JPEG (0.84 quality)
  const blob: Blob = await new Promise((resolve, reject) => {
    if (!canvas.toBlob) {
      return reject(new Error("Canvas toBlob não suportado."));
    }

    try {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error("Falha ao gerar o Blob da imagem."));
        },
        'image/jpeg',
        JPEG_QUALITY
      );
    } catch (err) {
      reject(err);
    }
  });

  // 6. SHA-256 of Canonical Image
  const hash = await calculateSHA256(blob);
  

  return {
    blob,
    hash,
    width: canvasWidth,
    height: canvasHeight,
    size: blob.size,
    mimeType: 'image/jpeg',
    extension: 'jpeg'
  };
}
