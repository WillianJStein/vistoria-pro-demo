import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useReport } from '../../contexts/ReportContext';
import { ConservationState as ConservationStateType } from '../../types';

export function ConservationState() {
  const { report, updateMetadata } = useReport();

  return (
    <>
      {/* Characteristics Section (Fixed Text) */}
      <section className="bg-white dark:bg-neutral-900 rounded-3xl p-8 shadow-sm border border-neutral-200 dark:border-neutral-800 mb-8">
        <div className="flex items-center gap-2 mb-6 text-neutral-800 dark:text-neutral-300">
          <CheckCircle2 size={20} />
          <h2 className="font-semibold uppercase text-xs tracking-widest">Características da Vistoria de {report.type === 'entrada' ? 'Entrada' : 'Saída'}</h2>
        </div>
        <div className="p-6 bg-neutral-50 dark:bg-neutral-800/50 rounded-2xl text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed border border-neutral-200 dark:border-neutral-800 space-y-4">
          <p className="font-bold">No laudo relatado acima, retrata fielmente o estado do imóvel no momento da vistoria. As fotos poderão ser utilizadas como forma de comprovação do estado autêntico do imóvel, se caso a vistoria em forma de texto não o relate.</p>
          <p className="text-neutral-500 dark:text-neutral-500 italic">Obs.: Caso não tenha recebido as fotos, solicite-as através do e-mail</p>
        </div>
      </section>

      {/* Conservation State Section */}
      <section className="bg-white dark:bg-neutral-900 rounded-3xl p-8 shadow-sm border border-neutral-200 dark:border-neutral-800 mb-8">
        <div className="flex items-center gap-2 mb-6 text-neutral-800 dark:text-neutral-300">
          <CheckCircle2 size={20} />
          <h2 className="font-semibold uppercase text-xs tracking-widest">Estado de Conservação</h2>
        </div>
        
        <div className="space-y-6">
          <div className="space-y-4">
            <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-wider">Selecione o Estado Geral:</label>
            <div className="flex flex-wrap gap-3">
              {(['Novo', 'Ótimo', 'Bom', 'Regular', 'Ruim'] as ConservationStateType[]).map((state) => (
                <button
                  key={state}
                  onClick={() => updateMetadata('overallConservationState', state)}
                  className={`px-6 py-3 rounded-full text-sm font-bold transition-all ${
                    report.overallConservationState === state
                      ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 shadow-lg scale-105'
                      : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700'
                  }`}
                >
                  {state}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[10px] text-neutral-700 dark:text-neutral-300 uppercase tracking-tight">
            <div className="space-y-1">
              <p><span className="font-bold text-neutral-600 dark:text-neutral-400">-Novo estado:</span> primeiro uso</p>
              <p><span className="font-bold text-neutral-600 dark:text-neutral-400">-Ótimo estado:</span> semi-novo, sem avarias.</p>
              <p><span className="font-bold text-neutral-600 dark:text-neutral-400">-Bom estado:</span> com uso, podendo conter: leves manchas, riscos, trincas, desgaste e furos.</p>
            </div>
            <div className="space-y-1">
              <p><span className="font-bold text-neutral-600 dark:text-neutral-400">-Estado regular:</span> relevantes, podendo conter: gotejamento, trincas, manchas e desgastes em grandes proporções.</p>
              <p><span className="font-bold text-neutral-600 dark:text-neutral-400">-Estado ruim:</span> danos graves, podendo conter: infiltração, rachaduras, danificações, pragas e vazamento.</p>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
