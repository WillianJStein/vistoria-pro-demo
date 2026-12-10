import React, { useState } from 'react';
import { Armchair, Plus, Trash2 } from 'lucide-react';
import { useReport } from '../../contexts/ReportContext';
import { Status } from '../../types';
import { ConfirmModal } from '../ui/ConfirmModal';

export function FurnitureSection() {
  const { report, addFurnitureItem, updateFurnitureItem, removeFurnitureItem } = useReport();
  const [itemToDelete, setItemToDelete] = useState<{ id: string, name: string } | null>(null);

  return (
    <section className="bg-white dark:bg-neutral-900 rounded-3xl p-8 shadow-sm border border-neutral-200 dark:border-neutral-800 mb-8">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-2 text-brand-600 dark:text-brand-400">
          <Armchair size={20} />
          <h2 className="font-bold uppercase text-xs tracking-widest">Inventário de Móveis</h2>
        </div>
        <button 
          onClick={addFurnitureItem}
          className="flex items-center gap-2 text-xs font-bold bg-brand-500 text-white px-5 py-2.5 rounded-full hover:bg-brand-600 transition-all shadow-lg shadow-brand-500/20"
        >
          <Plus size={16} /> Adicionar Móvel
        </button>
      </div>

      {/* Desktop Table View */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-neutral-200 dark:border-neutral-800">
              <th className="py-4 px-2 text-[10px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest w-12">Nº</th>
              <th className="py-4 px-2 text-[10px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest w-1/4">Descrição</th>
              <th className="py-4 px-2 text-[10px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest w-20 text-center">Qtd</th>
              <th className="py-4 px-2 text-[10px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest w-28">Estado</th>
              <th className="py-4 px-2 text-[10px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest w-1/4">Observações</th>
              <th className="py-4 px-2 text-[10px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest w-12"></th>
            </tr>
          </thead>
          <tbody>
            {report.furnitureInventory.map((item, index) => (
              <tr key={item.id} className="border-b border-neutral-50 dark:border-neutral-800/50 group">
                <td className="py-4 px-2 text-sm text-neutral-400 dark:text-neutral-600 font-mono">{index + 1}</td>
                <td className="py-2 px-2">
                  <input 
                    type="text" 
                    value={item.description}
                    onChange={(e) => updateFurnitureItem(item.id, 'description', e.target.value)}
                    placeholder="Ex: Armário branco..."
                    className="w-full bg-transparent border border-neutral-200 text-neutral-900 p-2 text-sm focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white rounded-lg dark:text-white"
                  />
                </td>
                <td className="py-2 px-2">
                  <input 
                    type="text" 
                    value={item.quantity}
                    onChange={(e) => updateFurnitureItem(item.id, 'quantity', e.target.value)}
                    placeholder="Ex: 1 un"
                    className="w-full bg-transparent border border-neutral-200 text-neutral-900 p-2 text-sm focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white rounded-lg text-center dark:text-white"
                  />
                </td>
                <td className="py-2 px-2">
                  <select
                    value={item.status}
                    onChange={(e) => updateFurnitureItem(item.id, 'status', e.target.value as Status)}
                    className="w-full bg-transparent border border-neutral-200 text-neutral-900 p-2 text-sm focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white rounded-lg cursor-pointer dark:text-white"
                  >
                    <option value="Bom">Bom</option>
                    <option value="Regular">Regular</option>
                    <option value="Ruim">Ruim</option>
                    <option value="N/A">N/A</option>
                  </select>
                </td>
                <td className="py-2 px-2">
                  <input 
                    type="text" 
                    value={item.observations}
                    onChange={(e) => updateFurnitureItem(item.id, 'observations', e.target.value)}
                    placeholder="Ex: Em madeira..."
                    className="w-full bg-transparent border border-neutral-200 text-neutral-900 p-2 text-sm focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white rounded-lg dark:text-white"
                  />
                </td>
                <td className="py-2 px-2">
                  <button 
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setItemToDelete({ id: item.id, name: item.description || 'Sem descrição' });
                    }}
                    className="text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 p-2 rounded-lg transition-colors"
                  >
                    <Trash2 size={16} />
                  </button>
                </td>
              </tr>
            ))}
            {report.furnitureInventory.length === 0 && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-neutral-400 dark:text-neutral-600 text-xs uppercase tracking-widest italic">
                  Nenhum móvel inventariado
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile Card View */}
      <div className="md:hidden space-y-4">
        {report.furnitureInventory.map((item, index) => (
          <div key={item.id} className="p-4 bg-neutral-50 dark:bg-neutral-800/50 rounded-2xl border border-neutral-200 dark:border-neutral-800 space-y-3 relative">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest">Móvel #{index + 1}</span>
              <button 
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setItemToDelete({ id: item.id, name: item.description || 'Sem descrição' });
                }}
                className="p-2 text-red-500 bg-red-50 dark:bg-red-900/20 rounded-lg"
              >
                <Trash2 size={16} />
              </button>
            </div>
            
            <div className="grid grid-cols-1 gap-4">
              <div className="space-y-1">
                <label className="text-[9px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest">Descrição</label>
                <input 
                  type="text" 
                  value={item.description}
                  onChange={(e) => updateFurnitureItem(item.id, 'description', e.target.value)}
                  placeholder="Descrição do móvel"
                  className="w-full bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-xl p-3 text-sm focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white dark:text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[9px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest">Qtd</label>
                  <input 
                    type="text" 
                    value={item.quantity}
                    onChange={(e) => updateFurnitureItem(item.id, 'quantity', e.target.value)}
                    placeholder="Qtd"
                    className="w-full bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-xl p-3 text-sm focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white dark:text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[9px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest">Estado</label>
                  <select
                    value={item.status}
                    onChange={(e) => updateFurnitureItem(item.id, 'status', e.target.value as Status)}
                    className="w-full bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-xl p-3 text-sm focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white dark:text-white"
                  >
                    <option value="Bom">Bom</option>
                    <option value="Regular">Regular</option>
                    <option value="Ruim">Ruim</option>
                    <option value="N/A">N/A</option>
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-[9px] font-bold text-neutral-700 dark:text-neutral-300 uppercase tracking-widest">Observações</label>
                <input 
                  type="text" 
                  value={item.observations}
                  onChange={(e) => updateFurnitureItem(item.id, 'observations', e.target.value)}
                  placeholder="Observações adicionais"
                  className="w-full bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-xl p-3 text-sm focus:ring-1 focus:ring-neutral-900 dark:focus:ring-white dark:text-white"
                />
              </div>
            </div>
          </div>
        ))}
        {report.furnitureInventory.length === 0 && (
          <div className="py-8 text-center text-neutral-400 dark:text-neutral-600 text-xs uppercase tracking-widest italic">
            Nenhum móvel inventariado
          </div>
        )}
      </div>

      <ConfirmModal 
        isOpen={itemToDelete !== null}
        onClose={() => setItemToDelete(null)}
        onConfirm={() => {
          if (itemToDelete) removeFurnitureItem(itemToDelete.id);
        }}
        title="Excluir Móvel"
        message={`Tem certeza que deseja excluir o móvel "${itemToDelete?.name}"? Esta ação não pode ser desfeita.`}
      />
    </section>
  );
}
