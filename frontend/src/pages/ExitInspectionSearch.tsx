import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Header } from '../components/layout/Header';
import { useDarkMode } from '../hooks/useDarkMode';
import { Search, ArrowRight, MapPin, Calendar, User, Building2, Loader2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

import { fetchWithAuth } from '../services/apiClient';

interface InspectionSummary {
  id: string;
  type: string;
  company_name: string;
  property_address: string;
  property_number: string;
  property_neighborhood: string;
  property_city: string;
  property_state: string;
  tenant_name: string;
  landlord_name: string;
  inspector_name: string;
  date: string;
  overall_conservation_state: string;
  created_at: string;
  section_count: number;
}

export function ExitInspectionSearch() {
  const [darkMode, setDarkMode] = useDarkMode();
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<InspectionSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const navigate = useNavigate();

  const fetchEntryInspections = useCallback(async (query: string) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ type: 'entrada' });
      if (query.trim()) params.append('search', query.trim());
      
      const response = await fetchWithAuth(`/api/inspections/?${params.toString()}`);
      if (!response.ok) throw new Error('Erro ao buscar vistorias');
      
      const data = await response.json();
      setResults(data.results || data);
      setHasSearched(true);
    } catch (error) {
      console.error('Erro na busca:', error);
      setResults([]);
    } finally {
      setLoading(false);
    }
  }, []);

  // Carrega todas as vistorias de entrada ao abrir a página
  useEffect(() => {
    fetchEntryInspections('');
  }, [fetchEntryInspections]);

  // Debounce na busca
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchEntryInspections(search);
    }, 400);
    return () => clearTimeout(timer);
  }, [search, fetchEntryInspections]);

  const formatDate = (dateStr: string) => {
    if (!dateStr) return '—';
    try {
      return new Date(dateStr).toLocaleDateString('pt-BR');
    } catch {
      return dateStr;
    }
  };

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 font-sans text-neutral-900 dark:text-neutral-100 transition-colors duration-200">
      <Header darkMode={darkMode} setDarkMode={setDarkMode} />

      <main className="max-w-5xl mx-auto px-6 py-10">
        <div className="mb-10">
          <h1 className="text-3xl font-black uppercase tracking-tight mb-2">Vistoria de Saída</h1>
          <p className="text-neutral-500 dark:text-neutral-400 font-medium">
            Selecione a vistoria de entrada para iniciar a comparação
          </p>
        </div>

        {/* Barra de busca */}
        <div className="relative mb-8">
          <Search size={20} className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por inquilino, endereço, bairro, cidade..."
            className="w-full pl-12 pr-4 py-4 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-2xl text-sm font-medium focus:ring-2 focus:ring-brand-500 focus:border-brand-500 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 transition-all"
          />
          {loading && (
            <Loader2 size={20} className="absolute right-4 top-1/2 -translate-y-1/2 text-brand-500 animate-spin" />
          )}
        </div>

        {/* Resultados */}
        <div className="space-y-4">
          <AnimatePresence mode="popLayout">
            {results.map((inspection, index) => (
              <motion.div
                key={inspection.id}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ delay: index * 0.05 }}
                onClick={() => navigate(`/vistoria/saida/${inspection.id}`)}
                className="bg-white dark:bg-neutral-900 p-5 md:p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800 hover:border-brand-300 dark:hover:border-brand-700 cursor-pointer transition-all group hover:shadow-lg hover:shadow-brand-500/5"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    {/* Endereço */}
                    <div className="flex items-center gap-2 mb-2">
                      <MapPin size={14} className="text-brand-500 shrink-0" />
                      <h3 className="font-bold text-base truncate">
                        {inspection.property_address
                          ? `${inspection.property_address}, ${inspection.property_number || 's/n'}`
                          : 'Endereço não informado'}
                      </h3>
                    </div>
                    
                    {/* Detalhes */}
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
                      {inspection.property_neighborhood && (
                        <span>{inspection.property_neighborhood}</span>
                      )}
                      {inspection.property_city && (
                        <span>{inspection.property_city}/{inspection.property_state}</span>
                      )}
                    </div>

                    {/* Pessoas e data */}
                    <div className="flex flex-wrap gap-x-5 gap-y-1 mt-3 text-xs">
                      {inspection.tenant_name && (
                        <span className="flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                          <User size={12} className="text-neutral-400" />
                          {inspection.tenant_name}
                        </span>
                      )}
                      {inspection.date && (
                        <span className="flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                          <Calendar size={12} className="text-neutral-400" />
                          {formatDate(inspection.date)}
                        </span>
                      )}
                      <span className="flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                        <Building2 size={12} className="text-neutral-400" />
                        {inspection.section_count} ambiente(s)
                      </span>
                    </div>
                  </div>

                  {/* Seta */}
                  <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand-50 dark:bg-brand-900/20 text-brand-500 group-hover:bg-brand-500 group-hover:text-white transition-all shrink-0 mt-1">
                    <ArrowRight size={18} />
                  </div>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>

          {/* Estado vazio */}
          {hasSearched && !loading && results.length === 0 && (
            <div className="text-center py-16">
              <Search size={40} className="mx-auto mb-4 text-neutral-300 dark:text-neutral-700" />
              <p className="text-sm font-medium text-neutral-500">
                {search.trim()
                  ? `Nenhuma vistoria de entrada encontrada para "${search}"`
                  : 'Nenhuma vistoria de entrada cadastrada ainda'}
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
