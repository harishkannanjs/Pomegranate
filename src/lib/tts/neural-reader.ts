/**
 * neural-reader.ts
 * End-to-end controller for on-device live neural TTS reader.
 * Orchestrates ArticleReader -> TextNormalizer -> ClausePlanner -> SpeechEngine -> AudioScheduler -> HighlightRenderer
 */

import { extractArticleReadableBlocks, type ArticleBlock } from './article-reader';
import { normalizeTextForSpeech } from './normalizer';
import { planClausesForBlock, type ClauseChunk } from './clause-planner';
import { createSpeechEngine, type SpeechEngine } from './engine';
import { AudioScheduler, type ScheduledAudioChunk } from './scheduler';
import { HighlightRenderer } from './highlight-renderer';

export type ReaderState =
  | 'idle'
  | 'preparing'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'ended'
  | 'error';

export interface PlannedReaderBlock {
  block: ArticleBlock;
  normalizedText: string;
  clauses: ClauseChunk[];
}

export class NeuralReaderController {
  private state: ReaderState = 'idle';
  private blocks: PlannedReaderBlock[] = [];
  private speed = 1.0;
  private scheduler: AudioScheduler;
  private highlightRenderer: HighlightRenderer;
  private engine: SpeechEngine | null = null;
  private audioCtx: AudioContext | null = null;
  private currentAbortController: AbortController | null = null;
  private activeWordIndex = -1;

  public getActiveWordIndex(): number {
    return this.activeWordIndex;
  }
  public onStateChange?: (state: ReaderState, details?: { progress?: number; error?: string }) => void;
  public onTimeUpdate?: (currentTimeSec: number, totalDurationSec: number) => void;
  public onWordHighlight?: (wordIndex: number) => void;

  constructor() {
    this.scheduler = new AudioScheduler(24000);
    this.highlightRenderer = new HighlightRenderer();
  }

  public getState(): ReaderState {
    return this.state;
  }

  public getSpeed(): number {
    return this.speed;
  }

  public setSpeed(speed: number): void {
    this.speed = Math.max(0.5, Math.min(2.0, speed));
  }

  public getBlocks(): ReadonlyArray<ArticleBlock> {
    return this.blocks.map((b) => b.block);
  }

  public loadArticle(articleElement: HTMLElement): void {
    this.dispose();

    const rawBlocks = extractArticleReadableBlocks(articleElement);
    let runningWordIndex = 0;
    this.blocks = rawBlocks.map((block) => {
      const norm = normalizeTextForSpeech(block.text);
      const clauses = planClausesForBlock({
        blockId: block.id,
        blockType: block.blockType,
        text: norm.normalizedText,
        startWordIndex: runningWordIndex,
      });
      const wordCount = norm.normalizedText.trim().split(/\s+/).filter(Boolean).length;
      runningWordIndex += wordCount;
      return {
        block,
        normalizedText: norm.normalizedText,
        clauses,
      };
    });

    this.state = 'idle';
    this.notifyState();
  }

  public async start(): Promise<void> {
    if (this.blocks.length === 0) return;

    this.state = 'preparing';
    this.notifyState({ progress: 10 });

    this.currentAbortController = new AbortController();

    try {
      if (!this.engine) {
        this.engine = await createSpeechEngine('neural');
      }

      await this.engine.prepare((progress) => {
        this.notifyState({ progress });
      }, this.currentAbortController.signal);

      // Synthesize first batch of clauses
      for (const b of this.blocks) {
        for (const clause of b.clauses) {
          if (this.currentAbortController.signal.aborted) return;

          const res = await this.engine.synthesize(
            { id: clause.id, text: clause.text, lang: 'en-US' },
            this.currentAbortController.signal
          );

          const scheduled: ScheduledAudioChunk = {
            id: clause.id,
            durationSec: res.pcm.length / res.sampleRate,
            pauseAfterSec: clause.pauseAfterMs / 1000,
            pcm: res.pcm,
            wordTimes: res.wordTimes || [],
          };

          this.scheduler.queueChunk(scheduled);
        }
      }

      this.state = 'playing';
      this.notifyState();
    } catch (err) {
      if (this.currentAbortController?.signal.aborted) return;
      this.state = 'error';
      this.notifyState({ error: String(err) });
    }
  }

  public pause(): void {
    if (this.state === 'playing') {
      this.state = 'paused';
      this.notifyState();
    }
  }

  public resume(): void {
    if (this.state === 'paused') {
      this.state = 'playing';
      this.notifyState();
    }
  }

  public stop(): void {
    if (this.currentAbortController) {
      this.currentAbortController.abort();
      this.currentAbortController = null;
    }
    this.scheduler.clear();
    this.highlightRenderer.clear();
    this.state = 'idle';
    this.activeWordIndex = -1;
    this.notifyState();
  }

  public dispose(): void {
    this.stop();
    this.blocks = [];
    if (this.engine) {
      this.engine.dispose();
      this.engine = null;
    }
    if (this.audioCtx) {
      try {
        this.audioCtx.close();
      } catch {}
      this.audioCtx = null;
    }
  }

  private notifyState(details?: { progress?: number; error?: string }): void {
    this.onStateChange?.(this.state, details);
  }
}
