import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { AdminDashboard } from './AdminDashboard';
import { AuthProvider } from '../contexts/AuthContext';
import { ToastProvider } from '../contexts/ToastContext';
import { ReportProvider } from '../contexts/ReportContext';

const mockInspections = [
  {
    id: 'insp-101',
    inspection_code: 'VST-TEST-0001/26',
    type: 'entrada',
    date: '2026-10-15',
    property_address: 'Rua das Flores 123',
    inspector_name: 'Vistoriador Carlos',
  }
];

// Mock do apiClient
vi.mock('../services/apiClient', () => ({
  fetchWithAuth: vi.fn(async (url: string) => {
    if (url === '/api/inspections/') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ results: mockInspections }),
      };
    }
    return {
      ok: true,
      status: 200,
      blob: async () => new Blob(['%PDF-1.4 test stream'], { type: 'application/pdf' }),
    };
  }),
  getAccessToken: vi.fn(() => 'mock_jwt_token_123'),
  isSessionExpiredByInactivity: vi.fn(() => false),
  clearSession: vi.fn(),
  recordActivity: vi.fn(),
  refreshAccessToken: vi.fn(),
}));

// Mock do sessionManager
vi.mock('../services/sessionManager', () => ({
  getAccessToken: vi.fn(() => 'mock_jwt_token_123'),
  getSessionUser: vi.fn(() => ({
    id: 'u1',
    name: 'Admin Teste',
    email: 'admin@teste.com',
    role: 'admin',
    tenant_name: 'Imobiliária Central',
  })),
  setSession: vi.fn(),
  clearSession: vi.fn(),
  isSessionExpiredByInactivity: vi.fn(() => false),
  setupInactivityListeners: vi.fn(() => () => {}),
}));

// Mock do idb-keyval
vi.mock('idb-keyval', () => ({
  get: vi.fn(async () => null),
  set: vi.fn(async () => {}),
  del: vi.fn(async () => {}),
}));

function TestAdminWrapper({ children }: { children: React.ReactNode }) {
  return (
    <MemoryRouter initialEntries={['/admin']}>
      <AuthProvider>
        <ToastProvider>
          <ReportProvider>
            {children}
          </ReportProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe('ETAPA 4 - AdminDashboard Authenticated PDF Download', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('1. Envia JWT via fetchWithAuth, baixa o PDF e gera link temporário', async () => {
    const { fetchWithAuth } = await import('../services/apiClient');
    const windowOpenSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    vi.mocked(fetchWithAuth).mockImplementation(async (url: string) => {
      if (url === '/api/inspections/') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ results: mockInspections }),
        } as any;
      }
      if (url.includes('/download_pdf/')) {
        return {
          ok: true,
          status: 200,
          blob: async () => new Blob(['%PDF-1.4 test stream'], { type: 'application/pdf' }),
        } as any;
      }
      return { ok: false, status: 404 } as any;
    });

    const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-pdf-url');
    const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    render(
      <TestAdminWrapper>
        <AdminDashboard />
      </TestAdminWrapper>
    );

    // Aguarda carregar as vistorias na tabela
    await waitFor(() => {
      expect(screen.getAllByText('Rua das Flores 123')[0]).toBeInTheDocument();
    });

    const downloadButtons = screen.getAllByTitle('Baixar PDF');
    fireEvent.click(downloadButtons[0]);

    await waitFor(() => {
      // Confirma que fetchWithAuth foi chamado com o endpoint da vistoria (com JWT injetado pelo client)
      expect(fetchWithAuth).toHaveBeenCalledWith('/api/inspections/insp-101/download_pdf/');
      // Confirma que URL temporária foi gerada
      expect(createObjectURLSpy).toHaveBeenCalled();
      // Confirma que window.open SEM TOKEN NÃO foi chamado
      expect(windowOpenSpy).not.toHaveBeenCalled();
    });
  });

  it('2. Trata 401/403 com aviso de sessão expirada sem abrir página vazia', async () => {
    const { fetchWithAuth } = await import('../services/apiClient');
    const windowOpenSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    vi.mocked(fetchWithAuth).mockImplementation(async (url: string) => {
      if (url === '/api/inspections/') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ results: mockInspections }),
        } as any;
      }
      if (url.includes('/download_pdf/')) {
        return {
          ok: false,
          status: 401,
          json: async () => ({ detail: 'Token expirado' }),
        } as any;
      }
      return { ok: false, status: 404 } as any;
    });

    render(
      <TestAdminWrapper>
        <AdminDashboard />
      </TestAdminWrapper>
    );

    await waitFor(() => {
      expect(screen.getAllByText('Rua das Flores 123')[0]).toBeInTheDocument();
    });

    const downloadButtons = screen.getAllByTitle('Baixar PDF');
    fireEvent.click(downloadButtons[0]);

    await waitFor(() => {
      expect(screen.getByText('Sessão Expirada')).toBeInTheDocument();
      expect(windowOpenSpy).not.toHaveBeenCalled();
    });
  });

  it('3. Trata 404 com aviso de vistoria não encontrada', async () => {
    const { fetchWithAuth } = await import('../services/apiClient');

    vi.mocked(fetchWithAuth).mockImplementation(async (url: string) => {
      if (url === '/api/inspections/') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ results: mockInspections }),
        } as any;
      }
      if (url.includes('/download_pdf/')) {
        return {
          ok: false,
          status: 404,
          json: async () => ({ detail: 'Não encontrada' }),
        } as any;
      }
      return { ok: false, status: 404 } as any;
    });

    render(
      <TestAdminWrapper>
        <AdminDashboard />
      </TestAdminWrapper>
    );

    await waitFor(() => {
      expect(screen.getAllByText('Rua das Flores 123')[0]).toBeInTheDocument();
    });

    const downloadButtons = screen.getAllByTitle('Baixar PDF');
    fireEvent.click(downloadButtons[0]);

    await waitFor(() => {
      expect(screen.getByText('Vistoria não encontrada')).toBeInTheDocument();
    });
  });
});
