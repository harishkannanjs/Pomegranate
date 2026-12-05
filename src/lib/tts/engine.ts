/**
 * engine.ts
 * Standard SpeechEngine interface and implementations:
 * 1. NeuralSpeechEngine: Offloads ONNX neural TTS to a dedicated Web Worker
 * 2. SystemFallbackSpeechEngine: Basic voice fallback using window.speechSynthesis
 */

export interface SpeechSynthesisResult {
  pcm: Float32Array;
  sampleRate: number;
  wordTimes?: Array<{ i: number; start: number; end: number }>;
}

export interface LiveSpeechOptions {
  rate?: number;
  pitch?: number;
  lang?: string;
  onStart?: () => void;
  onWord?: (charIndex: number, wordIndex: number) => void;
  onEnd?: () => void;
  onError?: (err: unknown) => void;
  signal?: AbortSignal;
}

export interface SpeechEngine {
  readonly id: 'neural' | 'system';
  support(): Promise<{ ok: boolean; reason?: string }>;
  prepare(onProgress: (p: number) => void, signal?: AbortSignal): Promise<void>;
  synthesize(
    chunk: { id: string; text: string; lang: string; voice?: string },
    signal: AbortSignal
  ): Promise<SpeechSynthesisResult>;
  setVoice?(voice: string): void;
  speak?(text: string, options?: LiveSpeechOptions): void;
  pause?(): void;
  resume?(): void;
  cancel?(): void;
  dispose(): void;
}

/**
 * System fallback voice ("Basic voice").
 * The single, isolated location in Pomegranate permitted to interact with window.speechSynthesis.
 */
export class SystemFallbackSpeechEngine implements SpeechEngine {
  public readonly id = 'system' as const;
  private boundarySupported: boolean | null = null;
  private activeUtterance: SpeechSynthesisUtterance | null = null;
  private activeWordTimer: number | null = null;
  private pendingSpeakTimer: number | null = null;
  private speakGeneration = 0;
  private currentVoice = 'baritone';

  public setVoice(voice: string): void {
    this.currentVoice = voice;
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

  public async prepare(onProgress: (p: number) => void): Promise<void> {
    onProgress(100);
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
    chunk: { id: string; text: string; lang: string },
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
      utterance.lang = chunk.lang || 'en-US';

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
        // Synthesize silent PCM block for scheduler consistency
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

    // Cleanly cancel any pending or stale speech to guarantee immediate responsiveness
    this.cancel();
    const gen = ++this.speakGeneration;

    const chunks = this.chunkForUtterance(trimmed, 180);

    const resolveVoice = (): { voice?: SpeechSynthesisVoice; pitch: number; lang: string } => {
      let pitch = options.pitch ?? 1.0;
      let lang = options.lang || 'en-US';

      if (options.pitch === undefined) {
        if (this.currentVoice === 'baritone') pitch = 0.85;
        else if (this.currentVoice === 'alto') pitch = 1.15;
      }
      if (!options.lang && this.currentVoice === 'british') {
        lang = 'en-GB';
      }

      let preferred: SpeechSynthesisVoice | undefined;
      try {
        const voices = window.speechSynthesis.getVoices();
        if (voices && voices.length > 0) {
          // Prefer local OS voices first: they provide ~0ms start latency and exact onboundary word events,
          // preventing highlight lag after switching voice profiles.
          const localVoices = voices.filter((v) => v.localService);
          const pickMatchingVoice = (pool: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined => {
            if (pool.length === 0) return undefined;
            if (this.currentVoice === 'british') {
              return pool.find(
                (v) =>
                  v.lang.includes('GB') ||
                  v.name.includes('UK') ||
                  v.name.includes('British') ||
                  v.name.includes('Hazel') ||
                  v.name.includes('George') ||
                  v.name.includes('Sonia') ||
                  v.name.includes('Libby') ||
                  v.name.includes('Oliver') ||
                  v.name.includes('Kate') ||
                  v.name.includes('Daniel')
              );
            }
            if (this.currentVoice === 'alto') {
              return pool.find(
                (v) =>
                  v.name.includes('Female') ||
                  v.name.includes('Zira') ||
                  v.name.includes('Samantha') ||
                  v.name.includes('Victoria') ||
                  v.name.includes('Jenny') ||
                  v.name.includes('Aria') ||
                  v.name.includes('Hazel')
              );
            }
            if (this.currentVoice === 'baritone') {
              return pool.find(
                (v) =>
                  v.name.includes('Male') ||
                  v.name.includes('David') ||
                  v.name.includes('Mark') ||
                  v.name.includes('George') ||
                  v.name.includes('Guy') ||
                  v.name.includes('Ryan') ||
                  v.name.includes('Daniel') ||
                  v.name.includes('Alex')
              );
            }
            return (
              pool.find(
                (v) =>
                  v.lang.startsWith('en') &&
                  (v.name.includes('Natural') ||
                    v.name.includes('Google') ||
                    v.name.includes('Samantha') ||
                    v.name.includes('David') ||
                    v.name.includes('Jenny') ||
                    v.default)
              ) || pool.find((v) => v.lang.startsWith('en'))
            );
          };

          preferred = pickMatchingVoice(localVoices) || pickMatchingVoice(voices);

          if (!preferred) {
            preferred =
              localVoices.find((v) => v.lang.startsWith('en')) ||
              voices.find((v) => v.lang.startsWith('en'));
          }
        }
      } catch {}

      return { voice: preferred, pitch, lang };
    };

    const { voice: preferredVoice, pitch: targetPitch, lang: targetLang } = resolveVoice();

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
      // Retain active utterance reference to protect from GC drops in Chromium
      const utterance = new SpeechSynthesisUtterance(chunkText);
      this.activeUtterance = utterance;

      utterance.lang = targetLang;
      utterance.rate = options.rate || 1.0;
      utterance.pitch = targetPitch;
      if (preferredVoice) {
        utterance.voice = preferredVoice;
      }

      // Pre-calculate word token intervals in chunkText string to map character offsets accurately
      const wordIntervals: Array<{ start: number; end: number }> = [];
      const wordRegex = /\S+/g;
      let m: RegExpExecArray | null;
      while ((m = wordRegex.exec(chunkText)) !== null) {
        wordIntervals.push({ start: m.index, end: m.index + m[0].length });
      }

      const estimateWordMs = (word: string, rate: number): number => {
        const cleanLen = word.replace(/[^a-zA-Z0-9]/g, '').length;
        const pauseMs = /[,;:]$/.test(word) ? 140 : /[.!?—]$/.test(word) ? 230 : 0;
        return Math.max(115, Math.min(850, Math.round((75 + cleanLen * 50 + pauseMs) / Math.max(0.5, rate))));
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

        // Highlight first word of chunk immediately and pace fallback highlights proportionally
        // to word length & punctuation pauses in case the voice omits onboundary events.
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
      // Chromium drops synchronous speak() immediately following cancel(); brief yield fixes wedge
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
    // Resume is handled at player layer by re-initiating from the active word,
    // avoiding the Chromium Web Speech API freeze bug entirely.
  }


  public dispose(): void {
    this.cancel();
  }
}

/**
 * Neural Speech Engine running inside a dedicated Web Worker.
 */
export class NeuralSpeechEngine implements SpeechEngine {
  public readonly id = 'neural' as const;
  private worker: Worker | null = null;
  private isPrepared = false;
  private workerPath: string;
  private currentVoice = 'baritone';

  constructor(workerPath = '/tts/v1/worker.js') {
    this.workerPath = workerPath;
  }

  public setVoice(voice: string): void {
    this.currentVoice = voice;
    if (this.worker && this.isPrepared) {
      this.worker.postMessage({ type: 'set_voice', voice });
    }
  }

  public async support(): Promise<{ ok: boolean; reason?: string }> {
    if (typeof window === 'undefined' || typeof Worker === 'undefined') {
      return { ok: false, reason: 'Web Workers are unavailable' };
    }
    if (typeof WebAssembly === 'undefined') {
      return { ok: false, reason: 'WebAssembly is unavailable' };
    }
    // Neural ONNX model weights are not packaged; route to crisp SystemFallbackSpeechEngine (window.speechSynthesis)
    return { ok: false, reason: 'Neural weights not present; falling back to System voice' };
  }

  public async prepare(onProgress: (p: number) => void, signal: AbortSignal): Promise<void> {
    if (this.isPrepared && this.worker) {
      onProgress(100);
      return;
    }

    if (typeof window === 'undefined' || typeof Worker === 'undefined') {
      throw new Error('Neural engine unsupported: Web Workers are unavailable');
    }

    return new Promise<void>((resolve, reject) => {
      try {
        this.worker = new Worker(this.workerPath);
      } catch {
        try {
          this.worker = new Worker(this.workerPath, { type: 'module' });
        } catch (err) {
          reject(new Error(`Failed to instantiate TTS Web Worker: ${String(err)}`));
          return;
        }
      }

      let timeoutId: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        signal.removeEventListener('abort', onAbort);
        if (this.worker) {
          this.worker.removeEventListener('message', onMessage);
          this.worker.removeEventListener('error', onError);
        }
      };

      const onError = (e: ErrorEvent) => {
        cleanup();
        reject(new Error(e?.message || 'Worker initialization error'));
      };

      const onMessage = (e: MessageEvent) => {
        const data = e.data;
        if (!data || typeof data !== 'object') return;

        if (data.type === 'progress') {
          onProgress(data.percent ?? 0);
        } else if (data.type === 'ready') {
          this.isPrepared = true;
          cleanup();
          if (this.currentVoice) {
            this.worker?.postMessage({ type: 'set_voice', voice: this.currentVoice });
          }
          resolve();
        } else if (data.type === 'error') {
          cleanup();
          reject(new Error(data.message || 'Worker preparation failed'));
        }
      };

      const onAbort = () => {
        cleanup();
        this.worker?.terminate();
        this.worker = null;
        this.isPrepared = false;
        reject(new DOMException('Preparation aborted', 'AbortError'));
      };

      if (signal.aborted) {
        onAbort();
        return;
      }

      signal.addEventListener('abort', onAbort, { once: true });
      this.worker.addEventListener('message', onMessage);
      this.worker.addEventListener('error', onError);

      // 5-second safety timeout so prepare never hangs indefinitely
      timeoutId = setTimeout(() => {
        cleanup();
        reject(new Error('TTS Web Worker preparation timed out after 5000ms'));
      }, 5000);

      this.worker.postMessage({ type: 'init' });
    });
  }

  public async synthesize(
    chunk: { id: string; text: string; lang: string; voice?: string },
    signal: AbortSignal
  ): Promise<SpeechSynthesisResult> {
    if (!this.worker || !this.isPrepared) {
      throw new Error('NeuralSpeechEngine is not prepared. Call prepare() first.');
    }

    if (signal.aborted) {
      throw new DOMException('Synthesis aborted', 'AbortError');
    }

    return new Promise<SpeechSynthesisResult>((resolve, reject) => {
      const worker = this.worker!;

      let timeoutId: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        signal.removeEventListener('abort', onAbort);
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
      };

      const onError = (e: ErrorEvent) => {
        cleanup();
        reject(new Error(e?.message || 'Worker synthesis error'));
      };

      const onMessage = (e: MessageEvent) => {
        const data = e.data;
        if (data?.id !== chunk.id) return;

        cleanup();

        if (data.type === 'synthesis_result') {
          resolve({
            pcm: data.pcm,
            sampleRate: data.sampleRate || 24000,
            wordTimes: data.wordTimes,
          });
        } else if (data.type === 'synthesis_error') {
          reject(new Error(data.message || 'Synthesis failed'));
        }
      };

      const onAbort = () => {
        cleanup();
        worker.postMessage({ type: 'abort', id: chunk.id });
        reject(new DOMException('Synthesis aborted', 'AbortError'));
      };

      signal.addEventListener('abort', onAbort, { once: true });
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);

      // 10-second timeout so synthesis never hangs indefinitely
      timeoutId = setTimeout(() => {
        cleanup();
        reject(new Error('TTS synthesis timed out after 10000ms'));
      }, 10000);

      worker.postMessage({
        type: 'synthesize',
        id: chunk.id,
        text: chunk.text,
        lang: chunk.lang,
        voice: chunk.voice || this.currentVoice,
      });
    });
  }

  public dispose(): void {
    if (this.worker) {
      this.worker.postMessage({ type: 'dispose' });
      this.worker.terminate();
      this.worker = null;
    }
    this.isPrepared = false;
  }
}

/**
 * Factory helper: chooses neural engine if supported and requested,
 * gracefully falling back to system voice otherwise.
 */
export async function createSpeechEngine(
  preference: 'neural' | 'system' = 'neural',
  workerPath = '/tts/v1/worker.js'
): Promise<SpeechEngine> {
  if (preference === 'neural') {
    const neural = new NeuralSpeechEngine(workerPath);
    const support = await neural.support();
    if (support.ok) {
      return neural;
    }
  }

  return new SystemFallbackSpeechEngine();
}
