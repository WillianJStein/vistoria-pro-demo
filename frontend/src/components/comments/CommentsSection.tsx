import React, { useState } from 'react';
import { MessageSquare, Plus, Trash2, X } from 'lucide-react';
import { useReport } from '../../contexts/ReportContext';
import { ConfirmModal } from '../ui/ConfirmModal';

export function CommentsSection() {
  const { 
    report, 
    addCommentTopic, 
    removeCommentTopic, 
    updateCommentTopic, 
    addCommentPoint, 
    updateCommentPoint, 
    removeCommentPoint 
  } = useReport();

  const [topicToDelete, setTopicToDelete] = useState<{ id: string, title: string } | null>(null);

  return (
    <section className="bg-white dark:bg-neutral-900 rounded-3xl p-8 shadow-sm border border-neutral-200 dark:border-neutral-800 mb-8">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-2 text-brand-600 dark:text-brand-400">
          <MessageSquare size={20} />
          <h2 className="font-bold uppercase text-xs tracking-widest">Comentários Gerais</h2>
        </div>
        <button 
          onClick={addCommentTopic}
          className="flex items-center gap-2 text-xs font-bold bg-brand-500 text-white px-5 py-2.5 rounded-full hover:bg-brand-600 transition-all shadow-lg shadow-brand-500/20"
        >
          <Plus size={16} /> Adicionar Título
        </button>
      </div>

      <div className="space-y-6">
        {report.generalComments.map((topic) => (
          <div key={topic.id} className="p-6 bg-neutral-50 dark:bg-neutral-800/30 rounded-2xl border border-neutral-200 dark:border-neutral-800 space-y-4 relative group">
            <button 
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setTopicToDelete({ id: topic.id, title: topic.title || 'Sem título' });
              }}
              className="absolute top-4 right-4 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 p-2 rounded-lg transition-colors"
            >
              <Trash2 size={18} />
            </button>
            
            <div className="space-y-2">
              <label className="text-[10px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest">Título do Comentário</label>
              <input 
                type="text" 
                value={topic.title}
                onChange={(e) => updateCommentTopic(topic.id, e.target.value)}
                placeholder="Ex: Porta de Entrada, Salão Principal..."
                className="w-full bg-white dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-3 text-sm font-bold focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white dark:text-white"
              />
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-[10px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest">Lista de Descrições</label>
                <button 
                  onClick={() => addCommentPoint(topic.id)}
                  className="text-[10px] font-bold text-neutral-900 dark:text-neutral-100 hover:underline flex items-center gap-1"
                >
                  <Plus size={12} /> Adicionar Ponto
                </button>
              </div>
              
              <div className="space-y-2">
                {topic.points.map((point, pIndex) => (
                  <div key={pIndex} className="flex items-center gap-2">
                    <div className="w-1.5 h-1.5 rounded-full bg-neutral-300 dark:bg-neutral-600 shrink-0" />
                    <input 
                      type="text" 
                      value={point}
                      onChange={(e) => updateCommentPoint(topic.id, pIndex, e.target.value)}
                      placeholder="Descreva aqui..."
                      className="w-full bg-white dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-lg p-2 text-sm focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white dark:text-white"
                    />
                    <button 
                      onClick={() => removeCommentPoint(topic.id, pIndex)}
                      className="text-neutral-400 dark:text-neutral-600 hover:text-red-500 transition-colors"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ))}
        
        {report.generalComments.length === 0 && (
          <div className="py-12 text-center text-neutral-400 dark:text-neutral-600 text-xs uppercase tracking-widest italic border-2 border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
            Nenhum comentário geral adicionado
          </div>
        )}
      </div>

      <ConfirmModal 
        isOpen={topicToDelete !== null}
        onClose={() => setTopicToDelete(null)}
        onConfirm={() => {
          if (topicToDelete) removeCommentTopic(topicToDelete.id);
        }}
        title="Excluir Tópico"
        message={`Tem certeza que deseja excluir o tópico "${topicToDelete?.title}"? Todos os seus pontos serão perdidos.`}
      />
    </section>
  );
}
