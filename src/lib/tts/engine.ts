/**
 * engine.ts
 * Standard SpeechEngine interface and implementations:
 * 1. NeuralSpeechEngine: Offloads KittenTTS Nano v0.8 or opt-in Kokoro-82M HD ONNX inference
 *    to dedicated ES module Web Workers with SHA-256 Cache Storage verification.
 * 2. SystemFallbackSpeechEngine: Zero-download browser voice fallback (window.speechSynthesis),
 *    deduplicated and resolved strictly via src/lib/tts/voices.ts.
 */

import { KITTEN_NANO_MANIFEST, KOKORO_HD_MANIFEST, type TtsManifest } from './manifest';
import { resolveSystemVoice, type VoiceEngineId } from './voices';
import type { SynthesisMetrics, SynthesisPriority } from './workers/worker-utils';

export type { SynthesisMetrics, SynthesisPriority };

export interface SpeechSynthesisResult {
  pcm: Float32Array;
  sampleRate: number;
  wordTimes?: Array<{ i: number; start: number; end: number }>;
  metrics?: SynthesisMetrics;
}

export interface LiveSpeechOptions {
  rate?: number;
  pitch?: number;
  lang?: string;
  voice?: string;
  onStart?: () => void;
  onWord?: (charIndex: number, wordIndex: number) => void;
  onEnd?: () => void;
  onError?: (err: unknown) => void;
  signal?: AbortSignal;
}

export interface PrepareProgressDetail {
  percent: number;
  phase?: 'download' | 'init' | 'warmup' | 'ready';
}

export interface SpeechEngine {
  readonly id: VoiceEngineId;
  support(): Promise<{ ok: boolean; reason?: string }>;
  prepare(
    onProgress: (p: number, detail?: PrepareProgressDetail) => void,
    signal?: AbortSignal
  ): Promise<void>;
  synthesize(
    chunk: {
      id: string;
      text: string;
      lang: string;
      voice?: string;
      speed?: number;
      priority?: SynthesisPriority;
    },
    signal: AbortSignal
  ): Promise<SpeechSynthesisResult>;
  setVoice?(voice: string): void;
  cancelPending?(opts?: { belowPriority?: 'high' }): void;
  speak?(text: string, options?: LiveSpeechOptions): void;
  pause?(): void;
  resume?(): void;
  cancel?(): void;
  dispose(): void;
}

/**
 * System fallback voice ("Browser Voices").
 * The single, isolated location in Pomegranate permitted to interact with window.speechSynthesis.
 */
export class SystemFallbackSpeechEngine implements SpeechEngine {
  public readonly id = 'system' as const;
  private boundarySupported: boolean | null = null;
  private activeUtterance: SpeechSynthesisUtterance | null = null;
  private activeWordTimer: number | null = null;
  private pendingSpeakTimer: number | null = null;
  private speakGeneration = 0;
  private currentVoice = '';

  public setVoice(voice: string): void {
    this.currentVoice = voice;
  }

  public getVoice(): string {
    return this.currentVoice;
  }

  public isBoundarySupported(): boolean | null {
    return this.boundarySupported;
  }

  public getActiveUtterance(): SpeechSynthesisUtterance | null {
    return this.activeUtterance;
  }

  public cancel(): void {
    this.speakGeneration++;
    const clearTimerFn =
      typeof window !== 'undefined' && typeof window.clearTimeout === 'function'
        ? window.clearTimeout
        : clearTimeout;
    const clearIntFn =
      typeof window !== 'undefined' && typeof window.clearInterval === 'function'
        ? window.clearInterval
        : clearInterval;

    if (this.pendingSpeakTimer) {
      clearTimerFn(this.pendingSpeakTimer);
      this.pendingSpeakTimer = null;
    }
    if (this.activeWordTimer) {
      clearTimerFn(this.activeWordTimer);
      clearIntFn(this.activeWordTimer);
      this.activeWordTimer = null;
    }
    if (typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined') {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    this.activeUtterance = null;
  }

  public async support(): Promise<{ ok: boolean; reason?: string }> {
    if (
      typeof window === 'undefined' ||
      typeof window.speechSynthesis === 'undefined' ||
      typeof SpeechSynthesisUtterance === 'undefined'
    ) {
      return { ok: false, reason: 'window.speechSynthesis is unavailable in this environment' };
    }
    return { ok: true };
  }

  public async prepare(onProgress: (p: number, detail?: PrepareProgressDetail) => void): Promise<void> {
    onProgress(100, { percent: 100, phase: 'ready' });
  }

  public chunkForUtterance(text: string, maxLen = 180): string[] {
    const trimmed = text.trim();
    if (trimmed.length <= maxLen) return [trimmed];

    const words = trimmed.split(/\s+/);
    const chunks: string[] = [];
    let currentChunk = '';

    for (const w of words) {
      if (!currentChunk) {
        currentChunk = w;
      } else if (currentChunk.length + 1 + w.length <= maxLen) {
        currentChunk += ' ' + w;
      } else {
        chunks.push(currentChunk);
        currentChunk = w;
      }
    }
    if (currentChunk) {
      chunks.push(currentChunk);
    }
    return chunks;
  }

  public async synthesize(
    chunk: { id: string; text: string; lang: string; voice?: string },
    signal: AbortSignal
  ): Promise<SpeechSynthesisResult> {
    const supportCheck = await this.support();
    if (!supportCheck.ok) {
      throw new Error(`System voice unsupported: ${supportCheck.reason}`);
    }

    if (signal.aborted) {
      throw new DOMException('Speech synthesis aborted', 'AbortError');
    }

    return new Promise<SpeechSynthesisResult>((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(chunk.text);
      const voices = this.getSafeVoices();
      const chosen = resolveSystemVoice(chunk.voice || this.currentVoice, voices);
      if (chosen) {
        utterance.voice = chosen;
        utterance.lang = chosen.lang || chunk.lang || 'en-US';
      } else {
        utterance.lang = chunk.lang || 'en-US';
      }

      const wordTimes: Array<{ i: number; start: number; end: number }> = [];
      let startTime = 0;
      let wordIndex = 0;

      utterance.onstart = () => {
        startTime = performance.now();
      };

      utterance.onboundary = (e) => {
        if (e.name === 'word') {
          this.boundarySupported = true;
          const wordOffsetSec = (performance.now() - startTime) / 1000;
          wordTimes.push({
            i: wordIndex++,
            start: wordOffsetSec,
            end: wordOffsetSec + 0.25,
          });
        }
      };

      utterance.onend = () => {
        const durationSec = Math.max(0.5, (performance.now() - startTime) / 1000);
        const sampleRate = 24000;
        const pcm = new Float32Array(Math.floor(durationSec * sampleRate));

        resolve({
          pcm,
          sampleRate,
          wordTimes: wordTimes.length > 0 ? wordTimes : undefined,
        });
      };

      utterance.onerror = (e) => {
        if (e.error === 'canceled' || e.error === 'interrupted') {
          reject(new DOMException('Speech synthesis aborted', 'AbortError'));
        } else {
          reject(new Error(`System speech synthesis error: ${e.error}`));
        }
      };

      const onAbort = () => {
        window.speechSynthesis.cancel();
        reject(new DOMException('Speech synthesis aborted', 'AbortError'));
      };

      signal.addEventListener('abort', onAbort, { once: true });
      window.speechSynthesis.speak(utterance);
    });
  }

  private getSafeVoices(): SpeechSynthesisVoice[] {
    try {
      const list = window.speechSynthesis.getVoices();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  public speak(text: string, options: LiveSpeechOptions = {}): void {
    if (
      typeof window === 'undefined' ||
      typeof window.speechSynthesis === 'undefined' ||
      typeof SpeechSynthesisUtterance === 'undefined'
    ) {
      options.onError?.(new Error('window.speechSynthesis is unavailable'));
      return;
    }

    const trimmed = text.trim();
    if (!trimmed) {
      options.onEnd?.();
      return;
    }

    const setTimerFn =
      typeof window !== 'undefined' && typeof window.setTimeout === 'function'
        ? window.setTimeout
        : setTimeout;
    const clearTimerFn =
      typeof window !== 'undefined' && typeof window.clearTimeout === 'function'
        ? window.clearTimeout
        : clearTimeout;
    const clearIntFn =
      typeof window !== 'undefined' && typeof window.clearInterval === 'function'
        ? window.clearInterval
        : clearInterval;

    const wasBusy = Boolean(
      window.speechSynthesis.speaking || window.speechSynthesis.pending || this.activeUtterance
    );

    this.cancel();
    const gen = ++this.speakGeneration;

    const chunks = this.chunkForUtterance(trimmed, 180);

    // Resolve strictly by voiceURI / unified registry — never silently distort pitch
    const voices = this.getSafeVoices();
    const preferredVoice = resolveSystemVoice(options.voice || this.currentVoice, voices);
    const targetPitch = options.pitch ?? 1.0;
    const targetLang = options.lang || preferredVoice?.lang || 'en-US';

    if (options.signal) {
      options.signal.addEventListener(
        'abort',
        () => {
          if (this.speakGeneration === gen) {
            this.cancel();
          }
        },
        { once: true }
      );
    }

    const speakChunkAt = (chunkIdx: number, baseWordOffset: number) => {
      if (this.speakGeneration !== gen || options.signal?.aborted) return;

      if (chunkIdx >= chunks.length) {
        this.activeUtterance = null;
        options.onEnd?.();
        return;
      }

      const chunkText = chunks[chunkIdx];
      const utterance = new SpeechSynthesisUtterance(chunkText);
      this.activeUtterance = utterance;

      utterance.lang = targetLang;
      utterance.rate = options.rate || 1.0;
      utterance.pitch = targetPitch;
      if (preferredVoice) {
        utterance.voice = preferredVoice;
      }

      const wordIntervals: Array<{ start: number; end: number }> = [];
      const wordRegex = /\S+/g;
      let m: RegExpExecArray | null;
      while ((m = wordRegex.exec(chunkText)) !== null) {
        wordIntervals.push({ start: m.index, end: m.index + m[0].length });
      }

      const estimateWordMs = (word: string, rate: number): number => {
        const cleanLen = word.replace(/[^a-zA-Z0-9]/g, '').length;
        const pauseMs = /[,;:]$/.test(word) ? 140 : /[.!?—]$/.test(word) ? 230 : 0;
        return Math.max(
          115,
          Math.min(850, Math.round((75 + cleanLen * 50 + pauseMs) / Math.max(0.5, rate)))
        );
      };

      const clearWordFallback = () => {
        if (this.activeWordTimer) {
          clearTimerFn(this.activeWordTimer);
          clearIntFn(this.activeWordTimer);
          this.activeWordTimer = null;
        }
      };

      let wordCount = 0;
      let boundaryFired = false;
      utterance.onstart = () => {
        if (this.speakGeneration !== gen) return;
        if (chunkIdx === 0) {
          options.onStart?.();
        }
        clearWordFallback();

        let estIdx = 0;
        const scheduleNextWord = () => {
          if (this.speakGeneration !== gen || boundaryFired || estIdx >= wordIntervals.length) return;
          options.onWord?.(wordIntervals[estIdx].start, baseWordOffset + estIdx);
          const interval = wordIntervals[estIdx];
          const wordStr = chunkText.slice(interval.start, interval.end);
          estIdx++;
          if (estIdx < wordIntervals.length) {
            const delay = estimateWordMs(wordStr, options.rate || 1.0);
            this.activeWordTimer = setTimerFn(scheduleNextWord, delay) as unknown as number;
          }
        };

        if (wordIntervals.length > 0) {
          const firstDelay = Math.max(40, Math.round(70 / Math.max(0.5, options.rate || 1.0)));
          this.activeWordTimer = setTimerFn(scheduleNextWord, firstDelay) as unknown as number;
        }
      };

      utterance.onboundary = (e) => {
        if (this.speakGeneration !== gen) return;
        if (e.name && e.name !== 'word') return;
        boundaryFired = true;
        clearWordFallback();
        this.boundarySupported = true;
        let calculatedIdx = wordCount++;
        if (typeof e.charIndex === 'number' && e.charIndex >= 0 && wordIntervals.length > 0) {
          for (let i = 0; i < wordIntervals.length; i++) {
            const cur = wordIntervals[i];
            const next = wordIntervals[i + 1];
            if (e.charIndex >= cur.start && (!next || e.charIndex < next.start)) {
              calculatedIdx = i;
              break;
            }
          }
        }
        options.onWord?.(e.charIndex, baseWordOffset + calculatedIdx);
      };

      utterance.onend = () => {
        if (this.speakGeneration !== gen) return;
        this.activeUtterance = null;
        clearWordFallback();
        speakChunkAt(chunkIdx + 1, baseWordOffset + wordIntervals.length);
      };

      utterance.onerror = (e) => {
        if (this.speakGeneration !== gen) return;
        clearWordFallback();
        if (e.error === 'canceled' || e.error === 'interrupted') {
          return;
        }
        options.onError?.(new Error(`System speech synthesis error: ${e.error}`));
      };

      window.speechSynthesis.speak(utterance);
    };

    if (wasBusy) {
      this.pendingSpeakTimer = setTimerFn(() => {
        this.pendingSpeakTimer = null;
        speakChunkAt(0, 0);
      }, 25) as unknown as number;
    } else {
      speakChunkAt(0, 0);
    }
  }

  public pause(): void {
    this.cancel();
  }

  public resume(): void {
    // Handled at player layer by re-initiating from the exact paused word index.
  }

  public dispose(): void {
    this.cancel();
  }
}

export interface NeuralEngineOptions {
  id: 'kitten-nano' | 'kokoro-hd';
  manifest?: TtsManifest;
  workerFactory?: () => Worker;
  /** Inactivity watchdog in ms (resets on every progress tick so large downloads do not time out). */
  prepareInactivityTimeoutMs?: number;
  synthesisTimeoutMs?: number;
}

/**
 * Neural Speech Engine running ONNX inference inside a dedicated ES module Web Worker.
 */
export class NeuralSpeechEngine implements SpeechEngine {
  public readonly id: 'kitten-nano' | 'kokoro-hd';
  private worker: Worker | null = null;
  private isPrepared = false;
  private manifest: TtsManifest;
  private workerFactory: () => Worker;
  private currentVoice: string;
  private prepareInactivityTimeoutMs: number;
  private synthesisTimeoutMs: number;
  private consecutiveTimeouts = 0;

  constructor(options: NeuralEngineOptions | string = { id: 'kitten-nano' }) {
    if (typeof options === 'string') {
      // Legacy constructor compatibility (e.g. unit tests passing a worker path string)
      const workerPath = options;
      this.id = 'kitten-nano';
      this.manifest = KITTEN_NANO_MANIFEST;
      this.currentVoice = 'kitten:bella';
      this.prepareInactivityTimeoutMs = 30000;
      this.synthesisTimeoutMs = 25000;
      this.workerFactory = () => {
        try {
          return new Worker(workerPath);
        } catch {
          return new Worker(workerPath, { type: 'module' });
        }
      };
    } else {
      this.id = options.id;
      this.manifest =
        options.manifest || (options.id === 'kokoro-hd' ? KOKORO_HD_MANIFEST : KITTEN_NANO_MANIFEST);
      this.currentVoice = options.id === 'kokoro-hd' ? 'kokoro:af_heart' : 'kitten:bella';
      this.prepareInactivityTimeoutMs = options.prepareInactivityTimeoutMs ?? 45000;
      this.synthesisTimeoutMs = options.synthesisTimeoutMs ?? 30000;
      this.workerFactory =
        options.workerFactory ||
        (() => {
          if (this.id === 'kokoro-hd') {
            return new Worker(new URL('./workers/kokoro-hd-worker.ts', import.meta.url), {
              type: 'module',
            });
          }
          return new Worker(new URL('./workers/kitten-nano-worker.ts', import.meta.url), {
            type: 'module',
          });
        });
    }
  }

  public isReady(): boolean {
    return this.isPrepared && this.worker !== null;
  }

  public getManifest(): TtsManifest {
    return this.manifest;
  }

  public setVoice(voice: string): void {
    this.currentVoice = voice;
    if (this.worker && this.isPrepared) {
      this.worker.postMessage({ type: 'set_voice', voice });
    }
  }

  public cancelPending(opts: { belowPriority?: 'high' } = {}): void {
    if (this.worker && this.isPrepared) {
      try {
        this.worker.postMessage({ type: 'cancel_all', belowPriority: opts.belowPriority });
      } catch {}
    }
  }

  public cancel(): void {
    this.cancelPending();
  }

  public async support(): Promise<{ ok: boolean; reason?: string }> {
    if (typeof window === 'undefined' || typeof Worker === 'undefined') {
      return { ok: false, reason: 'Web Workers are unavailable in this environment' };
    }
    if (typeof WebAssembly === 'undefined') {
      return { ok: false, reason: 'WebAssembly is unavailable in this environment' };
    }
    return { ok: true };
  }

  public async prepare(
    onProgress: (p: number, detail?: PrepareProgressDetail) => void,
    signal?: AbortSignal
  ): Promise<void> {
    if (this.isPrepared && this.worker) {
      onProgress(100, { percent: 100, phase: 'ready' });
      return;
    }

    const sup = await this.support();
    if (!sup.ok) {
      throw new Error(`Neural engine unsupported: ${sup.reason}`);
    }

    return new Promise<void>((resolve, reject) => {
      try {
        this.worker = this.workerFactory();
      } catch (err) {
        reject(new Error(`Failed to instantiate ${this.id} Web Worker: ${String(err)}`));
        return;
      }

      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const resetWatchdog = () => {
        if (timeoutId) clearTimeout(timeoutId);
        timeoutId = setTimeout(() => {
          cleanup();
          this.dispose();
          reject(
            new Error(
              `${this.id} worker preparation stalled for ${this.prepareInactivityTimeoutMs}ms`
            )
          );
        }, this.prepareInactivityTimeoutMs);
      };

      const cleanup = () => {
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        signal?.removeEventListener('abort', onAbort);
        if (this.worker) {
          this.worker.removeEventListener('message', onMessage);
          this.worker.removeEventListener('error', onError);
        }
      };

      const onError = (e: ErrorEvent) => {
        cleanup();
        this.dispose();
        reject(new Error(e?.message || `${this.id} worker initialization error`));
      };

      const onMessage = (e: MessageEvent) => {
        const data = e.data;
        if (!data || typeof data !== 'object') return;

        if (data.type === 'progress') {
          resetWatchdog();
          const percent = typeof data.percent === 'number' ? data.percent : 0;
          onProgress(percent, { percent, phase: data.phase });
        } else if (data.type === 'ready') {
          this.isPrepared = true;
          cleanup();
          if (this.currentVoice) {
            this.worker?.postMessage({ type: 'set_voice', voice: this.currentVoice });
          }
          onProgress(100, { percent: 100, phase: 'ready' });
          resolve();
        } else if (data.type === 'error') {
          cleanup();
          this.dispose();
          reject(new Error(data.message || `${this.id} worker preparation failed`));
        }
      };

      const onAbort = () => {
        cleanup();
        this.dispose();
        reject(new DOMException('Preparation aborted', 'AbortError'));
      };

      if (signal?.aborted) {
        onAbort();
        return;
      }

      signal?.addEventListener('abort', onAbort, { once: true });
      this.worker.addEventListener('message', onMessage);
      this.worker.addEventListener('error', onError);
      resetWatchdog();

      this.worker.postMessage({ type: 'init', manifest: this.manifest });
    });
  }

  public async synthesize(
    chunk: {
      id: string;
      text: string;
      lang: string;
      voice?: string;
      speed?: number;
      priority?: SynthesisPriority;
    },
    signal: AbortSignal
  ): Promise<SpeechSynthesisResult> {
    if (!this.worker || !this.isPrepared) {
      throw new Error(`NeuralSpeechEngine (${this.id}) is not prepared. Call prepare() first.`);
    }

    if (signal.aborted) {
      throw new DOMException('Synthesis aborted', 'AbortError');
    }

    return new Promise<SpeechSynthesisResult>((resolve, reject) => {
      const worker = this.worker!;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      let settled = false;

      const cleanup = () => {
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        signal.removeEventListener('abort', onAbort);
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
      };

      const finishReject = (err: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const onError = (e: ErrorEvent) => {
        // Fatal worker crash: mark unprepared & terminate so subsequent playback can recover cleanly
        if (this.worker === worker) {
          this.dispose();
        }
        finishReject(new Error(e?.message || `${this.id} worker synthesis error`));
      };

      const onMessage = (e: MessageEvent) => {
        const data = e.data;
        if (data?.id !== chunk.id) return;
        if (settled) return;

        if (data.type === 'synthesis_result') {
          settled = true;
          this.consecutiveTimeouts = 0;
          cleanup();
          resolve({
            pcm: data.pcm,
            sampleRate: data.sampleRate || 24000,
            wordTimes: data.wordTimes,
            metrics: data.metrics,
          });
        } else if (data.type === 'synthesis_error') {
          if (data.code === 'ABORTED') {
            finishReject(new DOMException(data.message || 'Synthesis aborted', 'AbortError'));
          } else {
            finishReject(new Error(data.message || 'Synthesis failed'));
          }
        }
      };

      const onAbort = () => {
        try {
          worker.postMessage({ type: 'abort', id: chunk.id });
        } catch {}
        finishReject(new DOMException('Synthesis aborted', 'AbortError'));
      };

      signal.addEventListener('abort', onAbort, { once: true });
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);

      timeoutId = setTimeout(() => {
        this.consecutiveTimeouts++;
        try {
          worker.postMessage({ type: 'abort', id: chunk.id });
        } catch {}
        if (this.consecutiveTimeouts >= 2 && this.worker === worker) {
          this.dispose();
        }
        finishReject(new Error(`${this.id} synthesis timed out after ${this.synthesisTimeoutMs}ms`));
      }, this.synthesisTimeoutMs);

      try {
        worker.postMessage({
          type: 'synthesize',
          id: chunk.id,
          text: chunk.text,
          lang: chunk.lang,
          voice: chunk.voice || this.currentVoice,
          speed: chunk.speed ?? 1.0,
          priority: chunk.priority || 'normal',
        });
      } catch (err) {
        if (this.worker === worker) {
          this.dispose();
        }
        finishReject(err);
      }
    });
  }

  public dispose(): void {
    this.consecutiveTimeouts = 0;
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'cancel_all' });
      } catch {}
      try {
        this.worker.postMessage({ type: 'dispose' });
      } catch {}
      try {
        this.worker.terminate();
      } catch {}
      this.worker = null;
    }
    this.isPrepared = false;
  }
}

/**
 * Factory helper: selects neural engine when supported and requested,
 * gracefully falling back to system voices otherwise.
 */
export async function createSpeechEngine(
  preference: VoiceEngineId | 'neural' = 'system',
  _legacyWorkerPath?: string
): Promise<SpeechEngine> {
  if (preference === 'kokoro-hd') {
    const hd = new NeuralSpeechEngine({ id: 'kokoro-hd' });
    if ((await hd.support()).ok) return hd;
  } else if (preference === 'kitten-nano' || preference === 'neural') {
    const nano = new NeuralSpeechEngine({ id: 'kitten-nano' });
    if ((await nano.support()).ok) return nano;
  }

  return new SystemFallbackSpeechEngine();
}
