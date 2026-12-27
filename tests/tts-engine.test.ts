import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  createSpeechEngine,
  NeuralSpeechEngine,
  SystemFallbackSpeechEngine,
  type SpeechEngine,
} from '../src/lib/tts/engine';

describe('SpeechEngine Interface & Three-Tier Engine Implementations', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('provides the standard SpeechEngine contract with id, support, prepare, synthesize, dispose', async () => {
    const fallbackEngine: SpeechEngine = new SystemFallbackSpeechEngine();
    expect(fallbackEngine.id).toBe('system');
    expect(typeof fallbackEngine.support).toBe('function');
    expect(typeof fallbackEngine.prepare).toBe('function');
    expect(typeof fallbackEngine.synthesize).toBe('function');
    expect(typeof fallbackEngine.dispose).toBe('function');
  });

  it('detects lack of speechSynthesis gracefully in non-browser environments', async () => {
    const fallbackEngine = new SystemFallbackSpeechEngine();
    const support = await fallbackEngine.support();
    expect(support.ok).toBe(false);
    expect(support.reason).toContain('speechSynthesis');
  });

  it('chunks long text to <= 180 characters for system voice fallback', () => {
    const fallbackEngine = new SystemFallbackSpeechEngine();
    const longText =
      'This is a particularly long paragraph meant to verify that the basic fallback voice never sends more than one hundred and eighty characters into a single SpeechSynthesisUtterance, preventing native browser cutoffs.';
    const chunks = fallbackEngine.chunkForUtterance(longText);

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(180);
    }
    expect(chunks.join(' ')).toBe(longText);
  });

  it('factory selects system fallback cleanly when Web Workers/WASM are unavailable', async () => {
    const engine = await createSpeechEngine('kitten-nano');
    expect(engine.id).toBe('system');
  });

  it('accurately maps boundary charIndex to wordIndex for words with leading brackets and punctuation', () => {
    const fallbackEngine = new SystemFallbackSpeechEngine();

    let boundaryCallback: ((e: { charIndex: number; name?: string }) => void) | null = null;

    class MockUtterance {
      text: string;
      onboundary?: (e: { charIndex: number; name?: string }) => void;
      constructor(t: string) {
        this.text = t;
      }
    }
    globalThis.SpeechSynthesisUtterance =
      MockUtterance as unknown as typeof SpeechSynthesisUtterance;

    globalThis.window = {
      speechSynthesis: {
        getVoices: () => [],
        speak: (utt: MockUtterance) => {
          boundaryCallback = utt.onboundary || null;
        },
        cancel: vi.fn(),
      },
    } as unknown as Window & typeof globalThis;

    const recordedIndices: number[] = [];
    const text = 'hello (no not) world';

    fallbackEngine.speak(text, {
      onWord: (_charIndex, wordIndex) => {
        recordedIndices.push(wordIndex);
      },
    });

    expect(boundaryCallback).not.toBeNull();
    boundaryCallback!({ charIndex: 0 });
    boundaryCallback!({ charIndex: 7 });
    boundaryCallback!({ charIndex: 10 });
    boundaryCallback!({ charIndex: 15 });

    expect(recordedIndices).toEqual([0, 1, 2, 3]);
  });

  it('resolves exact voiceURI without silently distorting utterance pitch', () => {
    const spokenUtterances: Array<{
      text: string;
      lang: string;
      pitch: number;
      voice: { name: string; voiceURI: string } | null;
      onend?: () => void;
    }> = [];
    const origWindow = globalThis.window;
    const origUtt = globalThis.SpeechSynthesisUtterance;

    try {
      class MockUtterance {
        text: string;
        lang = 'en-US';
        rate = 1.0;
        pitch = 1.0;
        voice: { name: string; voiceURI: string } | null = null;
        onstart?: () => void;
        onboundary?: (e: { charIndex: number; name?: string }) => void;
        onend?: () => void;
        onerror?: (e: { error: string }) => void;
        constructor(t: string) {
          this.text = t;
        }
      }

      const voices = [
        {
          name: 'Microsoft David Desktop',
          voiceURI: 'uri-david',
          lang: 'en-US',
          localService: true,
          default: true,
        },
        {
          name: 'Microsoft Zira Desktop',
          voiceURI: 'uri-zira',
          lang: 'en-US',
          localService: true,
          default: false,
        },
        {
          name: 'Microsoft Sonia Online (Natural)',
          voiceURI: 'uri-sonia',
          lang: 'en-GB',
          localService: false,
          default: false,
        },
      ];

      globalThis.SpeechSynthesisUtterance =
        MockUtterance as unknown as typeof SpeechSynthesisUtterance;
      globalThis.window = {
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
        speechSynthesis: {
          speaking: false,
          pending: false,
          getVoices: () => voices,
          cancel: vi.fn(),
          speak: (u: MockUtterance) => {
            spokenUtterances.push(u);
          },
        },
      } as unknown as Window & typeof globalThis;

      const engine = new SystemFallbackSpeechEngine();
      engine.setVoice('sys:uri-sonia');
      engine.speak('Hello from Sonia.', {});

      expect(spokenUtterances[0].voice?.voiceURI).toBe('uri-sonia');
      expect(spokenUtterances[0].lang).toBe('en-GB');
      expect(spokenUtterances[0].pitch).toBe(1.0);
      spokenUtterances[0].onend?.();

      engine.setVoice('sys:uri-zira');
      engine.speak('Hello from Zira.', {});
      expect(spokenUtterances[1].voice?.voiceURI).toBe('uri-zira');
      expect(spokenUtterances[1].lang).toBe('en-US');
      expect(spokenUtterances[1].pitch).toBe(1.0);
    } finally {
      globalThis.window = origWindow;
      globalThis.SpeechSynthesisUtterance = origUtt;
    }
  });

  it('NeuralSpeechEngine cleans up abort listeners and resets inactivity watchdog on progress', async () => {
    type Listener = (e: unknown) => void;
    class MockWorker {
      listeners: Record<string, Listener[]> = {};
      terminated = false;
      postedMessages: unknown[] = [];

      addEventListener(type: string, fn: Listener) {
        this.listeners[type] = this.listeners[type] || [];
        this.listeners[type].push(fn);
      }
      removeEventListener(type: string, fn: Listener) {
        this.listeners[type] = (this.listeners[type] || []).filter((l) => l !== fn);
      }
      postMessage(data: { type: string }) {
        this.postedMessages.push(data);
        if (data.type === 'init') {
          setTimeout(() => {
            (this.listeners['message'] || []).forEach((fn) =>
              fn({ data: { type: 'progress', percent: 40, phase: 'download' } })
            );
          }, 15);
          setTimeout(() => {
            (this.listeners['message'] || []).forEach((fn) => fn({ data: { type: 'ready' } }));
          }, 40);
        }
      }
      terminate() {
        this.terminated = true;
      }
    }

    const origWindow = globalThis.window;
    const origWorker = globalThis.Worker;
    const origWasm = globalThis.WebAssembly;
    try {
      let createdWorker: MockWorker | null = null;
      (globalThis as unknown as { window: unknown }).window = {};
      (globalThis as unknown as { Worker: unknown }).Worker = MockWorker;
      (globalThis as unknown as { WebAssembly: unknown }).WebAssembly = origWasm || {};

      const engine = new NeuralSpeechEngine({
        id: 'kitten-nano',
        prepareInactivityTimeoutMs: 300,
        workerFactory: () => {
          createdWorker = new MockWorker();
          return createdWorker as unknown as Worker;
        },
      });

      const progressEvents: number[] = [];
      const prepareController = new AbortController();
      await engine.prepare((p) => progressEvents.push(p), prepareController.signal);

      expect(createdWorker).not.toBeNull();
      expect(createdWorker!.terminated).toBe(false);
      expect(progressEvents).toContain(40);
      expect(progressEvents).toContain(100);

      // Aborting prepare signal AFTER prepare resolves must NOT kill the worker
      prepareController.abort();
      expect(createdWorker!.terminated).toBe(false);
      expect(engine.isReady()).toBe(true);
    } finally {
      globalThis.window = origWindow;
      globalThis.Worker = origWorker;
    }
  });

  it('NeuralSpeechEngine passes native speed to worker and resolves PCM result', async () => {
    type Listener = (e: unknown) => void;
    const capturedSynthMsgs: Array<Record<string, unknown>> = [];
    class MockWorker {
      listeners: Record<string, Listener[]> = {};
      addEventListener(type: string, fn: Listener) {
        this.listeners[type] = this.listeners[type] || [];
        this.listeners[type].push(fn);
      }
      removeEventListener(type: string, fn: Listener) {
        this.listeners[type] = (this.listeners[type] || []).filter((l) => l !== fn);
      }
      postMessage(data: { type: string; id?: string }) {
        if (data.type === 'init') {
          setTimeout(() => {
            (this.listeners['message'] || []).forEach((fn) => fn({ data: { type: 'ready' } }));
          }, 5);
        } else if (data.type === 'synthesize') {
          capturedSynthMsgs.push(data as unknown as Record<string, unknown>);
          setTimeout(() => {
            (this.listeners['message'] || []).forEach((fn) =>
              fn({
                data: {
                  type: 'synthesis_result',
                  id: data.id,
                  pcm: new Float32Array(120),
                  sampleRate: 24000,
                  wordTimes: [{ i: 0, start: 0, end: 0.005 }],
                },
              })
            );
          }, 5);
        }
      }
      terminate() {}
    }

    const origWindow = globalThis.window;
    const origWorker = globalThis.Worker;
    try {
      (globalThis as unknown as { window: unknown }).window = {};
      (globalThis as unknown as { Worker: unknown }).Worker = MockWorker;

      const engine = new NeuralSpeechEngine({
        id: 'kokoro-hd',
        workerFactory: () => new MockWorker() as unknown as Worker,
      });
      await engine.prepare(() => {}, new AbortController().signal);

      const res = await engine.synthesize(
        { id: 'chunk-1', text: 'Hello test', lang: 'en', voice: 'kokoro:af_heart', speed: 1.25 },
        new AbortController().signal
      );

      expect(res.pcm.length).toBe(120);
      expect(res.sampleRate).toBe(24000);
      expect(capturedSynthMsgs[0]?.speed).toBe(1.25);
      expect(capturedSynthMsgs[0]?.voice).toBe('kokoro:af_heart');
      expect(capturedSynthMsgs[0]?.priority).toBe('normal');
    } finally {
      globalThis.window = origWindow;
      globalThis.Worker = origWorker;
    }
  });

  it('NeuralSpeechEngine forwards priority, cancelPending, maps ABORTED to AbortError, and resets on fatal crash', async () => {
    type Listener = (e: unknown) => void;
    const posted: Array<Record<string, unknown>> = [];
    let crashWorker: MockWorker | null = null;

    class MockWorker {
      listeners: Record<string, Listener[]> = {};
      terminated = false;
      addEventListener(type: string, fn: Listener) {
        this.listeners[type] = this.listeners[type] || [];
        this.listeners[type].push(fn);
      }
      removeEventListener(type: string, fn: Listener) {
        this.listeners[type] = (this.listeners[type] || []).filter((l) => l !== fn);
      }
      postMessage(data: Record<string, unknown>) {
        posted.push(data);
        if (data.type === 'init') {
          setTimeout(() => {
            (this.listeners['message'] || []).forEach((fn) => fn({ data: { type: 'ready' } }));
          }, 5);
        } else if (data.type === 'synthesize' && data.id === 'aborted-id') {
          setTimeout(() => {
            (this.listeners['message'] || []).forEach((fn) =>
              fn({
                data: {
                  type: 'synthesis_error',
                  id: 'aborted-id',
                  code: 'ABORTED',
                  message: 'Synthesis aborted',
                },
              })
            );
          }, 5);
        } else if (data.type === 'synthesize' && data.id === 'crash-id') {
          setTimeout(() => {
            (this.listeners['error'] || []).forEach((fn) => fn({ message: 'WASM OOM' }));
          }, 5);
        }
      }
      terminate() {
        this.terminated = true;
      }
    }

    const origWindow = globalThis.window;
    const origWorker = globalThis.Worker;
    try {
      (globalThis as unknown as { window: unknown }).window = {};
      (globalThis as unknown as { Worker: unknown }).Worker = MockWorker;

      const engine = new NeuralSpeechEngine({
        id: 'kitten-nano',
        workerFactory: () => {
          crashWorker = new MockWorker();
          return crashWorker as unknown as Worker;
        },
      });
      await engine.prepare(() => {}, new AbortController().signal);

      engine.cancelPending({ belowPriority: 'high' });
      expect(posted.some((m) => m.type === 'cancel_all' && m.belowPriority === 'high')).toBe(true);

      await expect(
        engine.synthesize(
          { id: 'aborted-id', text: 'Preview', lang: 'en', priority: 'high' },
          new AbortController().signal
        )
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(posted.some((m) => m.id === 'aborted-id' && m.priority === 'high')).toBe(true);

      await expect(
        engine.synthesize(
          { id: 'crash-id', text: 'Crash', lang: 'en', priority: 'normal' },
          new AbortController().signal
        )
      ).rejects.toThrow('WASM OOM');
      expect(engine.isReady()).toBe(false);
      expect(crashWorker?.terminated).toBe(true);
    } finally {
      globalThis.window = origWindow;
      globalThis.Worker = origWorker;
    }
  });

  it('ignores non-word boundary events (e.g. sentence boundaries) when mapping words', () => {
    let boundaryCallback: ((e: { charIndex: number; name?: string }) => void) | null = null;
    const origWindow = globalThis.window;
    const origUtt = globalThis.SpeechSynthesisUtterance;

    try {
      class MockUtterance {
        text: string;
        onboundary?: (e: { charIndex: number; name?: string }) => void;
        constructor(t: string) {
          this.text = t;
        }
      }

      globalThis.SpeechSynthesisUtterance =
        MockUtterance as unknown as typeof SpeechSynthesisUtterance;
      globalThis.window = {
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
        speechSynthesis: {
          getVoices: () => [],
          cancel: vi.fn(),
          speak: (utt: MockUtterance) => {
            boundaryCallback = utt.onboundary || null;
          },
        },
      } as unknown as Window & typeof globalThis;

      const engine = new SystemFallbackSpeechEngine();
      const recordedIndices: number[] = [];

      engine.speak('Alpha beta gamma', {
        onWord: (_charIndex, wordIndex) => {
          recordedIndices.push(wordIndex);
        },
      });

      boundaryCallback!({ charIndex: 0, name: 'sentence' });
      boundaryCallback!({ charIndex: 6, name: 'word' });
      boundaryCallback!({ charIndex: 11, name: 'sentence' });
      boundaryCallback!({ charIndex: 11, name: 'word' });

      expect(recordedIndices).toEqual([1, 2]);
    } finally {
      globalThis.window = origWindow;
      globalThis.SpeechSynthesisUtterance = origUtt;
    }
  });
});
