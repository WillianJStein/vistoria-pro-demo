import React, { useState, useEffect } from 'react';
import { FileText, MapPin, Building2, User, PenTool, Calendar, Search, Loader2 } from 'lucide-react';
import { useReport } from '../../contexts/ReportContext';
import { useAuth } from '../../contexts/AuthContext';

export function MetadataForm() {
  const { report, updateMetadata } = useReport();
  const { user } = useAuth();
  const [loadingCep, setLoadingCep] = useState(false);

  // Sincroniza o nome do vistoriador autenticado com o relatório
  useEffect(() => {
    if (user?.name && report.inspectorName !== user.name) {
      updateMetadata('inspectorName', user.name);
    }
  }, [user, report.inspectorName, updateMetadata]);

  const handleCepChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Formata o CEP básico: 00000-000
    let value = e.target.value.replace(/\D/g, '');
    if (value.length > 5) {
      value = value.replace(/^(\d{5})(\d)/, '$1-$2');
    }
    updateMetadata('propertyZip', value);
  };

  const handleCepBlur = async () => {
    const cep = report.propertyZip.replace(/\D/g, '');
    if (cep.length !== 8) return;

    setLoadingCep(true);
    try {
      const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const data = await response.json();
      
      if (!data.erro) {
        updateMetadata('propertyAddress', data.logradouro || '');
        updateMetadata('propertyNeighborhood', data.bairro || '');
        updateMetadata('propertyCity', data.localidade || '');
        updateMetadata('propertyState', data.uf || '');
      }
    } catch (error) {
      console.error("Erro ao buscar CEP:", error);
    } finally {
      setLoadingCep(false);
    }
  };

  return (
    <section className="bg-white dark:bg-neutral-900 rounded-3xl p-8 shadow-sm border border-neutral-200 dark:border-neutral-800 mb-8">
      <div className="flex items-center gap-2 mb-6 text-brand-600 dark:text-brand-400">
        <FileText size={20} />
        <h2 className="font-bold uppercase text-xs tracking-widest">Informações Gerais</h2>
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
        
        {/* Bloco de Endereço */}
        <div className="col-span-1 md:col-span-12">
          <h3 className="text-[10px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest mb-4 flex items-center gap-2">
            <MapPin size={12} /> Localização do Imóvel
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 bg-neutral-50 dark:bg-neutral-800/50 p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800">
            
            <div className="col-span-1 md:col-span-3 space-y-2 relative">
              <label className="text-xs font-bold text-neutral-800 dark:text-neutral-300 uppercase">CEP <span className="text-rose-500">*</span></label>
              <div className="relative">
                <input 
                  type="text" 
                  maxLength={9}
                  value={report.propertyZip}
                  onChange={handleCepChange}
                  onBlur={handleCepBlur}
                  placeholder="00000-000"
                  className={`w-full bg-white dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 pr-10 focus:ring-2 focus:ring-brand-500 transition-all dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 ${!report.propertyZip ? 'ring-1 ring-rose-500/20' : ''}`}
                />
                <div className="absolute right-3 top-4 text-neutral-400">
                  {loadingCep ? <Loader2 size={18} className="animate-spin" /> : <Search size={18} />}
                </div>
              </div>
            </div>

            <div className="col-span-1 md:col-span-7 space-y-2">
              <label className="text-xs font-bold text-neutral-800 dark:text-neutral-300 uppercase">Logradouro / Rua <span className="text-rose-500">*</span></label>
              <input 
                type="text" 
                value={report.propertyAddress}
                onChange={(e) => updateMetadata('propertyAddress', e.target.value)}
                placeholder="Ex: Rua das Flores"
                className={`w-full bg-white dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 focus:ring-2 focus:ring-brand-500 transition-all dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 ${!report.propertyAddress ? 'ring-1 ring-rose-500/20' : ''}`}
              />
            </div>

            <div className="col-span-1 md:col-span-2 space-y-2">
              <label className="text-xs font-bold text-neutral-800 dark:text-neutral-300 uppercase">Número <span className="text-rose-500">*</span></label>
              <input 
                type="text" 
                value={report.propertyNumber}
                onChange={(e) => updateMetadata('propertyNumber', e.target.value)}
                placeholder="Ex: 123"
                className={`w-full bg-white dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 focus:ring-2 focus:ring-brand-500 transition-all dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 ${!report.propertyNumber ? 'ring-1 ring-rose-500/20' : ''}`}
              />
            </div>

            <div className="col-span-1 md:col-span-4 space-y-2">
              <label className="text-xs font-bold text-neutral-800 dark:text-neutral-300 uppercase">Complemento</label>
              <input 
                type="text" 
                value={report.propertyComplement}
                onChange={(e) => updateMetadata('propertyComplement', e.target.value)}
                placeholder="Ex: Apto 101, Bloco B"
                className="w-full bg-white dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 focus:ring-2 focus:ring-brand-500 transition-all dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600"
              />
            </div>

            <div className="col-span-1 md:col-span-4 space-y-2">
              <label className="text-xs font-bold text-neutral-800 dark:text-neutral-300 uppercase">Bairro <span className="text-rose-500">*</span></label>
              <input 
                type="text" 
                value={report.propertyNeighborhood}
                onChange={(e) => updateMetadata('propertyNeighborhood', e.target.value)}
                placeholder="Ex: Centro"
                className={`w-full bg-white dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 focus:ring-2 focus:ring-brand-500 transition-all dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 ${!report.propertyNeighborhood ? 'ring-1 ring-rose-500/20' : ''}`}
              />
            </div>

            <div className="col-span-1 md:col-span-3 space-y-2">
              <label className="text-xs font-bold text-neutral-800 dark:text-neutral-300 uppercase">Cidade <span className="text-rose-500">*</span></label>
              <input 
                type="text" 
                value={report.propertyCity}
                onChange={(e) => updateMetadata('propertyCity', e.target.value)}
                placeholder="Cidade"
                className={`w-full bg-white dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 focus:ring-2 focus:ring-brand-500 transition-all dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 ${!report.propertyCity ? 'ring-1 ring-rose-500/20' : ''}`}
              />
            </div>

            <div className="col-span-1 md:col-span-1 space-y-2">
              <label className="text-xs font-bold text-neutral-800 dark:text-neutral-300 uppercase">UF <span className="text-rose-500">*</span></label>
              <input 
                type="text" 
                value={report.propertyState}
                maxLength={2}
                onChange={(e) => updateMetadata('propertyState', e.target.value.toUpperCase())}
                placeholder="SP"
                className={`w-full bg-white dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 focus:ring-2 focus:ring-brand-500 transition-all dark:text-white text-center placeholder:text-neutral-400 dark:placeholder:text-neutral-600 ${!report.propertyState ? 'ring-1 ring-rose-500/20' : ''}`}
              />
            </div>
          </div>
        </div>
        
        {/* Bloco de Empreendimento */}
        <div className="col-span-1 md:col-span-6 space-y-2">
          <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-wider flex items-center gap-2">
            <Building2 size={14} /> Nome do Empreendimento
          </label>
          <input 
            type="text" 
            value={report.developmentName || ''}
            onChange={(e) => updateMetadata('developmentName', e.target.value)}
            placeholder="Ex: Edifício Solar, Condomínio das Palmeiras"
            className="w-full bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 focus:ring-2 focus:ring-brand-500 transition-all dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600"
          />
        </div>
        
        <div className="col-span-1 md:col-span-6 space-y-2">
          <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-wider flex items-center gap-2">
            <FileText size={14} /> Informações do Empreendimento
          </label>
          <input 
            type="text" 
            value={report.developmentInfo || ''}
            onChange={(e) => updateMetadata('developmentInfo', e.target.value)}
            placeholder="Ex: Conjunto habitacional 32, Bloco A"
            className="w-full bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 focus:ring-2 focus:ring-brand-500 transition-all dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600"
          />
        </div>
        
        <div className="col-span-1 md:col-span-4 space-y-2">
          <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-wider flex items-center gap-2">
            <User size={14} /> Inquilino / Cliente <span className="text-rose-500">*</span>
          </label>
          <input 
            type="text" 
            value={report.clientName}
            onChange={(e) => updateMetadata('clientName', e.target.value)}
            placeholder="Nome completo"
            className={`w-full bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 focus:ring-2 focus:ring-brand-500 transition-all dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 ${!report.clientName ? 'ring-1 ring-rose-500/20' : ''}`}
          />
        </div>
        
        <div className="col-span-1 md:col-span-4 space-y-2">
          <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-wider flex items-center gap-2">
            <PenTool size={14} /> Nome do Locador <span className="text-rose-500">*</span>
          </label>
          <input 
            type="text" 
            value={report.landlordName}
            onChange={(e) => updateMetadata('landlordName', e.target.value)}
            placeholder="Nome do Locador"
            className={`w-full bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 focus:ring-2 focus:ring-brand-500 transition-all dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 ${!report.landlordName ? 'ring-1 ring-rose-500/20' : ''}`}
          />
        </div>
        
        <div className="col-span-1 md:col-span-4 space-y-2">
          <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-wider flex items-center gap-2">
            <PenTool size={14} /> Nome do Locatário <span className="text-rose-500">*</span>
          </label>
          <input 
            type="text" 
            value={report.tenantName}
            onChange={(e) => updateMetadata('tenantName', e.target.value)}
            placeholder="Nome do Locatário"
            className={`w-full bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 focus:ring-2 focus:ring-brand-500 transition-all dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 ${!report.tenantName ? 'ring-1 ring-rose-500/20' : ''}`}
          />
        </div>
        
        <div className="col-span-1 md:col-span-6 space-y-2">
          <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-wider flex items-center gap-2">
            <Building2 size={14} /> Vistoriador Responsável <span className="text-rose-500">*</span>
          </label>
          <input 
            type="text" 
            value={user?.name || report.inspectorName || ''}
            readOnly
            placeholder="Nome do profissional"
            className="w-full bg-neutral-100 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-800 text-neutral-500 rounded-xl p-4 font-bold cursor-not-allowed transition-all dark:text-neutral-500"
          />
        </div>
        
        <div className="col-span-1 md:col-span-6 space-y-2">
          <label className="text-xs font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-wider flex items-center gap-2">
            <Calendar size={14} /> Data da Vistoria
          </label>
          <input 
            type="date" 
            value={report.date}
            onChange={(e) => updateMetadata('date', e.target.value)}
            className="w-full bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 text-neutral-900 rounded-xl p-4 focus:ring-2 focus:ring-brand-500 transition-all dark:text-white dark:[color-scheme:dark]"
          />
        </div>
      </div>
    </section>
  );
}
