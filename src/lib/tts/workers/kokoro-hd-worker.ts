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
  chunkTextForNeuralSynthesis,
  concatPcmChunks,
  configureOrtSingleThreaded,
  loadVerifiedManifestBuffers,
  type NeuralWorkerInboundMessage,
} from './worker-utils';

const SAMPLE_RATE = 24000;
const MAX_KOKORO_TOKENS = 510;

let session: ort.InferenceSession | null = null;
let vocab = new Map<string, number>();
let voices = new Map<string, Float32Array>();
let activeVoice = 'af_heart';
let abortedIds = new Set<string>();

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

  const parts = await Promise.all(
    segments.map(async (seg) => {
      if (seg.isPunct) return seg.text;
      const out = await phonemize(seg.text, lang);
      return out.join(' ');
    })
  );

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
  return ipa.trim();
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

async function synthesizeChunk(chunkText: string, voiceKey: string, userSpeed: number): Promise<Float32Array> {
  if (!session) throw new Error('Kokoro-82M HD session not initialized');
  const voiceData = voices.get(voiceKey);
  if (!voiceData) throw new Error(`Voice embedding missing for ${voiceKey}`);

  const ipa = await phonemizeForKokoro(chunkText, voiceKey);
  const tokens = tokenizeIpa(ipa);
  if (tokens.length <= 2) return new Float32Array(0);

  const inputIds = new ort.Tensor('int64', BigInt64Array.from(tokens.map((t) => BigInt(t))), [1, tokens.length]);
  const maxRef = Math.max(0, Math.floor(voiceData.length / 256) - 1);
  const refIdx = Math.min(Math.max(tokens.length - 2, 0), Math.min(509, maxRef));
  const styleSlice = voiceData.slice(refIdx * 256, (refIdx + 1) * 256);
  const style = new ort.Tensor('float32', styleSlice, [1, 256]);
  const speed = new ort.Tensor('float32', Float32Array.of(Math.max(0.5, Math.min(2.0, userSpeed))), [1]);

  const outputs = await session.run({ input_ids: inputIds, style, speed });
  const audioTensor = outputs.waveform || outputs[session.outputNames[0]];
  return (audioTensor.data as Float32Array).slice();
}

async function handleInit(manifest = KOKORO_HD_MANIFEST): Promise<void> {
  configureOrtSingleThreaded(ort);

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

  self.postMessage({ type: 'progress', percent: 100, phase: 'ready' });
  self.postMessage({ type: 'ready' });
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

    case 'set_voice': {
      activeVoice = resolveVoiceKey(data.voice);
      break;
    }

    case 'abort': {
      abortedIds.add(data.id);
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

      try {
        abortedIds.delete(data.id);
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
          });
          return;
        }

        const pcmParts: Float32Array[] = [];
        for (const c of chunks) {
          if (abortedIds.has(data.id)) {
            abortedIds.delete(data.id);
            self.postMessage({
              type: 'synthesis_error',
              id: data.id,
              message: 'Synthesis aborted',
            });
            return;
          }
          pcmParts.push(await synthesizeChunk(c, voiceKey, speed));
        }

        if (abortedIds.has(data.id)) {
          abortedIds.delete(data.id);
          self.postMessage({
            type: 'synthesis_error',
            id: data.id,
            message: 'Synthesis aborted',
          });
          return;
        }

        const pcm = concatPcmChunks(pcmParts, SAMPLE_RATE, 0.05);
        const durationSec = pcm.length / SAMPLE_RATE;
        const wordTimes = buildWeightedWordTimes(data.text || '', durationSec);

        self.postMessage(
          {
            type: 'synthesis_result',
            id: data.id,
            pcm,
            sampleRate: SAMPLE_RATE,
            wordTimes,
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
      break;
    }

    case 'dispose': {
      abortedIds.clear();
      voices.clear();
      vocab.clear();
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
