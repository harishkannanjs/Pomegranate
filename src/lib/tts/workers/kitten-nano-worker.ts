/**
 * kitten-nano-worker.ts
 * Real on-device KittenTTS Nano v0.8 Web Worker using ONNX Runtime Web (single-thread WASM)
 * + phonemizer (eSpeak NG WASM) + fflate (voices.npz unpacking).
 * Runs completely off the main thread with SHA-256 verified weights from Cache Storage.
 */

import * as ort from 'onnxruntime-web/wasm';
import { phonemize } from 'phonemizer';
import { unzipSync } from 'fflate';
import { KITTEN_NANO_MANIFEST } from '../manifest';
import { buildWeightedWordTimes } from '../voices';
import {
  LruCache,
  SynthesisTaskQueue,
  chunkTextForNeuralSynthesis,
  concatPcmChunks,
  configureOrtExecution,
  loadVerifiedManifestBuffers,
  parseNpyFloat32,
  type NeuralWorkerInboundMessage,
  type SynthesisMetrics,
} from './worker-utils';

const SAMPLE_RATE = 24000;

// Exact KittenML TextCleaner symbol table from kittenml/kittentts_legacy/onnx_model.py
const PAD = '$';
const PUNCTUATION = ';:,.!?¡¿—…"«»"" ';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const LETTERS_IPA =
  "ɑɐɒæɓʙβɔɕçɗɖðʤəɘɚɛɜɝɞɟʄɡɠɢʛɦɧħɥʜɨɪʝɭɬɫɮʟɱɯɰŋɳɲɴøɵɸθœɶʘɹɺɾɻʀʁɽʂʃʈʧʉʊʋⱱʌɣɤʍχʎʏʑʐʒʔʡʕʢǀǁǂǃˈˌːˑʼʴʰʱʲʷˠˤ˞↓↑→↗↘'̩'ᵻ";

const SYMBOL_MAP = new Map<string, number>();
const ALL_SYMBOLS = [PAD, ...Array.from(PUNCTUATION), ...Array.from(LETTERS), ...Array.from(LETTERS_IPA)];
for (let i = 0; i < ALL_SYMBOLS.length; i++) {
  SYMBOL_MAP.set(ALL_SYMBOLS[i], i);
}

interface KittenConfig {
  speed_priors?: Record<string, number>;
  voice_aliases?: Record<string, string>;
}

let session: ort.InferenceSession | null = null;
let voices = new Map<string, { data: Float32Array; rows: number }>();
let speedPriors: Record<string, number> = {};
let voiceAliases: Record<string, string> = {};
let activeVoice = 'expr-voice-2-f';
let warmedUp = false;
const taskQueue = new SynthesisTaskQueue();
const phonemeCache = new LruCache<string, number[]>(500);

function resolveVoiceKey(rawVoice: string | undefined): string {
  const candidate = (rawVoice || activeVoice || 'expr-voice-2-f').trim();
  const stripped = candidate.startsWith('kitten:') ? candidate.slice(7) : candidate;
  const titleCased = stripped.charAt(0).toUpperCase() + stripped.slice(1).toLowerCase();

  if (voices.has(candidate)) return candidate;
  if (voices.has(stripped)) return stripped;
  if (voiceAliases[candidate] && voices.has(voiceAliases[candidate])) return voiceAliases[candidate];
  if (voiceAliases[titleCased] && voices.has(voiceAliases[titleCased])) return voiceAliases[titleCased];
  return voices.has(activeVoice) ? activeVoice : voices.keys().next().value || 'expr-voice-2-f';
}

function basicEnglishTokenize(text: string): string[] {
  return text.match(/\p{L}+|\p{N}+|[^\p{L}\p{N}\s]/gu) || [];
}

function textCleaner(text: string): number[] {
  const ids: number[] = [];
  for (const ch of text) {
    const id = SYMBOL_MAP.get(ch);
    if (id !== undefined) ids.push(id);
  }
  return ids;
}

async function phonemizeToTokens(chunkText: string): Promise<number[]> {
  const cacheKey = chunkText.trim();
  const cached = phonemeCache.get(cacheKey);
  if (cached) return cached;

  const phonemesArr = await phonemize(cacheKey, 'en-us');
  const joinedPhonemes = basicEnglishTokenize(phonemesArr.join(' ')).join(' ');
  const tokens = textCleaner(joinedPhonemes);
  // Match official KittenTTS framing: [0, ...tokens, 10, 0]
  tokens.unshift(0);
  tokens.push(10, 0);

  phonemeCache.set(cacheKey, tokens);
  return tokens;
}

async function synthesizeChunk(
  chunkText: string,
  voiceKey: string,
  userSpeed: number
): Promise<{ pcm: Float32Array; phonemizeMs: number; inferMs: number }> {
  if (!session) throw new Error('KittenTTS Nano session not initialized');
  const voiceData = voices.get(voiceKey);
  if (!voiceData) throw new Error(`Voice embedding missing for ${voiceKey}`);

  const speedPrior = speedPriors[voiceKey] ?? 0.8;
  const finalSpeed = Math.max(0.4, Math.min(2.5, userSpeed * speedPrior));

  const phStart = performance.now();
  const tokens = await phonemizeToTokens(chunkText);
  const phonemizeMs = performance.now() - phStart;

  const inputIds = new ort.Tensor('int64', BigInt64Array.from(tokens.map((t) => BigInt(t))), [1, tokens.length]);
  const refId = Math.min(Math.max(chunkText.length, 0), Math.max(0, voiceData.rows - 1));
  const styleSlice = voiceData.data.subarray(refId * 256, (refId + 1) * 256);
  const style = new ort.Tensor('float32', styleSlice, [1, 256]);
  const speed = new ort.Tensor('float32', Float32Array.of(finalSpeed), [1]);

  const inferStart = performance.now();
  const outputs = await session.run({ input_ids: inputIds, style, speed });
  const inferMs = performance.now() - inferStart;

  const firstOutput = outputs[session.outputNames[0]];
  const raw = firstOutput.data as Float32Array;
  // Match official KittenTTS trim: audio = outputs[0][..., :-5000]
  const pcm = raw.length > 5000 ? raw.slice(0, raw.length - 5000) : raw.slice();
  return { pcm, phonemizeMs, inferMs };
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

async function handleInit(manifest = KITTEN_NANO_MANIFEST): Promise<void> {
  configureOrtExecution(ort);

  const buffers = await loadVerifiedManifestBuffers(manifest, (percent) => {
    self.postMessage({ type: 'progress', percent, phase: 'download' });
  });

  self.postMessage({ type: 'progress', percent: 88, phase: 'init' });

  const configBuf = buffers.get(manifest.files[0].path);
  const voicesBuf = buffers.get(manifest.files[1].path);
  const modelBuf = buffers.get(manifest.files[2].path);

  if (!configBuf || !voicesBuf || !modelBuf) {
    throw new Error('Missing KittenTTS Nano manifest buffers after verification');
  }

  const cfg = JSON.parse(new TextDecoder().decode(configBuf)) as KittenConfig;
  speedPriors = cfg.speed_priors || {};
  voiceAliases = cfg.voice_aliases || {};

  const unzipped = unzipSync(new Uint8Array(voicesBuf));
  const nextVoices = new Map<string, { data: Float32Array; rows: number }>();
  for (const [entryName, bytes] of Object.entries(unzipped)) {
    if (!entryName.endsWith('.npy')) continue;
    const key = entryName.replace(/\.npy$/, '');
    const parsed = parseNpyFloat32(bytes);
    const rows = Math.floor(parsed.data.length / 256);
    nextVoices.set(key, { data: parsed.data, rows });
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
        await handleInit(data.manifest || KITTEN_NANO_MANIFEST);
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
          message: 'KittenTTS Nano worker is not ready',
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
              message: 'KittenTTS Nano worker is not ready',
            });
            return;
          }

          const totalStart = performance.now();
          let totalPhonemizeMs = 0;
          let totalInferMs = 0;

          try {
            const voiceKey = resolveVoiceKey(data.voice);
            const speed = typeof data.speed === 'number' ? data.speed : 1.0;
            const chunks = chunkTextForNeuralSynthesis(data.text || '', 220);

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
