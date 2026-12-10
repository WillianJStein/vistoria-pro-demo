import React from 'react';
import { Users } from 'lucide-react';
import { useReport } from '../../contexts/ReportContext';

export function WitnessesSection() {
  const { report, updateWitness } = useReport();

  return (
    <section className="bg-white dark:bg-neutral-900 rounded-3xl p-8 shadow-sm border border-neutral-200 dark:border-neutral-800 mb-8">
      <div className="flex items-center gap-2 mb-6 text-neutral-800 dark:text-neutral-300">
        <Users size={20} />
        <h2 className="font-semibold uppercase text-xs tracking-widest">Testemunhas</h2>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
        {report.witnesses.map((witness, index) => (
          <div key={witness.id} className="space-y-4 p-4 bg-neutral-50 dark:bg-neutral-800/50 rounded-2xl border border-neutral-200 dark:border-neutral-800">
            <h3 className="text-[10px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest">Testemunha {index + 1}</h3>
            <div className="space-y-3">
              <input 
                type="text" 
                value={witness.name}
                onChange={(e) => updateWitness(witness.id, 'name', e.target.value)}
                placeholder="Nome Completo"
                className="w-full bg-white dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-lg p-3 text-sm focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white dark:text-white"
              />
              <div className="grid grid-cols-2 gap-3">
                <input 
                  type="text" 
                  value={witness.cpf}
                  onChange={(e) => updateWitness(witness.id, 'cpf', e.target.value)}
                  placeholder="CPF"
                  className="w-full bg-white dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-lg p-3 text-sm focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white dark:text-white"
                />
                <input 
                  type="text" 
                  value={witness.rg}
                  onChange={(e) => updateWitness(witness.id, 'rg', e.target.value)}
                  placeholder="RG"
                  className="w-full bg-white dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-lg p-3 text-sm focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white dark:text-white"
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
