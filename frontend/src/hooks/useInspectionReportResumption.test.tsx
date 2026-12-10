import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useInspectionReport } from './useInspectionReport';
import * as photoStorageService from '../services/photoStorageService';
import * as inspectionService from '../services/inspectionService';
import { InspectionReport, InspectionPhoto } from '../types';

let mockDraftStorage: any = null;

vi.mock('idb-keyval', () => ({
  get: vi.fn(async () => mockDraftStorage),
  set: vi.fn(async (_key, val) => {
    mockDraftStorage = val;
  }),
  del: vi.fn(async () => {
    mockDraftStorage = null;
  }),
}));

describe('ETAPA 5 - Retomada de Uploads e Resiliência do Relatório', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDraftStorage = null;
    photoStorageService.setNetworkOnlineForTesting(true);
  });

  afterEach(() => {
    photoStorageService.setNetworkOnlineForTesting(null);
  });

  it('1. Retoma fotos PENDING que possuem localFile ao reabrir a aplicação', async () => {
    const fakeFile = new File(['fake-binary-content'], 'quarto.jpg', { type: 'image/jpeg' });
    const pendingPhotoId = 'p-pending-1';

    mockDraftStorage = {
      id: 'insp-draft-1',
      backendId: 'insp-draft-1',
      companyName: 'Vistoria Pro',
      clientName: 'Cliente',
      sections: [
        {
          id: 'sec-1',
          name: 'Sala',
          items: [
            {
              id: 'it-1',
              name: 'Paredes',
              status: 'Bom',
              photos: [
                {
                  id: pendingPhotoId,
                  url: 'blob:fake-prev',
                  upload_status: 'PENDING',
                  isUploaded: false,
                  localFile: fakeFile,
                  storage_key: null
                }
              ]
            }
          ]
        }
      ]
    };

    // Simula uploadWorkflow concluindo com sucesso
    vi.spyOn(photoStorageService, 'uploadPhotoWorkflow').mockResolvedValueOnce({
      id: pendingPhotoId,
      url: 'blob:fake-prev',
      upload_status: 'COMPLETED',
      isUploaded: true,
      storage_key: 'tenant/t1/inspection/insp-draft-1/photo/p-pending-1.jpeg',
      localFile: fakeFile
    } as InspectionPhoto);

    vi.spyOn(inspectionService, 'ensureDraftInspection').mockResolvedValue({
      id: 'insp-draft-1'
    });

    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    await waitFor(() => {
      const photo = result.current.report.sections[0].items[0].photos[0];
      expect(photo.upload_status).toBe('COMPLETED');
      expect(photo.storage_key).toBe('tenant/t1/inspection/insp-draft-1/photo/p-pending-1.jpeg');
    });

    expect(photoStorageService.uploadPhotoWorkflow).toHaveBeenCalledTimes(1);
  });

  it('2. Reseta status transitório UPLOADING de fotos interrompidas para PENDING', async () => {
    const fakeFile = new File(['interrupted'], 'sala.jpg', { type: 'image/jpeg' });
    photoStorageService.setNetworkOnlineForTesting(false); // Mantém offline para observar o status restaurado

    mockDraftStorage = {
      id: 'insp-draft-2',
      sections: [
        {
          id: 'sec-1',
          name: 'Cozinha',
          items: [
            {
              id: 'it-1',
              name: 'Pia',
              status: 'Bom',
              photos: [
                {
                  id: 'p-interrupted',
                  url: 'blob:interrupted',
                  upload_status: 'UPLOADING', // Interrompido quando o app fechou
                  isUploaded: false,
                  localFile: fakeFile,
                  storage_key: null
                }
              ]
            }
          ]
        }
      ]
    };

    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    // Confirma que não ficou travado em UPLOADING
    const photo = result.current.report.sections[0].items[0].photos[0];
    expect(photo.upload_status).toBe('PENDING');
  });

  it('3. Foto COMPLETED com URL blob: não é re-enviada ao reabrir', async () => {
    mockDraftStorage = {
      id: 'insp-draft-3',
      backendId: 'insp-draft-3',
      sections: [
        {
          id: 'sec-1',
          name: 'Quarto',
          items: [
            {
              id: 'it-1',
              name: 'Porta',
              status: 'Bom',
              photos: [
                {
                  id: 'p-completed-blob',
                  url: 'blob:https://10.101.1.159:3000/some-preview',
                  upload_status: 'COMPLETED',
                  isUploaded: true,
                  storage_key: 'tenant/t1/inspection/insp-draft-3/photo/p-completed-blob.jpeg'
                }
              ]
            }
          ]
        }
      ]
    };

    const workflowSpy = vi.spyOn(photoStorageService, 'uploadPhotoWorkflow');

    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    // Foto já completada não deve disparar upload workflow
    expect(workflowSpy).not.toHaveBeenCalled();
    const photo = result.current.report.sections[0].items[0].photos[0];
    expect(photo.upload_status).toBe('COMPLETED');
    expect(photo.storage_key).toBe('tenant/t1/inspection/insp-draft-3/photo/p-completed-blob.jpeg');
  });

  it('4. Retenta foto FAILED usando retryPhotoUpload sem duplicar registros', async () => {
    const fakeFile = new File(['retry-file'], 'varanda.jpg', { type: 'image/jpeg' });
    const photoId = 'p-failed-1';

    mockDraftStorage = {
      id: 'insp-draft-4',
      backendId: 'insp-draft-4',
      sections: [
        {
          id: 'sec-1',
          name: 'Varanda',
          items: [
            {
              id: 'it-1',
              name: 'Piso',
              status: 'Bom',
              photos: [
                {
                  id: photoId,
                  url: 'blob:varanda',
                  upload_status: 'FAILED',
                  isUploaded: false,
                  localFile: fakeFile,
                  storage_key: null
                }
              ]
            }
          ]
        }
      ]
    };

    vi.spyOn(inspectionService, 'ensureDraftInspection').mockResolvedValue({ id: 'insp-draft-4' });

    // Na primeira tentativa durante mount, simula falha
    vi.spyOn(photoStorageService, 'uploadPhotoWorkflow').mockResolvedValueOnce({
      id: photoId,
      url: 'blob:varanda',
      upload_status: 'FAILED',
      isUploaded: false,
      storage_key: null,
      localFile: fakeFile
    } as InspectionPhoto);

    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    // Segunda tentativa via retry explícito do usuário -> Sucesso
    vi.spyOn(photoStorageService, 'uploadPhotoWorkflow').mockResolvedValueOnce({
      id: photoId,
      url: 'blob:varanda',
      upload_status: 'COMPLETED',
      isUploaded: true,
      storage_key: 'tenant/t1/inspection/insp-draft-4/photo/p-failed-1.jpeg',
      localFile: fakeFile
    } as InspectionPhoto);

    await act(async () => {
      await result.current.retryPhotoUpload('sec-1', 'it-1', photoId);
    });

    await waitFor(() => {
      const photo = result.current.report.sections[0].items[0].photos[0];
      expect(photo.upload_status).toBe('COMPLETED');
      expect(photo.storage_key).toBe('tenant/t1/inspection/insp-draft-4/photo/p-failed-1.jpeg');
    });

    // Confirma que não duplicou fotos no item
    expect(result.current.report.sections[0].items[0].photos).toHaveLength(1);
  });
});
