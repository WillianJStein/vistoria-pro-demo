import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useInspectionReport, getDraftKey } from './useInspectionReport';
import { saveInspectionToCloud } from '../services/inspectionService';

// In-memory IndexedDB mock
const mockDb = new Map<string, any>();

vi.mock('idb-keyval', () => ({
  get: vi.fn(async (key: string) => mockDb.get(key) || null),
  set: vi.fn(async (key: string, val: any) => { mockDb.set(key, val); }),
  del: vi.fn(async (key: string) => { mockDb.delete(key); })
}));

vi.mock('../services/photoStorageService', () => ({
  createLocalPhoto: vi.fn(async (file: any, reportId: string) => ({
    id: 'photo-' + Math.random(),
    url: 'blob:test',
    upload_status: 'PENDING'
  })),
  uploadPhotoWorkflow: vi.fn(),
  clearActiveUploads: vi.fn(),
  isNetworkOnline: vi.fn(() => true)
}));

vi.mock('../services/inspectionService', async () => {
  const actual = await vi.importActual<any>('../services/inspectionService');
  return {
    ...actual,
    ensureDraftInspection: vi.fn(async (report: any) => ({ id: report.id })),
    fetchInspection: vi.fn(async (id: string) => {
      if (id === 'backend-insp-1') {
        return {
          id: 'backend-insp-1',
          backendId: 'backend-insp-1',
          inspectionCode: 'VST-TEST-0001/26',
          status: 'rascunho',
          type: 'entrada',
          clientName: 'Cliente Backend',
          propertyAddress: 'Rua do Servidor 100',
          sections: [
            {
              id: 'sec-1',
              name: 'Quarto',
              items: [
                {
                  id: 'item-1',
                  name: 'Porta',
                  status: 'Bom',
                  description: 'Porta de madeira',
                  photos: []
                }
              ]
            }
          ]
        };
      }
      throw new Error('Vistoria não encontrada no backend');
    }),
    saveInspectionToCloud: vi.fn(async (report: any) => {
      if (report.propertyAddress === 'TRIGGER_FAIL') {
        throw new Error('500 Internal Server Error no salvamento');
      }
      return {
        id: report.backendId || report.id,
        inspection_code: 'VST-TEST-0002/26',
        status: 'rascunho',
        updated_at: '2026-10-15T18:00:00Z'
      };
    })
  };
});

describe('Fluxo Completo de Salvamento, Listagem e Criação de Novas Vistorias', () => {
  beforeEach(() => {
    mockDb.clear();
    vi.clearAllMocks();
  });

  it('4. Clicar em "Nova Vistoria" gera um identificador distinto e não altera a vistoria anterior', async () => {
    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    // 1. Configura dados na primeira vistoria
    const firstId = result.current.report.id;
    expect(firstId).toBeDefined();

    act(() => {
      result.current.updateMetadata('clientName', 'Primeiro Cliente');
      result.current.updateMetadata('propertyAddress', 'Rua Primeira, 100');
    });

    await waitFor(() => {
      expect(result.current.report.clientName).toBe('Primeiro Cliente');
    });

    // 2. Inicia uma nova vistoria
    let newId = '';
    await act(async () => {
      newId = await result.current.startNewInspection();
    });

    // 3. O novo identificador deve ser distinto do primeiro
    expect(newId).not.toBe(firstId);
    expect(result.current.report.id).toBe(newId);

    // 4. A nova vistoria deve estar limpa (não herdar dados da anterior)
    expect(result.current.report.clientName).toBe('');
    expect(result.current.report.propertyAddress).toBe('');
    expect(result.current.report.backendId).toBeUndefined();

    // 5. A vistoria anterior deve permanecer intacta no IndexedDB sob sua própria chave
    const preservedFirstDraft = mockDb.get(getDraftKey(firstId));
    expect(preservedFirstDraft).toBeDefined();
    expect(preservedFirstDraft.clientName).toBe('Primeiro Cliente');
    expect(preservedFirstDraft.propertyAddress).toBe('Rua Primeira, 100');
  });

  it('5. Fotos e rascunhos de vistorias diferentes permanecem estritamente separados', async () => {
    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    // Vistoria A
    const idA = result.current.report.id;
    act(() => {
      result.current.updateMetadata('clientName', 'Tenant Alpha Client');
      result.current.addSection();
    });

    await waitFor(() => {
      expect(result.current.report.clientName).toBe('Tenant Alpha Client');
    });

    // Inicia Vistoria B
    let idB = '';
    await act(async () => {
      idB = await result.current.startNewInspection();
    });

    act(() => {
      result.current.updateMetadata('clientName', 'Tenant Beta Client');
    });

    await waitFor(() => {
      expect(result.current.report.clientName).toBe('Tenant Beta Client');
    });

    // As duas chaves no IndexedDB devem coexistir independentemente
    const draftA = mockDb.get(getDraftKey(idA));
    const draftB = mockDb.get(getDraftKey(idB));

    expect(draftA).toBeDefined();
    expect(draftB).toBeDefined();
    expect(draftA.clientName).toBe('Tenant Alpha Client');
    expect(draftB.clientName).toBe('Tenant Beta Client');
    expect(draftA.id).toBe(idA);
    expect(draftB.id).toBe(idB);
  });

  it('2. A vistoria pode ser aberta novamente com os dados corretos via loadInspection', async () => {
    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    // Carrega vistoria que existe no backend
    await act(async () => {
      await result.current.loadInspection('backend-insp-1');
    });

    expect(result.current.report.id).toBe('backend-insp-1');
    expect(result.current.report.clientName).toBe('Cliente Backend');
    expect(result.current.report.propertyAddress).toBe('Rua do Servidor 100');
    expect(result.current.report.sections.length).toBe(1);
    expect(result.current.report.sections[0].name).toBe('Quarto');
    expect(result.current.report.sections[0].items[0].name).toBe('Porta');

    // Confirma que foi gravada no cache local com seu identificador
    expect(mockDb.get(getDraftKey('backend-insp-1'))).toBeDefined();
  });

  it('6. Uma falha de rede ou de salvamento não causa perda silenciosa de dados nem descarta o rascunho local', async () => {
    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    const reportId = result.current.report.id;
    act(() => {
      result.current.updateMetadata('clientName', 'Cliente Importante');
      result.current.updateMetadata('propertyAddress', 'TRIGGER_FAIL');
    });

    await waitFor(() => {
      expect(mockDb.get(getDraftKey(reportId))?.clientName).toBe('Cliente Importante');
    });

    // Simula tentativa de salvar na nuvem que falha com 500
    await expect(saveInspectionToCloud(result.current.report)).rejects.toThrow(
      '500 Internal Server Error no salvamento'
    );

    // O rascunho local no IndexedDB deve continuar existindo intacto
    const localDraft = mockDb.get(getDraftKey(reportId));
    expect(localDraft).toBeDefined();
    expect(localDraft.clientName).toBe('Cliente Importante');
    expect(localDraft.propertyAddress).toBe('TRIGGER_FAIL');
  });
});
