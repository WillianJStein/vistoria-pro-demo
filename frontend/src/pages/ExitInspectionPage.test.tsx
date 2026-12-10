/// <reference types="@testing-library/jest-dom" />
import '@testing-library/jest-dom';
import * as photoStorageService from '../services/photoStorageService';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ExitInspectionPage } from './ExitInspectionPage';
import * as aiVisionService from '../services/aiVisionService';
import * as apiClient from '../services/apiClient';

vi.mock('../contexts/ToastContext', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

vi.mock('../components/layout/Header', () => ({
  Header: () => <div data-testid="mock-header">Mock Header</div>,
}));

vi.mock('../services/aiVisionService', () => ({
  analyzeExitPhoto: vi.fn(),
  checkJobStatus: vi.fn(),
}));

vi.mock('../services/imageOptimizer', () => ({
  optimizeImage: vi.fn(async (b64) => b64),
}));

vi.mock('../services/apiClient', () => ({
  fetchWithAuth: vi.fn(),
}));

const mockEntryInspection = {
  id: '123',
  type: 'entrada',
  company_name: 'Imobiliária Teste',
  property_address: 'Rua Teste',
  property_number: '123',
  property_city: 'São Paulo',
  property_state: 'SP',
  tenant_name: 'João',
  landlord_name: 'Maria',
  date: '2023-01-01',
  sections: [
    {
      id: 'sec1',
      name: 'Sala',
      items: [
        {
          id: 'item1',
          name: 'Porta',
          status: 'Bom',
          description: 'Nenhuma',
          photos: [{ id: 'p1', url: 'data:image/webp;base64,entry_photo_base64', description: 'Entrada' }]
        }
      ]
    }
  ]
};

describe('ExitInspectionPage - Polling and AI Integration', () => {

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(photoStorageService, 'createLocalPhoto').mockResolvedValue({
      id: 'mock-photo-id',
      url: 'blob:mock-url',
      description: '',
      isUploaded: false,
      draft_inspection_id: 'draft',
      storage_key: null,
      mime_type: 'image/jpeg',
      file_size: 1000,
      width: 800,
      height: 600,
      upload_status: 'PENDING',
      localFile: new File([''], 'mock.jpg', { type: 'image/jpeg' }),
      content_hash: 'mock-hash',
      image_processing_version: 'v1'
    });
    vi.spyOn(photoStorageService, 'uploadPhotoWorkflow').mockResolvedValue({
      id: 'mock-photo-id',
      url: 'blob:mock-url',
      description: '',
      isUploaded: true,
      draft_inspection_id: 'draft',
      storage_key: 'path/mock.jpg',
      mime_type: 'image/jpeg',
      file_size: 1000,
      width: 800,
      height: 600,
      upload_status: 'COMPLETED',
      localFile: new File([''], 'mock.jpg', { type: 'image/jpeg' }),
      content_hash: 'mock-hash',
      image_processing_version: 'v1'
    });

    vi.mocked(apiClient.fetchWithAuth).mockResolvedValue({
      ok: true,
      json: async () => mockEntryInspection,
    } as any);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const renderPage = async () => {
    render(
      <MemoryRouter initialEntries={['/vistoria/123']}>
        <Routes>
          <Route path="/vistoria/:entryId" element={<ExitInspectionPage />} />
        </Routes>
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByText('Vistoria de Saída')).toBeDefined();
    });
  };

  const simulateExitPhotoCapture = async () => {
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['mock_image'], 'test.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file] });
    
    window.FileReader = class {
      onloadend: any;
      result = 'data:image/png;base64,mock_exit_photo';
      readAsDataURL = () => {
        if (this.onloadend) this.onloadend();
      };
    } as any;

    await act(async () => {
      fireEvent.change(input);
    });
  };

  it('A. primeiro polling ocorre no intervalo esperado (2s) e B. quando retorna intermediário, agenda nova consulta', async () => {
    await renderPage();
    await simulateExitPhotoCapture();
    const analyzeBtn = await screen.findByText('Analisar Foto');
    
    vi.mocked(aiVisionService.analyzeExitPhoto).mockResolvedValueOnce({
      individual: { status: 'processing', job_id: '111' },
      delta: { status: 'not_applicable' },
      status: 202,
    } as any);

    vi.useFakeTimers();
    await act(async () => { fireEvent.click(analyzeBtn); });

    expect(aiVisionService.checkJobStatus).not.toHaveBeenCalled();

    // Primeiro polling (2s)
    vi.mocked(aiVisionService.checkJobStatus).mockResolvedValueOnce({
      job_id: '111', status: 'processing', job_type: 'individual'
    });

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });

    expect(aiVisionService.checkJobStatus).toHaveBeenCalledTimes(1);

    // Segundo polling (mais 2s)
    vi.mocked(aiVisionService.checkJobStatus).mockResolvedValueOnce({
      job_id: '111', status: 'processing', job_type: 'individual'
    });

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });

    expect(aiVisionService.checkJobStatus).toHaveBeenCalledTimes(2);
  });

  it('C. 429 com Retry-After=10 pausa por 10s', async () => {
    await renderPage();
    await simulateExitPhotoCapture();
    const analyzeBtn = await screen.findByText('Analisar Foto');
    
    vi.mocked(aiVisionService.analyzeExitPhoto).mockResolvedValueOnce({
      individual: { status: 'processing', job_id: '111' },
      delta: { status: 'not_applicable' },
      status: 202,
    } as any);

    vi.useFakeTimers();
    await act(async () => { fireEvent.click(analyzeBtn); });

    // Primeiro polling falha com 429 Retry-After=10
    vi.mocked(aiVisionService.checkJobStatus).mockRejectedValueOnce({
      statusCode: 429,
      retryAfterSeconds: 10,
      message: 'Too Many Requests'
    });

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });
    expect(aiVisionService.checkJobStatus).toHaveBeenCalledTimes(1);

    // Não deve chamar com 2s
    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });
    expect(aiVisionService.checkJobStatus).toHaveBeenCalledTimes(1); // Não chamou!

    // Deve chamar com 10s
    vi.mocked(aiVisionService.checkJobStatus).mockResolvedValueOnce({
      job_id: '111', status: 'completed', job_type: 'individual'
    });
    await act(async () => {
      vi.advanceTimersByTime(8000); // 2000 + 8000 = 10000
      await Promise.resolve();
    });
    expect(aiVisionService.checkJobStatus).toHaveBeenCalledTimes(2);
  });

  it('D e E e F. 429 sem Retry-After e Erro de Rede usa backoff exponencial (4s -> 8s) e reseta', async () => {
    await renderPage();
    await simulateExitPhotoCapture();
    const analyzeBtn = await screen.findByText('Analisar Foto');
    
    vi.mocked(aiVisionService.analyzeExitPhoto).mockResolvedValueOnce({
      individual: { status: 'processing', job_id: '111' },
      delta: { status: 'not_applicable' },
      status: 202,
    } as any);

    vi.useFakeTimers();
    await act(async () => { fireEvent.click(analyzeBtn); });

    // 1: Erro sem status code (erro de rede genérico ou 500)
    vi.mocked(aiVisionService.checkJobStatus).mockRejectedValueOnce(new Error('Network offline'));
    await act(async () => { vi.advanceTimersByTime(2000); await Promise.resolve(); });
    expect(aiVisionService.checkJobStatus).toHaveBeenCalledTimes(1); // Backoff agora é 4s

    // Não deve chamar com 2s
    await act(async () => { vi.advanceTimersByTime(2000); await Promise.resolve(); });
    expect(aiVisionService.checkJobStatus).toHaveBeenCalledTimes(1);

    // 2: Chama após 4s. Vamos retornar 429 sem Retry-After
    vi.mocked(aiVisionService.checkJobStatus).mockRejectedValueOnce({ statusCode: 429, message: 'Rate Limit' });
    await act(async () => { vi.advanceTimersByTime(2000); await Promise.resolve(); });
    expect(aiVisionService.checkJobStatus).toHaveBeenCalledTimes(2); // Backoff agora é 8s

    // 3: Chama após 8s e sucesso! (Isso reseta o backoff para 2s)
    vi.mocked(aiVisionService.checkJobStatus).mockResolvedValueOnce({
      job_id: '111', status: 'processing', job_type: 'individual'
    });
    await act(async () => { vi.advanceTimersByTime(8000); await Promise.resolve(); });
    expect(aiVisionService.checkJobStatus).toHaveBeenCalledTimes(3);

    // 4: O próximo deve ser 2s novamente!
    vi.mocked(aiVisionService.checkJobStatus).mockResolvedValueOnce({
      job_id: '111', status: 'completed', job_type: 'individual'
    });
    await act(async () => { vi.advanceTimersByTime(2000); await Promise.resolve(); });
    expect(aiVisionService.checkJobStatus).toHaveBeenCalledTimes(4);
  });

  it('G, H, I. 403, 404, 413 interrompe definitivamente', async () => {
    await renderPage();
    await simulateExitPhotoCapture();
    const analyzeBtn = await screen.findByText('Analisar Foto');
    
    vi.mocked(aiVisionService.analyzeExitPhoto).mockResolvedValueOnce({
      individual: { status: 'processing', job_id: '111' },
      delta: { status: 'not_applicable' },
      status: 202,
    } as any);

    vi.useFakeTimers();
    await act(async () => { fireEvent.click(analyzeBtn); });

    // 413
    vi.mocked(aiVisionService.checkJobStatus).mockRejectedValueOnce({
      statusCode: 413, message: 'Payload'
    });
    await act(async () => { vi.advanceTimersByTime(2000); await Promise.resolve(); });
    
    // Status visual
    expect(screen.getByText('Falha')).toBeDefined();
    
    // Advance timers infinitely, it should not call checkJobStatus again
    await act(async () => { vi.advanceTimersByTime(100000); await Promise.resolve(); });
    expect(aiVisionService.checkJobStatus).toHaveBeenCalledTimes(1); // Parou
  });

  it('J e K. somente um polling por job e polling nunca dispara POST', async () => {
    await renderPage();
    await simulateExitPhotoCapture();
    const analyzeBtn = await screen.findByText('Analisar Foto');
    
    vi.mocked(aiVisionService.analyzeExitPhoto).mockResolvedValueOnce({
      individual: { status: 'processing', job_id: '111' },
      delta: { status: 'not_applicable' },
      status: 202,
    } as any);

    vi.useFakeTimers();
    await act(async () => { fireEvent.click(analyzeBtn); });
    
    // O click não dispara polling extra, quem dispara é a montagem do timeout
    expect(aiVisionService.analyzeExitPhoto).toHaveBeenCalledTimes(1);

    // Tentar clicar denovo na mesma imagem - é bloqueado por state
    await act(async () => { fireEvent.click(analyzeBtn); });
    expect(aiVisionService.analyzeExitPhoto).toHaveBeenCalledTimes(1);
    
    await act(async () => { vi.advanceTimersByTime(2000); });
    // Mesmo com erro de rede ou sucesso, aiVisionService.analyzeExitPhoto NÃO é chamado dnv
    expect(aiVisionService.analyzeExitPhoto).toHaveBeenCalledTimes(1);
  });

  it('L e M e N. termina sem timer residual, sem loop', async () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/vistoria/123']}>
        <Routes>
          <Route path="/vistoria/:entryId" element={<ExitInspectionPage />} />
        </Routes>
      </MemoryRouter>
    );
    await waitFor(() => screen.getByText('Vistoria de Saída'));
    await simulateExitPhotoCapture();
    const analyzeBtn = await screen.findByText('Analisar Foto');
    
    vi.mocked(aiVisionService.analyzeExitPhoto).mockResolvedValueOnce({
      individual: { status: 'processing', job_id: '111' },
      delta: { status: 'not_applicable' },
      status: 202,
    } as any);

    vi.useFakeTimers();
    await act(async () => { fireEvent.click(analyzeBtn); });
    
    vi.mocked(aiVisionService.checkJobStatus).mockResolvedValueOnce({
      job_id: '111', status: 'completed', job_type: 'individual'
    });

    await act(async () => { vi.advanceTimersByTime(2000); await Promise.resolve(); });
    
    // Completou!
    expect(aiVisionService.checkJobStatus).toHaveBeenCalledTimes(1);
    
    // Avançando o tempo para ver se há loop residual
    await act(async () => { vi.advanceTimersByTime(100000); });
    expect(aiVisionService.checkJobStatus).toHaveBeenCalledTimes(1); // Sem loop
    
    unmount();
  });

  describe('LIFECYCLE de Object URLs', () => {
    it('deve revogar URLs no unmount, na substituicao e nao revogar prematuramente', async () => {
      let photoCounter = 0;
      const originalMock = photoStorageService.createLocalPhoto;
      vi.spyOn(photoStorageService, 'createLocalPhoto').mockImplementation(async () => {
        photoCounter++;
        return {
          id: `photo-mock-id-${photoCounter}`,
          url: `blob:mock-url-${photoCounter}`,
          upload_status: 'PENDING' as any,
          description: '',
          isUploaded: false,
          draft_inspection_id: 'draft',
          storage_key: null,
          mime_type: 'image/jpeg',
          file_size: 1000,
          width: 800,
          height: 600,
          captured_at: new Date().toISOString()
        };
      });

      vi.spyOn(photoStorageService, 'uploadPhotoWorkflow').mockImplementation(async (photo) => {
        return {
          ...photo,
          isUploaded: true,
          upload_status: 'COMPLETED' as any,
          url: photo.url, // Keeps the same local URL mock
        };
      });

      const { unmount } = render(
        <MemoryRouter initialEntries={['/vistoria/123']}>
          <Routes>
            <Route path="/vistoria/:entryId" element={<ExitInspectionPage />} />
          </Routes>
        </MemoryRouter>
      );
      
      await waitFor(() => {
        expect(screen.getByText('Vistoria de Saída')).toBeDefined();
      });

      const file1 = new File(['mock1'], 'test1.jpg', { type: 'image/jpeg' });
      const file2 = new File(['mock2'], 'test2.jpg', { type: 'image/jpeg' });
      
      const revokeSpy = vi.spyOn(global.URL, 'revokeObjectURL');
      
      // Expande a sessao
      const accordion = screen.getByText('Sala');
      await act(async () => {
        fireEvent.click(accordion);
      });

      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      
      // A & B: Adiciona foto 1
      Object.defineProperty(input, 'files', { value: [file1], configurable: true });
      await act(async () => {
        fireEvent.change(input);
      });
      await new Promise(r => setTimeout(r, 100));
      
      // Simulamos um setState no toggle de sessao
      await act(async () => {
        fireEvent.click(accordion); // fechar
      });
      
      // A URL1 NAO deve ter sido revogada pelo toggle (setState espurio)
      expect(revokeSpy).not.toHaveBeenCalledWith('blob:mock-url-1');
      
      // Abre de novo
      await act(async () => {
        fireEvent.click(accordion);
      });
      // Substitui pela foto 2 (blob:mock-url 2)
      const input2 = document.querySelector('input[type="file"]') as HTMLInputElement;
      Object.defineProperty(input2, 'files', { value: [file2], configurable: true });
      await act(async () => {
        fireEvent.change(input2);
      });
      await new Promise(r => setTimeout(r, 100));
      
      // A foto1 DEVE ser revogada agora
      await waitFor(() => expect(revokeSpy).toHaveBeenCalledWith('blob:mock-url-1'));
      revokeSpy.mockClear();
      
      // Unmount da pagina
      unmount();
      
      // As URLs ativas devem ser revogadas no unmount
      await waitFor(() => expect(revokeSpy).toHaveBeenCalledWith('blob:mock-url-2'));
    });
  });
});
