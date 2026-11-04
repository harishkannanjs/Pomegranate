/**
 * clause-planner.ts
 * Breaks narrative prose blocks into short clause-level chunks (~12-18 words)
 * with precise pause map metadata.
 * Bounds intra-chunk word timing drift and enables fast time-to-first-audio.
 */

export interface PauseMap {
  commaMs: number;
  semicolonMs: number;
  colonMs: number;
  dashMs: number;
  periodMs: number;
  questionMs: number;
  exclamationMs: number;
  ellipsisMs: number;
  paragraphMs: number;
  listItemMs: number;
  beforeHeadingMs: number;
  afterHeadingMs: number;
  afterTitleMs: number;
  afterCaptionMs: number;
}

export const DEFAULT_PAUSE_MAP: PauseMap = {
  commaMs: 180,
  semicolonMs: 260,
  colonMs: 260,
  dashMs: 260,
  periodMs: 420,
  questionMs: 450,
  exclamationMs: 450,
  ellipsisMs: 500,
  paragraphMs: 750,
  listItemMs: 320,
  beforeHeadingMs: 800,
  afterHeadingMs: 650,
  afterTitleMs: 900,
  afterCaptionMs: 400,
};

export function scalePauseBySpeed(pauseMs: number, speed: number): number {
  if (speed <= 0) return pauseMs;
  return Math.round(pauseMs / speed);
}

export interface ClauseChunk {
  id: string;
  blockId: string;
  text: string;
  startWordIndex: number;
  endWordIndex: number;
  pauseAfterMs: number;
  pauseBeforeMs: number;
  blockType?: 'title' | 'heading' | 'paragraph' | 'list' | 'quote' | 'table' | 'caption';
}

export interface PlanClausesOptions {
  blockId: string;
  blockType: 'title' | 'heading' | 'paragraph' | 'list' | 'quote' | 'table' | 'caption';
  text: string;
  startWordIndex: number;
  maxWordsPerClause?: number;
  pauseMap?: PauseMap;
}

function determinePunctuationPause(text: string, isLastClause: boolean, blockType: string, pauseMap: PauseMap): number {
  const trimmed = text.trim();

  if (isLastClause) {
    if (blockType === 'title') return pauseMap.afterTitleMs;
    if (blockType === 'heading') return pauseMap.afterHeadingMs;
    if (blockType === 'list') return pauseMap.listItemMs;
    if (blockType === 'caption') return pauseMap.afterCaptionMs;
    return pauseMap.paragraphMs;
  }

  if (trimmed.endsWith('...') || trimmed.endsWith('…')) {
    return pauseMap.ellipsisMs;
  }
  if (trimmed.endsWith('?')) {
    return pauseMap.questionMs;
  }
  if (trimmed.endsWith('!')) {
    return pauseMap.exclamationMs;
  }
  if (trimmed.endsWith(',')) {
    return pauseMap.commaMs;
  }
  if (trimmed.endsWith(';') || trimmed.endsWith(':') || trimmed.endsWith('—') || trimmed.endsWith('--')) {
    return pauseMap.semicolonMs;
  }
  if (trimmed.endsWith('.')) {
    return pauseMap.periodMs;
  }

  return pauseMap.commaMs;
}

export function planClausesForBlock(options: PlanClausesOptions): ClauseChunk[] {
  const {
    blockId,
    blockType,
    text,
    startWordIndex,
    maxWordsPerClause = 14,
    pauseMap = DEFAULT_PAUSE_MAP,
  } = options;

  const trimmed = text.trim();
  if (!trimmed) return [];

  // Split into sentences first
  const sentenceMatches = trimmed.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [trimmed];
  const rawClauses: string[] = [];

  for (const sent of sentenceMatches) {
    const sTrimmed = sent.trim();
    if (!sTrimmed) continue;

    const words = sTrimmed.split(/\s+/).filter(Boolean);
    if (words.length <= maxWordsPerClause) {
      rawClauses.push(sTrimmed);
    } else {
      // Split on clause punctuation (commas, semicolons, colons, em dashes)
      const subSegments = sTrimmed.split(/(?<=[,;:\u2014])\s+/);
      let currentBuffer = '';

      for (const seg of subSegments) {
        if (!currentBuffer) {
          currentBuffer = seg;
        } else if ((currentBuffer + ' ' + seg).split(/\s+/).filter(Boolean).length <= maxWordsPerClause) {
          currentBuffer += ' ' + seg;
        } else {
          rawClauses.push(currentBuffer);
          currentBuffer = seg;
        }
      }
      if (currentBuffer) {
        rawClauses.push(currentBuffer);
      }
    }
  }

  const chunks: ClauseChunk[] = [];
  let currentWordIdx = startWordIndex;

  for (let i = 0; i < rawClauses.length; i++) {
    const cText = rawClauses[i];
    const wordCount = cText.split(/\s+/).filter(Boolean).length;
    const isFirst = i === 0;
    const isLast = i === rawClauses.length - 1;

    const pauseBeforeMs = isFirst && blockType === 'heading' ? pauseMap.beforeHeadingMs : 0;
    const pauseAfterMs = determinePunctuationPause(cText, isLast, blockType, pauseMap);

    chunks.push({
      id: `${blockId}-c${i}`,
      blockId,
      text: cText,
      startWordIndex: currentWordIdx,
      endWordIndex: currentWordIdx + wordCount - 1,
      pauseBeforeMs,
      pauseAfterMs,
      blockType,
    });

    currentWordIdx += wordCount;
  }

  return chunks;
}
