/**
 * player.ts
 * Real-time on-device Live Audio Player for Pomegranate.
 * Coordinates ArticleReader DOM extraction, TextNormalizer, three-tier SpeechEngine
 * (KittenTTS Nano default neural + opt-in Kokoro-82M HD + deduplicated Browser Voices),
 * one-click voice Sample preview with auto-pause/resume, diagnostics footer,
 * HighlightRenderer (CSS Custom Highlight API), and Player UI.
 */

import { extractArticleReadableBlocks, type ArticleBlock } from './article-reader';
import { normalizeTextForSpeech } from './normalizer';
import { planClausesForBlock, scalePauseBySpeed } from './clause-planner';
import {
  NeuralSpeechEngine,
  SystemFallbackSpeechEngine,
  type PrepareProgressDetail,
  type SpeechEngine,
} from './engine';
import {
  KITTEN_NANO_MANIFEST,
  KOKORO_HD_MANIFEST,
  clearTtsCaches,
  getTtsCacheDiagnostics,
  shouldPrefetchTts,
} from './cache-manager';
import {
  KITTEN_NANO_VOICES,
  KOKORO_HD_VOICES,
  formatBytesCompact,
  getVoiceById,
  listDistinctSystemVoices,
  resolvePreferredVoice,
  resolveSystemVoice,
  type VoiceOption,
} from './voices';
import { HighlightRenderer } from './highlight-renderer';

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
  voiceModalSubtitle: HTMLElement | null;
  nanoStatusPill: HTMLElement | null;
  nanoProgressWrap: HTMLElement | null;
  nanoProgressBar: HTMLElement | null;
  nanoProgressText: HTMLElement | null;
  nanoVoiceList: HTMLElement | null;
  kokoroStatusPill: HTMLElement | null;
  kokoroCta: HTMLElement | null;
  kokoroDeviceNote: HTMLElement | null;
  kokoroProgressWrap: HTMLElement | null;
  kokoroProgressBar: HTMLElement | null;
  kokoroProgressText: HTMLElement | null;
  kokoroDownloadBtn: HTMLButtonElement | null;
  kokoroCancelBtn: HTMLButtonElement | null;
  kokoroError: HTMLElement | null;
  kokoroVoiceList: HTMLElement | null;
  systemStatusPill: HTMLElement | null;
  systemVoiceList: HTMLElement | null;
  diagRuntimePill: HTMLElement | null;
  diagClearCacheBtn: HTMLButtonElement | null;
  diagCacheSummary: HTMLElement | null;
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

type TierLoadState = 'idle' | 'loading' | 'ready' | 'error';

interface PlannedStreamClause {
  id: string;
  blockIdx: number;
  block: ArticleBlock;
  text: string;
  spokenStartIdx: number;
  wordCount: number;
  pauseBeforeMs: number;
  pauseAfterMs: number;
  mapSpokenToRangeIdx: (spokenWordIdx: number) => number;
}

interface ScheduledStreamEntry {
  clause: PlannedStreamClause;
  startAt: number;
  endAt: number;
  wordTimes: Array<{ i: number; start: number; end: number }>;
  source: AudioBufferSourceNode;
}

const MAX_LOOKAHEAD_CLAUSES = 3;
const MAX_LOOKAHEAD_SEC = 10;
const MAX_PREVIEW_CACHE_ENTRIES = 20;
const MAX_RTF_SAMPLES = 5;
const SLOW_DEVICE_RTF_THRESHOLD = 1.8;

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
  private systemEngine = new SystemFallbackSpeechEngine();
  private nanoEngine: NeuralSpeechEngine | null = null;
  private kokoroEngine: NeuralSpeechEngine | null = null;
  private nanoState: TierLoadState = 'idle';
  private nanoProgress = 0;
  private nanoErrorMsg = '';
  private nanoWarmupScheduled = false;
  private kokoroState: TierLoadState = 'idle';
  private kokoroProgress = 0;
  private kokoroErrorMsg = '';
  private kokoroDownloadAbort: AbortController | null = null;
  private systemVoices: VoiceOption[] = [];
  private voicesChangedBound = false;

  // Voice modal auto-pause / Sample preview / auto-resume state
  private wasPlayingBeforeVoiceModal = false;
  private pausedResumeAnchor: { blockIdx: number; wordIdx: number } | null = null;
  private activePreviewVoiceId: string | null = null;
  private previewLoadingVoiceId: string | null = null;
  private previewAbortController: AbortController | null = null;
  private previewSource: AudioBufferSourceNode | null = null;
  private previewPcmCache = new Map<string, { pcm: Float32Array; sampleRate: number }>();
  private clearCacheConfirmArmed = false;
  private clearCacheConfirmTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFocusedBeforeVoiceModal: HTMLElement | null = null;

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
  private currentVoiceProfile = '';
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
  // Rolling clause-level neural stream state (gapless Web Audio clock)
  private streamClauses: PlannedStreamClause[] = [];
  private streamCursorBlockIdx = -1;
  private scheduledEntries: ScheduledStreamEntry[] = [];
  private nextScheduledTime = 0;
  private inFlightSynthesis = false;
  private isBuffering = false;
  private lastActiveBlockHighlightIdx = -1;
  private recentRtfs: number[] = [];
  private previousBodyOverflow: string | null = null;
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

    if (
      (this.isPlaying || this.isPaused) &&
      this.blocks[0]?.element &&
      !document.contains(this.blocks[0].element)
    ) {
      this.stop();
    }

    this.bindElements();
    if (!this.elements?.container || !this.elements?.mainBtn) {
      if (typeof window !== 'undefined') {
        setTimeout(() => {
          this.bindElements();
          if (this.elements?.container && this.elements?.mainBtn) {
            this.attachEventListeners();
            this.refreshSystemVoices();
            this.isInitialized = true;
            this.extractBlocks();
          }
        }, 50);
      }
      return;
    }

    this.attachEventListeners();
    this.refreshSystemVoices();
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
      voiceModalSubtitle: document.getElementById('audio-voice-modal-subtitle'),
      nanoStatusPill: document.getElementById('audio-nano-status-pill'),
      nanoProgressWrap: document.getElementById('audio-nano-progress-wrap'),
      nanoProgressBar: document.getElementById('audio-nano-progress-bar'),
      nanoProgressText: document.getElementById('audio-nano-progress-text'),
      nanoVoiceList: document.getElementById('audio-nano-voice-list'),
      kokoroStatusPill: document.getElementById('audio-kokoro-status-pill'),
      kokoroCta: document.getElementById('audio-kokoro-cta'),
      kokoroDeviceNote: document.getElementById('audio-kokoro-device-note'),
      kokoroProgressWrap: document.getElementById('audio-kokoro-progress-wrap'),
      kokoroProgressBar: document.getElementById('audio-kokoro-progress-bar'),
      kokoroProgressText: document.getElementById('audio-kokoro-progress-text'),
      kokoroDownloadBtn: document.getElementById('audio-kokoro-download-btn') as HTMLButtonElement | null,
      kokoroCancelBtn: document.getElementById('audio-kokoro-cancel-btn') as HTMLButtonElement | null,
      kokoroError: document.getElementById('audio-kokoro-error'),
      kokoroVoiceList: document.getElementById('audio-kokoro-voice-list'),
      systemStatusPill: document.getElementById('audio-system-status-pill'),
      systemVoiceList: document.getElementById('audio-system-voice-list'),
      diagRuntimePill: document.getElementById('audio-diag-runtime-pill'),
      diagClearCacheBtn: document.getElementById('audio-diag-clear-cache-btn') as HTMLButtonElement | null,
      diagCacheSummary: document.getElementById('audio-diag-cache-summary'),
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

  /**
   * Quietly warms up KittenTTS Nano v0.8 (~27.6 MB) during browser idle time.
   * NEVER downloads or touches Kokoro-82M HD.
   */
  public scheduleIdleNanoWarmup(): void {
    if (this.nanoWarmupScheduled || typeof window === 'undefined') return;
    this.nanoWarmupScheduled = true;

    const nav =
      typeof navigator !== 'undefined' ? (navigator as unknown as Record<string, unknown>) : {};
    const conn = (nav.connection || nav.mozConnection || nav.webkitConnection) as
      | { saveData?: boolean; effectiveType?: string }
      | undefined;

    const allowed = shouldPrefetchTts({
      saveData: !!conn?.saveData,
      effectiveType: conn?.effectiveType,
      visibilityState: typeof document !== 'undefined' ? document.visibilityState : 'visible',
      isDashboard:
        window.location.pathname.startsWith('/dashboard') ||
        window.location.pathname.startsWith('/settings'),
      deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
      hardwareConcurrency:
        typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
    });

    if (!allowed) return;

    const kick = () => {
      void this.ensureNanoEngine();
    };

    if ('requestIdleCallback' in window) {
      (
        window as unknown as {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void;
        }
      ).requestIdleCallback(kick, { timeout: 3500 });
    } else {
      setTimeout(kick, 1500);
    }
  }

  private async ensureNanoEngine(): Promise<NeuralSpeechEngine | null> {
    if (this.nanoState === 'ready' && this.nanoEngine?.isReady()) {
      return this.nanoEngine;
    }
    if (this.nanoState === 'loading') {
      return null;
    }

    this.nanoState = 'loading';
    this.nanoProgress = 0;
    this.nanoErrorMsg = '';
    this.renderVoiceModalContent();

    try {
      const candidate = this.nanoEngine || new NeuralSpeechEngine({ id: 'kitten-nano', manifest: KITTEN_NANO_MANIFEST });
      const sup = await candidate.support();
      if (!sup.ok) {
        this.nanoState = 'error';
        this.nanoErrorMsg = sup.reason || 'Unavailable in this browser';
        this.renderVoiceModalContent();
        return null;
      }
      this.nanoEngine = candidate;
      await candidate.prepare((pct, detail?: PrepareProgressDetail) => {
        this.nanoProgress = pct;
        if (detail?.phase === 'warmup') {
          this.updateNanoProgressUI(pct, 'Warming up voice engine…');
        } else if (detail?.phase === 'init') {
          this.updateNanoProgressUI(pct, 'Initializing neural model…');
        } else {
          this.updateNanoProgressUI(pct, `Downloading on-device voice pack… ${pct}%`);
        }
      });

      this.nanoState = 'ready';
      this.nanoProgress = 100;

      // Upgrade active voice preference seamlessly if user had no explicit browser choice
      const preferred = resolvePreferredVoice(this.currentVoiceProfile, {
        nanoReady: true,
        kokoroReady: this.kokoroState === 'ready',
        systemVoices: this.systemVoices,
      });
      if (preferred && !this.isPlaying && (!this.currentVoiceProfile || this.currentVoiceProfile.startsWith('kitten:'))) {
        this.currentVoiceProfile = preferred.id;
        candidate.setVoice(preferred.id);
      }

      this.renderVoiceModalContent();
      void this.refreshDiagnosticsFooter();
      return candidate;
    } catch (err) {
      this.nanoState = 'error';
      this.nanoErrorMsg = err instanceof Error ? err.message : String(err);
      this.renderVoiceModalContent();
      void this.refreshDiagnosticsFooter();
      return null;
    }
  }

  public async downloadKokoroHdPack(): Promise<void> {
    if (this.kokoroState === 'loading' || this.kokoroState === 'ready') return;

    this.kokoroState = 'loading';
    this.kokoroProgress = 0;
    this.kokoroErrorMsg = '';
    this.kokoroDownloadAbort = new AbortController();
    this.renderVoiceModalContent();

    try {
      const candidate =
        this.kokoroEngine || new NeuralSpeechEngine({ id: 'kokoro-hd', manifest: KOKORO_HD_MANIFEST });
      const sup = await candidate.support();
      if (!sup.ok) {
        throw new Error(sup.reason || 'Web Workers or WebAssembly unavailable');
      }
      this.kokoroEngine = candidate;
      await candidate.prepare(
        (pct, detail?: PrepareProgressDetail) => {
          this.kokoroProgress = pct;
          const label =
            detail?.phase === 'warmup'
              ? `Warming up HD voice engine… ${pct}%`
              : detail?.phase === 'init'
                ? `Initializing HD studio model… ${pct}%`
                : `Downloading HD pack… ${pct}%`;
          this.updateKokoroProgressUI(pct, label);
        },
        this.kokoroDownloadAbort.signal
      );

      this.kokoroState = 'ready';
      this.kokoroProgress = 100;
      this.kokoroDownloadAbort = null;
      this.renderVoiceModalContent();
      void this.refreshDiagnosticsFooter();
    } catch (err) {
      this.kokoroDownloadAbort = null;
      if (err instanceof DOMException && err.name === 'AbortError') {
        this.kokoroState = 'idle';
        this.kokoroErrorMsg = '';
      } else {
        this.kokoroState = 'error';
        this.kokoroErrorMsg = err instanceof Error ? err.message : String(err);
      }
      this.renderVoiceModalContent();
      void this.refreshDiagnosticsFooter();
    }
  }

  public cancelKokoroHdDownload(): void {
    if (this.kokoroDownloadAbort) {
      this.kokoroDownloadAbort.abort();
      this.kokoroDownloadAbort = null;
    }
    this.kokoroState = 'idle';
    this.kokoroProgress = 0;
    this.renderVoiceModalContent();
  }

  private async maybeRestoreCachedKokoro(): Promise<void> {
    if (this.kokoroState !== 'idle') return;
    try {
      const diag = await getTtsCacheDiagnostics();
      if (diag.kokoroCached && this.kokoroState === 'idle') {
        // Already cached and verified on disk: update CTA label so user can activate cleanly
        if (this.elements?.kokoroDownloadBtn) {
          this.elements.kokoroDownloadBtn.textContent = 'Activate cached HD Pack';
        }
        if (this.elements?.kokoroStatusPill) {
          this.elements.kokoroStatusPill.textContent = `Cached · ${formatBytesCompact(diag.kokoroBytes)}`;
        }
      }
    } catch {}
  }

  private refreshSystemVoices(): void {
    if (typeof window === 'undefined' || typeof window.speechSynthesis === 'undefined') {
      this.systemVoices = [];
      return;
    }

    if (!this.voicesChangedBound) {
      this.voicesChangedBound = true;
      try {
        window.speechSynthesis.addEventListener?.('voiceschanged', () => {
          this.refreshSystemVoices();
          this.renderVoiceModalContent();
          void this.refreshDiagnosticsFooter();
        });
      } catch {}
    }

    let raw: SpeechSynthesisVoice[] = [];
    try {
      const list = window.speechSynthesis.getVoices();
      raw = Array.isArray(list) ? list : [];
    } catch {}

    this.systemVoices = listDistinctSystemVoices(raw, { englishOnly: true });

    // Validate persisted voice ID cleanly without letting a stale ID break selection
    const preferred = resolvePreferredVoice(this.currentVoiceProfile, {
      nanoReady: this.nanoState === 'ready',
      kokoroReady: this.kokoroState === 'ready',
      systemVoices: this.systemVoices,
    });
    if (preferred && !this.isPlaying) {
      const isKnownActive =
        (this.currentVoiceProfile.startsWith('kitten:') && this.nanoState === 'ready') ||
        (this.currentVoiceProfile.startsWith('kokoro:') && this.kokoroState === 'ready') ||
        this.systemVoices.some((v) => v.id === this.currentVoiceProfile);
      if (!isKnownActive) {
        this.currentVoiceProfile = preferred.id;
      }
    }
  }

  private getActiveEngineForVoice(voiceId: string): SpeechEngine {
    if (voiceId.startsWith('kokoro:') && this.kokoroState === 'ready' && this.kokoroEngine?.isReady()) {
      this.kokoroEngine.setVoice(voiceId);
      return this.kokoroEngine;
    }
    if (voiceId.startsWith('kitten:') && this.nanoState === 'ready' && this.nanoEngine?.isReady()) {
      this.nanoEngine.setVoice(voiceId);
      return this.nanoEngine;
    }
    this.systemEngine.setVoice(voiceId);
    return this.systemEngine;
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

    let totalSec = 0;
    this.blockDurations = this.blocks.map((b) => {
      const words = b.text.trim().split(/\s+/).filter(Boolean).length;
      const sec = Math.max(1, Math.round(words * 0.35));
      totalSec += sec;
      return sec;
    });

    this.totalEstimatedSeconds = Math.max(5, totalSec);
    this.currentBlockDuration = this.blockDurations[0] || 1;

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
      let controls = children.find((c) => c.classList.contains('speech-line-controls')) as
        | HTMLElement
        | undefined;
      if (!controls) {
        controls = document.createElement('div');
        controls.className = 'speech-line-controls';
        controls.setAttribute('role', 'group');
        controls.setAttribute('aria-label', 'Section audio controls');
        controls.setAttribute('data-block-index', String(idx));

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

    bindOnce(this.elements.mainBtn, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.togglePlay();
      });
    });

    bindOnce(this.elements.mobilePlayBtn, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.togglePlay();
      });
    });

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
        this.closeVoiceModal({ reason: 'dismissed' });
      });
    });
    bindOnce(this.elements.voiceModal, (el) => {
      el.addEventListener('click', (e) => {
        if (e.target === el) {
          this.closeVoiceModal({ reason: 'dismissed' });
        }
      });
    });

    bindOnce(this.elements.kokoroDownloadBtn, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        void this.downloadKokoroHdPack();
      });
    });
    bindOnce(this.elements.kokoroCancelBtn, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cancelKokoroHdDownload();
      });
    });
    bindOnce(this.elements.diagClearCacheBtn, (el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        void this.handleClearCacheClick();
      });
    });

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

    const onManualScroll = () => {
      if (this.isPlaying && !this.isProgrammaticScrolling) {
        this.userScrolledManually = true;
        this.highlightRenderer.markUserScrolled();
        this.pause();
      }
    };
    window.addEventListener('wheel', onManualScroll, { passive: true });
    window.addEventListener('touchmove', onManualScroll, { passive: true });

    window.addEventListener('keydown', (e) => {
      if (
        (typeof HTMLInputElement !== 'undefined' && e.target instanceof HTMLInputElement) ||
        (typeof HTMLTextAreaElement !== 'undefined' && e.target instanceof HTMLTextAreaElement) ||
        (e.target as HTMLElement)?.isContentEditable
      ) {
        return;
      }

      const isModalOpen = Boolean(
        this.elements?.voiceModal && !this.elements.voiceModal.classList.contains('hidden')
      );
      if (isModalOpen) {
        this.handleVoiceModalKeydown(e);
        return;
      }

      if (e.key === 'Escape') {
        if (this.isPlaying || this.isPaused) {
          e.preventDefault();
          this.stop();
        }
      } else if (e.code === 'Space' && (this.isPlaying || this.isPaused)) {
        e.preventDefault();
        this.togglePlay();
      }
    });

    document.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const previewBtn = target.closest('.audio-voice-preview-btn') as HTMLElement | null;
      if (previewBtn) {
        e.preventDefault();
        e.stopPropagation();
        const vId = previewBtn.getAttribute('data-voice-id');
        if (vId) {
          void this.previewVoice(vId);
        }
        return;
      }

      const voiceOpt = target.closest('.audio-voice-option') as HTMLElement | null;
      if (voiceOpt) {
        e.preventDefault();
        e.stopPropagation();
        const vId = voiceOpt.getAttribute('data-voice-id');
        if (vId) {
          this.selectVoiceFromModal(vId);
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

    document.addEventListener('astro:before-swap', () => {
      this.stopPreview();
      this.stop();
    });
    window.addEventListener('beforeunload', () => {
      this.stopPreview();
      this.stop();
    });
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx && !this.audioCtx) {
      try {
        this.audioCtx = new AudioCtx();
      } catch {
        try {
          this.audioCtx = new (AudioCtx as unknown as new () => AudioContext)();
        } catch {}
      }
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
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

  public async start(startBlockIdx = 0, fromWordIdx = 0): Promise<void> {
    this.stopPreview();
    if (this.blocks.length === 0) {
      this.extractBlocks();
    }
    if (this.blocks.length === 0) return;

    this.currentBlockIdx = Math.max(0, Math.min(this.blocks.length - 1, startBlockIdx));
    this.currentWordIdx = Math.max(0, fromWordIdx);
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
    this.ensureAudioContext();

    // Instant non-blocking engine selection: uses ready neural engine, or falls back immediately
    // to deduplicated Browser Voices while KittenTTS Nano finishes warming up on idle.
    this.engine = this.getActiveEngineForVoice(this.currentVoiceProfile);

    if (!this.isPlaying) return;
    this.speakCurrentBlock(fromWordIdx);
  }

  private buildWordMapper(b: ArticleBlock, validFromWordIdx: number) {
    const allWords = b.text.trim().split(/\s+/).filter(Boolean);
    const wordsToSpeak = validFromWordIdx > 0 ? allWords.slice(validFromWordIdx) : allWords;
    const rawText = wordsToSpeak.join(' ');
    const norm = normalizeTextForSpeech(rawText);
    const spokenText = norm.normalizedText;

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
        const ratio = clampedSpoken / Math.max(1, spokenTokens.length - 1);
        relSource = Math.round(ratio * (wordsToSpeak.length - 1));
      } else {
        relSource = clampedSpoken;
      }
      const maxIdx =
        b.ranges && b.ranges.length > 0 ? b.ranges.length - 1 : Math.max(0, allWords.length - 1);
      return Math.min(maxIdx, Math.max(0, validFromWordIdx + relSource));
    };

    return { allWords, spokenText, mapSpokenToRangeIdx };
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

    const rawAllWords = b.text.trim().split(/\s+/).filter(Boolean);
    const validFromWordIdx = Math.max(
      0,
      Math.min(rawAllWords.length > 0 ? rawAllWords.length - 1 : 0, fromWordIdx)
    );

    if (rawAllWords.length > 0 && fromWordIdx >= rawAllWords.length) {
      this.currentBlockIdx++;
      this.currentWordIdx = 0;
      this.speakCurrentBlock(0);
      return;
    }

    const { spokenText, mapSpokenToRangeIdx } = this.buildWordMapper(b, validFromWordIdx);

    if (!spokenText.trim()) {
      this.currentBlockIdx++;
      this.currentWordIdx = 0;
      this.speakCurrentBlock(0);
      return;
    }

    if (this.abortController) {
      this.abortController.abort();
    }
    this.abortController = new AbortController();

    this.resetNeuralStream({ cancelWorkerPending: true });

    this.engine = this.getActiveEngineForVoice(this.currentVoiceProfile);
    const engine = this.engine;
    if (engine && 'cancel' in engine && typeof engine.cancel === 'function') {
      engine.cancel();
    }

    const blockGen = ++this.playbackGeneration;
    const isNeural = engine && (engine.id === 'kitten-nano' || engine.id === 'kokoro-hd');

    if (isNeural && this.audioCtx) {
      // Queue active block first (with tightened first clause for instant TTFA);
      // do NOT jump highlight early — rAF sync loop highlights strictly when audio starts.
      this.streamClauses = this.planBlockIntoStreamClauses(
        this.currentBlockIdx,
        validFromWordIdx,
        blockGen,
        true,
        engine.id === 'kokoro-hd'
      );
      this.streamCursorBlockIdx = this.currentBlockIdx + 1;
      this.nextScheduledTime = 0;
      this.lastActiveBlockHighlightIdx = -1;

      if (this.streamClauses.length === 0) {
        if (this.singleBlockMode || this.currentBlockIdx >= this.blocks.length - 1) {
          this.stop();
          return;
        }
        this.currentBlockIdx++;
        this.currentWordIdx = 0;
        this.speakCurrentBlock(0);
        return;
      }

      this.setBuffering(true);
      this.updateBlockControlsUI();
      this.updateProgressUI();
      void this.pumpNeuralStream(blockGen, engine);
      return;
    }

    this.scrollBlockIntoView(b.element);

    if (b.element) {
      document
        .querySelectorAll('.speech-active-block')
        .forEach((el) => el.classList.remove('speech-active-block'));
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

    // System fallback path (deduplicated Browser Voices)
    this.speakBlockWithSystemVoice(b, spokenText, mapSpokenToRangeIdx, blockGen);
  }

  private speakBlockWithSystemVoice(
    b: ArticleBlock,
    spokenText: string,
    mapSpokenToRangeIdx: (spokenWordIdx: number) => number,
    blockGen: number
  ): void {
    const fallbackEngine = this.systemEngine;
    fallbackEngine.setVoice(this.currentVoiceProfile);
    fallbackEngine.speak(spokenText, {
      rate: this.currentSpeed,
      voice: this.currentVoiceProfile,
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

  private setBuffering(buffering: boolean): void {
    if (this.isBuffering === buffering) return;
    this.isBuffering = buffering;

    if (this.elements?.mainBtn) {
      this.elements.mainBtn.classList.toggle('is-buffering', buffering);
      this.elements.mainBtn.setAttribute('aria-busy', String(buffering));
    }
    if (this.elements?.mobilePlayBtn) {
      this.elements.mobilePlayBtn.classList.toggle('is-buffering', buffering);
      this.elements.mobilePlayBtn.setAttribute('aria-busy', String(buffering));
    }
    if (this.elements?.tooltip && this.isPlaying) {
      this.elements.tooltip.textContent = buffering ? 'Buffering audio…' : 'Pause narration';
    }
    if (buffering) {
      this.dispatchState('buffering');
    } else if (this.isPlaying) {
      this.dispatchState('playing');
    }
  }

  private resetNeuralStream(opts: { cancelWorkerPending?: boolean } = {}): void {
    this.streamClauses = [];
    this.streamCursorBlockIdx = -1;
    this.scheduledEntries = [];
    this.nextScheduledTime = 0;
    this.inFlightSynthesis = false;
    this.lastActiveBlockHighlightIdx = -1;
    this.setBuffering(false);

    if (opts.cancelWorkerPending && this.engine?.cancelPending) {
      this.engine.cancelPending();
    }

    for (const source of this.activeSources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {}
    }
    this.activeSources = [];

    if (this.currentRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.currentRafId);
      this.currentRafId = null;
    }
  }

  private planBlockIntoStreamClauses(
    blockIdx: number,
    fromWordIdx: number,
    generation: number,
    tightenFirstClause: boolean,
    isKokoro: boolean
  ): PlannedStreamClause[] {
    const b = this.blocks[blockIdx];
    if (!b) return [];

    const rawAllWords = b.text.trim().split(/\s+/).filter(Boolean);
    const validFrom = Math.max(
      0,
      Math.min(rawAllWords.length > 0 ? rawAllWords.length - 1 : 0, fromWordIdx)
    );
    if (rawAllWords.length > 0 && fromWordIdx >= rawAllWords.length) return [];

    const { spokenText, mapSpokenToRangeIdx } = this.buildWordMapper(b, validFrom);
    if (!spokenText.trim()) return [];

    const planned = planClausesForBlock({
      blockId: b.id,
      blockType: b.blockType,
      text: spokenText,
      startWordIndex: 0,
      maxWordsPerClause: isKokoro ? 12 : 14,
      firstClauseMaxWords: tightenFirstClause ? (isKokoro ? 7 : 8) : undefined,
    });

    return planned.map((c, idx) => ({
      id: `g${generation}-b${blockIdx}-w${validFrom}-c${idx}`,
      blockIdx,
      block: b,
      text: c.text,
      spokenStartIdx: c.blockWordOffset,
      wordCount: c.wordCount,
      pauseBeforeMs: c.pauseBeforeMs,
      pauseAfterMs: c.pauseAfterMs,
      mapSpokenToRangeIdx,
    }));
  }

  private recordRtfMetric(rtf: number | undefined): void {
    if (typeof rtf !== 'number' || !Number.isFinite(rtf) || rtf <= 0) return;
    this.recentRtfs.push(rtf);
    if (this.recentRtfs.length > MAX_RTF_SAMPLES) {
      this.recentRtfs.shift();
    }
    if (this.elements?.diagRuntimePill) {
      this.elements.diagRuntimePill.textContent = this.getRuntimeStatusLabel();
    }
  }

  private getAverageRtf(): number | null {
    if (this.recentRtfs.length === 0) return null;
    const sum = this.recentRtfs.reduce((a, b) => a + b, 0);
    return Number((sum / this.recentRtfs.length).toFixed(2));
  }

  private ensureStreamClausesBuffered(generation: number, isKokoro: boolean): void {
    while (
      this.streamClauses.length < MAX_LOOKAHEAD_CLAUSES &&
      !this.singleBlockMode &&
      this.streamCursorBlockIdx >= 0 &&
      this.streamCursorBlockIdx < this.blocks.length
    ) {
      const nextBlockIdx = this.streamCursorBlockIdx++;
      const nextClauses = this.planBlockIntoStreamClauses(
        nextBlockIdx,
        0,
        generation,
        false,
        isKokoro
      );
      if (nextClauses.length > 0) {
        this.streamClauses.push(...nextClauses);
      }
    }
  }

  private async pumpNeuralStream(generation: number, engine: SpeechEngine): Promise<void> {
    if (this.inFlightSynthesis || !this.isPlaying || this.playbackGeneration !== generation) return;
    const ctx = this.audioCtx;
    if (!ctx) return;
    const controller = this.abortController;
    if (!controller || controller.signal.aborted) return;

    const isKokoro = engine.id === 'kokoro-hd';

    while (this.isPlaying && this.playbackGeneration === generation && !controller.signal.aborted) {
      // Prune completed entries
      const now = ctx.currentTime;
      this.scheduledEntries = this.scheduledEntries.filter((e) => e.endAt > now - 0.05);

      const bufferedAheadSec = Math.max(0, this.nextScheduledTime - now);
      if (
        this.scheduledEntries.length >= MAX_LOOKAHEAD_CLAUSES ||
        bufferedAheadSec >= MAX_LOOKAHEAD_SEC
      ) {
        return;
      }

      this.ensureStreamClausesBuffered(generation, isKokoro);
      const nextClause = this.streamClauses.shift();
      if (!nextClause) {
        if (this.scheduledEntries.length === 0) {
          this.stop();
        }
        return;
      }

      const urgent =
        this.scheduledEntries.length === 0 ||
        this.isBuffering ||
        this.nextScheduledTime <= ctx.currentTime + 0.15;

      if (this.scheduledEntries.length === 0) {
        this.setBuffering(true);
      }

      this.inFlightSynthesis = true;
      try {
        const res = await engine.synthesize(
          {
            id: nextClause.id,
            text: nextClause.text,
            lang: 'en',
            voice: this.currentVoiceProfile,
            speed: this.currentSpeed,
            priority: urgent ? 'high' : 'normal',
          },
          controller.signal
        );

        this.inFlightSynthesis = false;
        if (
          !this.isPlaying ||
          this.playbackGeneration !== generation ||
          controller.signal.aborted
        ) {
          return;
        }

        this.recordRtfMetric(res.metrics?.rtf);

        if (!res.pcm || res.pcm.length === 0) {
          continue;
        }

        const sampleRate = res.sampleRate || 24000;
        const buffer = ctx.createBuffer(1, res.pcm.length, sampleRate);
        buffer.getChannelData(0).set(res.pcm);

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        // Neural engine renders speed natively — keep playbackRate 1.0 to avoid pitch warp
        source.playbackRate.value = 1.0;
        source.connect(ctx.destination);

        const currentNow = ctx.currentTime;
        const pauseBeforeSec =
          this.nextScheduledTime > 0 && nextClause.pauseBeforeMs > 0
            ? scalePauseBySpeed(nextClause.pauseBeforeMs, this.currentSpeed) / 1000
            : 0;
        const startAt =
          this.nextScheduledTime > currentNow + 0.015
            ? this.nextScheduledTime + pauseBeforeSec
            : currentNow + 0.015;
        const pauseAfterSec =
          nextClause.pauseAfterMs > 0
            ? scalePauseBySpeed(nextClause.pauseAfterMs, this.currentSpeed) / 1000
            : 0;
        const endAt = startAt + buffer.duration;

        this.nextScheduledTime = endAt + pauseAfterSec;
        const entry: ScheduledStreamEntry = {
          clause: nextClause,
          startAt,
          endAt,
          wordTimes: res.wordTimes || [],
          source,
        };

        this.scheduledEntries.push(entry);
        this.activeSources.push(source);
        this.setBuffering(false);

        if (this.singleBlockMode) {
          const totalBlockSec = Math.max(
            1,
            Math.round(
              this.scheduledEntries
                .filter((e) => e.clause.blockIdx === nextClause.blockIdx)
                .reduce((sum, e) => sum + (e.endAt - e.startAt), 0)
            )
          );
          if (totalBlockSec > this.currentBlockDuration) {
            this.currentBlockDuration = totalBlockSec;
            this.blockDurations[nextClause.blockIdx] = totalBlockSec;
            this.updateTimeDisplay();
          }
        }

        source.onended = () => {
          if (this.playbackGeneration !== generation) return;
          const srcIdx = this.activeSources.indexOf(source);
          if (srcIdx !== -1) this.activeSources.splice(srcIdx, 1);
          const entIdx = this.scheduledEntries.indexOf(entry);
          if (entIdx !== -1) this.scheduledEntries.splice(entIdx, 1);

          if (!this.isPlaying) return;

          const noMorePlanned =
            this.streamClauses.length === 0 &&
            (this.singleBlockMode || this.streamCursorBlockIdx >= this.blocks.length);

          if (noMorePlanned && this.scheduledEntries.length === 0 && !this.inFlightSynthesis) {
            this.stop();
            return;
          }

          void this.pumpNeuralStream(generation, engine);
        };

        source.start(startAt);
        this.ensureNeuralSyncLoop(generation);
      } catch (err) {
        this.inFlightSynthesis = false;
        if (
          (err instanceof DOMException && err.name === 'AbortError') ||
          controller.signal.aborted ||
          this.playbackGeneration !== generation
        ) {
          return;
        }

        console.warn('[AudioReader] Neural playback error, falling back to browser voice:', err);
        if (engine === this.nanoEngine && !this.nanoEngine.isReady()) {
          this.nanoState = 'error';
          this.nanoErrorMsg = err instanceof Error ? err.message : String(err);
          this.renderVoiceModalContent();
        } else if (engine === this.kokoroEngine && !this.kokoroEngine.isReady()) {
          this.kokoroState = 'error';
          this.kokoroErrorMsg = err instanceof Error ? err.message : String(err);
          this.renderVoiceModalContent();
        }

        const resumeBlockIdx = nextClause.blockIdx;
        const resumeWordIdx = nextClause.mapSpokenToRangeIdx(nextClause.spokenStartIdx);
        this.resetNeuralStream({ cancelWorkerPending: true });
        this.currentBlockIdx = resumeBlockIdx;
        this.currentWordIdx = resumeWordIdx;
        this.systemEngine.setVoice(this.currentVoiceProfile);
        this.engine = this.systemEngine;
        const fallbackBlock = this.blocks[resumeBlockIdx];
        if (fallbackBlock) {
          const { spokenText, mapSpokenToRangeIdx } = this.buildWordMapper(
            fallbackBlock,
            resumeWordIdx
          );
          if (spokenText.trim()) {
            this.speakBlockWithSystemVoice(
              fallbackBlock,
              spokenText,
              mapSpokenToRangeIdx,
              generation
            );
            return;
          }
        }
        this.stop();
        return;
      }
    }
  }

  private ensureNeuralSyncLoop(generation: number): void {
    if (this.currentRafId !== null || typeof requestAnimationFrame !== 'function') return;

    const tick = () => {
      if (!this.isPlaying || !this.audioCtx || this.playbackGeneration !== generation) {
        this.currentRafId = null;
        return;
      }

      const now = this.audioCtx.currentTime;
      const activeEntry = this.scheduledEntries.find((e) => now >= e.startAt && now < e.endAt);

      if (activeEntry) {
        this.setBuffering(false);
        const { clause, wordTimes, startAt } = activeEntry;

        if (clause.blockIdx !== this.lastActiveBlockHighlightIdx) {
          this.lastActiveBlockHighlightIdx = clause.blockIdx;
          this.currentBlockIdx = clause.blockIdx;
          if (this.singleBlockMode) {
            this.currentBlockDuration = this.blockDurations[clause.blockIdx] || 1;
          }
          if (clause.block.element) {
            document
              .querySelectorAll('.speech-active-block')
              .forEach((el) => el.classList.remove('speech-active-block'));
            clause.block.element.classList.add('speech-active-block');
            this.scrollBlockIntoView(clause.block.element);
          }
          this.updateBlockControlsUI();
          this.updateProgressUI();
        }

        const elapsed = now - startAt;
        let foundIdx = -1;
        for (const wt of wordTimes) {
          if (elapsed >= wt.start && elapsed < wt.end) {
            foundIdx = wt.i;
            break;
          }
        }

        if (foundIdx >= 0) {
          const actualWordIdx = clause.mapSpokenToRangeIdx(clause.spokenStartIdx + foundIdx);
          if (actualWordIdx !== this.currentWordIdx) {
            this.currentWordIdx = actualWordIdx;
            if (clause.block.ranges && actualWordIdx < clause.block.ranges.length) {
              const range = clause.block.ranges[actualWordIdx];
              const element = range.startContainer?.parentElement as HTMLElement | null;
              this.highlightRenderer.highlightWord({ wordIndex: actualWordIdx, range, element });
              this.scrollRangeIntoView(range);
            }
            this.updateProgressUI();
          }
        }
      } else if (this.scheduledEntries.length === 0 && this.inFlightSynthesis) {
        this.setBuffering(true);
      }

      this.currentRafId = requestAnimationFrame(tick);
    };

    this.currentRafId = requestAnimationFrame(tick);
  }

  public pause(): void {
    if (!this.isPlaying) return;

    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }

    this.resetNeuralStream({ cancelWorkerPending: true });

    if (this.engine && 'cancel' in this.engine && typeof this.engine.cancel === 'function') {
      this.engine.cancel();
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
    this.stopPreview();
    this.ensureAudioContext();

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

    this.resetNeuralStream({ cancelWorkerPending: true });

    if (this.engine && 'cancel' in this.engine && typeof this.engine.cancel === 'function') {
      this.engine.cancel();
    }

    if (typeof document !== 'undefined') {
      document
        .querySelectorAll('.speech-active-block')
        .forEach((el) => el.classList.remove('speech-active-block'));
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
    } else {
      this.engine?.cancelPending?.();
    }
  }

  public handleBlockScrub(targetIdx: number, commit = false): void {
    if (this.blocks.length === 0) return;
    targetIdx = Math.max(0, Math.min(this.blocks.length - 1, targetIdx));

    this.currentBlockIdx = targetIdx;
    this.currentWordIdx = 0;
    this.singleBlockMode = false;

    let priorSec = 0;
    for (let i = 0; i < targetIdx; i++) {
      priorSec += this.blockDurations[i] || 0;
    }
    this.elapsedSeconds = priorSec;

    if (typeof document !== 'undefined') {
      document
        .querySelectorAll('.speech-active-block')
        .forEach((el) => el.classList.remove('speech-active-block'));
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

    if (commit && this.isPlaying) {
      this.speakCurrentBlock(0);
    } else if (commit) {
      this.engine?.cancelPending?.();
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

      this.elements.mobileIconPlay?.classList.add('hidden');
      this.elements.mobileIconPause?.classList.remove('hidden');
      this.elements.mobileDock?.classList.remove(
        'translate-y-full',
        'opacity-0',
        'pointer-events-none'
      );
      this.elements.mobileDock?.classList.add('translate-y-0', 'opacity-100');
    } else {
      this.elements.iconPlay?.classList.remove('hidden');
      this.elements.iconPause?.classList.add('hidden');
      if (this.elements.tooltip) {
        this.elements.tooltip.textContent = this.isPaused ? 'Resume narration' : 'Listen to article';
      }

      this.elements.mobileIconPlay?.classList.remove('hidden');
      this.elements.mobileIconPause?.classList.add('hidden');
      if (!this.isPaused) {
        this.elements.mobileDock?.classList.add(
          'translate-y-full',
          'opacity-0',
          'pointer-events-none'
        );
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
      const blockDur = Math.max(
        1,
        this.currentBlockDuration || this.blockDurations[this.currentBlockIdx] || 1
      );
      const pct = Math.min(100, (this.elapsedSeconds / blockDur) * 100);
      if (!this.isScrubbing) {
        if (this.elements.seekBar) this.elements.seekBar.value = String(this.currentBlockIdx);
        if (this.elements.mobileSeekBar)
          this.elements.mobileSeekBar.value = String(this.currentBlockIdx);
      }
      if (this.elements.mobileProgressFill) {
        this.elements.mobileProgressFill.style.width = `${pct}%`;
      }
    } else {
      const progressPct = Math.min(
        100,
        (this.currentBlockIdx / Math.max(1, this.blocks.length - 1)) * 100
      );
      if (!this.isScrubbing) {
        if (this.elements.seekBar) this.elements.seekBar.value = String(this.currentBlockIdx);
        if (this.elements.mobileSeekBar)
          this.elements.mobileSeekBar.value = String(this.currentBlockIdx);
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
      const blockDur = Math.max(
        1,
        this.currentBlockDuration || this.blockDurations[this.currentBlockIdx] || 1
      );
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
        const blockDur = Math.max(
          1,
          this.currentBlockDuration || this.blockDurations[this.currentBlockIdx] || 1
        );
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
    if (!this.isAutoFollowEnabled || this.userScrolledManually || typeof window === 'undefined')
      return;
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
      const clearFn =
        typeof window !== 'undefined' && window.clearTimeout ? window.clearTimeout : clearTimeout;
      clearFn(this.scrollTimeout);
    }
    const setFn =
      typeof window !== 'undefined' && window.setTimeout ? window.setTimeout : setTimeout;
    this.scrollTimeout = setFn(() => {
      this.isProgrammaticScrolling = false;
    }, 700) as unknown as number;
  }

  private scrollRangeIntoView(range: Range): void {
    if (!this.isAutoFollowEnabled || this.userScrolledManually || typeof window === 'undefined')
      return;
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

    this.engine = this.getActiveEngineForVoice(voiceId);
    this.syncVoiceModalUI();
    void this.refreshDiagnosticsFooter();

    if (this.isPlaying) {
      const resumeWord = Math.max(0, this.currentWordIdx);
      this.speakCurrentBlock(resumeWord);
    } else {
      this.engine?.cancelPending?.();
    }
  }

  private selectVoiceFromModal(voiceId: string): void {
    this.stopPreview();
    const shouldResume = this.wasPlayingBeforeVoiceModal;
    const anchor = this.pausedResumeAnchor;

    this.setVoiceProfile(voiceId);
    this.closeVoiceModal({ reason: 'selected' });

    if (shouldResume && anchor) {
      this.currentBlockIdx = anchor.blockIdx;
      this.currentWordIdx = anchor.wordIdx;
      this.resume();
    }
  }

  private cachePreviewPcm(key: string, pcm: Float32Array, sampleRate: number): void {
    if (this.previewPcmCache.has(key)) {
      this.previewPcmCache.delete(key);
    } else if (this.previewPcmCache.size >= MAX_PREVIEW_CACHE_ENTRIES) {
      const oldest = this.previewPcmCache.keys().next().value;
      if (oldest !== undefined) {
        this.previewPcmCache.delete(oldest);
      }
    }
    this.previewPcmCache.set(key, { pcm, sampleRate });
  }

  private getCachedPreviewPcm(key: string): { pcm: Float32Array; sampleRate: number } | undefined {
    const hit = this.previewPcmCache.get(key);
    if (!hit) return undefined;
    this.previewPcmCache.delete(key);
    this.previewPcmCache.set(key, hit);
    return hit;
  }

  /**
   * Auditions a voice card using a short personalized phrase ("Hi, I'm <Name>. This is how I sound.")
   * WITHOUT disturbing article currentBlockIdx, currentWordIdx, or highlights.
   * Uses LRU preview PCM caching for instant 0ms repeat previews and high-priority worker queueing.
   */
  public async previewVoice(voiceId: string): Promise<void> {
    if (this.activePreviewVoiceId === voiceId || this.previewLoadingVoiceId === voiceId) {
      this.stopPreview();
      return;
    }

    this.stopPreview();

    const voice = getVoiceById(voiceId, this.systemVoices);
    const sampleText = voice?.sampleText || "Hi, I'm your reading voice. This is how I sound.";
    const cacheKey = `${voiceId}::${sampleText}`;
    const neuralEngine =
      voiceId.startsWith('kokoro:') && this.kokoroState === 'ready' && this.kokoroEngine?.isReady()
        ? this.kokoroEngine
        : voiceId.startsWith('kitten:') && this.nanoState === 'ready' && this.nanoEngine?.isReady()
          ? this.nanoEngine
          : null;

    // Instant 0ms replay from in-memory preview PCM cache
    if (neuralEngine) {
      const cached = this.getCachedPreviewPcm(cacheKey);
      if (cached) {
        const ctx = this.ensureAudioContext();
        if (ctx) {
          this.activePreviewVoiceId = voiceId;
          this.previewLoadingVoiceId = null;
          this.syncPreviewButtonsUI();
          this.playPreviewPcm(ctx, cached.pcm, cached.sampleRate, voiceId);
          return;
        }
      }
    }

    const controller = new AbortController();
    this.previewAbortController = controller;

    try {
      if (neuralEngine) {
        const ctx = this.ensureAudioContext();
        if (!ctx) throw new Error('AudioContext unavailable');

        // Purge queued lower-priority article lookahead so preview jumps straight to front
        neuralEngine.cancelPending?.({ belowPriority: 'high' });

        this.previewLoadingVoiceId = voiceId;
        this.activePreviewVoiceId = null;
        this.syncPreviewButtonsUI();

        const res = await neuralEngine.synthesize(
          {
            id: `preview-${voiceId}-${Date.now()}`,
            text: sampleText,
            lang: 'en',
            voice: voiceId,
            speed: 1.0,
            priority: 'high',
          },
          controller.signal
        );
        if (controller.signal.aborted || this.previewLoadingVoiceId !== voiceId) return;

        this.recordRtfMetric(res.metrics?.rtf);
        if (res.pcm.length > 0) {
          this.cachePreviewPcm(cacheKey, res.pcm, res.sampleRate || 24000);
        }

        this.previewLoadingVoiceId = null;
        this.activePreviewVoiceId = voiceId;
        this.syncPreviewButtonsUI();
        this.playPreviewPcm(ctx, res.pcm, res.sampleRate, voiceId);
        return;
      }

      this.activePreviewVoiceId = voiceId;
      this.previewLoadingVoiceId = null;
      this.syncPreviewButtonsUI();

      // System voice audition (isolated utterance; never mutates article engine state)
      if (typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined') {
        try {
          window.speechSynthesis.cancel();
        } catch {}
        const rawVoices = (() => {
          try {
            const list = window.speechSynthesis.getVoices();
            return Array.isArray(list) ? list : [];
          } catch {
            return [];
          }
        })();
        const chosen = resolveSystemVoice(voiceId, rawVoices);
        const utt = new SpeechSynthesisUtterance(sampleText);
        if (chosen) {
          utt.voice = chosen;
          utt.lang = chosen.lang || 'en-US';
        }
        utt.rate = 1.0;
        utt.pitch = 1.0;
        utt.onend = () => {
          if (this.activePreviewVoiceId === voiceId) {
            this.activePreviewVoiceId = null;
            this.syncPreviewButtonsUI();
          }
        };
        utt.onerror = () => {
          if (this.activePreviewVoiceId === voiceId) {
            this.activePreviewVoiceId = null;
            this.syncPreviewButtonsUI();
          }
        };
        window.speechSynthesis.speak(utt);
      } else {
        this.activePreviewVoiceId = null;
        this.syncPreviewButtonsUI();
      }
    } catch {
      if (this.previewLoadingVoiceId === voiceId) {
        this.previewLoadingVoiceId = null;
      }
      if (this.activePreviewVoiceId === voiceId) {
        this.activePreviewVoiceId = null;
      }
      this.syncPreviewButtonsUI();
    }
  }

  private playPreviewPcm(
    ctx: AudioContext,
    pcm: Float32Array,
    sampleRate: number,
    voiceId: string
  ): void {
    const buffer = ctx.createBuffer(1, pcm.length, sampleRate || 24000);
    buffer.getChannelData(0).set(pcm);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    this.previewSource = source;
    source.onended = () => {
      if (this.previewSource === source) this.previewSource = null;
      if (this.activePreviewVoiceId === voiceId) {
        this.activePreviewVoiceId = null;
        this.syncPreviewButtonsUI();
      }
    };
    source.start();
  }

  public stopPreview(): void {
    if (this.previewAbortController) {
      this.previewAbortController.abort();
      this.previewAbortController = null;
    }
    if (this.previewSource) {
      try {
        this.previewSource.onended = null;
        this.previewSource.stop();
        this.previewSource.disconnect();
      } catch {}
      this.previewSource = null;
    }
    const hadState = Boolean(this.activePreviewVoiceId || this.previewLoadingVoiceId);
    if (
      this.activePreviewVoiceId &&
      this.activePreviewVoiceId.startsWith('sys:') &&
      typeof window !== 'undefined' &&
      typeof window.speechSynthesis !== 'undefined'
    ) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    this.activePreviewVoiceId = null;
    this.previewLoadingVoiceId = null;
    if (hadState) {
      this.syncPreviewButtonsUI();
    }
  }

  private syncPreviewButtonsUI(): void {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('.audio-voice-preview-btn').forEach((btn) => {
      const id = btn.getAttribute('data-voice-id');
      const isLoading = id === this.previewLoadingVoiceId;
      const isPreviewing = !isLoading && id === this.activePreviewVoiceId;
      btn.classList.toggle('is-loading', isLoading);
      btn.classList.toggle('is-previewing', isPreviewing);
      btn.setAttribute('aria-busy', String(isLoading));
      btn.setAttribute('aria-pressed', String(isPreviewing));
      if (isLoading) {
        btn.innerHTML = `<span class="audio-busy-indicator" aria-hidden="true"></span>`;
      } else if (isPreviewing) {
        btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-2.5 h-2.5 pointer-events-none"><rect x="6" y="6" width="12" height="12"></rect></svg>`;
      } else {
        btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-2.5 h-2.5 pointer-events-none"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`;
      }
    });
  }

  private ensureVoiceModalInBody(): void {
    if (typeof document === 'undefined' || !this.elements?.voiceModal) return;
    const modal = this.elements.voiceModal;
    document.querySelectorAll('#audio-reader-voice-modal').forEach((node) => {
      if (node !== modal) node.remove();
    });
    if (modal.parentElement !== document.body) {
      document.body.appendChild(modal);
    }
  }

  private getVisibleVoiceOptions(): HTMLButtonElement[] {
    const modal = this.elements?.voiceModal;
    if (!modal) return [];

    const isVisibleInsideModal = (el: HTMLElement): boolean => {
      let cur: HTMLElement | null = el;
      while (cur && cur !== modal) {
        if (cur.classList.contains('hidden') || cur.hasAttribute('hidden')) {
          return false;
        }
        cur = cur.parentElement;
      }
      return true;
    };

    const all = Array.from(
      modal.querySelectorAll('.audio-voice-option')
    ) as HTMLButtonElement[];
    return all.filter((btn) => !btn.disabled && isVisibleInsideModal(btn));
  }

  private setRovingTabindex(activeOption: HTMLElement | null): void {
    const options = this.getVisibleVoiceOptions();
    if (options.length === 0) return;

    const target =
      activeOption && options.includes(activeOption as HTMLButtonElement)
        ? activeOption
        : options.find((opt) => opt.getAttribute('data-voice-id') === this.currentVoiceProfile) ||
          options[0];

    for (const opt of options) {
      opt.setAttribute('tabindex', opt === target ? '0' : '-1');
    }
  }

  private focusVoiceOptionAt(index: number): void {
    const options = this.getVisibleVoiceOptions();
    if (options.length === 0) return;

    const wrapped = ((index % options.length) + options.length) % options.length;
    const next = options[wrapped];
    this.setRovingTabindex(next);
    if (typeof next.focus === 'function') {
      next.focus();
    }
    if (typeof next.scrollIntoView === 'function') {
      try {
        next.scrollIntoView({ block: 'nearest' });
      } catch {}
    }
  }

  private focusInitialVoiceOption(): void {
    const options = this.getVisibleVoiceOptions();
    if (options.length > 0) {
      const selectedIdx = options.findIndex(
        (opt) => opt.getAttribute('data-voice-id') === this.currentVoiceProfile
      );
      this.focusVoiceOptionAt(selectedIdx >= 0 ? selectedIdx : 0);
      return;
    }
    if (this.elements?.voiceModalClose && typeof this.elements.voiceModalClose.focus === 'function') {
      this.elements.voiceModalClose.focus();
    }
  }

  private handleVoiceModalKeydown(e: KeyboardEvent): void {
    const modal = this.elements?.voiceModal;
    if (!modal || modal.classList.contains('hidden')) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      this.closeVoiceModal({ reason: 'dismissed' });
      return;
    }

    const activeEl =
      (e.target && typeof (e.target as HTMLElement).closest === 'function'
        ? (e.target as HTMLElement)
        : null) ||
      (document.activeElement && typeof (document.activeElement as HTMLElement).closest === 'function'
        ? (document.activeElement as HTMLElement)
        : null);

    const focusedCard = activeEl?.closest('.audio-voice-option') as HTMLButtonElement | null;
    const focusedPreview = activeEl?.closest('.audio-voice-preview-btn') as HTMLButtonElement | null;

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const options = this.getVisibleVoiceOptions();
      if (options.length === 0) return;

      e.preventDefault();
      const currentVoiceId =
        focusedCard?.getAttribute('data-voice-id') ||
        focusedPreview?.getAttribute('data-voice-id') ||
        null;
      const currentIdx = currentVoiceId
        ? options.findIndex((opt) => opt.getAttribute('data-voice-id') === currentVoiceId)
        : -1;

      if (currentIdx < 0) {
        this.focusVoiceOptionAt(e.key === 'ArrowDown' ? 0 : options.length - 1);
      } else {
        this.focusVoiceOptionAt(e.key === 'ArrowDown' ? currentIdx + 1 : currentIdx - 1);
      }
      return;
    }

    const isSpace = e.code === 'Space' || e.key === ' ';
    if (isSpace) {
      if (focusedCard) {
        const vId = focusedCard.getAttribute('data-voice-id');
        if (vId) {
          e.preventDefault();
          void this.previewVoice(vId);
        }
        return;
      }
      if (focusedPreview) {
        const vId = focusedPreview.getAttribute('data-voice-id');
        if (vId) {
          e.preventDefault();
          void this.previewVoice(vId);
        }
        return;
      }
      // Allow native Space activation for other modal buttons (Download, Cancel, Clear cache, Close)
      if (activeEl?.closest('button') && modal.contains(activeEl)) {
        return;
      }
      e.preventDefault();
      return;
    }

    if (e.key === 'Enter' && focusedCard) {
      const vId = focusedCard.getAttribute('data-voice-id');
      if (vId) {
        e.preventDefault();
        this.selectVoiceFromModal(vId);
      }
    }
  }

  public openVoiceModal(): void {
    if (!this.elements?.voiceModal) return;
    this.ensureVoiceModalInBody();

    const prev = document.activeElement;
    if (prev && prev !== this.elements.voiceModal && !this.elements.voiceModal.contains(prev)) {
      this.lastFocusedBeforeVoiceModal = prev as HTMLElement;
    }

    // Auto-pause active narration so reader can audition freely without losing their place
    if (this.isPlaying) {
      this.wasPlayingBeforeVoiceModal = true;
      this.pausedResumeAnchor = {
        blockIdx: this.currentBlockIdx,
        wordIdx: this.currentWordIdx,
      };
      this.pause();
    } else if (!this.wasPlayingBeforeVoiceModal) {
      this.wasPlayingBeforeVoiceModal = false;
      this.pausedResumeAnchor = null;
    }

    if (this.previousBodyOverflow === null) {
      this.previousBodyOverflow = document.body.style.overflow;
    }
    document.body.style.overflow = 'hidden';
    this.elements.voiceModal.classList.remove('hidden');
    this.elements.voiceModal.classList.add('flex');

    this.refreshSystemVoices();
    this.updateDeviceNoteForKokoro();
    this.renderVoiceModalContent();
    this.focusInitialVoiceOption();
    void this.maybeRestoreCachedKokoro();
    void this.refreshDiagnosticsFooter();
    if (this.nanoState === 'idle') {
      void this.ensureNanoEngine();
    }
  }

  public closeVoiceModal(opts: { reason?: 'selected' | 'dismissed' } = {}): void {
    this.stopPreview();
    const reason = opts.reason || 'dismissed';
    const shouldResumeOnDismiss = reason === 'dismissed' && this.wasPlayingBeforeVoiceModal;
    const anchor = this.pausedResumeAnchor;
    const restoreTarget = this.lastFocusedBeforeVoiceModal;

    this.wasPlayingBeforeVoiceModal = false;
    this.pausedResumeAnchor = null;
    this.lastFocusedBeforeVoiceModal = null;

    if (this.elements?.voiceModal) {
      this.elements.voiceModal.classList.add('hidden');
      this.elements.voiceModal.classList.remove('flex');
    }
    if (this.previousBodyOverflow !== null) {
      document.body.style.overflow = this.previousBodyOverflow;
      this.previousBodyOverflow = null;
    }

    this.resetClearCacheButton();

    if (
      restoreTarget &&
      typeof restoreTarget.focus === 'function' &&
      typeof document.contains === 'function' &&
      document.contains(restoreTarget)
    ) {
      try {
        restoreTarget.focus();
      } catch {}
    }

    if (shouldResumeOnDismiss && anchor) {
      this.currentBlockIdx = anchor.blockIdx;
      this.currentWordIdx = anchor.wordIdx;
      this.resume();
    }
  }

  private updateDeviceNoteForKokoro(): void {
    if (!this.elements?.kokoroDeviceNote || typeof navigator === 'undefined') return;
    const nav = navigator as unknown as Record<string, unknown>;
    const mem = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined;
    const isNarrow = typeof window !== 'undefined' && window.innerWidth < 768;
    const showTip = isNarrow || (mem !== undefined && mem < 4);
    this.elements.kokoroDeviceNote.classList.toggle('hidden', !showTip);
  }

  private updateNanoProgressUI(percent: number, text: string): void {
    if (this.elements?.nanoProgressWrap) {
      this.elements.nanoProgressWrap.classList.remove('hidden');
      this.elements.nanoProgressWrap.classList.add('flex');
    }
    if (this.elements?.nanoProgressBar) {
      this.elements.nanoProgressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
    }
    if (this.elements?.nanoProgressText) {
      this.elements.nanoProgressText.textContent = text;
    }
    if (this.elements?.nanoStatusPill) {
      this.elements.nanoStatusPill.textContent = `Loading ${Math.round(percent)}%`;
    }
  }

  private updateKokoroProgressUI(percent: number, text: string): void {
    if (this.elements?.kokoroProgressWrap) {
      this.elements.kokoroProgressWrap.classList.remove('hidden');
      this.elements.kokoroProgressWrap.classList.add('flex');
    }
    if (this.elements?.kokoroProgressBar) {
      this.elements.kokoroProgressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
    }
    if (this.elements?.kokoroProgressText) {
      this.elements.kokoroProgressText.textContent = text;
    }
    if (this.elements?.kokoroStatusPill) {
      this.elements.kokoroStatusPill.textContent = `Downloading ${Math.round(percent)}%`;
    }
  }

  /**
   * Builds a voice radio card strictly with safe DOM APIs (createElement + textContent)
   * so unusual OS voice names can never inject HTML/script.
   */
  private createVoiceCardElement(voice: VoiceOption): HTMLElement {
    const isSelected = voice.id === this.currentVoiceProfile;
    const isPreviewing = voice.id === this.activePreviewVoiceId;

    const row = document.createElement('div');
    row.className = 'flex items-stretch gap-1.5';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = [
      'audio-voice-option',
      'group',
      'flex-1',
      'min-w-0',
      'flex',
      'items-start',
      'justify-between',
      'gap-2',
      'p-2.5',
      'rounded-xl',
      'border',
      'text-left',
      'cursor-pointer',
      'transition-colors',
      isSelected ? 'border-primary bg-surface-container/60' : 'border-outline-variant hover:border-read-accent',
    ].join(' ');
    btn.setAttribute('data-voice-id', voice.id);
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(isSelected));

    const textCol = document.createElement('div');
    textCol.className = 'flex flex-col gap-0.5 min-w-0';

    const titleRow = document.createElement('span');
    titleRow.className =
      'text-[12px] font-semibold text-read-text-primary group-hover:text-read-accent flex items-center gap-1.5 flex-wrap';
    titleRow.textContent = voice.label;

    const badge = document.createElement('span');
    badge.className = `voice-badge pg-pill !py-0.5 !px-1.5 !text-[9px]${isSelected ? ' pg-pill--accent' : ''}`;
    badge.textContent = voice.badge;
    titleRow.appendChild(badge);

    const desc = document.createElement('span');
    desc.className = 'text-[10.5px] text-read-text-secondary truncate';
    desc.textContent = voice.description;

    textCol.appendChild(titleRow);
    textCol.appendChild(desc);

    const check = document.createElement('span');
    check.className = `voice-check text-read-accent font-bold text-sm pt-0.5 shrink-0${isSelected ? '' : ' hidden'}`;
    check.textContent = '✓';

    btn.appendChild(textCol);
    btn.appendChild(check);

    // Compact one-click Sample preview icon button
    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = `audio-voice-preview-btn shrink-0 w-9 rounded-xl border border-outline-variant bg-surface-container/40 hover:border-read-accent text-read-text-secondary hover:text-read-accent flex items-center justify-center cursor-pointer transition-colors${isPreviewing ? ' is-previewing' : ''}`;
    previewBtn.setAttribute('data-voice-id', voice.id);
    previewBtn.setAttribute('aria-label', `Preview ${voice.label}`);
    previewBtn.setAttribute('aria-pressed', String(isPreviewing));
    previewBtn.title = `Preview ${voice.label}`;
    previewBtn.innerHTML = isPreviewing
      ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-2.5 h-2.5 pointer-events-none"><rect x="6" y="6" width="12" height="12"></rect></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-2.5 h-2.5 pointer-events-none"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`;

    row.appendChild(btn);
    row.appendChild(previewBtn);
    return row;
  }

  private clearElementChildren(el: HTMLElement): void {
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  public renderVoiceModalContent(): void {
    if (!this.elements || typeof document === 'undefined') return;

    const modal = this.elements.voiceModal;
    const activeEl = document.activeElement as HTMLElement | null;
    const focusedVoiceId =
      modal &&
      !modal.classList.contains('hidden') &&
      activeEl &&
      typeof activeEl.closest === 'function' &&
      modal.contains(activeEl)
        ? activeEl.closest('.audio-voice-option')?.getAttribute('data-voice-id') || null
        : null;

    // 1. KittenTTS Nano section
    if (this.elements.nanoVoiceList) {
      this.clearElementChildren(this.elements.nanoVoiceList);
      if (this.nanoState === 'ready') {
        this.elements.nanoProgressWrap?.classList.add('hidden');
        this.elements.nanoProgressWrap?.classList.remove('flex');
        if (this.elements.nanoStatusPill) {
          this.elements.nanoStatusPill.textContent = 'Ready · 8 voices';
          this.elements.nanoStatusPill.classList.add('pg-pill--success');
          this.elements.nanoStatusPill.classList.remove('pg-pill--warning');
        }
        for (const v of KITTEN_NANO_VOICES) {
          this.elements.nanoVoiceList.appendChild(this.createVoiceCardElement(v));
        }
      } else if (this.nanoState === 'loading') {
        this.updateNanoProgressUI(this.nanoProgress, `Loading neural voices… ${this.nanoProgress}%`);
        const msg = document.createElement('p');
        msg.className = 'text-[11px] text-read-text-secondary px-1';
        msg.textContent = 'Browser voices remain instant while KittenTTS Nano loads.';
        this.elements.nanoVoiceList.appendChild(msg);
      } else if (this.nanoState === 'error') {
        this.elements.nanoProgressWrap?.classList.add('hidden');
        if (this.elements.nanoStatusPill) {
          this.elements.nanoStatusPill.textContent = 'Offline fallback';
          this.elements.nanoStatusPill.classList.remove('pg-pill--success');
          this.elements.nanoStatusPill.classList.add('pg-pill--warning');
        }
        const msg = document.createElement('p');
        msg.className = 'text-[11px] text-read-text-secondary px-1';
        msg.textContent = this.nanoErrorMsg
          ? `Using browser voices (${this.nanoErrorMsg}).`
          : 'Neural pack unavailable — using browser voices.';
        this.elements.nanoVoiceList.appendChild(msg);
      } else {
        if (this.elements.nanoStatusPill) {
          this.elements.nanoStatusPill.textContent = 'Not loaded';
          this.elements.nanoStatusPill.classList.remove('pg-pill--success', 'pg-pill--warning');
        }
        const msg = document.createElement('p');
        msg.className = 'text-[11px] text-read-text-secondary px-1';
        msg.textContent = '8 distinct on-device neural voices load quietly on idle.';
        this.elements.nanoVoiceList.appendChild(msg);
      }
    }

    // 2. Kokoro-82M HD section (opt-in download)
    if (this.elements.kokoroVoiceList && this.elements.kokoroCta) {
      if (this.kokoroState === 'ready') {
        this.elements.kokoroCta.classList.add('hidden');
        this.elements.kokoroVoiceList.classList.remove('hidden');
        this.elements.kokoroVoiceList.classList.add('flex');
        this.clearElementChildren(this.elements.kokoroVoiceList);
        if (this.elements.kokoroStatusPill) {
          this.elements.kokoroStatusPill.textContent = 'Ready · 11 voices';
          this.elements.kokoroStatusPill.classList.add('pg-pill--success');
        }
        for (const v of KOKORO_HD_VOICES) {
          this.elements.kokoroVoiceList.appendChild(this.createVoiceCardElement(v));
        }
      } else {
        this.elements.kokoroCta.classList.remove('hidden');
        this.elements.kokoroVoiceList.classList.add('hidden');
        this.elements.kokoroVoiceList.classList.remove('flex');
        const isLoading = this.kokoroState === 'loading';
        if (this.elements.kokoroDownloadBtn) {
          this.elements.kokoroDownloadBtn.classList.toggle('hidden', isLoading);
        }
        if (this.elements.kokoroProgressWrap) {
          this.elements.kokoroProgressWrap.classList.toggle('hidden', !isLoading);
          this.elements.kokoroProgressWrap.classList.toggle('flex', isLoading);
        }
        if (this.elements.kokoroError) {
          this.elements.kokoroError.classList.toggle('hidden', !this.kokoroErrorMsg);
          this.elements.kokoroError.textContent = this.kokoroErrorMsg;
        }
        if (isLoading) {
          this.updateKokoroProgressUI(
            this.kokoroProgress,
            `Downloading HD pack… ${Math.round(this.kokoroProgress)}%`
          );
        } else if (this.elements.kokoroStatusPill) {
          this.elements.kokoroStatusPill.textContent = 'Optional · ~92 MB';
          this.elements.kokoroStatusPill.classList.remove('pg-pill--success');
        }
      }
    }

    // 3. Deduplicated Browser System Voices section (both Local and Online)
    if (this.elements.systemVoiceList) {
      this.clearElementChildren(this.elements.systemVoiceList);
      if (this.systemVoices.length === 0) {
        if (this.elements.systemStatusPill) {
          this.elements.systemStatusPill.textContent = 'None detected';
        }
        const msg = document.createElement('p');
        msg.className = 'text-[11px] text-read-text-secondary px-1';
        msg.textContent = 'No English browser voices detected yet.';
        this.elements.systemVoiceList.appendChild(msg);
      } else {
        if (this.elements.systemStatusPill) {
          const n = this.systemVoices.length;
          this.elements.systemStatusPill.textContent = `${n} ${n === 1 ? 'voice' : 'voices'} · 0 KB`;
        }
        for (const v of this.systemVoices) {
          this.elements.systemVoiceList.appendChild(this.createVoiceCardElement(v));
        }
      }
    }

    this.syncVoiceModalUI();

    const restored = focusedVoiceId
      ? this.getVisibleVoiceOptions().find(
          (opt) => opt.getAttribute('data-voice-id') === focusedVoiceId
        ) || null
      : null;
    this.setRovingTabindex(restored);
    if (restored && typeof restored.focus === 'function') {
      restored.focus();
    }
  }

  public syncVoiceModalUI(): void {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('.audio-voice-option').forEach((btn) => {
      const id = btn.getAttribute('data-voice-id');
      const isSelected = id === this.currentVoiceProfile;
      btn.setAttribute('aria-checked', String(isSelected));
      const check = btn.querySelector('.voice-check');
      const badge = btn.querySelector('.voice-badge');
      if (isSelected) {
        btn.classList.add('border-primary', 'bg-surface-container/60');
        btn.classList.remove('border-outline-variant');
        check?.classList.remove('hidden');
        badge?.classList.add('pg-pill--accent');
      } else {
        btn.classList.remove('border-primary', 'bg-surface-container/60');
        btn.classList.add('border-outline-variant');
        check?.classList.add('hidden');
        badge?.classList.remove('pg-pill--accent');
      }
    });
    this.syncPreviewButtonsUI();
  }

  private getRuntimeStatusLabel(): string {
    const avgRtf = this.getAverageRtf();
    const isSlow =
      this.recentRtfs.length >= 3 && avgRtf !== null && avgRtf > SLOW_DEVICE_RTF_THRESHOLD;

    if (this.currentVoiceProfile.startsWith('kokoro:') && this.kokoroState === 'ready') {
      const rtfTxt = avgRtf !== null ? ` · ${avgRtf}× RTF` : '';
      const tip = isSlow ? ' · Slow device — try KittenTTS Nano or Browser Voice' : '';
      return `Active: Kokoro-82M HD (on-device${rtfTxt})${tip}`;
    }
    if (this.currentVoiceProfile.startsWith('kitten:') && this.nanoState === 'ready') {
      const rtfTxt = avgRtf !== null ? ` · ${avgRtf}× RTF` : '';
      const tip = isSlow ? ' · Slow device — try Browser Voice' : '';
      return `Active: KittenTTS Nano (on-device${rtfTxt})${tip}`;
    }
    const sys = this.systemVoices.find((v) => v.id === this.currentVoiceProfile);
    if (sys) {
      return sys.tier === 'system-online'
        ? `Active: Online browser voice (${sys.label})`
        : `Active: Local OS voice (${sys.label})`;
    }
    return this.systemVoices.length > 0
      ? 'Active: Local OS voice fallback'
      : 'Active: Waiting for voices';
  }

  public async refreshDiagnosticsFooter(): Promise<void> {
    if (this.elements?.diagRuntimePill) {
      this.elements.diagRuntimePill.textContent = this.getRuntimeStatusLabel();
    }
    if (this.elements?.diagCacheSummary) {
      try {
        const diag = await getTtsCacheDiagnostics();
        const nanoTxt = diag.nanoCached
          ? `Nano: ${formatBytesCompact(diag.nanoBytes)}`
          : diag.nanoBytes > 0
            ? `Nano: Partial (${formatBytesCompact(diag.nanoBytes)})`
            : 'Nano: Not cached';
        const hdTxt = diag.kokoroCached
          ? `HD: ${formatBytesCompact(diag.kokoroBytes)}`
          : diag.kokoroBytes > 0
            ? `HD: Partial (${formatBytesCompact(diag.kokoroBytes)})`
            : 'HD: Not downloaded';
        const totalTxt = diag.totalBytes > 0 ? ` · Total ${formatBytesCompact(diag.totalBytes)}` : '';
        this.elements.diagCacheSummary.textContent = `${nanoTxt} · ${hdTxt}${totalTxt}`;
      } catch {
        this.elements.diagCacheSummary.textContent = 'Cache: Unavailable in this browser context';
      }
    }
  }

  private resetClearCacheButton(): void {
    this.clearCacheConfirmArmed = false;
    if (this.clearCacheConfirmTimer) {
      clearTimeout(this.clearCacheConfirmTimer);
      this.clearCacheConfirmTimer = null;
    }
    if (this.elements?.diagClearCacheBtn) {
      this.elements.diagClearCacheBtn.textContent = 'Clear cache';
    }
  }

  private async handleClearCacheClick(): Promise<void> {
    if (!this.clearCacheConfirmArmed) {
      this.clearCacheConfirmArmed = true;
      if (this.elements?.diagClearCacheBtn) {
        this.elements.diagClearCacheBtn.textContent = 'Confirm clear?';
      }
      this.clearCacheConfirmTimer = setTimeout(() => this.resetClearCacheButton(), 4000);
      return;
    }

    this.resetClearCacheButton();
    this.stopPreview();
    this.previewPcmCache.clear();
    this.recentRtfs = [];
    this.cancelKokoroHdDownload();

    if (this.nanoEngine) {
      this.nanoEngine.dispose();
      this.nanoEngine = null;
    }
    if (this.kokoroEngine) {
      this.kokoroEngine.dispose();
      this.kokoroEngine = null;
    }
    this.nanoState = 'idle';
    this.nanoProgress = 0;
    this.kokoroState = 'idle';
    this.kokoroProgress = 0;

    await clearTtsCaches('all');

    // Fall back seamlessly to first deduplicated system voice if active voice was neural
    if (this.currentVoiceProfile.startsWith('kitten:') || this.currentVoiceProfile.startsWith('kokoro:')) {
      const nextFallback = this.systemVoices[0]?.id || '';
      this.currentVoiceProfile = nextFallback;
      this.engine = this.systemEngine;
      this.systemEngine.setVoice(nextFallback);
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          if (nextFallback) window.localStorage.setItem('pomegranate:tts:voice', nextFallback);
          else window.localStorage.removeItem('pomegranate:tts:voice');
        } catch {}
      }
    }

    this.renderVoiceModalContent();
    await this.refreshDiagnosticsFooter();
    if (this.elements?.diagCacheSummary) {
      this.elements.diagCacheSummary.textContent = 'Cache cleared · Using browser voices';
    }
  }

  private dispatchState(state: 'playing' | 'paused' | 'buffering' | 'stopped'): void {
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
