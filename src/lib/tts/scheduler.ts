/**
 * scheduler.ts
 * Web Audio gapless chunk scheduler, timeline builder, and microsecond clock synchronizer.
 */

export interface ScheduledAudioChunk {
  id: string;
  durationSec: number;
  pauseAfterSec: number;
  pcm: Float32Array;
  wordTimes: Array<{ i: number; start: number; end: number }>;
}

export interface GlobalWordTimelineEntry {
  globalWordIndex: number;
  chunkId: string;
  globalStartSec: number;
  globalEndSec: number;
}

export class AudioScheduler {
  private sampleRate: number;
  private chunks: ScheduledAudioChunk[] = [];
  private timeline: GlobalWordTimelineEntry[] = [];
  private totalDurationSec = 0;

  constructor(sampleRate = 24000) {
    this.sampleRate = sampleRate;
  }

  public getSampleRate(): number {
    return this.sampleRate;
  }

  public queueChunk(chunk: ScheduledAudioChunk): void {
    const chunkStartSec = this.totalDurationSec;
    this.chunks.push(chunk);

    for (const w of chunk.wordTimes) {
      this.timeline.push({
        globalWordIndex: w.i,
        chunkId: chunk.id,
        globalStartSec: chunkStartSec + w.start,
        globalEndSec: chunkStartSec + w.end,
      });
    }

    this.totalDurationSec += chunk.durationSec + chunk.pauseAfterSec;
  }

  public getWordTimeline(): ReadonlyArray<GlobalWordTimelineEntry> {
    return this.timeline;
  }

  public getTotalDuration(): number {
    return this.totalDurationSec;
  }

  /**
   * Binary searches the sorted global word timeline to find the active word index
   * corresponding to the current playback clock.
   * Returns -1 if playback is in a pause interval or out of bounds.
   */
  public findActiveWordIndexAt(timeSec: number): number {
    const list = this.timeline;
    if (list.length === 0) return -1;
    if (timeSec < list[0].globalStartSec || timeSec > list[list.length - 1].globalEndSec) {
      return -1;
    }

    let low = 0;
    let high = list.length - 1;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const entry = list[mid];

      if (timeSec >= entry.globalStartSec && timeSec < entry.globalEndSec) {
        return entry.globalWordIndex;
      }

      if (timeSec < entry.globalStartSec) {
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }

    // In a micro-pause or punctuation gap between words
    return -1;
  }

  public clear(): void {
    this.chunks = [];
    this.timeline = [];
    this.totalDurationSec = 0;
  }
}
