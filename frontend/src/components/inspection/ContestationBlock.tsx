import React from 'react';
import { AlertCircle } from 'lucide-react';
import { useReport } from '../../contexts/ReportContext';

export function ContestationBlock() {
  const { report, updateMetadata } = useReport();

  return (
    <section className="bg-white dark:bg-neutral-900 rounded-3xl p-8 shadow-sm border border-neutral-200 dark:border-neutral-800 border-l-8 border-l-neutral-900 dark:border-l-white mb-8">
      <div className="flex items-center gap-4">
        <div className="bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 p-3 rounded-2xl">
          <AlertCircle size={24} />
        </div>
        <div className="flex-1">
          <p className="text-sm font-bold text-neutral-900 dark:text-white leading-relaxed">
            Após a data da entrega das chaves, as partes têm o prazo de 
            <input 
              type="number" 
              value={report.contestationDays}
              onChange={(e) => updateMetadata('contestationDays', parseInt(e.target.value) || 0)}
              className="mx-2 w-16 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-lg p-1 text-center font-bold focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white dark:text-white"
            />
            dias corridos para fazer contestação.
          </p>
        </div>
      </div>
    </section>
  );
}
