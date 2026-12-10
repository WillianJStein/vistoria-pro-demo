import React, { createContext, useContext, useState, useEffect } from 'react';
import { 
  getAccessToken, 
  getSessionUser, 
  setSession, 
  clearSession, 
  isSessionExpiredByInactivity, 
  setupInactivityListeners 
} from '../services/sessionManager';

export type Role = 'admin' | 'vistoriador';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  tenant_name: string;
}

interface AuthContextType {
  user: User | null;
  login: (token: string, refreshOrUserData: string | null | undefined | User, userData?: User) => void;
  logout: () => void;
  isAuthenticated: boolean;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Inicialização síncrona segura a partir de sessionStorage / memória
  const [user, setUser] = useState<User | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      if (isSessionExpiredByInactivity()) {
        clearSession('Sua sessão expirou após 30 minutos de inatividade. Faça login novamente.');
        return null;
      }
      const token = getAccessToken();
      const savedUser = getSessionUser();
      if (token && savedUser) {
        return savedUser;
      }
    } catch {
      return null;
    }
    return null;
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Inicializa sessão a partir de sessionStorage / memória (nunca localStorage para tokens)
  useEffect(() => {
    // 1. Limpeza defensiva de tokens legados em localStorage
    try {
      localStorage.removeItem('@vistoria:token');
      localStorage.removeItem('@vistoria:refresh');
      localStorage.removeItem('@vistoria:user');
    } catch {}

    // 2. Se sessão expirou por inatividade real (>= 30 min)
    if (isSessionExpiredByInactivity()) {
      clearSession('Sua sessão expirou após 30 minutos de inatividade. Faça login novamente.');
      setUser(null);
    } else {
      // 3. Recupera usuário e token de sessão ativos
      const savedUser = getSessionUser();
      const token = getAccessToken();
      if (savedUser && token) {
        setUser(savedUser);
      } else {
        clearSession();
        setUser(null);
      }
    }
    setIsLoading(false);
  }, []);

  // Monitora inatividade real e suspensão do navegador/celular enquanto o usuário estiver logado
  useEffect(() => {
    if (!user) return;

    const cleanup = setupInactivityListeners(() => {
      setUser(null);
      if (typeof window !== 'undefined' && window.location && window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    });

    return cleanup;
  }, [user]);

  const login = (
    token: string, 
    refreshOrUserData: string | null | undefined | User, 
    userDataOrNone?: User
  ) => {
    let refreshToken: string | null = null;
    let userData: User;

    if (typeof refreshOrUserData === 'string') {
      refreshToken = refreshOrUserData;
      userData = userDataOrNone!;
    } else if (refreshOrUserData === null || refreshOrUserData === undefined) {
      refreshToken = null;
      userData = userDataOrNone!;
    } else {
      // Compatibilidade retroativa com login(token, userData)
      userData = refreshOrUserData;
    }

    setSession(token, refreshToken, userData);
    setUser(userData);
  };

  const logout = () => {
    clearSession();
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, login, logout, isAuthenticated: !!user, isLoading }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
