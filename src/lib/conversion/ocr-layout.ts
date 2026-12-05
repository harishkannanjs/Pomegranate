/**
 * OCR Layout Analysis & Document Structure Reconstruction Engine
 *
 * Transforms raw spatial OCR output (Tesseract TSV / bounding boxes) into
 * clean, semantically structured GitHub-Flavored Markdown (GFM).
 *
 * Preserves:
 * - Document Titles (# Title)
 * - Section Headings (## Section, ### Subsection)
 * - Bullet and Numbered Lists (- Item, 1. Item)
 * - Tabular Grids (| Col 1 | Col 2 |)
 * - Paragraph breaks vs intra-paragraph soft wraps
 * - De-hyphenation of line-wrapped words
 */

export interface BoundingBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  width: number;
  height: number;
}

export interface TsvItem {
  level: number;
  pageNum: number;
  blockNum: number;
  parNum: number;
  lineNum: number;
  wordNum: number;
  bbox: BoundingBox;
  conf: number;
  text: string;
}

export interface StructuredLine {
  pageNum: number;
  blockNum: number;
  parNum: number;
  lineNum: number;
  words: TsvItem[];
  bbox: BoundingBox;
  text: string;
  height: number;
  width: number;
}

export interface TableCell {
  text: string;
  x0: number;
  x1: number;
}

export interface TableCandidateRow {
  lineIndex: number;
  cells: TableCell[];
}

/**
 * Parses raw Tesseract TSV output into typed spatial items
 */
export function parseTsvLayout(tsvString: string): TsvItem[] {
  if (!tsvString || typeof tsvString !== 'string') return [];
  const lines = tsvString.trim().split(/\r?\n/);
  if (lines.length < 2) return [];

  const headers = lines[0].split('\t');
  const items: TsvItem[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split('\t');
    if (cols.length < headers.length) continue;

    const level = parseInt(cols[0], 10);
    const pageNum = parseInt(cols[1], 10);
    const blockNum = parseInt(cols[2], 10);
    const parNum = parseInt(cols[3], 10);
    const lineNum = parseInt(cols[4], 10);
    const wordNum = parseInt(cols[5], 10);
    const left = parseInt(cols[6], 10);
    const top = parseInt(cols[7], 10);
    const width = parseInt(cols[8], 10);
    const height = parseInt(cols[9], 10);
    const conf = parseFloat(cols[10]);
    const text = cols.slice(11).join('\t').trim();

    items.push({
      level,
      pageNum,
      blockNum,
      parNum,
      lineNum,
      wordNum,
      bbox: { x0: left, y0: top, x1: left + width, y1: top + height, width, height },
      conf,
      text,
    });
  }

  return items;
}

/**
 * Escapes characters for GitHub-Flavored Markdown table cells
 */
function escapeCell(val: string): string {
  return (val || '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br/>').trim();
}

/**
 * Checks if text is Title-Cased, All-Caps, or starts with section numbering
 */
export function isHeadingLikeText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > 90) return false;
  // Exclude lines ending with standard sentence punctuation
  if (/[.,;!?]$/.test(trimmed)) return false;

  // All caps check: e.g. "DISTRIBUTED CONSENSUS", "OVERVIEW & GOALS"
  if (/^[A-Z0-9\s:—–\-&/]+$/.test(trimmed) && trimmed.length >= 3) return true;

  // Numbered section heading: e.g. "1. Introduction", "2.1 System Model"
  if (/^(?:\d+(\.\d+)*|Section\s+\d+|Chapter\s+\d+)\b/i.test(trimmed)) return true;

  // Title Case check: >= 60% of significant words start with uppercase
  const words = trimmed.split(/\s+/).filter((w) => w.length > 1);
  if (words.length === 0) return false;
  const uppercaseWords = words.filter((w) => /^[A-Z]/.test(w));
  return uppercaseWords.length / words.length >= 0.6;
}

/**
 * Identifies bullet list markers, including common OCR misrecognitions
 */
const BULLET_PATTERN = /^[-*•–—▪▫◦›+o~_·]\s+/;
const BULLET_SINGLE_CHAR = /^[-*•–—▪▫◦›+~_·]$/;

function isBulletMarker(word: string): boolean {
  return BULLET_SINGLE_CHAR.test(word);
}

/**
 * Segments a line's words into table cells based on horizontal spacing gaps
 */
function segmentLineIntoCells(line: StructuredLine, minGap = 26): TableCell[] {
  if (line.words.length === 0) return [];

  const cells: TableCell[] = [];
  let currentWords: TsvItem[] = [line.words[0]];

  for (let w = 0; w < line.words.length - 1; w++) {
    const cur = line.words[w];
    const next = line.words[w + 1];
    const horizontalGap = next.bbox.x0 - cur.bbox.x1;

    if (horizontalGap >= minGap) {
      // Cell boundary detected
      const cellText = currentWords.map((item) => item.text).join(' ').trim();
      const x0 = currentWords[0].bbox.x0;
      const x1 = currentWords[currentWords.length - 1].bbox.x1;
      cells.push({ text: cellText, x0, x1 });
      currentWords = [next];
    } else {
      currentWords.push(next);
    }
  }

  if (currentWords.length > 0) {
    const cellText = currentWords.map((item) => item.text).join(' ').trim();
    const x0 = currentWords[0].bbox.x0;
    const x1 = currentWords[currentWords.length - 1].bbox.x1;
    cells.push({ text: cellText, x0, x1 });
  }

  return cells;
}

/**
 * Synthesizes Markdown tables from detected table rows
 */
function renderMarkdownTable(rows: TableCell[][]): string {
  if (rows.length === 0) return '';
  const maxCols = Math.max(...rows.map((r) => r.length));
  if (maxCols < 2) {
    return rows.map((r) => r.map((c) => c.text).join(' ')).join('\n');
  }

  const header = rows[0];
  const dataRows = rows.slice(1);

  const padCells = (row: TableCell[]) => {
    const result: string[] = [];
    for (let i = 0; i < maxCols; i++) {
      result.push(escapeCell(row[i] ? row[i].text : ''));
    }
    return result;
  };

  const headerLine = `| ${padCells(header).join(' | ')} |`;
  const dividerLine = `| ${Array(maxCols).fill('---').join(' | ')} |`;
  const bodyLines = dataRows.map((r) => `| ${padCells(r).join(' | ')} |`);

  return [headerLine, dividerLine, ...bodyLines].join('\n');
}

/**
 * Reconstructs semantic Markdown from Tesseract TSV output
 */
export function reconstructMarkdownFromTsv(tsvString: string): string {
  const items = parseTsvLayout(tsvString);
  if (items.length === 0) return '';

  // Extract valid words with non-empty text
  const wordItems = items.filter(
    (it) => it.level === 5 && it.text.trim().length > 0
  );

  if (wordItems.length === 0) return '';

  // Group words into lines using page/block/par/line identifiers
  const lineMap = new Map<string, StructuredLine>();
  for (const w of wordItems) {
    const key = `${w.pageNum}_${w.blockNum}_${w.parNum}_${w.lineNum}`;
    if (!lineMap.has(key)) {
      lineMap.set(key, {
        pageNum: w.pageNum,
        blockNum: w.blockNum,
        parNum: w.parNum,
        lineNum: w.lineNum,
        words: [],
        bbox: { x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, width: 0, height: 0 },
        text: '',
        height: 0,
        width: 0,
      });
    }
    const line = lineMap.get(key)!;
    line.words.push(w);
    line.bbox.x0 = Math.min(line.bbox.x0, w.bbox.x0);
    line.bbox.y0 = Math.min(line.bbox.y0, w.bbox.y0);
    line.bbox.x1 = Math.max(line.bbox.x1, w.bbox.x1);
    line.bbox.y1 = Math.max(line.bbox.y1, w.bbox.y1);
  }

  const structuredLines = Array.from(lineMap.values()).map((line) => {
    line.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    line.text = line.words.map((w) => w.text).join(' ');
    line.height = line.bbox.y1 - line.bbox.y0;
    line.width = line.bbox.x1 - line.bbox.x0;
    return line;
  });

  if (structuredLines.length === 0) return '';

  // Sort lines top-to-bottom by y0, then left-to-right by x0
  structuredLines.sort((a, b) => {
    if (a.pageNum !== b.pageNum) return a.pageNum - b.pageNum;
    const yOverlap = Math.min(a.bbox.y1, b.bbox.y1) - Math.max(a.bbox.y0, b.bbox.y0);
    if (yOverlap > Math.min(a.height, b.height) * 0.5) {
      return a.bbox.x0 - b.bbox.x0;
    }
    return a.bbox.y0 - b.bbox.y0;
  });

  // Calculate median line height for font sizing baseline
  const heights = structuredLines.map((l) => l.height).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)] || 14;

  // Calculate typical intra-paragraph vertical spacing
  const lineGaps: number[] = [];
  for (let i = 0; i < structuredLines.length - 1; i++) {
    const cur = structuredLines[i];
    const next = structuredLines[i + 1];
    if (cur.pageNum === next.pageNum && next.bbox.y0 >= cur.bbox.y1) {
      lineGaps.push(next.bbox.y0 - cur.bbox.y1);
    }
  }
  lineGaps.sort((a, b) => a - b);
  const medianGap = lineGaps[Math.floor(lineGaps.length / 2)] || 8;
  const paragraphGapThreshold = Math.max(medianGap * 1.5, 16);

  // First pass: Pre-detect table line clusters
  const tableRowMap = new Map<number, TableCell[]>();
  for (let i = 0; i < structuredLines.length; i++) {
    const line = structuredLines[i];
    const cells = segmentLineIntoCells(line, 24);
    if (cells.length >= 2) {
      tableRowMap.set(i, cells);
    }
  }

  // Group adjacent multi-cell lines into tables
  const tableLineIndices = new Set<number>();
  for (let i = 0; i < structuredLines.length; i++) {
    if (tableRowMap.has(i)) {
      const hasPrev = tableRowMap.has(i - 1);
      const hasNext = tableRowMap.has(i + 1);
      if (hasPrev || hasNext) {
        tableLineIndices.add(i);
      }
    }
  }

  // Second pass: Render Markdown blocks
  const blocks: string[] = [];
  let currentParagraphLines: string[] = [];
  let currentTableRows: TableCell[][] = [];
  let currentListItems: string[] = [];

  function flushParagraph() {
    if (currentParagraphLines.length > 0) {
      let text = '';
      for (let i = 0; i < currentParagraphLines.length; i++) {
        const line = currentParagraphLines[i];
        if (i === 0) {
          text = line;
        } else if (text.endsWith('-')) {
          text = text.slice(0, -1) + line;
        } else {
          text += ' ' + line;
        }
      }
      blocks.push(text.trim());
      currentParagraphLines = [];
    }
  }

  function flushTable() {
    if (currentTableRows.length > 0) {
      blocks.push(renderMarkdownTable(currentTableRows));
      currentTableRows = [];
    }
  }

  function flushList() {
    if (currentListItems.length > 0) {
      blocks.push(currentListItems.join('\n'));
      currentListItems = [];
    }
  }

  for (let i = 0; i < structuredLines.length; i++) {
    const line = structuredLines[i];
    const prevLine = i > 0 ? structuredLines[i - 1] : null;
    const nextLine = i < structuredLines.length - 1 ? structuredLines[i + 1] : null;
    const trimmed = line.text.trim();
    if (!trimmed) continue;

    // Handle Tables
    if (tableLineIndices.has(i)) {
      flushParagraph();
      flushList();
      const cells = tableRowMap.get(i)!;
      currentTableRows.push(cells);
      continue;
    } else if (currentTableRows.length > 0) {
      flushTable();
    }

    // Check Bullet List Item
    const startsWithBulletChar =
      line.words.length > 0 && isBulletMarker(line.words[0].text);
    const startsWithBulletRegex = BULLET_PATTERN.test(trimmed);

    if (startsWithBulletChar || startsWithBulletRegex) {
      flushParagraph();
      let bulletContent = trimmed;
      if (startsWithBulletChar && line.words.length > 1) {
        bulletContent = line.words.slice(1).map((w) => w.text).join(' ');
      } else {
        bulletContent = bulletContent.replace(BULLET_PATTERN, '');
      }
      currentListItems.push(`- ${bulletContent.trim()}`);
      continue;
    }

    // Check Numbered List Item
    const isNumbered = /^\d+[.)]\s+/.test(trimmed);
    if (isNumbered) {
      flushParagraph();
      currentListItems.push(trimmed);
      continue;
    }

    // If we were in a list and this is not a list item, flush the list
    if (currentListItems.length > 0) {
      flushList();
    }

    // Calculate vertical distances to neighboring lines
    const prevGap = prevLine ? line.bbox.y0 - prevLine.bbox.y1 : 999;
    const nextGap = nextLine ? nextLine.bbox.y0 - line.bbox.y1 : 999;
    const isSurroundedByGaps = prevGap >= 16 && (nextGap >= 14 || nextLine === null);

    // Check Headings
    const heightRatio = line.height / medianHeight;
    const isHeadingText = isHeadingLikeText(trimmed);

    // Document Title (#)
    const isDocumentTitle =
      (i === 0 && (heightRatio >= 1.35 || isHeadingText)) ||
      heightRatio >= 1.55;

    // Section Heading (##)
    const isHeading2 =
      !isDocumentTitle &&
      ((heightRatio >= 1.25 && isHeadingText) ||
        (isHeadingText && isSurroundedByGaps));

    // Subsection Heading (###)
    const isHeading3 =
      !isDocumentTitle &&
      !isHeading2 &&
      heightRatio >= 1.15 &&
      isHeadingText;

    if (isDocumentTitle) {
      flushParagraph();
      blocks.push(`# ${trimmed}`);
      continue;
    }

    if (isHeading2) {
      flushParagraph();
      blocks.push(`## ${trimmed}`);
      continue;
    }

    if (isHeading3) {
      flushParagraph();
      blocks.push(`### ${trimmed}`);
      continue;
    }

    // Paragraph continuation vs new paragraph break
    if (prevLine) {
      if (prevGap >= paragraphGapThreshold) {
        flushParagraph();
      }
    }

    currentParagraphLines.push(trimmed);
  }

  flushParagraph();
  flushList();
  flushTable();

  return blocks.filter(Boolean).join('\n\n');
}

/**
 * Formats extractable digital PDF text preserving headings, lists, and paragraphs
 */
export function formatDigitalPdfText(rawText: string): string {
  if (!rawText || !rawText.trim()) return '';

  const rawBlocks = rawText.trim().split(/\r?\n\s*\r?\n+/);
  const formattedBlocks: string[] = [];

  for (const block of rawBlocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;

    // Check if the single line is a heading
    if (lines.length === 1) {
      const line = lines[0];
      if (isHeadingLikeText(line) && !line.startsWith('#')) {
        formattedBlocks.push(`## ${line}`);
        continue;
      }
    }

    // If block is a list or contains list items
    if (lines.some((l) => /^[-*•–—▪▫◦›+o]|\d+[.)]/.test(l))) {
      const processedLines = lines.map((l) => {
        if (/^[-*•–—▪▫◦›+o]\s*/.test(l)) {
          return `- ${l.replace(/^[-*•–—▪▫◦›+o]\s*/, '').trim()}`;
        }
        return l;
      });
      formattedBlocks.push(processedLines.join('\n'));
      continue;
    }

    // Normal prose paragraph: join wrapped lines with space (de-hyphenating)
    let paragraphText = '';
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (i === 0) {
        paragraphText = line;
      } else if (paragraphText.endsWith('-')) {
        paragraphText = paragraphText.slice(0, -1) + line;
      } else {
        paragraphText += ' ' + line;
      }
    }
    formattedBlocks.push(paragraphText.trim());
  }

  return formattedBlocks.join('\n\n');
}

