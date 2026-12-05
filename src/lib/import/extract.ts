import { parseHTML } from 'linkedom';
import { Readability } from '@mozilla/readability';
import { sanitizedHtmlToMarkdown } from './sanitize';

export interface ExtractedMetadata {
  title: string;
  description: string;
  pubDate: string;
  canonicalUrl: string;
  tags: string[];
  isArticle: boolean;
  hasStrongArticleMeta: boolean;
  isListingCollection: boolean;
  articleCount: number;
}

export interface ExtractedPost {
  title: string;
  description: string;
  pubDate: string;
  canonicalUrl: string;
  tags: string[];
  markdown: string;
  images: string[];
  wordCount: number;
  imageCount: number;
  excerpt: string;
}

export function normalizeDateString(raw: unknown): string {
  if (!raw) return '';
  const str = String(raw).trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    return d.toISOString().split('T')[0];
  }
  return '';
}

export function countMarkdownWords(md: string): number {
  const clean = md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]+`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*_~|-]/g, ' ')
    .trim();
  return clean ? clean.split(/\s+/).filter(Boolean).length : 0;
}

export function makeExcerpt(md: string, fallbackDesc = ''): string {
  if (fallbackDesc && fallbackDesc.trim().length > 10) {
    const clean = fallbackDesc.replace(/\s+/g, ' ').trim();
    return clean.length > 160 ? clean.slice(0, 157) + '...' : clean;
  }
  const paragraphs = md
    .replace(/```[\s\S]*?```/g, '')
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .replace(/^#+\s+.*$/gm, '')
        .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[*_`~>]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((p) => p.length > 15);
  if (paragraphs.length === 0) return '';
  const first = paragraphs[0];
  return first.length > 160 ? first.slice(0, 157) + '...' : first;
}

function collectJsonLdNodes(parsed: unknown): Array<Record<string, any>> {
  const out: Array<Record<string, any>> = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const obj = node as Record<string, any>;
    if (Array.isArray(obj['@graph'])) {
      visit(obj['@graph']);
    }
    out.push(obj);
  };
  visit(parsed);
  return out;
}

const ARTICLE_TYPES = new Set([
  'Article',
  'BlogPosting',
  'NewsArticle',
  'TechArticle',
  'ScholarlyArticle',
  'Report',
]);

const LISTING_TYPES = new Set(['Blog', 'CollectionPage', 'ItemList', 'WebSite', 'ProfilePage']);

/**
 * Extracts article metadata (title, pubDate, description, canonicalUrl, tags, JSON-LD Article flag)
 * from an HTML document.
 */
export function extractHtmlMetadata(html: string, pageUrl: string): ExtractedMetadata {
  const { document } = parseHTML(html);

  let ldTitle = '';
  let ldDesc = '';
  let ldDate = '';
  let ldUrl = '';
  let ldTags: string[] = [];
  let isArticle = false;
  let hasJsonLdArticle = false;
  let isListingCollection = false;

  for (const script of Array.from(document.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      const json = JSON.parse(script.textContent || '');
      for (const node of collectJsonLdNodes(json)) {
        const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
        if (types.some((t) => typeof t === 'string' && ARTICLE_TYPES.has(t))) {
          isArticle = true;
          hasJsonLdArticle = true;
          if (!ldTitle && (node.headline || node.name)) ldTitle = String(node.headline || node.name).trim();
          if (!ldDesc && node.description) ldDesc = String(node.description).trim();
          if (!ldDate && (node.datePublished || node.dateCreated)) {
            ldDate = normalizeDateString(node.datePublished || node.dateCreated);
          }
          if (!ldUrl) {
            if (typeof node.url === 'string') ldUrl = node.url;
            else if (typeof node.mainEntityOfPage === 'string') ldUrl = node.mainEntityOfPage;
            else if (node.mainEntityOfPage?.['@id']) ldUrl = String(node.mainEntityOfPage['@id']);
          }
          if (ldTags.length === 0 && node.keywords) {
            if (Array.isArray(node.keywords)) {
              ldTags = node.keywords.map((k: any) => String(k).trim()).filter(Boolean);
            } else if (typeof node.keywords === 'string') {
              ldTags = node.keywords.split(',').map((k: string) => k.trim()).filter(Boolean);
            }
          }
        } else if (types.some((t) => typeof t === 'string' && LISTING_TYPES.has(t))) {
          isListingCollection = true;
        }
      }
    } catch {}
  }

  const getMeta = (sel: string): string =>
    document.querySelector(sel)?.getAttribute('content')?.trim() || '';

  const ogType = getMeta('meta[property="og:type"]');
  const isOgArticle = ogType.toLowerCase() === 'article';
  if (isOgArticle) isArticle = true;

  const ogTitle = getMeta('meta[property="og:title"]') || getMeta('meta[name="twitter:title"]');
  const h1 = document.querySelector('article h1, main h1, h1')?.textContent?.trim() || '';
  const docTitle = document.querySelector('title')?.textContent?.trim() || '';
  const title = ldTitle || ogTitle || h1 || docTitle || 'Untitled Post';

  const description =
    ldDesc ||
    getMeta('meta[name="description"]') ||
    getMeta('meta[property="og:description"]') ||
    '';

  const metaDate =
    normalizeDateString(getMeta('meta[property="article:published_time"]')) ||
    normalizeDateString(getMeta('meta[name="pubdate"]')) ||
    normalizeDateString(getMeta('meta[name="date"]')) ||
    normalizeDateString(document.querySelector('time[datetime]')?.getAttribute('datetime'));
  const pubDate = ldDate || metaDate || new Date().toISOString().split('T')[0];

  const canonicalHref =
    document.querySelector('link[rel="canonical"]')?.getAttribute('href')?.trim() ||
    ldUrl ||
    pageUrl;
  let canonicalUrl = pageUrl;
  try {
    canonicalUrl = new URL(canonicalHref, pageUrl).toString();
  } catch {}

  const metaTags = Array.from(document.querySelectorAll('meta[property="article:tag"]'))
    .map((m) => m.getAttribute('content')?.trim() || '')
    .filter(Boolean);
  const tags = Array.from(new Set([...ldTags, ...metaTags])).slice(0, 10);

  const articleCount = document.querySelectorAll('article').length;
  if (articleCount > 0) {
    isArticle = true;
  }
  if (articleCount >= 2 && !hasJsonLdArticle && !isOgArticle) {
    isListingCollection = true;
  }

  const hasStrongArticleMeta =
    hasJsonLdArticle || isOgArticle || (articleCount === 1 && !isListingCollection);

  return {
    title,
    description,
    pubDate,
    canonicalUrl,
    tags,
    isArticle,
    hasStrongArticleMeta,
    isListingCollection,
    articleCount,
  };
}

/**
 * Extracts main article content from a full HTML page using @mozilla/readability
 * (falling back to <article> or <main>) and converts to sanitized Markdown.
 */
export function extractFromHtmlPage(html: string, pageUrl: string): ExtractedPost {
  const meta = extractHtmlMetadata(html, pageUrl);
  const { document } = parseHTML(html);

  // Set document URI hint if supported, else rely on baseUrl during sanitization
  let contentHtml = '';
  let readabilityTitle = '';
  let readabilityExcerpt = '';

  try {
    const reader = new Readability(document as unknown as Document);
    const article = reader.parse();
    if (article && article.content) {
      contentHtml = article.content;
      readabilityTitle = (article.title || '').trim();
      readabilityExcerpt = (article.excerpt || '').trim();
    }
  } catch {}

  if (!contentHtml) {
    const fallbackEl =
      document.querySelector('article') ||
      document.querySelector('main') ||
      document.querySelector('[role="main"]') ||
      document.body;
    contentHtml = fallbackEl?.innerHTML || '';
  }

  const { markdown, images } = sanitizedHtmlToMarkdown(contentHtml, pageUrl);
  const title = meta.title && meta.title !== 'Untitled Post' ? meta.title : readabilityTitle || 'Untitled Post';
  const excerpt = makeExcerpt(markdown, meta.description || readabilityExcerpt);
  const description = excerpt || meta.description || `Imported article: ${title}`;
  const wordCount = countMarkdownWords(markdown);

  return {
    title,
    description,
    pubDate: meta.pubDate,
    canonicalUrl: meta.canonicalUrl,
    tags: meta.tags,
    markdown,
    images,
    wordCount,
    imageCount: images.length,
    excerpt,
  };
}

/**
 * Converts already-extracted feed `content:encoded` or Atom `<content>` HTML into Markdown.
 */
export function extractFromFeedHtml(
  html: string,
  meta: {
    title: string;
    pubDate?: string;
    canonicalUrl: string;
    tags?: string[];
    description?: string;
  }
): ExtractedPost {
  const { markdown, images } = sanitizedHtmlToMarkdown(html, meta.canonicalUrl);
  const wordCount = countMarkdownWords(markdown);
  const excerpt = makeExcerpt(markdown, meta.description || '');
  return {
    title: meta.title || 'Untitled Post',
    description: excerpt || meta.description || `Imported article: ${meta.title}`,
    pubDate: normalizeDateString(meta.pubDate) || new Date().toISOString().split('T')[0],
    canonicalUrl: meta.canonicalUrl,
    tags: meta.tags || [],
    markdown,
    images,
    wordCount,
    imageCount: images.length,
    excerpt,
  };
}
