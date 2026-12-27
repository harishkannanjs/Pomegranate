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
  /** Number of whitespace-delimited words in this clause. */
  wordCount: number;
  /** Offset from the start of this block (0-based) for accurate stream mapping. */
  blockWordOffset: number;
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
  /** Optional tighter limit strictly for the first clause of a block to minimize TTFA. */
  firstClauseMaxWords?: number;
  pauseMap?: PauseMap;
}

const NATURAL_SPLIT_WORDS = new Set([
  'and',
  'but',
  'or',
  'nor',
  'so',
  'yet',
  'that',
  'which',
  'who',
  'because',
  'when',
  'while',
  'where',
  'although',
  'though',
  'since',
  'if',
  'unless',
  'until',
  'with',
  'for',
  'from',
  'into',
  'onto',
  'through',
]);

/**
 * Splits an oversized punctuation-free clause cleanly on natural conjunction/preposition
 * boundaries (falling back to word boundary) so no single neural synthesis request balloons.
 */
function forceSplitLongClause(segment: string, maxWords: number): string[] {
  const words = segment.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords || maxWords < 2) {
    return words.length > 0 ? [words.join(' ')] : [];
  }

  const out: string[] = [];
  let cursor = 0;

  while (cursor < words.length) {
    const remaining = words.length - cursor;
    if (remaining <= maxWords) {
      out.push(words.slice(cursor).join(' '));
      break;
    }

    // Prefer splitting just BEFORE a natural boundary word in the back half of the window
    const minSplit = cursor + Math.max(2, Math.floor(maxWords * 0.5));
    const maxSplit = cursor + maxWords;
    let splitIdx = -1;

    for (let i = maxSplit; i >= minSplit; i--) {
      const cleanWord = words[i].toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');
      if (NATURAL_SPLIT_WORDS.has(cleanWord)) {
        splitIdx = i;
        break;
      }
    }

    if (splitIdx === -1) {
      splitIdx = maxSplit;
    }

    out.push(words.slice(cursor, splitIdx).join(' '));
    cursor = splitIdx;
  }

  return out;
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
    firstClauseMaxWords,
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
        const segWords = seg.split(/\s+/).filter(Boolean).length;
        if (!currentBuffer) {
          if (segWords > maxWordsPerClause) {
            rawClauses.push(...forceSplitLongClause(seg, maxWordsPerClause));
          } else {
            currentBuffer = seg;
          }
        } else if (
          currentBuffer.split(/\s+/).filter(Boolean).length + segWords <= maxWordsPerClause
        ) {
          currentBuffer += ' ' + seg;
        } else {
          rawClauses.push(currentBuffer);
          if (segWords > maxWordsPerClause) {
            rawClauses.push(...forceSplitLongClause(seg, maxWordsPerClause));
            currentBuffer = '';
          } else {
            currentBuffer = seg;
          }
        }
      }
      if (currentBuffer) {
        rawClauses.push(...forceSplitLongClause(currentBuffer, maxWordsPerClause));
      }
    }
  }

  // Optionally tighten the very first clause to minimize Time-to-First-Audio (TTFA)
  if (
    firstClauseMaxWords &&
    firstClauseMaxWords >= 2 &&
    rawClauses.length > 0 &&
    rawClauses[0].split(/\s+/).filter(Boolean).length > firstClauseMaxWords
  ) {
    const first = rawClauses[0];
    const subParts = first.split(/(?<=[,;:\u2014])\s+/);
    if (
      subParts.length > 1 &&
      subParts[0].split(/\s+/).filter(Boolean).length <= firstClauseMaxWords
    ) {
      const rest = subParts.slice(1).join(' ');
      rawClauses.splice(0, 1, subParts[0], ...forceSplitLongClause(rest, maxWordsPerClause));
    } else {
      const firstWords = first.split(/\s+/).filter(Boolean);
      const lead = forceSplitLongClause(first, firstClauseMaxWords);
      if (lead.length > 1) {
        const head = lead[0];
        const headCount = head.split(/\s+/).filter(Boolean).length;
        const remainder = firstWords.slice(headCount).join(' ');
        rawClauses.splice(0, 1, head, ...forceSplitLongClause(remainder, maxWordsPerClause));
      }
    }
  }

  const chunks: ClauseChunk[] = [];
  let currentWordIdx = startWordIndex;
  let blockWordOffset = 0;

  for (let i = 0; i < rawClauses.length; i++) {
    const cText = rawClauses[i];
    const wordCount = cText.split(/\s+/).filter(Boolean).length;
    const isFirst = i === 0;
    const isLast = i === rawClauses.length - 1;

    const pauseBeforeMs = isFirst && blockType === 'heading' ? pauseMap.beforeHeadingMs : 0;
    // If we force-split mid-sentence without trailing punctuation, use a tiny breathing gap (0ms)
    const hasTrailingPunct = /[.!?,;:\u2014…]$/.test(cText.trim());
    const pauseAfterMs =
      !isLast && !hasTrailingPunct
        ? 0
        : determinePunctuationPause(cText, isLast, blockType, pauseMap);

    chunks.push({
      id: `${blockId}-c${i}`,
      blockId,
      text: cText,
      startWordIndex: currentWordIdx,
      endWordIndex: currentWordIdx + wordCount - 1,
      wordCount,
      blockWordOffset,
      pauseBeforeMs,
      pauseAfterMs,
      blockType,
    });

    currentWordIdx += wordCount;
    blockWordOffset += wordCount;
  }

  return chunks;
}
