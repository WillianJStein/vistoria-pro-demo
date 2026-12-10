import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';
import { ReportProvider, useReport } from '../../contexts/ReportContext';
import { SectionsManager } from './SectionsManager';
import * as aiVisionService from '../../services/aiVisionService';
import { mapBackendToReport } from '../../services/inspectionService';

vi.mock('../../contexts/ToastContext', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

vi.mock('../../services/aiVisionService', () => ({
  analyzeImageWithAI: vi.fn(),
}));

vi.mock('idb-keyval', () => ({
  get: vi.fn(async () => null),
  set: vi.fn(async () => {}),
  del: vi.fn(async () => {}),
}));

// Helper component para inicializar o estado com seções e fotos controladas
function TestInspectionSetup({ initialSections, children }: { initialSections: any[]; children: React.ReactNode }) {
  const { setReport, toggleSection, expandedSections } = useReport();
  const [ready, setReady] = React.useState(false);
  
  React.useEffect(() => {
    setReport(prev => ({
      ...prev,
      sections: initialSections
    }));
    initialSections.forEach(s => {
      if (!expandedSections[s.id]) {
        toggleSection(s.id);
      }
    });
    setReady(true);
  }, []);

  if (!ready) return null;
  return <>{children}</>;
}

describe('SectionsManager - Concorrência, Indicadores Visuais e Persistência de IA', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('1. Exibe o indicador "Não analisada • Analisar" para fotos sem análise', async () => {
    const testSections = [
      {
        id: 'sec-1',
        name: 'Sala de Estar',
        items: [
          {
            id: 'item-1',
            name: 'Piso de Madeira',
            status: 'Bom',
            description: '',
            photos: [
              {
                id: 'photo-1',
                url: 'blob:mock-url-1',
                analysis_status: 'nao_analisada',
                description: ''
              }
            ]
          }
        ]
      }
    ];

    render(
      <ReportProvider>
        <TestInspectionSetup initialSections={testSections}>
          <SectionsManager />
        </TestInspectionSetup>
      </ReportProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Não analisada • Analisar/i)).toBeInTheDocument();
    });
  });

  it('2. Simula quatro análises concorrentes e confirma que os quatro resultados permanecem corretamente associados a cada foto e item', async () => {
    const testSections = [
      {
        id: 'sec-1',
        name: 'Sala',
        items: [
          {
            id: 'item-1',
            name: 'Paredes',
            status: null,
            description: '',
            photos: [{ id: 'p-1', url: 'blob:p1', analysis_status: 'nao_analisada' }]
          },
          {
            id: 'item-2',
            name: 'Piso',
            status: null,
            description: '',
            photos: [{ id: 'p-2', url: 'blob:p2', analysis_status: 'nao_analisada' }]
          },
          {
            id: 'item-3',
            name: 'Porta',
            status: null,
            description: '',
            photos: [{ id: 'p-3', url: 'blob:p3', analysis_status: 'nao_analisada' }]
          },
          {
            id: 'item-4',
            name: 'Janela',
            status: null,
            description: '',
            photos: [{ id: 'p-4', url: 'blob:p4', analysis_status: 'nao_analisada' }]
          }
        ]
      }
    ];

    (aiVisionService.analyzeImageWithAI as any).mockImplementation(async (url: string, opts: any) => {
      const pId = opts?.photoId;
      return {
        item_detectado: `Item Detectado ${pId}`,
        material_aparente: 'Material Teste',
        anomalia_identificada: `Anomalia na foto ${pId}`,
        status_sugerido: 'Regular',
        legenda_curta: `Legenda Exclusiva ${pId}`,
        gravidade: 'baixa'
      };
    });

    render(
      <ReportProvider>
        <TestInspectionSetup initialSections={testSections}>
          <SectionsManager />
        </TestInspectionSetup>
      </ReportProvider>
    );

    // Localiza os botões de análise das 4 fotos
    await waitFor(() => {
      const buttons = screen.getAllByText(/Não analisada • Analisar/i);
      expect(buttons).toHaveLength(4);
    });

    const buttons = screen.getAllByText(/Não analisada • Analisar/i);

    // Dispara as quatro análises quase simultaneamente (concorrentes)
    await act(async () => {
      fireEvent.click(buttons[0]);
      fireEvent.click(buttons[1]);
      fireEvent.click(buttons[2]);
      fireEvent.click(buttons[3]);
    });

    // Aguarda a conclusão das quatro análises
    await waitFor(() => {
      const analyzedBadges = screen.getAllByText(/^Analisada$/i);
      expect(analyzedBadges).toHaveLength(4);
    });

    // Verifica que cada input de legenda de foto recebeu a sua respectiva legenda sem sobrescrever os outros
    const captionInputs = screen.getAllByPlaceholderText(/Legenda da foto.../i) as HTMLInputElement[];
    expect(captionInputs).toHaveLength(4);
    expect(captionInputs[0].value).toBe('Legenda Exclusiva p-1');
    expect(captionInputs[1].value).toBe('Legenda Exclusiva p-2');
    expect(captionInputs[2].value).toBe('Legenda Exclusiva p-3');
    expect(captionInputs[3].value).toBe('Legenda Exclusiva p-4');
  });

  it('3. Simula falha de uma análise enquanto outras são concluídas com sucesso', async () => {
    const testSections = [
      {
        id: 'sec-1',
        name: 'Cozinha',
        items: [
          {
            id: 'item-1',
            name: 'Pia',
            status: null,
            description: '',
            photos: [{ id: 'p-ok1', url: 'blob:ok1', analysis_status: 'nao_analisada' }]
          },
          {
            id: 'item-2',
            name: 'Bancada',
            status: null,
            description: '',
            photos: [{ id: 'p-fail', url: 'blob:fail', analysis_status: 'nao_analisada' }]
          },
          {
            id: 'item-3',
            name: 'Torneira',
            status: null,
            description: '',
            photos: [{ id: 'p-ok2', url: 'blob:ok2', analysis_status: 'nao_analisada' }]
          }
        ]
      }
    ];

    (aiVisionService.analyzeImageWithAI as any).mockImplementation(async (_url: string, opts: any) => {
      if (opts?.photoId === 'p-fail') {
        throw new Error('Falha de conexão com a IA');
      }
      return {
        item_detectado: `Item ${opts?.photoId}`,
        material_aparente: 'Inox',
        anomalia_identificada: 'Nenhuma',
        status_sugerido: 'Bom',
        legenda_curta: `Legenda ${opts?.photoId}`,
        gravidade: 'baixa'
      };
    });

    render(
      <ReportProvider>
        <TestInspectionSetup initialSections={testSections}>
          <SectionsManager />
        </TestInspectionSetup>
      </ReportProvider>
    );

    await waitFor(() => {
      expect(screen.getAllByText(/Não analisada • Analisar/i)).toHaveLength(3);
    });

    const buttons = screen.getAllByText(/Não analisada • Analisar/i);
    await act(async () => {
      fireEvent.click(buttons[0]);
      fireEvent.click(buttons[1]);
      fireEvent.click(buttons[2]);
    });

    // 2 concluídas com sucesso ("Analisada") e 1 com "Falha na análise"
    await waitFor(() => {
      expect(screen.getAllByText(/^Analisada$/i)).toHaveLength(2);
      expect(screen.getByText(/Falha na análise/i)).toBeInTheDocument();
    });
  });

  it('4. Reanálise com falha preserva a análise anterior e a legenda existente', async () => {
    const testSections = [
      {
        id: 'sec-1',
        name: 'Quarto',
        items: [
          {
            id: 'item-1',
            name: 'Armário Embutido',
            status: 'Bom',
            description: 'Armário em perfeito estado',
            photos: [
              {
                id: 'p-already-analyzed',
                url: 'blob:armario',
                analysis_status: 'analisada',
                description: 'Legenda Anterior Válida'
              }
            ]
          }
        ]
      }
    ];

    (aiVisionService.analyzeImageWithAI as any).mockRejectedValueOnce(new Error('Erro de timeout na reanálise'));

    render(
      <ReportProvider>
        <TestInspectionSetup initialSections={testSections}>
          <SectionsManager />
        </TestInspectionSetup>
      </ReportProvider>
    );

    // O card já exibe o status "Analisada" vindo do estado persistido
    await waitFor(() => {
      expect(screen.getByText(/^Analisada$/i)).toBeInTheDocument();
      expect(screen.getByTitle(/Reanalisar foto com IA/i)).toBeInTheDocument();
    });

    // Clica para reanalisar intencionalmente
    const reanalyzeBtn = screen.getByTitle(/Reanalisar foto com IA/i);
    await act(async () => {
      fireEvent.click(reanalyzeBtn);
    });

    // Após a falha na reanálise, o status "Analisada" DEVE continuar preservado!
    await waitFor(() => {
      expect(screen.getByText(/^Analisada$/i)).toBeInTheDocument();
    });

    // A legenda anterior também não é perdida
    const captionInput = screen.getByPlaceholderText(/Legenda da foto.../i) as HTMLInputElement;
    expect(captionInput.value).toBe('Legenda Anterior Válida');
  });

  it('5. Preserva a distinção entre photo.description, item.description e item.aiSuggestedDescription sem concatenar indiscriminadamente', async () => {
    const testSections = [
      {
        id: 'sec-1',
        name: 'Varanda',
        items: [
          {
            id: 'item-1',
            name: 'Guarda-corpo',
            status: 'Regular',
            description: 'Descrição manual inserida pelo perito',
            photos: [
              { id: 'p-1', url: 'blob:p1', analysis_status: 'nao_analisada', description: '' },
              { id: 'p-2', url: 'blob:p2', analysis_status: 'nao_analisada', description: '' }
            ]
          }
        ]
      }
    ];

    (aiVisionService.analyzeImageWithAI as any).mockImplementation(async (_url: string, opts: any) => ({
      item_detectado: 'Guarda-corpo de Alumínio',
      material_aparente: 'Alumínio',
      anomalia_identificada: `Ponto de oxidação foto ${opts?.photoId}`,
      status_sugerido: 'Regular',
      legenda_curta: `Legenda ${opts?.photoId}`,
      gravidade: 'media'
    }));

    render(
      <ReportProvider>
        <TestInspectionSetup initialSections={testSections}>
          <SectionsManager />
        </TestInspectionSetup>
      </ReportProvider>
    );

    await waitFor(() => {
      expect(screen.getAllByText(/Não analisada • Analisar/i)).toHaveLength(2);
    });

    const [btn1, btn2] = screen.getAllByText(/Não analisada • Analisar/i);
    await act(async () => {
      fireEvent.click(btn1);
    });
    await act(async () => {
      fireEvent.click(btn2);
    });

    await waitFor(() => {
      expect(screen.getAllByText(/^Analisada$/i)).toHaveLength(2);
    });

    // Verifica que a descrição manual do perito foi mantida intacta e NÃO foi concatenada indiscriminadamente
    const textarea = screen.getByPlaceholderText(/Descreva o estado detalhado deste item.../i) as HTMLTextAreaElement;
    expect(textarea.value).toBe('Descrição manual inserida pelo perito');

    // A sugestão da IA é exibida separadamente em seu próprio componente com opção de copiar
    expect(screen.getByText(/Sugestão da IA para o Item/i)).toBeInTheDocument();
    expect(screen.getByText(/Copiar para Descrição/i)).toBeInTheDocument();
  });

  it('6. mapBackendToReport mapeia corretamente analysis_status, sugestões de IA e metadados ao reabrir vistoria', () => {
    const backendData = {
      id: 'insp-123',
      type: 'entrada',
      company_name: 'Imobiliária Demo',
      sections: [
        {
          id: 's-1',
          name: 'Sala',
          items: [
            {
              id: 'i-1',
              name: 'Porta',
              status: 'Bom',
              description: 'Porta de madeira maciça',
              analysis_status: 'analisada',
              ai_suggested_status: 'Bom',
              ai_suggested_description: 'Item: Porta (Madeira)\nObservações: Nenhuma anomalia',
              photos: [
                {
                  id: 'ph-1',
                  storage_key: 'tenant/1/inspection/insp-123/photo/ph-1.jpg',
                  url: 'https://r2.vistoria/ph-1.jpg',
                  analysis_status: 'analisada',
                  description: 'Porta frontal'
                },
                {
                  id: 'ph-2',
                  storage_key: 'tenant/1/inspection/insp-123/photo/ph-2.jpg',
                  url: 'https://r2.vistoria/ph-2.jpg',
                  analysis_status: 'falha',
                  description: ''
                }
              ]
            }
          ]
        }
      ]
    };

    const report = mapBackendToReport(backendData);

    expect(report.id).toBe('insp-123');
    expect(report.sections[0].items[0].analysis_status).toBe('analisada');
    expect(report.sections[0].items[0].aiSuggestedStatus).toBe('Bom');
    expect(report.sections[0].items[0].aiSuggestedDescription).toBe('Item: Porta (Madeira)\nObservações: Nenhuma anomalia');
    
    // Fotos individuais preservam seus status persistidos
    expect(report.sections[0].items[0].photos[0].analysis_status).toBe('analisada');
    expect(report.sections[0].items[0].photos[0].description).toBe('Porta frontal');
    expect(report.sections[0].items[0].photos[1].analysis_status).toBe('falha');
  });
});
