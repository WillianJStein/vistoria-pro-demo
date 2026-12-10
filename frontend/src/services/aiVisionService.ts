import { optimizeImage, resolveImageToBase64 } from './imageOptimizer';
import { fetchWithAuth } from './apiClient';

export class AIHttpError extends Error {
  statusCode?: number;
  retryAfterSeconds?: number;
  
  constructor(message: string, statusCode?: number, retryAfterSeconds?: number) {
    super(message);
    this.name = 'AIHttpError';
    this.statusCode = statusCode;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const parseErrorResponse = async (response: Response): Promise<AIHttpError> => {
  const statusCode = response.status;
  
  let retryAfterSeconds: number | undefined;
  const retryAfterHeader = response.headers.get('Retry-After');
  if (retryAfterHeader) {
    const parsed = parseInt(retryAfterHeader, 10);
    if (!isNaN(parsed)) {
      retryAfterSeconds = parsed;
    }
  }

  let errorMessage = `Erro ${statusCode}: Falha na requisição`;
  try {
    const errorData = await response.json();
    if (errorData.error) {
      errorMessage = errorData.error;
    } else if (errorData.detail) {
      errorMessage = errorData.detail;
    }
  } catch (e) {
    // If not json
  }
  
  // Custom message for 413
  if (statusCode === 413) {
    errorMessage = 'Esta imagem é muito grande para análise. Reduza o tamanho e tente novamente.';
  }

  return new AIHttpError(errorMessage, statusCode, retryAfterSeconds);
};

const validateImagePayload = (base64Image: string) => {
  // Conservative limit: 4MB of base64 per image allows a 2-image delta to fit well within Django's 10MB limit.
  // We use 4 * 1024 * 1024 chars which corresponds to roughly 3MB binary.
  const MAX_BASE64_LENGTH = 4 * 1024 * 1024; 
  if (base64Image && base64Image.length > MAX_BASE64_LENGTH) {
    throw new AIHttpError('Esta imagem é muito grande para análise. Reduza o tamanho e tente novamente.', 413);
  }
};

export interface AIAnalysisResult {
  item_detectado: string;
  material_aparente: string;
  anomalia_identificada: string;
  status_sugerido: 'Bom' | 'Regular' | 'Ruim' | 'Não Conforme' | 'N/A';
  legenda_curta: string;
  gravidade: 'baixa' | 'media' | 'alta';
}

export const analyzeImageWithAI = async (
  imageInput: string,
  options?: { inspectionId?: string; photoId?: string } | string
): Promise<AIAnalysisResult> => {
  if (!imageInput || typeof imageInput !== 'string') {
    throw new Error('Nenhuma imagem fornecida para análise.');
  }

  const base64DataUrl = await resolveImageToBase64(imageInput);
  const optimizedImage = await optimizeImage(base64DataUrl);
  validateImagePayload(optimizedImage);

  const mimeMatch = optimizedImage.match(/^data:(image\/[a-zA-Z0-9.+_-]+);base64,/);
  const detectedMime = mimeMatch ? mimeMatch[1] : 'image/jpeg';

  const payload: any = {
    image: optimizedImage,
    mime_type: detectedMime,
  };

  if (typeof options === 'string') {
    payload.inspection_id = options;
  } else if (options) {
    if (options.inspectionId) payload.inspection_id = options.inspectionId;
    if (options.photoId) payload.photo_id = options.photoId;
  }

  const response = await fetchWithAuth(`/api/ai/analyze-image/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const result: AIAnalysisResult = await response.json();
  return result;
};

export interface AIDeltaAnalysisResult {
  comparacao_possivel: boolean;
  classificacao_comparativa: 'sem_alteracao_relevante' | 'preexistente_sem_alteracao' | 'novo' | 'agravamento' | 'indeterminado';
  desgaste_natural: 'sim' | 'nao' | 'indeterminado';
  descricao_comparativa: string;
  observacao_para_revisao_humana: string;
  requires_human_review?: boolean;
  ai_evidence_insufficient?: boolean;
  raw_response?: {
    _fallback_info?: {
      fallback_used: boolean;
      fallback_reason?: string;
      model_used?: string;
    };
  };
}

export interface AIDeltaContext {
  item_detectado_entrada: string;
  material_aparente_entrada: string;
  status_entrada_confirmado: string;
  anomalia_identificada_entrada: string;
  tempo_locacao_meses: number;
}

export const analyzeDeltaWithAI = async (
  base64ImageEntrada: string,
  base64ImageSaida: string,
  context: AIDeltaContext
): Promise<AIDeltaAnalysisResult> => {
  const optimizedEntrada = await optimizeImage(base64ImageEntrada);
  const optimizedSaida = await optimizeImage(base64ImageSaida);

  validateImagePayload(optimizedEntrada);
  validateImagePayload(optimizedSaida);

  const mimeMatch = optimizedSaida.match(/^data:(image\/[a-zA-Z0-9.+_-]+);base64,/);
  const detectedMime = mimeMatch ? mimeMatch[1] : 'image/jpeg';

  const response = await fetchWithAuth(`/api/ai/analyze-delta/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      image_entrada: optimizedEntrada,
      image_saida: optimizedSaida,
      context,
      mime_type: detectedMime,
    }),
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const result: AIDeltaAnalysisResult = await response.json();
  return result;
};

export interface AIAnalyzeExitPhotoResult {
  individual: {
    status: 'completed' | 'processing' | 'failed';
    job_id: string;
    result?: AIAnalysisResult | null;
    error?: string | null;
  };
  delta: {
    status: 'completed' | 'processing' | 'failed' | 'not_applicable';
    job_id?: string;
    result?: AIDeltaAnalysisResult | null;
    error?: string | null;
  };
  photo: any;
  pairing_status: string;
  match_count: number;
  ai_evidence_insufficient: boolean;
  item_status: string | null;
  reused_existing: boolean;
  ambiguity_warning?: string;
  status: number;
}

export const analyzeExitPhoto = async (
  exitItemId: string | number,
  photoId: string,
  viewKey: string,
  mimeType: string,
  description?: string,
  reanalyze?: boolean
): Promise<AIAnalyzeExitPhotoResult> => {
  const response = await fetchWithAuth(`/api/ai/analyze-exit-photo/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      exit_item_id: exitItemId,
      photo_id: photoId,
      view_key: viewKey,
      mime_type: mimeType,
      description,
      reanalyze
    }),
  });

  if (!response.ok && response.status !== 207 && response.status !== 202) {
    throw await parseErrorResponse(response);
  }

  const result: AIAnalyzeExitPhotoResult = await response.json();
  result.status = response.status;
  return result;
};

export interface AIJobStatusResult {
  job_id: string;
  status: 'processing' | 'completed' | 'failed';
  job_type: 'individual' | 'delta';
  result?: any;
  message?: string;
  error_category?: string;
}

export const checkJobStatus = async (jobId: string): Promise<AIJobStatusResult> => {
  const response = await fetchWithAuth(`/api/ai/jobs/${jobId}/`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
    }
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return await response.json();
};
