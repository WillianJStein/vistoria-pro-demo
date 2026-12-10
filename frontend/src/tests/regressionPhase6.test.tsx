import '@testing-library/jest-dom/vitest';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from '../contexts/AuthContext';
import { useInspectionReport } from '../hooks/useInspectionReport';
import { renderHook } from '@testing-library/react';
import * as inspectionService from '../services/inspectionService';
import * as photoStorageService from '../services/photoStorageService';
import { STORAGE_KEYS } from '../services/sessionManager';

// In-memory IndexedDB mock
const mockDb = new Map<string, any>();

vi.mock('idb-keyval', () => ({
  get: vi.fn(async (key: string) => mockDb.get(key) || null),
  set: vi.fn(async (key: string, val: any) => { mockDb.set(key, val); }),
  del: vi.fn(async (key: string) => { mockDb.delete(key); })
}));

function ProtectedComponent() {
  const { user, isAuthenticated, isLoading } = useAuth();
  if (isLoading) return <div>Carregando sessão...</div>;
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return <div>Conteúdo Protegido: {user?.name}</div>;
}

describe('Regressão Fase 6: Autenticação, Abertura de Vistorias e Upload de Fotos', () => {
  beforeEach(() => {
    mockDb.clear();
    sessionStorage.clear();
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. Recarregar a aplicação com token válido não causa redirecionamento transitório ao login', async () => {
    // Configura sessão válida ativa no sessionStorage
    sessionStorage.setItem(STORAGE_KEYS.TOKEN, 'valid-jwt-access-token');
    sessionStorage.setItem(STORAGE_KEYS.LAST_ACTIVITY, String(Date.now()));
    sessionStorage.setItem(STORAGE_KEYS.USER, JSON.stringify({
      id: 'u-1',
      name: 'Vistoriador Silva',
      email: 'silva@vistoriapro.example.com',
      role: 'vistoriador',
      tenant_name: 'Imobiliária Demo'
    }));

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route path="/login" element={<div>Tela de Login</div>} />
            <Route path="/dashboard" element={<ProtectedComponent />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );

    // Deve exibir o conteúdo protegido do usuário logado diretamente, NUNCA a Tela de Login
    expect(screen.queryByText('Tela de Login')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Conteúdo Protegido: Vistoriador Silva')).toBeInTheDocument();
    });
  });

  it('2. Abrir uma vistoria existente não dispara a criação de uma nova vistoria no servidor', async () => {
    const ensureDraftSpy = vi.spyOn(inspectionService, 'ensureDraftInspection').mockResolvedValue({
      id: 'new-unwanted-id'
    });

    const mockExistingReport = {
      id: 'existing-backend-123',
      backendId: 'existing-backend-123',
      inspectionCode: 'VST-EXISTING-001/26',
      status: 'rascunho',
      type: 'entrada',
      clientName: 'Cliente Existente',
      propertyAddress: 'Av. Paulista, 1000',
      propertyZip: '01310-100',
      propertyNumber: '1000',
      propertyNeighborhood: 'Bela Vista',
      propertyCity: 'São Paulo',
      propertyState: 'SP',
      inspectorName: 'Perito Silva',
      sections: []
    } as any;

    vi.spyOn(inspectionService, 'fetchInspection').mockResolvedValueOnce(mockExistingReport);

    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    // Chama o carregamento da vistoria existente
    await act(async () => {
      await result.current.loadInspection('existing-backend-123');
    });

    // O relatório ativo deve ser a vistoria existente carregada
    expect(result.current.report.id).toBe('existing-backend-123');
    expect(result.current.report.clientName).toBe('Cliente Existente');
    expect(result.current.report.propertyAddress).toBe('Av. Paulista, 1000');

    // ensureDraftInspection NÃO pode ter sido chamado para criar uma nova vistoria durante o loadInspection
    expect(ensureDraftSpy).not.toHaveBeenCalled();
  });

  it('3. Falha de rascunho ou upload preserva os dados locais das fotos com status PENDING e permite nova tentativa', async () => {
    // Mock leve do createLocalPhoto para evitar timeout de decodificação de imagem no jsdom
    vi.spyOn(photoStorageService, 'createLocalPhoto').mockImplementation(async (file: any, draftId: string) => ({
      id: 'photo-test-1',
      url: 'blob:test-preview',
      description: '',
      isUploaded: false,
      draft_inspection_id: draftId,
      storage_key: null,
      mime_type: 'image/jpeg',
      file_size: 100,
      width: 800,
      height: 600,
      upload_status: 'PENDING',
      localFile: file
    }));

    // 1. Simula falha ao tentar criar rascunho no servidor (ex: 500 ou rede indisponível)
    vi.spyOn(inspectionService, 'ensureDraftInspection').mockRejectedValue(new Error('500 Erro Temporário no Servidor'));
    const uploadWorkflowSpy = vi.spyOn(photoStorageService, 'uploadPhotoWorkflow');

    const { result } = renderHook(() => useInspectionReport());

    await waitFor(() => {
      expect(result.current.isLoaded).toBe(true);
    });

    const secId = result.current.report.sections[0].id;
    const itemId = result.current.report.sections[0].items[0].id;

    // Simula seleção de foto pelo usuário
    const fakeFile = new File(['conteudo-imagem-binario'], 'parede.jpg', { type: 'image/jpeg' });
    const changeEvent = {
      target: {
        files: [fakeFile],
        value: ''
      }
    } as unknown as React.ChangeEvent<HTMLInputElement>;

    await act(async () => {
      await result.current.handlePhotoUpload(secId, itemId, changeEvent);
    });

    // Foto DEVE estar presente no relatório local com status PENDING (não pode ser descartada nem marcada FAILED imediatamente)
    const photos = result.current.report.sections[0].items[0].photos;
    expect(photos.length).toBe(1);
    expect(photos[0].upload_status).toBe('PENDING');
    expect(photos[0].localFile).toBeDefined();

    // Como o rascunho falhou, uploadPhotoWorkflow NÃO deve ter sido invocado com dados inconsistentes
    expect(uploadWorkflowSpy).not.toHaveBeenCalled();

    // 2. Agora o servidor se recupera e o perito clica em retentar o envio da foto
    vi.spyOn(inspectionService, 'ensureDraftInspection').mockResolvedValueOnce({
      id: result.current.report.id,
      inspection_code: 'VST-RETRY-0001/26'
    });

    uploadWorkflowSpy.mockResolvedValueOnce({
      ...photos[0],
      upload_status: 'COMPLETED',
      storage_key: 'tenant/1/photo/parede-key.jpg',
      isUploaded: true
    });

    await act(async () => {
      await result.current.retryPhotoUpload(secId, itemId, photos[0].id);
    });

    // Foto agora concluída com sucesso sem perda de dados
    const updatedPhotos = result.current.report.sections[0].items[0].photos;
    expect(updatedPhotos[0].upload_status).toBe('COMPLETED');
    expect(updatedPhotos[0].storage_key).toBe('tenant/1/photo/parede-key.jpg');
    expect(updatedPhotos[0].isUploaded).toBe(true);
  });
});
