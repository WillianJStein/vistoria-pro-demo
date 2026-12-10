import { InspectionPhoto, PhotoUploadStatus } from '../types';
import { fetchWithAuth } from './apiClient';
import { normalizeImageForUpload, IMAGE_PROCESSING_VERSION } from '../utils/imageNormalization';

export interface UploadIntentResponse {
  upload_url: string;
  storage_key: string;
  photo_id: string;
  draft_inspection_id: string;
  expires_at: string;
}

/**
 * Rastreia uploads em andamento por photo_id para evitar duplicação
 * por double-click ou re-renderização de componentes.
 */
export const activeUploads = new Map<string, Promise<InspectionPhoto>>();

export function clearActiveUploads() {
  activeUploads.clear();
}

let networkOnlineOverride: boolean | null = null;

export function setNetworkOnlineForTesting(val: boolean | null) {
  networkOnlineOverride = val;
}

/**
 * Extrai extensão limpa a partir do MIME ou do nome do arquivo
 */
export function getPhotoExtension(mimeType?: string | null, filename?: string): string {
  if (mimeType) {
    const cleanMime = mimeType.toLowerCase();
    if (cleanMime.includes('jpeg') || cleanMime.includes('jpg')) return 'jpeg';
    if (cleanMime.includes('png')) return 'png';
    if (cleanMime.includes('webp')) return 'webp';
  }
  if (filename && filename.includes('.')) {
    const ext = filename.split('.').pop()?.toLowerCase();
    if (ext && ['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
      return ext === 'jpg' ? 'jpeg' : ext;
    }
  }
  return 'jpeg';
}

/**
 * Lê largura e altura da imagem de forma assíncrona com timeout de segurança para jsdom
 */
export function getImageDimensions(file: File | Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
      resolve({ width: 0, height: 0 });
      return;
    }
    try {
      const img = new Image();
      const objectUrl = URL.createObjectURL(file);
      let finished = false;

      const finish = (w: number, h: number) => {
        if (!finished) {
          finished = true;
          try { URL.revokeObjectURL(objectUrl); } catch {}
          resolve({ width: w, height: h });
        }
      };

      img.onload = () => finish(img.naturalWidth || 0, img.naturalHeight || 0);
      img.onerror = () => finish(0, 0);
      // Timeout de segurança caso jsdom não dispare eventos de imagem
      setTimeout(() => finish(0, 0), 200);
      img.src = objectUrl;
    } catch {
      resolve({ width: 0, height: 0 });
    }
  });
}

/**
 * Converte File/Blob para Base64 DataURL (usado apenas para preview visual local e persistência no IndexedDB)
 */
export function fileToDataUrl(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve((e.target?.result as string) || '');
    reader.onerror = (err) => reject(err);
    reader.readAsDataURL(file);
  });
}

/**
 * Converte DataURL Base64 para Blob binário (usado em retry caso o arquivo File original tenha sido descarregado)
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mime = parts[0].match(/:(.*?);/)?.[1] || 'image/jpeg';
  const binary = atob(parts[1] || '');
  const array = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    array[i] = binary.charCodeAt(i);
  }
  return new Blob([array], { type: mime });
}

/**
 * Cria o objeto local da Foto com status PENDING e preservação dos metadados
 */
export async function createLocalPhoto(file: File | Blob, draftInspectionId: string): Promise<InspectionPhoto> {
  const photoId = crypto.randomUUID();

  // Fase 2: Normalização canônica determinística
  const normalized = await normalizeImageForUpload(file);
  
  // Preview local usando Object URL (evita Base64 gigante na memória)
  const previewUrl = URL.createObjectURL(normalized.blob);
  
  const normalizedFile = new File([normalized.blob], `${photoId}.${normalized.extension}`, { type: normalized.mimeType });

  return {
    id: photoId,
    url: previewUrl, // Preview local imediato e leve
    description: '',
    isUploaded: false,
    draft_inspection_id: draftInspectionId,
    storage_key: null,
    mime_type: normalized.mimeType,
    file_size: normalized.size,
    width: normalized.width,
    height: normalized.height,
    upload_status: 'PENDING',
    localFile: normalizedFile,
    content_hash: normalized.hash,
    image_processing_version: IMAGE_PROCESSING_VERSION
  };
}

/**
 * Libera a memória do Object URL gerado para preview local
 */
export function revokePhotoUrl(url: string | null | undefined): void {
  if (url && url.startsWith('blob:')) {
    URL.revokeObjectURL(url);
  }
}

/**
 * Solicita uma intenção de upload ao Backend Django (/api/photos/upload-intent/)
 */
export async function requestUploadIntent(
  draftInspectionId: string,
  photoId: string,
  mimeType: string,
  fileSize: number,
  extension: string,
  contentHash?: string | null,
  imageProcessingVersion?: string | null,
  itemId?: string | null
): Promise<UploadIntentResponse> {
  const response = await fetchWithAuth('/api/photos/upload-intent/', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      draft_inspection_id: draftInspectionId,
      photo_id: photoId,
      mime_type: mimeType,
      file_size: fileSize,
      extension: extension,
      content_hash: contentHash,
      image_processing_version: imageProcessingVersion,
      ...(itemId && { item_id: itemId })
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || errorData.detail || `Falha na intenção de upload (${response.status})`);
  }

  return response.json();
}

/**
 * Envia o arquivo diretamente ao S3 utilizando Presigned PUT
 */
export async function uploadFileToS3(
  uploadUrl: string,
  file: File | Blob,
  mimeType: string = 'image/jpeg'
): Promise<void> {
  const response = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': mimeType,
    },
    body: file,
  });

  // S3 responde com 200 OK ou 204 No Content em caso de sucesso
  if (!response.ok && response.status !== 200 && response.status !== 204) {
    const text = await response.text().catch(() => '');
    throw new Error(`Upload S3 rejeitado: HTTP ${response.status} ${text}`);
  }
}

/**
 * Verifica se a aplicação está online no momento
 */
export function isNetworkOnline(): boolean {
  if (networkOnlineOverride !== null) {
    return networkOnlineOverride;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

/**
 * Executa o fluxo completo de upload para uma foto:
 * 1. Verifica rede (se offline -> mantém PENDING)
 * 2. Previne duplicatas de upload em trânsito (reutiliza a mesma Promise)
 * 3. Solicita upload-intent
 * 4. Faz upload direto no S3 via PUT
 * 5. Atualiza estado para COMPLETED com storage_key ou FAILED
 */
export function uploadPhotoWorkflow(
  photo: InspectionPhoto,
  fileOverride?: File | Blob,
  itemId?: string | null
): Promise<InspectionPhoto> {
  // Se estiver offline: não chama upload-intent nem tenta S3 repetidamente
  if (!isNetworkOnline()) {
    return Promise.resolve({
      ...photo,
      upload_status: 'PENDING',
      isUploaded: false
    });
  }

  // Se a foto não possui draft_inspection_id válido, não solicita upload-intent no backend
  // para evitar erro 404 e falsos alertas de falha antes da vistoria ser persistida
  if (!photo.draft_inspection_id) {
    return Promise.resolve({
      ...photo,
      upload_status: 'PENDING',
      isUploaded: false
    });
  }

  // Se já há um upload rodando para este mesmo photo.id, reutiliza a Promise síncrona
  if (activeUploads.has(photo.id)) {
    return activeUploads.get(photo.id)!;
  }

  const uploadPromise = (async (): Promise<InspectionPhoto> => {
    try {
      let file: File | Blob | null = fileOverride || photo.localFile || null;
      if (!file && photo.url) {
        if (photo.url.startsWith('data:')) {
          file = dataUrlToBlob(photo.url);
        } else if (photo.url.startsWith('blob:')) {
          try {
            const blobRes = await fetch(photo.url);
            if (blobRes.ok) {
              file = await blobRes.blob();
            }
          } catch (e) {
            console.warn('Falha ao obter blob a partir de photo.url:', e);
          }
        }
      }

      if (!file) {
        throw new Error('Arquivo de imagem indisponível para upload');
      }

      const mimeType = photo.mime_type || file.type || 'image/jpeg';
      const fileSize = photo.file_size || file.size;
      const extension = getPhotoExtension(mimeType);
      const draftId = photo.draft_inspection_id;

      // 1. Obter Presigned PUT da API
      const intent = await requestUploadIntent(
        draftId,
        photo.id,
        mimeType,
        fileSize,
        extension,
        photo.content_hash,
        photo.image_processing_version,
        itemId
      );

      // 2. Upload direto no S3 via PUT
      await uploadFileToS3(intent.upload_url, file, mimeType);

      // 3. Sucesso -> COMPLETED
      return {
        ...photo,
        draft_inspection_id: draftId,
        storage_key: intent.storage_key,
        upload_status: 'COMPLETED',
        isUploaded: true
      };
    } catch (err: any) {
      console.error(`[Photo Upload Error] Foto ${photo.id}:`, err);
      return {
        ...photo,
        upload_status: 'FAILED',
        isUploaded: false
      };
    } finally {
      activeUploads.delete(photo.id);
    }
  })();

  activeUploads.set(photo.id, uploadPromise);
  return uploadPromise;
}
