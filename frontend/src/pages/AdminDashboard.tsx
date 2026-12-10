import React, { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useReport } from '../contexts/ReportContext';
import { useToast } from '../contexts/ToastContext';
import { useNavigate } from 'react-router-dom';
import { Header } from '../components/layout/Header';
import { Users, FileText, MapPin, Building2, Plus, Search, Calendar, ChevronRight, Filter, ExternalLink } from 'lucide-react';
import { motion } from 'framer-motion';
import { fetchWithAuth } from '../services/apiClient';

export function AdminDashboard() {
  const { user } = useAuth();
  const { startNewInspection } = useReport();
  const { error: toastError, success: toastSuccess } = useToast();
  const [darkMode, setDarkMode] = useState(false);
  const navigate = useNavigate();

  const [inspections, setInspections] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const handleStartNewInspection = async () => {
    const newId = await startNewInspection();
    navigate(`/vistoria/${newId}`);
  };

  const handleOpenInspection = (id: string) => {
    navigate(`/vistoria/${id}`);
  };

  const handleDownloadPdf = async (inspection: any) => {
    if (downloadingId) return;
    setDownloadingId(inspection.id);
    try {
      const response = await fetchWithAuth(`/api/inspections/${inspection.id}/download_pdf/`);
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          toastError('Sessão Expirada', 'Sua sessão expirou ou você não tem permissão para acessar esta vistoria.');
        } else if (response.status === 404) {
          toastError('Vistoria não encontrada', 'A vistoria solicitada não foi encontrada no servidor.');
        } else {
          let errorMsg = 'Falha ao baixar o laudo em PDF.';
          try {
            const data = await response.json();
            if (data.error) errorMsg = data.error;
          } catch {}
          toastError('Erro no Download', errorMsg);
        }
        return;
      }

      const blob = await response.blob();
      const safeAddress = (inspection.property_address || '').replace(/[^a-z0-9]/gi, '_').toLowerCase();
      const fileName = `Laudo_Vistoria_${safeAddress || inspection.id.slice(0, 8)}.pdf`;

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toastSuccess('Download Concluído', 'O laudo foi baixado com sucesso.');
    } catch (err: any) {
      console.error('Erro ao baixar PDF:', err);
      toastError('Erro de Conexão', 'Não foi possível conectar ao servidor para baixar o laudo.');
    } finally {
      setDownloadingId(null);
    }
  };

  const fetchInspections = async () => {
    try {
      setLoading(true);
      const query = new URLSearchParams();
      if (searchTerm.trim()) query.append('search', searchTerm.trim());
      if (typeFilter.trim()) query.append('type', typeFilter.trim());
      const qs = query.toString();
      const url = qs ? `/api/inspections/?${qs}` : '/api/inspections/';
      const response = await fetchWithAuth(url);
      if (response.ok) {
        const data = await response.json();
        setInspections(data.results || data);
      }
    } catch (err) {
      console.error('Failed to fetch inspections', err);
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => {
    fetchInspections();
  }, [searchTerm, typeFilter]);

  const getStatusBadge = (status?: string) => {
    switch (status) {
      case 'concluida':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 uppercase tracking-wider">Concluída</span>;
      case 'aguardando_revisao':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 uppercase tracking-wider">Revisão</span>;
      case 'pendente':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 uppercase tracking-wider">Pendente</span>;
      default:
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400 uppercase tracking-wider">Rascunho</span>;
    }
  };

  return (
    <div className={`${darkMode ? 'dark' : ''} min-h-screen bg-neutral-50 dark:bg-neutral-950 font-sans text-neutral-900 dark:text-neutral-100 transition-colors duration-200`}>
      <Header darkMode={darkMode} setDarkMode={setDarkMode} />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-10">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8 sm:mb-12">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black uppercase tracking-tight">Painel da Imobiliária</h1>
            <p className="text-neutral-500 dark:text-neutral-400 font-medium">{user?.tenant_name}</p>
          </div>
          <button 
            onClick={handleStartNewInspection}
            className="flex items-center justify-center gap-2 bg-brand-500 text-white px-6 py-3.5 rounded-2xl font-bold uppercase tracking-widest text-xs hover:bg-brand-600 transition-colors shadow-lg shadow-brand-500/25 w-full sm:w-auto"
          >
            <Plus size={16} /> Nova Vistoria
          </button>
        </div>

        {/* Dashboard Cards */}
        <div className="grid grid-cols-2 md:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-8 sm:mb-10">
          {[
            { title: 'Vistorias', value: inspections.length || '0', icon: <FileText size={20} /> },
            { title: 'Ativos', value: '8', icon: <Users size={20} /> },
            { title: 'Imóveis', value: '315', icon: <Building2 size={20} /> },
            { title: 'Cidades', value: '4', icon: <MapPin size={20} /> },
          ].map((stat, i) => (
            <motion.div 
              key={i}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.1 }}
              className="bg-white dark:bg-neutral-900 p-4 sm:p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800 shadow-sm relative overflow-hidden group"
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div>
                  <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-neutral-500 dark:text-neutral-400 mb-1">{stat.title}</p>
                  <p className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white tracking-tight">{stat.value}</p>
                </div>
                <div className="hidden sm:flex p-3 bg-neutral-50 dark:bg-neutral-800 rounded-xl text-neutral-400 group-hover:text-brand-500 group-hover:bg-brand-50 dark:group-hover:bg-brand-900/20 transition-colors">
                  {stat.icon}
                </div>
              </div>
            </motion.div>
          ))}
        </div>

        {/* Filtros e Lista */}
        <div className="bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200 dark:border-neutral-800 shadow-sm overflow-hidden mb-20">
          
          {/* Painel de Pesquisa */}
          <div className="p-4 sm:p-8 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-900/50">
            <div className="flex items-center gap-2 mb-4 sm:mb-6 text-neutral-800 dark:text-neutral-200">
              <Filter size={18} />
              <h2 className="text-xs font-bold uppercase tracking-widest">Painel de Pesquisa</h2>
            </div>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
              <div className="relative col-span-1 sm:col-span-2">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                <input 
                  type="text" 
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Buscar por código, cliente, endereço ou vistoriador..." 
                  className="w-full pl-10 pr-4 py-2.5 bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-xl text-sm focus:ring-2 focus:ring-brand-500 outline-none transition-all" 
                />
              </div>
              <div className="relative">
                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  className="w-full px-4 py-2.5 bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-xl text-sm focus:ring-2 focus:ring-brand-500 outline-none transition-all text-neutral-700 dark:text-neutral-200"
                >
                  <option value="">Todos os tipos (Entrada e Saída)</option>
                  <option value="entrada">Entrada</option>
                  <option value="saida">Saída</option>
                </select>
              </div>
            </div>
          </div>

          {/* Lista Responsiva */}
          <div className="p-4 sm:p-0">
            {/* Desktop Table (hidden on mobile) */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-white dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800">
                    <th className="py-4 px-6 text-[10px] font-bold text-neutral-500 uppercase tracking-widest">Código</th>
                    <th className="py-4 px-6 text-[10px] font-bold text-neutral-500 uppercase tracking-widest">Tipo</th>
                    <th className="py-4 px-6 text-[10px] font-bold text-neutral-500 uppercase tracking-widest">Status</th>
                    <th className="py-4 px-6 text-[10px] font-bold text-neutral-500 uppercase tracking-widest">Data</th>
                    <th className="py-4 px-6 text-[10px] font-bold text-neutral-500 uppercase tracking-widest">Cliente</th>
                    <th className="py-4 px-6 text-[10px] font-bold text-neutral-500 uppercase tracking-widest">Imóvel</th>
                    <th className="py-4 px-6 text-[10px] font-bold text-neutral-500 uppercase tracking-widest">Vistoriador</th>
                    <th className="py-4 px-6 text-[10px] font-bold text-neutral-500 uppercase tracking-widest text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/50">
                  {loading ? (
                    <tr><td colSpan={8} className="py-8 text-center text-neutral-500">Carregando...</td></tr>
                  ) : inspections.length === 0 ? (
                    <tr><td colSpan={8} className="py-8 text-center text-neutral-500">Nenhuma vistoria encontrada.</td></tr>
                  ) : inspections.map((row, i) => (
                    <tr 
                      key={row.id || i} 
                      onClick={() => handleOpenInspection(row.id)}
                      className="hover:bg-neutral-50 dark:hover:bg-neutral-800/50 transition-colors group cursor-pointer"
                    >
                      <td className="py-4 px-6">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-md text-[10px] font-mono font-bold bg-brand-50 dark:bg-brand-900/20 text-brand-600 dark:text-brand-400 tracking-wider">
                          {row.inspection_code || `#${row.inspection_number || (row.id ? row.id.slice(0, 8) : '—')}`}
                        </span>
                      </td>
                      <td className="py-4 px-6 text-sm font-bold text-neutral-900 dark:text-white uppercase">
                        {row.type || 'N/A'}
                      </td>
                      <td className="py-4 px-6 text-sm">
                        {getStatusBadge(row.status)}
                      </td>
                      <td className="py-4 px-6 text-sm text-neutral-500">
                        {row.date ? new Date(row.date).toLocaleDateString('pt-BR') : 'N/A'}
                      </td>
                      <td className="py-4 px-6 text-sm text-neutral-700 dark:text-neutral-300 font-medium">
                        {row.client_name || '—'}
                      </td>
                      <td className="py-4 px-6 text-sm text-neutral-900 dark:text-neutral-300 font-medium">
                        {row.property_address || 'Endereço não informado'}
                      </td>
                      <td className="py-4 px-6 text-sm text-neutral-500">{row.inspector_name || 'N/A'}</td>
                      <td className="py-4 px-6 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => handleOpenInspection(row.id)}
                            className="p-2 text-neutral-400 hover:text-brand-500 hover:bg-brand-50 dark:hover:bg-brand-900/20 rounded-lg transition-colors"
                            title="Abrir Vistoria"
                          >
                            <ExternalLink size={18} />
                          </button>
                          <button 
                            onClick={() => handleDownloadPdf(row)}
                            disabled={downloadingId === row.id}
                            className="p-2 text-neutral-400 hover:text-brand-500 hover:bg-brand-50 dark:hover:bg-brand-900/20 rounded-lg transition-colors disabled:opacity-50"
                            title="Baixar PDF"
                          >
                            {downloadingId === row.id ? (
                              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-brand-500" />
                            ) : (
                              <FileText size={18} />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards (hidden on desktop) */}
            <div className="sm:hidden flex flex-col gap-3">
              {loading ? (
                <div className="py-8 text-center text-neutral-500">Carregando...</div>
              ) : inspections.length === 0 ? (
                <div className="py-8 text-center text-neutral-500">Nenhuma vistoria encontrada.</div>
              ) : inspections.map((row, i) => (
                <div 
                  key={row.id || i} 
                  onClick={() => handleOpenInspection(row.id)}
                  className="bg-neutral-50 dark:bg-neutral-800/30 p-4 rounded-xl border border-neutral-100 dark:border-neutral-800 flex flex-col gap-2 cursor-pointer hover:border-brand-500/50 transition-colors"
                >
                  <div className="flex justify-between items-start">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-brand-500 bg-brand-50 dark:bg-brand-900/20 px-2 py-1 rounded-md">
                        {row.type || 'Vistoria'}
                      </span>
                      {getStatusBadge(row.status)}
                    </div>
                    <span className="text-xs text-neutral-500">
                      {row.date ? new Date(row.date).toLocaleDateString('pt-BR') : ''}
                    </span>
                  </div>
                  <p className="text-sm font-bold text-neutral-900 dark:text-white mt-1">
                    {row.property_address || 'Sem endereço'}
                  </p>
                  {row.client_name && (
                    <p className="text-xs text-neutral-500">
                      Cliente: <strong className="text-neutral-700 dark:text-neutral-300 font-medium">{row.client_name}</strong>
                    </p>
                  )}
                  <div className="flex justify-between items-center mt-2 pt-2 border-t border-neutral-200/50 dark:border-neutral-700/50">
                    <span className="text-xs text-neutral-500 flex items-center gap-1">
                      <Users size={12} /> {row.inspector_name}
                    </span>
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => handleOpenInspection(row.id)}
                        className="text-brand-500 p-2 bg-brand-50 dark:bg-brand-900/20 rounded-lg"
                        title="Abrir Vistoria"
                      >
                        <ExternalLink size={16} />
                      </button>
                      <button 
                        onClick={() => handleDownloadPdf(row)}
                        disabled={downloadingId === row.id}
                        className="text-brand-500 p-2 bg-brand-50 dark:bg-brand-900/20 rounded-lg disabled:opacity-50"
                        title="Baixar PDF"
                      >
                        {downloadingId === row.id ? (
                          <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-brand-500" />
                        ) : (
                          <FileText size={16} />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
