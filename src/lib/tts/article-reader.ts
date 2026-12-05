/**
 * article-reader.ts
 * Traverses rendered article DOM at runtime, extracting speakable blocks
 * and generating exact DOM Range objects for each visible word.
 * Operates non-destructively: zero DOM element wrapping or mutation.
 */

export interface ArticleBlock {
  id: string;
  blockType: 'title' | 'heading' | 'paragraph' | 'list' | 'quote' | 'table' | 'caption';
  element: HTMLElement;
  text: string;
  ranges: Range[];
}

export function convertMathToSpeech(tex: string): string {
  if (!tex || typeof tex !== 'string') return '';

  let s = tex.trim();

  // Special physical equations
  s = s.replace(/\bmc\^2\b/gi, 'm c squared');
  s = s.replace(/([a-zA-Z])([a-zA-Z])(?=\^)/g, '$1 $2');
  // Fractions: \frac{a}{b} -> fraction a over b
  s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, 'fraction $1 over $2');

  // Square roots: \sqrt{x} -> square root of x
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, 'square root of $1');
  s = s.replace(/\\sqrt\s*([a-zA-Z0-9]+)/g, 'square root of $1');

  // Comparisons
  s = s.replace(/\\le\b/g, 'is less than or equal to');
  s = s.replace(/\\ge\b/g, 'is greater than or equal to');
  s = s.replace(/\\approx\b/g, 'is approximately');
  s = s.replace(/\\neq\b/g, 'is not equal to');
  s = s.replace(/\\cdot\b/g, 'times');
  s = s.replace(/\\times\b/g, 'times');
  s = s.replace(/\\pm\b/g, 'plus or minus');

  // Greek letters
  const greek: Record<string, string> = {
    '\\alpha': 'alpha',
    '\\beta': 'beta',
    '\\gamma': 'gamma',
    '\\delta': 'delta',
    '\\epsilon': 'epsilon',
    '\\varepsilon': 'epsilon',
    '\\theta': 'theta',
    '\\lambda': 'lambda',
    '\\mu': 'mu',
    '\\pi': 'pi',
    '\\sigma': 'sigma',
    '\\tau': 'tau',
    '\\phi': 'phi',
    '\\omega': 'omega',
  };
  for (const [k, v] of Object.entries(greek)) {
    s = s.replace(new RegExp(k.replace('\\', '\\\\') + '\\b', 'g'), v);
  }

  // Powers and subscripts
  s = s.replace(/\^2\b/g, ' squared');
  s = s.replace(/\^3\b/g, ' cubed');
  s = s.replace(/\^([a-zA-Z0-9]+)/g, ' to the $1');
  s = s.replace(/_([a-zA-Z0-9]+)/g, ' sub $1');

  // Basic math symbols
  s = s.replace(/\+/g, ' plus ');
  s = s.replace(/=/g, ' equals ');
  s = s.replace(/\*/g, ' times ');

  // Clean remaining LaTeX commands and backslashes
  s = s.replace(/\\[a-zA-Z]+/g, ' formula ');
  s = s.replace(/[{}]/g, '');

  return s.replace(/\s+/g, ' ').trim();
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('hidden')) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if (el.classList.contains('reader-mode-hide')) return false;
  if (el.style.display === 'none') return false;
  return true;
}

function isExcludedTextParent(parent: HTMLElement): boolean {
  return Boolean(
    parent.tagName === 'PRE' ||
      parent.closest('pre') ||
      parent.closest('.expressive-code') ||
      parent.closest('.speech-line-controls') ||
      parent.closest('.heading-anchor') ||
      parent.closest('.katex') ||
      parent.closest('button') ||
      parent.closest('svg') ||
      parent.closest('[hidden]') ||
      parent.closest('[aria-hidden="true"]')
  );
}

function extractReadableText(el: HTMLElement): string {
  if (typeof document === 'undefined') {
    return el.textContent?.trim() || '';
  }

  const showText = typeof NodeFilter !== 'undefined' ? NodeFilter.SHOW_TEXT : 4;
  const filterReject = typeof NodeFilter !== 'undefined' ? NodeFilter.FILTER_REJECT : 2;
  const filterAccept = typeof NodeFilter !== 'undefined' ? NodeFilter.FILTER_ACCEPT : 1;

  const walker = document.createTreeWalker(el, showText, {
    acceptNode: (node) => {
      const parent = node.parentElement;
      if (!parent || isExcludedTextParent(parent)) return filterReject;
      return filterAccept;
    },
  });

  const parts: string[] = [];
  let currentNode: Node | null = walker.nextNode();
  while (currentNode) {
    if (currentNode.nodeValue) parts.push(currentNode.nodeValue);
    currentNode = walker.nextNode();
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

function extractWordRanges(el: HTMLElement): Range[] {
  const ranges: Range[] = [];
  if (typeof document === 'undefined') return ranges;

  const showText = typeof NodeFilter !== 'undefined' ? NodeFilter.SHOW_TEXT : 4;
  const filterReject = typeof NodeFilter !== 'undefined' ? NodeFilter.FILTER_REJECT : 2;
  const filterAccept = typeof NodeFilter !== 'undefined' ? NodeFilter.FILTER_ACCEPT : 1;

  const walker = document.createTreeWalker(el, showText, {
    acceptNode: (node) => {
      const parent = node.parentElement;
      if (!parent) return filterReject;
      if (isExcludedTextParent(parent)) {
        return filterReject;
      }
      return filterAccept;
    },
  });

  let currentNode: Node | null = walker.nextNode();
  while (currentNode) {
    const textNode = currentNode as Text;
    const textVal = textNode.nodeValue || '';
    const regex = /\S+/g;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(textVal)) !== null) {
      try {
        const range = document.createRange();
        range.setStart(textNode, match.index);
        range.setEnd(textNode, match.index + match[0].length);
        ranges.push(range);
      } catch {}
    }

    currentNode = walker.nextNode();
  }

  return ranges;
}

export function extractArticleReadableBlocks(articleEl: HTMLElement): ArticleBlock[] {
  if (!articleEl) return [];

  const blocks: ArticleBlock[] = [];
  let blockCounter = 0;

  // 1. Post Title First
  const titleEl =
    articleEl.querySelector('header h1') as HTMLElement | null ||
    articleEl.querySelector('h1[data-pagefind-meta="title"]') as HTMLElement | null ||
    articleEl.querySelector('h1') as HTMLElement | null;

  let titleText = '';
  if (titleEl && isElementVisible(titleEl)) {
    titleText = extractReadableText(titleEl);
    if (titleText.length > 0) {
      blocks.push({
        id: `block-${blockCounter++}`,
        blockType: 'title',
        element: titleEl,
        text: titleText,
        ranges: extractWordRanges(titleEl),
      });
    }
  }

  // 2. Prose Body
  const prose =
    (articleEl.querySelector('section.prose') as HTMLElement | null) ||
    articleEl;

  // Candidate selectors inside prose
  const candidates = Array.from(
    prose.querySelectorAll(
      'p, h1, h2, h3, h4, h5, h6, blockquote, ul > li, ol > li, table, figure, pre, .expressive-code, .mermaid, .asciinema-player, .katex'
    )
  ) as HTMLElement[];

  const seenElements = new Set<HTMLElement>();

  for (const el of candidates) {
    // Avoid double processing nested matches (e.g. p inside blockquote or li)
    if (seenElements.has(el)) continue;
    if (el === titleEl) continue;
    if (!isElementVisible(el)) continue;

    // Skip duplicate title if repeated in prose as an h1/h2
    if (
      titleText &&
      /^H[1-2]$/.test(el.tagName) &&
      el.textContent?.replace(/\s+/g, ' ').trim().toLowerCase() ===
        titleText.replace(/\s+/g, ' ').trim().toLowerCase()
    ) {
      seenElements.add(el);
      continue;
    }
    // Check ancestors to ensure we don't duplicate nested content
    if (
      (el.tagName === 'LI' || el.tagName === 'BLOCKQUOTE') &&
      el.querySelector('p, blockquote')
    ) {
      // The inner p will be processed individually
      continue;
    }

    // Code block announcements
    if (el.tagName === 'PRE' || el.classList.contains('expressive-code')) {
      seenElements.add(el);
      blocks.push({
        id: `block-${blockCounter++}`,
        blockType: 'paragraph',
        element: el,
        text: 'Code block, skipped.',
        ranges: [],
      });
      continue;
    }

    // Mermaid diagram announcements
    if (el.classList.contains('mermaid')) {
      seenElements.add(el);
      blocks.push({
        id: `block-${blockCounter++}`,
        blockType: 'paragraph',
        element: el,
        text: 'Diagram, skipped.',
        ranges: [],
      });
      continue;
    }

    // Asciinema recording announcements
    if (el.classList.contains('asciinema-player')) {
      seenElements.add(el);
      blocks.push({
        id: `block-${blockCounter++}`,
        blockType: 'paragraph',
        element: el,
        text: 'Recording, skipped.',
        ranges: [],
      });
      continue;
    }

    // KaTeX block math formulas
    if (el.classList.contains('katex')) {
      seenElements.add(el);
      const texSrc =
        el.querySelector('annotation[encoding="application/x-tex"]')?.textContent ||
        el.textContent ||
        '';
      const spokenMath = convertMathToSpeech(texSrc);
      if (spokenMath.length > 0) {
        blocks.push({
          id: `block-${blockCounter++}`,
          blockType: 'paragraph',
          element: el,
          text: spokenMath,
          ranges: extractWordRanges(el),
        });
      }
      continue;
    }

    // Tables
    if (el.tagName === 'TABLE') {
      seenElements.add(el);
      const rows = Array.from(el.querySelectorAll('tbody tr'));
      const headerCells = Array.from(el.querySelectorAll('thead th, thead td')).map(
        (th) => th.textContent?.trim() || 'Column'
      );
      const colCount = headerCells.length || (rows[0] ? rows[0].children.length : 1);
      const rowCount = rows.length;

      let tableText = `Table, ${rowCount} rows, ${colCount} columns. `;
      for (const row of rows) {
        const cells = Array.from(row.children);
        for (let c = 0; c < cells.length; c++) {
          const header = headerCells[c] || `Column ${c + 1}`;
          const cellText = cells[c].textContent?.trim() || '';
          if (cellText) {
            tableText += `${header}: ${cellText}. `;
          }
        }
      }

      blocks.push({
        id: `block-${blockCounter++}`,
        blockType: 'table',
        element: el,
        text: tableText.trim(),
        ranges: extractWordRanges(el),
      });
      continue;
    }

    // Figures & Images
    if (el.tagName === 'FIGURE') {
      seenElements.add(el);
      const img = el.querySelector('img') as HTMLImageElement | null;
      const figcaption = el.querySelector('figcaption');

      if (img && img.alt && img.alt.trim().length > 0) {
        blocks.push({
          id: `block-${blockCounter++}`,
          blockType: 'caption',
          element: img,
          text: `Image: ${img.alt.trim()}.`,
          ranges: [],
        });
      }

      if (figcaption && figcaption.textContent?.trim()) {
        blocks.push({
          id: `block-${blockCounter++}`,
          blockType: 'caption',
          element: figcaption,
          text: `Caption: ${figcaption.textContent.trim()}`,
          ranges: extractWordRanges(figcaption),
        });
      }
      continue;
    }

    // Standard prose tags: P, H1-H6, BLOCKQUOTE, LI
    seenElements.add(el);
    const rawText = extractReadableText(el);
    if (rawText.length === 0) continue;

    let blockType: ArticleBlock['blockType'] = 'paragraph';
    if (/^H[1-6]$/.test(el.tagName)) {
      blockType = 'heading';
    } else if (el.tagName === 'BLOCKQUOTE') {
      blockType = 'quote';
    } else if (el.tagName === 'LI') {
      blockType = 'list';
    }

    blocks.push({
      id: `block-${blockCounter++}`,
      blockType,
      element: el,
      text: rawText,
      ranges: extractWordRanges(el),
    });
  }

  return blocks;
}
