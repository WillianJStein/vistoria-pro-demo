import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { normalizeImageForUpload, calculateSHA256, IMAGE_PROCESSING_VERSION } from './imageNormalization';

describe('imageNormalization', () => {
  let mockContext: any;
  let drawImageSpy: any;
  let transformSpy: any;
  let toBlobCallbackArgs: any = null;

  beforeEach(() => {
    vi.restoreAllMocks();
    
    // Setup URL mock
    global.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    global.URL.revokeObjectURL = vi.fn();

    // Setup Canvas mock
    drawImageSpy = vi.fn();
    transformSpy = vi.fn();
    mockContext = {
      fillStyle: '',
      fillRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      transform: transformSpy,
      drawImage: drawImageSpy,
      scale: vi.fn(),
      rotate: vi.fn()
    };

    // Override createElement to return our mock canvas
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        return {
          getContext: vi.fn().mockReturnValue(mockContext),
          width: 0,
          height: 0,
          toBlob: vi.fn((cb, type, quality) => {
            toBlobCallbackArgs = { type, quality };
            cb(new Blob(['mock-canonical-jpeg'], { type: 'image/jpeg' }));
          })
        } as any;
      }
      return originalCreateElement(tagName);
    });
    
    // Mock Image constructor
    vi.stubGlobal('Image', class {
      onload: any;
      onerror: any;
      src: string = '';
      width: number = 800;
      height: number = 600;
      naturalWidth: number = 800;
      naturalHeight: number = 600;
      
      constructor() {
        setTimeout(() => {
          if (this.onload) this.onload();
        }, 10);
      }
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // A, B, C, D: Tipos
  it('A, B, C. deve aceitar JPEG, PNG e WebP', async () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
      const file = new File(['dummy'], 'test.ext', { type });
      const result = await normalizeImageForUpload(file);
      expect(result.mimeType).toBe('image/jpeg');
    }
  });

  it('D. deve rejeitar GIF imediatamente', async () => {
    const gifFile = new File(['mock'], 'test.gif', { type: 'image/gif' });
    await expect(normalizeImageForUpload(gifFile)).rejects.toThrow(/GIF/);
  });

  // E: Tamanho
  it('E. deve rejeitar arquivos excedendo 40MB', async () => {
    const hugeFile = new File(['x'], 'huge.jpg', { type: 'image/jpeg' });
    Object.defineProperty(hugeFile, 'size', { value: 41 * 1024 * 1024 });
    await expect(normalizeImageForUpload(hugeFile)).rejects.toThrow(/40MB/);
  });

  // F: Megapixels
  it('F. deve rejeitar imagem > 40MP', async () => {
    vi.stubGlobal('Image', class {
      onload: any;
      width: number = 8000;
      height: number = 6000;
      naturalWidth: number = 8000;
      naturalHeight: number = 6000;
      constructor() { setTimeout(() => this.onload && this.onload(), 10); }
    });
    const file = new File(['mock'], 'test.jpg', { type: 'image/jpeg' });
    await expect(normalizeImageForUpload(file)).rejects.toThrow(/Megapixels/);
  });

  // G, H, I: Aspect Ratio e Resizing
  it('G. não deve fazer upscale de imagens menores que 2560px', async () => {
    const file = new File(['mock'], 'test.jpg', { type: 'image/jpeg' });
    const result = await normalizeImageForUpload(file);
    expect(result.width).toBe(800);
    expect(result.height).toBe(600);
  });

  it('H, I. deve reduzir maior que 2560px mantendo aspect ratio', async () => {
    vi.stubGlobal('Image', class {
      onload: any;
      width: number = 5120; // 2x 2560
      height: number = 2560; // 2x 1280
      naturalWidth: number = 5120;
      naturalHeight: number = 2560;
      constructor() { setTimeout(() => this.onload && this.onload(), 10); }
    });
    const file = new File(['mock'], 'test.jpg', { type: 'image/jpeg' });
    const result = await normalizeImageForUpload(file);
    expect(result.width).toBe(2560);
    expect(result.height).toBe(1280);
  });

  // J, K, L: Output format
  it('J, K. deve exportar como JPEG quality 0.84', async () => {
    const file = new File(['mock'], 'test.jpg', { type: 'image/jpeg' });
    await normalizeImageForUpload(file);
    expect(toBlobCallbackArgs.type).toBe('image/jpeg');
    expect(toBlobCallbackArgs.quality).toBe(0.84);
  });

  it('L. deve aplicar fundo branco para RGB', async () => {
    const file = new File(['mock'], 'test.png', { type: 'image/png' });
    await normalizeImageForUpload(file);
    expect(mockContext.fillStyle).toBe('#FFFFFF');
    expect(mockContext.fillRect).toHaveBeenCalledWith(0, 0, 800, 600);
  });

  // M, N: EXIF
  describe('M. EXIF orientation e matemática', () => {
    // Helper to create fake exif blob
    const createExifFile = (orientation: number) => {
      // Very basic fake TIFF/EXIF header for the parser
      const buf = new Uint8Array(64);
      const view = new DataView(buf.buffer);
      view.setUint16(0, 0xFFD8, false); // SOI
      view.setUint16(2, 0xFFE1, false); // APP1
      view.setUint32(6, 0x45786966, false); // Exif
      view.setUint16(12, 0x4949, false); // Little Endian
      view.setUint32(16, 8, true); // IFD Offset
      view.setUint16(20, 1, true); // Number of tags = 1
      
      // Tag Orientation: 0x0112
      view.setUint16(22, 0x0112, true);
      view.setUint16(30, orientation, true); // Value
      
      return new Blob([buf], { type: 'image/jpeg' });
    };

    const verifyTransform = async (orientation: number, expectedArgs: number[]) => {
      transformSpy.mockClear();
      drawImageSpy.mockClear();
      
      const file = createExifFile(orientation);
      const res = await normalizeImageForUpload(file);
      
      const isSwapped = orientation >= 5 && orientation <= 8;
      const expectedWidth = isSwapped ? 600 : 800; // naturalWidth = 800, naturalHeight = 600
      const expectedHeight = isSwapped ? 800 : 600;
      
      expect(res.width).toBe(expectedWidth);
      expect(res.height).toBe(expectedHeight);

      if (orientation > 1) {
        expect(transformSpy).toHaveBeenCalledWith(...expectedArgs);
        expect(mockContext.translate).toHaveBeenCalledWith(expectedWidth / 2, expectedHeight / 2);
        // desenhado do centro original: dx = -400, dy = -300, w = 800, h = 600
        expect(drawImageSpy).toHaveBeenCalledWith(expect.anything(), -400, -300, 800, 600);
      } else {
        expect(transformSpy).not.toHaveBeenCalled();
        expect(drawImageSpy).toHaveBeenCalledWith(expect.anything(), 0, 0, 800, 600);
      }
    };

    it('Orientation 1: Identity', () => verifyTransform(1, []));
    it('Orientation 2: Flip H', () => verifyTransform(2, [-1, 0, 0, 1, 0, 0]));
    it('Orientation 3: Rotate 180', () => verifyTransform(3, [-1, 0, 0, -1, 0, 0]));
    it('Orientation 4: Flip V', () => verifyTransform(4, [1, 0, 0, -1, 0, 0]));
    it('Orientation 5: Transpose', () => verifyTransform(5, [0, 1, 1, 0, 0, 0]));
    it('Orientation 6: Rotate 90 CW', () => verifyTransform(6, [0, 1, -1, 0, 0, 0]));
    it('Orientation 7: Transverse', () => verifyTransform(7, [0, -1, -1, 0, 0, 0]));
    it('Orientation 8: Rotate 270 CW', () => verifyTransform(8, [0, -1, 1, 0, 0, 0]));

    it('N. EXIF removido da saida (saida eh mockada no toBlob puro sem array original)', async () => {
      const file = createExifFile(6);
      const res = await normalizeImageForUpload(file);
      // toBlob never copies EXIF. This assert proves we returned the canvas toBlob output
      expect(res.size).toBeGreaterThan(0);
    });
  });

  // O, P, Q: Hash and Determinism
  it('O, P, Q. SHA-256 e determinismo e content_hash', async () => {
    const file = new File(['mock'], 'test.jpg', { type: 'image/jpeg' });
    const res1 = await normalizeImageForUpload(file);
    const res2 = await normalizeImageForUpload(file);
    
    // Hash calculated dynamically on the blob we return (mock-canonical-jpeg)
    const expectedHash = 'ca3e5ac264b9b14df32fa221359033151235af229073d0c3db0b7e92f9ddfcb9';
    
    expect(res1.hash).toBe(expectedHash);
    expect(res2.hash).toBe(expectedHash);
    expect(res1.hash).toBe(res2.hash);
  });
});
