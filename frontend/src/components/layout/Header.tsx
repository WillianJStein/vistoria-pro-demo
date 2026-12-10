import React, { useState } from 'react';
import { Download, Plus, ClipboardCheck, Sun, Moon, LogOut, ArrowLeft, Share2, CloudUpload } from 'lucide-react';
import { useReport } from '../../contexts/ReportContext';
import { useAuth } from '../../contexts/AuthContext';
import { useNavigate, useLocation } from 'react-router-dom';
import { ValidationModal } from '../ui/ValidationModal';
import { FeedbackModal, FeedbackType } from '../ui/FeedbackModal';
import { useToast } from '../../contexts/ToastContext';

export function Header({ darkMode, setDarkMode }: { darkMode: boolean, setDarkMode: (val: boolean) => void }) {
  const { report, handleLogoUpload, clearReport, updateMetadata } = useReport();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  
  // Modal de validação
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [missingFields, setMissingFields] = useState<string[]>([]);
  const [pendingAction, setPendingAction] = useState<'export' | 'save' | null>(null);

  // Toast e Modal de Feedback de alto padrão
  const { success: toastSuccess, error: toastError } = useToast();
  const [feedbackModal, setFeedbackModal] = useState<{
    isOpen: boolean;
    type: FeedbackType;
    title: string;
    message: string;
    badge?: string;
    buttonText?: string;
  }>({
    isOpen: false,
    type: 'success',
    title: '',
    message: ''
  });

  const isInspectionForm = location.pathname.startsWith('/vistoria') && !location.pathname.includes('/buscar-saida');

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const checkMissingFields = (): string[] => {
    const missing: string[] = [];
    if (!report.propertyZip || !report.propertyAddress || !report.propertyNumber || !report.propertyNeighborhood || !report.propertyCity || !report.propertyState) missing.push('Endereço do Imóvel Incompleto');
    if (!report.clientName) missing.push('Nome do Cliente');
    if (!report.inspectorName) missing.push('Nome do Vistoriador');
    if (!report.landlordName) missing.push('Nome do Locador');
    if (!report.tenantName) missing.push('Nome do Locatário');
    
    const hasItems = report.sections.some(s => s.items.length > 0);
    if (!hasItems) missing.push('Pelo menos um item de vistoria');
    
    return missing;
  };

  const handleExportClick = () => {
    const missing = checkMissingFields();
    if (missing.length > 0) {
      setMissingFields(missing);
      setPendingAction('export');
      setIsModalOpen(true);
    } else {
      executeExport();
    }
  };

  const handleSaveClick = () => {
    const missing = checkMissingFields();
    if (missing.length > 0) {
      setMissingFields(missing);
      setPendingAction('save');
      setIsModalOpen(true);
    } else {
      executeSave();
    }
  };

  const handleModalConfirm = () => {
    setIsModalOpen(false);
    if (pendingAction === 'export') executeExport();
    if (pendingAction === 'save') executeSave();
    setPendingAction(null);
  };

  const executeSave = async () => {
    setIsSaving(true);
    try {
      const { saveInspectionToCloud } = await import('../../services/inspectionService');
      const savedData = await saveInspectionToCloud(report);
      
      // Atualiza o estado local com o ID do backend e metadados retornados pelo servidor
      if (savedData && savedData.id) {
        if (!report.backendId) {
          updateMetadata('backendId', savedData.id);
        }
        if (savedData.inspection_code) {
          updateMetadata('inspectionCode', savedData.inspection_code);
        }
        if (savedData.status) {
          updateMetadata('status', savedData.status);
        }
        if (savedData.updated_at) {
          updateMetadata('updatedAt', savedData.updated_at);
        }
      }

      setFeedbackModal({
        isOpen: true,
        type: 'success',
        title: 'Vistoria Salva com Sucesso!',
        message: 'Todos os dados, fotos e anotações foram sincronizados e armazenados com segurança no servidor.',
        badge: 'Sincronizado na Nuvem',
        buttonText: 'Continuar'
      });
      toastSuccess('Salvo com sucesso', 'Dados sincronizados com o servidor.');
    } catch (error: any) {
      console.error(error);
      setFeedbackModal({
        isOpen: true,
        type: 'error',
        title: 'Erro ao Salvar no Servidor',
        message: error?.message || 'Ocorreu uma falha ao tentar salvar a vistoria no servidor. Verifique sua conexão e tente novamente.',
        buttonText: 'Fechar'
      });
      toastError('Erro ao salvar', 'Não foi possível sincronizar com o servidor.');
    } finally {
      setIsSaving(false);
    }
  };

  const executeExport = async () => {
    console.log('Starting export process...');

    // Validação preventiva aprofundada: identifica uploads em andamento, pendentes, com falha, locais (blob:) ou sem chave de armazenamento
    const uploadingPhotos: { section: string; item: string; photoId: string }[] = [];
    const unsyncedPhotos: { section: string; item: string; photoId: string; reason: string }[] = [];

    for (const s of report.sections) {
      for (const item of s.items) {
        for (const p of item.photos) {
          const isUploading = p.upload_status === 'UPLOADING';
          const isPending = p.upload_status === 'PENDING';
          const isFailed = p.upload_status === 'FAILED';
          const isBlobUrl = typeof p.url === 'string' && p.url.startsWith('blob:');
          const hasStorageKey = typeof p.storage_key === 'string' && p.storage_key.trim().length > 0;
          const isCompleted = p.upload_status === 'COMPLETED';

          if (isUploading) {
            uploadingPhotos.push({ section: s.name, item: item.name, photoId: p.id });
          } else if (isPending) {
            unsyncedPhotos.push({ section: s.name, item: item.name, photoId: p.id, reason: 'upload pendente' });
          } else if (isFailed) {
            unsyncedPhotos.push({ section: s.name, item: item.name, photoId: p.id, reason: 'falha no envio' });
          } else if (isCompleted && !hasStorageKey) {
            unsyncedPhotos.push({ section: s.name, item: item.name, photoId: p.id, reason: 'chave de armazenamento ausente' });
          } else if (!isCompleted) {
            if (isBlobUrl) {
              unsyncedPhotos.push({ section: s.name, item: item.name, photoId: p.id, reason: 'foto local ainda não enviada' });
            } else if (!hasStorageKey) {
              unsyncedPhotos.push({ section: s.name, item: item.name, photoId: p.id, reason: 'sem registro no armazenamento' });
            } else {
              unsyncedPhotos.push({ section: s.name, item: item.name, photoId: p.id, reason: 'upload incompleto' });
            }
          }
        }
      }
    }

    if (uploadingPhotos.length > 0) {
      const affectedItems = Array.from(new Set(uploadingPhotos.map(p => `• ${p.section} > ${p.item}`)));
      const itemsPreview = affectedItems.slice(0, 3).join('\n');
      const extraCount = affectedItems.length > 3 ? `\n... e mais ${affectedItems.length - 3} item(ns).` : '';

      setFeedbackModal({
        isOpen: true,
        type: 'warning',
        badge: 'Upload em Andamento',
        title: 'Uploads em Andamento',
        message: `Existem ${uploadingPhotos.length} foto(s) sendo enviadas para o servidor nos seguintes itens:\n${itemsPreview}${extraCount}\n\nAguarde a conclusão do envio das fotos antes de exportar o PDF para garantir que todas as imagens constem no laudo.`,
        buttonText: 'Aguardar Envio'
      });
      return;
    }

    if (unsyncedPhotos.length > 0) {
      const affectedItems = Array.from(new Set(unsyncedPhotos.map(p => `• ${p.section} > ${p.item} (${p.reason})`)));
      const itemsPreview = affectedItems.slice(0, 3).join('\n');
      const extraCount = affectedItems.length > 3 ? `\n... e mais ${affectedItems.length - 3} item(ns).` : '';

      setFeedbackModal({
        isOpen: true,
        type: 'warning',
        badge: 'Sincronização Necessária',
        title: 'Fotos Pendentes ou com Falha',
        message: `Existem ${unsyncedPhotos.length} foto(s) com status pendente, local ou com falha de envio nos seguintes itens:\n${itemsPreview}${extraCount}\n\nConecte-se à internet e aguarde o envio automático antes de exportar para evitar fotos ausentes no PDF.`,
        buttonText: 'Verificar Fotos'
      });
      return;
    }

    setIsGenerating(true);
    let active = true;

    const timeoutId = setTimeout(() => {
      if (active) {
        console.warn('Export timed out, resetting state');
        setIsGenerating(false);
      }
    }, 120000);

    try {
      // 1. Salvar no servidor primeiro para persistir alterações e ter um ID válido
      const { saveInspectionToCloud } = await import('../../services/inspectionService');
      const savedData = await saveInspectionToCloud(report);
      const inspectionId = savedData.id || report.backendId || report.id;
      
      if (!inspectionId) throw new Error('Falha ao obter ID da vistoria salva no servidor.');
      
      // 2. Baixar o PDF gerado pelo backend
      const { fetchWithAuth } = await import('../../services/apiClient');
      const pdfResponse = await fetchWithAuth(`/api/inspections/${inspectionId}/download_pdf/`);
      
      if (!pdfResponse.ok) {
        let serverErrorMsg = '';
        try {
          const errorJson = await pdfResponse.json();
          serverErrorMsg = errorJson.error || errorJson.detail || '';
        } catch {}

        if (pdfResponse.status === 401 || pdfResponse.status === 403) {
          throw new Error('Sessão expirada ou sem permissão para acessar esta vistoria.');
        } else if (pdfResponse.status === 404) {
          throw new Error('Vistoria não encontrada no servidor.');
        } else if (pdfResponse.status >= 500) {
          throw new Error(serverErrorMsg || 'O servidor encontrou um erro ao processar o PDF. Tente novamente em alguns instantes.');
        } else {
          throw new Error(serverErrorMsg || `Falha na geração do PDF (${pdfResponse.status}).`);
        }
      }
      
      const pdfBlob = await pdfResponse.blob();
      
      const safeAddress = (report.propertyAddress || '').replace(/[^a-z0-9]/gi, '_').toLowerCase();
      const fileName = `Laudo_Vistoria_${safeAddress || 'Sem_Endereco'}.pdf`;

      // Web Share API para celulares (WhatsApp, Email, etc)
      if (navigator.share && navigator.canShare) {
        const file = new File([pdfBlob], fileName, { type: 'application/pdf' });
        
        if (navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({ files: [file] });
            return;
          } catch (e: any) {
            console.log('Compartilhamento cancelado ou falhou.', e);
            if (e.name === 'AbortError') return; 
          }
        }
      }

      // Fallback para download direto no navegador
      const url = URL.createObjectURL(pdfBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

    } catch (error: any) {
      console.error('Export failed with error:', error);
      
      let displayTitle = 'Erro ao Exportar PDF';
      let displayMessage = error?.message || 'Não foi possível gerar o PDF da vistoria.';
      let feedbackType: FeedbackType = 'error';

      if (error?.message?.includes('pendente') || error?.message?.includes('envio')) {
        displayTitle = 'Fotos Pendentes de Envio';
        feedbackType = 'warning';
      } else if (error?.name === 'TypeError' || error?.message?.includes('Failed to fetch') || error?.message?.includes('NetworkError')) {
        displayTitle = 'Falha de Conexão';
        displayMessage = 'Não foi possível conectar ao servidor para baixar o laudo. Verifique sua conexão com a internet.';
      } else if (error?.message?.includes('Sessão expirada')) {
        displayTitle = 'Sessão Expirada';
        displayMessage = 'Sua sessão expirou. Faça login novamente para exportar o laudo.';
      }

      setFeedbackModal({
        isOpen: true,
        type: feedbackType,
        title: displayTitle,
        message: displayMessage,
        buttonText: 'Fechar'
      });
      toastError(displayTitle, displayMessage);
    } finally {
      active = false;
      clearTimeout(timeoutId);
      setIsGenerating(false);
    }
  };

  return (
    <>
      <header className="bg-neutral-900 dark:bg-neutral-950 text-white py-3 md:py-8 px-4 md:px-6 sticky top-0 z-50 shadow-lg border-b border-white/5">
        <div className="max-w-5xl mx-auto flex flex-row justify-between items-center gap-2 md:gap-4">
          <div className="flex items-center gap-2 md:gap-4">
            <div className="relative group">
              <div className="bg-brand-500 p-1 md:p-2 rounded-xl cursor-pointer overflow-hidden w-9 h-9 md:w-14 md:h-14 flex items-center justify-center border border-white/20 hover:border-white/40 transition-all shadow-lg shadow-brand-500/20">
                {report.companyLogo ? (
                  <img src={report.companyLogo} alt="Logo" className="max-h-full max-w-full object-contain" />
                ) : (
                  <ClipboardCheck className="w-6 h-6 md:w-8 md:h-8 text-white" />
                )}
                <input 
                  type="file" 
                  accept="image/*" 
                  onChange={handleLogoUpload}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                  title="Clique para alterar a logo"
                />
              </div>
              <div className="absolute -bottom-1 -right-1 bg-neutral-800 text-white p-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity border border-white/20">
                <Plus size={10} />
              </div>
            </div>
            <div className="hidden sm:block">
              <h1 className="text-sm md:text-2xl font-bold tracking-tight">{report.companyName}</h1>
              <p className="text-neutral-400 text-[8px] md:text-sm font-medium uppercase tracking-widest">
                Sistema de Vistoria de {report.type === 'entrada' ? 'Entrada' : 'Saída'}
              </p>
            </div>
            <div className="sm:hidden">
              <h1 className="text-sm font-bold tracking-tight leading-none">{report.companyName || 'Vistoria Pro'}</h1>
              <p className="text-neutral-400 text-[8px] font-medium uppercase tracking-widest">Vistoria</p>
            </div>
          </div>

          <div className="flex items-center gap-2 md:gap-4">
            {isInspectionForm && (
              <button
                onClick={() => navigate('/dashboard')}
                className="flex items-center gap-2 p-2 md:px-4 rounded-full bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white transition-all text-xs font-bold md:mr-2 border border-neutral-700"
                title="Voltar ao Painel"
              >
                <ArrowLeft size={16} /> <span className="hidden lg:inline">Voltar</span>
              </button>
            )}

            {user && (
              <div className="hidden lg:flex flex-col items-end mr-4">
                <span className="text-sm font-bold text-white">{user.name}</span>
                <span className="text-[10px] uppercase tracking-widest text-brand-400 font-bold">{user.role === 'admin' ? 'Administrador' : 'Vistoriador'}</span>
              </div>
            )}
            
            <button
              onClick={() => setDarkMode(!darkMode)}
              className="flex p-2 md:p-3 rounded-full bg-white/10 hover:bg-white/20 transition-all text-white border border-white/10"
              title={darkMode ? "Ativar Modo Claro" : "Ativar Modo Escuro"}
            >
              {darkMode ? <Sun size={20} /> : <Moon size={20} />}
            </button>

            {isInspectionForm && (
              <>
                <button 
                  onClick={handleSaveClick}
                  disabled={isSaving}
                  className="flex items-center gap-2 bg-neutral-800 text-white px-3 py-2 md:px-4 md:py-3 rounded-full text-xs md:text-sm font-bold hover:bg-neutral-700 transition-all disabled:opacity-50 border border-neutral-700"
                  title="Salvar na Nuvem"
                >
                  {isSaving ? (
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
                  ) : (
                    <CloudUpload size={16} className="md:w-5 md:h-5" />
                  )}
                  <span className="hidden sm:inline">{isSaving ? 'Salvando...' : 'Salvar'}</span>
                </button>

                <button 
                  onClick={handleExportClick}
                  disabled={isGenerating}
                  className="flex items-center gap-2 bg-brand-500 text-white px-3 py-2 md:px-6 md:py-3 rounded-full text-xs md:text-sm font-bold hover:bg-brand-600 transition-all disabled:opacity-50 shadow-xl shadow-brand-500/20 whitespace-nowrap"
                >
                  {isGenerating ? (
                    <div className="animate-spin rounded-full h-4 w-4 md:h-5 md:w-5 border-b-2 border-white" />
                  ) : (
                    <Share2 size={16} className="md:w-5 md:h-5" />
                  )}
                  <span className="hidden xs:inline">{isGenerating ? 'Gerando...' : 'Exportar'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <ValidationModal 
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onConfirm={handleModalConfirm}
        missingFields={missingFields}
      />

      <FeedbackModal
        isOpen={feedbackModal.isOpen}
        onClose={() => setFeedbackModal((prev) => ({ ...prev, isOpen: false }))}
        type={feedbackModal.type}
        title={feedbackModal.title}
        message={feedbackModal.message}
        badge={feedbackModal.badge}
        buttonText={feedbackModal.buttonText}
      />
    </>
  );
}
