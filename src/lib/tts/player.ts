/**
 * player.ts
 * Real-time on-device Live Audio Player for Pomegranate.
 * Coordinates ArticleReader DOM extraction, TextNormalizer, SpeechEngine,
 * HighlightRenderer (CSS Custom Highlight API), and Player UI.
 */

import { extractArticleReadableBlocks, type ArticleBlock } from './article-reader';
import { normalizeTextForSpeech } from './normalizer';
import { createSpeechEngine, SystemFallbackSpeechEngine, type SpeechEngine } from './engine';
import { HighlightRenderer } from './highlight-renderer';
import { getRelativePath } from '@/site.config';

export interface PlayerElements {
  container: HTMLElement | null;
  mainBtn: HTMLButtonElement | null;
  iconPlay: SVGElement | null;
  iconPause: SVGElement | null;
  tooltip: HTMLElement | null;
  extraControls: HTMLElement | null;
  timeDisplay: HTMLElement | null;
  seekBar: HTMLInputElement | null;
  speedBtn: HTMLButtonElement | null;
  speedLabel: HTMLElement | null;
  stopBtn: HTMLButtonElement | null;
  voiceBtn: HTMLButtonElement | null;
  voiceModal: HTMLElement | null;
  voiceModalClose: HTMLButtonElement | null;
  mobileDock: HTMLElement | null;
  mobilePlayBtn: HTMLButtonElement | null;
  mobileIconPlay: SVGElement | null;
  mobileIconPause: SVGElement | null;
  mobileTimeDisplay: HTMLElement | null;
  mobileSeekBar: HTMLInputElement | null;
  mobileProgressFill: HTMLElement | null;
  mobileSpeedBtn: HTMLButtonElement | null;
  mobileSpeedLabel: HTMLElement | null;
  mobileStopBtn: HTMLButtonElement | null;
  mobileVoiceBtn: HTMLButtonElement | null;
}
declare global {
  interface Window {
    liveAudioPlayer?: LiveAudioPlayer;
    initLiveAudioReader?: () => void;
  }
}

export class LiveAudioPlayer {
  private static instance: LiveAudioPlayer | null = null;

  private elements: PlayerElements | null = null;
  private engine: SpeechEngine | null = null;
  private highlightRenderer: HighlightRenderer;
  private blocks: ArticleBlock[] = [];
  private blockDurations: number[] = [];
  private currentBlockDuration = 0;
  private currentBlockIdx = 0;
  public currentWordIdx = 0;
  private isPlaying = false;
  private isPaused = false;
  private singleBlockMode = false;
  private playbackGeneration = 0;
  private currentSpeed = 1.0;
  private speeds = [1, 1.25, 1.5, 2, 0.75];
  private speedIndex = 0;
  private currentVoiceProfile = 'baritone';
  private isAutoFollowEnabled = true;
  private userScrolledManually = false;
  private isProgrammaticScrolling = false;
  private scrollTimeout: number | null = null;
  private abortController: AbortController | null = null;
  private elapsedSeconds = 0;
  private totalEstimatedSeconds = 0;
  private clockInterval: number | null = null;
  private audioCtx: AudioContext | null = null;
  private activeSources: AudioBufferSourceNode[] = [];
  private currentRafId: number | null = null;
  private isScrubbing = false;
  private globalListenersAttached = false;
  private boundDomElements = new WeakSet<object>();
  private prebufferedChunk: {
    blockIdx: number;
    promise: Promise<import('./engine').SpeechSynthesisResult>;
    generation: number;
    abortController: AbortController;
  } | null = null;
  public isInitialized = false;

  public static getInstance(): LiveAudioPlayer {
    if (!LiveAudioPlayer.instance) {
      LiveAudioPlayer.instance = new LiveAudioPlayer();
    }
    return LiveAudioPlayer.instance;
  }

  constructor() {
    this.highlightRenderer = new HighlightRenderer();
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const saved = window.localStorage.getItem('pomegranate:tts:voice');
        if (saved) this.currentVoiceProfile = saved;
      } catch {}
    }
  }

  public init(): void {
    if (typeof document === 'undefined') return;

    // If article DOM was swapped out (e.g. Two-Pane navigation), stop active stale playback cleanly
    if ((this.isPlaying || this.isPaused) && this.blocks[0]?.element && !document.contains(this.blocks[0].element)) {
      this.stop();
    }

    this.bindElements();
    if (!this.elements?.container || !this.elements?.mainBtn) {
      if (typeof window !== 'undefined') {
        setTimeout(() => {
          this.bindElements();
          if (this.elements?.container && this.elements?.mainBtn) {
            this.attachEventListeners();
            this.isInitialized = true;
            this.extractBlocks();
          }
        }, 50);
      }
      return;
    }

    this.attachEventListeners();
    this.isInitialized = true;
    this.extractBlocks();
  }

  private bindElements(): void {
    this.elements = {
      container: document.getElementById('audio-reader-container'),
      mainBtn: document.getElementById('audio-reader-main-btn') as HTMLButtonElement | null,
      iconPlay: document.getElementById('audio-icon-play') as SVGElement | null,
      iconPause: document.getElementById('audio-icon-pause') as SVGElement | null,
      tooltip: document.getElementById('audio-reader-main-tooltip'),
      extraControls: document.getElementById('audio-reader-extra-controls'),
      timeDisplay: document.getElementById('audio-reader-time-display'),
      seekBar: document.getElementById('audio-reader-seek-bar') as HTMLInputElement | null,
      speedBtn: document.getElementById('audio-reader-speed-btn') as HTMLButtonElement | null,
      speedLabel: document.getElementById('audio-reader-speed-label'),
      stopBtn: document.getElementById('audio-reader-stop-btn') as HTMLButtonElement | null,
      voiceBtn: document.getElementById('audio-reader-voice-btn') as HTMLButtonElement | null,
      voiceModal: document.getElementById('audio-reader-voice-modal'),
      voiceModalClose: document.getElementById('audio-voice-modal-close') as HTMLButtonElement | null,
      mobileDock: document.getElementById('mobile-audio-dock'),
      mobilePlayBtn: document.getElementById('mobile-audio-dock-play-btn') as HTMLButtonElement | null,
      mobileIconPlay: document.getElementById('mobile-dock-icon-play') as SVGElement | null,
      mobileIconPause: document.getElementById('mobile-dock-icon-pause') as SVGElement | null,
      mobileTimeDisplay: document.getElementById('mobile-dock-time-display'),
      mobileSeekBar: document.getElementById('mobile-audio-dock-seek-bar') as HTMLInputElement | null,
      mobileProgressFill: document.getElementById('mobile-audio-dock-progress-fill'),
      mobileSpeedBtn: document.getElementById('mobile-audio-dock-speed-btn') as HTMLButtonElement | null,
      mobileSpeedLabel: document.getElementById('mobile-dock-speed-label'),
      mobileStopBtn: document.getElementById('mobile-audio-dock-stop-btn') as HTMLButtonElement | null,
      mobileVoiceBtn: document.getElementById('mobile-audio-dock-voice-btn') as HTMLButtonElement | null,
    };
  }

  private extractBlocks(): void {
    const articleEl =
      document.querySelector('article') ||
      document.querySelector('.prose') ||
      document.querySelector('main');

    if (!articleEl) {
      this.blocks = [];
      this.blockDurations = [];
      return;
    }

    this.blocks = extractArticleReadableBlocks(articleEl as HTMLElement);

    // Calculate accurate duration per block and total duration
    let totalSec = 0;
    this.blockDurations = this.blocks.map((b) => {
      const words = b.text.trim().split(/\s+/).filter(Boolean).length;
      const sec = Math.max(1, Math.round(words * 0.35));
      totalSec += sec;
      return sec;
    });

    this.totalEstimatedSeconds = Math.max(5, totalSec);
    this.currentBlockDuration = this.blockDurations[0] || 1;

    // Configure seek bars for direct block scrubbing
    if (this.elements?.seekBar) {
      this.elements.seekBar.min = '0';
      this.elements.seekBar.max = String(Math.max(1, this.blocks.length - 1));
      this.elements.seekBar.step = '1';
    }
    if (this.elements?.mobileSeekBar) {
      this.elements.mobileSeekBar.min = '0';
      this.elements.mobileSeekBar.max = String(Math.max(1, this.blocks.length - 1));
      this.elements.mobileSeekBar.step = '1';
    }

    this.updateTimeDisplay();
    this.attachBlockControls();
  }

  public attachBlockControls(): void {
    if (typeof document === 'undefined') return;

    this.blocks.forEach((block, idx) => {
      if (!block.element) return;

      block.element.classList.add('speech-part-block');

      const children = Array.from(block.element.children);
      let controls = children.find((c) => c.classList.contains('speech-line-controls')) as HTMLElement | undefined;
      if (!controls) {
        controls = document.createElement('div');
        controls.className = 'speech-line-controls';
        controls.setAttribute('role', 'group');
        controls.setAttribute('aria-label', 'Section audio controls');
        controls.setAttribute('data-block-index', String(idx));

        // 1. Play / Listen icon button (button only, no option text)
        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'part-listen-btn';
        playBtn.setAttribute('data-block-index', String(idx));
        playBtn.title = 'Listen from this line';
        playBtn.setAttribute('aria-label', 'Listen from this line');
        playBtn.innerHTML = `
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-3 h-3 pointer-events-none">
            <polygon points="6 3 20 12 6 21 6 3"></polygon>
          </svg>
        `;

        // 2. Stop / Pause icon button (button only, no option text)
        const stopBtn = document.createElement('button');
        stopBtn.type = 'button';
        stopBtn.className = 'speech-stop-btn';
        stopBtn.setAttribute('data-block-index', String(idx));
        stopBtn.title = 'Stop narration';
        stopBtn.setAttribute('aria-label', 'Stop narration');
        stopBtn.innerHTML = `
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-2.5 h-2.5 pointer-events-none">
            <rect x="4" y="4" width="16" height="16"></rect>
          </svg>
        `;

        // 3. Skip icon button (button only, no option text)
        const skipBtn = document.createElement('button');
        skipBtn.type = 'button';
        skipBtn.className = 'speech-skip-btn';
        skipBtn.setAttribute('data-block-index', String(idx));
        skipBtn.title = 'Skip to next section';
        skipBtn.setAttribute('aria-label', 'Skip to next section');
        skipBtn.innerHTML = `
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-3 h-3 pointer-events-none">
            <polygon points="5 4 15 12 5 20 5 4"></polygon>
            <line x1="19" y1="5" x2="19" y2="19" stroke="currentColor" stroke-width="2.5"></line>
          </svg>
        `;

        controls.appendChild(playBtn);
        controls.appendChild(stopBtn);
        controls.appendChild(skipBtn);
        block.element.appendChild(controls);
      }
    });

    this.updateBlockControlsUI();
  }

  public updateBlockControlsUI(): void {
    if (typeof document === 'undefined') return;

    document.querySelectorAll('.part-listen-btn').forEach((btn) => {
      const el = btn as HTMLElement;
      const idx = parseInt(el.getAttribute('data-block-index') || '-1', 10);
      if (idx === this.currentBlockIdx && this.isPlaying) {
        el.classList.add('is-playing');
        el.innerHTML = `
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-3 h-3 pointer-events-none">
            <rect x="6" y="4" width="4" height="16"></rect>
            <rect x="14" y="4" width="4" height="16"></rect>
          </svg>
        `;
        el.title = 'Pause narration';
        el.setAttribute('aria-label', 'Pause narration');
      } else {
        el.classList.remove('is-playing');
        el.innerHTML = `
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-3 h-3 pointer-events-none">
            <polygon points="6 3 20 12 6 21 6 3"></polygon>
          </svg>
        `;
        el.title =
          idx === this.currentBlockIdx && this.isPaused
            ? 'Resume narration'
            : 'Listen from this line';
        el.setAttribute(
          'aria-label',
          idx === this.currentBlockIdx && this.isPaused
            ? 'Resume narration'
            : 'Listen from this line'
        );
      }
    });

    document.querySelectorAll('.speech-stop-btn').forEach((btn) => {
      const el = btn as HTMLElement;
      const idx = parseInt(el.getAttribute('data-block-index') || '-1', 10);
      if (idx === this.currentBlockIdx && (this.isPlaying || this.isPaused)) {
        el.classList.add('is-active-stop');
      } else {
        el.classList.remove('is-active-stop');
      }
    });
  }

  public skipToBlock(blockIdx: number): void {
    if (this.blocks.length === 0) this.extractBlocks();
    const nextIdx = Math.max(0, Math.min(this.blocks.length - 1, blockIdx));
    this.start(nextIdx);
  }

  private attachEventListeners(): void {
    if (!this.elements) return;

    const bindOnce = (el: HTMLElement | null | undefined, fn: (target: HTMLElement) => void) => {
      if (!el || this.boundDomElements.has(el)) return;
      this.boundDomElements.add(el);
      fn(el);
    };

    // 1. Main Listen Button (Desktop)
    bindOnce(this.elements.mainBtn, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.togglePlay();
      });
    });

    // 2. Mobile Dock Play Button
    bindOnce(this.elements.mobilePlayBtn, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.togglePlay();
      });
    });

    // 3. Stop Buttons
    bindOnce(this.elements.stopBtn, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.stop();
      });
    });
    bindOnce(this.elements.mobileStopBtn, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.stop();
      });
    });

    // 4. Speed Buttons
    bindOnce(this.elements.speedBtn, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cycleSpeed();
      });
    });
    bindOnce(this.elements.mobileSpeedBtn, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cycleSpeed();
      });
    });

    // 4b. Voice Modal Buttons
    bindOnce(this.elements.voiceBtn, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openVoiceModal();
      });
    });
    bindOnce(this.elements.mobileVoiceBtn, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openVoiceModal();
      });
    });
    bindOnce(this.elements.voiceModalClose, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeVoiceModal();
      });
    });
    bindOnce(this.elements.voiceModal, (el) => {
      el.addEventListener('click', (e) => {
        if (e.target === el) {
          this.closeVoiceModal();
        }
      });
    });

    // 5. Seek Sliders (Direct block-level progression & real-time line highlighting)
    const onScrub = (valStr: string, commit: boolean) => {
      this.isScrubbing = !commit;
      const targetIdx = Math.round(parseFloat(valStr) || 0);
      this.handleBlockScrub(targetIdx, commit);
    };

    bindOnce(this.elements.seekBar, (el) => {
      el.addEventListener('input', (e) => {
        onScrub((e.target as HTMLInputElement).value, false);
      });
      el.addEventListener('change', (e) => {
        onScrub((e.target as HTMLInputElement).value, true);
      });
    });
    bindOnce(this.elements.mobileSeekBar, (el) => {
      el.addEventListener('input', (e) => {
        onScrub((e.target as HTMLInputElement).value, false);
      });
      el.addEventListener('change', (e) => {
        onScrub((e.target as HTMLInputElement).value, true);
      });
    });

    if (this.globalListenersAttached) {
      return;
    }
    this.globalListenersAttached = true;

    // 7. Auto-follow scroll alignment with auto-pause on manual user scrolling
    const onManualScroll = () => {
      if (this.isPlaying && !this.isProgrammaticScrolling) {
        this.userScrolledManually = true;
        this.highlightRenderer.markUserScrolled();
        this.pause();
      }
    };
    window.addEventListener('wheel', onManualScroll, { passive: true });
    window.addEventListener('touchmove', onManualScroll, { passive: true });

    // 8. Keyboard shortcuts: Space toggles, Escape stops or closes voice modal
    window.addEventListener('keydown', (e) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target as HTMLElement)?.isContentEditable
      ) {
        return;
      }

      if (e.key === 'Escape') {
        if (this.elements?.voiceModal && !this.elements.voiceModal.classList.contains('hidden')) {
          e.preventDefault();
          this.closeVoiceModal();
          return;
        }
        if (this.isPlaying || this.isPaused) {
          e.preventDefault();
          this.stop();
        }
      } else if (e.code === 'Space' && (this.isPlaying || this.isPaused)) {
        e.preventDefault();
        this.togglePlay();
      }
    });

    // Delegated Section Action Buttons (Skip, Stop/Resume, Play per block/line, and Voice Options)
    document.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const voiceOpt = target.closest('.audio-voice-option') as HTMLElement | null;
      if (voiceOpt) {
        e.preventDefault();
        e.stopPropagation();
        const vId = voiceOpt.getAttribute('data-voice-id');
        if (vId) {
          this.setVoiceProfile(vId);
        }
        return;
      }

      const playBtn = target.closest('.part-listen-btn') as HTMLElement | null;
      if (playBtn) {
        e.preventDefault();
        e.stopPropagation();
        const idx = parseInt(playBtn.getAttribute('data-block-index') || '-1', 10);
        if (idx >= 0) {
          if (this.isPlaying && this.currentBlockIdx === idx) {
            this.pause();
          } else if (this.isPaused && this.currentBlockIdx === idx) {
            this.resume();
          } else {
            this.singleBlockMode = true;
            this.currentBlockIdx = idx;
            this.currentBlockDuration = this.blockDurations[idx] || 1;
            this.elapsedSeconds = 0;
            this.updateTimeDisplay();
            this.start(idx);
          }
        }
        return;
      }

      const stopBtn = target.closest('.speech-stop-btn') as HTMLElement | null;
      if (stopBtn) {
        e.preventDefault();
        e.stopPropagation();
        this.stop();
        return;
      }

      const skipBtn = target.closest('.speech-skip-btn') as HTMLElement | null;
      if (skipBtn) {
        e.preventDefault();
        e.stopPropagation();
        const idx = parseInt(skipBtn.getAttribute('data-block-index') || '-1', 10);
        if (idx >= 0 && idx < this.blocks.length - 1) {
          const wasSingle = this.singleBlockMode;
          this.singleBlockMode = wasSingle;
          this.start(idx + 1);
        } else {
          this.stop();
        }
        return;
      }
    });
    // 9. Page Lifecycle cleanup
    document.addEventListener('astro:before-swap', () => this.stop());
    window.addEventListener('beforeunload', () => this.stop());
  }

  public async togglePlay(): Promise<void> {
    if (!this.isInitialized || this.blocks.length === 0) {
      this.init();
    }

    if (this.isPlaying) {
      this.pause();
    } else if (this.isPaused) {
      this.resume();
    } else {
      this.singleBlockMode = false;
      await this.start(this.currentBlockIdx);
    }
  }

  public async start(startBlockIdx = 0): Promise<void> {
    if (this.blocks.length === 0) {
      this.extractBlocks();
    }
    if (this.blocks.length === 0) return;

    this.currentBlockIdx = Math.max(0, Math.min(this.blocks.length - 1, startBlockIdx));
    this.isPlaying = true;
    this.isPaused = false;
    this.isScrubbing = false;
    this.userScrolledManually = false;
    this.highlightRenderer.resumeAutoFollow();

    if (this.singleBlockMode) {
      this.currentBlockDuration = this.blockDurations[this.currentBlockIdx] || 1;
      this.elapsedSeconds = 0;
    } else {
      let priorSec = 0;
      for (let i = 0; i < this.currentBlockIdx; i++) {
        priorSec += this.blockDurations[i] || 0;
      }
      this.elapsedSeconds = priorSec;
    }

    this.updateControlsUI(true);
    this.updateProgressUI();
    this.startClock();
    this.dispatchState('playing');
    this.setupMediaSession();

    if (typeof window !== 'undefined') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx && !this.audioCtx) {
        try {
          this.audioCtx = new AudioCtx();
        } catch {
          try {
            this.audioCtx = new (AudioCtx as any)();
          } catch {}
        }
      }
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        this.audioCtx.resume().catch(() => {});
      }
    }

    if (!this.engine) {
      const workerUrl = getRelativePath('/tts/v1/worker.js');
      this.engine = await createSpeechEngine('neural', workerUrl);
      if (this.engine.setVoice) {
        this.engine.setVoice(this.currentVoiceProfile);
      }
    } else if (this.engine.setVoice) {
      this.engine.setVoice(this.currentVoiceProfile);
    }

    if (this.engine.id === 'neural') {
      try {
        const prepareController = new AbortController();
        await this.engine.prepare(() => {}, prepareController.signal);
      } catch (err) {
        console.warn('[AudioReader] Neural engine prepare failed, falling back to system engine:', err);
        this.engine = new SystemFallbackSpeechEngine();
      }
    }

    if (!this.isPlaying) return;
    this.speakCurrentBlock();
  }

  private async speakCurrentBlock(fromWordIdx = 0): Promise<void> {
    if (this.currentBlockIdx >= this.blocks.length) {
      this.stop();
      return;
    }

    const b = this.blocks[this.currentBlockIdx];
    if (!b) {
      this.stop();
      return;
    }

    const allWords = b.text.trim().split(/\s+/).filter(Boolean);
    const validFromWordIdx = Math.max(0, Math.min(allWords.length > 0 ? allWords.length - 1 : 0, fromWordIdx));

    if (allWords.length > 0 && fromWordIdx >= allWords.length) {
      this.currentBlockIdx++;
      this.currentWordIdx = 0;
      this.speakCurrentBlock(0);
      return;
    }

    const wordsToSpeak = validFromWordIdx > 0 ? allWords.slice(validFromWordIdx) : allWords;
    const rawText = wordsToSpeak.join(' ');
    const norm = normalizeTextForSpeech(rawText);
    const spokenText = norm.normalizedText;

    // Map expanded/normalized spoken whitespace tokens accurately back to source DOM word ranges
    const spokenTokens = spokenText.trim().split(/\s+/).filter(Boolean);
    const spokenToSourceMap: number[] = [];
    for (let s = 0; s < wordsToSpeak.length; s++) {
      const tokenNorm = normalizeTextForSpeech(wordsToSpeak[s]).normalizedText.trim();
      const tokenCount = Math.max(1, tokenNorm ? tokenNorm.split(/\s+/).filter(Boolean).length : 1);
      for (let k = 0; k < tokenCount; k++) {
        spokenToSourceMap.push(s);
      }
    }
    const mapSpokenToRangeIdx = (spokenWordIdx: number): number => {
      const clampedSpoken = Math.max(0, spokenWordIdx);
      let relSource: number;
      if (spokenToSourceMap.length === spokenTokens.length && spokenToSourceMap.length > 0) {
        relSource = spokenToSourceMap[Math.min(spokenToSourceMap.length - 1, clampedSpoken)];
      } else if (spokenTokens.length > 1 && wordsToSpeak.length > 1) {
        // Fallback proportional mapping when cross-token patterns (e.g. "-40 °C") collapse tokens
        const ratio = clampedSpoken / Math.max(1, spokenTokens.length - 1);
        relSource = Math.round(ratio * (wordsToSpeak.length - 1));
      } else {
        relSource = clampedSpoken;
      }
      const maxIdx = b.ranges && b.ranges.length > 0 ? b.ranges.length - 1 : Math.max(0, allWords.length - 1);
      return Math.min(maxIdx, Math.max(0, validFromWordIdx + relSource));
    };

    if (!spokenText.trim()) {
      this.currentBlockIdx++;
      this.currentWordIdx = 0;
      this.speakCurrentBlock(0);
      return;
    }

    // Immediately cancel and abort any previous in-flight utterance to avoid queuing or overlaps
    if (this.abortController) {
      this.abortController.abort();
    }
    this.abortController = new AbortController();

    for (const source of this.activeSources) {
      try {
        source.stop();
        source.disconnect();
      } catch {}
    }
    this.activeSources = [];

    if (this.currentRafId) {
      cancelAnimationFrame(this.currentRafId);
      this.currentRafId = null;
    }

    const engine = this.engine;
    if (engine && 'cancel' in engine && typeof engine.cancel === 'function') {
      engine.cancel();
    }

    const blockGen = ++this.playbackGeneration;

    this.scrollBlockIntoView(b.element);

    if (b.element) {
      document.querySelectorAll('.speech-active-block').forEach((el) => el.classList.remove('speech-active-block'));
      b.element.classList.add('speech-active-block');
    }
    if (b.ranges && b.ranges.length > 0) {
      const initialWordIdx = Math.min(b.ranges.length - 1, validFromWordIdx);
      this.currentWordIdx = initialWordIdx;
      const range = b.ranges[initialWordIdx];
      const element = range.startContainer?.parentElement as HTMLElement | null;
      this.highlightRenderer.highlightWord({ wordIndex: initialWordIdx, range, element });
      this.scrollRangeIntoView(range);
    }
    this.updateBlockControlsUI();
    this.updateProgressUI();

    if (engine && engine.id === 'neural' && this.audioCtx) {
      try {
        const res = await engine.synthesize(
          {
            id: `block-${this.currentBlockIdx}-${validFromWordIdx}`,
            text: spokenText,
            lang: 'en',
            voice: this.currentVoiceProfile,
          },
          this.abortController.signal
        );

        if (!this.isPlaying || this.playbackGeneration !== blockGen) return;

        // Accurate block duration calculated from synthesized PCM
        const exactBlockSec = Math.max(1, Math.round(res.pcm.length / (res.sampleRate || 24000)));
        this.blockDurations[this.currentBlockIdx] = exactBlockSec;
        if (this.singleBlockMode) {
          this.currentBlockDuration = exactBlockSec;
          this.updateTimeDisplay();
        }

        const buffer = this.audioCtx.createBuffer(1, res.pcm.length, res.sampleRate || 24000);
        buffer.getChannelData(0).set(res.pcm);
        const source = this.audioCtx.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = this.currentSpeed;

        // Route directly to output speakers
        source.connect(this.audioCtx.destination);

        this.activeSources.push(source);
        source.start();

        // Audio Pre-buffering for Neural Voice Chunks:
        // Proactively synthesize Block N+1 while Block N is playing
        const nextBlockIdx = this.currentBlockIdx + 1;
        if (!this.singleBlockMode && nextBlockIdx < this.blocks.length) {
          this.startPrebuffering(nextBlockIdx, blockGen);
        }

        const wordTimes = res.wordTimes || [];
        const blockStartTime = this.audioCtx.currentTime;

        const checkSync = () => {
          if (!this.isPlaying || !this.audioCtx || this.playbackGeneration !== blockGen) return;
          const elapsed = (this.audioCtx.currentTime - blockStartTime) * this.currentSpeed;

          let foundIdx = -1;
          for (const wt of wordTimes) {
            if (elapsed >= wt.start && elapsed < wt.end) {
              foundIdx = wt.i;
              break;
            }
          }

          if (foundIdx >= 0) {
            const actualWordIdx = mapSpokenToRangeIdx(foundIdx);
            if (actualWordIdx !== this.currentWordIdx) {
              this.currentWordIdx = actualWordIdx;
              if (b.ranges && actualWordIdx < b.ranges.length) {
                const range = b.ranges[actualWordIdx];
                const element = range.startContainer?.parentElement as HTMLElement | null;
                this.highlightRenderer.highlightWord({ wordIndex: actualWordIdx, range, element });
                this.scrollRangeIntoView(range);
              }
              this.updateProgressUI();
            }
          }

          this.currentRafId = requestAnimationFrame(checkSync);
        };
        this.currentRafId = requestAnimationFrame(checkSync);

        source.onended = () => {
          if (this.playbackGeneration !== blockGen) return;
          if (this.currentRafId) cancelAnimationFrame(this.currentRafId);
          const idx = this.activeSources.indexOf(source);
          if (idx !== -1) this.activeSources.splice(idx, 1);
          if (this.isPlaying) {
            if (this.singleBlockMode) {
              this.stop();
              return;
            }

            const nextIdx = this.currentBlockIdx + 1;
            if (nextIdx >= this.blocks.length) {
              this.stop();
              return;
            }

            // Zero-latency transition using pre-buffered next block
            if (
              this.prebufferedChunk &&
              this.prebufferedChunk.blockIdx === nextIdx &&
              this.prebufferedChunk.generation === blockGen
            ) {
              const prebuf = this.prebufferedChunk;
              this.prebufferedChunk = null;
              this.currentBlockIdx = nextIdx;
              this.currentWordIdx = 0;
              this.playPrebufferedBlock(prebuf.promise);
              return;
            }

            this.currentBlockIdx = nextIdx;
            this.currentWordIdx = 0;
            this.speakCurrentBlock(0);
          }
        };
        return;
      } catch (err) {
        if (this.abortController?.signal.aborted) return;
        console.warn('[AudioReader] Neural playback error, falling back to speech voice:', err);
        this.engine = new SystemFallbackSpeechEngine();
      }
    }

    // System fallback path
    const fallbackEngine = this.engine;
    if (fallbackEngine && 'speak' in fallbackEngine && typeof fallbackEngine.speak === 'function') {
      fallbackEngine.speak(spokenText, {
        rate: this.currentSpeed,
        onWord: (_charIndex: number, wordIdx: number) => {
          if (this.playbackGeneration !== blockGen || !this.isPlaying) return;
          const targetIdx = mapSpokenToRangeIdx(wordIdx);
          this.currentWordIdx = targetIdx;
          if (b.ranges && b.ranges.length > 0 && targetIdx < b.ranges.length) {
            const range = b.ranges[targetIdx];
            const element = range.startContainer?.parentElement as HTMLElement | null;
            this.highlightRenderer.highlightWord({ wordIndex: targetIdx, range, element });
            this.scrollRangeIntoView(range);
          }
          this.updateProgressUI();
        },
        onEnd: () => {
          if (this.playbackGeneration !== blockGen || !this.isPlaying) return;
          if (this.singleBlockMode) {
            this.stop();
            return;
          }
          this.currentBlockIdx++;
          this.currentWordIdx = 0;
          if (this.currentBlockIdx < this.blocks.length) {
            setTimeout(() => {
              if (this.isPlaying) {
                this.speakCurrentBlock(0);
              }
            }, 60);
          } else {
            this.stop();
          }
        },
        onError: (err: unknown) => {
          if (this.playbackGeneration !== blockGen || !this.isPlaying) return;
          console.warn('[AudioReader] Live playback warning on block', this.currentBlockIdx, err);
          if (this.singleBlockMode) {
            this.stop();
            return;
          }
          if (this.isPlaying && this.currentBlockIdx < this.blocks.length - 1) {
            this.currentBlockIdx++;
            this.currentWordIdx = 0;
            setTimeout(() => {
              if (this.isPlaying) {
                this.speakCurrentBlock(0);
              }
            }, 80);
          } else {
            this.stop();
          }
        },
      });
    }
  }

  private startPrebuffering(nextIdx: number, generation: number): void {
    if (this.prebufferedChunk) {
      this.prebufferedChunk.abortController.abort();
      this.prebufferedChunk = null;
    }

    const nextBlock = this.blocks[nextIdx];
    if (!nextBlock) return;

    const words = nextBlock.text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return;

    const norm = normalizeTextForSpeech(words.join(' '));
    const spokenText = norm.normalizedText;
    if (!spokenText.trim()) return;

    const prebufAbort = new AbortController();
    const promise = this.engine!.synthesize(
      {
        id: `block-${nextIdx}-0`,
        text: spokenText,
        lang: 'en',
        voice: this.currentVoiceProfile,
      },
      prebufAbort.signal
    );

    this.prebufferedChunk = {
      blockIdx: nextIdx,
      promise,
      generation,
      abortController: prebufAbort,
    };
  }

  private async playPrebufferedBlock(
    promise: Promise<import('./engine').SpeechSynthesisResult>
  ): Promise<void> {
    if (!this.isPlaying) return;

    const blockGen = ++this.playbackGeneration;
    const b = this.blocks[this.currentBlockIdx];
    if (!b) {
      this.stop();
      return;
    }

    this.scrollBlockIntoView(b.element);

    if (b.element) {
      document.querySelectorAll('.speech-active-block').forEach((el) => el.classList.remove('speech-active-block'));
      b.element.classList.add('speech-active-block');
    }
    if (b.ranges && b.ranges.length > 0) {
      this.currentWordIdx = 0;
      const range = b.ranges[0];
      const element = range.startContainer?.parentElement as HTMLElement | null;
      this.highlightRenderer.highlightWord({ wordIndex: 0, range, element });
      this.scrollRangeIntoView(range);
    }
    this.updateBlockControlsUI();
    this.updateProgressUI();

    try {
      const res = await promise;
      if (!this.isPlaying || this.playbackGeneration !== blockGen || !this.audioCtx) return;

      const exactBlockSec = Math.max(1, Math.round(res.pcm.length / (res.sampleRate || 24000)));
      this.blockDurations[this.currentBlockIdx] = exactBlockSec;

      const buffer = this.audioCtx.createBuffer(1, res.pcm.length, res.sampleRate || 24000);
      buffer.getChannelData(0).set(res.pcm);
      const source = this.audioCtx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = this.currentSpeed;

      // Route directly to output speakers so audio playback is guaranteed
      source.connect(this.audioCtx.destination);

      this.activeSources.push(source);
      source.start();

      // Immediately pre-buffer the block after this one (Block N+2)
      const nextIdx = this.currentBlockIdx + 1;
      if (!this.singleBlockMode && nextIdx < this.blocks.length && this.engine?.id === 'neural') {
        this.startPrebuffering(nextIdx, blockGen);
      }

      const wordTimes = res.wordTimes || [];
      const blockStartTime = this.audioCtx.currentTime;

      const checkSync = () => {
        if (!this.isPlaying || !this.audioCtx || this.playbackGeneration !== blockGen) return;
        const elapsed = (this.audioCtx.currentTime - blockStartTime) * this.currentSpeed;

        let foundIdx = -1;
        for (const wt of wordTimes) {
          if (elapsed >= wt.start && elapsed < wt.end) {
            foundIdx = wt.i;
            break;
          }
        }

        if (foundIdx >= 0 && foundIdx !== this.currentWordIdx) {
          this.currentWordIdx = foundIdx;
          if (b.ranges && foundIdx < b.ranges.length) {
            const range = b.ranges[foundIdx];
            const element = range.startContainer?.parentElement as HTMLElement | null;
            this.highlightRenderer.highlightWord({ wordIndex: foundIdx, range, element });
            this.scrollRangeIntoView(range);
          }
          this.updateProgressUI();
        }

        this.currentRafId = requestAnimationFrame(checkSync);
      };
      this.currentRafId = requestAnimationFrame(checkSync);

      source.onended = () => {
        if (this.playbackGeneration !== blockGen) return;
        if (this.currentRafId) cancelAnimationFrame(this.currentRafId);
        const idx = this.activeSources.indexOf(source);
        if (idx !== -1) this.activeSources.splice(idx, 1);

        if (this.isPlaying) {
          if (this.singleBlockMode) {
            this.stop();
            return;
          }
          const afterIdx = this.currentBlockIdx + 1;
          if (afterIdx >= this.blocks.length) {
            this.stop();
            return;
          }

          if (
            this.prebufferedChunk &&
            this.prebufferedChunk.blockIdx === afterIdx &&
            this.prebufferedChunk.generation === blockGen
          ) {
            const nextPrebuf = this.prebufferedChunk;
            this.prebufferedChunk = null;
            this.currentBlockIdx = afterIdx;
            this.currentWordIdx = 0;
            this.playPrebufferedBlock(nextPrebuf.promise);
            return;
          }

          this.currentBlockIdx = afterIdx;
          this.currentWordIdx = 0;
          this.speakCurrentBlock(0);
        }
      };
    } catch {
      if (this.isPlaying && this.playbackGeneration === blockGen) {
        this.speakCurrentBlock(0);
      }
    }
  }

  public pause(): void {
    if (!this.isPlaying) return;

    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    if (this.prebufferedChunk) {
      this.prebufferedChunk.abortController.abort();
      this.prebufferedChunk = null;
    }

    for (const source of this.activeSources) {
      try {
        source.stop();
        source.disconnect();
      } catch {}
    }
    this.activeSources = [];

    if (this.currentRafId) {
      cancelAnimationFrame(this.currentRafId);
      this.currentRafId = null;
    }

    const engine = this.engine;
    if (engine && 'cancel' in engine && typeof engine.cancel === 'function') {
      engine.cancel();
    }

    this.isPlaying = false;
    this.isPaused = true;
    this.isScrubbing = false;
    this.stopClock();
    this.updateControlsUI(false);
    this.updateBlockControlsUI();
    this.dispatchState('paused');
  }

  public resume(): void {
    if (!this.isPaused) return;

    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    this.isPlaying = true;
    this.isPaused = false;
    this.isScrubbing = false;
    this.userScrolledManually = false;
    this.highlightRenderer.resumeAutoFollow();
    this.startClock();
    this.updateControlsUI(true);
    this.updateBlockControlsUI();
    this.dispatchState('playing');

    const resumeWord = Math.max(0, this.currentWordIdx);
    this.speakCurrentBlock(resumeWord);
  }

  public stop(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    if (this.prebufferedChunk) {
      this.prebufferedChunk.abortController.abort();
      this.prebufferedChunk = null;
    }

    for (const source of this.activeSources) {
      try {
        source.stop();
        source.disconnect();
      } catch {}
    }
    this.activeSources = [];

    if (this.currentRafId) {
      cancelAnimationFrame(this.currentRafId);
      this.currentRafId = null;
    }

    const engine = this.engine;
    if (engine && 'cancel' in engine && typeof engine.cancel === 'function') {
      engine.cancel();
    }

    if (typeof document !== 'undefined') {
      document.querySelectorAll('.speech-active-block').forEach((el) => el.classList.remove('speech-active-block'));
    }
    this.highlightRenderer.clear();
    this.isPlaying = false;
    this.isPaused = false;
    this.isScrubbing = false;
    this.singleBlockMode = false;
    this.currentBlockIdx = 0;
    this.currentWordIdx = 0;
    this.elapsedSeconds = 0;
    this.userScrolledManually = false;

    this.stopClock();
    this.updateControlsUI(false);
    this.updateProgressUI();
    this.dispatchState('stopped');
  }

  public cycleSpeed(): void {
    this.speedIndex = (this.speedIndex + 1) % this.speeds.length;
    this.currentSpeed = this.speeds[this.speedIndex];

    const label = `${this.currentSpeed}x`;
    if (this.elements?.speedLabel) this.elements.speedLabel.textContent = label;
    if (this.elements?.mobileSpeedLabel) this.elements.mobileSpeedLabel.textContent = label;

    if (this.isPlaying) {
      const resumeWord = Math.max(0, this.currentWordIdx);
      this.speakCurrentBlock(resumeWord);
    }
  }

  public handleBlockScrub(targetIdx: number, commit = false): void {
    if (this.blocks.length === 0) return;
    targetIdx = Math.max(0, Math.min(this.blocks.length - 1, targetIdx));

    this.currentBlockIdx = targetIdx;
    this.currentWordIdx = 0;
    this.singleBlockMode = false;

    // Calculate elapsed seconds across prior blocks
    let priorSec = 0;
    for (let i = 0; i < targetIdx; i++) {
      priorSec += this.blockDurations[i] || 0;
    }
    this.elapsedSeconds = priorSec;

    // Update active line highlight in real time
    if (typeof document !== 'undefined') {
      document.querySelectorAll('.speech-active-block').forEach((el) => el.classList.remove('speech-active-block'));
    }
    const targetBlock = this.blocks[targetIdx];
    if (targetBlock?.element) {
      targetBlock.element.classList.add('speech-active-block');
      this.scrollBlockIntoView(targetBlock.element);
    }

    if (targetBlock?.ranges && targetBlock.ranges.length > 0) {
      const range = targetBlock.ranges[0];
      const element = range.startContainer?.parentElement as HTMLElement | null;
      this.highlightRenderer.highlightWord({ wordIndex: 0, range, element });
    }

    this.updateBlockControlsUI();
    this.updateTimeDisplay();
    this.updateProgressUI();

    if (this.prebufferedChunk) {
      this.prebufferedChunk.abortController.abort();
      this.prebufferedChunk = null;
    }

    if (commit && this.isPlaying) {
      this.speakCurrentBlock(0);
    }
  }

  public seekToRatio(ratio: number): void {
    if (this.blocks.length === 0) return;
    const targetIdx = Math.floor(Math.max(0, Math.min(1, ratio)) * (this.blocks.length - 1));
    this.handleBlockScrub(targetIdx, true);
  }

  private updateControlsUI(playing: boolean): void {
    if (!this.elements) return;

    if (playing) {
      this.elements.iconPlay?.classList.add('hidden');
      this.elements.iconPause?.classList.remove('hidden');
      this.elements.extraControls?.classList.remove('hidden');
      this.elements.extraControls?.classList.add('inline-flex');
      if (this.elements.tooltip) this.elements.tooltip.textContent = 'Pause narration';

      // Mobile dock
      this.elements.mobileIconPlay?.classList.add('hidden');
      this.elements.mobileIconPause?.classList.remove('hidden');
      this.elements.mobileDock?.classList.remove('translate-y-full', 'opacity-0', 'pointer-events-none');
      this.elements.mobileDock?.classList.add('translate-y-0', 'opacity-100');
    } else {
      this.elements.iconPlay?.classList.remove('hidden');
      this.elements.iconPause?.classList.add('hidden');
      if (this.elements.tooltip) {
        this.elements.tooltip.textContent = this.isPaused ? 'Resume narration' : 'Listen to article';
      }

      // Mobile dock
      this.elements.mobileIconPlay?.classList.remove('hidden');
      this.elements.mobileIconPause?.classList.add('hidden');
      if (!this.isPaused) {
        this.elements.mobileDock?.classList.add('translate-y-full', 'opacity-0', 'pointer-events-none');
        this.elements.mobileDock?.classList.remove('translate-y-0', 'opacity-100');
        this.elements.extraControls?.classList.add('hidden');
        this.elements.extraControls?.classList.remove('inline-flex');
      }
    }
    this.updateBlockControlsUI();
  }

  private updateProgressUI(): void {
    if (!this.elements || this.blocks.length === 0) return;

    if (this.singleBlockMode) {
      const blockDur = Math.max(1, this.currentBlockDuration || this.blockDurations[this.currentBlockIdx] || 1);
      const pct = Math.min(100, (this.elapsedSeconds / blockDur) * 100);
      if (!this.isScrubbing) {
        if (this.elements.seekBar) this.elements.seekBar.value = String(this.currentBlockIdx);
        if (this.elements.mobileSeekBar) this.elements.mobileSeekBar.value = String(this.currentBlockIdx);
      }
      if (this.elements.mobileProgressFill) {
        this.elements.mobileProgressFill.style.width = `${pct}%`;
      }
    } else {
      const progressPct = Math.min(100, (this.currentBlockIdx / Math.max(1, this.blocks.length - 1)) * 100);
      if (!this.isScrubbing) {
        if (this.elements.seekBar) this.elements.seekBar.value = String(this.currentBlockIdx);
        if (this.elements.mobileSeekBar) this.elements.mobileSeekBar.value = String(this.currentBlockIdx);
      }
      if (this.elements.mobileProgressFill) {
        this.elements.mobileProgressFill.style.width = `${progressPct}%`;
      }
    }

    this.updateTimeDisplay();
  }

  private updateTimeDisplay(): void {
    let elapsedStr: string;
    let totalStr: string;

    if (this.singleBlockMode) {
      const blockDur = Math.max(1, this.currentBlockDuration || this.blockDurations[this.currentBlockIdx] || 1);
      const elapsed = Math.min(blockDur, Math.max(0, this.elapsedSeconds));
      elapsedStr = this.formatTime(elapsed);
      totalStr = this.formatTime(blockDur);
    } else {
      const total = Math.max(1, this.totalEstimatedSeconds);
      const elapsed = Math.min(total, Math.max(0, this.elapsedSeconds));
      elapsedStr = this.formatTime(elapsed);
      totalStr = this.formatTime(total);
    }

    const text = `${elapsedStr} / ${totalStr}`;
    if (this.elements?.timeDisplay) this.elements.timeDisplay.textContent = text;
    if (this.elements?.mobileTimeDisplay) this.elements.mobileTimeDisplay.textContent = text;
  }

  private formatTime(sec: number): string {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m.toString().padStart(2, '0')}:${rem.toString().padStart(2, '0')}`;
  }

  private startClock(): void {
    this.stopClock();
    this.clockInterval = window.setInterval(() => {
      this.elapsedSeconds++;
      if (this.singleBlockMode) {
        const blockDur = Math.max(1, this.currentBlockDuration || this.blockDurations[this.currentBlockIdx] || 1);
        if (this.elapsedSeconds > blockDur) {
          this.elapsedSeconds = blockDur;
        }
      } else if (this.elapsedSeconds >= this.totalEstimatedSeconds) {
        this.totalEstimatedSeconds = this.elapsedSeconds + 15;
      }
      this.updateTimeDisplay();
    }, 1000);
  }

  private stopClock(): void {
    if (this.clockInterval) {
      window.clearInterval(this.clockInterval);
      this.clockInterval = null;
    }
  }

  private scrollBlockIntoView(el: HTMLElement): void {
    if (!this.isAutoFollowEnabled || this.userScrolledManually || typeof window === 'undefined') return;

    this.markProgrammaticScroll();

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    try {
      el.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'center',
      });
    } catch {}
  }

  private markProgrammaticScroll(): void {
    this.isProgrammaticScrolling = true;
    if (this.scrollTimeout) {
      const clearFn = typeof window !== 'undefined' && window.clearTimeout ? window.clearTimeout : clearTimeout;
      clearFn(this.scrollTimeout);
    }
    const setFn = typeof window !== 'undefined' && window.setTimeout ? window.setTimeout : setTimeout;
    this.scrollTimeout = setFn(() => {
      this.isProgrammaticScrolling = false;
    }, 700) as unknown as number;
  }

  private scrollRangeIntoView(range: Range): void {
    if (!this.isAutoFollowEnabled || this.userScrolledManually || typeof window === 'undefined') return;

    const parent = range.startContainer?.parentElement;
    if (!parent || typeof parent.getBoundingClientRect !== 'function') return;

    const rect = parent.getBoundingClientRect();
    const isOutOfView = rect.top < 80 || rect.bottom > window.innerHeight - 80;
    if (isOutOfView) {
      this.markProgrammaticScroll();
      const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      try {
        parent.scrollIntoView({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'center',
        });
      } catch {}
    }
  }

  public getVoiceProfile(): string {
    return this.currentVoiceProfile;
  }

  public setVoiceProfile(voiceId: string): void {
    this.currentVoiceProfile = voiceId;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem('pomegranate:tts:voice', voiceId);
      } catch {}
    }

    if (this.engine && 'setVoice' in this.engine && typeof this.engine.setVoice === 'function') {
      this.engine.setVoice(voiceId);
    }

    this.syncVoiceModalUI();

    if (this.prebufferedChunk) {
      this.prebufferedChunk.abortController.abort();
      this.prebufferedChunk = null;
    }

    if (this.isPlaying) {
      const resumeWord = Math.max(0, this.currentWordIdx);
      this.speakCurrentBlock(resumeWord);
    }
  }

  public openVoiceModal(): void {
    if (!this.elements?.voiceModal) return;
    this.elements.voiceModal.classList.remove('hidden');
    this.elements.voiceModal.classList.add('flex');
    this.syncVoiceModalUI();
  }

  public closeVoiceModal(): void {
    if (!this.elements?.voiceModal) return;
    this.elements.voiceModal.classList.add('hidden');
    this.elements.voiceModal.classList.remove('flex');
  }

  public syncVoiceModalUI(): void {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('.audio-voice-option').forEach((btn) => {
      const id = btn.getAttribute('data-voice-id');
      const isSelected = id === this.currentVoiceProfile;
      btn.setAttribute('aria-checked', String(isSelected));
      const check = btn.querySelector('.voice-check');
      if (isSelected) {
        btn.classList.add('border-primary', 'bg-surface-container/60');
        btn.classList.remove('border-outline-variant');
        check?.classList.remove('hidden');
      } else {
        btn.classList.remove('border-primary', 'bg-surface-container/60');
        btn.classList.add('border-outline-variant');
        check?.classList.add('hidden');
      }
    });
  }

  private dispatchState(state: 'playing' | 'paused' | 'stopped'): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('audioreader:change', {
          detail: { state },
        })
      );
    }
  }

  private setupMediaSession(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

    try {
      const title = document.querySelector('h1')?.textContent || 'Article';
      navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist: 'Pomegranate',
        album: 'Blog Audio Reader',
      });

      navigator.mediaSession.setActionHandler('play', () => this.resume());
      navigator.mediaSession.setActionHandler('pause', () => this.pause());
      navigator.mediaSession.setActionHandler('stop', () => this.stop());
    } catch {}
  }
}

export function initLiveAudioReader(): LiveAudioPlayer {
  const player = LiveAudioPlayer.getInstance();
  player.init();
  if (typeof window !== 'undefined') {
    window.liveAudioPlayer = player;
  }
  return player;
}

if (typeof window !== 'undefined') {
  window.initLiveAudioReader = initLiveAudioReader;

  document.addEventListener(
    'click',
    (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const btn = target.closest('#audio-reader-main-btn, #mobile-audio-dock-play-btn');
      if (btn) {
        const player = LiveAudioPlayer.getInstance();
        if (!player.isInitialized) {
          player.init();
        }
      }
    },
    { capture: true }
  );
}
