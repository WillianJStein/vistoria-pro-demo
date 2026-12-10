import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { analyzeExitPhoto, checkJobStatus, AIHttpError, analyzeImageWithAI } from './aiVisionService';
import * as apiClient from './apiClient';
import * as imageOptimizer from './imageOptimizer';

describe('aiVisionService', () => {
  beforeEach(() => {
    vi.spyOn(imageOptimizer, 'optimizeImage').mockImplementation(async (img) => img);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('202 -> inicia polling (nao lanca erro)', async () => {
    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValue({
      ok: false,
      status: 202,
      json: async () => ({
        status: 202,
        individual: { status: 'processing', job_id: 'job-123' },
        delta: { status: 'not_applicable' },
        photo: null,
        pairing_status: 'none',
        match_count: 0,
        ai_evidence_insufficient: false,
        item_status: null,
        reused_existing: false
      })
    } as any);

    const result = await analyzeExitPhoto('item1', 'base64', 'frontal', 'image/webp');
    expect(result.status).toBe(202);
    expect(result.individual.job_id).toBe('job-123');
  });

  it('207 -> aceita resposta parcial (nao lanca erro)', async () => {
    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValue({
      ok: false,
      status: 207,
      json: async () => ({
        status: 207,
        individual: { status: 'completed', job_id: 'job-123' },
        delta: { status: 'not_applicable' },
        photo: null,
        pairing_status: 'none',
        match_count: 0,
        ai_evidence_insufficient: false,
        item_status: null,
        reused_existing: false
      })
    } as any);

    const result = await analyzeExitPhoto('item1', 'base64', 'frontal', 'image/webp');
    expect(result.status).toBe(207);
    expect(result.individual.status).toBe('completed');
  });

  it('413 -> lança erro 413 com mensagem amigável', async () => {
    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValue({
      ok: false,
      status: 413,
      headers: new Headers(),
      json: async () => ({ error: 'Payload Too Large' })
    } as any);

    await expect(analyzeExitPhoto('item1', 'base64', 'frontal', 'image/webp'))
      .rejects.toThrowError(AIHttpError);
    
    try {
      await analyzeExitPhoto('item1', 'base64', 'frontal', 'image/webp');
    } catch (e: any) {
      expect(e).toBeInstanceOf(AIHttpError);
      expect(e.statusCode).toBe(413);
      expect(e.message).toBe('Esta imagem é muito grande para análise. Reduza o tamanho e tente novamente.');
    }
  });

  it('429 com Retry-After -> lê o retryAfterSeconds', async () => {
    const headers = new Headers();
    headers.set('Retry-After', '15');
    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValue({
      ok: false,
      status: 429,
      headers,
      json: async () => ({ error: 'Too Many Requests' })
    } as any);

    try {
      await analyzeExitPhoto('item1', 'base64', 'frontal', 'image/webp');
    } catch (e: any) {
      expect(e).toBeInstanceOf(AIHttpError);
      expect(e.statusCode).toBe(429);
      expect(e.retryAfterSeconds).toBe(15);
    }
  });

  it('429 sem Retry-After -> não define retryAfterSeconds', async () => {
    vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValue({
      ok: false,
      status: 429,
      headers: new Headers(),
      json: async () => ({ error: 'Too Many Requests' })
    } as any);

    try {
      await analyzeExitPhoto('item1', 'base64', 'frontal', 'image/webp');
    } catch (e: any) {
      expect(e).toBeInstanceOf(AIHttpError);
      expect(e.statusCode).toBe(429);
      expect(e.retryAfterSeconds).toBeUndefined();
    }
  });

  it('analyzeImageWithAI converte blob: URL para data:image antes de enviar requisição', async () => {
    vi.restoreAllMocks();

    const fakeBlob = new Blob(['fake image bytes'], { type: 'image/jpeg' });
    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (typeof url === 'string' && url.startsWith('blob:')) {
        return {
          ok: true,
          status: 200,
          blob: async () => fakeBlob
        };
      }
      return originalFetch(url);
    });

    const mockAiResponse = {
      item_detectado: 'Piso',
      material_aparente: 'Cerâmica',
      anomalia_identificada: 'Nenhuma anomalia',
      status_sugerido: 'Bom',
      legenda_curta: 'Piso em bom estado',
      gravidade: 'baixa'
    };

    const spyFetchWithAuth = vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockAiResponse
    } as any);

    const result = await analyzeImageWithAI('blob:http://localhost:3000/some-local-blob-uuid', {
      inspectionId: 'insp-uuid-1',
      photoId: 'photo-uuid-1'
    });

    expect(result.status_sugerido).toBe('Bom');
    expect(spyFetchWithAuth).toHaveBeenCalledTimes(1);
    const [calledUrl, calledOptions] = spyFetchWithAuth.mock.calls[0];
    expect(calledUrl).toBe('/api/ai/analyze-image/');
    const sentBody = JSON.parse((calledOptions.body as string) || '{}');
    // O payload 'image' NUNCA deve ser a string 'blob:'
    expect(sentBody.image).not.toContain('blob:');
    expect(sentBody.image).toMatch(/^data:image\//);
    expect(sentBody.inspection_id).toBe('insp-uuid-1');
    expect(sentBody.photo_id).toBe('photo-uuid-1');

    global.fetch = originalFetch;
  });

  it('analyzeImageWithAI preserva fotos legadas em Base64', async () => {
    const legacyBase64 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
    const mockAiResponse = {
      item_detectado: 'Parede',
      material_aparente: 'Alvenaria',
      anomalia_identificada: 'Nenhuma',
      status_sugerido: 'Bom',
      legenda_curta: 'Parede',
      gravidade: 'baixa'
    };

    const spyFetchWithAuth = vi.spyOn(apiClient, 'fetchWithAuth').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockAiResponse
    } as any);

    const result = await analyzeImageWithAI(legacyBase64);
    expect(result.status_sugerido).toBe('Bom');
    const sentBody = JSON.parse((spyFetchWithAuth.mock.calls[0][1].body as string) || '{}');
    expect(sentBody.image).toMatch(/^data:image\//);
  });

  it('analyzeImageWithAI rejeita imagem vazia ou malformada', async () => {
    await expect(analyzeImageWithAI('')).rejects.toThrow('Nenhuma imagem fornecida para análise.');
    await expect(analyzeImageWithAI('not-an-image-or-url')).rejects.toThrow('Formato de imagem inválido');
  });

  it('analyzeImageWithAI rejeita com 413 se a imagem ainda for maior que 4MB', async () => {
    // Cria string data URL falsa de 4.5MB
    const bigHeader = 'data:image/jpeg;base64,';
    const bigPadding = 'A'.repeat(4.5 * 1024 * 1024);
    const oversizedImage = bigHeader + bigPadding;

    await expect(analyzeImageWithAI(oversizedImage)).rejects.toThrow(
      'Esta imagem é muito grande para análise. Reduza o tamanho e tente novamente.'
    );
  });

});

