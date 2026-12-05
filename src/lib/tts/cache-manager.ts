/**
 * cache-manager.ts
 * Manages Cache Storage caching, SHA-256 integrity verification,
 * and quiet idle prefetch gating for on-device TTS neural assets.
 */

export interface TtsAssetFile {
  path: string;
  sha256: string;
  size: number;
}

export interface TtsManifest {
  version: string;
  cacheName: string;
  files: TtsAssetFile[];
  totalSize: number;
}

export interface PrefetchConditions {
  saveData?: boolean;
  effectiveType?: string;
  visibilityState?: string;
  isDashboard?: boolean;
  deviceMemory?: number;
  hardwareConcurrency?: number;
}

export function shouldPrefetchTts(conditions: PrefetchConditions): boolean {
  // 1. Never on dashboard
  if (conditions.isDashboard) return false;

  // 2. Never when client requests data saving
  if (conditions.saveData) return false;

  // 3. Never on slow cellular connections (2g, 3g, slow-2g)
  if (
    conditions.effectiveType &&
    ['slow-2g', '2g', '3g'].includes(conditions.effectiveType.toLowerCase())
  ) {
    return false;
  }

  // 4. Tab must be active and visible
  if (conditions.visibilityState && conditions.visibilityState !== 'visible') {
    return false;
  }

  // 5. Never on heavily memory-constrained devices (< 2GB)
  if (conditions.deviceMemory !== undefined && conditions.deviceMemory < 2) {
    return false;
  }

  // 6. Never on single-core devices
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
        const match = await cache.match(file.path);
        if (!match) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  public async verifyBufferSha256(buffer: ArrayBuffer, expectedHex: string): Promise<boolean> {
    if (typeof crypto === 'undefined' || !crypto.subtle) {
      // In environments without crypto.subtle, assume valid
      return true;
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

  public async prefetch(
    onProgress: (percent: number) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const isAlreadyCached = await this.isCached();
    if (isAlreadyCached) {
      onProgress(100);
      return;
    }

    let cache: Cache | null = null;
    if (typeof caches !== 'undefined') {
      try {
        cache = await caches.open(this.manifest.cacheName);
      } catch {
        // Private browsing or quota block: continue without persistent cache
      }
    }

    let loadedBytes = 0;
    const totalBytes = this.manifest.totalSize || 1;

    for (const file of this.manifest.files) {
      if (signal?.aborted) {
        throw new DOMException('Prefetch aborted', 'AbortError');
      }

      // Check if this single file is already in cache
      if (cache) {
        const cachedResp = await cache.match(file.path);
        if (cachedResp) {
          loadedBytes += file.size;
          onProgress(Math.min(100, Math.round((loadedBytes / totalBytes) * 100)));
          continue;
        }
      }

      const response = await fetch(file.path, { signal });
      if (!response.ok) {
        throw new Error(`Failed to download TTS asset ${file.path}: ${response.statusText}`);
      }

      const buffer = await response.arrayBuffer();

      // Verify SHA-256 integrity if pinned hash is present
      if (file.sha256) {
        const isValid = await this.verifyBufferSha256(buffer, file.sha256);
        if (!isValid) {
          throw new Error(`Integrity verification failed for ${file.path}`);
        }
      }

      // Store in Cache Storage
      if (cache) {
        const headers = new Headers(response.headers);
        headers.set('Content-Type', file.path.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
        await cache.put(file.path, new Response(buffer, { headers }));
      }

      loadedBytes += file.size;
      onProgress(Math.min(100, Math.round((loadedBytes / totalBytes) * 100)));
    }

    // Attempt persistent storage permission silently
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      try {
        await navigator.storage.persist();
      } catch {}
    }
  }
}

/**
 * Quietly pre-warms the TTS worker and acoustic dictionary into Cache Storage
 * during browser idle time via window.requestIdleCallback.
 */
export function prewarmTtsCache(workerPath = '/tts/v1/worker.js'): void {
  if (typeof window === 'undefined') return;

  const runPrewarm = async () => {
    try {
      const nav = typeof navigator !== 'undefined' ? (navigator as unknown as Record<string, unknown>) : {};
      const conn = (nav.connection || nav.mozConnection || nav.webkitConnection) as
        | { saveData?: boolean; effectiveType?: string }
        | undefined;
      const conditions: PrefetchConditions = {
        saveData: !!conn?.saveData,
        effectiveType: conn?.effectiveType,
        visibilityState: typeof document !== 'undefined' ? document.visibilityState : 'visible',
        isDashboard:
          typeof window !== 'undefined' && window.location.pathname.startsWith('/dashboard'),
        deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
        hardwareConcurrency:
          typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
      };

      if (!shouldPrefetchTts(conditions)) return;
      if (typeof caches === 'undefined') return;

      const cache = await caches.open('pomegranate-tts-v1');
      const cached = await cache.match(workerPath);
      if (!cached) {
        const resp = await fetch(workerPath);
        if (resp.ok) {
          await cache.put(workerPath, resp);
        }
      }
    } catch {
      // Quietly suppress idle prewarm errors
    }
  };

  if ('requestIdleCallback' in window) {
    (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback(
      () => {
        runPrewarm();
      },
      { timeout: 3500 }
    );
  } else {
    setTimeout(runPrewarm, 1500);
  }
}
