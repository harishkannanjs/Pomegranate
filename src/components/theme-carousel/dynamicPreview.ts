import { themePacks } from '../../lib/themes/packs';
import { THEME_META, THEME_SEQUENCE, warmThemeFont } from '../../lib/themes/switcher';
import type { ThemeId } from '../../lib/themes/types';
import { THEME_PREVIEWS } from './manifest';

export interface PageSnapshot {
  title: string;
  path: string;
  description: string;
  author: string;
  date: string;
  tags: string[];
  codeSnippet: string;
  isArticle: boolean;
}

/**
 * Safely captures key structural and content elements from the currently viewed page.
 */
export function capturePageSnapshot(): PageSnapshot {
  if (typeof document === 'undefined') {
    return {
      title: 'Pomegranate',
      path: '/',
      description: 'Terminal Aesthetic Technical Publishing Platform',
      author: 'Author',
      date: '',
      tags: [],
      codeSnippet: '',
      isArticle: false,
    };
  }

  const h1 = document.querySelector('article h1, main h1, h1');
  const title = h1?.textContent?.trim() || document.title.split('—')[0].trim() || 'Pomegranate';
  const path = typeof window !== 'undefined' ? window.location.pathname || '/' : '/';
  const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute('content');
  const firstPara = document.querySelector('article p, main p')?.textContent?.trim();
  const description =
    metaDesc ||
    firstPara?.slice(0, 160) ||
    'Technical research notes, architecture, and engineering.';
  const author =
    document.querySelector('[data-profile-author]')?.textContent?.trim() || 'Harish Kannan J S';
  const date = document.querySelector('time')?.textContent?.trim() || '';
  const tagElements = Array.from(document.querySelectorAll('[data-tag], a[href*="/tags/"]'));
  const tags = tagElements
    .map((el) => el.textContent?.trim() || '')
    .filter((t) => t.length > 0 && t.length < 25)
    .slice(0, 4);
  const codeEl = document.querySelector('pre code');
  const codeSnippet = codeEl?.textContent?.trim().slice(0, 180) || '';
  const isArticle = Boolean(document.querySelector('article'));

  return {
    title,
    path,
    description,
    author,
    date,
    tags,
    codeSnippet,
    isArticle,
  };
}

/**
 * Fallback generator for SSR or non-layout environments (e.g. Domino unit tests).
 */
export function generateDynamicThemePreview(
  themeId: string,
  variant: 'dark' | 'light',
  snapshot: PageSnapshot
): string {
  if (typeof document === 'undefined') {
    const fallback =
      THEME_PREVIEWS.find((p) => p.theme === themeId && p.variant === variant) ||
      THEME_PREVIEWS.find((p) => p.theme === themeId && p.variant === 'dark');
    return fallback?.src || '';
  }

  try {
    const pack = themePacks[themeId as ThemeId] || themePacks.pomegranate;
    const tokens = pack.tokens[variant];
    const isTui = pack.mode === 'tui';
    const font = pack.fontFamily || 'monospace';

    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 640;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    const bgBase = tokens.read['bg-base'];
    const bgSurface = tokens.read['bg-surface'];
    const bgRaised = tokens.read['bg-surface-raised'];
    const border = tokens.read.border;
    const borderStrong = tokens.read['border-strong'];
    const textPrimary = tokens.read['text-primary'];
    const textSecondary = tokens.read['text-secondary'];
    const textTertiary = tokens.read['text-tertiary'];
    const accent = tokens.read.accent;

    ctx.fillStyle = bgBase;
    ctx.fillRect(0, 0, 1024, 640);

    ctx.fillStyle = bgSurface;
    ctx.fillRect(0, 0, 1024, 64);
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 64);
    ctx.lineTo(1024, 64);
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.font = 'bold 22px ' + font;
    ctx.fillText(isTui ? 'pomegranate_' : 'pomegranate', 44, 40);

    ctx.fillStyle = bgRaised;
    if (isTui) {
      ctx.fillRect(720, 16, 170, 32);
      ctx.strokeStyle = border;
      ctx.strokeRect(720, 16, 170, 32);
    } else {
      ctx.beginPath();
      ctx.roundRect(720, 16, 170, 32, 6);
      ctx.fill();
      ctx.strokeStyle = border;
      ctx.stroke();
    }
    ctx.fillStyle = textTertiary;
    ctx.font = '13px ' + font;
    ctx.fillText('Search  Ctrl+K', 736, 37);

    ctx.fillStyle = accent;
    ctx.font = '12px ' + font;
    ctx.fillText(`[ ${pack.name.toUpperCase()} ]`, 910, 37);

    ctx.fillStyle = textTertiary;
    ctx.font = '14px ' + font;
    ctx.fillText(snapshot.path, 60, 108);

    ctx.fillStyle = textPrimary;
    ctx.font = 'bold 36px ' + font;
    const displayTitle =
      snapshot.title.length > 40 ? snapshot.title.slice(0, 38) + '...' : snapshot.title;
    ctx.fillText(displayTitle, 60, 154);

    ctx.fillStyle = accent;
    ctx.font = '14px ' + font;
    const metaText = snapshot.date ? `${snapshot.author}  •  ${snapshot.date}` : snapshot.author;
    ctx.fillText(metaText, 60, 188);

    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(60, 204);
    ctx.lineTo(isTui ? 400 : 340, 204);
    ctx.stroke();

    ctx.fillStyle = textSecondary;
    ctx.font = '16px ' + font;
    const descText =
      snapshot.description.length > 95
        ? snapshot.description.slice(0, 92) + '...'
        : snapshot.description;
    ctx.fillText(descText, 60, 238);

    if (snapshot.isArticle) {
      const cardY = 270;
      const cardW = 904;
      const cardH = 260;

      ctx.fillStyle = bgSurface;
      if (isTui) {
        ctx.fillRect(60, cardY, cardW, cardH);
        ctx.strokeStyle = borderStrong;
        ctx.strokeRect(60, cardY, cardW, cardH);
      } else {
        ctx.beginPath();
        ctx.roundRect(60, cardY, cardW, cardH, 8);
        ctx.fill();
        ctx.strokeStyle = border;
        ctx.stroke();
      }

      ctx.fillStyle = bgRaised;
      if (isTui) {
        ctx.fillRect(60, cardY, cardW, 36);
        ctx.strokeStyle = border;
        ctx.strokeRect(60, cardY, cardW, 36);
      } else {
        ctx.beginPath();
        ctx.roundRect(60, cardY, cardW, 36, [8, 8, 0, 0]);
        ctx.fill();
      }

      ctx.fillStyle = textTertiary;
      ctx.font = '13px ' + font;
      ctx.fillText(
        isTui ? '┌─[ terminal: active article buffer ]' : 'article-content.md',
        80,
        cardY + 23
      );

      if (snapshot.codeSnippet) {
        ctx.font = '14px ' + font;
        const lines = snapshot.codeSnippet.split('\n').slice(0, 5);
        lines.forEach((line, lIdx) => {
          ctx.fillStyle = lIdx % 2 === 0 ? accent : textPrimary;
          ctx.fillText(line.slice(0, 75), 84, cardY + 68 + lIdx * 28);
        });
      }
    }

    ctx.fillStyle = textTertiary;
    ctx.font = '13px ' + font;
    ctx.fillText('© 2026 Pomegranate  •  Published via Astro 5', 60, 580);

    return canvas.toDataURL('image/webp');
  } catch {
    const fallback =
      THEME_PREVIEWS.find((p) => p.theme === themeId && p.variant === variant) ||
      THEME_PREVIEWS.find((p) => p.theme === themeId && p.variant === 'dark');
    return fallback?.src || '';
  }
}

/* ============================================================================
 * Live DOM-to-Canvas Page Preview Engine
 * Captures the actual currently rendered page (Home, Settings, Blog, About, etc.)
 * in each theme without leaving residual DOM mutations or tainting WebGL textures.
 * ============================================================================ */

type Radii = [number, number, number, number];

interface BorderSide {
  width: number;
  color: string;
}

type DrawCommand =
  | { type: 'pushClip'; x: number; y: number; w: number; h: number; radii: Radii }
  | { type: 'popClip' }
  | { type: 'pushAlpha'; alpha: number }
  | { type: 'popAlpha' }
  | {
      type: 'box';
      x: number;
      y: number;
      w: number;
      h: number;
      radii: Radii;
      bgColor: string;
      bgGradient: string;
      shadow: string;
      borders: [BorderSide, BorderSide, BorderSide, BorderSide]; // top, right, bottom, left
    }
  | {
      type: 'text';
      x: number;
      y: number;
      w: number;
      h: number;
      text: string;
      font: string;
      color: string;
      letterSpacing: string;
      underline: boolean;
      lineThrough: boolean;
      decorationColor: string;
    }
  | {
      type: 'svg';
      x: number;
      y: number;
      w: number;
      h: number;
      dataUrl: string;
    }
  | {
      type: 'image';
      x: number;
      y: number;
      w: number;
      h: number;
      element: HTMLImageElement | HTMLCanvasElement;
      objectFit: string;
      radii: Radii;
    }
  | {
      type: 'checkMark';
      x: number;
      y: number;
      w: number;
      h: number;
      color: string;
      isRadio: boolean;
    };

interface DisplayList {
  viewW: number;
  viewH: number;
  rootBg: string;
  commands: DrawCommand[];
  svgUrls: Set<string>;
}

interface SavedDocumentThemeState {
  theme: string | null;
  themeMode: string | null;
  mode: string | null;
  accent: string | null;
  hasDark: boolean;
  hasLight: boolean;
  hadNoTransitions: boolean;
  bodyMode: string | null;
  bodyScheme: string | null;
}

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'LINK',
  'META',
  'HEAD',
  'TITLE',
  'BR',
  'WBR',
]);

function saveThemeState(): SavedDocumentThemeState {
  const docEl = document.documentElement;
  const body = document.body;
  return {
    theme: docEl.getAttribute('data-theme'),
    themeMode: docEl.getAttribute('data-theme-mode'),
    mode: docEl.getAttribute('data-mode'),
    accent: docEl.getAttribute('data-theme-accent'),
    hasDark: docEl.classList.contains('dark'),
    hasLight: docEl.classList.contains('light'),
    hadNoTransitions: docEl.classList.contains('no-transitions'),
    bodyMode: body?.getAttribute('data-mode') ?? null,
    bodyScheme: body?.getAttribute('data-scheme') ?? null,
  };
}

function restoreThemeState(saved: SavedDocumentThemeState): void {
  const docEl = document.documentElement;
  const body = document.body;

  if (saved.theme !== null) docEl.setAttribute('data-theme', saved.theme);
  else docEl.removeAttribute('data-theme');

  if (saved.themeMode !== null) docEl.setAttribute('data-theme-mode', saved.themeMode);
  else docEl.removeAttribute('data-theme-mode');

  if (saved.mode !== null) docEl.setAttribute('data-mode', saved.mode);
  else docEl.removeAttribute('data-mode');

  if (saved.accent !== null) docEl.setAttribute('data-theme-accent', saved.accent);
  else docEl.removeAttribute('data-theme-accent');

  docEl.classList.toggle('dark', saved.hasDark);
  docEl.classList.toggle('light', saved.hasLight);
  if (!saved.hadNoTransitions) {
    docEl.classList.remove('no-transitions');
  }

  if (body) {
    if (saved.bodyMode !== null) body.setAttribute('data-mode', saved.bodyMode);
    else body.removeAttribute('data-mode');

    if (saved.bodyScheme !== null) body.setAttribute('data-scheme', saved.bodyScheme);
    else body.removeAttribute('data-scheme');
  }
}

function applyThemeAttributesForCapture(
  themeId: ThemeId,
  variant: 'dark' | 'light',
  targetDoc: Document = document
): void {
  const docEl = targetDoc.documentElement;
  const body = targetDoc.body;
  const meta = THEME_META[themeId] || THEME_META.pomegranate;

  docEl.classList.add('no-transitions');
  docEl.setAttribute('data-theme', themeId);
  docEl.setAttribute('data-theme-mode', meta.mode);
  docEl.setAttribute('data-mode', variant);
  docEl.setAttribute('data-theme-accent', meta.accent);
  docEl.classList.toggle('dark', variant === 'dark');
  docEl.classList.toggle('light', variant === 'light');

  if (body && (body.hasAttribute('data-mode') || body.hasAttribute('data-scheme'))) {
    body.setAttribute('data-mode', meta.mode);
    body.setAttribute('data-scheme', variant);
  }
}

function isTransparentColor(color: string | null | undefined): boolean {
  if (!color || color === 'transparent' || color === 'none') return true;
  if (color === 'rgba(0, 0, 0, 0)') return true;
  const rgbaMatch = color.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/);
  if (rgbaMatch && parseFloat(rgbaMatch[1]) <= 0.004) return true;
  return false;
}

function parseRadii(cs: CSSStyleDeclaration, w: number, h: number): Radii {
  const maxR = Math.max(0, Math.min(w, h) / 2);
  const clampR = (val: string) => Math.min(maxR, Math.max(0, parseFloat(val) || 0));
  return [
    clampR(cs.borderTopLeftRadius),
    clampR(cs.borderTopRightRadius),
    clampR(cs.borderBottomRightRadius),
    clampR(cs.borderBottomLeftRadius),
  ];
}

function parseBorders(cs: CSSStyleDeclaration): [BorderSide, BorderSide, BorderSide, BorderSide] {
  const side = (w: string, style: string, color: string): BorderSide => {
    const width = style === 'none' || style === 'hidden' ? 0 : parseFloat(w) || 0;
    return {
      width: width > 0 && !isTransparentColor(color) ? width : 0,
      color,
    };
  };
  return [
    side(cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor),
    side(cs.borderRightWidth, cs.borderRightStyle, cs.borderRightColor),
    side(cs.borderBottomWidth, cs.borderBottomStyle, cs.borderBottomColor),
    side(cs.borderLeftWidth, cs.borderLeftStyle, cs.borderLeftColor),
  ];
}

function applyTextTransform(str: string, transform: string): string {
  if (transform === 'uppercase') return str.toUpperCase();
  if (transform === 'lowercase') return str.toLowerCase();
  if (transform === 'capitalize') {
    return str.replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return str;
}

function buildFontString(cs: CSSStyleDeclaration): string {
  const style = cs.fontStyle && cs.fontStyle !== 'normal' ? `${cs.fontStyle} ` : '';
  const weight = cs.fontWeight || '400';
  const size = cs.fontSize || '14px';
  const family = cs.fontFamily || 'monospace';
  return `${style}${weight} ${size} ${family}`;
}

function unquoteContent(content: string): string {
  if (!content || content === 'none' || content === 'normal') return '';
  const trimmed = content.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\(["'\\])/g, '$1');
  }
  return '';
}

function serializeSvgToDataUrl(
  svgEl: SVGSVGElement,
  rect: DOMRect,
  targetWin: Window = window
): string | null {
  try {
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(Math.max(1, rect.width)));
    clone.setAttribute('height', String(Math.max(1, rect.height)));

    const rootCs = targetWin.getComputedStyle(svgEl);
    clone.style.color = rootCs.color;

    const origNodes = [svgEl as Element, ...Array.from(svgEl.querySelectorAll('*'))];
    const cloneNodes = [clone as Element, ...Array.from(clone.querySelectorAll('*'))];

    for (let i = 0; i < origNodes.length && i < cloneNodes.length; i++) {
      const orig = origNodes[i];
      const cloned = cloneNodes[i];
      const tag = orig.tagName.toLowerCase();
      if (tag === 'script' || tag === 'foreignobject') {
        cloned.remove();
        continue;
      }
      const cs = targetWin.getComputedStyle(orig);
      if (cs.display === 'none' || cs.visibility === 'hidden') {
        cloned.setAttribute('display', 'none');
        continue;
      }
      if (i === 0) {
        if (cs.fill && !orig.getAttribute('fill')?.startsWith('url(')) {
          cloned.setAttribute('fill', cs.fill);
        }
        if (cs.stroke && cs.stroke !== 'none' && !orig.getAttribute('stroke')?.startsWith('url(')) {
          cloned.setAttribute('stroke', cs.stroke);
        }
      } else {
        const attrFill = orig.getAttribute('fill');
        const attrStroke = orig.getAttribute('stroke');
        if (attrFill === 'currentColor' || (!attrFill && cs.fill && cs.fill !== 'none')) {
          if (!attrFill?.startsWith('url(')) cloned.setAttribute('fill', cs.fill);
        }
        if (attrStroke === 'currentColor' || (!attrStroke && cs.stroke && cs.stroke !== 'none')) {
          if (!attrStroke?.startsWith('url(')) cloned.setAttribute('stroke', cs.stroke);
        }
        if (cs.strokeWidth) {
          cloned.setAttribute('stroke-width', cs.strokeWidth);
        }
        if (cs.opacity && cs.opacity !== '1') {
          cloned.setAttribute('opacity', cs.opacity);
        }
      }
    }

    const serialized = new XMLSerializer().serializeToString(clone);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
  } catch {
    return null;
  }
}

function isSameOriginOrInlineImage(img: HTMLImageElement): boolean {
  const src = img.currentSrc || img.src || '';
  if (!src) return false;
  if (src.startsWith('data:') || src.startsWith('blob:')) return true;
  if (img.crossOrigin === 'anonymous' || img.crossOrigin === 'use-credentials') return true;
  try {
    const url = new URL(src, window.location.href);
    return url.origin === window.location.origin;
  } catch {
    return false;
  }
}

function collectDisplayList(
  viewW: number,
  viewH: number,
  targetDoc: Document = document,
  targetWin: Window = window,
  mediaLookup?: WeakMap<Element, HTMLImageElement | HTMLCanvasElement>
): DisplayList {
  const commands: DrawCommand[] = [];
  const svgUrls = new Set<string>();
  const range = targetDoc.createRange();

  const htmlCs = targetWin.getComputedStyle(targetDoc.documentElement);
  const bodyCs = targetWin.getComputedStyle(targetDoc.body);
  const rootBg = !isTransparentColor(bodyCs.backgroundColor)
    ? bodyCs.backgroundColor
    : !isTransparentColor(htmlCs.backgroundColor)
      ? htmlCs.backgroundColor
      : '#160307';

  const emitTextLines = (
    textNode: Text,
    parentCs: CSSStyleDeclaration
  ): DOMRect | null => {
    const raw = textNode.data;
    if (!raw || !raw.trim()) return null;
    if (isTransparentColor(parentCs.color)) return null;
    const fontSize = parseFloat(parentCs.fontSize) || 0;
    if (fontSize <= 0.5) return null;

    range.selectNodeContents(textNode);
    const rects = range.getClientRects();
    if (!rects || rects.length === 0) return null;

    const font = buildFontString(parentCs);
    const ws = parentCs.whiteSpace;
    const preserveNewlines = ws === 'pre' || ws === 'pre-wrap' || ws === 'pre-line';
    const preserveSpaces = ws === 'pre' || ws === 'pre-wrap';
    const underline = parentCs.textDecorationLine.includes('underline');
    const lineThrough = parentCs.textDecorationLine.includes('line-through');
    const decColor = parentCs.textDecorationColor || parentCs.color;

    let lastRect: DOMRect | null = null;

    // Fast path for single-line text nodes
    if (rects.length === 1) {
      const r = rects[0];
      if (r.width <= 0.3 || r.height <= 0.3) return null;
      if (r.bottom < -20 || r.top > viewH + 20 || r.right < -20 || r.left > viewW + 20) {
        return null;
      }

      let normalized = preserveSpaces ? raw : raw.replace(/[\r\n\t ]+/g, ' ');
      if (!preserveSpaces) {
        // Check if leading whitespace has actual rendered width
        const leadMatch = raw.match(/^\s+/);
        if (leadMatch) {
          range.setStart(textNode, 0);
          range.setEnd(textNode, leadMatch[0].length);
          const leadBox = range.getBoundingClientRect();
          if (leadBox.width <= 0.5) {
            normalized = normalized.trimStart();
          }
        }
        normalized = normalized.trimEnd();
      }
      if (!normalized) return null;

      commands.push({
        type: 'text',
        x: r.left,
        y: r.top,
        w: r.width,
        h: r.height,
        text: applyTextTransform(normalized, parentCs.textTransform),
        font,
        color: parentCs.color,
        letterSpacing: parentCs.letterSpacing,
        underline,
        lineThrough,
        decorationColor: decColor,
      });
      return r;
    }

    // Multi-line text: binary search exact line boundaries using browser Range layout
    let pos = 0;
    const len = raw.length;
    let guard = 0;
    while (pos < len && guard < 200) {
      guard++;
      while (pos < len && /\s/.test(raw[pos])) {
        if (preserveNewlines && raw[pos] === '\n') {
          pos++;
          continue;
        }
        range.setStart(textNode, pos);
        range.setEnd(textNode, pos + 1);
        const cr = range.getBoundingClientRect();
        if (cr.width > 0.5 && cr.height > 0.5) break;
        pos++;
      }
      if (pos >= len) break;

      range.setStart(textNode, pos);
      range.setEnd(textNode, Math.min(pos + 1, len));
      const startRect = range.getBoundingClientRect();
      if (startRect.height <= 0.3 && startRect.width <= 0.3) {
        pos++;
        continue;
      }

      const lineTop = startRect.top;
      const maxSearchEnd = preserveNewlines
        ? (() => {
            const nl = raw.indexOf('\n', pos);
            return nl >= 0 ? nl : len;
          })()
        : len;

      let lo = pos + 1;
      let hi = maxSearchEnd;
      let best = lo;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        range.setStart(textNode, pos);
        range.setEnd(textNode, mid);
        const segRects = range.getClientRects();
        let sameLine = true;
        for (let k = 0; k < segRects.length; k++) {
          const sr = segRects[k];
          if (sr.width < 0.2 && sr.height < 0.2) continue;
          if (Math.abs(sr.top - lineTop) > Math.max(4, startRect.height * 0.55)) {
            sameLine = false;
            break;
          }
        }
        if (sameLine) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }

      if (best <= pos) best = pos + 1;
      range.setStart(textNode, pos);
      range.setEnd(textNode, best);
      const lineBox = range.getBoundingClientRect();

      let lineStr = raw.slice(pos, best);
      if (!preserveSpaces) {
        lineStr = lineStr.replace(/[\r\n\t ]+/g, ' ').trimEnd();
      } else {
        lineStr = lineStr.replace(/\r?\n$/, '');
      }

      if (
        lineStr.length > 0 &&
        lineBox.width > 0.3 &&
        lineBox.height > 0.3 &&
        lineBox.bottom >= -20 &&
        lineBox.top <= viewH + 20 &&
        lineBox.right >= -20 &&
        lineBox.left <= viewW + 20
      ) {
        commands.push({
          type: 'text',
          x: lineBox.left,
          y: lineBox.top,
          w: lineBox.width,
          h: lineBox.height,
          text: applyTextTransform(lineStr, parentCs.textTransform),
          font,
          color: parentCs.color,
          letterSpacing: parentCs.letterSpacing,
          underline,
          lineThrough,
          decorationColor: decColor,
        });
        lastRect = lineBox;
      }

      pos = preserveNewlines && raw[best] === '\n' ? best + 1 : best;
    }

    return lastRect;
  };

  const walkElement = (el: Element): void => {
    const upperTag = el.tagName.toUpperCase();
    if (SKIP_TAGS.has(upperTag)) return;
    if (el.id === 'theme-carousel-container' || el.id === 'pomegranate-preview-sandbox') return;
    if ((el as HTMLElement).hidden) return;

    const cs = targetWin.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const opacity = parseFloat(cs.opacity);
    if (Number.isFinite(opacity) && opacity <= 0.01) return;

    const rect = el.getBoundingClientRect();

    // Skip sr-only visually hidden helpers
    if (
      rect.width <= 1.5 &&
      rect.height <= 1.5 &&
      (cs.overflow === 'hidden' || cs.overflowX === 'hidden' || cs.overflowY === 'hidden')
    ) {
      return;
    }

    const clips =
      cs.overflowX !== 'visible' ||
      cs.overflowY !== 'visible' ||
      upperTag === 'INPUT' ||
      upperTag === 'TEXTAREA' ||
      upperTag === 'SELECT';

    // Cull completely offscreen clipped subtrees
    if (
      clips &&
      rect.width > 0 &&
      rect.height > 0 &&
      (rect.bottom < -30 || rect.top > viewH + 30 || rect.right < -30 || rect.left > viewW + 30)
    ) {
      return;
    }

    const radii = parseRadii(cs, rect.width, rect.height);
    const needAlpha = Number.isFinite(opacity) && opacity < 0.995;
    if (needAlpha) {
      commands.push({ type: 'pushAlpha', alpha: opacity });
    }

    // Inline SVG element: capture self-contained serialized graphic
    if (upperTag === 'SVG') {
      if (
        rect.width > 0.5 &&
        rect.height > 0.5 &&
        rect.bottom >= -20 &&
        rect.top <= viewH + 20 &&
        rect.right >= -20 &&
        rect.left <= viewW + 20
      ) {
        const bg = isTransparentColor(cs.backgroundColor) ? '' : cs.backgroundColor;
        const borders = parseBorders(cs);
        if (bg || borders.some((b) => b.width > 0)) {
          commands.push({
            type: 'box',
            x: rect.left,
            y: rect.top,
            w: rect.width,
            h: rect.height,
            radii,
            bgColor: bg,
            bgGradient: '',
            shadow: '',
            borders,
          });
        }
        const dataUrl = serializeSvgToDataUrl(el as SVGSVGElement, rect, targetWin);
        if (dataUrl) {
          svgUrls.add(dataUrl);
          commands.push({
            type: 'svg',
            x: rect.left,
            y: rect.top,
            w: rect.width,
            h: rect.height,
            dataUrl,
          });
        }
      }
      if (needAlpha) commands.push({ type: 'popAlpha' });
      return;
    }

    // Paint element box background, gradient, shadow & borders if within viewport
    const inViewport =
      rect.width > 0.2 &&
      rect.height > 0.2 &&
      rect.bottom >= -20 &&
      rect.top <= viewH + 20 &&
      rect.right >= -20 &&
      rect.left <= viewW + 20;

    if (inViewport && el !== targetDoc.body) {
      const bgColor = isTransparentColor(cs.backgroundColor) ? '' : cs.backgroundColor;
      const bgGradient = cs.backgroundImage.startsWith('linear-gradient(') ? cs.backgroundImage : '';
      const shadow = cs.boxShadow && cs.boxShadow !== 'none' ? cs.boxShadow : '';
      const borders = parseBorders(cs);
      if (bgColor || bgGradient || shadow || borders.some((b) => b.width > 0)) {
        commands.push({
          type: 'box',
          x: rect.left,
          y: rect.top,
          w: rect.width,
          h: rect.height,
          radii,
          bgColor,
          bgGradient,
          shadow,
          borders,
        });
      }
    }

    const pushedClip = clips && rect.width > 0.5 && rect.height > 0.5;
    if (pushedClip) {
      commands.push({
        type: 'pushClip',
        x: rect.left,
        y: rect.top,
        w: rect.width,
        h: rect.height,
        radii,
      });
    }

    // Media & form controls (use tagName checks for cross-realm iframe compatibility)
    if (upperTag === 'IMG') {
      const imgEl = (mediaLookup?.get(el) as HTMLImageElement | undefined) || (el as HTMLImageElement);
      if (inViewport && imgEl.complete && imgEl.naturalWidth > 0 && isSameOriginOrInlineImage(imgEl)) {
        commands.push({
          type: 'image',
          x: rect.left,
          y: rect.top,
          w: rect.width,
          h: rect.height,
          element: imgEl,
          objectFit: cs.objectFit || 'fill',
          radii,
        });
      }
    } else if (upperTag === 'CANVAS') {
      const canvasEl =
        (mediaLookup?.get(el) as HTMLCanvasElement | undefined) || (el as HTMLCanvasElement);
      if (inViewport && canvasEl.width > 0 && canvasEl.height > 0) {
        commands.push({
          type: 'image',
          x: rect.left,
          y: rect.top,
          w: rect.width,
          h: rect.height,
          element: canvasEl,
          objectFit: 'fill',
          radii,
        });
      }
    } else if (upperTag === 'INPUT') {
      const inputEl = el as HTMLInputElement;
      if (inViewport) {
        const type = (inputEl.type || 'text').toLowerCase();
        if (type === 'checkbox' || type === 'radio') {
          if (inputEl.checked) {
            commands.push({
              type: 'checkMark',
              x: rect.left,
              y: rect.top,
              w: rect.width,
              h: rect.height,
              color: cs.accentColor && cs.accentColor !== 'auto' ? cs.accentColor : cs.color,
              isRadio: type === 'radio',
            });
          }
        } else if (type === 'color') {
          commands.push({
            type: 'box',
            x: rect.left + 3,
            y: rect.top + 3,
            w: Math.max(0, rect.width - 6),
            h: Math.max(0, rect.height - 6),
            radii: [2, 2, 2, 2],
            bgColor: inputEl.value || '#000000',
            bgGradient: '',
            shadow: '',
            borders: [
              { width: 0, color: '' },
              { width: 0, color: '' },
              { width: 0, color: '' },
              { width: 0, color: '' },
            ],
          });
        } else if (type !== 'hidden') {
          const padL = parseFloat(cs.paddingLeft) || 0;
          const padR = parseFloat(cs.paddingRight) || 0;
          const rawVal = type === 'password' ? '•'.repeat(inputEl.value.length) : inputEl.value;
          const displayVal = rawVal || inputEl.placeholder || '';
          if (displayVal) {
            if (!rawVal) commands.push({ type: 'pushAlpha', alpha: 0.55 });
            commands.push({
              type: 'text',
              x: rect.left + padL,
              y: rect.top,
              w: Math.max(0, rect.width - padL - padR),
              h: rect.height,
              text: applyTextTransform(displayVal, cs.textTransform),
              font: buildFontString(cs),
              color: cs.color,
              letterSpacing: cs.letterSpacing,
              underline: false,
              lineThrough: false,
              decorationColor: cs.color,
            });
            if (!rawVal) commands.push({ type: 'popAlpha' });
          }
        }
      }
    } else if (upperTag === 'TEXTAREA') {
      const taEl = el as HTMLTextAreaElement;
      if (inViewport) {
        const padL = parseFloat(cs.paddingLeft) || 0;
        const padT = parseFloat(cs.paddingTop) || 0;
        const lineH = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 14) * 1.4;
        const textVal = taEl.value || taEl.placeholder || '';
        const lines = textVal.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const ly = rect.top + padT + i * lineH;
          if (ly > rect.bottom) break;
          if (lines[i]) {
            commands.push({
              type: 'text',
              x: rect.left + padL,
              y: ly,
              w: Math.max(0, rect.width - padL * 2),
              h: lineH,
              text: lines[i],
              font: buildFontString(cs),
              color: cs.color,
              letterSpacing: cs.letterSpacing,
              underline: false,
              lineThrough: false,
              decorationColor: cs.color,
            });
          }
        }
      }
    } else if (upperTag === 'SELECT') {
      const selEl = el as HTMLSelectElement;
      if (inViewport) {
        const padL = parseFloat(cs.paddingLeft) || 0;
        const selText = selEl.selectedOptions?.[0]?.textContent?.trim() || '';
        if (selText) {
          commands.push({
            type: 'text',
            x: rect.left + padL,
            y: rect.top,
            w: Math.max(0, rect.width - padL - 20),
            h: rect.height,
            text: selText,
            font: buildFontString(cs),
            color: cs.color,
            letterSpacing: cs.letterSpacing,
            underline: false,
            lineThrough: false,
            decorationColor: cs.color,
          });
        }
      }
    } else {
      // Pseudo-element ::before
      let firstTextRect: DOMRect | null = null;
      let lastTextRect: DOMRect | null = null;

      // Sort child nodes so positioned children with higher z-index render later
      const childNodes = Array.from(el.childNodes);
      const elementZMap = new Map<Element, number>();
      let hasNonZeroZ = false;
      for (const child of childNodes) {
        if (child.nodeType === 1) {
          const cCs = targetWin.getComputedStyle(child as Element);
          const z = cCs.position !== 'static' && cCs.zIndex !== 'auto' ? parseInt(cCs.zIndex, 10) || 0 : 0;
          if (z !== 0) hasNonZeroZ = true;
          elementZMap.set(child as Element, z);
        }
      }

      const orderedNodes = hasNonZeroZ
        ? childNodes
            .map((node, idx) => ({
              node,
              idx,
              z: node.nodeType === 1 ? (elementZMap.get(node as Element) ?? 0) : 0,
            }))
            .sort((a, b) => (a.z !== b.z ? a.z - b.z : a.idx - b.idx))
            .map((entry) => entry.node)
        : childNodes;

      for (const child of orderedNodes) {
        if (child.nodeType === 3) {
          const emittedRect = emitTextLines(child as Text, cs);
          if (emittedRect) {
            if (!firstTextRect) firstTextRect = emittedRect;
            lastTextRect = emittedRect;
          }
        } else if (child.nodeType === 1) {
          walkElement(child as Element);
        }
      }

      // Render ::before / ::after text pseudo-elements (e.g. TUI ruby cursor " _")
      if (inViewport) {
        const csBefore = targetWin.getComputedStyle(el, '::before');
        const beforeText = unquoteContent(csBefore.content);
        if (
          beforeText &&
          csBefore.display !== 'none' &&
          parseFloat(csBefore.opacity) > 0.05 &&
          !isTransparentColor(csBefore.color)
        ) {
          const anchorX = firstTextRect ? Math.max(rect.left, firstTextRect.left - 12) : rect.left;
          const anchorY = firstTextRect ? firstTextRect.top : rect.top;
          const anchorH = firstTextRect ? firstTextRect.height : rect.height;
          commands.push({
            type: 'text',
            x: anchorX,
            y: anchorY,
            w: 16,
            h: anchorH,
            text: applyTextTransform(beforeText, csBefore.textTransform),
            font: buildFontString(csBefore),
            color: csBefore.color,
            letterSpacing: csBefore.letterSpacing,
            underline: false,
            lineThrough: false,
            decorationColor: csBefore.color,
          });
        }

        const csAfter = targetWin.getComputedStyle(el, '::after');
        const afterText = unquoteContent(csAfter.content);
        if (
          afterText &&
          csAfter.display !== 'none' &&
          parseFloat(csAfter.opacity) > 0.05 &&
          !isTransparentColor(csAfter.color)
        ) {
          const anchorX = lastTextRect ? lastTextRect.right : rect.right - 14;
          const anchorY = lastTextRect ? lastTextRect.top : rect.top;
          const anchorH = lastTextRect ? lastTextRect.height : rect.height;
          commands.push({
            type: 'text',
            x: anchorX,
            y: anchorY,
            w: 24,
            h: anchorH,
            text: applyTextTransform(afterText, csAfter.textTransform),
            font: buildFontString(csAfter),
            color: csAfter.color,
            letterSpacing: csAfter.letterSpacing,
            underline: false,
            lineThrough: false,
            decorationColor: csAfter.color,
          });
        }
      }
    }

    if (pushedClip) commands.push({ type: 'popClip' });
    if (needAlpha) commands.push({ type: 'popAlpha' });
  };

  walkElement(targetDoc.body);

  return { viewW, viewH, rootBg, commands, svgUrls };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: Radii
): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radii);
  } else {
    ctx.rect(x, y, w, h);
  }
}

function parseLinearGradient(
  ctx: CanvasRenderingContext2D,
  gradientStr: string,
  x: number,
  y: number,
  w: number,
  h: number
): CanvasGradient | null {
  try {
    const inner = gradientStr.slice(gradientStr.indexOf('(') + 1, gradientStr.lastIndexOf(')'));
    const parts: string[] = [];
    let depth = 0;
    let current = '';
    for (const ch of inner) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      if (ch === ',' && depth === 0) {
        parts.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim()) parts.push(current.trim());
    if (parts.length < 2) return null;

    let angleDeg = 180;
    let stopStartIdx = 0;
    const first = parts[0].toLowerCase();
    if (first.endsWith('deg')) {
      angleDeg = parseFloat(first);
      stopStartIdx = 1;
    } else if (first.startsWith('to ')) {
      stopStartIdx = 1;
      if (first.includes('right') && first.includes('bottom')) angleDeg = 135;
      else if (first.includes('right')) angleDeg = 90;
      else if (first.includes('left')) angleDeg = 270;
      else if (first.includes('top')) angleDeg = 0;
      else angleDeg = 180;
    }

    const rad = ((angleDeg - 90) * Math.PI) / 180;
    const cx = x + w / 2;
    const cy = y + h / 2;
    const halfLen = (Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad))) / 2;
    const grad = ctx.createLinearGradient(
      cx - Math.cos(rad) * halfLen,
      cy - Math.sin(rad) * halfLen,
      cx + Math.cos(rad) * halfLen,
      cy + Math.sin(rad) * halfLen
    );

    const stops = parts.slice(stopStartIdx);
    if (stops.length < 2) return null;
    stops.forEach((stop, idx) => {
      const m = stop.match(/^(.*?)\s+([0-9.]+%?)$/);
      const color = m ? m[1] : stop;
      const offset = m
        ? m[2].endsWith('%')
          ? Math.min(1, Math.max(0, parseFloat(m[2]) / 100))
          : idx / (stops.length - 1)
        : idx / (stops.length - 1);
      grad.addColorStop(offset, color);
    });
    return grad;
  } catch {
    return null;
  }
}

function loadSvgImage(dataUrl: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), 1000);
    const img = new Image();
    img.onload = () => {
      clearTimeout(timer);
      finish(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      finish(null);
    };
    img.src = dataUrl;
  });
}

function rasterizeDisplayList(
  dl: DisplayList,
  svgCache: Map<string, HTMLImageElement | null>
): string {
  const isPortrait = dl.viewH > dl.viewW;
  const targetW = isPortrait ? 540 : 960;
  const rawTargetH = Math.round((targetW * dl.viewH) / Math.max(1, dl.viewW));
  const targetH = isPortrait
    ? Math.max(420, Math.min(960, rawTargetH))
    : Math.max(360, Math.min(720, rawTargetH));

  // Compensate for FlexCarousel cardFragment's 1.08x UV zoom so 100% of the viewport renders unclipped
  const CAROUSEL_SHADER_ZOOM = 1.08;
  const innerW = targetW / CAROUSEL_SHADER_ZOOM;
  const innerH = targetH / CAROUSEL_SHADER_ZOOM;
  const padX = (targetW - innerW) / 2;
  const padY = (targetH - innerH) / 2;
  const scale = Math.min(innerW / dl.viewW, innerH / dl.viewH);

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = dl.rootBg;
  ctx.fillRect(0, 0, targetW, targetH);

  ctx.save();
  ctx.translate(padX + (innerW - dl.viewW * scale) / 2, padY + (innerH - dl.viewH * scale) / 2);
  ctx.scale(scale, scale);

  const alphaStack: number[] = [1];

  for (const cmd of dl.commands) {
    if (cmd.type === 'pushClip') {
      ctx.save();
      drawRoundedRectPath(ctx, cmd.x, cmd.y, cmd.w, cmd.h, cmd.radii);
      ctx.clip();
    } else if (cmd.type === 'popClip') {
      ctx.restore();
    } else if (cmd.type === 'pushAlpha') {
      const next = alphaStack[alphaStack.length - 1] * cmd.alpha;
      alphaStack.push(next);
      ctx.globalAlpha = next;
    } else if (cmd.type === 'popAlpha') {
      if (alphaStack.length > 1) alphaStack.pop();
      ctx.globalAlpha = alphaStack[alphaStack.length - 1];
    } else if (cmd.type === 'box') {
      const hasBg = Boolean(cmd.bgColor || cmd.bgGradient);
      if (hasBg || cmd.shadow) {
        ctx.save();
        if (cmd.shadow) {
          const sm = cmd.shadow.match(
            /(rgba?\([^)]+\)|#[0-9a-fA-F]+)\s+(-?[0-9.]+)px\s+(-?[0-9.]+)px\s+([0-9.]+)px/
          );
          if (sm) {
            ctx.shadowColor = sm[1];
            ctx.shadowOffsetX = parseFloat(sm[2]) || 0;
            ctx.shadowOffsetY = parseFloat(sm[3]) || 0;
            ctx.shadowBlur = parseFloat(sm[4]) || 0;
          }
        }
        drawRoundedRectPath(ctx, cmd.x, cmd.y, cmd.w, cmd.h, cmd.radii);
        if (cmd.bgGradient) {
          const grad = parseLinearGradient(ctx, cmd.bgGradient, cmd.x, cmd.y, cmd.w, cmd.h);
          if (grad) {
            ctx.fillStyle = grad;
            ctx.fill();
          } else if (cmd.bgColor) {
            ctx.fillStyle = cmd.bgColor;
            ctx.fill();
          }
        } else if (cmd.bgColor) {
          ctx.fillStyle = cmd.bgColor;
          ctx.fill();
        }
        ctx.restore();
      }

      const [top, right, bottom, left] = cmd.borders;
      const allEqual =
        top.width > 0 &&
        top.width === right.width &&
        top.width === bottom.width &&
        top.width === left.width &&
        top.color === right.color &&
        top.color === bottom.color &&
        top.color === left.color;

      if (allEqual) {
        const bw = top.width;
        const inset = bw / 2;
        if (cmd.w > bw && cmd.h > bw) {
          ctx.strokeStyle = top.color;
          ctx.lineWidth = bw;
          drawRoundedRectPath(
            ctx,
            cmd.x + inset,
            cmd.y + inset,
            cmd.w - bw,
            cmd.h - bw,
            cmd.radii.map((r) => Math.max(0, r - inset)) as Radii
          );
          ctx.stroke();
        }
      } else {
        if (top.width > 0) {
          ctx.fillStyle = top.color;
          ctx.fillRect(cmd.x, cmd.y, cmd.w, top.width);
        }
        if (bottom.width > 0) {
          ctx.fillStyle = bottom.color;
          ctx.fillRect(cmd.x, cmd.y + cmd.h - bottom.width, cmd.w, bottom.width);
        }
        if (left.width > 0) {
          ctx.fillStyle = left.color;
          ctx.fillRect(cmd.x, cmd.y, left.width, cmd.h);
        }
        if (right.width > 0) {
          ctx.fillStyle = right.color;
          ctx.fillRect(cmd.x + cmd.w - right.width, cmd.y, right.width, cmd.h);
        }
      }
    } else if (cmd.type === 'text') {
      ctx.font = cmd.font;
      ctx.fillStyle = cmd.color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      if ('letterSpacing' in ctx && cmd.letterSpacing && cmd.letterSpacing !== 'normal') {
        (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing =
          cmd.letterSpacing;
      }
      ctx.fillText(cmd.text, cmd.x, cmd.y + cmd.h / 2);
      if ('letterSpacing' in ctx) {
        (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
      }

      if (cmd.underline) {
        ctx.fillStyle = cmd.decorationColor;
        ctx.fillRect(cmd.x, cmd.y + cmd.h - 2, cmd.w, 1);
      }
      if (cmd.lineThrough) {
        ctx.fillStyle = cmd.decorationColor;
        ctx.fillRect(cmd.x, cmd.y + cmd.h * 0.5, cmd.w, 1);
      }
    } else if (cmd.type === 'svg') {
      const svgImg = svgCache.get(cmd.dataUrl);
      if (svgImg) {
        try {
          ctx.drawImage(svgImg, cmd.x, cmd.y, cmd.w, cmd.h);
        } catch {}
      }
    } else if (cmd.type === 'image') {
      try {
        ctx.save();
        drawRoundedRectPath(ctx, cmd.x, cmd.y, cmd.w, cmd.h, cmd.radii);
        ctx.clip();
        if (cmd.element instanceof HTMLImageElement && cmd.objectFit === 'cover') {
          const nw = cmd.element.naturalWidth;
          const nh = cmd.element.naturalHeight;
          const targetAspect = cmd.w / Math.max(1, cmd.h);
          const srcAspect = nw / Math.max(1, nh);
          let sx = 0;
          let sy = 0;
          let sw = nw;
          let sh = nh;
          if (srcAspect > targetAspect) {
            sw = nh * targetAspect;
            sx = (nw - sw) / 2;
          } else {
            sh = nw / targetAspect;
            sy = (nh - sh) / 2;
          }
          ctx.drawImage(cmd.element, sx, sy, sw, sh, cmd.x, cmd.y, cmd.w, cmd.h);
        } else {
          ctx.drawImage(cmd.element, cmd.x, cmd.y, cmd.w, cmd.h);
        }
        ctx.restore();
      } catch {}
    } else if (cmd.type === 'checkMark') {
      ctx.save();
      ctx.fillStyle = cmd.color;
      ctx.strokeStyle = cmd.color;
      if (cmd.isRadio) {
        ctx.beginPath();
        ctx.arc(cmd.x + cmd.w / 2, cmd.y + cmd.h / 2, Math.min(cmd.w, cmd.h) * 0.28, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.lineWidth = Math.max(1.5, cmd.w * 0.14);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(cmd.x + cmd.w * 0.22, cmd.y + cmd.h * 0.52);
        ctx.lineTo(cmd.x + cmd.w * 0.44, cmd.y + cmd.h * 0.74);
        ctx.lineTo(cmd.x + cmd.w * 0.78, cmd.y + cmd.h * 0.28);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  ctx.restore();

  try {
    const webp = canvas.toDataURL('image/webp', 0.92);
    if (webp && webp.startsWith('data:image/webp')) return webp;
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

const PREVIEW_DB_NAME = 'pomegranate_theme_previews_v2';
const PREVIEW_STORE_NAME = 'previews';
const PREVIEW_DB_MAX_ENTRIES = 24;

interface StoredPreviewRecord {
  key: string;
  signature: string;
  previews: Record<string, string>;
  updatedAt: number;
}

const memoryPreviewCache = new Map<string, Record<string, string>>();
const inFlightCaptures = new Map<string, Promise<Record<string, string>>>();

function getPagePathKey(): string {
  if (typeof window === 'undefined') return '/';
  return `${window.location.pathname || '/'}${window.location.search || ''}`;
}

/**
 * Computes a lightweight fingerprint of the currently rendered page state
 * (route, viewport size, scroll bucket, active tab/filter, and visible content)
 * so cached previews stay accurate and refresh automatically if the page changes.
 */
export function getPagePreviewSignature(): string {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.body) {
    return 'ssr';
  }
  const path = getPagePathKey();
  const vw = Math.round(window.innerWidth || 0);
  const vh = Math.round(window.innerHeight || 0);
  const sy = Math.round((window.scrollY || 0) / 24);
  let activeTab = '';
  try {
    activeTab = localStorage.getItem('pomegranate_active_tab') || '';
  } catch {}
  const h1 =
    document.querySelector('article h1, main h1, h1')?.textContent?.trim().slice(0, 48) || '';
  const modalLen = document.getElementById('theme-carousel-container')?.textContent?.length || 0;
  const textLen = Math.max(0, (document.body.textContent || '').length - modalLen);
  const pressed = Array.from(
    document.querySelectorAll('[aria-pressed="true"], [aria-selected="true"]')
  )
    .filter((el) => !el.closest('#theme-carousel-container'))
    .slice(0, 6)
    .map((el) => el.textContent?.trim().slice(0, 20) || '')
    .join(',');
  const inputs = Array.from(document.querySelectorAll('input, textarea, select'))
    .filter((el) => !el.closest('#theme-carousel-container'))
    .slice(0, 8)
    .map((el) => {
      if (el instanceof HTMLInputElement) {
        if (el.type === 'checkbox' || el.type === 'radio') return el.checked ? '1' : '0';
        return el.value.slice(0, 16);
      }
      if (el instanceof HTMLTextAreaElement) return String(el.value.length);
      if (el instanceof HTMLSelectElement) return el.value.slice(0, 16);
      return '';
    })
    .join('|');
  return `${path}|${vw}x${vh}|s${sy}|t:${activeTab}|h:${h1}|l:${textLen}|p:${pressed}|i:${inputs}`;
}

function openPreviewDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window) || !window.indexedDB) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(PREVIEW_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PREVIEW_STORE_NAME)) {
          db.createObjectStore(PREVIEW_STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readLocalPreviewRecord(key: string): Promise<StoredPreviewRecord | null> {
  const db = await openPreviewDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const closeDb = () => {
      try {
        db.close();
      } catch {}
    };
    try {
      const tx = db.transaction(PREVIEW_STORE_NAME, 'readonly');
      const store = tx.objectStore(PREVIEW_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const res = (req.result as StoredPreviewRecord) || null;
        closeDb();
        resolve(res);
      };
      req.onerror = () => {
        closeDb();
        resolve(null);
      };
      tx.onabort = () => {
        closeDb();
        resolve(null);
      };
    } catch {
      closeDb();
      resolve(null);
    }
  });
}

async function writeLocalPreviewRecord(record: StoredPreviewRecord): Promise<void> {
  const db = await openPreviewDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const closeDb = () => {
      try {
        db.close();
      } catch {}
    };
    try {
      const tx = db.transaction(PREVIEW_STORE_NAME, 'readwrite');
      const store = tx.objectStore(PREVIEW_STORE_NAME);
      store.put(record);
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const all = (allReq.result as StoredPreviewRecord[]) || [];
        if (all.length > PREVIEW_DB_MAX_ENTRIES) {
          all.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
          const removeCount = all.length - PREVIEW_DB_MAX_ENTRIES;
          for (let i = 0; i < removeCount; i++) {
            store.delete(all[i].key);
          }
        }
      };
      tx.oncomplete = () => {
        closeDb();
        resolve();
      };
      tx.onerror = () => {
        closeDb();
        resolve();
      };
      tx.onabort = () => {
        closeDb();
        resolve();
      };
    } catch {
      closeDb();
      resolve();
    }
  });
}

/**
 * Synchronously retrieves in-memory cached live page previews for the active page state if available.
 */
export function getSyncCachedLivePagePreviews(
  variant: 'dark' | 'light'
): Record<string, string> | null {
  const signature = getPagePreviewSignature();
  return memoryPreviewCache.get(`${signature}::${variant}`) || null;
}

export interface CaptureLivePreviewOptions {
  force?: boolean;
  yieldBetweenThemes?: boolean;
}

interface OffscreenPageSandbox {
  iframe: HTMLIFrameElement;
  doc: Document;
  win: Window;
  mediaLookup: WeakMap<Element, HTMLImageElement | HTMLCanvasElement>;
  dispose: () => void;
}

/**
 * Creates an off-screen isolated iframe containing a script-free clone of the current page
 * (styles, live DOM, inputs, canvases, and scroll offset) so theme previews render in the
 * background with zero visual glitching or mutations on the visible document.
 */
async function createOffscreenPageSandbox(
  viewW: number,
  viewH: number
): Promise<OffscreenPageSandbox | null> {
  try {
    const iframe = document.createElement('iframe');
    iframe.id = 'pomegranate-preview-sandbox';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.setAttribute('tabindex', '-1');
    iframe.style.cssText = [
      'position:fixed',
      'left:-99999px',
      'top:0',
      `width:${viewW}px`,
      `height:${viewH}px`,
      'border:0',
      'opacity:0',
      'pointer-events:none',
      'z-index:-1',
    ].join(';');

    iframe.srcdoc = '<!doctype html><html><head></head><body></body></html>';
    const readyPromise = new Promise<void>((resolve) => {
      iframe.addEventListener('load', () => resolve(), { once: true });
      setTimeout(resolve, 250);
    });
    document.body.appendChild(iframe);
    await readyPromise;

    const dispose = () => {
      try {
        iframe.remove();
      } catch {}
    };

    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      dispose();
      return null;
    }

    // Copy base URL so relative assets resolve identically
    const baseEl = doc.createElement('base');
    baseEl.href = window.location.href;
    doc.head.appendChild(baseEl);

    // Copy html & body attributes/classes
    for (const attr of Array.from(document.documentElement.attributes)) {
      doc.documentElement.setAttribute(attr.name, attr.value);
    }
    for (const attr of Array.from(document.body.attributes)) {
      if (attr.name !== 'style') {
        doc.body.setAttribute(attr.name, attr.value);
      }
    }
    const bodyStyle = document.body.getAttribute('style');
    if (bodyStyle) {
      doc.body.setAttribute('style', bodyStyle);
    }
    doc.body.style.overflow = '';

    // Copy stylesheets & inline styles from parent head
    const stylesheetLoads: Promise<void>[] = [];
    const headNodes = document.head.querySelectorAll('style, link[rel="stylesheet"]');
    headNodes.forEach((node) => {
      if (node.tagName === 'STYLE') {
        const cloneStyle = doc.createElement('style');
        let cssText = node.textContent || '';
        if (!cssText.trim()) {
          try {
            const sheet = (node as HTMLStyleElement).sheet;
            if (sheet?.cssRules) {
              cssText = Array.from(sheet.cssRules)
                .map((r) => r.cssText)
                .join('\n');
            }
          } catch {}
        }
        cloneStyle.textContent = cssText;
        doc.head.appendChild(cloneStyle);
      } else if (node.tagName === 'LINK') {
        const link = doc.createElement('link');
        link.rel = 'stylesheet';
        const href = (node as HTMLLinkElement).href || node.getAttribute('href') || '';
        if (!href) return;
        link.href = href;
        stylesheetLoads.push(
          new Promise<void>((resolve) => {
            const done = () => resolve();
            link.addEventListener('load', done, { once: true });
            link.addEventListener('error', done, { once: true });
            setTimeout(done, 1500);
          })
        );
        doc.head.appendChild(link);
      }
    });

    // Clone body children without scripts or carousel overlay
    const origScrollX = window.scrollX || 0;
    const origScrollY = window.scrollY || 0;
    for (const child of Array.from(document.body.childNodes)) {
      if (child.nodeType === 1) {
        const el = child as Element;
        if (
          el.tagName === 'SCRIPT' ||
          el.tagName === 'NOSCRIPT' ||
          el.id === 'theme-carousel-container' ||
          el.id === 'pomegranate-preview-sandbox'
        ) {
          continue;
        }
      }
      const imported = doc.importNode(child, true);
      if (imported.nodeType === 1) {
        (imported as Element)
          .querySelectorAll('script, noscript, #theme-carousel-container, #pomegranate-preview-sandbox')
          .forEach((s) => s.remove());
      }
      doc.body.appendChild(imported);
    }

    // Sync live form control states, media references, and container scroll offsets
    const mediaLookup = new WeakMap<Element, HTMLImageElement | HTMLCanvasElement>();

    const origControls = Array.from(document.body.querySelectorAll('input, textarea, select')).filter(
      (el) => !el.closest('#theme-carousel-container, #pomegranate-preview-sandbox')
    );
    const cloneControls = Array.from(doc.body.querySelectorAll('input, textarea, select'));
    for (let i = 0; i < origControls.length && i < cloneControls.length; i++) {
      const o = origControls[i];
      const c = cloneControls[i];
      if (o instanceof HTMLInputElement && c.tagName === 'INPUT') {
        (c as HTMLInputElement).value = o.value;
        (c as HTMLInputElement).checked = o.checked;
      } else if (o instanceof HTMLTextAreaElement && c.tagName === 'TEXTAREA') {
        (c as HTMLTextAreaElement).value = o.value;
      } else if (o instanceof HTMLSelectElement && c.tagName === 'SELECT') {
        (c as HTMLSelectElement).selectedIndex = o.selectedIndex;
      }
    }

    const origImgs = Array.from(document.body.querySelectorAll('img')).filter(
      (el) => !el.closest('#theme-carousel-container, #pomegranate-preview-sandbox')
    );
    const cloneImgs = Array.from(doc.body.querySelectorAll('img'));
    for (let i = 0; i < origImgs.length && i < cloneImgs.length; i++) {
      mediaLookup.set(cloneImgs[i], origImgs[i]);
    }

    const origCanvases = Array.from(document.body.querySelectorAll('canvas')).filter(
      (el) => !el.closest('#theme-carousel-container, #pomegranate-preview-sandbox')
    );
    const cloneCanvases = Array.from(doc.body.querySelectorAll('canvas'));
    for (let i = 0; i < origCanvases.length && i < cloneCanvases.length; i++) {
      mediaLookup.set(cloneCanvases[i], origCanvases[i]);
    }

    if (stylesheetLoads.length > 0) {
      await Promise.all(stylesheetLoads);
    }
    if (doc.fonts?.ready) {
      await Promise.race([doc.fonts.ready, new Promise<void>((r) => setTimeout(r, 150))]);
    }

    win.scrollTo(origScrollX, origScrollY);

    return { iframe, doc, win, mediaLookup, dispose };
  } catch {
    return null;
  }
}

/**
 * Hydrates the synchronous in-memory cache from local IndexedDB persistence for the active page.
 */
export async function hydrateCachedLivePagePreviews(
  variant: 'dark' | 'light'
): Promise<Record<string, string> | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.body) {
    return null;
  }
  const signature = getPagePreviewSignature();
  const memKey = `${signature}::${variant}`;
  const memHit = memoryPreviewCache.get(memKey);
  if (memHit) return memHit;

  const dbKey = `${getPagePathKey()}::${variant}`;
  const dbRecord = await readLocalPreviewRecord(dbKey);
  if (dbRecord && dbRecord.signature === signature && dbRecord.previews) {
    const hasAll = THEME_SEQUENCE.every((id) => Boolean(dbRecord.previews[id]));
    if (hasAll) {
      memoryPreviewCache.set(memKey, dbRecord.previews);
      return dbRecord.previews;
    }
  }
  return null;
}

/**
 * Captures authentic live-rendered screenshots of the currently visited page
 * styled across all 7 themes in the requested color variant ('dark' | 'light'),
 * rendering inside an isolated offscreen iframe sandbox (zero visible page flicker)
 * and persisting to local IndexedDB + in-memory cache for instant reopening.
 */
export async function captureLivePagePreviews(
  variant: 'dark' | 'light',
  options: CaptureLivePreviewOptions = {}
): Promise<Record<string, string>> {
  const snapshot = capturePageSnapshot();
  const fallbackMap: Record<string, string> = {};
  for (const id of THEME_SEQUENCE) {
    fallbackMap[id] = generateDynamicThemePreview(id, variant, snapshot);
  }

  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.body) {
    return fallbackMap;
  }

  const viewW = window.innerWidth || 0;
  const viewH = window.innerHeight || 0;
  const bodyRect =
    typeof document.body.getBoundingClientRect === 'function'
      ? document.body.getBoundingClientRect()
      : null;
  let probeCtx: CanvasRenderingContext2D | null = null;
  try {
    const probeCanvas = document.createElement('canvas');
    probeCtx = typeof probeCanvas.getContext === 'function' ? probeCanvas.getContext('2d') : null;
  } catch {
    probeCtx = null;
  }
  if (viewW <= 0 || viewH <= 0 || !bodyRect || bodyRect.width <= 0 || !probeCtx) {
    return fallbackMap;
  }

  const signature = getPagePreviewSignature();
  const memKey = `${signature}::${variant}`;
  const dbKey = `${getPagePathKey()}::${variant}`;

  if (!options.force) {
    const memHit = memoryPreviewCache.get(memKey);
    if (memHit) return memHit;

    const existingFlight = inFlightCaptures.get(memKey);
    if (existingFlight) return existingFlight;

    const dbHit = await hydrateCachedLivePagePreviews(variant);
    if (dbHit) return dbHit;
  }

  const runPromise = (async (): Promise<Record<string, string>> => {
    // Ensure fonts for all 7 themes are warmed before measuring & drawing text
    await Promise.all(THEME_SEQUENCE.map((id) => warmThemeFont(id)));

    const captureStartSig = getPagePreviewSignature();
    const displayLists = new Map<ThemeId, DisplayList>();
    const allSvgUrls = new Set<string>();

    // Prefer isolated offscreen iframe sandbox so the visible page never flashes or glitches
    const sandbox = await createOffscreenPageSandbox(viewW, viewH);
    if (sandbox) {
      try {
        for (const themeId of THEME_SEQUENCE) {
          if (options.yieldBetweenThemes && getPagePreviewSignature() !== captureStartSig) {
            return fallbackMap;
          }
          applyThemeAttributesForCapture(themeId, variant, sandbox.doc);
          const dl = collectDisplayList(
            viewW,
            viewH,
            sandbox.doc,
            sandbox.win,
            sandbox.mediaLookup
          );
          displayLists.set(themeId, dl);
          dl.svgUrls.forEach((url) => allSvgUrls.add(url));
          if (options.yieldBetweenThemes) {
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          }
        }
      } finally {
        sandbox.dispose();
      }
    } else {
      // Synchronous fallback if iframe sandbox is blocked by environment policy
      const saved = saveThemeState();
      try {
        for (const themeId of THEME_SEQUENCE) {
          applyThemeAttributesForCapture(themeId, variant, document);
          const dl = collectDisplayList(viewW, viewH, document, window);
          displayLists.set(themeId, dl);
          dl.svgUrls.forEach((url) => allSvgUrls.add(url));
        }
      } finally {
        restoreThemeState(saved);
      }
    }

    // Decode unique SVGs once in parallel
    const svgCache = new Map<string, HTMLImageElement | null>();
    if (allSvgUrls.size > 0) {
      const entries = await Promise.all(
        Array.from(allSvgUrls).map(async (url) => [url, await loadSvgImage(url)] as const)
      );
      for (const [url, img] of entries) {
        svgCache.set(url, img);
      }
    }

    const result: Record<string, string> = {};
    let allCaptured = true;
    for (const themeId of THEME_SEQUENCE) {
      const dl = displayLists.get(themeId);
      const dataUrl = dl ? rasterizeDisplayList(dl, svgCache) : '';
      if (!dataUrl) allCaptured = false;
      result[themeId] = dataUrl || fallbackMap[themeId];
    }

    if (allCaptured && getPagePreviewSignature() === captureStartSig) {
      const storeKey = `${captureStartSig}::${variant}`;
      memoryPreviewCache.set(storeKey, result);
      await writeLocalPreviewRecord({
        key: dbKey,
        signature: captureStartSig,
        previews: result,
        updatedAt: Date.now(),
      });
    }

    return result;
  })();

  inFlightCaptures.set(memKey, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightCaptures.delete(memKey);
  }
}

/**
 * Politely pre-renders and locally caches live theme previews for the current page
 * in the background without mutating the visible document.
 */
export async function prewarmLivePagePreviews(variant: 'dark' | 'light'): Promise<void> {
  try {
    await captureLivePagePreviews(variant, { yieldBetweenThemes: true });
  } catch {}
}
