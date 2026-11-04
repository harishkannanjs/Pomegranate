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
              <button id="audio-reader-speed-btn">
                <span id="audio-reader-speed-label">1x</span>
              </button>
              <button id="audio-reader-stop-btn"></button>
            </div>
          </div>
          <div id="mobile-audio-dock" class="translate-y-full opacity-0">
            <div id="mobile-audio-dock-progress-fill"></div>
            <button id="mobile-audio-dock-play-btn">
              <svg id="mobile-dock-icon-play"></svg>
              <svg id="mobile-dock-icon-pause" class="hidden"></svg>
            </button>
            <span id="mobile-dock-time-display">00:00 / 01:00</span>
            <input type="range" id="mobile-audio-dock-seek-bar" value="0" />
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
    globalThis.window = {
      setInterval: vi.fn(),
      clearInterval: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matchMedia: vi.fn().mockReturnValue({ matches: false }),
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
});
