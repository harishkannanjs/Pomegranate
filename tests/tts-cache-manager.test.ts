import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  TtsCacheManager,
  TTS_CACHE_NAMES,
  shouldPrefetchTts,
  getTtsCacheDiagnostics,
  clearTtsCaches,
  type TtsManifest,
} from '../src/lib/tts/cache-manager';

describe('TtsCacheManager (Dual Namespaces, SHA-256 Fail-Closed & Diagnostics)', () => {
  const sampleManifest: TtsManifest = {
    version: '1.0.0',
    packId: 'kitten-nano',
    cacheName: TTS_CACHE_NAMES.nano,
    repoId: 'KittenML/kitten-tts-nano-0.8-int8',
    revision: '84781d74e29ee25217551556398b42f80593a813',
    license: 'Apache-2.0',
    files: [
      {
        path: 'https://example.invalid/empty.bin',
        url: 'https://example.invalid/empty.bin',
        sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        size: 0,
      },
    ],
    totalSize: 0,
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('evaluates prefetch suitability based on connection and hardware signals', () => {
    expect(
      shouldPrefetchTts({
        saveData: false,
        effectiveType: '4g',
        visibilityState: 'visible',
        isDashboard: false,
      })
    ).toBe(true);
    expect(
      shouldPrefetchTts({
        saveData: true,
        effectiveType: '4g',
        visibilityState: 'visible',
        isDashboard: false,
      })
    ).toBe(false);
    expect(
      shouldPrefetchTts({
        saveData: false,
        effectiveType: '4g',
        visibilityState: 'visible',
        isDashboard: true,
      })
    ).toBe(false);
    expect(
      shouldPrefetchTts({
        saveData: false,
        effectiveType: '2g',
        visibilityState: 'visible',
        isDashboard: false,
      })
    ).toBe(false);
    expect(
      shouldPrefetchTts({
        saveData: false,
        effectiveType: '4g',
        visibilityState: 'visible',
        deviceMemory: 1,
      })
    ).toBe(false);
  });

  it('rejects tampered payloads before writing them into Cache Storage', async () => {
    const putMock = vi.fn();
    globalThis.caches = {
      open: vi.fn().mockResolvedValue({
        match: vi.fn().mockResolvedValue(undefined),
        put: putMock,
      }),
    } as unknown as CacheStorage;

    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }));

    const manager = new TtsCacheManager(sampleManifest);
    await expect(manager.prefetch(() => {})).rejects.toThrow(/SHA-256 mismatch/i);
    expect(putMock).not.toHaveBeenCalled();
  });

  it('verifies empty payload SHA-256 and stores verified bytes', async () => {
    const putMock = vi.fn().mockResolvedValue(undefined);
    globalThis.caches = {
      open: vi.fn().mockResolvedValue({
        match: vi.fn().mockResolvedValue(undefined),
        put: putMock,
      }),
    } as unknown as CacheStorage;

    globalThis.fetch = vi.fn().mockResolvedValue(new Response(new Uint8Array([]), { status: 200 }));

    const manager = new TtsCacheManager(sampleManifest);
    await manager.prefetch(() => {});
    expect(putMock).toHaveBeenCalledTimes(1);
  });

  it('reports isolated nano/kokoro cache diagnostics and clears all caches cleanly', async () => {
    const store = new Map<string, Map<string, Response>>();
    const nanoBucket = new Map<string, Response>();
    nanoBucket.set(
      'https://example.invalid/nano.onnx',
      new Response(null, { headers: { 'Content-Length': '1024' } })
    );
    store.set(TTS_CACHE_NAMES.nano, nanoBucket);
    store.set(TTS_CACHE_NAMES.legacy, new Map());

    const deleteMock = vi.fn(async (name: string) => store.delete(name));
    globalThis.caches = {
      has: vi.fn(async (name: string) => store.has(name)),
      open: vi.fn(async (name: string) => {
        const b = store.get(name) || new Map<string, Response>();
        return {
          match: async (req: RequestInfo | URL) =>
            b.get(typeof req === 'string' ? req : req instanceof URL ? req.href : req.url),
          keys: async () => Array.from(b.keys()).map((u) => ({ url: u }) as Request),
          put: async (req: RequestInfo | URL, resp: Response) => {
            b.set(String(req), resp);
          },
        };
      }),
      delete: deleteMock,
    } as unknown as CacheStorage;

    const diag = await getTtsCacheDiagnostics();
    expect(diag.nanoBytes).toBe(1024);
    expect(diag.kokoroBytes).toBe(0);
    expect(diag.totalBytes).toBe(1024);

    await clearTtsCaches('all');
    expect(deleteMock).toHaveBeenCalledWith(TTS_CACHE_NAMES.nano);
    expect(deleteMock).toHaveBeenCalledWith(TTS_CACHE_NAMES.kokoro);
    expect(deleteMock).toHaveBeenCalledWith(TTS_CACHE_NAMES.legacy);
  });
});
