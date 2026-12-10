import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolveImageToBase64, optimizeImage } from './imageOptimizer';

describe('imageOptimizer - Otimização e Resolução de Imagens para IA', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('1. resolveImageToBase64 converte blob: local para data:image/...;base64', async () => {
    const fakeBlob = new Blob(['imagem-de-teste-binaria'], { type: 'image/jpeg' });
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => fakeBlob
    } as any);

    const result = await resolveImageToBase64('blob:http://localhost:3000/test-blob-uuid');
    expect(result).toMatch(/^data:image\/jpeg;base64,/);
  });

  it('2. resolveImageToBase64 preserva data URL já no formato base64', async () => {
    const validDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
    const result = await resolveImageToBase64(validDataUrl);
    expect(result).toBe(validDataUrl);
  });

  it('3. resolveImageToBase64 converte base64 puro (sem prefixo) para data URL com mime detectado', async () => {
    // PNG magic header: iVBORw
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const result = await resolveImageToBase64(pngBase64);
    expect(result).toBe(`data:image/png;base64,${pngBase64}`);

    // WebP magic header: UklGR
    const webpBase64 = 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA=';
    const resultWebp = await resolveImageToBase64(webpBase64);
    expect(resultWebp).toBe(`data:image/webp;base64,${webpBase64}`);
  });

  it('4. resolveImageToBase64 rejeita string vazia ou nula', async () => {
    await expect(resolveImageToBase64('')).rejects.toThrow('Nenhuma imagem fornecida para análise.');
    await expect(resolveImageToBase64(null as any)).rejects.toThrow('Nenhuma imagem fornecida para análise.');
  });

  it('5. resolveImageToBase64 rejeita base64 malformado ou texto aleatório', async () => {
    await expect(resolveImageToBase64('not-a-valid-base64-or-url')).rejects.toThrow(
      'Formato de imagem inválido'
    );
  });

  it('6. resolveImageToBase64 rejeita tipos MIME não suportados (ex: gif ou svg)', async () => {
    const gifDataUrl = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    await expect(resolveImageToBase64(gifDataUrl)).rejects.toThrow('Formato de imagem não suportado');
  });

  it('7. optimizeImage em ambiente de teste retorna dataUrl válida sem travar', async () => {
    const validDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
    const result = await optimizeImage(validDataUrl);
    expect(result).toMatch(/^data:image\//);
  });

  it('8. optimizeImage com fallback do Safari: se toDataURL webp retornar PNG, usa JPEG', async () => {
    // Simula execução de canvas no ambiente
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: vi.fn().mockReturnValue({
            fillStyle: '',
            fillRect: vi.fn(),
            drawImage: vi.fn()
          }),
          toDataURL: vi.fn().mockImplementation((type: string) => {
            if (type === 'image/webp') {
              // Safari quirk: returns PNG when WebP is not supported in canvas
              return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
            }
            return 'data:image/jpeg;base64,/9j/compressed-jpeg-mock';
          })
        } as any;
      }
      return originalCreateElement(tagName);
    });

    // Simula Image com dimensões válidas que dispara onload
    const originalImage = global.Image;
    (global as any).Image = class {
      naturalWidth = 3000;
      naturalHeight = 2000;
      width = 3000;
      height = 2000;
      onload: any = null;
      onerror: any = null;
      set src(_val: string) {
        setTimeout(() => {
          if (this.onload) this.onload();
        }, 10);
      }
    };

    try {
      const validDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
      const result = await optimizeImage(validDataUrl, 1600, 1600);
      expect(result).toBe('data:image/jpeg;base64,/9j/compressed-jpeg-mock');
    } finally {
      (global as any).Image = originalImage;
    }
  });

  it('9. optimizeImage reduz dimensões grandes de foto de câmera (4000x3000 -> 1600x1200)', async () => {
    let capturedWidth = 0;
    let capturedHeight = 0;

    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        const fakeCanvas = {
          _w: 0,
          _h: 0,
          set width(val: number) { this._w = val; capturedWidth = val; },
          get width() { return this._w; },
          set height(val: number) { this._h = val; capturedHeight = val; },
          get height() { return this._h; },
          getContext: vi.fn().mockReturnValue({
            fillStyle: '',
            fillRect: vi.fn(),
            drawImage: vi.fn()
          }),
          toDataURL: vi.fn().mockReturnValue('data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA=')
        };
        return fakeCanvas as any;
      }
      return originalCreateElement(tagName);
    });

    const originalImage = global.Image;
    (global as any).Image = class {
      naturalWidth = 4000;
      naturalHeight = 3000;
      width = 4000;
      height = 3000;
      onload: any = null;
      onerror: any = null;
      set src(_val: string) {
        setTimeout(() => {
          if (this.onload) this.onload();
        }, 10);
      }
    };

    try {
      const validDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
      const result = await optimizeImage(validDataUrl, 1600, 1600);
      expect(capturedWidth).toBe(1600);
      expect(capturedHeight).toBe(1200);
      expect(result).toMatch(/^data:image\/webp;/);
    } finally {
      (global as any).Image = originalImage;
    }
  });
});
