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
    chunk: { id: string; text: string; lang: string },
    signal: AbortSignal
  ): Promise<SpeechSynthesisResult>;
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

  public isBoundarySupported(): boolean | null {
    return this.boundarySupported;
  }

  public getActiveUtterance(): SpeechSynthesisUtterance | null {
    return this.activeUtterance;
  }

  public cancel(): void {
    if (this.activeWordTimer) {
      window.clearInterval(this.activeWordTimer);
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
    // Cleanly cancel any pending or stale speech to guarantee immediate responsiveness
    try {
      window.speechSynthesis.cancel();
    } catch {}

    if (this.activeWordTimer) {
      window.clearInterval(this.activeWordTimer);
      this.activeWordTimer = null;
    }

    // Retain active utterance reference to protect from GC drops in Chromium
    const utterance = new SpeechSynthesisUtterance(trimmed);
    this.activeUtterance = utterance;

    utterance.lang = options.lang || 'en-US';
    utterance.rate = options.rate || 1.0;
    utterance.pitch = options.pitch || 1.0;

    try {
      const voices = window.speechSynthesis.getVoices();
      if (voices && voices.length > 0) {
        const preferred =
          voices.find(
            (v) =>
              v.lang.startsWith('en') &&
              (v.name.includes('Natural') ||
                v.name.includes('Google') ||
                v.name.includes('Samantha') ||
                v.name.includes('David') ||
                v.name.includes('Jenny') ||
                v.default)
          ) || voices.find((v) => v.lang.startsWith('en'));
        if (preferred) {
          utterance.voice = preferred;
        }
      }
    } catch {}

    // Pre-calculate word token intervals in trimmed string to map character offsets accurately to word indices
    const wordIntervals: Array<{ start: number; end: number }> = [];
    const wordRegex = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = wordRegex.exec(trimmed)) !== null) {
      wordIntervals.push({ start: m.index, end: m.index + m[0].length });
    }

    let wordCount = 0;
    let boundaryFired = false;
    utterance.onstart = () => {
      options.onStart?.();
      // Setup fallback word pacing in case boundary events do not fire in this browser
      let estIdx = 0;
      const intervalMs = Math.max(150, Math.round(280 / (options.rate || 1.0)));
      this.activeWordTimer = window.setInterval(() => {
        if (!boundaryFired && estIdx < wordIntervals.length) {
          options.onWord?.(0, estIdx);
          estIdx++;
        }
      }, intervalMs);
    };

    utterance.onboundary = (e) => {
      boundaryFired = true;
      if (this.activeWordTimer) {
        window.clearInterval(this.activeWordTimer);
        this.activeWordTimer = null;
      }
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
      options.onWord?.(e.charIndex, calculatedIdx);
    };

    utterance.onend = () => {
      this.activeUtterance = null;
      if (this.activeWordTimer) {
        window.clearInterval(this.activeWordTimer);
        this.activeWordTimer = null;
      }
      options.onEnd?.();
    };

    utterance.onerror = (e) => {
      if (this.activeWordTimer) {
        window.clearInterval(this.activeWordTimer);
        this.activeWordTimer = null;
      }
      if (e.error === 'canceled' || e.error === 'interrupted') {
        return;
      }
      options.onError?.(new Error(`System speech synthesis error: ${e.error}`));
    };

    if (options.signal) {
      options.signal.addEventListener(
        'abort',
        () => {
          if (this.activeWordTimer) {
            window.clearInterval(this.activeWordTimer);
            this.activeWordTimer = null;
          }
          try {
            window.speechSynthesis.cancel();
          } catch {}
        },
        { once: true }
      );
    }

    window.speechSynthesis.speak(utterance);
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

  constructor(workerPath = '/tts/v1/worker.js') {
    this.workerPath = workerPath;
  }

  public async support(): Promise<{ ok: boolean; reason?: string }> {
    if (typeof window === 'undefined' || typeof Worker === 'undefined') {
      return { ok: false, reason: 'Web Workers are unavailable' };
    }
    if (typeof WebAssembly === 'undefined') {
      return { ok: false, reason: 'WebAssembly is unavailable' };
    }
    // Neural model weights are not packaged; gracefully route to standard system voice
    return { ok: false, reason: 'Neural weights not present; falling back to Basic voice' };
  }

  public async prepare(onProgress: (p: number) => void, signal: AbortSignal): Promise<void> {
    if (this.isPrepared) {
      onProgress(100);
      return;
    }

    const supportCheck = await this.support();
    if (!supportCheck.ok) {
      throw new Error(`Neural engine unsupported: ${supportCheck.reason}`);
    }

    return new Promise<void>((resolve, reject) => {
      try {
        this.worker = new Worker(this.workerPath, { type: 'module' });
      } catch (err) {
        reject(new Error(`Failed to instantiate TTS Web Worker: ${String(err)}`));
        return;
      }

      const onMessage = (e: MessageEvent) => {
        const data = e.data;
        if (!data || typeof data !== 'object') return;

        if (data.type === 'progress') {
          onProgress(data.percent ?? 0);
        } else if (data.type === 'ready') {
          this.isPrepared = true;
          this.worker?.removeEventListener('message', onMessage);
          resolve();
        } else if (data.type === 'error') {
          this.worker?.removeEventListener('message', onMessage);
          reject(new Error(data.message || 'Worker preparation failed'));
        }
      };

      this.worker.addEventListener('message', onMessage);

      const onAbort = () => {
        this.worker?.terminate();
        this.worker = null;
        reject(new DOMException('Preparation aborted', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });

      this.worker.postMessage({ type: 'init' });
    });
  }

  public async synthesize(
    chunk: { id: string; text: string; lang: string },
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

      const onMessage = (e: MessageEvent) => {
        const data = e.data;
        if (data?.id !== chunk.id) return;

        worker.removeEventListener('message', onMessage);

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

      worker.addEventListener('message', onMessage);

      const onAbort = () => {
        worker.postMessage({ type: 'abort', id: chunk.id });
        worker.removeEventListener('message', onMessage);
        reject(new DOMException('Synthesis aborted', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });

      worker.postMessage({
        type: 'synthesize',
        id: chunk.id,
        text: chunk.text,
        lang: chunk.lang,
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
