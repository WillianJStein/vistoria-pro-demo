import React from 'react';
import { AlertCircle } from 'lucide-react';
import { motion } from 'motion/react';
import { useReport } from '../../contexts/ReportContext';

export function ValidationBanner() {
  const { report } = useReport();
  
  const isMissingFields = 
    !report.propertyZip || !report.propertyAddress || !report.propertyNumber || !report.propertyNeighborhood || !report.propertyCity || !report.propertyState ||
    !report.clientName || 
    !report.inspectorName || 
    !report.landlordName || 
    !report.tenantName;

  if (!isMissingFields) return null;

  return (
    <motion.div 
      initial={{ opacity: 0, y: -20 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-warning-300 border border-warning-600/20 rounded-2xl p-4 flex items-start gap-3 text-warning-900 shadow-lg shadow-warning-300/10 mb-8"
    >
      <AlertCircle className="shrink-0 mt-0.5 text-warning-800" size={18} />
      <div>
        <p className="text-sm font-bold">Campos obrigatórios pendentes</p>
        <p className="text-xs font-medium text-warning-800/80">
          Preencha os campos marcados com * para habilitar a exportação perfeita do relatório.
        </p>
      </div>
    </motion.div>
  );
}
