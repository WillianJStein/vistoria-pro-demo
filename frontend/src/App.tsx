import React, { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useParams, useNavigate } from 'react-router-dom';
import { ReportProvider, useReport } from './contexts/ReportContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ToastProvider } from './contexts/ToastContext';

import { LoginPage } from './pages/LoginPage';
import { AdminDashboard } from './pages/AdminDashboard';
import { InspectorDashboard } from './pages/InspectorDashboard';
import { ExitInspectionSearch } from './pages/ExitInspectionSearch';
import { ExitInspectionPage } from './pages/ExitInspectionPage';

import { Header } from './components/layout/Header';
import { ValidationBanner } from './components/inspection/ValidationBanner';
import { MetadataForm } from './components/inspection/MetadataForm';
import { IntroText } from './components/inspection/IntroText';
import { SectionsManager } from './components/inspection/SectionsManager';
import { FurnitureSection } from './components/furniture/FurnitureSection';
import { CommentsSection } from './components/comments/CommentsSection';
import { ConservationState } from './components/inspection/ConservationState';
import { ContestationBlock } from './components/inspection/ContestationBlock';
import { WitnessesSection } from './components/witnesses/WitnessesSection';
import { Plus } from 'lucide-react';
import { useDarkMode } from './hooks/useDarkMode';

function InspectionForm() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const [darkMode, setDarkMode] = useDarkMode();
  const { addSection, loadInspection, report, isLoaded } = useReport();
  const [isLoadingInspection, setIsLoadingInspection] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (id && isLoaded) {
      if (report.id !== id && report.backendId !== id) {
        setIsLoadingInspection(true);
        setLoadError(null);
        loadInspection(id)
          .catch((err) => {
            console.error('Erro ao carregar vistoria:', err);
            setLoadError(err?.message || 'Falha ao carregar os dados da vistoria.');
          })
          .finally(() => {
            setIsLoadingInspection(false);
          });
      }
    }
  }, [id, isLoaded]);

  if (isLoadingInspection) {
    return (
      <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 flex flex-col items-center justify-center p-6 text-center">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-brand-500 mb-4" />
        <h2 className="text-lg font-bold text-neutral-800 dark:text-neutral-200">Carregando Vistoria...</h2>
        <p className="text-sm text-neutral-500 mt-1">Buscando informações e fotos no servidor.</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 flex flex-col items-center justify-center p-6 text-center">
        <div className="p-5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-3xl max-w-md mb-6 shadow-sm">
          <p className="font-bold text-base mb-1.5">Não foi possível abrir a vistoria</p>
          <p className="text-sm opacity-90">{loadError}</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          {id && (
            <button
              onClick={() => {
                setLoadError(null);
                setIsLoadingInspection(true);
                loadInspection(id)
                  .catch((err) => {
                    console.error('Erro ao recarregar vistoria:', err);
                    setLoadError(err?.message || 'Falha ao carregar os dados da vistoria.');
                  })
                  .finally(() => {
                    setIsLoadingInspection(false);
                  });
              }}
              className="px-6 py-2.5 bg-brand-500 hover:bg-brand-600 text-white rounded-xl font-bold text-sm transition-all shadow-md shadow-brand-500/20"
            >
              Tentar Novamente
            </button>
          )}
          <button
            onClick={() => navigate('/dashboard')}
            className="px-6 py-2.5 bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 rounded-xl font-bold text-sm hover:opacity-90 transition-opacity"
          >
            Voltar ao Painel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`min-h-screen bg-neutral-50 dark:bg-neutral-950 font-sans text-neutral-900 dark:text-neutral-100 pb-20 transition-colors duration-200`}>
      <Header darkMode={darkMode} setDarkMode={setDarkMode} />

      <main className="max-w-5xl mx-auto px-6 py-10">
        <ValidationBanner />
        <MetadataForm />
        <IntroText />
        <SectionsManager />
        <FurnitureSection />
        <CommentsSection />
        <ConservationState />
        <ContestationBlock />
        <WitnessesSection />
      </main>

      {/* Floating Action Button for Mobile */}
      <div className="fixed bottom-8 right-8 md:hidden">
        <button 
          onClick={addSection}
          className="w-16 h-16 bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 rounded-full shadow-2xl flex items-center justify-center hover:scale-110 active:scale-95 transition-all border-4 border-white dark:border-neutral-900"
        >
          <Plus size={32} />
        </button>
      </div>
    </div>
  );
}

function ProtectedRoute({ children, allowedRole }: { children: React.ReactNode, allowedRole?: 'admin' | 'vistoriador' }) {
  const { isAuthenticated, user, isLoading } = useAuth();
  
  if (isLoading) {
    return (
      <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 flex flex-col items-center justify-center p-6 text-center">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-brand-500 mb-4" />
        <h2 className="text-sm font-bold text-neutral-600 dark:text-neutral-300">Carregando sistema...</h2>
      </div>
    );
  }
  
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (allowedRole && user?.role !== allowedRole) return <Navigate to="/login" replace />;
  
  return <>{children}</>;
}

function RoleBasedDashboard() {
  const { user } = useAuth();
  if (user?.role === 'admin') return <AdminDashboard />;
  if (user?.role === 'vistoriador') return <InspectorDashboard />;
  return <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <ReportProvider>
          <Router>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              
              <Route path="/dashboard" element={
                <ProtectedRoute>
                  <RoleBasedDashboard />
                </ProtectedRoute>
              } />

              <Route path="/admin" element={
                <ProtectedRoute allowedRole="admin">
                  <AdminDashboard />
                </ProtectedRoute>
              } />

              <Route path="/vistoria/nova" element={
                <ProtectedRoute>
                  <InspectionForm />
                </ProtectedRoute>
              } />

              <Route path="/vistoria/:id" element={
                <ProtectedRoute>
                  <InspectionForm />
                </ProtectedRoute>
              } />

              <Route path="/vistoria/editar/:id" element={
                <ProtectedRoute>
                  <InspectionForm />
                </ProtectedRoute>
              } />

              <Route path="/vistoria/buscar-saida" element={
                <ProtectedRoute>
                  <ExitInspectionSearch />
                </ProtectedRoute>
              } />

              <Route path="/vistoria/saida/:entryId" element={
                <ProtectedRoute>
                  <ExitInspectionPage />
                </ProtectedRoute>
              } />

              <Route path="/" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </Router>
        </ReportProvider>
      </AuthProvider>
    </ToastProvider>
  );
}
