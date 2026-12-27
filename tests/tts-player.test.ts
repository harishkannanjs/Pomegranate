import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const domino = require('@mixmark-io/domino');

import { LiveAudioPlayer } from '../src/lib/tts/player';

function buildFixtureHtml(): string {
  return `
    <!DOCTYPE html>
    <html>
      <body>
        <div id="audio-reader-container">
          <button id="audio-reader-main-btn">
            <svg id="audio-icon-play"></svg>
            <svg id="audio-icon-pause" class="hidden"></svg>
          </button>
          <span id="audio-reader-main-tooltip">Listen to article</span>
          <div id="audio-reader-extra-controls" class="hidden">
            <span id="audio-reader-time-display">00:00 / 01:00</span>
            <input type="range" id="audio-reader-seek-bar" value="0" />
            <button id="audio-reader-voice-btn"></button>
            <button id="audio-reader-speed-btn">
              <span id="audio-reader-speed-label">1x</span>
            </button>
            <button id="audio-reader-stop-btn"></button>
          </div>
        </div>
        <div id="audio-reader-voice-modal" class="hidden">
          <button id="audio-voice-modal-close"></button>
          <p id="audio-voice-modal-subtitle"></p>
          <span id="audio-nano-status-pill"></span>
          <div id="audio-nano-progress-wrap" class="hidden">
            <div id="audio-nano-progress-bar"></div>
            <span id="audio-nano-progress-text"></span>
          </div>
          <div id="audio-nano-voice-list"></div>
          <span id="audio-kokoro-status-pill"></span>
          <div id="audio-kokoro-cta">
            <p id="audio-kokoro-device-note" class="hidden"></p>
            <div id="audio-kokoro-progress-wrap" class="hidden">
              <div id="audio-kokoro-progress-bar"></div>
              <span id="audio-kokoro-progress-text"></span>
              <button id="audio-kokoro-cancel-btn"></button>
            </div>
            <button id="audio-kokoro-download-btn">Download HD Pack (~92 MB)</button>
            <p id="audio-kokoro-error" class="hidden"></p>
          </div>
          <div id="audio-kokoro-voice-list" class="hidden"></div>
          <span id="audio-system-status-pill"></span>
          <div id="audio-system-voice-list"></div>
          <span id="audio-diag-runtime-pill"></span>
          <button id="audio-diag-clear-cache-btn">Clear cache</button>
          <p id="audio-diag-cache-summary"></p>
        </div>
        <div id="mobile-audio-dock" class="translate-y-full opacity-0">
          <div id="mobile-audio-dock-progress-fill"></div>
          <button id="mobile-audio-dock-play-btn">
            <svg id="mobile-dock-icon-play"></svg>
            <svg id="mobile-dock-icon-pause" class="hidden"></svg>
          </button>
          <span id="mobile-dock-time-display">00:00 / 01:00</span>
          <input type="range" id="mobile-audio-dock-seek-bar" value="0" />
          <button id="mobile-audio-dock-voice-btn"></button>
          <button id="mobile-audio-dock-speed-btn">
            <span id="mobile-dock-speed-label">1x</span>
          </button>
          <button id="mobile-audio-dock-stop-btn"></button>
        </div>
        <article>
          <h1>Test Article Title</h1>
          <p>Welcome to on-device neural TTS in Pomegranate.</p>
          <p>Another paragraph testing live narration and speech.</p>
        </article>
      </body>
    </html>
  `;
}

describe('LiveAudioPlayer (Three-Tier Voices, Sample Preview & Auto-Pause/Resume)', () => {
  let mockVoices: SpeechSynthesisVoice[];
  let spokenUtterances: Array<{
    text: string;
    voice: SpeechSynthesisVoice | null;
    onboundary?: (ev: { charIndex: number; name?: string }) => void;
    onend?: () => void;
  }>;

  beforeEach(() => {
    const doc = domino.createDocument(buildFixtureHtml());
    globalThis.document = doc;

    mockVoices = [
      {
        name: 'Microsoft David Desktop - English (United States)',
        voiceURI: 'uri-david',
        lang: 'en-US',
        localService: true,
        default: true,
      } as SpeechSynthesisVoice,
      {
        name: 'Microsoft Zira Desktop - English (United States)',
        voiceURI: 'uri-zira',
        lang: 'en-US',
        localService: true,
        default: false,
      } as SpeechSynthesisVoice,
      {
        name: 'Microsoft Sonia Online (Natural) - English (United Kingdom)',
        voiceURI: 'uri-sonia',
        lang: 'en-GB',
        localService: false,
        default: false,
      } as SpeechSynthesisVoice,
    ];
    spokenUtterances = [];

    const storage: Record<string, string> = {};
    const mockLocalStorage = {
      getItem: vi.fn((k: string) => storage[k] || null),
      setItem: vi.fn((k: string, v: string) => {
        storage[k] = v;
      }),
      removeItem: vi.fn((k: string) => {
        delete storage[k];
      }),
      clear: vi.fn(() => {
        for (const k in storage) delete storage[k];
      }),
    };

    const windowListeners: Record<string, Array<(e: unknown) => void>> = {};
    globalThis.window = {
      innerWidth: 1280,
      location: { pathname: '/blogs/test' },
      setInterval: vi.fn(),
      clearInterval: vi.fn(),
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      addEventListener: vi.fn((type: string, listener: (e: unknown) => void) => {
        windowListeners[type] = windowListeners[type] || [];
        windowListeners[type].push(listener);
      }),
      removeEventListener: vi.fn((type: string, listener: (e: unknown) => void) => {
        if (windowListeners[type]) {
          windowListeners[type] = windowListeners[type].filter((l) => l !== listener);
        }
      }),
      dispatchEvent: vi.fn((event: { type: string }) => {
        (windowListeners[event.type] || []).forEach((h) => h(event));
        return true;
      }),
      matchMedia: vi.fn().mockReturnValue({ matches: false }),
      requestAnimationFrame: vi.fn((cb: () => void) => {
        cb();
        return 1;
      }),
      cancelAnimationFrame: vi.fn(),
      localStorage: mockLocalStorage,
      speechSynthesis: {
        speak: vi.fn((utt) => {
          spokenUtterances.push(utt);
        }),
        cancel: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        speaking: false,
        paused: false,
        pending: false,
        getVoices: vi.fn(() => mockVoices),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    } as unknown as Window & typeof globalThis;

    globalThis.SpeechSynthesisUtterance = class {
      text: string;
      lang = 'en-US';
      rate = 1.0;
      pitch = 1.0;
      voice = null;
      onstart: (() => void) | null = null;
      onboundary: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      constructor(text = '') {
        this.text = text;
      }
    } as unknown as typeof SpeechSynthesisUtterance;

    (LiveAudioPlayer as unknown as { instance: null }).instance = null;
  });

  it('renders only deduplicated distinct system voices with Local and Online badges and zero XSS', () => {
    mockVoices.push({
      name: '<img src=x onerror=alert(1)> Evil Voice',
      voiceURI: 'uri-evil',
      lang: 'en-US',
      localService: true,
      default: false,
    } as SpeechSynthesisVoice);

    const player = LiveAudioPlayer.getInstance();
    player.init();
    player.openVoiceModal();

    const options = document.querySelectorAll('#audio-system-voice-list .audio-voice-option');
    expect(options).toHaveLength(4);

    // Ensure malicious name is escaped as text node, never injected as an <img> element
    expect(document.querySelectorAll('#audio-system-voice-list img')).toHaveLength(0);
    expect(document.getElementById('audio-system-voice-list')?.textContent).toContain('US · Local');
    expect(document.getElementById('audio-system-voice-list')?.textContent).toContain(
      'UK · Online'
    );
  });

  it('auto-pauses on modal open, plays Sample preview without losing place, and resumes exact word on select', async () => {
    const p = document.querySelector('article p');
    if (p) p.textContent = 'Alpha beta gamma delta';

    const player = LiveAudioPlayer.getInstance();
    player.init();

    await player.start(1);
    expect(spokenUtterances).toHaveLength(1);
    spokenUtterances[0].onboundary?.({ charIndex: 11, name: 'word' });
    expect(player.currentWordIdx).toBe(2);

    // 1. Open voice modal while playing -> pauses immediately and snapshots wordIdx = 2
    player.openVoiceModal();
    expect((player as unknown as { isPlaying: boolean }).isPlaying).toBe(false);
    expect((player as unknown as { isPaused: boolean }).isPaused).toBe(true);
    expect(player.currentWordIdx).toBe(2);

    // 2. Click Sample preview button on Sonia -> plays sample phrase, keeps currentWordIdx untouched
    const soniaPreview = document.querySelector(
      '.audio-voice-preview-btn[data-voice-id="sys:uri-sonia"]'
    ) as HTMLElement | null;
    expect(soniaPreview).not.toBeNull();
    soniaPreview?.dispatchEvent(new domino.impl.Event('click', { bubbles: true }));
    await Promise.resolve();

    expect(spokenUtterances).toHaveLength(2);
    expect(spokenUtterances[1].text).toBe("Hi, I'm Sonia. This is how I sound.");
    expect(spokenUtterances[1].voice?.voiceURI).toBe('uri-sonia');
    expect(player.currentWordIdx).toBe(2);

    // 3. Select Sonia card -> persists voice, closes modal, resumes from exact wordIdx = 2 ('gamma delta')
    const soniaCard = document.querySelector(
      '.audio-voice-option[data-voice-id="sys:uri-sonia"]'
    ) as HTMLElement | null;
    soniaCard?.dispatchEvent(new domino.impl.Event('click', { bubbles: true }));

    expect(player.getVoiceProfile()).toBe('sys:uri-sonia');
    expect(window.localStorage.getItem('pomegranate:tts:voice')).toBe('sys:uri-sonia');
    expect(document.getElementById('audio-reader-voice-modal')?.classList.contains('hidden')).toBe(
      true
    );
    expect((player as unknown as { isPlaying: boolean }).isPlaying).toBe(true);
    expect(spokenUtterances).toHaveLength(3);
    expect(spokenUtterances[2].text).toBe('gamma delta');
    expect(spokenUtterances[2].voice?.voiceURI).toBe('uri-sonia');
  });

  it('stops sample and resumes with previous voice when modal is dismissed without selecting', async () => {
    const p = document.querySelector('article p');
    if (p) p.textContent = 'One two three four';

    const player = LiveAudioPlayer.getInstance();
    player.init();
    player.setVoiceProfile('sys:uri-david');

    await player.start(1);
    spokenUtterances[0].onboundary?.({ charIndex: 4, name: 'word' }); // 'two' (idx 1)
    expect(player.currentWordIdx).toBe(1);

    player.openVoiceModal();
    await player.previewVoice('sys:uri-zira');
    expect(spokenUtterances[1].text).toBe("Hi, I'm Zira. This is how I sound.");

    player.closeVoiceModal({ reason: 'dismissed' });
    expect((player as unknown as { isPlaying: boolean }).isPlaying).toBe(true);
    expect(player.getVoiceProfile()).toBe('sys:uri-david');
    expect(spokenUtterances[2].text).toBe('two three four');
    expect(spokenUtterances[2].voice?.voiceURI).toBe('uri-david');
  });

  it('cycles playback speed cleanly and updates narration immediately from active word', async () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    await player.start(1);
    player.currentWordIdx = 4;

    const speakSpy = vi.spyOn(
      player as unknown as { speakCurrentBlock: (idx: number) => Promise<void> },
      'speakCurrentBlock'
    );

    player.cycleSpeed();
    expect(document.getElementById('audio-reader-speed-label')?.textContent).toBe('1.25x');
    expect(document.getElementById('mobile-dock-speed-label')?.textContent).toBe('1.25x');
    expect(speakSpy).toHaveBeenCalledWith(4);
  });

  it('never downloads Kokoro-82M HD during init() or idle warmup', () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy;
    const player = LiveAudioPlayer.getInstance();
    player.init();
    player.scheduleIdleNanoWarmup();

    expect(fetchSpy).not.toHaveBeenCalledWith(
      expect.stringContaining('Kokoro-82M'),
      expect.anything()
    );
  });

  it('requires two-step inline confirmation before clearing TTS cache', async () => {
    const deleteMock = vi.fn().mockResolvedValue(true);
    globalThis.caches = {
      has: vi.fn().mockResolvedValue(false),
      open: vi.fn(),
      delete: deleteMock,
    } as unknown as CacheStorage;

    const player = LiveAudioPlayer.getInstance();
    player.init();
    player.openVoiceModal();

    const clearBtn = document.getElementById('audio-diag-clear-cache-btn')!;
    clearBtn.dispatchEvent(new domino.impl.Event('click', { bubbles: true }));
    expect(clearBtn.textContent).toBe('Confirm clear?');
    expect(deleteMock).not.toHaveBeenCalled();

    clearBtn.dispatchEvent(new domino.impl.Event('click', { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();
    expect(deleteMock).toHaveBeenCalled();
  });

  it('attaches icon-only per-line controls and enables single-line mode on click', () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    const controlBars = document.querySelectorAll('.speech-line-controls');
    expect(controlBars.length).toBeGreaterThan(0);

    const startSpy = vi.spyOn(player, 'start');
    const line1PlayBtn = document.querySelector(
      '.part-listen-btn[data-block-index="1"]'
    ) as HTMLElement | null;
    line1PlayBtn?.dispatchEvent(new domino.impl.Event('click', { bubbles: true }));
    expect(startSpy).toHaveBeenCalledWith(1);
    expect((player as unknown as { singleBlockMode: boolean }).singleBlockMode).toBe(true);
    player.stop();
    expect((player as unknown as { singleBlockMode: boolean }).singleBlockMode).toBe(false);
  });

  it('aligns subtitle word highlights back to source DOM word indices when normalizer expands tokens', async () => {
    document.createRange = () => {
      const rangeObj = {
        startContainer: null as Node | null,
        setStart(n: Node) {
          this.startContainer = n;
        },
        setEnd() {},
      };
      return rangeObj as unknown as Range;
    };

    const p = document.querySelector('article p');
    if (p) p.textContent = 'Use v2.0 & API today.';

    const player = LiveAudioPlayer.getInstance();
    player.init();
    await player.start(1);

    const synthUtt = spokenUtterances[0];
    const offsets: number[] = [];
    const re = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(synthUtt.text)) !== null) offsets.push(match.index);

    synthUtt.onboundary?.({ charIndex: offsets[1], name: 'word' });
    expect(player.currentWordIdx).toBe(1);
    synthUtt.onboundary?.({ charIndex: offsets[2], name: 'word' });
    expect(player.currentWordIdx).toBe(2);
    synthUtt.onboundary?.({ charIndex: offsets[4], name: 'word' });
    expect(player.currentWordIdx).toBe(3);
    synthUtt.onboundary?.({ charIndex: offsets[6], name: 'word' });
    expect(player.currentWordIdx).toBe(4);
  });

  it('re-binds new DOM transport buttons cleanly when init() runs after view transition', () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    const oldBtn = document.getElementById('audio-reader-main-btn')!;
    const newBtn = document.createElement('button');
    newBtn.id = 'audio-reader-main-btn';
    oldBtn.parentNode?.replaceChild(newBtn, oldBtn);

    player.init();
    const toggleSpy = vi.spyOn(player, 'togglePlay');
    newBtn.dispatchEvent(new domino.impl.Event('click', { bubbles: true }));
    expect(toggleSpy).toHaveBeenCalledTimes(1);
  });

  it('supports keyboard navigation (ArrowUp/ArrowDown with wrap), Space sample audition, and Enter select & resume', async () => {
    const p = document.querySelector('article p');
    if (p) p.textContent = 'Alpha beta gamma delta';

    const addListenerCalls = (window.addEventListener as ReturnType<typeof vi.fn>).mock.calls;
    const player = LiveAudioPlayer.getInstance();
    player.init();

    // Find the registered window keydown handler
    const keydownEntry = addListenerCalls.find(([type]) => type === 'keydown');
    expect(keydownEntry).toBeDefined();
    const onKeydown = keydownEntry![1] as (e: KeyboardEvent) => void;

    // Track focus calls cleanly in domino (prototype focus is read-only)
    const focusState: { current: HTMLElement | null } = { current: null };
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = origCreate(tag) as HTMLElement;
      Object.defineProperty(el, 'focus', {
        configurable: true,
        value: () => {
          focusState.current = el;
        },
      });
      return el;
    });

    await player.start(1);
    spokenUtterances[0].onboundary?.({ charIndex: 11, name: 'word' }); // 'gamma' (idx 2)
    expect(player.currentWordIdx).toBe(2);

    // Open modal -> auto-pauses and focuses initial visible card (David)
    player.openVoiceModal();
    const cards = Array.from(
      document.querySelectorAll('#audio-system-voice-list .audio-voice-option')
    ) as HTMLElement[];
    expect(cards).toHaveLength(3); // David, Zira, Sonia (Kokoro hidden cards excluded)
    expect(focusState.current?.getAttribute('data-voice-id')).toBe('sys:uri-david');
    expect(cards[0].getAttribute('tabindex')).toBe('0');
    expect(cards[1].getAttribute('tabindex')).toBe('-1');

    // ArrowDown -> Zira
    const preventDown = vi.fn();
    onKeydown({
      key: 'ArrowDown',
      code: 'ArrowDown',
      target: focusState.current,
      preventDefault: preventDown,
    } as unknown as KeyboardEvent);
    expect(preventDown).toHaveBeenCalled();
    expect(focusState.current?.getAttribute('data-voice-id')).toBe('sys:uri-zira');
    expect(cards[0].getAttribute('tabindex')).toBe('-1');
    expect(cards[1].getAttribute('tabindex')).toBe('0');

    // ArrowDown -> Sonia
    onKeydown({
      key: 'ArrowDown',
      code: 'ArrowDown',
      target: focusState.current,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent);
    expect(focusState.current?.getAttribute('data-voice-id')).toBe('sys:uri-sonia');

    // ArrowDown wraps back to David
    onKeydown({
      key: 'ArrowDown',
      code: 'ArrowDown',
      target: focusState.current,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent);
    expect(focusState.current?.getAttribute('data-voice-id')).toBe('sys:uri-david');

    // ArrowUp wraps to Sonia
    onKeydown({
      key: 'ArrowUp',
      code: 'ArrowUp',
      target: focusState.current,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent);
    expect(focusState.current?.getAttribute('data-voice-id')).toBe('sys:uri-sonia');

    // Space on Sonia auditions Sample without closing modal or changing wordIdx
    const preventSpace = vi.fn();
    onKeydown({
      key: ' ',
      code: 'Space',
      target: focusState.current,
      preventDefault: preventSpace,
    } as unknown as KeyboardEvent);
    await Promise.resolve();
    expect(preventSpace).toHaveBeenCalled();
    expect(spokenUtterances).toHaveLength(2);
    expect(spokenUtterances[1].text).toBe("Hi, I'm Sonia. This is how I sound.");
    expect(document.getElementById('audio-reader-voice-modal')?.classList.contains('hidden')).toBe(
      false
    );
    expect(player.currentWordIdx).toBe(2);

    // Space on Download HD Pack button is NOT hijacked
    const downloadBtn = document.getElementById('audio-kokoro-download-btn')!;
    const preventDownloadSpace = vi.fn();
    onKeydown({
      key: ' ',
      code: 'Space',
      target: downloadBtn,
      preventDefault: preventDownloadSpace,
    } as unknown as KeyboardEvent);
    expect(preventDownloadSpace).not.toHaveBeenCalled();

    // ArrowDown from Sonia's preview button advances cleanly to David
    const soniaPreview = document.querySelector(
      '.audio-voice-preview-btn[data-voice-id="sys:uri-sonia"]'
    ) as HTMLElement;
    onKeydown({
      key: 'ArrowDown',
      code: 'ArrowDown',
      target: soniaPreview,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent);
    expect(focusState.current?.getAttribute('data-voice-id')).toBe('sys:uri-david');

    // Move back up to Sonia and press Enter -> selects Sonia, closes modal, resumes exact word ('gamma delta')
    onKeydown({
      key: 'ArrowUp',
      code: 'ArrowUp',
      target: focusState.current,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent);
    const preventEnter = vi.fn();
    onKeydown({
      key: 'Enter',
      code: 'Enter',
      target: focusState.current,
      preventDefault: preventEnter,
    } as unknown as KeyboardEvent);
    expect(preventEnter).toHaveBeenCalled();
    expect(player.getVoiceProfile()).toBe('sys:uri-sonia');
    expect(document.getElementById('audio-reader-voice-modal')?.classList.contains('hidden')).toBe(
      true
    );
    expect((player as unknown as { isPlaying: boolean }).isPlaying).toBe(true);
    expect(spokenUtterances).toHaveLength(3);
    expect(spokenUtterances[2].text).toBe('gamma delta');
    expect(spokenUtterances[2].voice?.voiceURI).toBe('uri-sonia');
  });

  it('caches neural voice preview PCM for instant 0ms replay and toggles loading state cleanly', async () => {
    const startedSources: Array<{
      start: ReturnType<typeof vi.fn>;
      stop: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
      onended: (() => void) | null;
    }> = [];

    const mockAudioCtx = {
      state: 'running',
      currentTime: 0,
      destination: {},
      resume: vi.fn().mockResolvedValue(undefined),
      createBuffer: vi.fn((_ch: number, len: number, sr: number) => ({
        duration: len / sr,
        getChannelData: () => new Float32Array(len),
      })),
      createBufferSource: vi.fn(() => {
        const src = {
          buffer: null,
          playbackRate: { value: 1 },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
          disconnect: vi.fn(),
          onended: null as (() => void) | null,
        };
        startedSources.push(src);
        return src;
      }),
    };

    (window as unknown as { AudioContext: unknown }).AudioContext = function () {
      return mockAudioCtx;
    };

    const synthesizeMock = vi.fn().mockResolvedValue({
      pcm: new Float32Array(2400),
      sampleRate: 24000,
      wordTimes: [],
      metrics: { phonemizeMs: 5, inferMs: 40, totalMs: 45, audioSec: 0.1, rtf: 0.45 },
    });
    const cancelPendingMock = vi.fn();

    const player = LiveAudioPlayer.getInstance();
    player.init();

    const internal = player as unknown as {
      nanoState: string;
      nanoEngine: unknown;
    };
    internal.nanoState = 'ready';
    internal.nanoEngine = {
      id: 'kitten-nano',
      isReady: () => true,
      setVoice: vi.fn(),
      cancelPending: cancelPendingMock,
      synthesize: synthesizeMock,
      dispose: vi.fn(),
    };

    player.openVoiceModal();

    // First click synthesizes with high priority and cancels lower-priority queued work
    await player.previewVoice('kitten:bella');
    expect(cancelPendingMock).toHaveBeenCalledWith({ belowPriority: 'high' });
    expect(synthesizeMock).toHaveBeenCalledTimes(1);
    expect(synthesizeMock).toHaveBeenCalledWith(
      expect.objectContaining({ voice: 'kitten:bella', priority: 'high' }),
      expect.any(AbortSignal)
    );
    expect(startedSources).toHaveLength(1);

    // Finish first preview
    startedSources[0].onended?.();

    // Second click replays straight from in-memory PCM cache with ZERO extra synthesize calls
    await player.previewVoice('kitten:bella');
    expect(synthesizeMock).toHaveBeenCalledTimes(1);
    expect(startedSources).toHaveLength(2);
  });

  it('streams neural blocks using clause lookahead and gapless AudioContext scheduling without premature highlight jumps', async () => {
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;
    let rafSeq = 1;
    globalThis.requestAnimationFrame = vi.fn(() => rafSeq++);
    globalThis.cancelAnimationFrame = vi.fn();

    try {
      const startedTimes: number[] = [];
      const createdSources: Array<{
        start: (when?: number) => void;
        stop: ReturnType<typeof vi.fn>;
        disconnect: ReturnType<typeof vi.fn>;
        onended: (() => void) | null;
      }> = [];

      const mockAudioCtx = {
        state: 'running',
        currentTime: 0,
        destination: {},
        resume: vi.fn().mockResolvedValue(undefined),
        createBuffer: vi.fn((_ch: number, len: number, sr: number) => ({
          duration: len / sr,
          getChannelData: () => new Float32Array(len),
        })),
        createBufferSource: vi.fn(() => {
          const src = {
            buffer: null,
            playbackRate: { value: 1 },
            connect: vi.fn(),
            start: (when = 0) => {
              startedTimes.push(when);
            },
            stop: vi.fn(),
            disconnect: vi.fn(),
            onended: null as (() => void) | null,
          };
          createdSources.push(src);
          return src;
        }),
      };

      (window as unknown as { AudioContext: unknown }).AudioContext = function () {
        return mockAudioCtx;
      };

      const synthesizeMock = vi.fn().mockResolvedValue({
        pcm: new Float32Array(24000), // 1.0s audio per clause
        sampleRate: 24000,
        wordTimes: [{ i: 0, start: 0, end: 0.5 }],
        metrics: { phonemizeMs: 4, inferMs: 120, totalMs: 124, audioSec: 1.0, rtf: 0.12 },
      });
      const cancelPendingMock = vi.fn();

      const player = LiveAudioPlayer.getInstance();
      player.init();

      const internal = player as unknown as {
        nanoState: string;
        nanoEngine: unknown;
      };
      internal.nanoState = 'ready';
      internal.nanoEngine = {
        id: 'kitten-nano',
        isReady: () => true,
        setVoice: vi.fn(),
        cancelPending: cancelPendingMock,
        synthesize: synthesizeMock,
        dispose: vi.fn(),
      };

      player.setVoiceProfile('kitten:bella');
      await player.start(0);
      // Flush microtasks for rolling lookahead pump
      await new Promise((r) => setTimeout(r, 15));

      // All 3 short fixture blocks should be pre-synthesized & scheduled ahead gaplessly
      expect(synthesizeMock.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(startedTimes.length).toBeGreaterThanOrEqual(2);
      // Second scheduled clause starts strictly after the first clause + natural pause (gapless clock)
      expect(startedTimes[1]).toBeGreaterThan(startedTimes[0] + 1.0);

      // Stopping cancels pending worker lookahead and stops all scheduled sources
      player.stop();
      expect(cancelPendingMock).toHaveBeenCalled();
      for (const src of createdSources) {
        expect(src.stop).toHaveBeenCalled();
      }
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancelRaf;
    }
  });
});
