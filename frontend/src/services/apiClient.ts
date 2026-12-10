import { 
  getAccessToken, 
  isSessionExpiredByInactivity, 
  clearSession, 
  recordActivity, 
  refreshAccessToken 
} from './sessionManager';

/**
 * Cliente HTTP autenticado com proteção contra inatividade real,
 * renovação automática de token e sem armazenamento sensível em localStorage.
 */
export const fetchWithAuth = async (url: string, options: RequestInit = {}): Promise<Response> => {
  // 1. Verifica se a sessão expirou por inatividade real
  if (isSessionExpiredByInactivity()) {
    clearSession('Sua sessão expirou após 30 minutos de inatividade. Faça login novamente.');
    if (typeof window !== 'undefined' && window.location && window.location.pathname !== '/login') {
      window.location.href = '/login';
    }
    throw new Error('Sessão expirada por inatividade');
  }

  // 2. Registra atividade recente
  recordActivity();

  // 3. Monta cabeçalhos com token de acesso da sessão (sessionStorage / memória)
  const token = getAccessToken();
  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const config: RequestInit = {
    ...options,
    headers: {
      ...Object.fromEntries(headers.entries()),
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0'
    },
  };

  let response: Response;
  try {
    response = await fetch(url, config);
  } catch (netErr) {
    // Erros de rede (offline, DNS, timeout) propagam sem deslogar o usuário
    throw netErr;
  }

  // 4. Trata 401 (token expirado) com renovação automática controlada
  if (response.status === 401) {
    // Tenta renovar o access token via refresh token
    const newAccess = await refreshAccessToken();
    if (newAccess) {
      // Reexecuta a requisição com o novo access token
      const retryHeaders = new Headers(options.headers || {});
      retryHeaders.set('Authorization', `Bearer ${newAccess}`);
      const retryConfig: RequestInit = {
        ...options,
        headers: {
          ...Object.fromEntries(retryHeaders.entries()),
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0'
        },
      };
      response = await fetch(url, retryConfig);
    } else {
      // Se não há refresh token ou a renovação falhou, encerra sessão de forma controlada
      clearSession('Sua sessão expirou. Faça login novamente.');
      if (typeof window !== 'undefined' && window.location && window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }
  }

  return response;
};
