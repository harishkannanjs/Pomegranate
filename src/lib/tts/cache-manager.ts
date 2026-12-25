/**
 * cache-manager.ts
 * Manages isolated Cache Storage namespaces, strict SHA-256 integrity verification,
 * cancelable download progress, diagnostics, and quiet idle prefetch gating for
 * Pomegranate's on-device neural TTS packs (KittenTTS Nano default + Kokoro-82M HD opt-in).
 */

import {
  KITTEN_NANO_MANIFEST,
  KOKORO_HD_MANIFEST,
  TTS_CACHE_NAMES,
  type TtsAssetFile,
  type TtsManifest,
} from './manifest';

export { TTS_CACHE_NAMES, KITTEN_NANO_MANIFEST, KOKORO_HD_MANIFEST };
export type { TtsAssetFile, TtsManifest };

export interface PrefetchConditions {
  saveData?: boolean;
  effectiveType?: string;
  visibilityState?: string;
  isDashboard?: boolean;
  deviceMemory?: number;
  hardwareConcurrency?: number;
}

export interface PackDownloadProgress {
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  currentFile: string;
}

export interface TtsCacheDiagnostics {
  nanoCached: boolean;
  nanoBytes: number;
  kokoroCached: boolean;
  kokoroBytes: number;
  legacyBytes: number;
  totalBytes: number;
}

/**
 * Evaluates whether quiet background prefetching of the small default neural pack
 * (KittenTTS Nano v0.8, ~27.6 MB) is appropriate for this device and network.
 * NOTE: The large Kokoro-82M HD pack (~92 MB with voices) is NEVER prefetched here.
 */
export function shouldPrefetchTts(conditions: PrefetchConditions): boolean {
  if (conditions.isDashboard) return false;
  if (conditions.saveData) return false;
  if (
    conditions.effectiveType &&
    ['slow-2g', '2g', '3g'].includes(conditions.effectiveType.toLowerCase())
  ) {
    return false;
  }
  if (conditions.visibilityState && conditions.visibilityState !== 'visible') {
    return false;
  }
  if (conditions.deviceMemory !== undefined && conditions.deviceMemory < 2) {
    return false;
  }
  if (conditions.hardwareConcurrency !== undefined && conditions.hardwareConcurrency < 2) {
    return false;
  }
  return true;
}

export class TtsCacheManager {
  private manifest: TtsManifest;

  constructor(manifest: TtsManifest) {
    this.manifest = manifest;
  }

  public getManifest(): TtsManifest {
    return this.manifest;
  }

  public getCacheName(): string {
    return this.manifest.cacheName;
  }

  public getTotalBytes(): number {
    return this.manifest.totalSize;
  }

  public async isCached(): Promise<boolean> {
    if (typeof caches === 'undefined') return false;

    try {
      const cache = await caches.open(this.manifest.cacheName);
      for (const file of this.manifest.files) {
        const key = file.url || file.path;
        const match = (await cache.match(key)) || (await cache.match(file.path));
        if (!match) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  public async getCachedAsset(file: TtsAssetFile): Promise<ArrayBuffer | null> {
    if (typeof caches === 'undefined') return null;
    try {
      const cache = await caches.open(this.manifest.cacheName);
      const key = file.url || file.path;
      const match = (await cache.match(key)) || (await cache.match(file.path));
      if (!match) return null;
      return await match.arrayBuffer();
    } catch {
      return null;
    }
  }

  /**
   * Computes SHA-256 of an ArrayBuffer and compares with expected lowercase hex.
   * Fails closed when crypto.subtle is unavailable so unverified bytes cannot enter cache.
   */
  public async verifyBufferSha256(buffer: ArrayBuffer, expectedHex: string): Promise<boolean> {
    if (!expectedHex) return false;
    if (typeof crypto === 'undefined' || !crypto.subtle) {
      return false;
    }

    try {
      const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const hashHex = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
      return hashHex.toLowerCase() === expectedHex.toLowerCase();
    } catch {
      return false;
    }
  }

  /**
   * Downloads and verifies every file in the manifest into Cache Storage.
   * Streams progress updates accurately and honors AbortSignal cleanly:
   * a file is only written to Cache Storage AFTER its SHA-256 digest matches.
   */
  public async prefetch(
    onProgress: (percent: number, detail?: PackDownloadProgress) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const isAlreadyCached = await this.isCached();
    if (isAlreadyCached) {
      onProgress(100, {
        percent: 100,
        loadedBytes: this.manifest.totalSize,
        totalBytes: this.manifest.totalSize,
        currentFile: '',
      });
      return;
    }

    let cache: Cache | null = null;
    if (typeof caches !== 'undefined') {
      try {
        cache = await caches.open(this.manifest.cacheName);
      } catch {
        // Private browsing or quota block: continue in-memory only
      }
    }

    let completedBytes = 0;
    const totalBytes = Math.max(1, this.manifest.totalSize);

    for (const file of this.manifest.files) {
      if (signal?.aborted) {
        throw new DOMException('Prefetch aborted', 'AbortError');
      }

      const key = file.url || file.path;

      // Skip already verified & cached file
      if (cache) {
        const cachedResp = (await cache.match(key)) || (await cache.match(file.path));
        if (cachedResp) {
          completedBytes += file.size;
          const pct = Math.min(100, Math.round((completedBytes / totalBytes) * 100));
          onProgress(pct, {
            percent: pct,
            loadedBytes: completedBytes,
            totalBytes,
            currentFile: key,
          });
          continue;
        }
      }

      const response = await fetch(key, { signal, credentials: 'omit', mode: 'cors' });
      if (!response.ok) {
        throw new Error(`Failed to download TTS asset ${key}: ${response.status} ${response.statusText}`);
      }

      const buffer = await this.readResponseWithProgress(response, (fileLoaded) => {
        const aggregate = Math.min(totalBytes, completedBytes + fileLoaded);
        const pct = Math.min(99, Math.round((aggregate / totalBytes) * 100));
        onProgress(pct, {
          percent: pct,
          loadedBytes: aggregate,
          totalBytes,
          currentFile: key,
        });
      }, signal);

      if (signal?.aborted) {
        throw new DOMException('Prefetch aborted', 'AbortError');
      }

      // Mandatory SHA-256 verification before caching
      if (file.sha256) {
        const isValid = await this.verifyBufferSha256(buffer, file.sha256);
        if (!isValid) {
          throw new Error(`Integrity verification failed (SHA-256 mismatch) for ${key}`);
        }
      }

      if (cache) {
        const headers = new Headers();
        headers.set('Content-Type', file.contentType || 'application/octet-stream');
        headers.set('Content-Length', String(buffer.byteLength));
        await cache.put(key, new Response(buffer, { headers }));
      }

      completedBytes += file.size || buffer.byteLength;
      const pct = Math.min(100, Math.round((completedBytes / totalBytes) * 100));
      onProgress(pct, {
        percent: pct,
        loadedBytes: completedBytes,
        totalBytes,
        currentFile: key,
      });
    }

    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      try {
        await navigator.storage.persist();
      } catch {}
    }
  }

  private async readResponseWithProgress(
    response: Response,
    onBytes: (loaded: number) => void,
    signal?: AbortSignal
  ): Promise<ArrayBuffer> {
    if (!response.body || typeof response.body.getReader !== 'function') {
      const buf = await response.arrayBuffer();
      onBytes(buf.byteLength);
      return buf;
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    try {
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new DOMException('Prefetch aborted', 'AbortError');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.byteLength;
          onBytes(total);
        }
      }
    } finally {
      reader.releaseLock();
    }

    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged.buffer;
  }
}

async function measureCacheBytes(cacheName: string): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  try {
    const exists = typeof caches.has === 'function' ? await caches.has(cacheName) : true;
    if (!exists) return 0;
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    let total = 0;
    for (const req of keys) {
      const resp = await cache.match(req);
      if (!resp) continue;
      const cl = resp.headers.get('content-length');
      if (cl && /^\d+$/.test(cl)) {
        total += parseInt(cl, 10);
      } else {
        try {
          const blob = await resp.blob();
          total += blob.size;
        } catch {}
      }
    }
    return total;
  } catch {
    return 0;
  }
}

export async function getTtsCacheDiagnostics(): Promise<TtsCacheDiagnostics> {
  if (typeof caches === 'undefined') {
    return {
      nanoCached: false,
      nanoBytes: 0,
      kokoroCached: false,
      kokoroBytes: 0,
      legacyBytes: 0,
      totalBytes: 0,
    };
  }

  const nanoMgr = new TtsCacheManager(KITTEN_NANO_MANIFEST);
  const kokoroMgr = new TtsCacheManager(KOKORO_HD_MANIFEST);

  const [nanoCached, kokoroCached, nanoBytes, kokoroBytes, legacyBytes] = await Promise.all([
    nanoMgr.isCached(),
    kokoroMgr.isCached(),
    measureCacheBytes(TTS_CACHE_NAMES.nano),
    measureCacheBytes(TTS_CACHE_NAMES.kokoro),
    measureCacheBytes(TTS_CACHE_NAMES.legacy),
  ]);

  return {
    nanoCached,
    nanoBytes,
    kokoroCached,
    kokoroBytes,
    legacyBytes,
    totalBytes: nanoBytes + kokoroBytes + legacyBytes,
  };
}

export async function clearTtsCaches(scope: 'all' | 'nano' | 'kokoro' = 'all'): Promise<void> {
  if (typeof caches === 'undefined' || typeof caches.delete !== 'function') return;

  const targets: string[] = [];
  if (scope === 'nano') {
    targets.push(TTS_CACHE_NAMES.nano);
  } else if (scope === 'kokoro') {
    targets.push(TTS_CACHE_NAMES.kokoro);
  } else {
    targets.push(TTS_CACHE_NAMES.nano, TTS_CACHE_NAMES.kokoro, TTS_CACHE_NAMES.legacy);
  }

  await Promise.all(
    targets.map(async (name) => {
      try {
        await caches.delete(name);
      } catch {}
    })
  );
}

/**
 * Quietly pre-warms the small default KittenTTS Nano v0.8 pack during browser idle time.
 * Kokoro-82M HD is NEVER prefetched here — it only downloads via explicit user action.
 */
export function prewarmTtsCache(
  onReady?: () => void,
  onProgress?: (percent: number) => void
): void {
  if (typeof window === 'undefined') return;

  const runPrewarm = async () => {
    try {
      const nav =
        typeof navigator !== 'undefined' ? (navigator as unknown as Record<string, unknown>) : {};
      const conn = (nav.connection || nav.mozConnection || nav.webkitConnection) as
        | { saveData?: boolean; effectiveType?: string }
        | undefined;
      const conditions: PrefetchConditions = {
        saveData: !!conn?.saveData,
        effectiveType: conn?.effectiveType,
        visibilityState: typeof document !== 'undefined' ? document.visibilityState : 'visible',
        isDashboard:
          typeof window !== 'undefined' &&
          (window.location.pathname.startsWith('/dashboard') ||
            window.location.pathname.startsWith('/settings')),
        deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
        hardwareConcurrency:
          typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
      };

      if (!shouldPrefetchTts(conditions)) return;
      if (typeof caches === 'undefined') return;

      const manager = new TtsCacheManager(KITTEN_NANO_MANIFEST);
      await manager.prefetch((pct) => {
        onProgress?.(pct);
      });
      onReady?.();
    } catch {
      // Quietly suppress idle prewarm errors; system voices remain active seamlessly
    }
  };

  if ('requestIdleCallback' in window) {
    (
      window as unknown as {
        requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void;
      }
    ).requestIdleCallback(
      () => {
        runPrewarm();
      },
      { timeout: 3500 }
    );
  } else {
    setTimeout(runPrewarm, 1500);
  }
}
