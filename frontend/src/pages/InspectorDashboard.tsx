import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useReport } from '../contexts/ReportContext';
import { useToast } from '../contexts/ToastContext';
import { useNavigate } from 'react-router-dom';
import { Header } from '../components/layout/Header';
import { FileText, Plus, Clock, ArrowRight, ExternalLink, Calendar, MapPin, User as UserIcon } from 'lucide-react';
import { motion } from 'framer-motion';
import { useDarkMode } from '../hooks/useDarkMode';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { listInspections } from '../services/inspectionService';
import { fetchWithAuth } from '../services/apiClient';
import { InspectionListItem } from '../types';

export function InspectorDashboard() {
  const { user } = useAuth();
  const { report, startNewInspection, isLoaded } = useReport();
  const { error: toastError, success: toastSuccess } = useToast();
  const [darkMode, setDarkMode] = useDarkMode();
  const navigate = useNavigate();
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);

  const [inspections, setInspections] = useState<InspectionListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Verifica se existe um rascunho com dados reais preenchidos
  const hasDraft = isLoaded && (
    report.clientName.trim() !== '' || 
    report.propertyAddress.trim() !== '' ||
    report.sections.some(s => s.items.some(i => i.photos.length > 0 || i.description.trim() !== ''))
  );

  const fetchInspectionsList = async () => {
    try {
      setLoading(true);
      const data = await listInspections();
      setInspections(data);
    } catch (err) {
      console.error('Erro ao buscar vistorias do vistoriador:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchInspectionsList();
  }, []);

  const handleStartNewInspection = async () => {
    const newId = await startNewInspection();
    setIsConfirmModalOpen(false);
    navigate(`/vistoria/${newId}`);
  };

  const handleNewInspectionClick = () => {
    if (hasDraft) {
      setIsConfirmModalOpen(true);
      return;
    }
    handleStartNewInspection();
  };

  const handleContinueDraft = () => {
    navigate('/vistoria/nova');
  };

  const handleOpenInspection = (id: string) => {
    navigate(`/vistoria/${id}`);
  };

  const handleDownloadPdf = async (e: React.MouseEvent, inspection: InspectionListItem) => {
    e.stopPropagation();
    if (downloadingId) return;
    setDownloadingId(inspection.id);
    try {
      const response = await fetchWithAuth(`/api/inspections/${inspection.id}/download_pdf/`);
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          toastError('Sessão Expirada', 'Sua sessão expirou ou você não tem permissão para acessar esta vistoria.');
        } else if (response.status === 404) {
          toastError('Vistoria não encontrada', 'A vistoria solicitada não foi encontrada no servidor.');
        } else {
          let errorMsg = 'Falha ao baixar o laudo em PDF.';
          try {
            const data = await response.json();
            if (data.error) errorMsg = data.error;
          } catch {}
          toastError('Erro no Download', errorMsg);
        }
        return;
      }

      const blob = await response.blob();
      const safeAddress = (inspection.property_address || '').replace(/[^a-z0-9]/gi, '_').toLowerCase();
      const fileName = `Laudo_Vistoria_${safeAddress || inspection.id.slice(0, 8)}.pdf`;

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toastSuccess('Download Concluído', 'O laudo foi baixado com sucesso.');
    } catch (err: any) {
      console.error('Erro ao baixar PDF:', err);
      toastError('Erro de Conexão', 'Não foi possível conectar ao servidor para baixar o laudo.');
    } finally {
      setDownloadingId(null);
    }
  };

  const getStatusBadge = (status?: string) => {
    switch (status) {
      case 'concluida':
        return <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 uppercase tracking-wider">Concluída</span>;
      case 'aguardando_revisao':
        return <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 uppercase tracking-wider">Revisão</span>;
      case 'pendente':
        return <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 uppercase tracking-wider">Pendente</span>;
      default:
        return <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400 uppercase tracking-wider">Rascunho</span>;
    }
  };

  return (
    <div className={`min-h-screen bg-neutral-50 dark:bg-neutral-950 font-sans text-neutral-900 dark:text-neutral-100 transition-colors duration-200`}>
      <Header darkMode={darkMode} setDarkMode={setDarkMode} />

      <main className="max-w-5xl mx-auto px-6 py-10">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-10">
          <div>
            <h1 className="text-3xl font-black uppercase tracking-tight">Minhas Vistorias</h1>
            <p className="text-neutral-500 dark:text-neutral-400 font-medium">Bem-vindo, {user?.name}</p>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto">
            <button 
              onClick={() => navigate('/vistoria/buscar-saida')}
              className="flex items-center justify-center gap-2 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-900 dark:text-white px-6 py-3.5 rounded-2xl font-bold uppercase tracking-widest text-xs hover:border-brand-500 hover:text-brand-500 transition-all shadow-sm"
            >
              <ArrowRight size={16} /> Nova Vistoria de Saída
            </button>
            <button 
              onClick={handleNewInspectionClick}
              className="flex items-center justify-center gap-2 bg-brand-500 text-white px-6 py-3.5 rounded-2xl font-bold uppercase tracking-widest text-xs hover:bg-brand-600 transition-colors shadow-lg shadow-brand-500/25"
            >
              <Plus size={16} /> Nova Vistoria (Entrada)
            </button>
          </div>
        </div>

        {/* Card Rascunho Pendente (se houver dados reais preenchidos) */}
        {hasDraft && (
          <div className="mb-10">
            <h2 className="text-xs font-bold uppercase tracking-widest text-neutral-400 mb-3">Rascunho em Andamento</h2>
            <motion.div 
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-white dark:bg-neutral-900 p-6 rounded-3xl border border-orange-200 dark:border-orange-900/30 shadow-sm relative overflow-hidden group cursor-pointer hover:border-orange-400 transition-colors"
              onClick={handleContinueDraft}
            >
              <div className="absolute top-0 right-0 w-32 h-32 bg-orange-500/5 rounded-full -mr-16 -mt-16 group-hover:scale-110 transition-transform" />
              <div className="flex items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-2">
                  <div className="p-2 bg-orange-100 dark:bg-orange-900/30 text-orange-500 rounded-xl">
                    <Clock size={18} />
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-orange-500">Rascunho Local Ativo</span>
                </div>
                <div className="flex items-center gap-1 text-orange-500 text-xs font-bold">
                  Continuar Edição <ArrowRight size={14} />
                </div>
              </div>
              <h3 className="font-bold text-lg mb-1">
                {report.propertyAddress ? `${report.propertyAddress}, ${report.propertyNumber}` : 'Vistoria em andamento'}
              </h3>
              <p className="text-sm text-neutral-500">
                {report.clientName ? `Cliente: ${report.clientName}` : 'Cliente não informado'} 
                {' · '}{report.sections.length} cômodo(s)
              </p>
            </motion.div>
          </div>
        )}

        {/* Vistorias Salvas no Servidor */}
        <div>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xs font-bold uppercase tracking-widest text-neutral-400">Vistorias Salvas na Nuvem</h2>
            <span className="text-xs font-bold text-neutral-500">{inspections.length} registro(s)</span>
          </div>

          {loading ? (
            <div className="bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 p-12 flex flex-col items-center justify-center text-center">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-500 mb-3" />
              <p className="text-sm font-medium text-neutral-500">Carregando vistorias do servidor...</p>
            </div>
          ) : inspections.length === 0 ? (
            <div className="bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 p-12 flex flex-col items-center justify-center text-center">
              <FileText size={40} className="text-neutral-300 dark:text-neutral-700 mb-3" />
              <p className="text-base font-bold text-neutral-800 dark:text-neutral-200 mb-1">Nenhuma vistoria salva na nuvem</p>
              <p className="text-sm text-neutral-500 max-w-sm mb-6">Suas vistorias salvas no servidor aparecerão aqui automaticamente.</p>
              <button
                onClick={handleNewInspectionClick}
                className="px-6 py-2.5 bg-brand-500 text-white rounded-xl text-xs font-bold uppercase tracking-wider hover:bg-brand-600 transition-colors"
              >
                Criar Primeira Vistoria
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {inspections.map((row) => (
                <motion.div
                  key={row.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  onClick={() => handleOpenInspection(row.id)}
                  className="bg-white dark:bg-neutral-900 p-5 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-sm hover:border-brand-500/50 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between group"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-1 rounded-md text-[10px] font-mono font-bold bg-brand-50 dark:bg-brand-900/20 text-brand-600 dark:text-brand-400 tracking-wider">
                          {row.inspection_code || `#${row.inspection_number || row.id.slice(0, 8)}`}
                        </span>
                        <span className="text-[10px] font-bold uppercase tracking-widest text-neutral-500 bg-neutral-100 dark:bg-neutral-800 px-2 py-1 rounded-md">
                          {row.type || 'Entrada'}
                        </span>
                      </div>
                      {getStatusBadge(row.status)}
                    </div>

                    <h3 className="font-bold text-base text-neutral-900 dark:text-white mb-1 group-hover:text-brand-500 transition-colors line-clamp-1">
                      {row.property_address ? `${row.property_address}${row.property_number ? `, ${row.property_number}` : ''}` : 'Endereço não informado'}
                    </h3>

                    <div className="space-y-1 mb-4 text-xs text-neutral-500 dark:text-neutral-400">
                      {row.client_name && (
                        <p className="flex items-center gap-1.5 line-clamp-1">
                          <UserIcon size={13} className="text-neutral-400 shrink-0" />
                          <span>Cliente: <strong className="text-neutral-700 dark:text-neutral-300 font-medium">{row.client_name}</strong></span>
                        </p>
                      )}
                      {row.date && (
                        <p className="flex items-center gap-1.5">
                          <Calendar size={13} className="text-neutral-400 shrink-0" />
                          <span>Data: {new Date(row.date).toLocaleDateString('pt-BR')}</span>
                        </p>
                      )}
                      {row.property_neighborhood && (
                        <p className="flex items-center gap-1.5 line-clamp-1">
                          <MapPin size={13} className="text-neutral-400 shrink-0" />
                          <span>{row.property_neighborhood}{row.property_city ? ` - ${row.property_city}` : ''}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-neutral-100 dark:border-neutral-800/80 mt-2">
                    <span className="text-xs font-bold text-brand-500 flex items-center gap-1 group-hover:underline">
                      Abrir / Editar <ArrowRight size={14} />
                    </span>

                    <button
                      onClick={(e) => handleDownloadPdf(e, row)}
                      disabled={downloadingId === row.id}
                      className="p-2 text-neutral-400 hover:text-brand-500 hover:bg-brand-50 dark:hover:bg-brand-900/20 rounded-xl transition-colors disabled:opacity-50"
                      title="Baixar PDF"
                    >
                      {downloadingId === row.id ? (
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-brand-500" />
                      ) : (
                        <FileText size={18} />
                      )}
                    </button>
                  </div>
                </motion.div>
              ))}
            </div>
          )}
        </div>
      </main>

      <ConfirmModal
        isOpen={isConfirmModalOpen}
        onClose={() => setIsConfirmModalOpen(false)}
        onConfirm={handleStartNewInspection}
        title="Iniciar Nova Vistoria?"
        message="Seu rascunho atual continuará salvo localmente no celular. Deseja iniciar uma nova vistoria limpa agora?"
        confirmText="Iniciar Nova Vistoria"
        cancelText="Continuar Rascunho"
      />
    </div>
  );
}
