import { countMarkdownWords, makeExcerpt, normalizeDateString, type ExtractedPost } from './extract';
import { sanitizedHtmlToMarkdown } from './sanitize';

export interface MediumExtractedPost {
  post: ExtractedPost;
  /** Medium says this is member-only / paywalled. Never extract its body. */
  isLocked: boolean;
}

type ApolloState = Record<string, any>;
type ApolloParagraph = Record<string, any>;

interface MediumPostEntity {
  title?: string;
  subtitle?: string;
  tags?: string[];
  pubDate?: string;
  canonicalUrl?: string;
  wordCount?: number;
  markdown: string;
  images: string[];
  locked: boolean;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/"/g, '&quot;');
}

function normalizeText(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function safeHref(raw: unknown, baseUrl: string): string | null {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  try {
    const parsed = new URL(value, baseUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
  } catch {}
  return null;
}

function normalizeMarkupType(type: unknown): string {
  if (typeof type === 'string') return type.toUpperCase();
  switch (Number(type)) {
    case 1:
      return 'STRONG';
    case 2:
      return 'EM';
    case 3:
      return 'A';
    case 8:
      return 'CODE';
    default:
      return String(type ?? '').toUpperCase();
  }
}

function renderText(text: string, markups: Array<Record<string, any>>, baseUrl: string): string {
  const usable = (Array.isArray(markups) ? markups : [])
    .map((markup): Record<string, any> & { type: string } => ({
      ...markup,
      type: normalizeMarkupType(markup?.type),
    }))
    .filter((markup) => {
      const start = Number(markup.start);
      const end = Number(markup.end);
      return (
        Number.isFinite(start) &&
        Number.isFinite(end) &&
        start < end &&
        start < text.length &&
        end > 0 &&
        ['STRONG', 'BOLD', 'EM', 'ITALIC', 'A', 'LINK', 'CODE', 'STRIKETHROUGH', 'STRIKE'].includes(
          markup.type
        )
      );
    })
    .map((markup) => ({
      ...markup,
      start: Math.max(0, Number(markup.start)),
      end: Math.min(text.length, Number(markup.end)),
    }));

  if (usable.length === 0) return escapeHtml(text);

  const openTag = (markup: Record<string, any>): string => {
    switch (markup.type) {
      case 'STRONG':
      case 'BOLD':
        return '<strong>';
      case 'EM':
      case 'ITALIC':
        return '<em>';
      case 'CODE':
        return '<code>';
      case 'STRIKETHROUGH':
      case 'STRIKE':
        return '<del>';
      case 'A':
      case 'LINK': {
        const href = safeHref(markup.href, baseUrl);
        return href ? `<a href="${escapeAttr(href)}" rel="noopener noreferrer">` : '';
      }
      default:
        return '';
    }
  };

  const closeTag = (markup: Record<string, any>): string => {
    switch (markup.type) {
      case 'STRONG':
      case 'BOLD':
        return '</strong>';
      case 'EM':
      case 'ITALIC':
        return '</em>';
      case 'CODE':
        return '</code>';
      case 'STRIKETHROUGH':
      case 'STRIKE':
        return '</del>';
      case 'A':
      case 'LINK':
        return safeHref(markup.href, baseUrl) ? '</a>' : '';
      default:
        return '';
    }
  };

  let html = '';
  for (let i = 0; i < text.length; i++) {
    const opening = usable
      .filter((markup) => markup.start === i)
      .sort((a, b) => b.end - a.end);
    for (const markup of opening) html += openTag(markup);
    html += escapeHtml(text[i]);
    const closing = usable
      .filter((markup) => markup.end === i + 1)
      .sort((a, b) => b.start - a.start);
    for (const markup of closing) html += closeTag(markup);
  }
  return html;
}

function imageHtml(paragraph: ApolloParagraph): string {
  const id = String(paragraph.metadata?.id || paragraph.metadata?.imageId || '').trim();
  if (!id) return '';
  const src = /^https?:\/\//i.test(id)
    ? id
    : `https://miro.medium.com/v2/resize:fit:2000/${id.replace(/^\/+/, '')}`;
  const alt = String(paragraph.metadata?.alt || '').trim();
  return `<figure><img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}" /></figure>`;
}

function paragraphHtml(paragraph: ApolloParagraph, baseUrl: string): string {
  const type = String(paragraph.type || 'P').toUpperCase();
  const text = String(paragraph.text || '');
  const marked = renderText(text, paragraph.markups || [], baseUrl);

  switch (type) {
    case 'IMG':
    case 'IMAGE':
      return imageHtml(paragraph);
    case 'H2':
    case 'H3':
    case 'H4':
    case 'HEADING':
      return `<${type === 'H2' ? 'h2' : type === 'H4' ? 'h4' : 'h3'}>${marked}</${type === 'H2' ? 'h2' : type === 'H4' ? 'h4' : 'h3'}>`;
    case 'BQ':
    case 'QUOTE':
    case 'BLOCKQUOTE':
      return `<blockquote><p>${marked}</p></blockquote>`;
    case 'PRE':
    case 'CODE':
    case 'CODEBLOCK': {
      const lang = String(paragraph.codeBlockMetadata?.lang || '').trim();
      const langClass = lang ? ` class="language-${escapeAttr(lang.replace(/[^a-z0-9_+#.-]/gi, ''))}"` : '';
      return `<pre><code${langClass}>${escapeHtml(text)}</code></pre>`;
    }
    case 'DIVIDER':
    case 'HR':
      return '<hr />';
    case 'IFRAME':
    case 'EMBED': {
      const href = safeHref(
        paragraph.iframe?.src || paragraph.iframe?.href || paragraph.href || paragraph.text,
        baseUrl
      );
      return href ? `<p><a href="${escapeAttr(href)}" rel="noopener noreferrer">Embedded content</a></p>` : '';
    }
    default:
      return text ? `<p>${marked}</p>` : '';
  }
}

function paragraphsToHtml(
  paragraphs: ApolloParagraph[],
  baseUrl: string,
  options: { title?: string; subtitle?: string } = {}
): string {
  const titleKey = normalizeText(options.title);
  const subtitleKey = normalizeText(options.subtitle);
  let skippedTitle = false;
  let skippedSubtitle = false;
  const chunks: string[] = [];

  for (let index = 0; index < paragraphs.length; index++) {
    const paragraph = paragraphs[index] || {};
    const type = String(paragraph.type || 'P').toUpperCase();
    const text = String(paragraph.text || '');

    if (!skippedTitle && titleKey && normalizeText(text) === titleKey && type.startsWith('H')) {
      skippedTitle = true;
      continue;
    }
    if (!skippedSubtitle && subtitleKey && normalizeText(text) === subtitleKey && type.startsWith('H')) {
      skippedSubtitle = true;
      continue;
    }

    if (type === 'ULI' || type === 'OLI') {
      const listTag = type === 'OLI' ? 'ol' : 'ul';
      const items: string[] = [];
      while (index < paragraphs.length) {
        const item = paragraphs[index] || {};
        const itemType = String(item.type || '').toUpperCase();
        if (itemType !== type) break;
        const itemText = String(item.text || '');
        items.push(`<li>${renderText(itemText, item.markups || [], baseUrl)}</li>`);
        index++;
      }
      index--;
      if (items.length > 0) chunks.push(`<${listTag}>${items.join('')}</${listTag}>`);
      continue;
    }

    const html = paragraphHtml(paragraph, baseUrl);
    if (html) chunks.push(html);
  }

  return chunks.join('\n');
}

function buildExtractedPost(
  entity: MediumPostEntity,
  baseUrl: string
): MediumExtractedPost {
  const title = String(entity.title || 'Untitled Post').trim() || 'Untitled Post';
  const markdown = entity.markdown;
  const images = entity.images;
  const wordCount = entity.wordCount && entity.wordCount > 0 ? entity.wordCount : countMarkdownWords(markdown);
  const description = entity.subtitle || makeExcerpt(markdown, '') || `Imported article: ${title}`;
  const excerpt = makeExcerpt(markdown, entity.subtitle || '');
  const canonicalUrl = entity.canonicalUrl || baseUrl;
  const pubDate = entity.pubDate || new Date().toISOString().split('T')[0];

  return {
    isLocked: entity.locked,
    post: {
      title,
      description,
      pubDate,
      canonicalUrl,
      tags: (entity.tags || []).map((tag) => String(tag).trim()).filter(Boolean).slice(0, 10),
      markdown,
      images,
      wordCount,
      imageCount: images.length,
      excerpt,
    },
  };
}

function toMsDate(value: unknown): string {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '';
  const date = new Date(num);
  if (isNaN(date.getTime())) return '';
  return date.toISOString().split('T')[0];
}

function extractMediumPostId(pageUrl: string): string | null {
  try {
    const path = new URL(pageUrl).pathname;
    const pMatch = path.match(/\/p\/([0-9a-f]{8,16})(?:\/|$)/i);
    if (pMatch) return pMatch[1].toLowerCase();
    const slugMatch = path.match(/-([0-9a-f]{8,16})(?:\/|$)/i);
    if (slugMatch) return slugMatch[1].toLowerCase();
  } catch {}
  return null;
}

function resolveRef(state: ApolloState, value: any): any {
  if (value && typeof value === 'object' && typeof value.__ref === 'string') {
    return state[value.__ref];
  }
  return value;
}

function findBalancedObject(source: string, startAt: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startAt; i < source.length; i++) {
    const char = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth++;
    } else if (char === '}') {
      depth--;
      if (depth === 0) return source.slice(startAt, i + 1);
    }
  }
  return null;
}

export function extractApolloState(html: string): ApolloState | null {
  const marker = /window\.__APOLLO_STATE__\s*=\s*/.exec(html);
  if (!marker || marker.index === undefined) return null;
  const objectStart = html.indexOf('{', marker.index + marker[0].length);
  if (objectStart < 0) return null;
  const json = findBalancedObject(html, objectStart);
  if (!json) return null;
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function findPostEntity(state: ApolloState, pageUrl: string): any | null {
  const root = state.ROOT_QUERY;
  if (root && typeof root === 'object') {
    for (const [key, value] of Object.entries(root)) {
      if (key.startsWith('postResult(') && value && typeof (value as any).__ref === 'string') {
        const post = state[(value as any).__ref];
        if (post && getContent(post)) return post;
      }
    }
  }

  const id = extractMediumPostId(pageUrl);
  if (id) {
    const exact = state[`Post:${id}`];
    if (exact && getContent(exact)) return exact;
  }

  let path = '';
  try {
    path = new URL(pageUrl).pathname.replace(/\/+$/, '').toLowerCase();
  } catch {}

  const postKeys = Object.keys(state).filter((key) => key.startsWith('Post:'));
  for (const key of postKeys) {
    const post = state[key];
    if (!post || !getContent(post)) continue;
    const candidates = [post.canonicalUrl, post.mediumUrl, post.uniqueSlug]
      .filter(Boolean)
      .map((value) => String(value).toLowerCase());
    if (path && candidates.some((value) => value.includes(path) || path.includes(value))) {
      return post;
    }
  }

  for (const key of postKeys) {
    const post = state[key];
    if (post && getContent(post) && post.title) return post;
  }
  return null;
}

function getContent(post: any): any | null {
  if (!post || typeof post !== 'object') return null;
  const contentKey = Object.keys(post).find((key) => key.startsWith('content('));
  if (!contentKey) return null;
  return post[contentKey];
}

function apolloEntityFromHtml(html: string, pageUrl: string): { post: any; state: ApolloState } | null {
  const state = extractApolloState(html);
  if (!state) return null;
  const post = findPostEntity(state, pageUrl);
  if (!post) return null;
  return { post, state };
}

function isMediumEntityLocked(post: any): boolean {
  if (!post || typeof post !== 'object') return false;
  const lockedSource = String(post.lockedSource || '').toUpperCase();
  return Boolean(
    post.isLockedPreviewOnly ||
      post.isMarkedPaywallOnly ||
      post.isLocked ||
      (lockedSource && lockedSource !== 'LOCKED_POST_SOURCE_NONE') ||
      post.visibility === 'LOCKED'
  );
}

/**
 * Extracts Medium's structured post data from the page's embedded Apollo state.
 * Returns null when the page is not a Medium Apollo-rendered post. If Medium's
 * paywall flags are present, no body text is read and `isLocked` is true.
 */
export function extractMediumPostFromHtml(html: string, pageUrl: string): MediumExtractedPost | null {
  const entity = apolloEntityFromHtml(html, pageUrl);
  if (!entity) return null;

  const { post, state } = entity;
  const subtitle = String(
    post.extendedPreviewContent?.subtitle || post.previewContent?.subtitle || post.subtitle || ''
  ).trim();
  const tags = (Array.isArray(post.tags) ? post.tags : [])
    .map((ref: any) => {
      const tag = resolveRef(state, ref);
      return tag?.displayTitle || tag?.normalizedTagSlug || tag?.slug || tag?.name || '';
    })
    .filter(Boolean);

  const base: MediumPostEntity = {
    title: String(post.title || 'Untitled Post'),
    subtitle,
    tags,
    pubDate:
      toMsDate(post.latestPublishedAt) ||
      toMsDate(post.firstPublishedAt) ||
      normalizeDateString(post.latestPublishedAt) ||
      normalizeDateString(post.firstPublishedAt),
    canonicalUrl: String(post.canonicalUrl || post.mediumUrl || pageUrl),
    wordCount: Number(post.wordCount) || 0,
    markdown: '',
    images: [],
    locked: isMediumEntityLocked(post),
  };

  const content = resolveRef(state, getContent(post));
  base.locked = base.locked || isMediumEntityLocked(content);
  if (base.locked) {
    return buildExtractedPost(base, pageUrl);
  }

  const refs = Array.isArray(content?.bodyModel?.paragraphs) ? content.bodyModel.paragraphs : [];
  const paragraphs = refs
    .map((ref: any) => resolveRef(state, ref))
    .filter((paragraph: any) => paragraph && typeof paragraph === 'object');

  const bodyHtml = paragraphsToHtml(paragraphs, pageUrl, { title: base.title, subtitle });
  const converted = sanitizedHtmlToMarkdown(bodyHtml, pageUrl);
  base.markdown = converted.markdown;
  base.images = converted.images;
  if (!base.wordCount || base.wordCount <= 0) base.wordCount = countMarkdownWords(converted.markdown);

  return buildExtractedPost(base, pageUrl);
}

function legacyParagraphs(value: any): ApolloParagraph[] {
  const paragraphs = value?.content?.bodyModel?.paragraphs;
  if (!Array.isArray(paragraphs)) return [];

  const typeMap: Record<number, string> = {
    1: 'P',
    2: 'P',
    3: 'H3',
    4: 'IMG',
    6: 'BQ',
    8: 'PRE',
    9: 'ULI',
    10: 'OLI',
    13: 'H4',
  };

  return paragraphs
    .filter((paragraph: any) => paragraph && typeof paragraph === 'object')
    .map((paragraph: any) => ({
      ...paragraph,
      type: typeMap[Number(paragraph.type)] || String(paragraph.type || 'P'),
      markups: (Array.isArray(paragraph.markups) ? paragraph.markups : []).map((markup: any) => ({
        ...markup,
        type: normalizeMarkupType(markup.type),
      })),
    }));
}

/**
 * Legacy `?format=json` fallback for older Medium posts. Paywall flags are
 * checked before any paragraph is read; locked posts return no body text.
 */
export function extractMediumPostFromLegacyJson(raw: string, pageUrl: string): MediumExtractedPost | null {
  const cleaned = String(raw || '')
    .replace(/^\s*\]\)\}while\(1\);<\/x>/i, '')
    .trim();
  if (!cleaned.startsWith('{')) return null;

  let parsed: any;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }

  const value = parsed?.payload?.value;
  if (!value || typeof value !== 'object') return null;

  const locked =
    isMediumEntityLocked(value) || isMediumEntityLocked(value.content);

  const tags = (Array.isArray(value.virtuals?.tags) ? value.virtuals.tags : [])
    .map((tag: any) => tag?.displayTitle || tag?.name || tag?.slug || '')
    .filter(Boolean);

  const base: MediumPostEntity = {
    title: String(value.title || 'Untitled Post'),
    subtitle: String(value.virtuals?.subtitle || value.previewContent?.subtitle || '').trim(),
    tags,
    pubDate:
      toMsDate(value.latestPublishedAt) ||
      toMsDate(value.firstPublishedAt) ||
      normalizeDateString(value.latestPublishedAt) ||
      normalizeDateString(value.firstPublishedAt),
    canonicalUrl: String(value.canonicalUrl || value.webCanonicalUrl || value.mediumUrl || pageUrl),
    wordCount: Number(value.virtuals?.wordCount || value.wordCount) || 0,
    markdown: '',
    images: [],
    locked,
  };

  if (locked) {
    return buildExtractedPost(base, pageUrl);
  }

  const paragraphs = legacyParagraphs(value);
  const bodyHtml = paragraphsToHtml(paragraphs, pageUrl, {
    title: base.title,
    subtitle: base.subtitle,
  });
  const converted = sanitizedHtmlToMarkdown(bodyHtml, pageUrl);
  base.markdown = converted.markdown;
  base.images = converted.images;
  if (!base.wordCount || base.wordCount <= 0) base.wordCount = countMarkdownWords(converted.markdown);

  return buildExtractedPost(base, pageUrl);
}
