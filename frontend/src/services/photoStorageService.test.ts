vi.mock('../utils/imageNormalization', async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    normalizeImageForUpload: vi.fn().mockResolvedValue({
      blob: new Blob(['mock'], { type: 'image/jpeg' }),
      hash: 'mock-hash',
      width: 800,
      height: 600,
      size: 4,
      mimeType: 'image/jpeg',
      extension: 'jpeg'
    })
  };
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createLocalPhoto,
  requestUploadIntent,
  uploadFileToS3,
  uploadPhotoWorkflow,
  activeUploads,
  clearActiveUploads,
  getPhotoExtension,
  setNetworkOnlineForTesting,
} from './photoStorageService';
import { mapReportToBackend, saveInspectionToCloud, validatePhotosBeforeSave, ensureDraftInspection, extractDRFErrorMessage } from './inspectionService';
import * as apiClient from './apiClient';
import { InspectionPhoto, InspectionReport } from '../types';

describe('FASE 5B - Frontend S3 Direct Upload & Storage Service', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    clearActiveUploads();
    setNetworkOnlineForTesting(null);
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    setNetworkOnlineForTesting(null);
  });

  // A. criar foto local
  it('A. criar foto local com metadados e status PENDING', async () => {
    const file = new File(['test-image-content'], 'quarto.jpg', { type: 'image/jpeg' });
    const draftId = 'draft-uuid-123';

    const photo = await createLocalPhoto(file, draftId);

    expect(photo.id).toBeDefined();
    expect(photo.draft_inspection_id).toBe(draftId);
    expect(photo.upload_status).toBe('PENDING');
    expect(photo.isUploaded).toBe(false);
    expect(typeof photo.file_size).toBe('number');
    expect(photo.file_size).toBeGreaterThan(0);
    expect(photo.mime_type).toBe('image/jpeg');
    expect(photo.storage_key).toBeNull();
    expect(photo.localFile).toBeInstanceOf(File);
    expect(photo.url).toMatch(/^blob:/);
  });

  // B. upload-intent
  it('B. solicitar upload-intent envia payload correto e retorna presigned url', async () => {
    const mockIntentResponse = {
      upload_url: 'https://s3.amazonaws.com/bucket',
      storage_key: 'tenant/1/inspection/draft-1/photo/photo-1.jpeg',
      photo_id: 'photo-1',
      draft_inspection_id: 'draft-1',
      expires_at: '2026-10-05T20:00:00Z',
    };

    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockIntentResponse,
    } as any);

    const result = await requestUploadIntent('draft-1', 'photo-1', 'image/jpeg', 1024, 'jpeg');

    expect(apiClient.fetchWithAuth).toHaveBeenCalledWith('/api/photos/upload-intent/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        draft_inspection_id: 'draft-1',
        photo_id: 'photo-1',
        mime_type: 'image/jpeg',
        file_size: 1024,
        extension: 'jpeg',
      }),
    });
    expect(result.upload_url).toBe(mockIntentResponse.upload_url);
    expect(result.storage_key).toBe(mockIntentResponse.storage_key);
  });

  // C. upload S3 via PUT
  it('C. upload S3 envia arquivo com método PUT e header Content-Type', async () => {
    let capturedMethod = '';
    let capturedHeaders: any = null;
    let capturedBody: any = null;
    global.fetch = vi.fn().mockImplementation(async (url, init) => {
      capturedMethod = init.method;
      capturedHeaders = init.headers;
      capturedBody = init.body;
      return { ok: true, status: 200, text: async () => '' } as Response;
    });

    const file = new File(['binary-content'], 'foto.jpg', { type: 'image/jpeg' });

    await uploadFileToS3('https://s3.amazonaws.com/bucket', file, 'image/jpeg');

    expect(global.fetch).toHaveBeenCalledWith('https://s3.amazonaws.com/bucket', {
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg' },
      body: file,
    });
    expect(capturedMethod).toBe('PUT');
    expect(capturedHeaders['Content-Type']).toBe('image/jpeg');
    expect(capturedBody).toBe(file);
  });

  // D. sucesso → CLOUD/COMPLETED
  it('D. fluxo com sucesso atualiza status para COMPLETED e define storage_key', async () => {
    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        upload_url: 'https://s3.amazonaws.com/bucket',
        storage_key: 'tenant/1/photo/p1.jpeg',
        photo_id: 'p1',
        draft_inspection_id: 'draft-1',
        expires_at: '2026-10-05T20:00:00Z',
      }),
    } as any);

    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => '',
    });

    const file = new File(['content'], 'foto.jpg', { type: 'image/jpeg' });
    const photo: InspectionPhoto = {
      id: 'p1',
      url: 'data:image/jpeg;base64,ABC',
      draft_inspection_id: 'draft-1',
      upload_status: 'PENDING',
      localFile: file,
      file_size: 100,
      mime_type: 'image/jpeg',
    };

    const updated = await uploadPhotoWorkflow(photo);

    expect(updated.upload_status).toBe('COMPLETED');
    expect(updated.isUploaded).toBe(true);
    expect(updated.storage_key).toBe('tenant/1/photo/p1.jpeg');
  });

  // E. falha S3 → FAILED
  it('E. falha no envio ao S3 marca foto como FAILED sem perder estado local', async () => {
    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        upload_url: 'https://s3.amazonaws.com/bucket',
        storage_key: 'tenant/1/photo/p-fail.jpeg',
        photo_id: 'p-fail',
        draft_inspection_id: 'draft-1',
        expires_at: '2026-10-05T20:00:00Z',
      }),
    } as any);

    // Simula erro 403 ou timeout de rede no S3
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 403,
      text: async () => 'AccessDenied',
    });

    const file = new File(['content'], 'foto.jpg', { type: 'image/jpeg' });
    const photo: InspectionPhoto = {
      id: 'p-fail',
      url: 'data:image/jpeg;base64,ABC',
      draft_inspection_id: 'draft-1',
      upload_status: 'PENDING',
      localFile: file,
    };

    const updated = await uploadPhotoWorkflow(photo);

    expect(updated.upload_status).toBe('FAILED');
    expect(updated.isUploaded).toBe(false);
    expect(updated.id).toBe('p-fail');
    expect(updated.localFile).toBe(file);
  });

  // F. retry → mesma photo_id
  it('F. retry reutiliza exatamente a mesma photo_id', async () => {
    let requestedPhotoId = '';
    vi.spyOn(apiClient, 'fetchWithAuth').mockImplementation(async (url, init: any) => {
      const parsed = JSON.parse(init.body);
      requestedPhotoId = parsed.photo_id;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          upload_url: 'https://s3.amazonaws.com/bucket',
          storage_key: `tenant/1/photo/${requestedPhotoId}.jpeg`,
          photo_id: requestedPhotoId,
          draft_inspection_id: 'draft-1',
          expires_at: '2026-10-05T20:00:00Z',
        }),
      } as any;
    });

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '',
    });

    const failedPhoto: InspectionPhoto = {
      id: 'stable-uuid-444',
      url: 'data:image/jpeg;base64,ABC',
      draft_inspection_id: 'draft-1',
      upload_status: 'FAILED',
      localFile: new File(['retry-content'], 'foto.jpg', { type: 'image/jpeg' }),
    };

    const retried = await uploadPhotoWorkflow(failedPhoto);

    expect(requestedPhotoId).toBe('stable-uuid-444');
    expect(retried.id).toBe('stable-uuid-444');
    expect(retried.upload_status).toBe('COMPLETED');
  });

  // G. retry → mesma storage_key
  it('G. retry com mesmo draft e photo_id gera a mesma storage_key', async () => {
    const draftId = 'draft-same';
    const photoId = 'photo-same';

    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        upload_url: 'https://s3.amazonaws.com/bucket',
        storage_key: `tenant/1/inspection/${draftId}/photo/${photoId}.jpeg`,
        photo_id: photoId,
        draft_inspection_id: draftId,
        expires_at: '2026-10-05T20:00:00Z',
      }),
    } as any);

    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '' });

    const photo: InspectionPhoto = {
      id: photoId,
      url: 'data:image/jpeg;base64,ABC',
      draft_inspection_id: draftId,
      upload_status: 'FAILED',
      localFile: new File(['data'], 'photo.jpg', { type: 'image/jpeg' }),
    };

    const firstAttempt = await uploadPhotoWorkflow(photo);
    const secondAttempt = await uploadPhotoWorkflow(photo);

    expect(firstAttempt.storage_key).toBe(`tenant/1/inspection/${draftId}/photo/${photoId}.jpeg`);
    expect(secondAttempt.storage_key).toBe(firstAttempt.storage_key);
  });

  // H. offline → foto preservada
  it('H. offline não chama upload-intent nem S3 e preserva foto com status PENDING', async () => {
    setNetworkOnlineForTesting(false);

    const intentSpy = vi.spyOn(apiClient, 'fetchWithAuth');
    global.fetch = vi.fn();

    const photo: InspectionPhoto = {
      id: 'photo-offline',
      url: 'data:image/jpeg;base64,ABC',
      draft_inspection_id: 'draft-offline',
      upload_status: 'PENDING',
      localFile: new File(['offline-data'], 'offline.jpg', { type: 'image/jpeg' }),
    };

    const result = await uploadPhotoWorkflow(photo);

    expect(result.upload_status).toBe('PENDING');
    expect(result.isUploaded).toBe(false);
    expect(intentSpy).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  // I. double-click → um upload lógico
  it('I. double-click dispara apenas uma requisição lógica ao S3 e ao backend', async () => {
    let callCount = 0;
    vi.spyOn(apiClient, 'fetchWithAuth').mockImplementation(async () => {
      callCount++;
      // Pequeno atraso para simular requisição em voo
      await new Promise((resolve) => setTimeout(resolve, 30));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          upload_url: 'https://s3.amazonaws.com/bucket',
          storage_key: 'tenant/1/photo/double.jpeg',
          photo_id: 'double-click-id',
          draft_inspection_id: 'draft-1',
          expires_at: '2026-10-05T20:00:00Z',
        }),
      } as any;
    });

    global.fetch = vi.fn().mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return { ok: true, status: 200, text: async () => '' };
    });

    const photo: InspectionPhoto = {
      id: 'double-click-id',
      url: 'data:image/jpeg;base64,ABC',
      draft_inspection_id: 'draft-1',
      upload_status: 'PENDING',
      localFile: new File(['data'], 'double.jpg', { type: 'image/jpeg' }),
    };

    // Duas chamadas quase simultâneas (double click)
    const [res1, res2] = await Promise.all([
      uploadPhotoWorkflow(photo),
      uploadPhotoWorkflow(photo),
    ]);

    expect(callCount).toBe(1);
    expect(res1.upload_status).toBe('COMPLETED');
    expect(res2.upload_status).toBe('COMPLETED');
    expect(res1.storage_key).toBe('tenant/1/photo/double.jpeg');
    expect(res2.storage_key).toBe('tenant/1/photo/double.jpeg');
  });

  // J. save → sem Base64 para foto Cloud
  it('J. save não envia url nem Base64 para foto Cloud com upload concluído', () => {
    const report: InspectionReport = {
      id: 'draft-report-1',
      type: 'entrada',
      companyName: 'Imob',
      propertyZip: '',
      propertyAddress: 'Rua das Flores',
      propertyNumber: '100',
      propertyComplement: '',
      propertyNeighborhood: '',
      propertyCity: 'Curitiba',
      propertyState: 'PR',
      inspectorName: 'Carlos',
      clientName: 'João',
      landlordName: '',
      tenantName: '',
      date: '2026-10-05',
      overallConservationState: 'Bom',
      contestationDays: 15,
      generalComments: [],
      furnitureInventory: [],
      witnesses: [],
      sections: [
        {
          id: 'sec-1',
          name: 'Quarto',
          items: [
            {
              id: 'item-1',
              name: 'Piso',
              status: 'Bom',
              description: 'Piso limpo',
              photos: [
                {
                  id: 'photo-cloud-1',
                  url: 'data:image/jpeg;base64,MUITO_GRANDE_NAO_ENVIAR',
                  storage_key: 'tenant/1/inspection/1/photo/photo-cloud-1.jpeg',
                  upload_status: 'COMPLETED',
                  isUploaded: true,
                  mime_type: 'image/jpeg',
                  file_size: 45000,
                  width: 1920,
                  height: 1080,
                },
              ],
            },
          ],
        },
      ],
    };

    const payload = mapReportToBackend(report);
    const mappedPhoto = payload.sections[0].items[0].photos[0];

    expect(mappedPhoto.id).toBe('photo-cloud-1');
    expect(mappedPhoto.storage_key).toBe('tenant/1/inspection/1/photo/photo-cloud-1.jpeg');
    expect(mappedPhoto.mime_type).toBe('image/jpeg');
    expect(mappedPhoto.file_size).toBe(45000);
    // NÃO deve conter o campo url nem a string Base64
    expect((mappedPhoto as any).url).toBeUndefined();
    expect(JSON.stringify(payload)).not.toContain('MUITO_GRANDE_NAO_ENVIAR');
  });

  // K. foto Legacy → continua Base64
  it('K. foto Legacy continua enviando Base64 no campo url', () => {
    const report: InspectionReport = {
      id: 'draft-report-2',
      type: 'entrada',
      companyName: 'Imob',
      propertyZip: '',
      propertyAddress: 'Rua Teste',
      propertyNumber: '1',
      propertyComplement: '',
      propertyNeighborhood: '',
      propertyCity: 'SP',
      propertyState: 'SP',
      inspectorName: 'Ana',
      clientName: 'Maria',
      landlordName: '',
      tenantName: '',
      date: '2026-10-05',
      overallConservationState: 'Bom',
      contestationDays: 15,
      generalComments: [],
      furnitureInventory: [],
      witnesses: [],
      sections: [
        {
          id: 'sec-2',
          name: 'Sala',
          items: [
            {
              id: 'item-2',
              name: 'Porta',
              status: 'Bom',
              description: '',
              photos: [
                {
                  id: 'legacy-photo-id',
                  url: 'data:image/jpeg;base64,LEGACY_BASE64_PHOTO',
                  description: 'Foto antiga',
                  // Sem storage_key e sem upload_status COMPLETED
                },
              ],
            },
          ],
        },
      ],
    };

    const payload = mapReportToBackend(report);
    const mappedPhoto = payload.sections[0].items[0].photos[0];

    expect(mappedPhoto.id).toBe('legacy-photo-id');
    expect(mappedPhoto.url).toBe('data:image/jpeg;base64,LEGACY_BASE64_PHOTO');
    expect((mappedPhoto as any).storage_key).toBeUndefined();
  });

  // L. vistoria mixed → Legacy + Cloud
  it('L. vistoria com fotos mistas trata adequadamente cada tipo no mesmo payload', () => {
    const report: InspectionReport = {
      id: 'draft-mixed',
      type: 'entrada',
      companyName: 'Imob',
      propertyZip: '',
      propertyAddress: 'Rua Mista',
      propertyNumber: '22',
      propertyComplement: '',
      propertyNeighborhood: '',
      propertyCity: 'RJ',
      propertyState: 'RJ',
      inspectorName: 'Lucas',
      clientName: 'Paula',
      landlordName: '',
      tenantName: '',
      date: '2026-10-05',
      overallConservationState: 'Bom',
      contestationDays: 15,
      generalComments: [],
      furnitureInventory: [],
      witnesses: [],
      sections: [
        {
          id: 'sec-mix',
          name: 'Cozinha',
          items: [
            {
              id: 'item-mix',
              name: 'Pia',
              status: 'Bom',
              description: '',
              photos: [
                {
                  id: 'legacy-p',
                  url: 'data:image/jpeg;base64,BASE64_ANTIGO',
                },
                {
                  id: 'cloud-p',
                  url: 'data:image/jpeg;base64,PREVIEW_NAO_ENVIAR',
                  storage_key: 'tenant/1/inspection/draft-mixed/photo/cloud-p.jpeg',
                  upload_status: 'COMPLETED',
                  isUploaded: true,
                },
              ],
            },
          ],
        },
      ],
    };

    const payload = mapReportToBackend(report);
    const photos = payload.sections[0].items[0].photos;

    expect(photos[0].id).toBe('legacy-p');
    expect(photos[0].url).toBe('data:image/jpeg;base64,BASE64_ANTIGO');

    expect(photos[1].id).toBe('cloud-p');
    expect(photos[1].storage_key).toBe('tenant/1/inspection/draft-mixed/photo/cloud-p.jpeg');
    expect((photos[1] as any).url).toBeUndefined();
    expect(JSON.stringify(payload)).not.toContain('PREVIEW_NAO_ENVIAR');
  });

  // M. remount → não duplica
  it('M. remount de componente reutiliza upload em andamento pelo mapa ativo', async () => {
    let backendCalls = 0;
    vi.spyOn(apiClient, 'fetchWithAuth').mockImplementation(async () => {
      backendCalls++;
      await new Promise((r) => setTimeout(r, 40));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          upload_url: 'https://s3.amazonaws.com/bucket',
          storage_key: 'tenant/1/photo/remount.jpeg',
          photo_id: 'remount-p',
          draft_inspection_id: 'draft-1',
          expires_at: '2026-10-05T20:00:00Z',
        }),
      } as any;
    });

    global.fetch = vi.fn().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 40));
      return { ok: true, status: 200, text: async () => '' };
    });

    const photo: InspectionPhoto = {
      id: 'remount-p',
      url: 'data:image/jpeg;base64,ABC',
      draft_inspection_id: 'draft-1',
      upload_status: 'PENDING',
      localFile: new File(['data'], 'remount.jpg', { type: 'image/jpeg' }),
    };

    // Primeiro mount inicia upload
    const promise1 = uploadPhotoWorkflow(photo);

    // Segundo mount imediato (remount)
    const promise2 = uploadPhotoWorkflow(photo);

    expect(promise1).toBe(promise2); // Mesma Promise!
    await Promise.all([promise1, promise2]);
    expect(backendCalls).toBe(1);
  });

  // N. falha no upload → não marcar inspeção como sincronizada
  it('N. tentativa de salvar com upload pendente ou falho é bloqueada antes do envio', async () => {
    const reportWithFailedPhoto: InspectionReport = {
      id: 'draft-fail-save',
      type: 'entrada',
      companyName: 'Imob',
      propertyZip: '',
      propertyAddress: 'Rua Bloqueio',
      propertyNumber: '99',
      propertyComplement: '',
      propertyNeighborhood: '',
      propertyCity: 'BH',
      propertyState: 'MG',
      inspectorName: 'Julio',
      clientName: 'Pedro',
      landlordName: '',
      tenantName: '',
      date: '2026-10-05',
      overallConservationState: 'Bom',
      contestationDays: 15,
      generalComments: [],
      furnitureInventory: [],
      witnesses: [],
      sections: [
        {
          id: 'sec-f',
          name: 'Sala',
          items: [
            {
              id: 'item-f',
              name: 'Janela',
              status: 'Bom',
              description: '',
              photos: [
                {
                  id: 'photo-failed',
                  url: 'data:image/jpeg;base64,ABC',
                  upload_status: 'FAILED',
                },
              ],
            },
          ],
        },
      ],
    };

    const spyFetchWithAuth = vi.spyOn(apiClient, 'fetchWithAuth');

    await expect(saveInspectionToCloud(reportWithFailedPhoto)).rejects.toThrow(
      /upload pendente ou com falha/
    );

    // Garante que NENHUMA requisição POST/PUT foi disparada ao backend
    expect(spyFetchWithAuth).not.toHaveBeenCalled();
  });

  // O. ensureDraftInspection registra vistoria de rascunho com ID estável antes do upload
  it('O. ensureDraftInspection registra vistoria de rascunho com ID estável no backend', async () => {
    const reportDraft: InspectionReport = {
      id: 'draft-stable-uuid',
      type: 'entrada',
      companyName: 'Vistoria Pro',
      propertyZip: '88000-000',
      propertyAddress: 'Av Central',
      propertyNumber: '100',
      propertyComplement: '',
      propertyNeighborhood: 'Centro',
      propertyCity: 'Florianopolis',
      propertyState: 'SC',
      inspectorName: 'Vistoriador1',
      clientName: 'Cliente Teste',
      landlordName: 'Locador Teste',
      tenantName: 'Locatario Teste',
      date: '2026-10-12',
      overallConservationState: 'Bom',
      contestationDays: 15,
      generalComments: [],
      furnitureInventory: [],
      witnesses: [],
      sections: [
        {
          id: 'sec-1',
          name: 'Sala',
          items: [
            {
              id: 'item-1',
              name: 'Piso',
              status: 'Bom',
              description: '',
              photos: []
            }
          ]
        }
      ]
    };

    const spyFetchWithAuth = vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({ id: 'draft-stable-uuid', status: 'rascunho' })
    } as any);

    const result = await ensureDraftInspection(reportDraft);
    expect(result.id).toBe('draft-stable-uuid');
    expect(spyFetchWithAuth).toHaveBeenCalledWith('/api/inspections/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: expect.stringContaining('"id":"draft-stable-uuid"')
    });
  });

  // P. requestUploadIntent e uploadPhotoWorkflow encaminham item_id
  it('P. uploadPhotoWorkflow encaminha item_id e registra storage_key na conclusão', async () => {
    const spyIntent = vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        upload_url: 'https://s3.amazonaws.com/put',
        storage_key: 'tenant/1/inspection/draft-1/photo/p-item.jpeg',
        photo_id: 'p-item',
        draft_inspection_id: 'draft-1',
        expires_at: '2026-10-05T20:00:00Z',
      })
    } as any);

    global.fetch = vi.fn().mockResolvedValueOnce({ ok: true, status: 200, text: async () => '' });

    const photo: InspectionPhoto = {
      id: 'p-item',
      url: 'blob:http://localhost:3000/some-blob',
      draft_inspection_id: 'draft-1',
      upload_status: 'PENDING',
      localFile: new File(['data'], 'test.jpg', { type: 'image/jpeg' }),
    };

    const result = await uploadPhotoWorkflow(photo, undefined, 'item-target-uuid');
    expect(result.upload_status).toBe('COMPLETED');
    expect(result.isUploaded).toBe(true);
    expect(result.storage_key).toBe('tenant/1/inspection/draft-1/photo/p-item.jpeg');

    expect(spyIntent).toHaveBeenCalledWith('/api/photos/upload-intent/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        draft_inspection_id: 'draft-1',
        photo_id: 'p-item',
        mime_type: 'image/jpeg',
        file_size: 4,
        extension: 'jpeg',
        item_id: 'item-target-uuid'
      })
    });
  });

  // Q. Reenvio (Retry) com fallback para blob: URL quando localFile está indisponível
  it('Q. reenvio (retry) com blob: URL lê blob e conclui upload com sucesso', async () => {
    const fakeBlob = new Blob(['recovered-blob-bytes'], { type: 'image/jpeg' });
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (typeof url === 'string' && url.startsWith('blob:')) {
        return { ok: true, status: 200, blob: async () => fakeBlob };
      }
      return { ok: true, status: 200, text: async () => '' };
    });

    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        upload_url: 'https://s3.amazonaws.com/put',
        storage_key: 'tenant/1/inspection/draft-1/photo/p-retry.jpeg',
        photo_id: 'p-retry',
        draft_inspection_id: 'draft-1',
        expires_at: '2026-10-05T20:00:00Z',
      })
    } as any);

    const failedPhoto: InspectionPhoto = {
      id: 'p-retry',
      url: 'blob:http://localhost:3000/persisted-blob-uuid',
      draft_inspection_id: 'draft-1',
      upload_status: 'FAILED',
      localFile: undefined,
      mime_type: 'image/jpeg',
      file_size: 20
    };

    const result = await uploadPhotoWorkflow(failedPhoto, undefined, 'item-retry');
    expect(result.upload_status).toBe('COMPLETED');
    expect(result.storage_key).toBe('tenant/1/inspection/draft-1/photo/p-retry.jpeg');
  });

  // R. Simulação de fotos da Câmera e Galeria
  it('R. fotos da câmera e galeria criam objetos locais válidos e iniciam upload com draft_inspection_id', async () => {
    const galleryFiles = [
      new File(['gal-1'], 'foto1.jpg', { type: 'image/jpeg' }),
      new File(['gal-2'], 'foto2.png', { type: 'image/png' })
    ];
    const draftId = 'draft-gallery-123';

    const p1 = await createLocalPhoto(galleryFiles[0], draftId);
    const p2 = await createLocalPhoto(galleryFiles[1], draftId);

    expect(p1.draft_inspection_id).toBe(draftId);
    expect(p2.draft_inspection_id).toBe(draftId);
    expect(p1.url).toMatch(/^blob:/);
    expect(p2.url).toMatch(/^blob:/);

    const cameraFile = new File(['cam-capture'], 'camera_capture.jpg', { type: 'image/jpeg' });
    const pCamera = await createLocalPhoto(cameraFile, draftId);
    expect(pCamera.draft_inspection_id).toBe(draftId);
    expect(pCamera.upload_status).toBe('PENDING');
  });

  // S. Tentativa de upload rejeitada por outro tenant ou não autorizada resulta em FAILED
  it('S. upload-intent rejeitado pelo backend (403/outro tenant) marca foto como FAILED', async () => {
    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: async () => ({ error: 'Acesso negado à vistoria (outro tenant).' })
    } as any);

    const photo: InspectionPhoto = {
      id: 'p-cross',
      url: 'data:image/jpeg;base64,XYZ',
      draft_inspection_id: 'draft-other-tenant',
      upload_status: 'PENDING',
      localFile: new File(['data'], 'cross.jpg', { type: 'image/jpeg' })
    };

    const result = await uploadPhotoWorkflow(photo);
    expect(result.upload_status).toBe('FAILED');
    expect(result.isUploaded).toBe(false);
  });

  // T. URL pré-assinada inacessível pelo dispositivo (Network Error no S3 PUT)
  it('T. URL pré-assinada inacessível pelo dispositivo (erro de conexão no S3 PUT) resulta em FAILED', async () => {
    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        upload_url: 'https://inaccessible-s3-endpoint.local/upload',
        storage_key: 'tenant/1/inspection/draft-1/photo/p-net.jpeg',
        photo_id: 'p-net',
        draft_inspection_id: 'draft-1',
        expires_at: '2026-10-15T00:00:00Z'
      })
    } as any);

    // Simula falha de conexão de rede durante o PUT na URL pré-assinada
    global.fetch = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch: NetworkError when attempting to fetch resource.'));

    const photo: InspectionPhoto = {
      id: 'p-net',
      url: 'data:image/jpeg;base64,XYZ',
      draft_inspection_id: 'draft-1',
      upload_status: 'PENDING',
      localFile: new File(['data'], 'net.jpg', { type: 'image/jpeg' })
    };

    const result = await uploadPhotoWorkflow(photo);
    expect(result.upload_status).toBe('FAILED');
    expect(result.isUploaded).toBe(false);
  });

  // U. Reenvio após falha de conexão consegue completar o upload e liberar o salvamento
  it('U. Reenvio bem-sucedido após falha marca foto como COMPLETED e permite salvamento', async () => {
    // 1. Upload-intent bem-sucedido
    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        upload_url: 'https://storage-r2.com/upload-ok',
        storage_key: 'tenant/1/inspection/draft-1/photo/p-net.jpeg',
        photo_id: 'p-net',
        draft_inspection_id: 'draft-1',
        expires_at: '2026-10-15T00:00:00Z'
      })
    } as any);

    // 2. PUT no S3 responde 200 OK
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200
    } as any);

    const failedPhoto: InspectionPhoto = {
      id: 'p-net',
      url: 'data:image/jpeg;base64,XYZ',
      draft_inspection_id: 'draft-1',
      upload_status: 'FAILED',
      localFile: new File(['retry-data'], 'retry.jpg', { type: 'image/jpeg' })
    };

    const result = await uploadPhotoWorkflow(failedPhoto);
    expect(result.upload_status).toBe('COMPLETED');
    expect(result.isUploaded).toBe(true);
    expect(result.storage_key).toBe('tenant/1/inspection/draft-1/photo/p-net.jpeg');

    // Validação de salvamento: agora não deve lançar erro
    const validReport: InspectionReport = {
      id: 'draft-1',
      sections: [
        {
          id: 'sec-1',
          name: 'Sala',
          items: [
            {
              id: 'it-1',
              name: 'Parede',
              status: 'Bom',
              photos: [result]
            }
          ]
        }
      ]
    } as any;

    expect(() => validatePhotosBeforeSave(validReport)).not.toThrow();
  });

  // V. extractDRFErrorMessage extrai mensagens aninhadas de validação do Django REST Framework
  it('V. extractDRFErrorMessage extrai mensagens aninhadas de validação sem perder contexto', () => {
    const drfNestedError = {
      sections: [
        {
          items: [
            {
              photos: [
                {
                  storage_key: ['photo com este storage key já existe.']
                }
              ]
            }
          ]
        }
      ]
    };

    const extracted = extractDRFErrorMessage(drfNestedError);
    expect(extracted).toContain('storage_key: photo com este storage key já existe.');

    const fieldError = {
      property_address: ['Este campo não pode ser em branco.']
    };
    expect(extractDRFErrorMessage(fieldError)).toBe('property_address: Este campo não pode ser em branco.');
  });

  // W. extractDRFErrorMessage sanitiza credenciais, tokens e detalhes internos do servidor
  it('W. extractDRFErrorMessage nunca vaza tokens, senhas ou paths de arquivos internos', () => {
    const errorWithToken = {
      detail: 'Error with token: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.sensitive_token_payload'
    };
    expect(extractDRFErrorMessage(errorWithToken)).toBe('Falha ao salvar no servidor.');

    const errorWithPath = {
      message: 'Crash at C:\\Users\\Administrator\\backend\\api\\models.py line 42'
    };
    expect(extractDRFErrorMessage(errorWithPath)).toBe('Falha ao salvar no servidor.');

    const errorWithSecretKey = {
      password: ['Invalid password'],
      token: ['Expired']
    };
    expect(extractDRFErrorMessage(errorWithSecretKey)).toBe('Falha ao salvar no servidor.');
  });

  // X. saveInspectionToCloud propaga mensagem amigável extraída do DRF em erro 400
  it('X. saveInspectionToCloud propaga mensagem detalhada extraída do backend em resposta HTTP 400', async () => {
    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({
        property_address: ['O endereço do imóvel é obrigatório.']
      })
    } as any);

    const validReport: InspectionReport = {
      id: 'draft-1',
      sections: []
    } as any;

    await expect(saveInspectionToCloud(validReport)).rejects.toThrow(
      'property_address: O endereço do imóvel é obrigatório.'
    );
  });
});
