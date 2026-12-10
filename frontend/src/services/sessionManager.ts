/**
 * Gerenciador de Sessão, Inatividade e Tokens do Vistoria Pro.
 * 
 * Regras de Segurança:
 * - Tokens sensíveis (access e refresh) NÃO são armazenados em localStorage.
 * - Armazenados exclusivamente em sessionStorage e/ou memória do navegador.
 * - Inatividade de 30 minutos reais (inclusive durante suspensão do celular) encerra a sessão.
 * - Renovação automática via /api/auth/refresh/ sem loops infinitos.
 */

export const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutos

export const STORAGE_KEYS = {
  TOKEN: '@vistoria:token',
  REFRESH: '@vistoria:refresh',
  USER: '@vistoria:user',
  LAST_ACTIVITY: '@vistoria:last_activity',
  EXPIRED_MSG: '@vistoria:session_expired_msg'
} as const;

let inMemoryAccessToken: string | null = null;
let inMemoryRefreshToken: string | null = null;
let isRefreshingPromise: Promise<string | null> | null = null;
let lastThrottledActivityRecord = 0;

/**
 * Recupera o token de acesso (memória ou sessionStorage).
 * Nunca busca no localStorage.
 */
export function getAccessToken(): string | null {
  if (inMemoryAccessToken) return inMemoryAccessToken;
  try {
    const token = sessionStorage.getItem(STORAGE_KEYS.TOKEN);
    inMemoryAccessToken = token;
    return token;
  } catch {
    return null;
  }
}

/**
 * Recupera o refresh token.
 */
export function getRefreshToken(): string | null {
  if (inMemoryRefreshToken) return inMemoryRefreshToken;
  try {
    const refresh = sessionStorage.getItem(STORAGE_KEYS.REFRESH);
    inMemoryRefreshToken = refresh;
    return refresh;
  } catch {
    return null;
  }
}

/**
 * Define a sessão de autenticação ativa.
 */
export function setSession(token: string, refresh?: string | null, user?: any): void {
  inMemoryAccessToken = token;
  inMemoryRefreshToken = refresh || null;
  
  try {
    sessionStorage.setItem(STORAGE_KEYS.TOKEN, token);
    if (refresh) {
      sessionStorage.setItem(STORAGE_KEYS.REFRESH, refresh);
    } else {
      sessionStorage.removeItem(STORAGE_KEYS.REFRESH);
    }
    if (user) {
      sessionStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
    }
    recordActivity(true);

    // Garante que nenhum token legado resida em localStorage
    localStorage.removeItem('@vistoria:token');
    localStorage.removeItem('@vistoria:refresh');
  } catch (e) {
    console.warn('[SessionManager] Erro ao gravar sessionStorage:', e);
  }
}

/**
 * Recupera o usuário salvo na sessão.
 */
export function getSessionUser(): any | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEYS.USER);
    if (raw) return JSON.parse(raw);
  } catch {}
  return null;
}

/**
 * Encerra e limpa todos os dados de autenticação.
 */
export function clearSession(expiredMessage?: string): void {
  inMemoryAccessToken = null;
  inMemoryRefreshToken = null;

  try {
    sessionStorage.removeItem(STORAGE_KEYS.TOKEN);
    sessionStorage.removeItem(STORAGE_KEYS.REFRESH);
    sessionStorage.removeItem(STORAGE_KEYS.USER);
    sessionStorage.removeItem(STORAGE_KEYS.LAST_ACTIVITY);

    if (expiredMessage) {
      sessionStorage.setItem(STORAGE_KEYS.EXPIRED_MSG, expiredMessage);
    } else {
      sessionStorage.removeItem(STORAGE_KEYS.EXPIRED_MSG);
    }

    // Limpeza defensiva de localStorage
    localStorage.removeItem('@vistoria:token');
    localStorage.removeItem('@vistoria:refresh');
    localStorage.removeItem('@vistoria:user');
  } catch (e) {
    console.warn('[SessionManager] Erro ao limpar sessionStorage:', e);
  }
}

/**
 * Registra atividade recente do usuário (touch, click, scroll, request).
 * Usa throttle de 2 segundos para evitar I/O excessivo em sessionStorage.
 */
export function recordActivity(force = false): void {
  const now = Date.now();
  if (force || now - lastThrottledActivityRecord >= 2000) {
    lastThrottledActivityRecord = now;
    try {
      sessionStorage.setItem(STORAGE_KEYS.LAST_ACTIVITY, String(now));
    } catch {}
  }
}

/**
 * Obtém o timestamp da última atividade registrada.
 */
export function getLastActivityTimestamp(): number {
  try {
    const saved = sessionStorage.getItem(STORAGE_KEYS.LAST_ACTIVITY);
    if (saved) {
      const parsed = parseInt(saved, 10);
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
  } catch {}
  return lastThrottledActivityRecord || Date.now();
}

/**
 * Verifica se a sessão expirou por inatividade real (>= 30 min).
 * Considera o tempo transcorrido mesmo com tela bloqueada ou navegador suspenso.
 */
export function isSessionExpiredByInactivity(timeoutMs = INACTIVITY_TIMEOUT_MS): boolean {
  // Se não houver token ativo, não aplica inatividade
  if (!getAccessToken()) return false;

  const lastActive = getLastActivityTimestamp();
  const elapsed = Date.now() - lastActive;
  return elapsed >= timeoutMs;
}

/**
 * Executa a renovação automática do access token usando o refresh token.
 * Evita múltiplas chamadas concorrentes usando um singleton de Promise.
 */
export async function refreshAccessToken(): Promise<string | null> {
  const refresh = getRefreshToken();
  if (!refresh) {
    return null;
  }

  // Se já houver renovação em andamento, aguarda a mesma requisição
  if (isRefreshingPromise) {
    return isRefreshingPromise;
  }

  isRefreshingPromise = (async () => {
    try {
      const response = await fetch('/api/auth/refresh/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refresh })
      });

      if (!response.ok) {
        // Token de refresh expirado ou revogado
        clearSession('Sua sessão expirou. Faça login novamente.');
        return null;
      }

      const data = await response.json();
      const newAccess = data.access;
      if (newAccess) {
        inMemoryAccessToken = newAccess;
        try {
          sessionStorage.setItem(STORAGE_KEYS.TOKEN, newAccess);
        } catch {}

        if (data.refresh) {
          inMemoryRefreshToken = data.refresh;
          try {
            sessionStorage.setItem(STORAGE_KEYS.REFRESH, data.refresh);
          } catch {}
        }

        recordActivity(true);
        return newAccess;
      }
      return null;
    } catch (error) {
      console.warn('[SessionManager] Falha ao renovar token:', error);
      return null;
    } finally {
      isRefreshingPromise = null;
    }
  })();

  return isRefreshingPromise;
}

/**
 * Configura os listeners de inatividade e suspensão do navegador/celular.
 * Retorna uma função de limpeza para ser chamada no unmount.
 */
export function setupInactivityListeners(onTimeout: () => void): () => void {
  const checkStatus = () => {
    if (isSessionExpiredByInactivity()) {
      clearSession('Sua sessão expirou após 30 minutos de inatividade. Faça login novamente.');
      onTimeout();
    }
  };

  // Eventos de atividade do usuário
  const userActivityEvents = ['mousedown', 'keydown', 'touchstart', 'scroll', 'click', 'input'];
  const handleUserActivity = () => {
    recordActivity();
  };

  // Evento crítico para suspensão/bloqueio no celular: visibilitychange
  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      checkStatus();
    }
  };

  // Evento focus da janela
  const handleFocus = () => {
    checkStatus();
  };

  // Registra os listeners
  userActivityEvents.forEach(evt => window.addEventListener(evt, handleUserActivity, { passive: true }));
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('focus', handleFocus);

  // Intervalo periódico caso o usuário fique inativo com a tela ligada
  const intervalId = setInterval(checkStatus, 15000);

  // Executa uma verificação inicial
  checkStatus();

  return () => {
    userActivityEvents.forEach(evt => window.removeEventListener(evt, handleUserActivity));
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('focus', handleFocus);
    clearInterval(intervalId);
  };
}
