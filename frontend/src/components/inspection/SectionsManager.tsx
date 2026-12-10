import React, { useState, useRef } from 'react';
import { Camera, Plus, Building2, Trash2, ChevronUp, ChevronDown, Image as ImageIcon, X, Bot, Cloud, RefreshCw, Clock, CheckCircle2, AlertCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useReport } from '../../contexts/ReportContext';
import { Section, Status } from '../../types';
import { ConfirmModal } from '../ui/ConfirmModal';
import { analyzeImageWithAI } from '../../services/aiVisionService';
import { useToast } from '../../contexts/ToastContext';

export function SectionsManager() {
  const [itemToDelete, setItemToDelete] = useState<{ sectionId: string, itemId: string, name: string } | null>(null);
  const [sectionToDelete, setSectionToDelete] = useState<{ id: string, name: string } | null>(null);
  const [analyzingPhotos, setAnalyzingPhotos] = useState<Record<string, boolean>>({});
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const latestRequestPerPhoto = useRef<Record<string, number>>({});
  const photoRetriesRef = useRef<Map<string, number>>(new Map());
  const [failedImages, setFailedImages] = useState<Set<string>>(new Set());
  
  const { 
    report, 
    expandedSections, 
    addSection, 
    removeSection, 
    updateSectionName, 
    toggleSection,
    addItem,
    removeItem,
    updateItem,
    handlePhotoUpload,
    retryPhotoUpload,
    removePhoto,
    updatePhotoDescription,
    setPhotoAnalysisStatus,
    applyPhotoAnalysisSuccess,
    applyPhotoAnalysisFailure,
    refreshExpiredPhotoUrls,
    recoverPhotoUrl
  } = useReport();
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();

  // Quando o celular é desbloqueado ou o navegador é retomado, renova URLs da nuvem se necessário
  React.useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && refreshExpiredPhotoUrls) {
        refreshExpiredPhotoUrls();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshExpiredPhotoUrls]);

  const handleImageError = (sectionId: string, itemId: string, photo: any) => {
    const currentAttempts = photoRetriesRef.current.get(photo.id) || 0;
    if (currentAttempts >= 2) {
      setFailedImages(prev => new Set(prev).add(photo.id));
      return;
    }

    photoRetriesRef.current.set(photo.id, currentAttempts + 1);

    if (recoverPhotoUrl) {
      recoverPhotoUrl(sectionId, itemId, photo).then(success => {
        if (!success && (photoRetriesRef.current.get(photo.id) || 0) >= 2) {
          setFailedImages(prev => new Set(prev).add(photo.id));
        }
      }).catch(() => {
        if ((photoRetriesRef.current.get(photo.id) || 0) >= 2) {
          setFailedImages(prev => new Set(prev).add(photo.id));
        }
      });
    }
  };

  const handleAnalyzePhoto = async (sectionId: string, itemId: string, photoId: string, photoUrl: string) => {
    const requestId = Date.now();
    latestRequestPerPhoto.current[photoId] = requestId;

    setAnalyzingPhotos(prev => ({ ...prev, [photoId]: true }));
    setPhotoAnalysisStatus(sectionId, itemId, photoId, 'analisando');
    toastInfo('Analisando foto', 'A IA está identificando o item e anomalias...');

    try {
      const result = await analyzeImageWithAI(photoUrl, {
        inspectionId: report.backendId || report.id,
        photoId
      });

      // Se uma nova reanálise foi solicitada para esta mesma foto, ignora resposta atrasada
      if (latestRequestPerPhoto.current[photoId] !== requestId) {
        console.warn(`[IA] Resposta atrasada descartada para foto ${photoId}`);
        return;
      }
      
      applyPhotoAnalysisSuccess(sectionId, itemId, photoId, result);
      toastSuccess('Análise IA Concluída', `${result.item_detectado} analisado com sucesso.`);
    } catch (error: any) {
      console.error(error);
      if (latestRequestPerPhoto.current[photoId] === requestId) {
        applyPhotoAnalysisFailure(sectionId, itemId, photoId);
        toastError('Falha na IA', error?.message || 'Não foi possível analisar a imagem.');
      }
    } finally {
      if (latestRequestPerPhoto.current[photoId] === requestId) {
        setAnalyzingPhotos(prev => ({ ...prev, [photoId]: false }));
      }
    }
  };

  return (
    <>
      <section className="bg-white dark:bg-neutral-900 rounded-3xl shadow-sm border border-neutral-200 dark:border-neutral-800 overflow-hidden mb-8">
      {/* Section Header */}
      <div className="p-6 md:p-10 border-b border-neutral-200 dark:border-neutral-800 flex flex-col md:flex-row justify-between items-center gap-6 md:gap-8 bg-neutral-50/50 dark:bg-neutral-900/50">
        <div className="flex items-center gap-4 text-neutral-800 dark:text-neutral-100 w-full md:w-auto">
          <div className="bg-brand-500 p-3 md:p-4 rounded-2xl text-white shadow-xl shadow-brand-500/20 shrink-0">
            <Camera size={24} className="md:w-7 md:h-7" />
          </div>
          <div>
            <h2 className="text-2xl md:text-3xl font-black tracking-tighter uppercase leading-none mb-1">Ambientes e Itens</h2>
            <p className="text-[10px] md:text-xs text-neutral-700 dark:text-neutral-300 font-bold uppercase tracking-[0.2em]">{report.sections.length} ambientes cadastrados</p>
          </div>
        </div>
        <button 
          onClick={addSection}
          className="w-full md:w-auto flex items-center justify-center gap-3 text-sm font-black bg-brand-500 text-white px-8 py-4 md:px-10 md:py-5 rounded-2xl hover:bg-brand-600 transition-all shadow-2xl shadow-brand-500/20 active:scale-95 group"
        >
          <Plus size={20} className="group-hover:rotate-90 transition-transform" /> Adicionar Ambiente
        </button>
      </div>

      <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
        <AnimatePresence>
          {report.sections.map((section, index) => (
            <motion.div 
              key={section.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white dark:bg-neutral-900"
            >
              {/* Section Header */}
              <div 
                className="p-4 md:p-6 flex items-center justify-between cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800/30 transition-colors"
                onClick={() => toggleSection(section.id)}
              >
                <div className="flex items-center gap-3 md:gap-4 flex-1 min-w-0">
                  <div className="bg-brand-50 dark:bg-brand-900/20 p-2 md:p-3 rounded-xl md:rounded-2xl text-brand-600 dark:text-brand-400 shrink-0">
                    <Building2 size={20} className="md:w-6 md:h-6" />
                  </div>
                  <div className="flex-1 min-w-0">
                      <input 
                        type="text" 
                        value={section.name}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => updateSectionName(section.id, e.target.value)}
                        className="text-base md:text-lg font-bold bg-transparent border border-transparent hover:border-neutral-200 dark:hover:border-neutral-700 focus:border-neutral-300 dark:focus:border-neutral-600 rounded px-1 -ml-1 text-neutral-900 focus:ring-0 w-full truncate dark:text-white transition-colors"
                      />
                    <p className="text-[10px] md:text-xs text-neutral-700 dark:text-neutral-300 font-medium uppercase tracking-widest">{section.items.length} itens cadastrados</p>
                  </div>
                </div>
                <div className="flex items-center gap-1 md:gap-2 ml-2">
                  <button 
                    onClick={(e) => { 
                      e.stopPropagation(); 
                      setSectionToDelete({ id: section.id, name: section.name || 'Sem nome' });
                    }}
                    className="p-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition-all rounded-xl"
                    title="Excluir Ambiente"
                  >
                    <Trash2 size={18} />
                  </button>
                  <div className="p-1 text-neutral-400 dark:text-neutral-600">
                    {expandedSections[section.id] ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                  </div>
                </div>
              </div>

              {/* Section Content */}
              <AnimatePresence>
                {expandedSections[section.id] && (
                  <motion.div 
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="overflow-hidden"
                  >
                    <div className="p-6 pt-0 border-t border-neutral-50 dark:border-neutral-800/50 space-y-6">
                      {section.items.map((item, itemIndex) => (
                        <div key={item.id} className="p-6 bg-neutral-50 dark:bg-neutral-800/20 rounded-2xl border border-neutral-200 dark:border-neutral-800 space-y-6">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3 flex-1">
                              <div className="w-8 h-8 rounded-full bg-brand-500 text-white flex items-center justify-center text-xs font-bold shadow-lg shadow-brand-500/20">
                                {itemIndex + 1}
                              </div>
                              <input 
                                type="text" 
                                value={item.name}
                                onChange={(e) => updateItem(section.id, item.id, 'name', e.target.value)}
                                placeholder="Nome do item (ex: Pintura, Piso...)"
                                className="text-sm font-bold bg-transparent border border-transparent hover:border-neutral-200 dark:hover:border-neutral-700 focus:border-neutral-300 dark:focus:border-neutral-600 rounded px-1 -ml-1 text-neutral-900 focus:ring-0 w-full dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 transition-colors"
                              />
                            </div>
                            <button 
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setItemToDelete({ sectionId: section.id, itemId: item.id, name: item.name || 'Sem nome' });
                              }}
                              className="p-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                            >
                              <Trash2 size={18} />
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {(['Bom', 'Regular', 'Ruim'] as Status[]).map((status) => (
                              <button
                                key={status}
                                onClick={() => updateItem(section.id, item.id, 'status', status)}
                                className={`px-4 py-2 rounded-full text-xs font-bold transition-all ${
                                  item.status === status
                                    ? status === 'Bom' ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/20' : 
                                      status === 'Regular' ? 'bg-warning-300 text-warning-900 shadow-lg shadow-warning-300/20' : 
                                      'bg-rose-500 text-white shadow-lg shadow-rose-500/20'
                                    : 'bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-700'
                                }`}
                              >
                                {status}
                              </button>
                            ))}
                            {item.status === null && (
                              <span className="text-[10px] font-semibold text-neutral-500 dark:text-neutral-400 bg-neutral-100 dark:bg-neutral-800 px-2.5 py-1 rounded-full border border-dashed border-neutral-300 dark:border-neutral-700">
                                Pendente de Avaliação
                              </span>
                            )}
                          </div>

                          <div className="space-y-2">
                            <label className="text-[10px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest">Descrição Detalhada</label>
                            <textarea 
                              value={item.description}
                              onChange={(e) => {
                                updateItem(section.id, item.id, 'description', e.target.value);
                                e.target.style.height = 'auto';
                                e.target.style.height = `${e.target.scrollHeight}px`;
                              }}
                              onFocus={(e) => {
                                e.target.style.height = 'auto';
                                e.target.style.height = `${e.target.scrollHeight}px`;
                              }}
                              placeholder="Descreva o estado detalhado deste item..."
                              className="w-full bg-white dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 text-sm focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white min-h-[100px] resize-y dark:text-neutral-200"
                            />
                            {item.aiSuggestedDescription && (
                              <div className="p-3 bg-brand-50/60 dark:bg-brand-950/20 border border-brand-200/80 dark:border-brand-800/80 rounded-xl text-xs space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <span className="font-bold text-brand-700 dark:text-brand-300 flex items-center gap-1.5">
                                    <Bot size={14} /> Sugestão da IA para o Item
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const current = (item.description || '').trim();
                                      const suggestion = item.aiSuggestedDescription?.trim() || '';
                                      if (!current) {
                                        updateItem(section.id, item.id, 'description', suggestion);
                                      } else if (!current.includes(suggestion)) {
                                        updateItem(section.id, item.id, 'description', `${current}\n\n${suggestion}`);
                                      }
                                    }}
                                    className="text-[10px] font-bold text-brand-600 dark:text-brand-400 hover:underline uppercase tracking-wider"
                                  >
                                    Copiar para Descrição
                                  </button>
                                </div>
                                <p className="text-neutral-700 dark:text-neutral-300 whitespace-pre-line text-[11px] leading-relaxed">
                                  {item.aiSuggestedDescription}
                                </p>
                              </div>
                            )}
                          </div>

                          <div className="space-y-4">
                            <div className="flex items-center justify-between">
                              <h4 className="text-[10px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest flex items-center gap-2">
                                <ImageIcon size={12} /> Fotos do Item ({item.photos.length})
                              </h4>
                              <div className="flex flex-wrap items-center gap-2">
                                <div 
                                  className="relative overflow-hidden cursor-pointer flex items-center gap-2 bg-brand-50 dark:bg-brand-900/20 text-brand-600 dark:text-brand-400 border border-brand-200 dark:border-brand-800 px-4 py-2 rounded-full text-xs font-bold hover:bg-brand-100 dark:hover:bg-brand-900/40 transition-all"
                                  title="Selecionar fotos da galeria"
                                >
                                  <ImageIcon size={14} /> Galeria
                                  <input 
                                    id={`gallery-upload-${section.id}-${item.id}`}
                                    type="file" 
                                    multiple 
                                    accept="image/*" 
                                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10" 
                                    onClick={(e) => { (e.target as HTMLInputElement).value = ''; }}
                                    onChange={(e) => handlePhotoUpload(section.id, item.id, e, (err) => {
                                      toastError('Erro ao Processar Foto', err?.message || 'Falha ao preparar a foto selecionada.');
                                    })}
                                    aria-label="Selecionar fotos da galeria"
                                  />
                                </div>
                                <div 
                                  className="relative overflow-hidden cursor-pointer flex items-center gap-2 bg-brand-500 text-white px-4 py-2 rounded-full text-xs font-bold hover:bg-brand-600 transition-all shadow-md shadow-brand-500/10"
                                  title="Tirar foto com a câmera"
                                >
                                  <Camera size={14} /> Tirar Foto
                                  <input 
                                    id={`camera-upload-${section.id}-${item.id}`}
                                    type="file" 
                                    accept="image/*" 
                                    capture="environment"
                                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10" 
                                    onClick={(e) => { (e.target as HTMLInputElement).value = ''; }}
                                    onChange={(e) => handlePhotoUpload(section.id, item.id, e, (err) => {
                                      toastError('Erro ao Processar Foto', err?.message || 'Falha ao preparar a foto da câmera.');
                                    })}
                                    aria-label="Tirar foto com a câmera"
                                  />
                                </div>
                              </div>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
                                {item.photos.map((photo) => (
                                  <div key={photo.id} className="group flex flex-col gap-2">
                                    <div className="relative aspect-square rounded-2xl overflow-hidden bg-neutral-200 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700">
                                      {failedImages.has(photo.id) ? (
                                        <div className="w-full h-full flex flex-col items-center justify-center bg-neutral-100 dark:bg-neutral-800 text-neutral-400 p-2 text-center select-none">
                                          <AlertCircle size={22} className="text-amber-500 mb-1" />
                                          <span className="text-[10px] font-semibold leading-tight">Imagem indisponível</span>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              photoRetriesRef.current.delete(photo.id);
                                              setFailedImages(prev => {
                                                const next = new Set(prev);
                                                next.delete(photo.id);
                                                return next;
                                              });
                                              if (recoverPhotoUrl) {
                                                recoverPhotoUrl(section.id, item.id, photo);
                                              }
                                            }}
                                            className="mt-1 text-[9px] text-brand-600 dark:text-brand-400 underline font-bold"
                                          >
                                            Recarregar
                                          </button>
                                        </div>
                                      ) : (
                                        <img 
                                          src={photo.url} 
                                          alt="" 
                                          className="w-full h-full object-cover cursor-pointer" 
                                          onClick={() => setLightboxImage(photo.url)}
                                          onError={() => handleImageError(section.id, item.id, photo)}
                                        />
                                      )}
                                      
                                      {/* Upload Status Badge */}
                                      {photo.upload_status === 'UPLOADING' && (
                                        <div className="absolute top-2 left-2 px-2 py-0.5 bg-brand-500/90 text-white text-[10px] font-bold rounded-full shadow-md backdrop-blur-sm flex items-center gap-1 z-10 animate-pulse">
                                          <div className="w-2.5 h-2.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                          <span>Enviando...</span>
                                        </div>
                                      )}
                                      {photo.upload_status === 'FAILED' && (
                                        <button 
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            retryPhotoUpload(section.id, item.id, photo.id);
                                          }}
                                          className="absolute top-2 left-2 px-2 py-0.5 bg-red-600/95 hover:bg-red-700 text-white text-[10px] font-bold rounded-full shadow-md backdrop-blur-sm flex items-center gap-1 z-10 transition-colors"
                                          title="Upload falhou. Clique para reenviar"
                                        >
                                          <RefreshCw size={10} /> Reenviar
                                        </button>
                                      )}
                                      {photo.upload_status === 'PENDING' && (
                                        <div className="absolute top-2 left-2 px-2 py-0.5 bg-amber-500/90 text-white text-[10px] font-bold rounded-full shadow-md backdrop-blur-sm flex items-center gap-1 z-10">
                                          <Clock size={10} /> <span>Pendente</span>
                                        </div>
                                      )}
                                      {(photo.upload_status === 'COMPLETED' || photo.storage_key) && (
                                        <div className="absolute top-2 left-2 px-2 py-0.5 bg-emerald-600/90 text-white text-[10px] font-bold rounded-full shadow-md backdrop-blur-sm flex items-center gap-1 z-10" title="Salvo no Cloud Storage">
                                          <Cloud size={10} /> <span>Nuvem</span>
                                        </div>
                                      )}

                                      {/* Delete Button */}
                                      <button 
                                        onClick={() => removePhoto(section.id, item.id, photo.id)}
                                        className="absolute top-2 right-2 p-1.5 bg-red-500/80 hover:bg-red-600 text-white rounded-full shadow-lg z-10 backdrop-blur-sm transition-colors"
                                        title="Excluir foto"
                                      >
                                        <X size={14} />
                                      </button>
                                      
                                      {/* AI Analyze Button / 4 Visual Status Indicators */}
                                      <div className="absolute bottom-2 left-2 right-2 flex justify-center z-10">
                                        {/* 1. Status: Analisando */}
                                        {(photo.analysis_status === 'analisando' || analyzingPhotos[photo.id]) && (
                                          <div className="w-full flex items-center justify-center gap-1.5 bg-amber-500/95 text-white px-2 py-1.5 rounded-xl shadow-lg text-[10px] sm:text-xs font-bold backdrop-blur-sm animate-pulse cursor-wait">
                                            <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                            <span>Analisando...</span>
                                          </div>
                                        )}

                                        {/* 2. Status: Analisada */}
                                        {!(photo.analysis_status === 'analisando' || analyzingPhotos[photo.id]) && photo.analysis_status === 'analisada' && (
                                          <div className="w-full flex items-center justify-between gap-1 bg-emerald-600/95 text-white px-2 py-1.5 rounded-xl shadow-lg text-[10px] sm:text-xs font-bold backdrop-blur-sm">
                                            <span className="flex items-center gap-1 truncate">
                                              <CheckCircle2 size={13} className="text-emerald-200 shrink-0" />
                                              <span>Analisada</span>
                                            </span>
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                handleAnalyzePhoto(section.id, item.id, photo.id, photo.url);
                                              }}
                                              title="Reanalisar foto com IA"
                                              className="p-1 hover:bg-white/20 rounded-lg transition-colors flex items-center gap-1 text-[9px] uppercase tracking-wider font-extrabold shrink-0"
                                            >
                                              <RefreshCw size={11} /> Reanalisar
                                            </button>
                                          </div>
                                        )}

                                        {/* 3. Status: Falha na análise */}
                                        {!(photo.analysis_status === 'analisando' || analyzingPhotos[photo.id]) && photo.analysis_status === 'falha' && (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleAnalyzePhoto(section.id, item.id, photo.id, photo.url);
                                            }}
                                            title="Falha na análise. Clique para tentar novamente"
                                            className="w-full flex items-center justify-center gap-1.5 bg-rose-600/95 hover:bg-rose-700 text-white px-2 py-1.5 rounded-xl shadow-lg text-[10px] sm:text-xs font-bold backdrop-blur-sm transition-all"
                                          >
                                            <AlertCircle size={13} />
                                            <span>Falha na análise</span>
                                            <RefreshCw size={11} className="ml-0.5" />
                                          </button>
                                        )}

                                        {/* 4. Status: Não analisada (default) */}
                                        {!(photo.analysis_status === 'analisando' || analyzingPhotos[photo.id]) && (!photo.analysis_status || photo.analysis_status === 'nao_analisada') && (
                                          <button 
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleAnalyzePhoto(section.id, item.id, photo.id, photo.url);
                                            }}
                                            className="w-full flex items-center justify-center gap-1.5 bg-gradient-to-r from-brand-500 to-indigo-600 hover:from-brand-600 hover:to-indigo-700 text-white px-2.5 py-1.5 rounded-xl shadow-xl transition-all active:scale-95 text-[10px] sm:text-xs font-bold tracking-wide"
                                          >
                                            <Bot size={13} />
                                            <span>Não analisada • Analisar</span>
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                    
                                    {/* Caption Input */}
                                    <input 
                                      type="text" 
                                      value={photo.description || ''}
                                      onChange={(e) => updatePhotoDescription(section.id, item.id, photo.id, e.target.value)}
                                      placeholder="Legenda da foto..."
                                      className="w-full bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-200 rounded-lg p-2 text-xs focus:ring-1 focus:ring-brand-500"
                                    />
                                  </div>
                                ))}
                              {item.photos.length === 0 && (
                                <div className="aspect-square rounded-2xl border-2 border-dashed border-neutral-200 flex flex-col items-center justify-center text-neutral-300 gap-2">
                                  <ImageIcon size={24} />
                                  <span className="text-[10px] font-bold uppercase tracking-tighter">Nenhuma foto</span>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}

                      <button 
                        onClick={() => addItem(section.id)}
                        className="w-full py-4 border-none bg-brand-500 dark:bg-brand-600 rounded-2xl text-white font-black text-sm hover:bg-brand-600 dark:hover:bg-brand-500 transition-all flex items-center justify-center gap-2 shadow-lg shadow-brand-500/25"
                      >
                        <Plus size={18} /> Adicionar Item à {section.name}
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      <div className="p-8 bg-neutral-50/50 dark:bg-neutral-900/50 border-t border-neutral-200 dark:border-neutral-800">
        <button 
          onClick={addSection}
          className="w-full py-6 rounded-3xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 font-black text-sm md:text-base hover:bg-black dark:hover:bg-neutral-200 transition-all flex items-center justify-center gap-3 shadow-xl"
        >
          <Plus size={28} /> Adicionar Novo Ambiente
        </button>
      </div>

      {report.sections.length === 0 && (
        <div className="p-12 text-center text-neutral-300">
          <Camera size={48} className="mx-auto mb-4 opacity-20" />
          <p className="text-sm font-medium uppercase tracking-widest">Nenhum ambiente adicionado</p>
        </div>
      )}

      <ConfirmModal 
        isOpen={sectionToDelete !== null}
        onClose={() => setSectionToDelete(null)}
        onConfirm={() => {
          if (sectionToDelete) removeSection(sectionToDelete.id);
        }}
        title="Excluir Ambiente"
        message={`Tem certeza que deseja excluir o ambiente "${sectionToDelete?.name}"? Todos os itens e fotos contidos nele serão perdidos.`}
      />

      <ConfirmModal 
        isOpen={itemToDelete !== null}
        onClose={() => setItemToDelete(null)}
        onConfirm={() => {
          if (itemToDelete) removeItem(itemToDelete.sectionId, itemToDelete.itemId);
        }}
        title="Excluir Item"
        message={`Tem certeza que deseja excluir o item "${itemToDelete?.name}"? Suas fotos também serão deletadas.`}
      />
    </section>
      
      {/* Imagem Ampliada (Lightbox) */}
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
              className="absolute top-4 right-4 md:top-8 md:right-8 text-white/70 hover:text-white bg-black/50 hover:bg-black/80 rounded-full p-2 md:p-3 transition-all backdrop-blur-md"
              onClick={() => setLightboxImage(null)}
            >
              <X size={28} />
            </button>
            <motion.img 
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              src={lightboxImage} 
              alt="Ampliada" 
              className="max-w-full max-h-[90vh] object-contain rounded-2xl shadow-2xl ring-1 ring-white/10"
              onClick={(e) => e.stopPropagation()}
            />
          </motion.div>
        )}
      </AnimatePresence>

    </>
  );
}
