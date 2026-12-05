import { parseHTML } from 'linkedom';
import TurndownService from 'turndown';

const IFRAME_ALLOWLIST = new Set([
  'youtube.com',
  'www.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'youtu.be',
  'player.vimeo.com',
  'vimeo.com',
  'codepen.io',
  'codesandbox.io',
  'gist.github.com',
  'asciinema.org',
  'open.spotify.com',
  'jsfiddle.net',
  'stackblitz.com',
]);

const TRACKER_HOST_HINTS = [
  'doubleclick.net',
  'google-analytics.com',
  'googletagmanager.com',
  'facebook.com/tr',
  'pixel.',
  'analytics.',
  'medium.com/_/stat',
  'substack.com/api/v1/pixel',
  'beacon.',
  'scorecardresearch.com',
];

const CLUTTER_SELECTORS = [
  'script',
  'style',
  'noscript',
  'template',
  'object',
  'embed',
  'form',
  'button',
  'input',
  'textarea',
  'select',
  'nav',
  'footer',
  '[data-testid="claps"]',
  '[data-testid="headerSocialShareButton"]',
  '[data-testid="bookmarkButton"]',
  '[data-testid="audioPlayButton"]',
  '.clap-button',
  '.follow-button',
  '.subscription-widget',
  '.subscribe-widget',
  '.newsletter-signup',
  '.newsletter-form',
  '.share-buttons',
  '.social-share',
  '.post-actions',
  '.speechify-ignore',
];

function resolveSafeUrl(raw: string | null | undefined, baseUrl: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('#')) return trimmed || null;
  if (/^(javascript|vbscript|data):/i.test(trimmed)) return null;
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return null;
  }
}

function isAllowlistedIframe(src: string): boolean {
  try {
    const u = new URL(src);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return IFRAME_ALLOWLIST.has(h) || Array.from(IFRAME_ALLOWLIST).some((d) => h.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

function isTrackingPixel(img: Element, resolvedSrc: string): boolean {
  const w = parseInt(img.getAttribute('width') || '', 10);
  const h = parseInt(img.getAttribute('height') || '', 10);
  if ((!isNaN(w) && w <= 2) || (!isNaN(h) && h <= 2)) return true;
  const lower = resolvedSrc.toLowerCase();
  if (TRACKER_HOST_HINTS.some((hint) => lower.includes(hint))) return true;
  return false;
}

/**
 * Sanitizes an HTML fragment using linkedom: strips scripts, trackers, clutter widgets,
 * inline styles, event handlers, and non-allowlisted iframes (allowlisted become plain links).
 * Resolves relative URLs against `baseUrl`.
 */
export function sanitizeHtmlFragment(html: string, baseUrl: string): { html: string; images: string[] } {
  const { document } = parseHTML(`<!doctype html><html><body><div id="__root">${html || ''}</div></body></html>`);
  const root = document.getElementById('__root')!;

  // Remove clutter & unsafe elements
  for (const sel of CLUTTER_SELECTORS) {
    try {
      for (const el of Array.from(root.querySelectorAll(sel))) {
        el.remove();
      }
    } catch {}
  }

  // Handle iframes: allowlisted -> plain link, others -> removed
  for (const iframe of Array.from(root.querySelectorAll('iframe'))) {
    const src = resolveSafeUrl(iframe.getAttribute('src'), baseUrl);
    if (src && isAllowlistedIframe(src)) {
      const p = document.createElement('p');
      const a = document.createElement('a');
      a.setAttribute('href', src);
      a.textContent = iframe.getAttribute('title')?.trim() || `Embedded content (${new URL(src).hostname})`;
      p.appendChild(a);
      iframe.replaceWith(p);
    } else {
      iframe.remove();
    }
  }

  // Remove inline SVGs (typically UI icons/avatars/claps) unless inside <pre>
  for (const svg of Array.from(root.querySelectorAll('svg'))) {
    if (!svg.closest('pre')) {
      svg.remove();
    }
  }

  // Clean attributes, resolve URLs, strip tracking pixels
  const images: string[] = [];
  const seenImages = new Set<string>();

  for (const el of Array.from(root.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name === 'style' || name.startsWith('on') || name.startsWith('data-tracking')) {
        el.removeAttribute(attr.name);
      }
    }

    const tag = el.tagName.toLowerCase();
    if (tag === 'a') {
      const href = resolveSafeUrl(el.getAttribute('href'), baseUrl);
      if (href) {
        el.setAttribute('href', href);
      } else {
        el.removeAttribute('href');
      }
    } else if (tag === 'img') {
      const rawSrc =
        el.getAttribute('src') ||
        el.getAttribute('data-src') ||
        el.getAttribute('data-original') ||
        el.getAttribute('data-lazy-src');
      const src = resolveSafeUrl(rawSrc, baseUrl);
      if (!src || !/^https?:/i.test(src) || isTrackingPixel(el, src)) {
        el.remove();
        continue;
      }
      el.setAttribute('src', src);
      el.removeAttribute('srcset');
      if (!seenImages.has(src)) {
        seenImages.add(src);
        images.push(src);
      }
    } else if (tag === 'source') {
      // Remove <picture><source> so Turndown uses the clean <img>
      el.remove();
    }
  }

  return { html: root.innerHTML, images };
}

function detectCodeLanguage(codeEl: Element | null, preEl: Element): string {
  const candidates = [
    codeEl?.getAttribute('class') || '',
    preEl.getAttribute('class') || '',
    preEl.getAttribute('data-lang') || '',
    preEl.getAttribute('data-language') || '',
    codeEl?.getAttribute('data-lang') || '',
  ].join(' ');

  const match =
    candidates.match(/(?:language-|lang-|brush:\s*)([a-zA-Z0-9_+#.-]+)/i) ||
    candidates.match(/\b(typescript|javascript|python|rust|go|bash|sh|json|yaml|html|css|sql|c|cpp)\b/i);
  return match ? match[1].toLowerCase() : '';
}

/**
 * Creates a configured TurndownService matching Pomegranate's rules (`atx` headings, `fenced` code blocks)
 * plus GFM tables, code language tags, strikethrough, and figure captions.
 */
export function createBlogTurndownService(): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
    strongDelimiter: '**',
  });

  // Preserve fenced code block language
  td.addRule('fencedCodeWithLang', {
    filter: (node) => node.nodeName === 'PRE',
    replacement: (_content, node) => {
      const preEl = node as unknown as Element;
      const codeEl = preEl.querySelector?.('code') || null;
      const lang = detectCodeLanguage(codeEl, preEl);
      const rawText = (codeEl ? codeEl.textContent : preEl.textContent) || '';
      const clean = rawText.replace(/^\n+|\n+$/g, '');
      const fence = clean.includes('```') ? '~~~~' : '```';
      return `\n\n${fence}${lang}\n${clean}\n${fence}\n\n`;
    },
  });

  // Strikethrough
  td.addRule('strikethrough', {
    filter: (node) => node.nodeName === 'DEL' || node.nodeName === 'S' || node.nodeName === 'STRIKE',
    replacement: (content) => `~~${content}~~`,
  });

  // Figure + figcaption
  td.addRule('figureWithCaption', {
    filter: (node) => node.nodeName === 'FIGURE',
    replacement: (content, node) => {
      const figEl = node as unknown as Element;
      const img = figEl.querySelector?.('img');
      const cap = figEl.querySelector?.('figcaption');
      if (img) {
        const src = img.getAttribute('src') || '';
        const alt = (img.getAttribute('alt') || cap?.textContent || '').trim().replace(/[\r\n]+/g, ' ');
        const captionText = cap?.textContent?.trim();
        const imgMd = src ? `![${alt}](${src})` : '';
        if (imgMd && captionText && captionText !== alt) {
          return `\n\n${imgMd}\n*${captionText}*\n\n`;
        }
        return imgMd ? `\n\n${imgMd}\n\n` : '\n\n';
      }
      return `\n\n${content.trim()}\n\n`;
    },
  });

  // GFM Table support
  td.addRule('gfmTable', {
    filter: (node) => node.nodeName === 'TABLE',
    replacement: (_content, node) => {
      const tableEl = node as unknown as Element;
      const rows = Array.from(tableEl.querySelectorAll?.('tr') || []);
      if (rows.length === 0) return '';

      const parseCells = (tr: Element) =>
        Array.from(tr.querySelectorAll?.('th, td') || []).map((cell) =>
          (cell.textContent || '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()
        );

      const matrix = rows.map(parseCells).filter((r) => r.length > 0);
      if (matrix.length === 0) return '';

      const colCount = Math.max(...matrix.map((r) => r.length));
      const padRow = (r: string[]) => Array.from({ length: colCount }, (_, i) => r[i] || '');

      const header = padRow(matrix[0]);
      const sep = Array.from({ length: colCount }, () => '---');
      const body = matrix.slice(1).map(padRow);

      const lines = [
        `| ${header.join(' | ')} |`,
        `| ${sep.join(' | ')} |`,
        ...body.map((r) => `| ${r.join(' | ')} |`),
      ];
      return `\n\n${lines.join('\n')}\n\n`;
    },
  });

  return td;
}

/**
 * Sanitizes HTML and converts it to clean Markdown.
 */
export function sanitizedHtmlToMarkdown(html: string, baseUrl: string): { markdown: string; images: string[] } {
  const { html: cleanHtml, images } = sanitizeHtmlFragment(html, baseUrl);
  const td = createBlogTurndownService();
  let markdown = td.turndown(cleanHtml);
  markdown = markdown.replace(/\n{3,}/g, '\n\n').trim();
  return { markdown, images };
}

/**
 * Sanitizes an SVG buffer before saving locally. Returns null if unsafe or invalid.
 */
export function sanitizeSvg(buf: Buffer): Buffer | null {
  const text = buf.toString('utf-8').trim();
  if (!/<svg[\s>]/i.test(text)) return null;

  try {
    const { document } = parseHTML(`<!doctype html><html><body>${text}</body></html>`);
    const svg = document.querySelector('svg');
    if (!svg) return null;

    // Strip dangerous SVG elements
    for (const bad of Array.from(svg.querySelectorAll('script, foreignObject, iframe, object, embed'))) {
      bad.remove();
    }

    // Strip event handlers and javascript:/data: hrefs
    for (const el of [svg, ...Array.from(svg.querySelectorAll('*'))]) {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim();
        if (name.startsWith('on')) {
          el.removeAttribute(attr.name);
        } else if ((name === 'href' || name === 'xlink:href') && !val.startsWith('#')) {
          // Disallow external/script hrefs inside SVG
          el.removeAttribute(attr.name);
        }
      }
    }

    const out = svg.outerHTML;
    if (!out || /<script|javascript:/i.test(out)) return null;
    return Buffer.from(out, 'utf-8');
  } catch {
    return null;
  }
}
