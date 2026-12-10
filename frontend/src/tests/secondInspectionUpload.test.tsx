import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';
import { renderHook } from '@testing-library/react';
import { useInspectionReport, getDraftKey } from '../hooks/useInspectionReport';
import { ReportProvider, useReport } from '../contexts/ReportContext';
import { SectionsManager } from '../components/inspection/SectionsManager';
import * as photoStorageService from '../services/photoStorageService';
import * as inspectionService from '../services/inspectionService';
import { InspectionPhoto } from '../types';

// In-memory IndexedDB mock
const mockDb = new Map<string, any>();

vi.mock('idb-keyval', () => ({
  get: vi.fn(async (key: string) => mockDb.get(key) || null),
  set: vi.fn(async (key: string, val: any) => { mockDb.set(key, val); }),
  del: vi.fn(async (key: string) => { mockDb.delete(key); })
}));

const mockToastError = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastInfo = vi.fn();

vi.mock('../contexts/ToastContext', () => ({
  useToast: () => ({
    error: mockToastError,
    success: mockToastSuccess,
    info: mockToastInfo
  })
}));

describe('Regressão: Upload de Fotos na Segunda Vistoria e Compatibilidade Safari/iPhone', () => {
  beforeEach(() => {
    mockDb.clear();
    vi.clearAllMocks();
  });

  it('1. Deve iniciar uma primeira vistoria, adicionar foto, iniciar uma segunda e confirmar que o upload da segunda usa os IDs corretos', async () => {
    let photoCounter = 1;

    // Espiona createLocalPhoto para registrar o draftInspectionId com que a foto foi criada
    vi.spyOn(photoStorageService, 'createLocalPhoto').mockImplementation(async (file: any, draftId: string) => {
      const pid = `photo-${photoCounter++}`;
      return {
        id: pid,
        url: `blob:mock-url/${pid}`,
        description: '',
        isUploaded: false,
        draft_inspection_id: draftId,
        storage_key: null,
        upload_status: 'PENDING',
        localFile: file as File
      } as InspectionPhoto;
    });

    // Mock do ensureDraftInspection para retornar um backendId previsível por vistoria
    const ensureDraftSpy = vi.spyOn(inspectionService, 'ensureDraftInspection').mockImplementation(async (rep: any) => {
      return {
        id: `backend-${rep.id}`,
        inspection_code: `VST-${rep.id.slice(0, 4)}/26`
      };
    });

    // Espiona uploadPhotoWorkflow para validar os IDs enviados
    const uploadWorkflowSpy = vi.spyOn(photoStorageService, 'uploadPhotoWorkflow').mockImplementation(
      async (photo: InspectionPhoto, file?: any, itemId?: string) => {
        return {
          ...photo,
          upload_status: 'COMPLETED',
          storage_key: `storage/${photo.draft_inspection_id}/${photo.id}.jpg`,
          isUploaded: true
        };
      }
    );

    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    // --- PRIMEIRA VISTORIA ---
    const firstInspectionId = result.current.report.id;
    const firstSectionId = result.current.report.sections[0].id;
    const firstItemId = result.current.report.sections[0].items[0].id;

    const fakeFile1 = new File(['img1'], 'parede1.jpg', { type: 'image/jpeg' });
    const event1 = {
      target: { files: [fakeFile1], value: '' }
    } as unknown as React.ChangeEvent<HTMLInputElement>;

    await act(async () => {
      await result.current.handlePhotoUpload(firstSectionId, firstItemId, event1);
    });

    // Confirma que a primeira foto usou o ID da primeira vistoria
    expect(uploadWorkflowSpy).toHaveBeenCalledTimes(1);
    const firstUploadCall = uploadWorkflowSpy.mock.calls[0];
    expect(firstUploadCall[0].draft_inspection_id).toBe(`backend-${firstInspectionId}`);
    expect(firstUploadCall[2]).toBe(firstItemId);

    // --- CRIAÇÃO DA SEGUNDA VISTORIA ---
    let secondInspectionId: string = '';
    await act(async () => {
      secondInspectionId = await result.current.startNewInspection();
    });

    expect(secondInspectionId).toBeDefined();
    expect(secondInspectionId).not.toBe(firstInspectionId);

    // Confirma que o relatório ativo agora é a segunda vistoria
    expect(result.current.report.id).toBe(secondInspectionId);

    const secondSectionId = result.current.report.sections[0].id;
    const secondItemId = result.current.report.sections[0].items[0].id;

    // Os IDs dos ambientes e itens na nova vistoria devem ser novos
    expect(secondSectionId).not.toBe(firstSectionId);
    expect(secondItemId).not.toBe(firstItemId);

    // --- UPLOAD NA SEGUNDA VISTORIA ---
    const fakeFile2 = new File(['img2'], 'parede2.jpg', { type: 'image/jpeg' });
    const event2 = {
      target: { files: [fakeFile2], value: '' }
    } as unknown as React.ChangeEvent<HTMLInputElement>;

    await act(async () => {
      await result.current.handlePhotoUpload(secondSectionId, secondItemId, event2);
    });

    // Confirma que a segunda foto usou ESTRITAMENTE os identificadores da segunda vistoria
    expect(uploadWorkflowSpy).toHaveBeenCalledTimes(2);
    const secondUploadCall = uploadWorkflowSpy.mock.calls[1];
    expect(secondUploadCall[0].draft_inspection_id).toBe(`backend-${secondInspectionId}`);
    expect(secondUploadCall[0].draft_inspection_id).not.toBe(`backend-${firstInspectionId}`);
    expect(secondUploadCall[2]).toBe(secondItemId);
    expect(secondUploadCall[2]).not.toBe(firstItemId);
  });

  it('2. Deve tratar falhas na normalização/criação local da foto sem travar a interface e acionando onError', async () => {
    // Simula erro na normalização da imagem
    vi.spyOn(photoStorageService, 'createLocalPhoto').mockRejectedValueOnce(
      new Error('Imagem corrompida ou dimensões inválidas (canvas memory limit)')
    );

    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    const secId = result.current.report.sections[0].id;
    const itemId = result.current.report.sections[0].items[0].id;

    const badFile = new File(['corrupt-data'], 'bad.jpg', { type: 'image/jpeg' });
    const changeEvent = {
      target: { files: [badFile], value: '' }
    } as unknown as React.ChangeEvent<HTMLInputElement>;

    const mockOnError = vi.fn();

    await act(async () => {
      await result.current.handlePhotoUpload(secId, itemId, changeEvent, mockOnError);
    });

    // onError deve ter sido chamado com a mensagem detalhada do erro
    expect(mockOnError).toHaveBeenCalledTimes(1);
    expect(mockOnError.mock.calls[0][0].message).toContain('Imagem corrompida');

    // A lista de fotos permanece intacta (0 fotos), sem travar a interface
    expect(result.current.report.sections[0].items[0].photos.length).toBe(0);
  });

  it('3. Deve processar fotos válidas mesmo se outra foto no mesmo lote falhar', async () => {
    // Primeira foto falha, segunda tem sucesso
    vi.spyOn(photoStorageService, 'createLocalPhoto')
      .mockRejectedValueOnce(new Error('Formato GIF não suportado'))
      .mockResolvedValueOnce({
        id: 'photo-valid-1',
        url: 'blob:mock-valid',
        description: '',
        isUploaded: false,
        draft_inspection_id: 'draft-1',
        storage_key: null,
        upload_status: 'PENDING'
      } as InspectionPhoto);

    vi.spyOn(inspectionService, 'ensureDraftInspection').mockResolvedValue({ id: 'draft-1' });
    vi.spyOn(photoStorageService, 'uploadPhotoWorkflow').mockResolvedValue({
      id: 'photo-valid-1',
      url: 'blob:mock-valid',
      upload_status: 'COMPLETED',
      storage_key: 'photo-valid-1.jpg',
      isUploaded: true
    } as InspectionPhoto);

    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    const secId = result.current.report.sections[0].id;
    const itemId = result.current.report.sections[0].items[0].id;

    const file1 = new File(['bad'], 'bad.gif', { type: 'image/gif' });
    const file2 = new File(['good'], 'good.jpg', { type: 'image/jpeg' });

    const changeEvent = {
      target: { files: [file1, file2], value: '' }
    } as unknown as React.ChangeEvent<HTMLInputElement>;

    const mockOnError = vi.fn();

    await act(async () => {
      await result.current.handlePhotoUpload(secId, itemId, changeEvent, mockOnError);
    });

    // onError deve ter sido acionado para a foto que falhou
    expect(mockOnError).toHaveBeenCalledTimes(1);

    // E a foto válida deve ter sido adicionada com sucesso
    const photos = result.current.report.sections[0].items[0].photos;
    expect(photos.length).toBe(1);
    expect(photos[0].id).toBe('photo-valid-1');
  });

  it('4. SectionsManager: inputs de câmera e galeria devem cobrir diretamente a área clicável com overlay transparente e preservar atributos', async () => {
    function TestSetup({ children }: { children: React.ReactNode }) {
      const { report, toggleSection, expandedSections, isLoaded } = useReport();
      const [ready, setReady] = React.useState(false);

      React.useEffect(() => {
        if (isLoaded && report.sections.length > 0) {
          report.sections.forEach(s => {
            if (!expandedSections[s.id]) {
              toggleSection(s.id);
            }
          });
          setReady(true);
        }
      }, [isLoaded, report.sections]);

      if (!ready) return null;
      return <>{children}</>;
    }

    render(
      <ReportProvider>
        <TestSetup>
          <SectionsManager />
        </TestSetup>
      </ReportProvider>
    );

    // Aguarda a montagem e expansão da seção
    await waitFor(() => {
      const inputs = document.querySelectorAll<HTMLInputElement>('input[type="file"]');
      expect(inputs.length).toBeGreaterThanOrEqual(2);
    });

    const cameraInput = document.querySelector<HTMLInputElement>('input[id^="camera-upload-"]')!;
    const galleryInput = document.querySelector<HTMLInputElement>('input[id^="gallery-upload-"]')!;

    expect(cameraInput).toBeTruthy();
    expect(galleryInput).toBeTruthy();

    // 1. Valida container pai com área de toque relativa e sem active:scale-95
    const cameraContainer = cameraInput.parentElement!;
    const galleryContainer = galleryInput.parentElement!;

    expect(cameraContainer.className).toContain('relative');
    expect(cameraContainer.className).toContain('overflow-hidden');
    expect(cameraContainer.className).toContain('cursor-pointer');
    expect(cameraContainer.className).not.toContain('active:scale-95');

    expect(galleryContainer.className).toContain('relative');
    expect(galleryContainer.className).toContain('overflow-hidden');
    expect(galleryContainer.className).toContain('cursor-pointer');
    expect(galleryContainer.className).not.toContain('active:scale-95');

    // 2. Valida overlay de toque direto no próprio input: cobre 100% da área do botão
    [cameraInput, galleryInput].forEach(input => {
      expect(input.className).toContain('absolute');
      expect(input.className).toContain('inset-0');
      expect(input.className).toContain('w-full');
      expect(input.className).toContain('h-full');
      expect(input.className).toContain('opacity-0');
      expect(input.className).toContain('cursor-pointer');
      expect(input.className).toContain('z-10');
      expect(input.className).not.toContain('hidden');
      expect(input.className).not.toContain('sr-only');
    });

    // 3. Valida atributos específicos de captura e seleção
    expect(cameraInput.getAttribute('capture')).toBe('environment');
    expect(cameraInput.getAttribute('accept')).toBe('image/*');
    expect(cameraInput.getAttribute('aria-label')).toBe('Tirar foto com a câmera');

    expect(galleryInput.hasAttribute('multiple')).toBe(true);
    expect(galleryInput.getAttribute('accept')).toBe('image/*');
    expect(galleryInput.getAttribute('aria-label')).toBe('Selecionar fotos da galeria');

    // 4. Valida reset do valor no clique para permitir selecionar a mesma foto novamente
    cameraInput.value = '';
    fireEvent.click(cameraInput);
    expect(cameraInput.value).toBe('');

    galleryInput.value = '';
    fireEvent.click(galleryInput);
    expect(galleryInput.value).toBe('');
  });

  it('5. SectionsManager: falha na captura ou seleção de foto dispara toastError', async () => {
    vi.spyOn(photoStorageService, 'createLocalPhoto').mockRejectedValueOnce(
      new Error('Falha ao codificar canvas no Safari')
    );

    function TestSetup({ children }: { children: React.ReactNode }) {
      const { report, toggleSection, expandedSections, isLoaded } = useReport();
      const [ready, setReady] = React.useState(false);

      React.useEffect(() => {
        if (isLoaded && report.sections.length > 0) {
          report.sections.forEach(s => {
            if (!expandedSections[s.id]) {
              toggleSection(s.id);
            }
          });
          setReady(true);
        }
      }, [isLoaded, report.sections]);

      if (!ready) return null;
      return <>{children}</>;
    }

    render(
      <ReportProvider>
        <TestSetup>
          <SectionsManager />
        </TestSetup>
      </ReportProvider>
    );

    await waitFor(() => {
      const input = document.querySelector<HTMLInputElement>('input[id^="gallery-upload-"]');
      expect(input).toBeTruthy();
    });

    const galleryInput = document.querySelector<HTMLInputElement>('input[id^="gallery-upload-"]')!;

    const file = new File(['content'], 'foto.jpg', { type: 'image/jpeg' });
    await act(async () => {
      fireEvent.change(galleryInput, { target: { files: [file] } });
    });

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(
        'Erro ao Processar Foto',
        expect.stringContaining('Falha ao codificar canvas no Safari')
      );
    });
  });

  it('6. refreshExpiredPhotoUrls: não deve fazer chamada à API se o rascunho não tiver backendId', async () => {
    const refreshSpy = vi.spyOn(inspectionService, 'refreshPhotoUrls').mockResolvedValue({});

    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    // Rascunho local recém-criado: não possui backendId
    expect(result.current.report.backendId).toBeUndefined();

    await act(async () => {
      await result.current.refreshExpiredPhotoUrls();
    });

    // Confirma que nenhuma chamada HTTP foi disparada para o backend
    expect(refreshSpy).not.toHaveBeenCalled();

    // Simula que a vistoria foi sincronizada e agora possui backendId
    await act(async () => {
      result.current.updateMetadata('backendId', 'vistoria-backend-123');
    });

    expect(result.current.report.backendId).toBe('vistoria-backend-123');

    await act(async () => {
      await result.current.refreshExpiredPhotoUrls();
    });

    // Agora sim, a chamada à API deve ocorrer usando o backendId
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(refreshSpy).toHaveBeenCalledWith('vistoria-backend-123', undefined);
  });
});
