import React, { createContext, useContext } from 'react';
import { useInspectionReport } from '../hooks/useInspectionReport';

type ReportContextType = ReturnType<typeof useInspectionReport>;

const ReportContext = createContext<ReportContextType | undefined>(undefined);

export function ReportProvider({ children }: { children: React.ReactNode }) {
  const reportData = useInspectionReport();

  return (
    <ReportContext.Provider value={reportData}>
      {children}
    </ReportContext.Provider>
  );
}

export function useReport() {
  const context = useContext(ReportContext);
  if (context === undefined) {
    throw new Error('useReport must be used within a ReportProvider');
  }
  return context;
}
