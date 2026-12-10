import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Header } from '../components/layout/Header';
import { useDarkMode } from '../hooks/useDarkMode';
import { useToast } from '../contexts/ToastContext';
import { analyzeExitPhoto, checkJobStatus, AIAnalyzeExitPhotoResult, AIDeltaAnalysisResult } from '../services/aiVisionService';
import { createLocalPhoto, uploadPhotoWorkflow, revokePhotoUrl } from '../services/photoStorageService';
import { fetchWithAuth } from '../services/apiClient';
import { 
  Camera, ChevronDown, ChevronUp, Building2, Loader2, 
  ArrowLeft, CheckCircle2, AlertTriangle, HelpCircle, ArrowUpDown, X,
  Save, Edit3, Check, RefreshCw, AlertOctagon
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

interface EntryPhoto {
  id: string;
  url: string;
  description: string;
}

interface EntryItem {
  id: string;
  name: string;
  status: string;
  description: string;
  photos: EntryPhoto[];
}

interface EntrySection {
  id: string;
  name: string;
  items: EntryItem[];
}

interface EntryInspection {
  id: string;
  type: string;
  company_name: string;
  property_address: string;
  property_number: string;
  property_city: string;
  property_state: string;
  tenant_name: string;
  landlord_name: string;
  date: string;
  sections: EntrySection[];
}

interface ExitItemState {
  entryItemId: string;
  name: string;
  entryStatus: string;
  entryDescription: string;
  entryPhotos: EntryPhoto[];
  exitPhoto: string | null;
  exitPhotoId?: string;
  exitPhotoStatus?: string;
  analyzing: boolean;
  analysisFailed: boolean;
  analysisError?: string;
  individualStatus?: 'processing' | 'completed' | 'failed' | 'not_applicable';
  deltaStatus?: 'processing' | 'completed' | 'failed' | 'not_applicable';
  deltaResult: AIDeltaAnalysisResult | null;
  confirmedStatus: string | null;
  confirmedDescription: string | null;
  isCorrectingManually: boolean;
}

interface ExitSectionState {
  entrySectionId: string;
  name: string;
  items: ExitItemState[];
  expanded: boolean;
}

const classificationLabels: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  'sem_alteracao_relevante': { label: 'Sem alteração', color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800', icon: <CheckCircle2 size={14} /> },
  'preexistente_sem_alteracao': { label: 'Preexistente', color: 'text-blue-600 bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800', icon: <CheckCircle2 size={14} /> },
  'novo': { label: 'Novo', color: 'text-rose-600 bg-rose-50 dark:bg-rose-900/20 border-rose-200 dark:border-rose-800', icon: <AlertTriangle size={14} /> },
  'agravamento': { label: 'Agravamento', color: 'text-orange-600 bg-orange-50 dark:bg-orange-900/20 border-orange-200 dark:border-orange-800', icon: <ArrowUpDown size={14} /> },
  'indeterminado': { label: 'Indeterminado', color: 'text-neutral-600 bg-neutral-100 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700', icon: <HelpCircle size={14} /> },
};

export function ExitInspectionPage() {
  const { entryId } = useParams<{ entryId: string }>();
  const [darkMode, setDarkMode] = useDarkMode();
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const navigate = useNavigate();

  const [entryInspection, setEntryInspection] = useState<EntryInspection | null>(null);
  const [sections, setSections] = useState<ExitSectionState[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  useEffect(() => {
    if (!entryId) return;

    const loadEntry = async () => {
      try {
        const response = await fetchWithAuth(`/api/inspections/${entryId}/`);
        if (!response.ok) throw new Error('Vistoria não encontrada');
        const data: EntryInspection = await response.json();
        setEntryInspection(data);

        const exitSections: ExitSectionState[] = data.sections.map(section => ({
          entrySectionId: section.id,
          name: section.name,
          expanded: true,
          items: section.items.map(item => ({
            entryItemId: item.id,
            name: item.name,
            entryStatus: item.status,
            entryDescription: item.description,
            entryPhotos: item.photos,
            exitPhoto: null,
            exitPhotoId: undefined,
            exitPhotoStatus: undefined,
            analyzing: false,
            analysisFailed: false,
            analysisError: undefined,
            individualStatus: undefined,
            deltaStatus: undefined,
            deltaResult: null,
            confirmedStatus: null,
            confirmedDescription: null,
            isCorrectingManually: false,
          })),
        }));
        setSections(exitSections);
      } catch (error: any) {
        toastError('Erro', error.message || 'Não foi possível carregar a vistoria de entrada');
        navigate('/vistoria/buscar-saida');
      } finally {
        setLoading(false);
      }
    };

    loadEntry();
  }, [entryId]);

  // Rastreia Object URLs ativas para cleanup seguro
  const activeObjectUrls = React.useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      // Cleanup final no unmount apenas
      activeObjectUrls.current.forEach(url => {
        revokePhotoUrl(url);
      });
      activeObjectUrls.current.clear();
    };
  }, []); // Executa apenas no unmount

  const toggleSection = (idx: number) => {
    setSections(prev => prev.map((s, i) => i === idx ? { ...s, expanded: !s.expanded } : s));
  };

  const handleExitPhotoCapture = async (sectionIdx: number, itemIdx: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      toastInfo('Processando imagem', 'Normalizando imagem...');
      const localPhoto = await createLocalPhoto(file, entryId || 'draft');
      activeObjectUrls.current.add(localPhoto.url);
      
      setSections(prev => prev.map((s, si) =>
        si === sectionIdx
          ? {
              ...s,
              items: s.items.map((item, ii) => {
                if (ii === itemIdx) {
                  // Limpa a URL anterior se houver
                  if (item.exitPhoto) {
                    revokePhotoUrl(item.exitPhoto);
                    activeObjectUrls.current.delete(item.exitPhoto);
                  }
                  return { 
                    ...item, 
                    exitPhoto: localPhoto.url, 
                    exitPhotoId: localPhoto.id,
                    exitPhotoStatus: localPhoto.upload_status,
                    deltaResult: null, 
                    confirmedStatus: null, 
                    confirmedDescription: null 
                  };
                }
                return item;
              }),
            }
          : s
      ));

      toastInfo('Enviando...', 'Fazendo upload da foto');
      const uploadedPhoto = await uploadPhotoWorkflow(localPhoto);
      
      setSections(prev => prev.map((s, si) =>
        si === sectionIdx
          ? {
              ...s,
              items: s.items.map((item, ii) =>
                ii === itemIdx ? { ...item, exitPhotoStatus: uploadedPhoto.upload_status } : item
              ),
            }
          : s
      ));
      
      if (uploadedPhoto.upload_status === 'COMPLETED') {
        toastSuccess('Upload concluído', 'A foto foi enviada com sucesso.');
      } else {
        toastError('Erro no upload', 'Não foi possível enviar a foto.');
      }
    } catch (err: any) {
      toastError('Erro', err.message || 'Falha ao processar imagem');
    }
  };

  const isMounted = React.useRef(true);
  const activePolls = React.useRef<Set<string>>(new Set());
  const processingRefs = React.useRef<Record<string, boolean>>({});

  useEffect(() => {
    return () => {
      isMounted.current = false;
      activePolls.current.clear();
    };
  }, []);

  const handleJobFinished = (sectionIdx: number, itemIdx: number, jobType: 'individual' | 'delta', jobStatus: any) => {
    setSections(prev => prev.map((s, si) => {
      if (si !== sectionIdx) return s;
      
      return {
        ...s,
        items: s.items.map((it, ii) => {
          if (ii !== itemIdx) return it;
          
          let updatedIt = { ...it };
          
          if (jobType === 'delta') {
             updatedIt.deltaStatus = jobStatus.status;
             if (jobStatus.status === 'completed') {
               updatedIt.deltaResult = jobStatus.result;
               toastSuccess('Análise concluída', 'IA comparativa finalizada.');
             } else if (jobStatus.status === 'failed') {
               updatedIt.analysisFailed = true;
               updatedIt.analysisError = jobStatus.message;
               toastError('Falha na IA', jobStatus.message || 'Erro na análise comparativa.');
             }
          } else {
             updatedIt.individualStatus = jobStatus.status;
             if (jobStatus.status === 'failed') {
               toastError('Falha no Individual', jobStatus.message || 'Erro na análise individual.');
             }
          }
          
          const isIndividualProcessing = updatedIt.individualStatus === 'processing';
          const isDeltaProcessing = updatedIt.deltaStatus === 'processing';
          updatedIt.analyzing = isIndividualProcessing || isDeltaProcessing;
          
          const itemKey = `${sectionIdx}-${itemIdx}`;
          if (!updatedIt.analyzing) {
            processingRefs.current[itemKey] = false;
          }
          
          return updatedIt;
        })
      };
    }));
  };

  const pollJob = async (sectionIdx: number, itemIdx: number, jobId: string, jobType: 'individual' | 'delta') => {
    if (activePolls.current.has(jobId)) return;
    activePolls.current.add(jobId);

    let baseBackoff = 2000;

    const check = async () => {
      if (!isMounted.current || !activePolls.current.has(jobId)) return;

      try {
        const jobStatus = await checkJobStatus(jobId);
        
        // Reset backoff on success
        baseBackoff = 2000;

        if (jobStatus.status === 'completed' || jobStatus.status === 'failed') {
          activePolls.current.delete(jobId);
          handleJobFinished(sectionIdx, itemIdx, jobType, jobStatus);
          return;
        }
      } catch (err: any) {
        console.error("Polling error", err);
        
        // Handle 403, 404, 413 -> Stop polling completely
        if (err.statusCode === 403 || err.statusCode === 404 || err.statusCode === 413) {
           activePolls.current.delete(jobId);
           handleJobFinished(sectionIdx, itemIdx, jobType, { status: 'failed', message: err.message });
           return;
        }
        
        // Handle 429
        if (err.statusCode === 429) {
           const retryAfterSeconds = err.retryAfterSeconds;
           if (retryAfterSeconds) {
              baseBackoff = retryAfterSeconds * 1000;
           } else {
              baseBackoff = Math.min(baseBackoff * 2, 30000); // Max 30s backoff
           }
        } else {
           // Network error or 5xx -> backoff
           baseBackoff = Math.min(baseBackoff * 2, 30000); // Max 30s backoff
        }
      }
      
      if (isMounted.current && activePolls.current.has(jobId)) {
        setTimeout(check, baseBackoff);
      }
    };
    
    setTimeout(check, baseBackoff);
  };

  const handleAnalysisResult = (sectionIdx: number, itemIdx: number, result: AIAnalyzeExitPhotoResult) => {
     setSections(prev => prev.map((s, si) => {
        if (si !== sectionIdx) return s;
        return {
           ...s,
           items: s.items.map((it, ii) => {
              if (ii !== itemIdx) return it;
              
              let updatedIt = { ...it };
              
              updatedIt.individualStatus = result.individual.status as any;
              updatedIt.deltaStatus = result.delta.status as any;
              
              if (result.delta.status === 'completed') {
                 updatedIt.deltaResult = result.delta.result || null;
                 toastSuccess('Análise concluída', 'IA comparativa finalizada.');
              } else if (result.delta.status === 'failed') {
                 updatedIt.analysisFailed = true;
                 updatedIt.analysisError = result.delta.error || 'Erro';
                 toastError('Falha na IA', result.delta.error || 'Erro na análise comparativa.');
              } else if (result.delta.status === 'not_applicable') {
                 updatedIt.analysisFailed = true;
                 updatedIt.analysisError = 'Delta não aplicável';
                 toastInfo('Sem Comparação', result.ambiguity_warning || 'Não foi possível fazer a análise comparativa (delta não aplicável).');
              }
              
              if (result.individual.status === 'failed') {
                 toastError('Falha na IA', result.individual.error || 'Erro na análise individual.');
              }
              
              const isIndProcessing = result.individual.status === 'processing';
              const isDeltaProcessing = result.delta.status === 'processing';
              updatedIt.analyzing = isIndProcessing || isDeltaProcessing;
              
              const itemKey = `${sectionIdx}-${itemIdx}`;
              if (!updatedIt.analyzing) {
                processingRefs.current[itemKey] = false;
              }
              
              return updatedIt;
           })
        };
     }));
     
     if (result.individual.status === 'processing' && result.individual.job_id) {
        pollJob(sectionIdx, itemIdx, result.individual.job_id, 'individual');
     }
     if (result.delta.status === 'processing' && result.delta.job_id) {
        pollJob(sectionIdx, itemIdx, result.delta.job_id, 'delta');
     }
  };

  const handleAnalyzePhoto = async (sectionIdx: number, itemIdx: number, reanalyze: boolean = false) => {
    const item = sections[sectionIdx].items[itemIdx];
    const entryPhoto = item.entryPhotos[0];
    const itemKey = `${sectionIdx}-${itemIdx}`;
    
    if (activePolls.current.size > 0 && item.analyzing) {
      return;
    }

    if (processingRefs.current[itemKey]) {
      return;
    }

    processingRefs.current[itemKey] = true;

    if (!entryPhoto?.url) {
      toastError('Sem foto de entrada', 'Não há foto de entrada para comparar.');
      return;
    }
    if (!item.exitPhoto) return;

    setSections(prev => prev.map((s, si) =>
      si === sectionIdx
        ? { ...s, items: s.items.map((it, ii) => ii === itemIdx ? { ...it, analyzing: true, analysisFailed: false, analysisError: undefined } : it) }
        : s
    ));

    toastInfo('Analisando...', 'A IA está comparando as fotos.');

    try {
      if (!item.exitPhotoId) {
        toastError('Erro', 'A foto ainda não foi processada.');
        return;
      }
      
      if (item.exitPhotoStatus !== 'COMPLETED') {
        toastError('Aguarde', 'O upload da foto ainda não foi concluído.');
        return;
      }

      const result = await analyzeExitPhoto(
        item.entryItemId,
        item.exitPhotoId,
        'frontal',
        'image/jpeg',
        '',
        reanalyze
      );

      handleAnalysisResult(sectionIdx, itemIdx, result);

    } catch (error: any) {
      processingRefs.current[itemKey] = false;
      toastError('Falha na IA', error?.message || 'Erro ao iniciar análise.');
      setSections(prev => prev.map((s, si) =>
        si === sectionIdx
          ? { ...s, items: s.items.map((it, ii) => ii === itemIdx ? { ...it, analyzing: false, analysisFailed: true, analysisError: error?.message } : it) }
          : s
      ));
    }
  };

  const deriveStatusFromDelta = (delta: AIDeltaAnalysisResult, entryStatus: string) => {
    if (delta.classificacao_comparativa === 'novo' || delta.classificacao_comparativa === 'agravamento') return 'Ruim';
    if (delta.classificacao_comparativa === 'sem_alteracao_relevante' || delta.classificacao_comparativa === 'preexistente_sem_alteracao') return entryStatus;
    return null;
  };

  const handleConfirmSuggestion = (sectionIdx: number, itemIdx: number) => {
    setSections(prev => prev.map((s, si) =>
      si === sectionIdx
        ? {
            ...s,
            items: s.items.map((item, ii) => {
              if (ii !== itemIdx || !item.deltaResult) return item;
              const derived = deriveStatusFromDelta(item.deltaResult, item.entryStatus);
              if (!derived) {
                toastInfo('Ação necessária', 'Resultado indeterminado. Por favor, corrija manualmente.');
                return { ...item, isCorrectingManually: true };
              }
              return {
                ...item,
                confirmedStatus: derived,
                confirmedDescription: item.deltaResult.descricao_comparativa,
                isCorrectingManually: false
              };
            }),
          }
        : s
    ));
  };

  const toggleManualCorrection = (sectionIdx: number, itemIdx: number) => {
    setSections(prev => prev.map((s, si) =>
      si === sectionIdx
        ? {
            ...s,
            items: s.items.map((it, ii) => ii === itemIdx ? { ...it, isCorrectingManually: !it.isCorrectingManually } : it)
          }
        : s
    ));
  };

  const handleSaveManualCorrection = (sectionIdx: number, itemIdx: number, status: string, desc: string) => {
    setSections(prev => prev.map((s, si) =>
      si === sectionIdx
        ? {
            ...s,
            items: s.items.map((it, ii) => ii === itemIdx ? { 
              ...it, 
              confirmedStatus: status, 
              confirmedDescription: desc,
              isCorrectingManually: false 
            } : it)
          }
        : s
    ));
  };

  const handleSaveExitInspection = async () => {
    if (!entryInspection) return;
    
    // Validate if there are pending items
    const pendingItems = sections.flatMap(s => s.items).filter(i => !i.confirmedStatus);
    if (pendingItems.length > 0) {
      toastError('Vistoria Incompleta', `Existem ${pendingItems.length} itens aguardando confirmação humana.`);
      return;
    }

    setSaving(true);

    try {
      const payload = {
        type: 'saida',
        linked_entry_inspection: entryInspection.id,
        company_name: entryInspection.company_name,
        property_address: entryInspection.property_address,
        property_number: entryInspection.property_number,
        property_city: entryInspection.property_city,
        property_state: entryInspection.property_state,
        tenant_name: entryInspection.tenant_name,
        landlord_name: entryInspection.landlord_name,
        date: new Date().toISOString().split('T')[0],
        sections: sections.map(s => ({
          name: s.name,
          items: s.items.map(item => ({
            name: item.name,
            status: item.confirmedStatus,
            description: item.confirmedDescription || '',
            entry_status: item.entryStatus,
            entry_description: item.entryDescription,
            status_changed: item.confirmedStatus !== item.entryStatus,
            photos: item.exitPhoto ? [{ url: item.exitPhoto, description: 'Foto de saída' }] : [],
          })),
        })),
      };

      const response = await fetchWithAuth('/api/inspections/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(JSON.stringify(errorData));
      }

      toastSuccess('Vistoria de saída salva', 'Todos os dados e análises foram registrados com sucesso.');
      navigate('/dashboard');
    } catch (error: any) {
      toastError('Erro ao salvar', error?.message || 'Não foi possível salvar a vistoria de saída.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 flex items-center justify-center">
        <Loader2 size={40} className="text-brand-500 animate-spin" />
      </div>
    );
  }

  if (!entryInspection) return null;

  const totalItems = sections.reduce((acc, s) => acc + s.items.length, 0);
  const confirmedItems = sections.reduce((acc, s) => acc + s.items.filter(i => i.confirmedStatus).length, 0);

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 font-sans text-neutral-900 dark:text-neutral-100 pb-32 transition-colors duration-200">
      <Header darkMode={darkMode} setDarkMode={setDarkMode} />

      <main className="max-w-5xl mx-auto px-4 md:px-6 py-8 md:py-10">
        <div className="mb-8">
          <button
            onClick={() => navigate('/vistoria/buscar-saida')}
            className="flex items-center gap-2 text-xs font-bold text-neutral-500 hover:text-neutral-800 dark:hover:text-white uppercase tracking-widest mb-4 transition-colors"
          >
            <ArrowLeft size={14} /> Voltar à busca
          </button>
          <h1 className="text-2xl md:text-3xl font-black uppercase tracking-tight mb-1">Vistoria de Saída</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            {entryInspection.property_address}, {entryInspection.property_number} — {entryInspection.property_city}/{entryInspection.property_state}
          </p>
          <p className="text-xs text-neutral-400 dark:text-neutral-500 mt-1">
            Inquilino: {entryInspection.tenant_name || '—'} | Entrada: {entryInspection.date || '—'}
          </p>

          {/* Progresso de Confirmação (Somente status CONFIRMADOS) */}
          <div className="mt-4 bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 p-4 flex items-center gap-4">
            <div className="flex-1">
              <div className="flex justify-between text-xs font-bold text-neutral-500 mb-2">
                <span>Progresso (Confirmados pelo Vistoriador)</span>
                <span>{confirmedItems}/{totalItems} itens</span>
              </div>
              <div className="h-2 bg-neutral-100 dark:bg-neutral-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-brand-500 rounded-full transition-all duration-500"
                  style={{ width: totalItems > 0 ? `${(confirmedItems / totalItems) * 100}%` : '0%' }}
                />
              </div>
              {confirmedItems < totalItems && (
                <p className="text-[10px] text-amber-600 dark:text-amber-500 mt-2 font-semibold">Resumo Parcial - Existem itens pendentes de confirmação humana.</p>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-4">
          {sections.map((section, sIdx) => (
            <div key={section.entrySectionId} className="bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 overflow-hidden">
              <div
                className="p-4 md:p-5 flex items-center justify-between cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800/30 transition-colors"
                onClick={() => toggleSection(sIdx)}
              >
                <div className="flex items-center gap-3">
                  <div className="bg-brand-50 dark:bg-brand-900/20 p-2 rounded-xl text-brand-600 dark:text-brand-400">
                    <Building2 size={18} />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm md:text-base">{section.name}</h3>
                    <p className="text-[10px] text-neutral-400 uppercase tracking-widest">
                      {section.items.filter(i => i.confirmedStatus).length}/{section.items.length} confirmados
                    </p>
                  </div>
                </div>
                <div className="text-neutral-400">
                  {section.expanded ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                </div>
              </div>

              <AnimatePresence>
                {section.expanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="overflow-hidden"
                  >
                    <div className="p-4 md:p-5 pt-0 space-y-5 border-t border-neutral-100 dark:border-neutral-800/50">
                      {section.items.map((item, iIdx) => {
                        const hasAI = !!item.deltaResult;
                        const hasFallback = item.deltaResult?.raw_response?._fallback_info?.fallback_used;
                        const evidenceInsufficient = item.deltaResult?.ai_evidence_insufficient;
                        const requiresReview = item.deltaResult?.requires_human_review || hasFallback;
                        
                        return (
                          <div key={item.entryItemId} className={`p-4 md:p-5 bg-neutral-50 dark:bg-neutral-800/20 rounded-2xl border ${item.confirmedStatus ? 'border-brand-300 dark:border-brand-700' : 'border-neutral-200 dark:border-neutral-800'} space-y-4`}>
                            {/* Item Header */}
                            <div className="flex flex-wrap items-center justify-between gap-4">
                              <div className="flex items-center gap-2">
                                <div className="w-7 h-7 rounded-full bg-brand-500 text-white flex items-center justify-center text-xs font-bold">
                                  {iIdx + 1}
                                </div>
                                <div>
                                  <h4 className="font-bold text-sm">{item.name}</h4>
                                  <p className="text-[10px] text-neutral-400">
                                    Entrada: {item.entryStatus} — {item.entryDescription || 'Sem observações'}
                                  </p>
                                </div>
                              </div>
                              
                              <div className="flex items-center gap-2 flex-wrap">
                                {/* Estado Visual do Item */}
                                {!item.confirmedStatus && (
                                  <div className="px-3 py-1 bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400 text-[10px] font-bold rounded-full uppercase tracking-wider">
                                    {item.analyzing ? 'Analisando...' : item.analysisFailed ? 'Falha' : item.deltaResult ? 'Aguardando Confirmação' : 'Aguardando Análise'}
                                  </div>
                                )}
                                {item.analysisFailed && item.analysisError && (
                                  <div className="px-3 py-1 bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-400 text-[10px] font-bold rounded-full uppercase tracking-wider">
                                    {item.analysisError.substring(0, 30)}
                                  </div>
                                )}
                                {item.confirmedStatus && (
                                  <div className="px-3 py-1 bg-brand-100 text-brand-800 dark:bg-brand-900/30 dark:text-brand-400 text-[10px] font-bold rounded-full flex items-center gap-1 uppercase tracking-wider border border-brand-200 dark:border-brand-800">
                                    <Check size={12} /> Confirmado: {item.confirmedStatus}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Fotos lado a lado */}
                            <div className="grid grid-cols-2 gap-3">
                              {/* Foto da Entrada */}
                              <div>
                                <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest mb-2">Entrada</p>
                                {item.entryPhotos.length > 0 ? (
                                  <div
                                    className="aspect-square rounded-xl overflow-hidden bg-neutral-200 dark:bg-neutral-700 border border-neutral-200 dark:border-neutral-700 cursor-pointer"
                                    onClick={() => setLightboxImage(item.entryPhotos[0].url)}
                                  >
                                    <img src={item.entryPhotos[0].url} alt="Entrada" className="w-full h-full object-cover" />
                                  </div>
                                ) : (
                                  <div className="aspect-square rounded-xl bg-neutral-100 dark:bg-neutral-800 border border-dashed border-neutral-300 dark:border-neutral-700 flex items-center justify-center">
                                    <p className="text-[10px] text-neutral-400">Sem foto</p>
                                  </div>
                                )}
                              </div>

                              {/* Foto da Saída */}
                              <div>
                                <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest mb-2">Saída</p>
                                {item.exitPhoto ? (
                                  <div className="relative aspect-square rounded-xl overflow-hidden bg-neutral-200 dark:bg-neutral-700 border border-neutral-200 dark:border-neutral-700">
                                    <img
                                      src={item.exitPhoto}
                                      alt="Saída"
                                      className="w-full h-full object-cover cursor-pointer"
                                      onClick={() => setLightboxImage(item.exitPhoto)}
                                    />
                                    <div className="absolute bottom-2 right-2 flex gap-2">
                                       <label className="p-2 bg-black/60 hover:bg-black/80 rounded-full cursor-pointer transition-colors">
                                         <Camera size={14} className="text-white" />
                                         <input
                                            type="file"
                                            accept="image/*"
                                            capture="environment"
                                            className="hidden"
                                            onChange={(e) => handleExitPhotoCapture(sIdx, iIdx, e)}
                                          />
                                       </label>
                                    </div>
                                    {item.analyzing && (
                                      <div className="absolute inset-0 bg-black/50 flex items-center justify-center backdrop-blur-sm">
                                        <div className="flex flex-col items-center gap-2">
                                          <Loader2 size={24} className="text-brand-400 animate-spin" />
                                          <span className="text-white text-[10px] font-bold uppercase tracking-widest">Processando IA...</span>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <label className="aspect-square rounded-xl bg-neutral-100 dark:bg-neutral-800 border-2 border-dashed border-brand-300 dark:border-brand-700 flex flex-col items-center justify-center cursor-pointer hover:bg-brand-50 dark:hover:bg-brand-900/10 transition-colors">
                                    <Camera size={24} className="text-brand-500 mb-1" />
                                    <span className="text-[10px] font-bold text-brand-500 uppercase tracking-widest">Tirar foto</span>
                                    <input
                                      type="file"
                                      accept="image/*"
                                      capture="environment"
                                      className="hidden"
                                      onChange={(e) => handleExitPhotoCapture(sIdx, iIdx, e)}
                                    />
                                  </label>
                                )}
                              </div>
                            </div>
                            
                            {/* Actions & AI Sugestion */}
                            {item.exitPhoto && !item.confirmedStatus && !item.isCorrectingManually && (
                              <div className="pt-2">
                                {!item.deltaResult && !item.analyzing && (
                                   <button 
                                     onClick={() => handleAnalyzePhoto(sIdx, iIdx)}
                                     className="w-full py-3 bg-brand-100 hover:bg-brand-200 dark:bg-brand-900/30 dark:hover:bg-brand-900/50 text-brand-700 dark:text-brand-300 font-bold text-xs uppercase tracking-widest rounded-xl transition-colors flex items-center justify-center gap-2"
                                   >
                                     <RefreshCw size={14} /> Analisar Foto
                                   </button>
                                )}
                                
                                {item.deltaResult && (
                                  <div className="bg-white dark:bg-neutral-900 rounded-xl p-4 border border-brand-200 dark:border-brand-800/50 shadow-sm space-y-3">
                                    <div className="flex items-center justify-between pb-2 border-b border-neutral-100 dark:border-neutral-800">
                                      <div className="flex items-center gap-2 text-xs font-bold text-neutral-500 dark:text-neutral-400 uppercase tracking-widest">
                                        Sugestão da IA
                                      </div>
                                      <div className={`flex items-center gap-1.5 px-2 py-1 rounded-full text-[10px] font-bold border ${classificationLabels[item.deltaResult.classificacao_comparativa]?.color}`}>
                                        {classificationLabels[item.deltaResult.classificacao_comparativa]?.icon}
                                        {classificationLabels[item.deltaResult.classificacao_comparativa]?.label}
                                      </div>
                                    </div>
                                    
                                    <p className="text-sm text-neutral-800 dark:text-neutral-200">
                                      <strong>Descrição:</strong> {item.deltaResult.descricao_comparativa}
                                    </p>
                                    
                                    <div className="flex gap-4 text-xs text-neutral-500 dark:text-neutral-400">
                                      <p><strong>Desgaste:</strong> {item.deltaResult.desgaste_natural}</p>
                                    </div>

                                    {/* Indicadores Visuais - REGRAS CLARAS */}
                                    <div className="space-y-1 pt-1">
                                      {hasFallback && (
                                        <div className="flex items-start gap-2 text-xs p-2 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-400 rounded-lg">
                                          <AlertOctagon size={14} className="mt-0.5 flex-shrink-0" />
                                          <p>Análise realizada em modelo alternativo — revisão humana obrigatória.</p>
                                        </div>
                                      )}
                                      {evidenceInsufficient && (
                                        <div className="flex items-start gap-2 text-xs p-2 bg-rose-50 dark:bg-rose-900/20 text-rose-800 dark:text-rose-400 rounded-lg">
                                          <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />
                                          <p>Evidência visual insuficiente para conclusão definitiva pela IA.</p>
                                        </div>
                                      )}
                                      {requiresReview && !hasFallback && !evidenceInsufficient && (
                                        <div className="flex items-start gap-2 text-xs p-2 bg-blue-50 dark:bg-blue-900/20 text-blue-800 dark:text-blue-400 rounded-lg">
                                          <HelpCircle size={14} className="mt-0.5 flex-shrink-0" />
                                          <p>Requer atenção humana: {item.deltaResult.observacao_para_revisao_humana || "Por favor, revise esta análise."}</p>
                                        </div>
                                      )}
                                    </div>

                                    <div className="grid grid-cols-2 gap-2 pt-3 mt-3 border-t border-neutral-100 dark:border-neutral-800">
                                      <button
                                        onClick={() => handleConfirmSuggestion(sIdx, iIdx)}
                                        className="py-2.5 bg-brand-500 hover:bg-brand-600 text-white font-bold text-xs uppercase tracking-widest rounded-lg transition-colors flex items-center justify-center gap-2"
                                      >
                                        <Check size={14} /> Confirmar Sugestão
                                      </button>
                                      <button
                                        onClick={() => toggleManualCorrection(sIdx, iIdx)}
                                        className="py-2.5 bg-neutral-200 hover:bg-neutral-300 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-300 font-bold text-xs uppercase tracking-widest rounded-lg transition-colors flex items-center justify-center gap-2"
                                      >
                                        <Edit3 size={14} /> Corrigir Manualmente
                                      </button>
                                    </div>
                                    <div className="text-center">
                                       <button onClick={() => handleAnalyzePhoto(sIdx, iIdx, true)} className="text-[10px] text-neutral-400 hover:text-brand-500 uppercase font-bold tracking-widest mt-2 underline">Reanalisar foto (Manual)</button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Manual Correction Form */}
                            {item.isCorrectingManually && (
                              <div className="bg-white dark:bg-neutral-900 p-4 rounded-xl border border-neutral-200 dark:border-neutral-700 space-y-3 shadow-sm mt-3">
                                <div className="flex items-center justify-between mb-2">
                                   <h5 className="text-xs font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest">Confirmação Manual</h5>
                                   <button onClick={() => toggleManualCorrection(sIdx, iIdx)} className="text-neutral-400 hover:text-neutral-700"><X size={16}/></button>
                                </div>
                                <select 
                                  id={`status-${item.entryItemId}`} 
                                  className="w-full p-3 bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-sm"
                                  defaultValue={deriveStatusFromDelta(item.deltaResult as AIDeltaAnalysisResult, item.entryStatus) || item.entryStatus}
                                >
                                  <option value="Bom">Bom</option>
                                  <option value="Regular">Regular</option>
                                  <option value="Ruim">Ruim</option>
                                  <option value="N/A">N/A</option>
                                </select>
                                <input 
                                  id={`desc-${item.entryItemId}`} 
                                  type="text" 
                                  placeholder="Descrição confirmada..."
                                  className="w-full p-3 bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-sm"
                                  defaultValue={item.deltaResult?.descricao_comparativa || ''}
                                />
                                <button 
                                  onClick={() => {
                                    const st = (document.getElementById(`status-${item.entryItemId}`) as HTMLSelectElement).value;
                                    const ds = (document.getElementById(`desc-${item.entryItemId}`) as HTMLInputElement).value;
                                    handleSaveManualCorrection(sIdx, iIdx, st, ds);
                                  }}
                                  className="w-full py-3 bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 font-bold text-xs uppercase tracking-widest rounded-lg mt-2 transition-colors"
                                >
                                  Salvar Decisão
                                </button>
                              </div>
                            )}

                            {/* Confirmed State Display */}
                            {item.confirmedStatus && !item.isCorrectingManually && (
                              <div className="bg-emerald-50 dark:bg-emerald-900/10 p-4 rounded-xl border border-emerald-200 dark:border-emerald-800/30 mt-3">
                                <div className="flex items-center justify-between mb-2">
                                  <p className="text-xs font-bold text-emerald-800 dark:text-emerald-400 uppercase tracking-widest flex items-center gap-1">
                                    <CheckCircle2 size={14} /> Status Final Confirmado
                                  </p>
                                  <button onClick={() => toggleManualCorrection(sIdx, iIdx)} className="text-[10px] text-emerald-600 dark:text-emerald-500 font-bold uppercase underline">Alterar</button>
                                </div>
                                <p className="text-sm text-neutral-800 dark:text-neutral-200 font-bold mb-1">{item.confirmedStatus}</p>
                                <p className="text-xs text-neutral-600 dark:text-neutral-400">{item.confirmedDescription || 'Sem observações confirmadas'}</p>
                              </div>
                            )}

                          </div>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ))}
        </div>
      </main>

      <div className="fixed bottom-6 left-4 right-4 md:left-auto md:right-8 md:w-auto z-50">
        <button
          onClick={handleSaveExitInspection}
          disabled={saving}
          className="w-full md:w-auto flex items-center justify-center gap-3 bg-brand-500 hover:bg-brand-600 text-white px-8 py-4 rounded-2xl font-bold text-sm uppercase tracking-widest shadow-2xl shadow-brand-500/30 disabled:opacity-60 disabled:cursor-wait transition-all"
        >
          {saving ? (
            <><Loader2 size={18} className="animate-spin" /> Salvando...</>
          ) : (
            <><Save size={18} /> Salvar Vistoria de Saída</>
          )}
        </button>
      </div>

      <AnimatePresence>
        {lightboxImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[10000] bg-black/95 flex items-center justify-center p-4 md:p-10 backdrop-blur-sm"
            onClick={() => setLightboxImage(null)}
          >
            <button
              className="absolute top-4 right-4 md:top-8 md:right-8 text-white/70 hover:text-white bg-black/50 hover:bg-black/80 rounded-full p-2 md:p-3 transition-all"
              onClick={() => setLightboxImage(null)}
            >
              <X size={28} />
            </button>
            <motion.img
              initial={{ scale: 0.9 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0.9 }}
              src={lightboxImage}
              alt="Ampliada"
              className="max-w-full max-h-[90vh] object-contain rounded-2xl shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
