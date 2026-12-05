import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  createSpeechEngine,
  NeuralSpeechEngine,
  SystemFallbackSpeechEngine,
  type SpeechEngine,
} from '../src/lib/tts/engine';

describe('SpeechEngine Interface & System Fallback Voice', () => {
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
    // In node/vitest, window.speechSynthesis is undefined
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

  it('factory selects neural when available, falling back to system when unsupported', async () => {
    const engine = await createSpeechEngine('neural');
    // In node test environment without Web Workers or WASM, it safely returns system fallback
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

    // Mock window.speechSynthesis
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
    // Word 0: 'hello' (0..5)
    // Word 1: '(no' (6..9)
    // Word 2: 'not)' (10..14)
    // Word 3: 'world' (15..20)

    fallbackEngine.speak(text, {
      onWord: (_charIndex, wordIndex) => {
        recordedIndices.push(wordIndex);
      },
    });

    expect(boundaryCallback).not.toBeNull();

    // Browser boundary on 'hello' (charIndex 0)
    boundaryCallback!({ charIndex: 0 });
    // Browser boundary on '(no' skipping open bracket to point to 'n' (charIndex 7)
    boundaryCallback!({ charIndex: 7 });
    // Browser boundary on 'not)' pointing to 'n' (charIndex 10)
    boundaryCallback!({ charIndex: 10 });
    // Browser boundary on 'world' (charIndex 15)
    boundaryCallback!({ charIndex: 15 });

    expect(recordedIndices).toEqual([0, 1, 2, 3]);
  });

  it('NeuralSpeechEngine cleans up abort listeners so post-prepare aborts do not terminate the worker', async () => {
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
            (this.listeners['message'] || []).forEach((fn) => fn({ data: { type: 'ready' } }));
          }, 10);
        }
      }
      terminate() {
        this.terminated = true;
      }
    }

    const origWorker = globalThis.Worker;
    const origWindow = globalThis.window;
    try {
      let createdWorker: MockWorker | null = null;
      (globalThis as unknown as { Worker: unknown }).Worker = class extends MockWorker {
        constructor() {
          super();
          // eslint-disable-next-line @typescript-eslint/no-this-alias
          createdWorker = this;
        }
      };
      (globalThis as unknown as { window: unknown }).window = {};

      const engine = new NeuralSpeechEngine('/tts/v1/worker.js');
      const prepareController = new AbortController();

      await engine.prepare(() => {}, prepareController.signal);
      expect(createdWorker).not.toBeNull();
      expect(createdWorker!.terminated).toBe(false);

      // Aborting the prepare signal AFTER prepare resolves MUST NOT kill the worker
      prepareController.abort();
      expect(createdWorker!.terminated).toBe(false);
      expect((engine as unknown as { worker: unknown }).worker).not.toBeNull();
    } finally {
      globalThis.Worker = origWorker;
      globalThis.window = origWindow;
    }
  });

  it('NeuralSpeechEngine synthesizes and cleans up abort listener upon result', async () => {
    type Listener = (e: unknown) => void;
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
      postMessage(data: { type: string; id?: string }) {
        if (data.type === 'init') {
          setTimeout(() => {
            (this.listeners['message'] || []).forEach((fn) => fn({ data: { type: 'ready' } }));
          }, 5);
        } else if (data.type === 'synthesize') {
          setTimeout(() => {
            (this.listeners['message'] || []).forEach((fn) =>
              fn({
                data: {
                  type: 'synthesis_result',
                  id: data.id,
                  pcm: new Float32Array(100),
                  sampleRate: 24000,
                  wordTimes: [],
                },
              })
            );
          }, 5);
        }
      }
      terminate() {
        this.terminated = true;
      }
    }

    const origWorker = globalThis.Worker;
    const origWindow = globalThis.window;
    try {
      (globalThis as unknown as { Worker: unknown }).Worker = MockWorker;
      (globalThis as unknown as { window: unknown }).window = {};

      const engine = new NeuralSpeechEngine('/tts/v1/worker.js');
      await engine.prepare(() => {}, new AbortController().signal);

      const synthController = new AbortController();
      const res = await engine.synthesize(
        { id: 'chunk-1', text: 'Hello test', lang: 'en', voice: 'baritone' },
        synthController.signal
      );

      expect(res.pcm.length).toBe(100);
      expect(res.sampleRate).toBe(24000);

      // Aborting after completion should not throw
      synthController.abort();
    } finally {
      globalThis.Worker = origWorker;
      globalThis.window = origWindow;
    }
  });

  it('SystemFallbackSpeechEngine applies voice profile pitch/lang and chunks long text sequentially', () => {
    const spokenUtterances: Array<{
      text: string;
      lang: string;
      pitch: number;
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
        voice = null;
        onstart?: () => void;
        onboundary?: (e: { charIndex: number; name?: string }) => void;
        onend?: () => void;
        onerror?: (e: { error: string }) => void;
        constructor(t: string) {
          this.text = t;
        }
      }

      globalThis.SpeechSynthesisUtterance =
        MockUtterance as unknown as typeof SpeechSynthesisUtterance;
      globalThis.window = {
        setInterval: vi.fn(),
        clearInterval: vi.fn(),
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
        speechSynthesis: {
          speaking: false,
          pending: false,
          getVoices: () => [],
          cancel: vi.fn(),
          speak: (u: MockUtterance) => {
            spokenUtterances.push(u);
          },
        },
      } as unknown as Window & typeof globalThis;

      const engine = new SystemFallbackSpeechEngine();
      engine.setVoice('british');

      const longText =
        'First sentence explains architecture cleanly. Second sentence details caching and prewarming behavior across idle frames. Third sentence completes the paragraph well past one hundred eighty characters total.';
      const onEnd = vi.fn();

      engine.speak(longText, { onEnd });

      expect(spokenUtterances.length).toBe(1);
      expect(spokenUtterances[0].lang).toBe('en-GB');
      expect(spokenUtterances[0].pitch).toBe(1.0);

      // Advance chunk 1 -> chunk 2 -> onEnd
      spokenUtterances[0].onend?.();
      expect(spokenUtterances.length).toBe(2);
      spokenUtterances[1].onend?.();
      expect(onEnd).toHaveBeenCalledTimes(1);

      // Verify Baritone & Alto pitches
      engine.setVoice('baritone');
      engine.speak('Short baritone test.', {});
      expect(spokenUtterances[2].pitch).toBe(0.85);
      spokenUtterances[2].onend?.();

      engine.setVoice('alto');
      engine.speak('Short alto test.', {});
      expect(spokenUtterances[3].pitch).toBe(1.15);
    } finally {
      globalThis.window = origWindow;
      globalThis.SpeechSynthesisUtterance = origUtt;
    }
  });

  it('prefers localService OS voices for profiles so boundary word events stay synchronized', () => {
    const spokenUtterances: Array<{
      voice: { name: string } | null;
      lang: string;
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
        voice: { name: string } | null = null;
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
          name: 'Microsoft Libby Online (Natural) - English (United Kingdom)',
          lang: 'en-GB',
          localService: false,
        },
        {
          name: 'Microsoft Aria Online (Natural) - English (United States)',
          lang: 'en-US',
          localService: false,
        },
        {
          name: 'Microsoft Guy Online (Natural) - English (United States)',
          lang: 'en-US',
          localService: false,
        },
        { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true },
        { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true },
        { name: 'Microsoft Hazel - English (United Kingdom)', lang: 'en-GB', localService: true },
      ];

      globalThis.SpeechSynthesisUtterance =
        MockUtterance as unknown as typeof SpeechSynthesisUtterance;
      globalThis.window = {
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
        speechSynthesis: {
          getVoices: () => voices,
          cancel: vi.fn(),
          speak: (u: MockUtterance) => {
            spokenUtterances.push(u);
          },
        },
      } as unknown as Window & typeof globalThis;

      const engine = new SystemFallbackSpeechEngine();

      engine.setVoice('british');
      engine.speak('British profile test.', {});
      expect(spokenUtterances[0].voice?.name).toBe('Microsoft Hazel - English (United Kingdom)');
      spokenUtterances[0].onend?.();

      engine.setVoice('alto');
      engine.speak('Alto profile test.', {});
      expect(spokenUtterances[1].voice?.name).toBe('Microsoft Zira - English (United States)');
      spokenUtterances[1].onend?.();

      engine.setVoice('baritone');
      engine.speak('Baritone profile test.', {});
      expect(spokenUtterances[2].voice?.name).toBe('Microsoft David - English (United States)');
      spokenUtterances[2].onend?.();
    } finally {
      globalThis.window = origWindow;
      globalThis.SpeechSynthesisUtterance = origUtt;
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
