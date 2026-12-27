import { describe, it, expect } from 'vitest';
import {
  planClausesForBlock,
  DEFAULT_PAUSE_MAP,
  scalePauseBySpeed,
} from '../src/lib/tts/clause-planner';

describe('ClausePlanner (Prosody, Chunking & Pause Maps)', () => {
  it('exposes the default pause map with exact specification constants', () => {
    expect(DEFAULT_PAUSE_MAP.commaMs).toBe(180);
    expect(DEFAULT_PAUSE_MAP.semicolonMs).toBe(260);
    expect(DEFAULT_PAUSE_MAP.periodMs).toBe(420);
    expect(DEFAULT_PAUSE_MAP.questionMs).toBe(450);
    expect(DEFAULT_PAUSE_MAP.ellipsisMs).toBe(500);
    expect(DEFAULT_PAUSE_MAP.paragraphMs).toBe(750);
    expect(DEFAULT_PAUSE_MAP.afterTitleMs).toBe(900);
    expect(DEFAULT_PAUSE_MAP.beforeHeadingMs).toBe(800);
    expect(DEFAULT_PAUSE_MAP.afterHeadingMs).toBe(650);
  });

  it('keeps short sentences as a single clause chunk', () => {
    const text = 'Pomegranate is a static blog engine.';
    const chunks = planClausesForBlock({
      blockId: 'b0',
      blockType: 'paragraph',
      text,
      startWordIndex: 0,
    });

    expect(chunks.length).toBe(1);
    expect(chunks[0].text).toBe(text);
    expect(chunks[0].startWordIndex).toBe(0);
    expect(chunks[0].endWordIndex).toBe(5);
    expect(chunks[0].pauseAfterMs).toBe(DEFAULT_PAUSE_MAP.paragraphMs);
  });

  it('splits long sentences at commas and punctuation boundaries', () => {
    const text =
      'When the compiler parses the abstract syntax tree, it must resolve each token, verify type invariants, and emit optimized bytecode.';
    const chunks = planClausesForBlock({
      blockId: 'b1',
      blockType: 'paragraph',
      text,
      startWordIndex: 0,
      maxWordsPerClause: 8,
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0].text).toContain('When the compiler parses the abstract syntax tree,');
    expect(chunks[0].pauseAfterMs).toBe(DEFAULT_PAUSE_MAP.commaMs);
  });

  it('assigns correct pauses for titles and headings', () => {
    const titleChunks = planClausesForBlock({
      blockId: 'title',
      blockType: 'title',
      text: 'Understanding Neural TTS in Modern Browsers',
      startWordIndex: 0,
    });
    expect(titleChunks[0].pauseAfterMs).toBe(DEFAULT_PAUSE_MAP.afterTitleMs);

    const headingChunks = planClausesForBlock({
      blockId: 'h1',
      blockType: 'heading',
      text: 'Section 1: Architecture',
      startWordIndex: 0,
    });
    expect(headingChunks[0].pauseBeforeMs).toBe(DEFAULT_PAUSE_MAP.beforeHeadingMs);
    expect(headingChunks[0].pauseAfterMs).toBe(DEFAULT_PAUSE_MAP.afterHeadingMs);
  });

  it('handles question marks and exclamation points with appropriate pauses', () => {
    const qChunks = planClausesForBlock({
      blockId: 'q',
      blockType: 'paragraph',
      text: 'Can we run neural speech entirely offline? Absolutely!',
      startWordIndex: 0,
    });
    expect(qChunks.length).toBe(2);
    expect(qChunks[0].pauseAfterMs).toBe(DEFAULT_PAUSE_MAP.questionMs);
    expect(qChunks[1].pauseAfterMs).toBe(DEFAULT_PAUSE_MAP.paragraphMs);
  });

  it('scales pauses inversely with playback speed', () => {
    const basePause = 500;
    expect(scalePauseBySpeed(basePause, 1.0)).toBe(500);
    expect(scalePauseBySpeed(basePause, 1.25)).toBe(400); // 500 / 1.25 = 400
    expect(scalePauseBySpeed(basePause, 2.0)).toBe(250); // 500 / 2.0 = 250
    expect(scalePauseBySpeed(basePause, 0.5)).toBe(1000); // 500 / 0.5 = 1000
  });

  it('strictly preserves contiguous word indexing across clauses', () => {
    const text = 'First part of text, and second part of text.';
    const chunks = planClausesForBlock({
      blockId: 'b2',
      blockType: 'paragraph',
      text,
      startWordIndex: 10,
      maxWordsPerClause: 5,
    });

    let expectedStart = 10;
    let expectedOffset = 0;
    for (const c of chunks) {
      expect(c.startWordIndex).toBe(expectedStart);
      expect(c.blockWordOffset).toBe(expectedOffset);
      expect(c.endWordIndex).toBeGreaterThanOrEqual(c.startWordIndex);
      expectedStart = c.endWordIndex + 1;
      expectedOffset += c.wordCount;
    }
  });

  it('force-splits oversized punctuation-free sentences to bound neural synthesis latency', () => {
    const longSentence =
      'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega extra words keep going.';
    const chunks = planClausesForBlock({
      blockId: 'b3',
      blockType: 'paragraph',
      text: longSentence,
      startWordIndex: 0,
      maxWordsPerClause: 10,
    });

    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const c of chunks) {
      expect(c.wordCount).toBeLessThanOrEqual(10);
    }
    expect(chunks.map((c) => c.text).join(' ')).toBe(longSentence);
  });

  it('tightens the first clause when firstClauseMaxWords is provided for fast TTFA', () => {
    const text =
      'This opening sentence introduces how neural streaming keeps playback smooth and responsive across long articles.';
    const chunks = planClausesForBlock({
      blockId: 'b4',
      blockType: 'paragraph',
      text,
      startWordIndex: 0,
      maxWordsPerClause: 14,
      firstClauseMaxWords: 6,
    });

    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0].wordCount).toBeLessThanOrEqual(6);
    expect(chunks[0].blockWordOffset).toBe(0);
    expect(chunks[1].blockWordOffset).toBe(chunks[0].wordCount);
  });
});
