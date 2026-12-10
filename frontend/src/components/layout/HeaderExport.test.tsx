import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { Header } from './Header';
import { ReportProvider, useReport } from '../../contexts/ReportContext';
import { AuthProvider } from '../../contexts/AuthContext';
import { ToastProvider } from '../../contexts/ToastContext';

// Mock do idb-keyval para ambiente de teste
vi.mock('idb-keyval', () => ({
  get: vi.fn(async () => null),
  set: vi.fn(async () => {}),
  del: vi.fn(async () => {}),
}));

// Mock do inspectionService
vi.mock('../../services/inspectionService', () => ({
  saveInspectionToCloud: vi.fn(async () => ({ id: 'insp-123' })),
  ensureDraftInspection: vi.fn(async () => ({ id: 'insp-123' })),
  refreshPhotoUrls: vi.fn(async () => ({})),
}));

// Mock do apiClient
vi.mock('../../services/apiClient', () => ({
  fetchWithAuth: vi.fn(),
  getAccessToken: vi.fn(() => 'mock_token'),
  isSessionExpiredByInactivity: vi.fn(() => false),
  clearSession: vi.fn(),
  recordActivity: vi.fn(),
  refreshAccessToken: vi.fn(),
}));

function TestWrapper({ children, initialReportData }: { children: React.ReactNode, initialReportData?: any }) {
  return (
    <MemoryRouter initialEntries={['/vistoria/nova']}>
      <AuthProvider>
        <ToastProvider>
          <ReportProvider>
            {initialReportData && <ReportDataInitializer data={initialReportData} />}
            {children}
          </ReportProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

function ReportDataInitializer({ data }: { data: any }) {
  const { setReport } = useReport();
  const [synced, setSynced] = React.useState(false);
  React.useEffect(() => {
    setReport(prev => ({
      ...prev,
      propertyZip: '01414-000',
      propertyAddress: 'Rua Bela Cintra',
      propertyNumber: '1000',
      propertyNeighborhood: 'Consolação',
      propertyCity: 'São Paulo',
      propertyState: 'SP',
      clientName: 'Cliente Teste',
      inspectorName: 'Vistoriador Teste',
      landlordName: 'Locador Teste',
      tenantName: 'Locatário Teste',
      ...data
    }));
    setSynced(true);
  }, [data, setReport]);
  if (!synced) return null;
  return <div data-testid="report-initialized" />;
}

describe('ETAPA 4 - Frontend Header Export and Granular Error Handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    localStorage.clear();
  });

  const triggerExport = async () => {
    await waitFor(() => {
      expect(screen.getByTestId('report-initialized')).toBeInTheDocument();
    });
    const exportBtn = screen.getByText(/Exportar/i);
    fireEvent.click(exportBtn);

    // Se o ValidationModal abriu (dados complementares ausentes), confirma para prosseguir
    try {
      const proceedBtn = await waitFor(() => screen.getByRole('button', { name: /Prosseguir/i }), { timeout: 400 });
      fireEvent.click(proceedBtn);
    } catch {
      // Segue se o modal não abriu
    }
  };

  it('1. Bloqueia exportação e exibe aviso específico quando fotos estão em UPLOADING', async () => {
    const reportWithUploading = {
      sections: [
        {
          id: 'sec-1',
          name: 'Sala',
          items: [
            {
              id: 'it-1',
              name: 'Parede',
              status: 'Bom',
              photos: [
                { id: 'p1', url: 'blob:p1', upload_status: 'UPLOADING' }
              ]
            }
          ]
        }
      ]
    };

    render(
      <TestWrapper initialReportData={reportWithUploading}>
        <Header darkMode={false} setDarkMode={vi.fn()} />
      </TestWrapper>
    );

    await triggerExport();

    await waitFor(() => {
      expect(screen.getByText('Uploads em Andamento')).toBeInTheDocument();
      expect(screen.getByText(/Aguarde a conclusão do envio das fotos antes de exportar o PDF/i)).toBeInTheDocument();
    });
  });

  it('2. Bloqueia exportação e exibe aviso específico quando fotos estão PENDING ou FAILED', async () => {
    const reportWithPending = {
      sections: [
        {
          id: 'sec-1',
          name: 'Sala',
          items: [
            {
              id: 'it-1',
              name: 'Janela',
              status: 'Bom',
              photos: [
                { id: 'p2', url: 'blob:p2', upload_status: 'PENDING' }
              ]
            }
          ]
        }
      ]
    };

    render(
      <TestWrapper initialReportData={reportWithPending}>
        <Header darkMode={false} setDarkMode={vi.fn()} />
      </TestWrapper>
    );

    await triggerExport();

    await waitFor(() => {
      expect(screen.getByText('Fotos Pendentes ou com Falha')).toBeInTheDocument();
      expect(screen.getByText(/Existem 1 foto\(s\) com status pendente/i)).toBeInTheDocument();
    });
  });

  it('2b. Bloqueia exportação quando foto tem status FAILED', async () => {
    const reportWithFailed = {
      sections: [
        {
          id: 'sec-1',
          name: 'Cozinha',
          items: [
            {
              id: 'it-1',
              name: 'Armário',
              status: 'Bom',
              photos: [
                { id: 'p-fail', url: 'blob:fail', upload_status: 'FAILED' }
              ]
            }
          ]
        }
      ]
    };

    render(
      <TestWrapper initialReportData={reportWithFailed}>
        <Header darkMode={false} setDarkMode={vi.fn()} />
      </TestWrapper>
    );

    await triggerExport();

    await waitFor(() => {
      expect(screen.getByText('Fotos Pendentes ou com Falha')).toBeInTheDocument();
      expect(screen.getByText(/falha no envio/i)).toBeInTheDocument();
    });
  });

  it('2c. Bloqueia exportação quando foto tem status indefinido e URL local (blob:)', async () => {
    const reportWithUndefinedBlob = {
      sections: [
        {
          id: 'sec-1',
          name: 'Varanda',
          items: [
            {
              id: 'it-1',
              name: 'Guarda-corpo',
              status: 'Bom',
              photos: [
                { id: 'p-blob', url: 'blob:local-temp-preview-123' } // sem upload_status e sem storage_key
              ]
            }
          ]
        }
      ]
    };

    render(
      <TestWrapper initialReportData={reportWithUndefinedBlob}>
        <Header darkMode={false} setDarkMode={vi.fn()} />
      </TestWrapper>
    );

    await triggerExport();

    await waitFor(() => {
      expect(screen.getByText('Fotos Pendentes ou com Falha')).toBeInTheDocument();
      expect(screen.getByText(/foto local ainda não enviada/i)).toBeInTheDocument();
    });
  });

  it('2d. Bloqueia exportação quando foto tem status indefinido e está sem storage_key', async () => {
    const reportWithNoStorageKey = {
      sections: [
        {
          id: 'sec-1',
          name: 'Banheiro',
          items: [
            {
              id: 'it-1',
              name: 'Espelho',
              status: 'Bom',
              photos: [
                { id: 'p-no-key', url: 'https://preview.local/img.jpg', storage_key: '' } // sem storage_key
              ]
            }
          ]
        }
      ]
    };

    render(
      <TestWrapper initialReportData={reportWithNoStorageKey}>
        <Header darkMode={false} setDarkMode={vi.fn()} />
      </TestWrapper>
    );

    await triggerExport();

    await waitFor(() => {
      expect(screen.getByText('Fotos Pendentes ou com Falha')).toBeInTheDocument();
      expect(screen.getByText(/sem registro no armazenamento/i)).toBeInTheDocument();
    });
  });

  it('2e. Permite exportação quando foto tem URL blob: local mas está com upload COMPLETED e storage_key válida (caso real mobile)', async () => {
    const { fetchWithAuth } = await import('../../services/apiClient');
    vi.mocked(fetchWithAuth).mockResolvedValueOnce({
      ok: true,
      status: 200,
      blob: async () => new Blob(['%PDF-1.4 simulated pdf content'], { type: 'application/pdf' })
    } as any);

    const reportWithRealBlobCompleted = {
      sections: [
        {
          id: 'sec-1',
          name: 'Sala de Estar',
          items: [
            {
              id: 'it-1',
              name: 'Pintura e Paredes',
              status: 'Bom',
              photos: [
                {
                  id: 'p-real-blob',
                  url: 'blob:https://10.101.1.159:3000/a9e7d3d2-36fb-48e0-a7d5-f91048b6f364',
                  storage_key: 'tenant/c3556e14-4e9f-4aa8-81fe-7444ae7a02dd/inspection/da6cda41-67b1-4397-97cc-f873fa4e846d/photo/a9e7d3d2-36fb-48e0-a7d5-f91048b6f364.jpeg',
                  upload_status: 'COMPLETED'
                }
              ]
            }
          ]
        }
      ]
    };

    render(
      <TestWrapper initialReportData={reportWithRealBlobCompleted}>
        <Header darkMode={false} setDarkMode={vi.fn()} />
      </TestWrapper>
    );

    await triggerExport();

    await waitFor(() => {
      // Confirma que NÃO bloqueou por ser URL blob:
      expect(screen.queryByText('Fotos Pendentes ou com Falha')).toBeNull();
      expect(screen.queryByText('Uploads em Andamento')).toBeNull();
      // Confirma que chamou o endpoint de download autenticado
      expect(fetchWithAuth).toHaveBeenCalledWith(expect.stringContaining('/download_pdf/'));
    });
  });

  it('2f. Bloqueia exportação se foto estiver marcada como COMPLETED mas storage_key estiver vazia', async () => {
    const reportWithCompletedNoKey = {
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
                { id: 'p-comp-no-key', url: 'https://r2/img.jpg', storage_key: '', upload_status: 'COMPLETED' }
              ]
            }
          ]
        }
      ]
    };

    render(
      <TestWrapper initialReportData={reportWithCompletedNoKey}>
        <Header darkMode={false} setDarkMode={vi.fn()} />
      </TestWrapper>
    );

    await triggerExport();

    await waitFor(() => {
      expect(screen.getByText('Fotos Pendentes ou com Falha')).toBeInTheDocument();
      expect(screen.getByText(/chave de armazenamento ausente/i)).toBeInTheDocument();
    });
  });

  it('2g. Bloqueia exportação se foto possuir storage_key mas upload_status for indefinido (sem confirmação real)', async () => {
    const reportWithKeyUnconfirmed = {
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
                { id: 'p-unconfirmed', url: 'blob:porta-123', storage_key: 'tenant/1/inspection/2/photo/3.jpg' } // sem upload_status
              ]
            }
          ]
        }
      ]
    };

    render(
      <TestWrapper initialReportData={reportWithKeyUnconfirmed}>
        <Header darkMode={false} setDarkMode={vi.fn()} />
      </TestWrapper>
    );

    await triggerExport();

    await waitFor(() => {
      expect(screen.getByText('Fotos Pendentes ou com Falha')).toBeInTheDocument();
      expect(screen.getByText(/foto local ainda não enviada/i)).toBeInTheDocument();
    });
  });

  it('3. Trata falha de rede informando problema de conexão (sem exibir mensagem genérica de fotos)', async () => {
    const { fetchWithAuth } = await import('../../services/apiClient');
    vi.mocked(fetchWithAuth).mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const readyReport = {
      sections: [
        {
          id: 'sec-1',
          name: 'Quarto',
          items: [
            {
              id: 'it-1',
              name: 'Piso',
              status: 'Bom',
              photos: [
                { id: 'p-ok', url: 'https://r2/ok.jpg', storage_key: 'ok.jpg', upload_status: 'COMPLETED' }
              ]
            }
          ]
        }
      ]
    };

    render(
      <TestWrapper initialReportData={readyReport}>
        <Header darkMode={false} setDarkMode={vi.fn()} />
      </TestWrapper>
    );

    await triggerExport();

    await waitFor(() => {
      expect(screen.getAllByText('Falha de Conexão')[0]).toBeInTheDocument();
      expect(screen.getAllByText(/Não foi possível conectar ao servidor para baixar o laudo/i)[0]).toBeInTheDocument();
      // Garante que a mensagem antiga e incorreta ("reduzir o número de fotos") NÃO foi exibida
      expect(screen.queryByText(/reduzir o número ou tamanho das fotos/i)).toBeNull();
    });
  });

  it('4. Trata sessão expirada (401/403) informando a necessidade de reautenticação', async () => {
    const { fetchWithAuth } = await import('../../services/apiClient');
    vi.mocked(fetchWithAuth).mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ detail: 'Token inválido' })
    } as any);

    const readyReport = {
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
                { id: 'p-ok2', url: 'https://r2/ok2.jpg', storage_key: 'ok2.jpg', upload_status: 'COMPLETED' }
              ]
            }
          ]
        }
      ]
    };

    render(
      <TestWrapper initialReportData={readyReport}>
        <Header darkMode={false} setDarkMode={vi.fn()} />
      </TestWrapper>
    );

    await triggerExport();

    await waitFor(() => {
      expect(screen.getAllByText('Sessão Expirada')[0]).toBeInTheDocument();
      expect(screen.getAllByText(/Sua sessão expirou. Faça login novamente para exportar o laudo/i)[0]).toBeInTheDocument();
    });
  });

  it('5. Exibe mensagem de erro específica retornada pelo backend em caso de falha no servidor', async () => {
    const { fetchWithAuth } = await import('../../services/apiClient');
    vi.mocked(fetchWithAuth).mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Erro interno ao renderizar fontes do PDF' })
    } as any);

    const readyReport = {
      sections: [
        {
          id: 'sec-1',
          name: 'Banheiro',
          items: [
            {
              id: 'it-1',
              name: 'Chuveiro',
              status: 'Bom',
              photos: []
            }
          ]
        }
      ]
    };

    render(
      <TestWrapper initialReportData={readyReport}>
        <Header darkMode={false} setDarkMode={vi.fn()} />
      </TestWrapper>
    );

    await triggerExport();

    await waitFor(() => {
      expect(screen.getAllByText('Erro ao Exportar PDF')[0]).toBeInTheDocument();
      expect(screen.getAllByText(/Erro interno ao renderizar fontes do PDF/i)[0]).toBeInTheDocument();
    });
  });
});
