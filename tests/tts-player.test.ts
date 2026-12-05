import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const domino = require('@mixmark-io/domino');

import { LiveAudioPlayer } from '../src/lib/tts/player';

describe('LiveAudioPlayer (On-Device Speech & Subtitle Controller)', () => {
  beforeEach(() => {
    const html = `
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
            <button class="audio-voice-option" data-voice-id="baritone">
              <span class="voice-check">✓</span>
            </button>
            <button class="audio-voice-option" data-voice-id="alto">
              <span class="voice-check hidden">✓</span>
            </button>
            <button class="audio-voice-option" data-voice-id="british">
              <span class="voice-check hidden">✓</span>
            </button>
            <button class="audio-voice-option" data-voice-id="tenor">
              <span class="voice-check hidden">✓</span>
            </button>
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
    const doc = domino.createDocument(html);
    globalThis.document = doc;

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
    const addEventListenerMock = vi.fn((type: string, listener: (e: unknown) => void) => {
      if (!windowListeners[type]) windowListeners[type] = [];
      windowListeners[type].push(listener);
    });
    const removeEventListenerMock = vi.fn((type: string, listener: (e: unknown) => void) => {
      if (windowListeners[type]) {
        windowListeners[type] = windowListeners[type].filter((l) => l !== listener);
      }
    });
    const dispatchEventMock = vi.fn((event: { type: string }) => {
      const handlers = windowListeners[event.type] || [];
      handlers.forEach((h) => h(event));
      return true;
    });

    globalThis.window = {
      setInterval: vi.fn(),
      clearInterval: vi.fn(),
      addEventListener: addEventListenerMock,
      removeEventListener: removeEventListenerMock,
      dispatchEvent: dispatchEventMock,
      matchMedia: vi.fn().mockReturnValue({ matches: false }),
      requestAnimationFrame: vi.fn((cb: () => void) => {
        cb();
        return 1;
      }),
      cancelAnimationFrame: vi.fn(),
      localStorage: mockLocalStorage,
      speechSynthesis: {
        speak: vi.fn(),
        cancel: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        speaking: false,
        paused: false,
        pending: false,
        getVoices: vi.fn().mockReturnValue([]),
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

  it('instantiates as singleton and binds UI elements upon init', () => {
    const player = LiveAudioPlayer.getInstance();
    expect(player).toBeDefined();

    player.init();
    expect(player).toBeInstanceOf(LiveAudioPlayer);
  });

  it('cycles playback speed through predefined rates: 1x, 1.25x, 1.5x, 2x, 0.75x', () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    const speedLabel = document.getElementById('audio-reader-speed-label');
    const mobileSpeedLabel = document.getElementById('mobile-dock-speed-label');

    player.cycleSpeed();
    expect(speedLabel?.textContent).toBe('1.25x');
    expect(mobileSpeedLabel?.textContent).toBe('1.25x');

    player.cycleSpeed();
    expect(speedLabel?.textContent).toBe('1.5x');

    player.cycleSpeed();
    expect(speedLabel?.textContent).toBe('2x');

    player.cycleSpeed();
    expect(speedLabel?.textContent).toBe('0.75x');

    player.cycleSpeed();
    expect(speedLabel?.textContent).toBe('1x');
  });

  it('stops cleanly and resets transport UI and highlights', () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    player.stop();

    const iconPlay = document.getElementById('audio-icon-play');
    const iconPause = document.getElementById('audio-icon-pause');
    const extraControls = document.getElementById('audio-reader-extra-controls');

    expect(iconPlay?.classList.contains('hidden')).toBe(false);
    expect(iconPause?.classList.contains('hidden')).toBe(true);
    expect(extraControls?.classList.contains('hidden')).toBe(true);
  });

  it('attaches row of icon-only skip, stop, and play buttons to each readable block', () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    const controlBars = document.querySelectorAll('.speech-line-controls');
    expect(controlBars.length).toBeGreaterThan(0);

    // Verify each bar has play, stop, and skip icon buttons without text
    controlBars.forEach((bar) => {
      const playBtn = bar.querySelector('.part-listen-btn');
      const stopBtn = bar.querySelector('.speech-stop-btn');
      const skipBtn = bar.querySelector('.speech-skip-btn');

      expect(playBtn).toBeDefined();
      expect(stopBtn).toBeDefined();
      expect(skipBtn).toBeDefined();

      // Button only, no option text
      expect(playBtn?.textContent?.trim()).toBe('');
      expect(stopBtn?.textContent?.trim()).toBe('');
      expect(skipBtn?.textContent?.trim()).toBe('');
    });
  });

  it('enables single-line mode when per-line play button is clicked and stops on line end', async () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    // Spy on player start
    const startSpy = vi.spyOn(player, 'start');

    const line1PlayBtn = document.querySelector(
      '.part-listen-btn[data-block-index="1"]'
    ) as HTMLElement | null;
    expect(line1PlayBtn).not.toBeNull();

    line1PlayBtn?.dispatchEvent(new domino.impl.Event('click', { bubbles: true }));

    expect(startSpy).toHaveBeenCalledWith(1);
    expect((player as unknown as { singleBlockMode: boolean }).singleBlockMode).toBe(true);

    // Stop resets singleBlockMode
    player.stop();
    expect((player as unknown as { singleBlockMode: boolean }).singleBlockMode).toBe(false);
  });

  it('does not trigger or hijack playback when clicking on article prose text', () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    const startSpy = vi.spyOn(player, 'start');

    const p = document.querySelector('article p');
    expect(p).not.toBeNull();

    p?.dispatchEvent(new domino.impl.Event('click', { bubbles: true }));

    // Clicking prose text should never trigger start
    expect(startSpy).not.toHaveBeenCalled();
  });

  it('stops playback when per-line stop button is clicked', () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    const stopSpy = vi.spyOn(player, 'stop');

    const line0StopBtn = document.querySelector(
      '.speech-stop-btn[data-block-index="0"]'
    ) as HTMLElement | null;
    expect(line0StopBtn).not.toBeNull();

    line0StopBtn?.dispatchEvent(new domino.impl.Event('click', { bubbles: true }));

    expect(stopSpy).toHaveBeenCalled();
  });

  it('skips to the next line when per-line skip button is clicked', () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    const startSpy = vi.spyOn(player, 'start');

    const line1SkipBtn = document.querySelector(
      '.speech-skip-btn[data-block-index="1"]'
    ) as HTMLElement | null;
    expect(line1SkipBtn).not.toBeNull();

    line1SkipBtn?.dispatchEvent(new domino.impl.Event('click', { bubbles: true }));

    expect(startSpy).toHaveBeenCalledWith(2);
  });

  it('pauses cleanly via per-line control and resumes immediately from the current word', async () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    // Start playback on block 0
    await player.start(0);
    expect((player as unknown as { isPlaying: boolean }).isPlaying).toBe(true);

    // Simulate playback advancing to word index 3
    player.currentWordIdx = 3;

    // Click per-line button on block 0 to pause
    const line0PlayBtn = document.querySelector(
      '.part-listen-btn[data-block-index="0"]'
    ) as HTMLElement | null;
    expect(line0PlayBtn).not.toBeNull();

    const pauseSpy = vi.spyOn(player, 'pause');
    line0PlayBtn?.dispatchEvent(new domino.impl.Event('click', { bubbles: true }));
    expect(pauseSpy).toHaveBeenCalled();
    expect((player as unknown as { isPaused: boolean }).isPaused).toBe(true);
    expect(player.currentWordIdx).toBe(3);

    // Click per-line button on block 0 again to resume
    const resumeSpy = vi.spyOn(player, 'resume');
    const speakSpy = vi.spyOn(
      player as unknown as { speakCurrentBlock: (idx: number) => Promise<void> },
      'speakCurrentBlock'
    );

    line0PlayBtn?.dispatchEvent(new domino.impl.Event('click', { bubbles: true }));
    expect(resumeSpy).toHaveBeenCalled();
    expect((player as unknown as { isPlaying: boolean }).isPlaying).toBe(true);
    expect(speakSpy).toHaveBeenCalledWith(3);
  });

  it('updates narration speed immediately when cycling speed and resumes from active word without replaying line', async () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    await player.start(1);
    player.currentWordIdx = 4;

    const speakSpy = vi.spyOn(
      player as unknown as { speakCurrentBlock: (idx: number) => Promise<void> },
      'speakCurrentBlock'
    );

    player.cycleSpeed();
    expect((player as unknown as { currentSpeed: number }).currentSpeed).toBe(1.25);
    expect(speakSpy).toHaveBeenCalledWith(4);
  });

  it('manages multi-voice selector modal and switches acoustic profiles with persistence', () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    const modal = document.getElementById('audio-reader-voice-modal');
    expect(modal?.classList.contains('hidden')).toBe(true);

    player.openVoiceModal();
    expect(modal?.classList.contains('hidden')).toBe(false);

    player.closeVoiceModal();
    expect(modal?.classList.contains('hidden')).toBe(true);

    // Switch to Crisp Alto
    player.setVoiceProfile('alto');
    expect(player.getVoiceProfile()).toBe('alto');
    expect(window.localStorage.getItem('pomegranate:tts:voice')).toBe('alto');

    const altoBtn = document.querySelector('.audio-voice-option[data-voice-id="alto"]');
    expect(altoBtn?.getAttribute('aria-checked')).toBe('true');

    // Switch to British Accent
    player.setVoiceProfile('british');
    expect(player.getVoiceProfile()).toBe('british');
    expect(window.localStorage.getItem('pomegranate:tts:voice')).toBe('british');

    const britishBtn = document.querySelector('.audio-voice-option[data-voice-id="british"]');
    expect(britishBtn?.getAttribute('aria-checked')).toBe('true');
  });

  it('switches voice profile mid-playback without drifting word highlights', async () => {
    const p = document.querySelector('article p');
    if (p) {
      p.textContent = 'Alpha beta gamma delta';
    }

    const spokenUtterances: Array<{
      text: string;
      onboundary?: (ev: { charIndex: number; name?: string }) => void;
    }> = [];
    globalThis.window.speechSynthesis.speak = vi.fn((utt: SpeechSynthesisUtterance) => {
      spokenUtterances.push(
        utt as unknown as {
          text: string;
          onboundary?: (ev: { charIndex: number; name?: string }) => void;
        }
      );
    });

    const player = LiveAudioPlayer.getInstance();
    player.init();

    await player.start(1);
    expect(spokenUtterances).toHaveLength(1);

    // Advance highlight to index 2 ('gamma')
    const firstUtt = spokenUtterances[0];
    firstUtt.onboundary?.({ charIndex: 11, name: 'word' });
    expect(player.currentWordIdx).toBe(2);

    // Switch voice profile while playing
    player.setVoiceProfile('alto');
    expect(spokenUtterances).toHaveLength(2);
    expect(spokenUtterances[1].text).toBe('gamma delta');

    // First word of resumed slice ('gamma') stays anchored at index 2, second ('delta') -> 3
    spokenUtterances[1].onboundary?.({ charIndex: 0, name: 'word' });
    expect(player.currentWordIdx).toBe(2);
    spokenUtterances[1].onboundary?.({ charIndex: 6, name: 'word' });
    expect(player.currentWordIdx).toBe(3);
  });

  it('auto-pauses playback when user scrolls manually via wheel or touch', async () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    await player.start(0);
    expect((player as unknown as { isPlaying: boolean }).isPlaying).toBe(true);

    // Clear programmatic scroll lock to simulate user scrolling after auto-scroll-into-view
    (player as unknown as { isProgrammaticScrolling: boolean }).isProgrammaticScrolling = false;

    const pauseSpy = vi.spyOn(player, 'pause');

    // Simulate manual user scroll via wheel
    window.dispatchEvent(new domino.impl.Event('wheel'));

    expect(pauseSpy).toHaveBeenCalled();
    expect((player as unknown as { userScrolledManually: boolean }).userScrolledManually).toBe(
      true
    );
  });

  it('scrubs audio progress directly by block index, updating per-line active state in real time', () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    const allBlocks = document.querySelectorAll('article > *');
    expect(allBlocks.length).toBeGreaterThan(1);

    // Scrub to block 1
    player.handleBlockScrub(1, false);

    expect((player as unknown as { currentBlockIdx: number }).currentBlockIdx).toBe(1);
    expect(allBlocks[1].classList.contains('speech-active-block')).toBe(true);
    expect(allBlocks[0].classList.contains('speech-active-block')).toBe(false);

    // Scrub to block 0
    player.handleBlockScrub(0, false);
    expect((player as unknown as { currentBlockIdx: number }).currentBlockIdx).toBe(0);
    expect(allBlocks[0].classList.contains('speech-active-block')).toBe(true);
    expect(allBlocks[1].classList.contains('speech-active-block')).toBe(false);
  });

  it('displays accurate duration for single-block listen mode vs full-article mode', async () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    const timeDisplay = document.getElementById('audio-reader-time-display');

    // 1. Full article mode: total duration represents all blocks
    (player as unknown as { singleBlockMode: boolean }).singleBlockMode = false;
    (player as unknown as { totalEstimatedSeconds: number }).totalEstimatedSeconds = 60;
    (player as unknown as { elapsedSeconds: number }).elapsedSeconds = 12;
    (player as unknown as { updateTimeDisplay: () => void }).updateTimeDisplay();

    expect(timeDisplay?.textContent).toBe('00:12 / 01:00');

    // 2. Single block mode (per-line listen button): duration is strictly for that single block
    (player as unknown as { singleBlockMode: boolean }).singleBlockMode = true;
    (player as unknown as { currentBlockDuration: number }).currentBlockDuration = 8;
    (player as unknown as { elapsedSeconds: number }).elapsedSeconds = 3;
    (player as unknown as { updateTimeDisplay: () => void }).updateTimeDisplay();

    expect(timeDisplay?.textContent).toBe('00:03 / 00:08');
  });

  it('pre-buffers block N+1 when running in neural mode', async () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    const mockSynth = vi.fn().mockResolvedValue({
      pcm: new Float32Array(24000),
      sampleRate: 24000,
      wordTimes: [{ i: 0, start: 0, end: 1 }],
    });

    (player as unknown as { engine: { id: string; synthesize: typeof mockSynth } }).engine = {
      id: 'neural',
      synthesize: mockSynth,
    };

    // Trigger pre-buffer for block 1
    (
      player as unknown as { startPrebuffering: (nextIdx: number, gen: number) => void }
    ).startPrebuffering(1, 1);

    const prebuf = (
      player as unknown as {
        prebufferedChunk: { blockIdx: number; promise: Promise<unknown> } | null;
      }
    ).prebufferedChunk;
    expect(prebuf).not.toBeNull();
    expect(prebuf?.blockIdx).toBe(1);
    expect(mockSynth).toHaveBeenCalled();
  });

  it('aligns subtitle word highlights back to source DOM word indices when normalizer expands tokens', async () => {
    document.createRange = () => {
      const rangeObj: {
        startContainer: Node | null;
        setStart: (n: Node) => void;
        setEnd: () => void;
      } = {
        startContainer: null,
        setStart(n: Node) {
          this.startContainer = n;
        },
        setEnd() {},
      };
      return rangeObj as unknown as Range;
    };

    const p = document.querySelector('article p');
    if (p) {
      p.textContent = 'Use v2.0 & API today.';
    }

    let capturedOnWord: ((charIdx: number, wordIdx: number) => void) | undefined;
    globalThis.window.speechSynthesis.speak = vi.fn((utt: SpeechSynthesisUtterance) => {
      const u = utt as unknown as {
        onboundary?: (ev: { charIndex: number; name: string; _wordIdx: number }) => void;
      };
      capturedOnWord = (c, w) => u.onboundary?.({ charIndex: c, name: 'word', _wordIdx: w });
    });

    const player = LiveAudioPlayer.getInstance();
    player.init();

    // Start block 1 ('Use v2.0 & API today.' -> normalized to 'Use v2.0 and A P I today.')
    await player.start(1);
    expect(capturedOnWord).toBeDefined();

    // offsets[1] ('v2.0') -> source range index 1 ('v2.0')
    // offsets[2] ('and')  -> source range index 2 ('&')
    // offsets[4] ('P')    -> source range index 3 ('API')
    // offsets[6] ('today.') -> source range index 4 ('today.')
    const synthUtt = (globalThis.window.speechSynthesis.speak as ReturnType<typeof vi.fn>).mock
      .calls[0][0];
    const text = synthUtt.text as string;
    const offsets: number[] = [];
    const re = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) offsets.push(match.index);

    synthUtt.onboundary?.({ charIndex: offsets[1], name: 'word' });
    expect(player.currentWordIdx).toBe(1);

    synthUtt.onboundary?.({ charIndex: offsets[2], name: 'word' });
    expect(player.currentWordIdx).toBe(2);

    synthUtt.onboundary?.({ charIndex: offsets[4], name: 'word' });
    expect(player.currentWordIdx).toBe(3);

    synthUtt.onboundary?.({ charIndex: offsets[6], name: 'word' });
    expect(player.currentWordIdx).toBe(4);
  });

  it('re-binds new DOM transport buttons cleanly when init() runs again after view transition', async () => {
    const player = LiveAudioPlayer.getInstance();
    player.init();

    // Simulate Astro swapping the main listen button with a fresh DOM node
    const oldBtn = document.getElementById('audio-reader-main-btn')!;
    const newBtn = document.createElement('button');
    newBtn.id = 'audio-reader-main-btn';
    oldBtn.parentNode?.replaceChild(newBtn, oldBtn);

    player.init();

    const toggleSpy = vi.spyOn(player, 'togglePlay');
    newBtn.dispatchEvent(new domino.impl.Event('click', { bubbles: true }));
    expect(toggleSpy).toHaveBeenCalledTimes(1);
  });
});
