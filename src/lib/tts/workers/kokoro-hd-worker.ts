/**
 * kokoro-hd-worker.ts
 * Opt-in Kokoro-82M v1.0 HD Web Worker (q8f16 ONNX, ~86 MB + 11 verified English voices).
 * NEVER prefetched on page load — instantiated strictly when the user clicks
 * "Download HD Pack (~86 MB)" or already has the pack verified in Cache Storage.
 * Uses onnxruntime-web directly (not kokoro-js) so every single file goes through
 * Pomegranate's SHA-256 TtsCacheManager integrity check.
 */

import * as ort from 'onnxruntime-web/wasm';
import { phonemize } from 'phonemizer';
import { KOKORO_HD_BASE, KOKORO_HD_MANIFEST, KOKORO_HD_MODEL_FILE } from '../manifest';
import { buildWeightedWordTimes } from '../voices';
import {
  LruCache,
  SynthesisTaskQueue,
  chunkTextForNeuralSynthesis,
  concatPcmChunks,
  configureOrtExecution,
  loadVerifiedManifestBuffers,
  type NeuralWorkerInboundMessage,
  type SynthesisMetrics,
} from './worker-utils';

const SAMPLE_RATE = 24000;
const MAX_KOKORO_TOKENS = 510;

let session: ort.InferenceSession | null = null;
let vocab = new Map<string, number>();
let voices = new Map<string, Float32Array>();
let activeVoice = 'af_heart';
let warmedUp = false;
const taskQueue = new SynthesisTaskQueue();
const phonemeCache = new LruCache<string, string>(500);

function resolveVoiceKey(rawVoice: string | undefined): string {
  const candidate = (rawVoice || activeVoice || 'af_heart').trim();
  const stripped = candidate.startsWith('kokoro:') ? candidate.slice(7) : candidate;
  if (voices.has(stripped)) return stripped;
  if (voices.has(candidate)) return candidate;
  return voices.has(activeVoice) ? activeVoice : voices.keys().next().value || 'af_heart';
}

function normalizeForKokoro(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\(/g, '«')
    .replace(/\)/g, '»')
    .replace(/[^\S \n]/g, ' ')
    .replace(/  +/g, ' ')
    .trim();
}

const PUNCT_SPLIT_REGEX = /(\s*[;:,.!?¡¿—…"«»“”(){}[\]]+\s*)+/g;

async function phonemizeForKokoro(text: string, voiceKey: string): Promise<string> {
  const cleaned = normalizeForKokoro(text);
  const lang = voiceKey.startsWith('b') ? 'en' : 'en-us';
  const cacheKey = `${lang}::${cleaned}`;
  const cached = phonemeCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const segments: Array<{ isPunct: boolean; text: string }> = [];
  let cursor = 0;

  for (const m of cleaned.matchAll(PUNCT_SPLIT_REGEX)) {
    const idx = m.index ?? 0;
    if (cursor < idx) {
      segments.push({ isPunct: false, text: cleaned.slice(cursor, idx) });
    }
    if (m[0].length > 0) {
      segments.push({ isPunct: true, text: m[0] });
    }
    cursor = idx + m[0].length;
  }
  if (cursor < cleaned.length) {
    segments.push({ isPunct: false, text: cleaned.slice(cursor) });
  }

  // Run sequentially (single-thread Emscripten eSpeak NG) and reuse cached segments
  const parts: string[] = [];
  for (const seg of segments) {
    if (seg.isPunct) {
      parts.push(seg.text);
      continue;
    }
    const segKey = `seg::${lang}::${seg.text}`;
    let segIpa = phonemeCache.get(segKey);
    if (segIpa === undefined) {
      const out = await phonemize(seg.text, lang);
      segIpa = out.join(' ');
      phonemeCache.set(segKey, segIpa);
    }
    parts.push(segIpa);
  }

  let ipa = parts
    .join('')
    .replace(/kəkˈoːɹoʊ/g, 'kˈoʊkəɹoʊ')
    .replace(/kəkˈɔːɹəʊ/g, 'kˈəʊkəɹəʊ')
    .replace(/ʲ/g, 'j')
    .replace(/r/g, 'ɹ')
    .replace(/x/g, 'k')
    .replace(/ɬ/g, 'l')
    .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ')
    .replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, 'z');

  if (!voiceKey.startsWith('b')) {
    ipa = ipa.replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di');
  }
  const result = ipa.trim();
  phonemeCache.set(cacheKey, result);
  return result;
}

function tokenizeIpa(ipa: string): number[] {
  const ids: number[] = [];
  for (const ch of ipa) {
    const id = vocab.get(ch);
    if (id !== undefined) {
      ids.push(id);
      if (ids.length >= MAX_KOKORO_TOKENS) break;
    }
  }
  return [0, ...ids, 0];
}

async function synthesizeChunk(
  chunkText: string,
  voiceKey: string,
  userSpeed: number
): Promise<{ pcm: Float32Array; phonemizeMs: number; inferMs: number }> {
  if (!session) throw new Error('Kokoro-82M HD session not initialized');
  const voiceData = voices.get(voiceKey);
  if (!voiceData) throw new Error(`Voice embedding missing for ${voiceKey}`);

  const phStart = performance.now();
  const ipa = await phonemizeForKokoro(chunkText, voiceKey);
  const phonemizeMs = performance.now() - phStart;

  const tokens = tokenizeIpa(ipa);
  if (tokens.length <= 2) {
    return { pcm: new Float32Array(0), phonemizeMs, inferMs: 0 };
  }

  const inputIds = new ort.Tensor('int64', BigInt64Array.from(tokens.map((t) => BigInt(t))), [1, tokens.length]);
  const maxRef = Math.max(0, Math.floor(voiceData.length / 256) - 1);
  const refIdx = Math.min(Math.max(tokens.length - 2, 0), Math.min(509, maxRef));
  const styleSlice = voiceData.subarray(refIdx * 256, (refIdx + 1) * 256);
  const style = new ort.Tensor('float32', styleSlice, [1, 256]);
  const speed = new ort.Tensor('float32', Float32Array.of(Math.max(0.5, Math.min(2.0, userSpeed))), [1]);

  const inferStart = performance.now();
  const outputs = await session.run({ input_ids: inputIds, style, speed });
  const inferMs = performance.now() - inferStart;

  const audioTensor = outputs.waveform || outputs[session.outputNames[0]];
  return { pcm: (audioTensor.data as Float32Array).slice(), phonemizeMs, inferMs };
}

async function runWarmup(): Promise<void> {
  if (warmedUp || !session || voices.size === 0) return;
  try {
    const warmVoice = resolveVoiceKey(activeVoice);
    await synthesizeChunk('hi', warmVoice, 1.0);
    warmedUp = true;
  } catch {
    // Non-fatal: session remains usable even if warmup hits a transient issue
  }
}

async function handleInit(manifest = KOKORO_HD_MANIFEST): Promise<void> {
  configureOrtExecution(ort);

  const buffers = await loadVerifiedManifestBuffers(manifest, (percent) => {
    self.postMessage({ type: 'progress', percent, phase: 'download' });
  });

  self.postMessage({ type: 'progress', percent: 88, phase: 'init' });

  const tokenizerBuf = buffers.get(`${KOKORO_HD_BASE}/tokenizer.json`);
  const modelBuf = buffers.get(KOKORO_HD_MODEL_FILE.path);

  if (!tokenizerBuf || !modelBuf) {
    throw new Error('Missing Kokoro-82M HD tokenizer or model buffer after verification');
  }

  const tokenizerJson = JSON.parse(new TextDecoder().decode(tokenizerBuf)) as {
    model?: { vocab?: Record<string, number> };
  };
  const nextVocab = new Map<string, number>();
  for (const [k, v] of Object.entries(tokenizerJson.model?.vocab || {})) {
    nextVocab.set(k, v);
  }
  vocab = nextVocab;

  const nextVoices = new Map<string, Float32Array>();
  for (const [pathKey, buf] of buffers.entries()) {
    const match = pathKey.match(/\/voices\/([^/]+)\.bin$/);
    if (!match) continue;
    nextVoices.set(match[1], new Float32Array(buf));
  }
  voices = nextVoices;

  self.postMessage({ type: 'progress', percent: 94, phase: 'init' });

  session = await ort.InferenceSession.create(modelBuf, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });

  // Warm up eSpeak-NG WASM FS + ORT memory arena before reporting ready
  self.postMessage({ type: 'progress', percent: 97, phase: 'warmup' });
  await runWarmup();

  self.postMessage({ type: 'progress', percent: 100, phase: 'ready' });
  self.postMessage({ type: 'ready' });
}

function postAborted(id: string): void {
  self.postMessage({
    type: 'synthesis_error',
    id,
    code: 'ABORTED',
    message: 'Synthesis aborted',
  });
}

self.addEventListener('message', async (e: MessageEvent<NeuralWorkerInboundMessage>) => {
  const data = e.data;
  if (!data || typeof data !== 'object') return;

  switch (data.type) {
    case 'init': {
      try {
        await handleInit(data.manifest || KOKORO_HD_MANIFEST);
      } catch (err) {
        self.postMessage({
          type: 'error',
          message: err instanceof Error ? err.message : String(err),
        });
      }
      break;
    }

    case 'warmup': {
      taskQueue.enqueue({
        id: '__warmup__',
        priority: 'normal',
        run: async () => {
          await runWarmup();
        },
      });
      break;
    }

    case 'set_voice': {
      activeVoice = resolveVoiceKey(data.voice);
      break;
    }

    case 'abort': {
      taskQueue.abort(data.id);
      break;
    }

    case 'cancel_all': {
      taskQueue.cancelPending({ belowPriority: data.belowPriority });
      break;
    }

    case 'synthesize': {
      if (!session) {
        self.postMessage({
          type: 'synthesis_error',
          id: data.id,
          message: 'Kokoro-82M HD worker is not ready',
        });
        return;
      }

      const priority = data.priority === 'high' ? 'high' : 'normal';
      taskQueue.enqueue({
        id: data.id,
        priority,
        onAborted: () => postAborted(data.id),
        run: async (isAborted) => {
          if (!session) {
            self.postMessage({
              type: 'synthesis_error',
              id: data.id,
              message: 'Kokoro-82M HD worker is not ready',
            });
            return;
          }

          const totalStart = performance.now();
          let totalPhonemizeMs = 0;
          let totalInferMs = 0;

          try {
            const voiceKey = resolveVoiceKey(data.voice);
            const speed = typeof data.speed === 'number' ? data.speed : 1.0;
            const chunks = chunkTextForNeuralSynthesis(data.text || '', 260);

            if (chunks.length === 0) {
              self.postMessage({
                type: 'synthesis_result',
                id: data.id,
                pcm: new Float32Array(0),
                sampleRate: SAMPLE_RATE,
                wordTimes: [],
                metrics: { phonemizeMs: 0, inferMs: 0, totalMs: 0, audioSec: 0, rtf: 0 } satisfies SynthesisMetrics,
              });
              return;
            }

            const pcmParts: Float32Array[] = [];
            for (const c of chunks) {
              if (isAborted()) {
                postAborted(data.id);
                return;
              }
              const res = await synthesizeChunk(c, voiceKey, speed);
              totalPhonemizeMs += res.phonemizeMs;
              totalInferMs += res.inferMs;
              pcmParts.push(res.pcm);
            }

            if (isAborted()) {
              postAborted(data.id);
              return;
            }

            const pcm = concatPcmChunks(pcmParts, SAMPLE_RATE, 0.05);
            const audioSec = pcm.length / SAMPLE_RATE;
            const totalMs = performance.now() - totalStart;
            const rtf = audioSec > 0 ? totalMs / 1000 / audioSec : 0;
            const wordTimes = buildWeightedWordTimes(data.text || '', audioSec);

            const metrics: SynthesisMetrics = {
              phonemizeMs: Math.round(totalPhonemizeMs),
              inferMs: Math.round(totalInferMs),
              totalMs: Math.round(totalMs),
              audioSec,
              rtf: Number(rtf.toFixed(2)),
            };

            self.postMessage(
              {
                type: 'synthesis_result',
                id: data.id,
                pcm,
                sampleRate: SAMPLE_RATE,
                wordTimes,
                metrics,
              },
              { transfer: [pcm.buffer] }
            );
          } catch (err) {
            self.postMessage({
              type: 'synthesis_error',
              id: data.id,
              message: err instanceof Error ? err.message : String(err),
            });
          }
        },
      });
      break;
    }

    case 'dispose': {
      taskQueue.clear();
      phonemeCache.clear();
      voices.clear();
      vocab.clear();
      warmedUp = false;
      if (session) {
        try {
          await session.release();
        } catch {}
        session = null;
      }
      break;
    }
  }
});
