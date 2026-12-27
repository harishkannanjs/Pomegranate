/**
 * worker-utils.ts
 * Shared helper routines for KittenTTS Nano and Kokoro-82M HD Web Workers.
 * Runs single-threaded WASM (numThreads = 1) so GitHub Pages works cleanly
 * without requiring COOP/COEP cross-origin isolation headers.
 */

import type * as OrtModule from 'onnxruntime-web/wasm';
import { TtsCacheManager, type TtsManifest, type TtsAssetFile } from '../cache-manager';

export type SynthesisPriority = 'high' | 'normal';

export interface WorkerInitMessage {
  type: 'init';
  manifest?: TtsManifest;
}

export interface WorkerWarmupMessage {
  type: 'warmup';
}

export interface WorkerSetVoiceMessage {
  type: 'set_voice';
  voice: string;
}

export interface WorkerSynthesizeMessage {
  type: 'synthesize';
  id: string;
  text: string;
  lang: string;
  voice?: string;
  speed?: number;
  priority?: SynthesisPriority;
}

export interface WorkerAbortMessage {
  type: 'abort';
  id: string;
}

export interface WorkerCancelAllMessage {
  type: 'cancel_all';
  belowPriority?: 'high';
}

export interface WorkerDisposeMessage {
  type: 'dispose';
}

export type NeuralWorkerInboundMessage =
  | WorkerInitMessage
  | WorkerWarmupMessage
  | WorkerSetVoiceMessage
  | WorkerSynthesizeMessage
  | WorkerAbortMessage
  | WorkerCancelAllMessage
  | WorkerDisposeMessage;

export interface SynthesisMetrics {
  phonemizeMs: number;
  inferMs: number;
  totalMs: number;
  audioSec: number;
  rtf: number;
}

export interface QueuedSynthesisTask {
  id: string;
  priority: SynthesisPriority;
  run: (isAborted: () => boolean) => Promise<void>;
  onAborted?: () => void;
}

/**
 * Bounded LRU cache used inside neural workers to eliminate redundant
 * eSpeak-NG phonemization calls for repeated clauses, headings, and previews.
 */
export class LruCache<K, V> {
  private readonly maxSize: number;
  private readonly map = new Map<K, V>();

  constructor(maxSize = 500) {
    this.maxSize = Math.max(1, maxSize);
  }

  public get(key: K): V | undefined {
    const val = this.map.get(key);
    if (val === undefined) return undefined;
    // Refresh recency
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  public set(key: K, value: V): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxSize) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, value);
  }

  public get size(): number {
    return this.map.size;
  }

  public clear(): void {
    this.map.clear();
  }
}

/**
 * Single-flight priority task queue for ONNX Runtime Web workers.
 * - Guarantees ort.InferenceSession.run() is never entered concurrently.
 * - Runs 'high' priority tasks (previews, active playback clause) before 'normal' lookahead.
 * - Fixes early-abort races: abort(id) records a bounded tombstone checked BEFORE run(),
 *   never deleted prematurely before inspection, and removes queued tasks immediately.
 */
export class SynthesisTaskQueue {
  private highQueue: QueuedSynthesisTask[] = [];
  private normalQueue: QueuedSynthesisTask[] = [];
  private running = false;
  private activeId: string | null = null;
  private abortedIds = new Set<string>();
  private static readonly MAX_ABORTED_HISTORY = 128;

  public enqueue(task: QueuedSynthesisTask): void {
    if (this.abortedIds.has(task.id)) {
      this.abortedIds.delete(task.id);
      task.onAborted?.();
      return;
    }
    if (task.priority === 'high') {
      this.highQueue.push(task);
    } else {
      this.normalQueue.push(task);
    }
    void this.drain();
  }

  public abort(id: string): boolean {
    this.recordAbort(id);
    return this.removeQueuedById(id);
  }

  public isAborted(id: string): boolean {
    return this.abortedIds.has(id);
  }

  public consumeAbort(id: string): boolean {
    if (this.abortedIds.has(id)) {
      this.abortedIds.delete(id);
      return true;
    }
    return false;
  }

  public cancelPending(opts: { belowPriority?: 'high' } = {}): QueuedSynthesisTask[] {
    const cancelled: QueuedSynthesisTask[] = [];
    if (opts.belowPriority !== 'high') {
      cancelled.push(...this.highQueue.splice(0));
    }
    cancelled.push(...this.normalQueue.splice(0));
    for (const task of cancelled) {
      this.recordAbort(task.id);
      task.onAborted?.();
    }
    if (this.activeId && opts.belowPriority !== 'high') {
      this.recordAbort(this.activeId);
    }
    return cancelled;
  }

  public getPendingCount(): number {
    return this.highQueue.length + this.normalQueue.length;
  }

  public isBusy(): boolean {
    return this.running;
  }

  public clear(): void {
    this.cancelPending();
    this.abortedIds.clear();
    this.activeId = null;
  }

  private recordAbort(id: string): void {
    if (!id) return;
    if (this.abortedIds.size >= SynthesisTaskQueue.MAX_ABORTED_HISTORY) {
      const oldest = this.abortedIds.values().next().value;
      if (oldest !== undefined) {
        this.abortedIds.delete(oldest);
      }
    }
    this.abortedIds.add(id);
  }

  private removeQueuedById(id: string): boolean {
    let removed = false;
    const filterList = (list: QueuedSynthesisTask[]) => {
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].id === id) {
          const [item] = list.splice(i, 1);
          item.onAborted?.();
          removed = true;
        }
      }
    };
    filterList(this.highQueue);
    filterList(this.normalQueue);
    return removed;
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.highQueue.length > 0 || this.normalQueue.length > 0) {
        const next = this.highQueue.shift() || this.normalQueue.shift();
        if (!next) continue;

        if (this.consumeAbort(next.id)) {
          next.onAborted?.();
          continue;
        }

        this.activeId = next.id;
        try {
          await next.run(() => this.abortedIds.has(next.id));
        } finally {
          this.abortedIds.delete(next.id);
          if (this.activeId === next.id) {
            this.activeId = null;
          }
        }
      }
    } finally {
      this.running = false;
      this.activeId = null;
    }
  }
}

/**
 * Configures ONNX Runtime Web WASM execution safely:
 * - Automatically enables bounded multi-threading (1..4) when crossOriginIsolated === true.
 * - Falls back seamlessly to numThreads = 1 on static hosts without COOP/COEP (e.g. GitHub Pages).
 */
export function configureOrtExecution(ort: typeof OrtModule): void {
  const isIsolated = Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated);
  const hwThreads =
    typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? navigator.hardwareConcurrency
      : 2;
  // Rely on Vite-bundled same-origin WASM emitted into dist/_astro/ (respects base subpath).
  ort.env.wasm.numThreads = isIsolated ? Math.min(4, Math.max(1, hwThreads - 1)) : 1;
  ort.env.wasm.simd = true;
  ort.env.wasm.proxy = false;
}

/** Backward-compatible alias for configureOrtExecution. */
export const configureOrtSingleThreaded = configureOrtExecution;

/**
 * Splits long text into natural synthesis chunks under maxChars to prevent
 * ONNX sequence-length overflow (Kokoro caps at 510 phoneme tokens; KittenTTS style table has 400 rows).
 */
export function chunkTextForNeuralSynthesis(text: string, maxChars = 220): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const sentences = normalized.split(/(?<=[.!?])\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current = '';

  const pushOversized = (segment: string) => {
    const words = segment.split(/\s+/).filter(Boolean);
    let buf = '';
    for (const w of words) {
      if (!buf) {
        buf = w;
      } else if (buf.length + 1 + w.length <= maxChars) {
        buf += ` ${w}`;
      } else {
        chunks.push(buf);
        buf = w;
      }
    }
    if (buf) chunks.push(buf);
  };

  for (const s of sentences) {
    if (s.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      pushOversized(s);
    } else if (!current) {
      current = s;
    } else if (current.length + 1 + s.length <= maxChars) {
      current += ` ${s}`;
    } else {
      chunks.push(current);
      current = s;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Concatenates multiple Float32Array audio chunks with a brief natural silence gap.
 */
export function concatPcmChunks(chunks: Float32Array[], sampleRate = 24000, gapSec = 0.06): Float32Array {
  if (chunks.length === 0) return new Float32Array(0);
  if (chunks.length === 1) return chunks[0];

  const gapSamples = Math.floor(gapSec * sampleRate);
  let total = 0;
  for (let i = 0; i < chunks.length; i++) {
    total += chunks[i].length;
    if (i < chunks.length - 1) total += gapSamples;
  }

  const out = new Float32Array(total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], offset);
    offset += chunks[i].length + gapSamples;
  }
  return out;
}

/**
 * Ensures all manifest assets are downloaded, SHA-256 verified, and cached in Cache Storage,
 * then returns each asset's ArrayBuffer by matching suffix.
 */
export async function loadVerifiedManifestBuffers(
  manifest: TtsManifest,
  onProgress: (percent: number) => void
): Promise<Map<string, ArrayBuffer>> {
  const manager = new TtsCacheManager(manifest);
  await manager.prefetch((pct) => {
    // Reserve 0..85% for download/cache verification and 85..100% for WASM session init
    onProgress(Math.min(85, Math.round(pct * 0.85)));
  });

  const buffers = new Map<string, ArrayBuffer>();
  const SMALL_ASSET_THRESHOLD = 8 * 1024 * 1024;
  const smallFiles = manifest.files.filter((f) => f.size <= SMALL_ASSET_THRESHOLD);
  const largeFiles = manifest.files.filter((f) => f.size > SMALL_ASSET_THRESHOLD);

  const loadOne = async (file: TtsAssetFile): Promise<[string, ArrayBuffer]> => {
    let buf = await manager.getCachedAsset(file);
    if (!buf) {
      buf = await fetchAndVerifyDirect(manager, file);
    }
    return [file.path, buf];
  };

  const smallEntries = await Promise.all(smallFiles.map(loadOne));
  for (const [key, buf] of smallEntries) {
    buffers.set(key, buf);
  }
  for (const file of largeFiles) {
    const [key, buf] = await loadOne(file);
    buffers.set(key, buf);
  }
  return buffers;
}

async function fetchAndVerifyDirect(manager: TtsCacheManager, file: TtsAssetFile): Promise<ArrayBuffer> {
  const key = file.url || file.path;
  const resp = await fetch(key, { credentials: 'omit', mode: 'cors' });
  if (!resp.ok) {
    throw new Error(`Failed to fetch verified TTS asset ${key}: ${resp.status}`);
  }
  const buf = await resp.arrayBuffer();
  if (file.sha256) {
    const ok = await manager.verifyBufferSha256(buf, file.sha256);
    if (!ok) {
      throw new Error(`SHA-256 mismatch for ${key}`);
    }
  }
  return buf;
}

/**
 * Lightweight NumPy .npy (v1.0/v2.0) parser for little-endian float32 arrays inside voices.npz.
 */
export function parseNpyFloat32(bytes: Uint8Array): { data: Float32Array; shape: number[] } {
  // Magic header: \x93NUMPY
  if (bytes.byteLength < 10 || bytes[0] !== 0x93 || bytes[1] !== 0x4e) {
    throw new Error('Invalid .npy header in voices.npz');
  }
  const major = bytes[6];
  let headerLen: number;
  let dataOffset: number;
  if (major === 1) {
    headerLen = bytes[8] | (bytes[9] << 8);
    dataOffset = 10 + headerLen;
  } else {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    headerLen = dv.getUint32(8, true);
    dataOffset = 12 + headerLen;
  }

  const headerText = new TextDecoder().decode(bytes.subarray(major === 1 ? 10 : 12, dataOffset));
  const shapeMatch = headerText.match(/'shape':\s*\(([^)]*)\)/);
  const shape = shapeMatch
    ? shapeMatch[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => parseInt(s, 10))
    : [];

  const byteLen = bytes.byteLength - dataOffset;
  const alignedCopy = new Uint8Array(byteLen);
  alignedCopy.set(bytes.subarray(dataOffset));
  return {
    data: new Float32Array(alignedCopy.buffer),
    shape,
  };
}
