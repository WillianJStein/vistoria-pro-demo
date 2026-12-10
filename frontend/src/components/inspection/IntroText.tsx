import React from 'react';

export function IntroText() {
  return (
    <section className="bg-white dark:bg-neutral-900 rounded-3xl p-8 shadow-sm border border-neutral-200 dark:border-neutral-800 mb-8">
      <div className="bg-neutral-50 dark:bg-neutral-800/50 p-6 rounded-2xl text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed italic border border-neutral-200 dark:border-neutral-800">
        "Este relatório de vistoria tem o objetivo retratar o estado de conservação e funcionamento do imóvel. 
        A presente vistoria foi realizada por observação estética da construção e acabamentos, retratando em detalhes o estado do imóvel no momento da vistoria, não se atendo a aspectos estruturais de solidez, fundações e vícios ocultos. Caso algo não esteja relatado na forma de texto, mas esteja visível nas fotos que acompanham esta vistoria, as mesmas poderão ser utilizadas para efeitos de comprovação das características e estado de conservação."
      </div>
    </section>
  );
}
