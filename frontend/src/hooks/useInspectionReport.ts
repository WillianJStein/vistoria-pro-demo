import React, { useState, useEffect, useCallback } from 'react';
import { get, set } from 'idb-keyval';
import { InspectionReport, Section, InspectionItem, InspectionPhoto, FurnitureItem, GeneralCommentTopic, Witness, Status, ConservationState, PhotoAnalysisStatus } from '../types';
import { createLocalPhoto, uploadPhotoWorkflow, isNetworkOnline } from '../services/photoStorageService';
import { ensureDraftInspection, refreshPhotoUrls, fetchInspection } from '../services/inspectionService';
import { AIAnalysisResult } from '../services/aiVisionService';

const ACTIVE_DRAFT_KEY = 'vistoria_active_id';
const LEGACY_STORAGE_KEY = 'vistoria_draft_report';
export const getDraftKey = (id: string) => `vistoria_draft_${id}`;

export function reviveReport(savedReport: any): InspectionReport {
  return {
    ...savedReport,
    sections: (savedReport.sections || []).map((s: Section) => ({
      ...s,
      items: (s.items || []).map((i: InspectionItem) => ({
        ...i,
        photos: (i.photos || []).map((p: InspectionPhoto) => {
          let url = p.url;
          if (p.localFile && typeof URL !== 'undefined' && URL.createObjectURL) {
            try {
              url = URL.createObjectURL(p.localFile);
            } catch {
              // Mantém URL original
            }
          }
          const upload_status = p.upload_status === 'UPLOADING' ? 'PENDING' : p.upload_status;
          return {
            ...p,
            url,
            upload_status
          };
        })
      }))
    }))
  };
}

export function createFreshReport(companyName = '', inspectorName = '', companyLogo?: string): InspectionReport {
  const defaultSectionId = crypto.randomUUID();
  const defaultItemId = crypto.randomUUID();
  return {
    id: crypto.randomUUID(),
    type: 'entrada',
    companyName,
    propertyZip: '',
    propertyAddress: '',
    propertyNumber: '',
    propertyComplement: '',
    propertyNeighborhood: '',
    propertyCity: '',
    propertyState: '',
    developmentName: '',
    developmentInfo: '',
    inspectorName,
    clientName: '',
    landlordName: '',
    tenantName: '',
    date: new Date().toISOString().split('T')[0],
    overallConservationState: 'Bom',
    companyLogo,
    contestationDays: 15,
    generalComments: [],
    furnitureInventory: [],
    witnesses: [
      { id: crypto.randomUUID(), name: '', cpf: '', rg: '' },
      { id: crypto.randomUUID(), name: '', cpf: '', rg: '' }
    ],
    sections: [
      {
        id: defaultSectionId,
        name: 'Sala de Estar',
        items: [
          {
            id: defaultItemId,
            name: 'Pintura e Paredes',
            status: 'Bom',
            description: '',
            photos: []
          }
        ]
      }
    ]
  };
}

export function useInspectionReport() {
  const [report, setReport] = useState<InspectionReport>(() => createFreshReport());
  const [isLoaded, setIsLoaded] = useState(false);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});

  const reportRef = React.useRef(report);
  useEffect(() => {
    reportRef.current = report;
  }, [report]);

  // Carrega o rascunho salvo no celular (IndexedDB)
  useEffect(() => {
    async function initDraft() {
      try {
        const activeId = await get(ACTIVE_DRAFT_KEY);
        let savedReport: any = null;

        if (activeId) {
          savedReport = await get(getDraftKey(activeId));
        }

        // Se não encontrou por activeId, tenta a chave legada
        if (!savedReport) {
          savedReport = await get(LEGACY_STORAGE_KEY);
          if (savedReport && savedReport.id) {
            // Migra para o novo formato com chave individual
            await set(getDraftKey(savedReport.id), savedReport);
            await set(ACTIVE_DRAFT_KEY, savedReport.id);
          }
        }

        if (savedReport) {
          const revived = reviveReport(savedReport);
          reportRef.current = revived;
          setReport(revived);
          const expanded: Record<string, boolean> = {};
          (revived.sections || []).forEach((s: Section) => { expanded[s.id] = true; });
          setExpandedSections(expanded);
        } else {
          // Garante persistência inicial do report atual
          await set(getDraftKey(reportRef.current.id), reportRef.current);
          await set(ACTIVE_DRAFT_KEY, reportRef.current.id);
          if (reportRef.current.sections && reportRef.current.sections.length > 0) {
            setExpandedSections({ [reportRef.current.sections[0].id]: true });
          }
        }
      } catch (err) {
        console.error('Erro ao carregar rascunho salvo', err);
      } finally {
        setIsLoaded(true);
      }
    }
    initDraft();
  }, []);

  // Salva no celular a cada modificação, isolado por chave de vistoria
  useEffect(() => {
    if (isLoaded && report?.id) {
      const draftKey = getDraftKey(report.id);
      set(draftKey, report).catch(err => console.error('Erro ao salvar rascunho no cache do celular', err));
      set(ACTIVE_DRAFT_KEY, report.id).catch(err => console.error('Erro ao salvar ID ativo', err));
      if (report.backendId && report.backendId !== report.id) {
        set(getDraftKey(report.backendId), report).catch(() => {});
      }
    }
  }, [report, isLoaded]);

  const updateMetadata = (field: keyof InspectionReport, value: any) => {
    setReport(prev => {
      const updated = { ...prev, [field]: value };
      reportRef.current = updated;
      return updated;
    });
  };

  // Sections
  const addSection = () => {
    const newSection: Section = {
      id: crypto.randomUUID(),
      name: 'Novo Ambiente',
      items: []
    };
    setReport(prev => ({
      ...prev,
      sections: [...prev.sections, newSection]
    }));
    setExpandedSections(prev => ({ ...prev, [newSection.id]: true }));
  };

  const removeSection = (sectionId: string) => {
    setReport(prev => ({
      ...prev,
      sections: prev.sections.filter(s => s.id !== sectionId)
    }));
  };

  const updateSectionName = (sectionId: string, name: string) => {
    setReport(prev => ({
      ...prev,
      sections: prev.sections.map(s => s.id === sectionId ? { ...s, name } : s)
    }));
  };

  const toggleSection = (sectionId: string) => {
    setExpandedSections(prev => ({ ...prev, [sectionId]: !prev[sectionId] }));
  };

  // Items
  const addItem = (sectionId: string) => {
    const newItem: InspectionItem = {
      id: crypto.randomUUID(),
      name: 'Novo Item',
      status: 'Bom',
      description: '',
      photos: []
    };
    setReport(prev => ({
      ...prev,
      sections: prev.sections.map(s => 
        s.id === sectionId ? { ...s, items: [...s.items, newItem] } : s
      )
    }));
  };

  const removeItem = (sectionId: string, itemId: string) => {
    setReport(prev => ({
      ...prev,
      sections: prev.sections.map(s => 
        s.id === sectionId ? { ...s, items: s.items.filter(i => i.id !== itemId) } : s
      )
    }));
  };

  const updateItem = (sectionId: string, itemId: string, fieldOrUpdates: keyof InspectionItem | Partial<InspectionItem>, value?: any) => {
    setReport(prev => ({
      ...prev,
      sections: prev.sections.map(s => 
        s.id === sectionId 
          ? { 
              ...s, 
              items: s.items.map(i => {
                if (i.id !== itemId) return i;
                if (typeof fieldOrUpdates === 'string') {
                  return { ...i, [fieldOrUpdates]: value };
                }
                return { ...i, ...fieldOrUpdates };
              }) 
            } 
          : s
      )
    }));
  };

  // Helper para atualizar uma foto no estado preservando identidade
  const updatePhotoInState = useCallback((sectionId: string, itemId: string, photoId: string, updates: Partial<InspectionPhoto>) => {
    setReport(prev => ({
      ...prev,
      sections: prev.sections.map(s => 
        s.id === sectionId 
          ? { 
              ...s, 
              items: s.items.map(item => 
                item.id === itemId 
                  ? { 
                      ...item, 
                      photos: item.photos.map(p => p.id === photoId ? { ...p, ...updates } : p) 
                    } 
                  : item
              ) 
            } 
          : s
      )
    }));
  }, []);

  const isLoadingInspectionRef = React.useRef(false);

  const uploadSinglePhoto = useCallback(async (sectionId: string, itemId: string, photo: InspectionPhoto, file?: File | Blob) => {
    // Se estiver offline, mantém em PENDING sem alterar para UPLOADING
    if (!isNetworkOnline()) {
      updatePhotoInState(sectionId, itemId, photo.id, { upload_status: 'PENDING' });
      return { ...photo, upload_status: 'PENDING', isUploaded: false };
    }

    // Garante que o rascunho de vistoria exista no servidor antes de solicitar upload-intent
    let validDraftId = photo.draft_inspection_id || reportRef.current.backendId;
    if (!validDraftId) {
      try {
        const draftRes = await ensureDraftInspection(reportRef.current);
        if (draftRes && draftRes.id) {
          validDraftId = draftRes.id;
          reportRef.current = { ...reportRef.current, backendId: draftRes.id };
          setReport(prev => ({ ...prev, backendId: draftRes.id }));
        }
      } catch (e) {
        console.warn('Falha ao registrar rascunho antes de uploadSinglePhoto. Foto preservada como PENDING:', e);
        // Preserva a foto como PENDING localmente, NÃO chama uploadPhotoWorkflow com erro de 404
        updatePhotoInState(sectionId, itemId, photo.id, { upload_status: 'PENDING' });
        return { ...photo, upload_status: 'PENDING', isUploaded: false };
      }
    }

    const photoToUpload: InspectionPhoto = {
      ...photo,
      draft_inspection_id: validDraftId || photo.draft_inspection_id
    };

    updatePhotoInState(sectionId, itemId, photo.id, { upload_status: 'UPLOADING' });
    const result = await uploadPhotoWorkflow(photoToUpload, file, itemId);
    updatePhotoInState(sectionId, itemId, photo.id, {
      upload_status: result.upload_status,
      storage_key: result.storage_key,
      isUploaded: result.isUploaded,
      draft_inspection_id: result.draft_inspection_id || photoToUpload.draft_inspection_id
    });
    return result;
  }, [updatePhotoInState]);

  // Retomada de uploads pendentes/falhos que ainda possuam arquivo local
  const isResumingRef = React.useRef(false);

  const resumePendingUploads = useCallback(async (customReport?: InspectionReport) => {
    if (isResumingRef.current) return;
    if (isLoadingInspectionRef.current) return;
    if (!isNetworkOnline()) return;

    const currentRep = customReport || reportRef.current;
    
    // Identifica fotos PENDING ou FAILED que ainda tenham arquivo local disponível
    const candidates: { sectionId: string; itemId: string; photo: InspectionPhoto; file: File | Blob }[] = [];
    for (const s of currentRep.sections) {
      for (const item of s.items) {
        for (const photo of item.photos) {
          if (photo.upload_status === 'PENDING' || photo.upload_status === 'FAILED') {
            const localFile = photo.localFile || null;
            if (localFile) {
              candidates.push({ sectionId: s.id, itemId: item.id, photo, file: localFile });
            }
          }
        }
      }
    }

    if (candidates.length === 0) return;

    isResumingRef.current = true;
    try {
      // Se não possui backendId, garante rascunho antes de disparar uploads
      let validDraftId = currentRep.backendId;
      if (!validDraftId) {
        try {
          const draftRes = await ensureDraftInspection(currentRep);
          if (draftRes && draftRes.id) {
            validDraftId = draftRes.id;
            reportRef.current = { ...reportRef.current, backendId: draftRes.id };
            setReport(prev => ({ ...prev, backendId: draftRes.id }));
          }
        } catch (e) {
          console.warn('[Resume Uploads] Não foi possível garantir rascunho no servidor:', e);
          return;
        }
      }

      // Envia cada foto sequencialmente, abortando se a vistoria ativa mudar no meio
      for (const cand of candidates) {
        if (reportRef.current.id !== currentRep.id) {
          console.log('[Resume Uploads] Vistoria alterada durante retomada. Interrompendo.');
          break;
        }
        const photoWithDraft: InspectionPhoto = {
          ...cand.photo,
          draft_inspection_id: validDraftId || cand.photo.draft_inspection_id
        };
        await uploadSinglePhoto(cand.sectionId, cand.itemId, photoWithDraft, cand.file);
      }
    } catch (err) {
      console.warn('[Resume Uploads] Erro durante retomada de uploads pendentes:', err);
    } finally {
      isResumingRef.current = false;
    }
  }, [uploadSinglePhoto]);

  // Retomada automática única ao carregar o rascunho salvo (evita loops contínuos de retry)
  const hasAttemptedInitialResume = React.useRef(false);
  useEffect(() => {
    if (isLoaded && !hasAttemptedInitialResume.current) {
      hasAttemptedInitialResume.current = true;
      if (isNetworkOnline()) {
        resumePendingUploads();
      }
    }
  }, [isLoaded, resumePendingUploads]);

  // Photos
  const handlePhotoUpload = async (
    sectionId: string, 
    itemId: string, 
    e: React.ChangeEvent<HTMLInputElement>,
    onError?: (error: Error) => void
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const fileList = Array.from(files) as File[];
    e.target.value = ''; // Permite selecionar o mesmo arquivo se necessário

    let currentDraftId = reportRef.current.backendId || reportRef.current.id;

    // 1. Cria objetos locais imediatamente para exibição e persistência com status PENDING
    const createdPhotos: { photo: InspectionPhoto; file: File }[] = [];
    let lastError: Error | null = null;
    let failureCount = 0;

    for (const file of fileList) {
      try {
        const photo = await createLocalPhoto(file, currentDraftId);
        createdPhotos.push({ photo, file });
      } catch (err: any) {
        failureCount++;
        lastError = err instanceof Error ? err : new Error(String(err?.message || err));
        console.error('[handlePhotoUpload] Falha ao normalizar/preparar foto local:', err);
      }
    }

    if (failureCount > 0 && lastError) {
      onError?.(lastError);
    }

    if (createdPhotos.length === 0) {
      return;
    }

    // 2. Adiciona fotos imediatamente ao relatório local (preview visual e cache IndexedDB)
    setReport(prev => ({
      ...prev,
      sections: prev.sections.map(s => 
        s.id === sectionId 
          ? { 
              ...s, 
              items: s.items.map(item => 
                item.id === itemId 
                  ? { ...item, photos: [...item.photos, ...createdPhotos.map(cp => cp.photo)] } 
                  : item
              ) 
            } 
          : s
      )
    }));

    // 3. Se estiver online, garante rascunho de vistoria no backend ANTES de enviar as fotos
    if (isNetworkOnline()) {
      let validBackendId = reportRef.current.backendId;
      if (!validBackendId) {
        try {
          const draftRes = await ensureDraftInspection(reportRef.current);
          if (draftRes && draftRes.id) {
            validBackendId = draftRes.id;
            reportRef.current = { ...reportRef.current, backendId: draftRes.id };
            setReport(prev => ({ ...prev, backendId: draftRes.id }));
          }
        } catch (err) {
          console.warn('Falha ao registrar rascunho de vistoria no servidor antes do envio das fotos. Fotos preservadas como PENDING:', err);
          // As fotos permanecem seguras como PENDING localmente, permitindo retry posterior
          return;
        }
      }

      // Envia cada foto vinculada ao ID válido confirmado
      for (const { photo, file } of createdPhotos) {
        const photoToUpload = validBackendId ? { ...photo, draft_inspection_id: validBackendId } : photo;
        uploadSinglePhoto(sectionId, itemId, photoToUpload, file);
      }
    }
  };

  const retryPhotoUpload = useCallback(async (sectionId: string, itemId: string, photoId: string) => {
    const section = reportRef.current.sections.find(s => s.id === sectionId);
    const item = section?.items.find(i => i.id === itemId);
    const photo = item?.photos.find(p => p.id === photoId);
    if (!photo) return;

    await uploadSinglePhoto(sectionId, itemId, photo, photo.localFile);
  }, [uploadSinglePhoto]);

  // Listener para evento 'online' (reativa uploads pendentes/falhos quando conexão voltar)
  useEffect(() => {
    const handleOnline = () => {
      resumePendingUploads();
    };

    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [resumePendingUploads]);

  const removePhoto = (sectionId: string, itemId: string, photoId: string) => {
    setReport(prev => ({
      ...prev,
      sections: prev.sections.map(s => 
        s.id === sectionId 
          ? { 
              ...s, 
              items: s.items.map(item => 
                item.id === itemId 
                  ? { ...item, photos: item.photos.filter(p => p.id !== photoId) } 
                  : item
              ) 
            } 
          : s
      )
    }));
  };

  const updatePhotoDescription = (sectionId: string, itemId: string, photoId: string, description: string) => {
    setReport(prev => ({
      ...prev,
      sections: prev.sections.map(s => 
        s.id === sectionId 
          ? { 
              ...s, 
              items: s.items.map(item => 
                item.id === itemId 
                  ? { 
                      ...item, 
                      photos: item.photos.map(p => p.id === photoId ? { ...p, description } : p) 
                    } 
                  : item
              ) 
            } 
          : s
      )
    }));
  };

  const setPhotoAnalysisStatus = useCallback((sectionId: string, itemId: string, photoId: string, status: PhotoAnalysisStatus) => {
    setReport(prev => ({
      ...prev,
      sections: prev.sections.map(s => 
        s.id === sectionId 
          ? { 
              ...s, 
              items: s.items.map(item => 
                item.id === itemId 
                  ? { 
                      ...item, 
                      photos: item.photos.map(p => {
                        if (p.id !== photoId) return p;
                        return {
                          ...p,
                          _wasAnalysed: p.analysis_status === 'analisada' ? true : (p._wasAnalysed ?? false),
                          analysis_status: status
                        };
                      }) 
                    } 
                  : item
              ) 
            } 
          : s
      )
    }));
  }, []);

  const applyPhotoAnalysisSuccess = useCallback((sectionId: string, itemId: string, photoId: string, result: AIAnalysisResult) => {
    setReport(prev => ({
      ...prev,
      sections: prev.sections.map(s => {
        if (s.id !== sectionId) return s;
        return {
          ...s,
          items: s.items.map(item => {
            if (item.id !== itemId) return item;

            // Atualiza a foto correspondente sem tocar nas outras
            const updatedPhotos = item.photos.map(p => {
              if (p.id !== photoId) return p;
              return {
                ...p,
                analysis_status: 'analisada' as PhotoAnalysisStatus,
                _wasAnalysed: false,
                description: p.description || result.legenda_curta
              };
            });

            // Sugestões de status e descrição de IA no item
            const aiText = `Item: ${result.item_detectado} (${result.material_aparente})\nObservações: ${result.anomalia_identificada} (Gravidade: ${result.gravidade.toUpperCase()})`;
            const suggestedStatus = (result.status_sugerido && result.status_sugerido !== 'N/A') ? (result.status_sugerido as Status) : item.status;

            return {
              ...item,
              photos: updatedPhotos,
              aiSuggestedStatus: (result.status_sugerido as Status) || item.aiSuggestedStatus,
              aiSuggestedDescription: aiText,
              // Adota status sugerido se o status do item ainda estiver indefinido
              status: item.status || suggestedStatus,
              // Preserva item.description intacto para o perito; inicializa apenas se vazio
              description: item.description ? item.description : result.anomalia_identificada
            };
          })
        };
      })
    }));
  }, []);

  const applyPhotoAnalysisFailure = useCallback((sectionId: string, itemId: string, photoId: string) => {
    setReport(prev => ({
      ...prev,
      sections: prev.sections.map(s => {
        if (s.id !== sectionId) return s;
        return {
          ...s,
          items: s.items.map(item => {
            if (item.id !== itemId) return item;
            return {
              ...item,
              photos: item.photos.map(p => {
                if (p.id !== photoId) return p;
                // Preserva análise prévia válida se for uma reanálise que falhou
                const wasValidBefore = p._wasAnalysed || p.analysis_status === 'analisada';
                const nextStatus: PhotoAnalysisStatus = wasValidBefore ? 'analisada' : 'falha';
                return { ...p, analysis_status: nextStatus, _wasAnalysed: false };
              })
            };
          })
        };
      })
    }));
  }, []);

  /**
   * Renova URLs pré-assinadas expiradas da vistoria sem recarregar
   * o relatório inteiro e sem sobrescrever modificações locais pendentes.
   */
  const refreshExpiredPhotoUrls = useCallback(async (photoIds?: string[]) => {
    if (!report.backendId) return;

    try {
      const urls = await refreshPhotoUrls(report.backendId, photoIds);
      if (!urls || Object.keys(urls).length === 0) return;

      setReport(prev => ({
        ...prev,
        sections: prev.sections.map(sec => ({
          ...sec,
          items: sec.items.map(item => ({
            ...item,
            photos: item.photos.map(photo => {
              const freshUrl = urls[photo.id];
              if (freshUrl) {
                return { ...photo, url: freshUrl };
              }
              return photo;
            })
          }))
        }))
      }));
    } catch (err) {
      console.warn('[RefreshPhotoUrls] Falha ao renovar URLs:', err);
    }
  }, [report.backendId]);

  /**
   * Tenta recuperar uma imagem que falhou ao carregar:
   * 1. A partir do arquivo local (localFile), se presente
   * 2. Ou solicitando nova URL pré-assinada ao backend (se Cloud)
   */
  const recoverPhotoUrl = useCallback(async (sectionId: string, itemId: string, photo: InspectionPhoto): Promise<boolean> => {
    // 1. Tenta recuperar localmente se houver arquivo local (File/Blob)
    if (photo.localFile && typeof URL !== 'undefined' && URL.createObjectURL) {
      try {
        const freshBlobUrl = URL.createObjectURL(photo.localFile);
        updatePhotoInState(sectionId, itemId, photo.id, { url: freshBlobUrl });
        return true;
      } catch (e) {
        console.warn(`[recoverPhotoUrl] Falha ao reviver blob local da foto ${photo.id}:`, e);
      }
    }

    // 2. Se for foto Cloud (com storage_key), busca nova URL pré-assinada
    const inspectionId = report.backendId || report.id;
    if (inspectionId && photo.storage_key) {
      try {
        const urls = await refreshPhotoUrls(inspectionId, [photo.id]);
        const freshUrl = urls[photo.id];
        if (freshUrl) {
          updatePhotoInState(sectionId, itemId, photo.id, { url: freshUrl });
          return true;
        }
      } catch (err) {
        console.warn(`[recoverPhotoUrl] Falha ao renovar URL Cloud da foto ${photo.id}:`, err);
      }
    }

    return false;
  }, [report.backendId, report.id, updatePhotoInState]);

  // Furniture
  const addFurnitureItem = () => {
    const newItem: FurnitureItem = {
      id: crypto.randomUUID(),
      description: '',
      quantity: '',
      status: 'Bom',
      observations: ''
    };
    setReport(prev => ({
      ...prev,
      furnitureInventory: [...prev.furnitureInventory, newItem]
    }));
  };

  const updateFurnitureItem = (id: string, field: keyof FurnitureItem, value: string) => {
    setReport(prev => ({
      ...prev,
      furnitureInventory: prev.furnitureInventory.map(item => 
        item.id === id ? { ...item, [field]: value } : item
      )
    }));
  };

  const removeFurnitureItem = (id: string) => {
    setReport(prev => ({
      ...prev,
      furnitureInventory: prev.furnitureInventory.filter(item => item.id !== id)
    }));
  };

  // Comments
  const addCommentTopic = () => {
    const newTopic: GeneralCommentTopic = {
      id: crypto.randomUUID(),
      title: '',
      points: ['']
    };
    setReport(prev => ({
      ...prev,
      generalComments: [...prev.generalComments, newTopic]
    }));
  };

  const updateCommentTopic = (id: string, title: string) => {
    setReport(prev => ({
      ...prev,
      generalComments: prev.generalComments.map(t => t.id === id ? { ...t, title } : t)
    }));
  };

  const removeCommentTopic = (id: string) => {
    setReport(prev => ({
      ...prev,
      generalComments: prev.generalComments.filter(t => t.id !== id)
    }));
  };

  const addCommentPoint = (topicId: string) => {
    setReport(prev => ({
      ...prev,
      generalComments: prev.generalComments.map(t => 
        t.id === topicId ? { ...t, points: [...t.points, ''] } : t
      )
    }));
  };

  const updateCommentPoint = (topicId: string, pointIndex: number, value: string) => {
    setReport(prev => ({
      ...prev,
      generalComments: prev.generalComments.map(t => 
        t.id === topicId 
          ? { ...t, points: t.points.map((p, i) => i === pointIndex ? value : p) } 
          : t
      )
    }));
  };

  const removeCommentPoint = (topicId: string, pointIndex: number) => {
    setReport(prev => ({
      ...prev,
      generalComments: prev.generalComments.map(t => 
        t.id === topicId 
          ? { ...t, points: t.points.filter((_, i) => i !== pointIndex) } 
          : t
      )
    }));
  };

  // Witnesses
  const updateWitness = (id: string, field: keyof Witness, value: string) => {
    setReport(prev => ({
      ...prev,
      witnesses: prev.witnesses.map(w => 
        w.id === id ? { ...w, [field]: value } : w
      )
    }));
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setReport(prev => ({ ...prev, companyLogo: reader.result as string }));
      };
      reader.readAsDataURL(file);
    }
  };

  // Inicia uma nova vistoria isolada, garantindo preservação do rascunho anterior
  const startNewInspection = async () => {
    // 1. Salva o rascunho atual antes de iniciar um novo para não perder nada
    if (reportRef.current && reportRef.current.id) {
      try {
        await set(getDraftKey(reportRef.current.id), reportRef.current);
        if (reportRef.current.backendId) {
          await set(getDraftKey(reportRef.current.backendId), reportRef.current);
        }
      } catch (err) {
        console.warn('Erro ao preservar rascunho anterior:', err);
      }
    }

    // 2. Limpa mapa de uploads em andamento e rascunhos pendentes
    const { clearActiveUploads } = await import('../services/photoStorageService');
    clearActiveUploads();
    const { clearEnsureDraftPromises } = await import('../services/inspectionService');
    clearEnsureDraftPromises();

    // 3. Cria novo relatório com novo UUID único e limpo
    const freshReport = createFreshReport(
      reportRef.current.companyName || '',
      reportRef.current.inspectorName || '',
      reportRef.current.companyLogo
    );

    // 4. Salva o novo rascunho isoladamente
    await set(getDraftKey(freshReport.id), freshReport);
    await set(ACTIVE_DRAFT_KEY, freshReport.id);

    // 5. Atualiza estado de forma síncrona no ref e no state
    reportRef.current = freshReport;
    setReport(freshReport);
    setExpandedSections({ [freshReport.sections[0].id]: true });
    return freshReport.id;
  };

  // Carrega os dados de uma vistoria específica pelo seu identificador (local ou servidor)
  const loadInspection = async (targetId: string) => {
    if (!targetId) return;

    // Se já estiver com essa vistoria carregada no estado
    if (reportRef.current.id === targetId || reportRef.current.backendId === targetId) {
      return reportRef.current;
    }

    isLoadingInspectionRef.current = true;
    try {
      // 1. Preserva o rascunho atual antes de alternar
      if (reportRef.current && reportRef.current.id) {
        try {
          await set(getDraftKey(reportRef.current.id), reportRef.current);
          if (reportRef.current.backendId) {
            await set(getDraftKey(reportRef.current.backendId), reportRef.current);
          }
        } catch (err) {
          console.warn('Erro ao preservar rascunho anterior ao carregar nova vistoria:', err);
        }
      }

      // 2. Limpa uploads em andamento da vistoria anterior
      const { clearActiveUploads } = await import('../services/photoStorageService');
      clearActiveUploads();
      const { clearEnsureDraftPromises } = await import('../services/inspectionService');
      clearEnsureDraftPromises();

      // 3. Tenta buscar rascunho local no IndexedDB
      let localDraft: InspectionReport | null = null;
      try {
        localDraft = (await get(getDraftKey(targetId))) || null;
      } catch (e) {
        console.warn('Erro ao ler rascunho local:', e);
      }

      // 4. Tenta buscar dados mais recentes do backend
      let backendReport: InspectionReport | null = null;
      let fetchError: any = null;
      try {
        backendReport = await fetchInspection(targetId);
      } catch (fetchErr: any) {
        console.warn('Falha ao buscar vistoria do servidor (pode estar offline):', fetchErr);
        fetchError = fetchErr;
      }

      let finalReport: InspectionReport;

      if (backendReport) {
        // Se houver rascunho local com fotos locais pendentes ou localFile, mescla com o backend
        if (localDraft) {
          const localPhotosMap = new Map<string, InspectionPhoto>();
          localDraft.sections?.forEach(s => {
            s.items?.forEach(i => {
              i.photos?.forEach(p => {
                if (p.localFile || p.upload_status === 'PENDING' || p.upload_status === 'UPLOADING') {
                  localPhotosMap.set(p.id, p);
                }
              });
            });
          });

          finalReport = {
            ...backendReport,
            sections: backendReport.sections.map(s => ({
              ...s,
              items: s.items.map(i => ({
                ...i,
                photos: i.photos.map(p => {
                  const localP = localPhotosMap.get(p.id);
                  if (localP) {
                    return {
                      ...p,
                      localFile: localP.localFile,
                      url: localP.localFile && typeof URL !== 'undefined' && URL.createObjectURL
                        ? URL.createObjectURL(localP.localFile)
                        : p.url,
                      upload_status: localP.upload_status || p.upload_status
                    };
                  }
                  return p;
                })
              }))
            }))
          };
        } else {
          finalReport = backendReport;
        }
      } else if (localDraft) {
        finalReport = reviveReport(localDraft);
      } else {
        // Distingue causas reais de erro para evitar tela falsa de registro inexistente
        if (fetchError?.status === 404) {
          throw new Error(`A vistoria solicitada não foi encontrada no servidor.`);
        }
        if (fetchError?.status === 401 || fetchError?.status === 403) {
          throw new Error('Sua sessão expirou ou você não possui permissão para acessar esta vistoria.');
        }
        if (!isNetworkOnline() || fetchError?.name === 'TypeError') {
          throw new Error('Falha de conexão com a internet. Verifique sua rede e tente novamente.');
        }
        if (fetchError?.status && fetchError.status >= 500) {
          throw new Error(`O servidor encontrou uma instabilidade temporária (${fetchError.status}). Tente novamente.`);
        }
        throw new Error(fetchError?.message || `Não foi possível abrir a vistoria.`);
      }

      // 5. Salva no cache local e atualiza o ID ativo
      await set(getDraftKey(finalReport.id), finalReport);
      if (finalReport.backendId) {
        await set(getDraftKey(finalReport.backendId), finalReport);
      }
      await set(ACTIVE_DRAFT_KEY, finalReport.id);

      reportRef.current = finalReport;
      setReport(finalReport);
      const expanded: Record<string, boolean> = {};
      (finalReport.sections || []).forEach(s => { expanded[s.id] = true; });
      setExpandedSections(expanded);

      return finalReport;
    } finally {
      isLoadingInspectionRef.current = false;
    }
  };

  const resetReport = async () => {
    return await startNewInspection();
  };

  const clearReport = async () => {
    return await startNewInspection();
  };

  return {
    report,
    setReport,
    expandedSections,
    updateMetadata,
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
    addFurnitureItem,
    updateFurnitureItem,
    removeFurnitureItem,
    addCommentTopic,
    updateCommentTopic,
    removeCommentTopic,
    addCommentPoint,
    updateCommentPoint,
    removeCommentPoint,
    updateWitness,
    handleLogoUpload,
    resetReport,
    clearReport,
    startNewInspection,
    loadInspection,
    refreshExpiredPhotoUrls,
    recoverPhotoUrl,
    resumePendingUploads,
    isLoaded
  };
}

