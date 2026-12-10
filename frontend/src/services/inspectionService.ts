import { InspectionReport, InspectionPhoto, InspectionListItem } from '../types';
import { fetchWithAuth } from './apiClient';

/**
 * Extrai de forma segura mensagens de erro aninhadas do Django REST Framework (DRF),
 * sem vazar tokens, credenciais ou detalhes internos do servidor.
 */
export function extractDRFErrorMessage(data: unknown, fallback = 'Falha ao salvar no servidor.'): string {
  if (!data) return fallback;

  // Se já for uma string simples
  if (typeof data === 'string') {
    const clean = data.trim();
    if (!clean || clean.length > 300) return fallback;
    // Sanitiza contra dados sensíveis e paths internos
    if (/token|password|secret|bearer|key=|\/home\/|\/Users\/|[a-zA-Z]:\\|traceback/i.test(clean)) {
      return fallback;
    }
    return clean;
  }

  // Lista de mensagens ou lista de objetos aninhados
  if (Array.isArray(data)) {
    const messages = data
      .map(item => extractDRFErrorMessage(item, ''))
      .filter(Boolean);
    return messages.length > 0 ? messages.join('; ') : fallback;
  }

  // Objeto de erros do DRF
  if (typeof data === 'object') {
    const obj = data as Record<string, unknown>;

    // Padrões comuns de resposta direta do DRF
    if (typeof obj.detail === 'string') {
      return extractDRFErrorMessage(obj.detail, fallback);
    }
    if (typeof obj.error === 'string') {
      return extractDRFErrorMessage(obj.error, fallback);
    }
    if (typeof obj.message === 'string') {
      return extractDRFErrorMessage(obj.message, fallback);
    }

    const messages: string[] = [];

    for (const [key, value] of Object.entries(obj)) {
      // Ignora campos potencialmente sensíveis
      if (/token|secret|password|authorization|credential/i.test(key)) continue;

      if (typeof value === 'string') {
        const msg = extractDRFErrorMessage(value, '');
        if (msg) messages.push(key === 'non_field_errors' ? msg : `${key}: ${msg}`);
      } else if (Array.isArray(value)) {
        const subMessages = value
          .map(v => extractDRFErrorMessage(v, ''))
          .filter(Boolean);
        if (subMessages.length > 0) {
          messages.push(key === 'non_field_errors' ? subMessages.join('; ') : `${key}: ${subMessages.join(', ')}`);
        }
      } else if (value && typeof value === 'object') {
        const subMessage = extractDRFErrorMessage(value, '');
        if (subMessage) {
          messages.push(subMessage);
        }
      }
    }

    if (messages.length > 0) {
      const result = messages.join('; ');
      return result.length > 400 ? `${result.substring(0, 397)}...` : result;
    }
  }

  return fallback;
}

/**
 * Converte o formato camelCase do Frontend (React) para o snake_case do Backend (Django).
 * Garante que:
 * - Fotos Cloud (upload_status === 'COMPLETED' com storage_key) NÃO enviam Base64 nem url.
 * - Fotos Legadas (Base64 histórico) continuam enviando url sem quebrar compatibilidade.
 * - UUIDs estáveis de sections, items e photos são preservados para o Upsert Incremental.
 */
export function mapReportToBackend(report: InspectionReport) {
  return {
    // metadata
    type: report.type,
    company_name: report.companyName,
    property_zip: report.propertyZip,
    property_address: report.propertyAddress,
    property_number: report.propertyNumber,
    property_complement: report.propertyComplement,
    property_neighborhood: report.propertyNeighborhood,
    property_city: report.propertyCity,
    property_state: report.propertyState,
    development_name: report.developmentName,
    development_info: report.developmentInfo,
    inspector_name: report.inspectorName,
    client_name: report.clientName,
    landlord_name: report.landlordName,
    tenant_name: report.tenantName,
    date: report.date,
    overall_conservation_state: report.overallConservationState,
    contestation_days: report.contestationDays,
    
    // relationships
    sections: (report.sections || []).map(s => ({
      ...(s.id && { id: s.id }),
      name: s.name,
      items: (s.items || []).map(i => ({
        ...(i.id && { id: i.id }),
        name: i.name,
        status: i.status,
        description: i.description,
        ...(i.aiSuggestedStatus && { ai_suggested_status: i.aiSuggestedStatus }),
        ...(i.aiSuggestedDescription && { ai_suggested_description: i.aiSuggestedDescription }),
        photos: (i.photos || []).map(p => {
          // FOTO CLOUD: upload S3 concluído com sucesso
          if (p.storage_key && p.upload_status === 'COMPLETED') {
            return {
              id: p.id,
              storage_key: p.storage_key,
              mime_type: p.mime_type || null,
              file_size: p.file_size || null,
              width: p.width || null,
              height: p.height || null,
              description: p.description || '',
              view_key: p.view_key || null,
              analysis_status: p.analysis_status || 'nao_analisada'
              // NÃO envia url (nem Base64) ao Django
            };
          }
          
          // FOTO LEGADA: Base64 antigo preservado até migração futura
          return {
            id: p.id,
            url: p.url,
            description: p.description || '',
            view_key: p.view_key || null,
            analysis_status: p.analysis_status || 'nao_analisada'
          };
        })
      }))
    })),
    
    general_comments: (report.generalComments || []).map(c => ({
      ...(c.id && { id: c.id }),
      title: c.title,
      points: (c.points || []).map(p => ({
        text: typeof p === 'string' ? p : ((p as any)?.text || '')
      }))
    })),
    
    furniture_inventory: (report.furnitureInventory || []).map(f => ({
      ...(f.id && { id: f.id }),
      description: f.description,
      quantity: f.quantity,
      status: f.status,
      observations: f.observations
    })),
    
    witnesses: (report.witnesses || []).filter(w => w.name && w.name.trim() !== '').map(w => ({
      ...(w.id && { id: w.id }),
      name: w.name,
      cpf: w.cpf,
      rg: w.rg
    }))
  };
}

/**
 * Converte o formato snake_case do Backend (Django) para o formato camelCase do Frontend (React).
 * Preserva o status de análise de fotos (analysis_status), sugestões de IA e metadados.
 */
export function mapBackendToReport(data: any): InspectionReport {
  return {
    id: data.id,
    backendId: data.id,
    inspectionCode: data.inspection_code,
    status: data.status,
    type: data.type || 'entrada',
    linkedEntryInspectionId: data.linked_entry_inspection,
    companyName: data.company_name || '',
    propertyZip: data.property_zip || '',
    propertyAddress: data.property_address || '',
    propertyNumber: data.property_number || '',
    propertyComplement: data.property_complement || '',
    propertyNeighborhood: data.property_neighborhood || '',
    propertyCity: data.property_city || '',
    propertyState: data.property_state || '',
    developmentName: data.development_name || '',
    developmentInfo: data.development_info || '',
    inspectorName: data.inspector_name || '',
    clientName: data.client_name || '',
    landlordName: data.landlord_name || '',
    tenantName: data.tenant_name || '',
    date: data.date || new Date().toISOString().split('T')[0],
    overallConservationState: data.overall_conservation_state || 'Bom',
    companyLogo: data.company_logo || undefined,
    contestationDays: data.contestation_days ?? 15,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
    generalComments: (data.general_comments || []).map((c: any) => ({
      id: c.id,
      title: c.title || '',
      points: (c.points || []).map((p: any) => typeof p === 'string' ? p : p.text || '')
    })),
    furnitureInventory: (data.furniture_inventory || []).map((f: any) => ({
      id: f.id,
      description: f.description || '',
      quantity: f.quantity || '',
      status: f.status || 'Bom',
      observations: f.observations || ''
    })),
    witnesses: (data.witnesses || []).map((w: any) => ({
      id: w.id,
      name: w.name || '',
      cpf: w.cpf || '',
      rg: w.rg || ''
    })),
    sections: (data.sections || []).map((s: any) => ({
      id: s.id,
      name: s.name,
      items: (s.items || []).map((i: any) => ({
        id: i.id,
        name: i.name,
        status: i.status,
        description: i.description || '',
        analysis_status: i.analysis_status || 'nao_analisada',
        aiSuggestedStatus: i.ai_suggested_status || null,
        aiSuggestedDescription: i.ai_suggested_description || null,
        entryStatus: i.entry_status || null,
        entryDescription: i.entry_description || null,
        statusChanged: i.status_changed || false,
        linkedEntryItem: i.linked_entry_item || null,
        aiEvidenceInsufficient: i.ai_evidence_insufficient || false,
        deltaSummary: i.delta_summary || null,
        photos: (i.photos || []).map((p: any) => ({
          id: p.id,
          url: p.url || '',
          description: p.description || '',
          storage_key: p.storage_key || null,
          mime_type: p.mime_type || null,
          file_size: p.file_size || null,
          width: p.width || null,
          height: p.height || null,
          view_key: p.view_key || null,
          upload_status: (p.storage_key ? 'COMPLETED' : 'PENDING') as any,
          isUploaded: !!p.storage_key,
          analysis_status: p.analysis_status || 'nao_analisada'
        }))
      }))
    }))
  };
}

/**
 * Busca os dados completos de uma vistoria no backend e mapeia para o formato do relatório.
 */
export async function fetchInspection(id: string): Promise<InspectionReport> {
  const response = await fetchWithAuth(`/api/inspections/${id}/`);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    const err: any = new Error(extractDRFErrorMessage(errorData, `Falha ao buscar vistoria (${response.status})`));
    err.status = response.status;
    throw err;
  }
  const data = await response.json();
  return mapBackendToReport(data);
}

/**
 * Valida se existem fotos novas em estado não-concluído (PENDING, UPLOADING, FAILED).
 * Impede envio de dados inconsistentes ao backend.
 */
export function validatePhotosBeforeSave(report: InspectionReport): void {
  const pendingOrFailedPhotos: InspectionPhoto[] = [];

  for (const sec of report.sections) {
    for (const item of sec.items) {
      for (const photo of item.photos) {
        if (photo.upload_status && photo.upload_status !== 'COMPLETED') {
          pendingOrFailedPhotos.push(photo);
        }
      }
    }
  }

  if (pendingOrFailedPhotos.length > 0) {
    const hasUploading = pendingOrFailedPhotos.some(p => p.upload_status === 'UPLOADING');
    if (hasUploading) {
      throw new Error('Aguarde a conclusão do envio das fotos antes de salvar a vistoria.');
    }
    throw new Error('Existem fotos com upload pendente ou com falha. Verifique a conexão e reenvie as fotos antes de salvar.');
  }
}

const ensureDraftPromises = new Map<string, Promise<any>>();

export function clearEnsureDraftPromises() {
  ensureDraftPromises.clear();
}

/**
 * Garante que a vistoria de rascunho esteja registrada no banco de dados
 * antes de emitir URLs de upload para fotos. Não bloqueia por fotos pendentes.
 */
export async function ensureDraftInspection(report: InspectionReport): Promise<any> {
  const targetId = report.backendId || report.id;
  if (!targetId) return null;

  if (ensureDraftPromises.has(targetId)) {
    return ensureDraftPromises.get(targetId)!;
  }

  const promise = (async () => {
    try {
      const isUpdate = !!report.backendId;
      const url = isUpdate ? `/api/inspections/${report.backendId}/` : '/api/inspections/';
      const method = isUpdate ? 'PUT' : 'POST';

      const payload = {
        id: targetId,
        ...mapReportToBackend(report)
      };

      const response = await fetchWithAuth(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        // Se já existir no backend (ex: ID pré-gerado no POST), tenta atualizar via PUT
        if (!isUpdate && (response.status === 400 || response.status === 409)) {
          const putRes = await fetchWithAuth(`/api/inspections/${targetId}/`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          if (putRes.ok) {
            return await putRes.json();
          }
        }
        const errorData = await response.json().catch(() => ({}));
        throw new Error(extractDRFErrorMessage(errorData, `Falha ao registrar rascunho de vistoria (${response.status})`));
      }

      return await response.json();
    } finally {
      ensureDraftPromises.delete(targetId);
    }
  })();

  ensureDraftPromises.set(targetId, promise);
  return promise;
}

export async function saveInspectionToCloud(report: InspectionReport) {
  // 1. Bloqueia salvar se houver uploads falhos ou incompletos (Regras 3, 4, 7 e N)
  validatePhotosBeforeSave(report);

  const isUpdate = !!report.backendId;
  const targetId = report.backendId || report.id;
  const url = isUpdate ? `/api/inspections/${report.backendId}/` : '/api/inspections/';
  const method = isUpdate ? 'PUT' : 'POST';
  
  const payload = {
    id: targetId,
    ...mapReportToBackend(report)
  };

  const response = await fetchWithAuth(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    console.error('Save error details:', errorData);
    throw new Error(extractDRFErrorMessage(errorData, 'Falha ao salvar no servidor.'));
  }

  return response.json();
}

/**
 * Solicita URLs pré-assinadas atualizadas para fotos da vistoria.
 * Não recarrega o relatório completo nem sobrescreve dados locais não sincronizados.
 */
export async function refreshPhotoUrls(
  inspectionId: string, 
  photoIds?: string[]
): Promise<Record<string, string | null>> {
  const payload = photoIds && photoIds.length > 0 ? { photo_ids: photoIds } : {};
  const response = await fetchWithAuth(`/api/inspections/${inspectionId}/refresh-photo-urls/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(extractDRFErrorMessage(errorData, `Falha ao renovar URLs (${response.status})`));
  }

  const data = await response.json();
  return data.urls || {};
}

/**
 * Lista vistorias do servidor com suporte a busca e filtro por tipo.
 */
export async function listInspections(params?: { search?: string; type?: string }): Promise<InspectionListItem[]> {
  const query = new URLSearchParams();
  if (params?.search) query.append('search', params.search);
  if (params?.type) query.append('type', params.type);
  const qs = query.toString();
  const url = qs ? `/api/inspections/?${qs}` : '/api/inspections/';
  const response = await fetchWithAuth(url);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(extractDRFErrorMessage(errorData, `Falha ao listar vistorias (${response.status})`));
  }
  const data = await response.json();
  return Array.isArray(data) ? data : (data.results || []);
}

