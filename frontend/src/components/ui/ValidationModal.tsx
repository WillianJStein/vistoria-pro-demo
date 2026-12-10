import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, X } from 'lucide-react';

interface ValidationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  missingFields: string[];
}

export function ValidationModal({ isOpen, onClose, onConfirm, missingFields }: ValidationModalProps) {
  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-0">
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={onClose}
          />
          
          <motion.div 
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="relative bg-white dark:bg-neutral-900 rounded-3xl w-full max-w-md shadow-2xl overflow-hidden border border-neutral-200 dark:border-neutral-800"
          >
            {/* Header */}
            <div className="bg-orange-500/10 dark:bg-orange-500/20 p-6 flex items-center gap-4">
              <div className="bg-orange-500 text-white p-3 rounded-full shadow-lg shadow-orange-500/20 shrink-0">
                <AlertTriangle size={24} />
              </div>
              <div>
                <h3 className="text-lg font-black text-orange-600 dark:text-orange-400">Campos Incompletos</h3>
                <p className="text-sm font-medium text-neutral-600 dark:text-neutral-400">Faltam informações obrigatórias.</p>
              </div>
              <button 
                onClick={onClose}
                className="absolute top-4 right-4 p-2 text-neutral-400 hover:text-neutral-600 dark:hover:text-white transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            {/* Body */}
            <div className="p-6">
              <p className="text-sm text-neutral-600 dark:text-neutral-300 mb-4">
                A vistoria pode ficar incompleta se você prosseguir sem os seguintes itens:
              </p>
              
              <ul className="space-y-2 mb-6">
                {missingFields.map((field, idx) => (
                  <li key={idx} className="flex items-center gap-2 text-sm font-bold text-neutral-800 dark:text-neutral-200">
                    <div className="w-1.5 h-1.5 rounded-full bg-orange-500 shrink-0" />
                    {field}
                  </li>
                ))}
              </ul>
              
              <p className="text-xs text-neutral-500 italic text-center">
                Deseja forçar a ação mesmo com dados faltando?
              </p>
            </div>

            {/* Footer */}
            <div className="p-4 bg-neutral-50 dark:bg-neutral-950 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-end gap-3">
              <button 
                onClick={onClose}
                className="px-5 py-2.5 rounded-xl text-sm font-bold text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200 dark:hover:bg-neutral-800 transition-colors"
              >
                Cancelar
              </button>
              <button 
                onClick={onConfirm}
                className="px-5 py-2.5 rounded-xl text-sm font-bold text-white bg-orange-500 hover:bg-orange-600 transition-colors shadow-lg shadow-orange-500/20"
              >
                Prosseguir
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
