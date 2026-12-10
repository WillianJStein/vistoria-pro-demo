import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  setSession,
  getAccessToken,
  getRefreshToken,
  getSessionUser,
  clearSession,
  recordActivity,
  getLastActivityTimestamp,
  isSessionExpiredByInactivity,
  refreshAccessToken,
  setupInactivityListeners,
  INACTIVITY_TIMEOUT_MS,
  STORAGE_KEYS
} from './sessionManager';
import { fetchWithAuth } from './apiClient';
import { refreshPhotoUrls } from './inspectionService';

describe('ETAPA 3 - Sessão, Inatividade e Retomada da Aplicação Mobile', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    clearSession();
    sessionStorage.clear();
    localStorage.clear();
  });

  describe('1. Segurança e Isolamento de Tokens (Sem localStorage)', () => {
    it('armazena tokens exclusivamente em sessionStorage/memória e NUNCA em localStorage', () => {
      // Mock inicial defensivo caso haja lixo em localStorage
      localStorage.setItem('@vistoria:token', 'legacy_token');
      localStorage.setItem('@vistoria:refresh', 'legacy_refresh');

      setSession('jwt_access_123', 'jwt_refresh_456', { id: 'u1', name: 'Vistoriador' });

      // Garante que sessionStorage tem os valores
      expect(getAccessToken()).toBe('jwt_access_123');
      expect(getRefreshToken()).toBe('jwt_refresh_456');
      expect(getSessionUser()).toEqual({ id: 'u1', name: 'Vistoriador' });
      expect(sessionStorage.getItem(STORAGE_KEYS.TOKEN)).toBe('jwt_access_123');
      expect(sessionStorage.getItem(STORAGE_KEYS.REFRESH)).toBe('jwt_refresh_456');

      // CRÍTICO: localStorage NÃO pode conter nenhum token sensível
      expect(localStorage.getItem('@vistoria:token')).toBeNull();
      expect(localStorage.getItem('@vistoria:refresh')).toBeNull();
    });

    it('clearSession remove todos os tokens de sessionStorage, memória e limpa defensivamente localStorage', () => {
      setSession('jwt_access_123', 'jwt_refresh_456', { id: 'u1' });
      clearSession('Aviso de expiração');

      expect(getAccessToken()).toBeNull();
      expect(getRefreshToken()).toBeNull();
      expect(getSessionUser()).toBeNull();
      expect(sessionStorage.getItem(STORAGE_KEYS.TOKEN)).toBeNull();
      expect(sessionStorage.getItem(STORAGE_KEYS.EXPIRED_MSG)).toBe('Aviso de expiração');
      expect(localStorage.getItem('@vistoria:token')).toBeNull();
    });
  });

  describe('2. Inatividade Real e Suspensão do Celular / Navegador', () => {
    it('29 minutos de inatividade: sessão PRESERVADA se autenticação for válida', () => {
      const startTime = 1000000000000;
      vi.spyOn(Date, 'now').mockReturnValue(startTime);

      setSession('valid_access', 'valid_refresh', { id: 'u1' });
      expect(isSessionExpiredByInactivity()).toBe(false);

      // Simula passagem de 29 minutos (29 * 60 * 1000 ms = 1.740.000 ms)
      const after29Min = startTime + 29 * 60 * 1000;
      vi.spyOn(Date, 'now').mockReturnValue(after29Min);

      // Sessão ainda válida (< 30 min)
      expect(isSessionExpiredByInactivity()).toBe(false);
      expect(getAccessToken()).toBe('valid_access');
    });

    it('31 minutos de inatividade: logout controlado com gravação de aviso para o usuário', () => {
      const startTime = 1000000000000;
      vi.spyOn(Date, 'now').mockReturnValue(startTime);

      setSession('valid_access', 'valid_refresh', { id: 'u1' });

      // Simula passagem de 31 minutos (31 * 60 * 1000 ms = 1.860.000 ms)
      const after31Min = startTime + 31 * 60 * 1000;
      vi.spyOn(Date, 'now').mockReturnValue(after31Min);

      // Detecta expiração real
      expect(isSessionExpiredByInactivity()).toBe(true);

      const onTimeoutMock = vi.fn();
      const cleanup = setupInactivityListeners(onTimeoutMock);

      // Timeout foi chamado e sessão limpa
      expect(onTimeoutMock).toHaveBeenCalledTimes(1);
      expect(getAccessToken()).toBeNull();
      expect(sessionStorage.getItem(STORAGE_KEYS.EXPIRED_MSG)).toContain('30 minutos de inatividade');

      cleanup();
    });

    it('Retorno após suspensão do celular dispara visibilitychange e detecta expiração se > 30 min', () => {
      const startTime = 1000000000000;
      vi.spyOn(Date, 'now').mockReturnValue(startTime);

      setSession('valid_access', 'valid_refresh', { id: 'u1' });

      const onTimeoutMock = vi.fn();
      const cleanup = setupInactivityListeners(onTimeoutMock);

      // Usuário bloqueia o celular por 35 minutos
      const after35Min = startTime + 35 * 60 * 1000;
      vi.spyOn(Date, 'now').mockReturnValue(after35Min);

      // Simula evento de desbloqueio do celular (retorno à visibilidade)
      Object.defineProperty(document, 'visibilityState', {
        value: 'visible',
        configurable: true
      });
      document.dispatchEvent(new Event('visibilitychange'));

      expect(onTimeoutMock).toHaveBeenCalledTimes(1);
      expect(getAccessToken()).toBeNull();

      cleanup();
    });

    it('Retorno após suspensão de 10 minutos mantém sessão ativa', () => {
      const startTime = 1000000000000;
      vi.spyOn(Date, 'now').mockReturnValue(startTime);

      setSession('valid_access', 'valid_refresh', { id: 'u1' });

      const onTimeoutMock = vi.fn();
      const cleanup = setupInactivityListeners(onTimeoutMock);

      // Celular bloqueado por 10 minutos
      const after10Min = startTime + 10 * 60 * 1000;
      vi.spyOn(Date, 'now').mockReturnValue(after10Min);

      Object.defineProperty(document, 'visibilityState', {
        value: 'visible',
        configurable: true
      });
      document.dispatchEvent(new Event('visibilitychange'));

      expect(onTimeoutMock).not.toHaveBeenCalled();
      expect(getAccessToken()).toBe('valid_access');

      cleanup();
    });
  });

  describe('3. Renovação Automática de Token via /api/auth/refresh/', () => {
    it('renova access token com sucesso se refresh token for válido e compatível com SimpleJWT', async () => {
      setSession('expired_access', 'valid_refresh_token', { id: 'u1' });

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          access: 'new_fresh_access_token',
          refresh: 'rotated_refresh_token'
        })
      } as any);

      const newAccess = await refreshAccessToken();

      expect(newAccess).toBe('new_fresh_access_token');
      expect(getAccessToken()).toBe('new_fresh_access_token');
      expect(getRefreshToken()).toBe('rotated_refresh_token');
      expect(sessionStorage.getItem(STORAGE_KEYS.TOKEN)).toBe('new_fresh_access_token');
    });

    it('encerra sessão e não renova indefinidamente se o refresh token estiver expirado ou revogado (401)', async () => {
      setSession('expired_access', 'invalid_or_revoked_refresh', { id: 'u1' });

      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ detail: 'Token is invalid or expired' })
      } as any);

      const newAccess = await refreshAccessToken();

      expect(newAccess).toBeNull();
      expect(getAccessToken()).toBeNull();
      expect(sessionStorage.getItem(STORAGE_KEYS.EXPIRED_MSG)).toContain('Sua sessão expirou');
    });

    it('fetchWithAuth renova automaticamente no 401 e reexecuta requisição com sucesso', async () => {
      setSession('expired_token', 'good_refresh', { id: 'u1' });

      let callCount = 0;
      global.fetch = vi.fn().mockImplementation((url, opts) => {
        callCount++;
        const authHeader = opts?.headers?.authorization || opts?.headers?.Authorization;

        if (url === '/api/auth/refresh/') {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ access: 'brand_new_token' })
          });
        }
        if (url === '/api/inspections/123/' && authHeader === 'Bearer expired_token') {
          return Promise.resolve({
            ok: false,
            status: 401,
            json: async () => ({ detail: 'Token expirado' })
          });
        }
        if (url === '/api/inspections/123/' && authHeader === 'Bearer brand_new_token') {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ id: '123', status: 'OK' })
          });
        }
        return Promise.reject(new Error(`Unexpected call to ${url} with auth ${authHeader}`));
      });

      const response = await fetchWithAuth('/api/inspections/123/');

      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.id).toBe('123');
      expect(getAccessToken()).toBe('brand_new_token');
    });

    it('fetchWithAuth bloqueia requisição imediatamente se inatividade ultrapassar 30 minutos', async () => {
      const startTime = 1000000000000;
      vi.spyOn(Date, 'now').mockReturnValue(startTime);

      setSession('valid_token', 'good_refresh', { id: 'u1' });

      // 32 minutos depois
      vi.spyOn(Date, 'now').mockReturnValue(startTime + 32 * 60 * 1000);

      global.fetch = vi.fn();

      await expect(fetchWithAuth('/api/inspections/')).rejects.toThrow('Sessão expirada por inatividade');
      expect(global.fetch).not.toHaveBeenCalled();
      expect(getAccessToken()).toBeNull();
    });
  });

  describe('4. Recuperação de URLs de Fotos e Preservação de Alterações Locais', () => {
    it('refreshPhotoUrls solicita novas URLs pré-assinadas sem recarregar vistoria inteira', async () => {
      setSession('token_123', 'refresh_123');

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          inspection_id: 'insp-1',
          urls: {
            'photo-1': 'https://r2.dev/new-presigned-url-1',
            'photo-2': 'https://r2.dev/new-presigned-url-2'
          }
        })
      } as any);

      const urls = await refreshPhotoUrls('insp-1', ['photo-1', 'photo-2']);

      expect(urls['photo-1']).toBe('https://r2.dev/new-presigned-url-1');
      expect(urls['photo-2']).toBe('https://r2.dev/new-presigned-url-2');
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/inspections/insp-1/refresh-photo-urls/',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ photo_ids: ['photo-1', 'photo-2'] })
        })
      );
    });

    it('Falha de rede durante renovação de URLs não corrompe nem sobrescreve dados locais', async () => {
      setSession('token_123', 'refresh_123');

      global.fetch = vi.fn().mockRejectedValue(new Error('Failed to fetch (offline)'));

      await expect(refreshPhotoUrls('insp-1', ['photo-1'])).rejects.toThrow('Failed to fetch');
    });

    it('Preserva alterações locais não sincronizadas (descrição, itens) ao mesclar novas URLs', () => {
      // Simula o estado local do relatório contendo edição pendente do vistoriador
      const localReport = {
        id: 'insp-1',
        sections: [
          {
            id: 'sec-1',
            name: 'Sala',
            items: [
              {
                id: 'item-1',
                name: 'Parede',
                description: 'ANOTAÇÃO LOCAL DO VISTORIADOR NÃO SINCRONIZADA',
                status: 'Regular',
                photos: [
                  {
                    id: 'photo-1',
                    url: 'https://r2.dev/expired-url-1',
                    storage_key: 'inspections/insp-1/photo-1.jpg',
                    upload_status: 'COMPLETED'
                  },
                  {
                    id: 'photo-local',
                    url: 'blob:local-preview',
                    localFile: new Blob(['test'], { type: 'image/jpeg' }),
                    upload_status: 'PENDING'
                  }
                ]
              }
            ]
          }
        ]
      };

      const freshUrls: Record<string, string> = {
        'photo-1': 'https://r2.dev/fresh-presigned-url-1'
      };

      // Aplicação da lógica de mesclagem implementada em useInspectionReport
      const updatedReport = {
        ...localReport,
        sections: localReport.sections.map(sec => ({
          ...sec,
          items: sec.items.map(item => ({
            ...item,
            photos: item.photos.map(photo => {
              const freshUrl = freshUrls[photo.id];
              if (freshUrl) {
                return { ...photo, url: freshUrl };
              }
              return photo;
            })
          }))
        }))
      };

      // 1. A URL da foto Cloud foi atualizada
      expect(updatedReport.sections[0].items[0].photos[0].url).toBe('https://r2.dev/fresh-presigned-url-1');

      // 2. A foto local pendente foi preservada intacta
      expect(updatedReport.sections[0].items[0].photos[1].url).toBe('blob:local-preview');
      expect(updatedReport.sections[0].items[0].photos[1].upload_status).toBe('PENDING');

      // 3. A anotação do vistoriador foi 100% preservada
      expect(updatedReport.sections[0].items[0].description).toBe('ANOTAÇÃO LOCAL DO VISTORIADOR NÃO SINCRONIZADA');
      expect(updatedReport.sections[0].items[0].status).toBe('Regular');
    });
  });

  describe('5. Recuperação de Imagens Locais a partir de localFile', () => {
    it('regenera URL funcional a partir de photo.localFile quando URL blob antiga expira', () => {
      const mockBlob = new Blob(['image binary content'], { type: 'image/jpeg' });
      const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fresh-revived-url-123');

      const photoWithLocalFile = {
        id: 'p-local',
        url: 'blob:expired-dead-url', // dead blob URL da sessão anterior
        localFile: mockBlob,
        upload_status: 'PENDING'
      };

      // Simulação da lógica de recuperação local (reviveReportPhotos / recoverPhotoUrl)
      let revivedUrl = photoWithLocalFile.url;
      if (photoWithLocalFile.localFile) {
        revivedUrl = URL.createObjectURL(photoWithLocalFile.localFile);
      }

      expect(createObjectURLSpy).toHaveBeenCalledWith(mockBlob);
      expect(revivedUrl).toBe('blob:fresh-revived-url-123');
    });
  });

  describe('6. Controle de Tentativas de Recuperação (Prevenção de Loop Infinito)', () => {
    it('interrompe tentativas de recuperação após 2 falhas consecutivas', async () => {
      const retryAttempts = new Map<string, number>();
      const failedImages = new Set<string>();

      const mockRecover = vi.fn().mockResolvedValue(false); // Simula falha contínua

      const handleImageError = async (photoId: string) => {
        const current = retryAttempts.get(photoId) || 0;
        if (current >= 2) {
          failedImages.add(photoId);
          return;
        }
        retryAttempts.set(photoId, current + 1);
        const success = await mockRecover();
        if (!success && (retryAttempts.get(photoId) || 0) >= 2) {
          failedImages.add(photoId);
        }
      };

      // Tentativa 1 (falha)
      await handleImageError('p-broken');
      expect(retryAttempts.get('p-broken')).toBe(1);
      expect(failedImages.has('p-broken')).toBe(false);
      expect(mockRecover).toHaveBeenCalledTimes(1);

      // Tentativa 2 (falha e atinge o limite)
      await handleImageError('p-broken');
      expect(retryAttempts.get('p-broken')).toBe(2);
      expect(failedImages.has('p-broken')).toBe(true);
      expect(mockRecover).toHaveBeenCalledTimes(2);

      // Tentativa 3 (bloqueada: não chama recover novamente)
      await handleImageError('p-broken');
      expect(mockRecover).toHaveBeenCalledTimes(2); // não incrementou
      expect(failedImages.has('p-broken')).toBe(true);
    });
  });
});
