/**
 * worker-utils.ts
 * Shared helper routines for KittenTTS Nano and Kokoro-82M HD Web Workers.
 * Runs single-threaded WASM (numThreads = 1) so GitHub Pages works cleanly
 * without requiring COOP/COEP cross-origin isolation headers.
 */

import type * as OrtModule from 'onnxruntime-web/wasm';
import { TtsCacheManager, type TtsManifest, type TtsAssetFile } from '../cache-manager';

export interface WorkerInitMessage {
  type: 'init';
  manifest?: TtsManifest;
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
}

export interface WorkerAbortMessage {
  type: 'abort';
  id: string;
}

export interface WorkerDisposeMessage {
  type: 'dispose';
}

export type NeuralWorkerInboundMessage =
  | WorkerInitMessage
  | WorkerSetVoiceMessage
  | WorkerSynthesizeMessage
  | WorkerAbortMessage
  | WorkerDisposeMessage;

export function configureOrtSingleThreaded(ort: typeof OrtModule): void {
  // Rely on Vite-bundled same-origin WASM emitted into dist/_astro/ (respects base subpath).
  // Keep numThreads = 1 so GitHub Pages works without COOP/COEP isolation headers.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.simd = true;
  ort.env.wasm.proxy = false;
}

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
  for (const file of manifest.files) {
    let buf = await manager.getCachedAsset(file);
    if (!buf) {
      buf = await fetchAndVerifyDirect(manager, file);
    }
    buffers.set(file.path, buf);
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
