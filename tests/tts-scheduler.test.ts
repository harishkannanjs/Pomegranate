import { describe, it, expect } from 'vitest';
import { HighlightRenderer, type HighlightWordTarget } from '../src/lib/tts/highlight-renderer';
import { AudioScheduler, type ScheduledAudioChunk } from '../src/lib/tts/scheduler';

describe('HighlightRenderer (CSS Custom Highlight API & Fallback)', () => {
  it('detects CSS.highlights capability safely', () => {
    const renderer = new HighlightRenderer();
    expect(typeof renderer.isCustomHighlightSupported()).toBe('boolean');
  });

  it('sets and clears active word highlights without throwing in headless environments', () => {
    const renderer = new HighlightRenderer();
    const target: HighlightWordTarget = {
      wordIndex: 0,
      range: null,
      element: null,
    };

    expect(() => renderer.highlightWord(target)).not.toThrow();
    expect(() => renderer.clear()).not.toThrow();
  });
});

describe('AudioScheduler (Gapless Web Audio Timeline & Pause Gaps)', () => {
  it('schedules chunks gaplessly with pause intervals', () => {
    const scheduler = new AudioScheduler(24000);

    const chunk1: ScheduledAudioChunk = {
      id: 'c1',
      durationSec: 1.5,
      pauseAfterSec: 0.25,
      pcm: new Float32Array(24000 * 1.5),
      wordTimes: [
        { i: 0, start: 0, end: 0.5 },
        { i: 1, start: 0.5, end: 1.0 },
        { i: 2, start: 1.0, end: 1.5 },
      ],
    };

    const chunk2: ScheduledAudioChunk = {
      id: 'c2',
      durationSec: 2.0,
      pauseAfterSec: 0.5,
      pcm: new Float32Array(24000 * 2.0),
      wordTimes: [
        { i: 3, start: 0, end: 1.0 },
        { i: 4, start: 1.0, end: 2.0 },
      ],
    };

    scheduler.queueChunk(chunk1);
    scheduler.queueChunk(chunk2);

    const timeline = scheduler.getWordTimeline();
    expect(timeline.length).toBe(5);

    // Chunk 1 starts at 0
    expect(timeline[0].globalStartSec).toBeCloseTo(0);
    expect(timeline[2].globalEndSec).toBeCloseTo(1.5);

    // Chunk 2 starts at Chunk 1 end (1.5) + pause (0.25) = 1.75
    expect(timeline[3].globalStartSec).toBeCloseTo(1.75);
    expect(timeline[4].globalEndSec).toBeCloseTo(3.75);
  });

  it('performs binary search on word timeline with microsecond precision', () => {
    const scheduler = new AudioScheduler(24000);
    scheduler.queueChunk({
      id: 'c1',
      durationSec: 2.0,
      pauseAfterSec: 0.0,
      pcm: new Float32Array(24000 * 2.0),
      wordTimes: [
        { i: 0, start: 0.0, end: 0.5 },
        { i: 1, start: 0.5, end: 1.2 },
        { i: 2, start: 1.2, end: 2.0 },
      ],
    });

    expect(scheduler.findActiveWordIndexAt(0.2)).toBe(0);
    expect(scheduler.findActiveWordIndexAt(0.5)).toBe(1);
    expect(scheduler.findActiveWordIndexAt(1.0)).toBe(1);
    expect(scheduler.findActiveWordIndexAt(1.5)).toBe(2);
    expect(scheduler.findActiveWordIndexAt(2.5)).toBe(-1); // Past end
  });
});
