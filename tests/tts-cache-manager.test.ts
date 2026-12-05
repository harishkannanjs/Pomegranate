import { describe, it, expect, vi } from 'vitest';
import {
  TtsCacheManager,
  shouldPrefetchTts,
  prewarmTtsCache,
  type TtsManifest,
} from '../src/lib/tts/cache-manager';

describe('TtsCacheManager (Cache Storage, Verification & Resumable Downloads)', () => {
  const sampleManifest: TtsManifest = {
    version: '1.0.0',
    cacheName: 'pomegranate-tts-v1',
    files: [
      {
        path: '/tts/v1/worker.js',
        sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        size: 2185,
      },
    ],
    totalSize: 2185,
  };

  it('evaluates prefetch suitability based on connection and hardware signals', () => {
    // Normal desktop with unconstrained connection
    const ok = shouldPrefetchTts({
      saveData: false,
      effectiveType: '4g',
      visibilityState: 'visible',
      isDashboard: false,
    });
    expect(ok).toBe(true);

    // Save-data enabled should never prefetch
    const saveDataBlocked = shouldPrefetchTts({
      saveData: true,
      effectiveType: '4g',
      visibilityState: 'visible',
      isDashboard: false,
    });
    expect(saveDataBlocked).toBe(false);

    // Dashboard routes should never prefetch
    const dashboardBlocked = shouldPrefetchTts({
      saveData: false,
      effectiveType: '4g',
      visibilityState: 'visible',
      isDashboard: true,
    });
    expect(dashboardBlocked).toBe(false);

    // 2G / 3G mobile connections should never prefetch
    const slowNetBlocked = shouldPrefetchTts({
      saveData: false,
      effectiveType: '2g',
      visibilityState: 'visible',
      isDashboard: false,
    });
    expect(slowNetBlocked).toBe(false);
  });

  it('validates manifest structure', () => {
    const manager = new TtsCacheManager(sampleManifest);
    expect(manager.getCacheName()).toBe('pomegranate-tts-v1');
    expect(manager.getTotalBytes()).toBe(2185);
  });

  it('prewarms TTS cache quietly during idle callback without throwing', async () => {
    const matchMock = vi.fn().mockResolvedValue(null);
    const putMock = vi.fn().mockResolvedValue(undefined);
    const openMock = vi.fn().mockResolvedValue({
      match: matchMock,
      put: putMock,
    });

    globalThis.caches = {
      open: openMock,
    } as unknown as CacheStorage;

    let idleCallback: (() => void) | null = null;
    globalThis.window = {
      location: { pathname: '/blogs/hello' },
      requestIdleCallback: vi.fn((cb: () => void) => {
        idleCallback = cb;
      }),
    } as unknown as Window & typeof globalThis;

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: new Headers(),
    } as unknown as Response);

    prewarmTtsCache('/tts/v1/worker.js');

    expect(window.requestIdleCallback).toHaveBeenCalled();
    if (idleCallback) {
      await (idleCallback as () => void)();
      expect(openMock).toHaveBeenCalledWith('pomegranate-tts-v1');
    }
  });
});
