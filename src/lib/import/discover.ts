import crypto from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { parseHTML } from 'linkedom';
import {
  BROWSER_PAGE_HEADERS,
  BROWSER_USER_AGENT,
  MAX_SAVED_HTML_BYTES,
  detectBlockedResponse,
  fetchRobotsPolicy,
  isAllowedByRobots,
  normalizeImportUrl,
  safeFetch,
  type SafeFetchOptions,
} from './ssrf';
import {
  extractFromFeedHtml,
  extractFromHtmlPage,
  extractHtmlMetadata,
  makeExcerpt,
  normalizeDateString,
  type ExtractedPost,
} from './extract';
import { extractMediumPostFromHtml, extractMediumPostFromLegacyJson } from './medium';
import { parseMediumExportZip } from './zip';
import { detectTitleSeriesSignal, suggestSeries } from './series-suggest';
import { slugifyTitle } from './slug';
import type { DiscoverEvent, DiscoveredPost, ImportSourceKind } from './types';

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseTagValue: false,
});

function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function textOf(node: any): string {
  if (node === undefined || node === null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node).trim();
  if (typeof node === 'object') {
    if (typeof node['#text'] === 'string' || typeof node['#text'] === 'number') {
      return String(node['#text']).trim();
    }
    if (typeof node.__cdata === 'string') return node.__cdata.trim();
  }
  return '';
}

function makePostId(urlOrKey: string): string {
  return 'p_' + crypto.createHash('sha1').update(urlOrKey).digest('hex').slice(0, 12);
}

export interface MediumTarget {
  isMedium: boolean;
  kind?: 'feed' | 'profile' | 'single-post';
  feedUrl?: string;
  postUrl?: string;
  label?: string;
}

const MEDIUM_PROFILE_SUBPATHS = new Set(['about', 'followers', 'following', 'lists', 'latest', 'archive']);
const MEDIUM_NON_PUB_ROOTS = new Set(['tag', 'tags', 'm', 'search', 'plans', 'about', 'me', 'new-story']);

/**
 * Detects whether a URL targets Medium and distinguishes:
 * - explicit feed URL (`kind: 'feed'`)
 * - profile or publication root (`kind: 'profile'`) -> fetches latest ~10 from RSS
 * - single Medium post URL (`kind: 'single-post'`) -> extracts only that single post
 */
export function resolveMediumTarget(rawUrl: string): MediumTarget {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return { isMedium: false };
  }
  const host = u.hostname.toLowerCase();
  const segments = u.pathname.split('/').filter(Boolean);

  if (host === 'medium.com' || host === 'www.medium.com') {
    if (segments[0] === 'feed') {
      return { isMedium: true, kind: 'feed', feedUrl: u.toString(), label: u.pathname };
    }
    if (segments[0] === 'p' && segments[1]) {
      return {
        isMedium: true,
        kind: 'single-post',
        postUrl: `${u.origin}${u.pathname}`,
        label: `medium.com/p/${segments[1]}`,
      };
    }
    if (segments[0] && segments[0].startsWith('@')) {
      const feedUrl = `https://medium.com/feed/${segments[0]}`;
      if (segments.length === 1 || MEDIUM_PROFILE_SUBPATHS.has(segments[1].toLowerCase())) {
        return { isMedium: true, kind: 'profile', feedUrl, label: `medium.com/${segments[0]}` };
      }
      return {
        isMedium: true,
        kind: 'single-post',
        feedUrl,
        postUrl: `${u.origin}${u.pathname}`,
        label: `medium.com/${segments[0]}/${segments[1]}`,
      };
    }
    if (segments[0] && !MEDIUM_NON_PUB_ROOTS.has(segments[0].toLowerCase())) {
      const feedUrl = `https://medium.com/feed/${segments[0]}`;
      if (segments.length === 1 || MEDIUM_PROFILE_SUBPATHS.has(segments[1].toLowerCase())) {
        return { isMedium: true, kind: 'profile', feedUrl, label: `medium.com/${segments[0]}` };
      }
      return {
        isMedium: true,
        kind: 'single-post',
        feedUrl,
        postUrl: `${u.origin}${u.pathname}`,
        label: `medium.com/${segments[0]}/${segments[1]}`,
      };
    }
    return { isMedium: true, kind: 'profile', feedUrl: 'https://medium.com/feed', label: 'medium.com' };
  }

  if (host.endsWith('.medium.com') && host !== 'medium.com') {
    const sub = host.slice(0, -'.medium.com'.length);
    if (sub && sub !== 'www' && sub !== 'cdn-images-1' && sub !== 'miro') {
      const feedUrl = `https://${host}/feed`;
      if (segments[0] === 'feed') {
        return { isMedium: true, kind: 'feed', feedUrl: u.toString(), label: host };
      }
      if (segments.length === 0 || MEDIUM_PROFILE_SUBPATHS.has(segments[0].toLowerCase())) {
        return { isMedium: true, kind: 'profile', feedUrl, label: host };
      }
      if (!MEDIUM_NON_PUB_ROOTS.has(segments[0].toLowerCase())) {
        return {
          isMedium: true,
          kind: 'single-post',
          feedUrl,
          postUrl: `${u.origin}${u.pathname}`,
          label: `${host}/${segments[0]}`,
        };
      }
      return { isMedium: true, kind: 'profile', feedUrl, label: host };
    }
  }

  return { isMedium: false };
}

/**
 * Backward-compatible helper returning Medium feed resolution.
 */
export function resolveMediumFeedUrl(rawUrl: string): { isMedium: boolean; feedUrl?: string; label?: string } {
  const t = resolveMediumTarget(rawUrl);
  return { isMedium: t.isMedium, feedUrl: t.feedUrl, label: t.label };
}

function extractMediumHexId(pathname: string): string | null {
  const clean = pathname.replace(/\/+$/, '');
  const pMatch = clean.match(/\/p\/([0-9a-f]{8,16})$/i);
  if (pMatch) return pMatch[1].toLowerCase();
  const slugMatch = clean.match(/-([0-9a-f]{8,16})$/i);
  if (slugMatch) return slugMatch[1].toLowerCase();
  return null;
}

function cleanTrackingQuery(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (u.searchParams.has('source') && /^rss-/i.test(u.searchParams.get('source') || '')) {
      u.searchParams.delete('source');
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

export function matchMediumPostInFeed(posts: DiscoveredPost[], targetUrl: string): DiscoveredPost | null {
  let targetParsed: URL;
  try {
    targetParsed = new URL(targetUrl);
  } catch {
    return null;
  }
  const targetPath = targetParsed.pathname.replace(/\/+$/, '').toLowerCase();
  const targetSlug = targetPath.split('/').filter(Boolean).pop() || '';
  const targetHexId = extractMediumHexId(targetPath);

  for (const post of posts) {
    try {
      const pUrl = new URL(post.canonicalUrl);
      const pPath = pUrl.pathname.replace(/\/+$/, '').toLowerCase();
      const pSlug = pPath.split('/').filter(Boolean).pop() || '';
      const pHexId = extractMediumHexId(pPath);

      if (pPath === targetPath || (targetHexId && pHexId === targetHexId) || (targetSlug && pSlug === targetSlug)) {
        return {
          ...post,
          canonicalUrl: cleanTrackingQuery(post.canonicalUrl) || targetUrl,
        };
      }
    } catch {}
  }
  return null;
}

export interface ParsedFeedResult {
  kind: 'rss' | 'atom' | 'sitemap' | 'sitemapindex' | 'unknown';
  posts: DiscoveredPost[];
  nextFeedUrl?: string;
  sitemapUrls?: string[];
  pageUrls?: string[];
}

/**
 * Parses an RSS, Atom, Sitemap, or SitemapIndex XML document.
 */
export function parseFeedOrSitemapXml(xmlText: string, sourceUrl: string): ParsedFeedResult {
  const parsed = xmlParser.parse(xmlText);

  if (parsed?.sitemapindex) {
    const sitemaps = toArray(parsed.sitemapindex.sitemap)
      .map((s: any) => textOf(s?.loc))
      .filter(Boolean);
    return { kind: 'sitemapindex', posts: [], sitemapUrls: sitemaps };
  }

  if (parsed?.urlset) {
    const urls = toArray(parsed.urlset.url)
      .map((u: any) => textOf(u?.loc))
      .filter(Boolean);
    return { kind: 'sitemap', posts: [], pageUrls: urls };
  }

  // RSS 2.0 or RDF
  const channel = parsed?.rss?.channel || parsed?.['rdf:RDF']?.channel;
  const rssItems = toArray(parsed?.rss?.channel?.item || parsed?.['rdf:RDF']?.item);
  if (channel || rssItems.length > 0) {
    let nextFeedUrl: string | undefined;
    for (const link of toArray(channel?.['atom:link'] || channel?.link)) {
      if (link && typeof link === 'object' && link['@_rel'] === 'next' && link['@_href']) {
        try {
          nextFeedUrl = new URL(String(link['@_href']), sourceUrl).toString();
        } catch {}
      }
    }

    const posts: DiscoveredPost[] = [];
    for (const item of rssItems) {
      const title = textOf(item?.title) || 'Untitled Post';
      let link = textOf(item?.link) || textOf(item?.guid);
      try {
        if (link) link = new URL(link, sourceUrl).toString();
      } catch {}
      if (!link) continue;

      const pubDate =
        normalizeDateString(textOf(item?.pubDate) || textOf(item?.['dc:date'])) ||
        new Date().toISOString().split('T')[0];

      const categories = toArray(item?.category)
        .map((c: any) => textOf(c))
        .filter(Boolean)
        .slice(0, 10);

      const contentEncoded = textOf(item?.['content:encoded']) || textOf(item?.content);
      const descRaw = textOf(item?.description);

      let post: DiscoveredPost;
      if (contentEncoded && contentEncoded.length > 20) {
        const extracted = extractFromFeedHtml(contentEncoded, {
          title,
          pubDate,
          canonicalUrl: link,
          tags: categories,
          description: descRaw ? makeExcerpt(descRaw.replace(/<[^>]*>/g, ' ')) : '',
        });
        post = {
          id: makePostId(link),
          title: extracted.title,
          pubDate: extracted.pubDate,
          canonicalUrl: extracted.canonicalUrl,
          importedFrom: sourceUrl,
          excerpt: extracted.excerpt,
          tags: extracted.tags,
          wordCount: extracted.wordCount,
          imageCount: extracted.imageCount,
          cachedHtml: contentEncoded,
          cachedMarkdown: extracted.markdown,
          images: extracted.images,
          suggestedFilename: `${slugifyTitle(extracted.title)}.md`,
        };
      } else {
        const plainDesc = descRaw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        const sig = detectTitleSeriesSignal(title);
        post = {
          id: makePostId(link),
          title,
          pubDate,
          canonicalUrl: link,
          importedFrom: sourceUrl,
          excerpt: makeExcerpt(plainDesc, plainDesc),
          tags: categories,
          wordCount: plainDesc ? plainDesc.split(/\s+/).length : 0,
          imageCount: 0,
          seriesHint: sig ? { name: sig.seriesName, part: sig.part, reason: sig.reason } : null,
          suggestedFilename: `${slugifyTitle(title)}.md`,
        };
      }

      const sig = detectTitleSeriesSignal(post.title);
      if (sig && !post.seriesHint) {
        post.seriesHint = { name: sig.seriesName, part: sig.part, reason: sig.reason };
      }
      posts.push(post);
    }

    return { kind: 'rss', posts, nextFeedUrl };
  }

  // Atom
  if (parsed?.feed) {
    const feed = parsed.feed;
    let nextFeedUrl: string | undefined;
    for (const l of toArray(feed.link)) {
      if (l && typeof l === 'object' && l['@_rel'] === 'next' && l['@_href']) {
        try {
          nextFeedUrl = new URL(String(l['@_href']), sourceUrl).toString();
        } catch {}
      }
    }

    const entries = toArray(feed.entry);
    const posts: DiscoveredPost[] = [];
    for (const entry of entries) {
      const title = textOf(entry?.title) || 'Untitled Post';
      const links = toArray(entry?.link);
      const altLink =
        links.find((l: any) => !l['@_rel'] || l['@_rel'] === 'alternate')?.['@_href'] ||
        links[0]?.['@_href'] ||
        textOf(entry?.id);
      let link = String(altLink || '').trim();
      try {
        if (link) link = new URL(link, sourceUrl).toString();
      } catch {}
      if (!link) continue;

      const pubDate =
        normalizeDateString(textOf(entry?.published) || textOf(entry?.updated)) ||
        new Date().toISOString().split('T')[0];

      const categories = toArray(entry?.category)
        .map((c: any) => String(c?.['@_term'] || textOf(c) || '').trim())
        .filter(Boolean)
        .slice(0, 10);

      const contentHtml = textOf(entry?.content);
      const summaryRaw = textOf(entry?.summary);

      let post: DiscoveredPost;
      if (contentHtml && contentHtml.length > 20) {
        const extracted = extractFromFeedHtml(contentHtml, {
          title,
          pubDate,
          canonicalUrl: link,
          tags: categories,
          description: summaryRaw ? makeExcerpt(summaryRaw.replace(/<[^>]*>/g, ' ')) : '',
        });
        post = {
          id: makePostId(link),
          title: extracted.title,
          pubDate: extracted.pubDate,
          canonicalUrl: extracted.canonicalUrl,
          importedFrom: sourceUrl,
          excerpt: extracted.excerpt,
          tags: extracted.tags,
          wordCount: extracted.wordCount,
          imageCount: extracted.imageCount,
          cachedHtml: contentHtml,
          cachedMarkdown: extracted.markdown,
          images: extracted.images,
          suggestedFilename: `${slugifyTitle(extracted.title)}.md`,
        };
      } else {
        const plainDesc = summaryRaw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        post = {
          id: makePostId(link),
          title,
          pubDate,
          canonicalUrl: link,
          importedFrom: sourceUrl,
          excerpt: makeExcerpt(plainDesc, plainDesc),
          tags: categories,
          wordCount: plainDesc ? plainDesc.split(/\s+/).length : 0,
          imageCount: 0,
          suggestedFilename: `${slugifyTitle(title)}.md`,
        };
      }

      const sig = detectTitleSeriesSignal(post.title);
      if (sig) {
        post.seriesHint = { name: sig.seriesName, part: sig.part, reason: sig.reason };
      }
      posts.push(post);
    }
    return { kind: 'atom', posts, nextFeedUrl };
  }

  return { kind: 'unknown', posts: [] };
}

export function looksLikePostUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    const p = u.pathname.toLowerCase();
    if (/\.(xml|json|png|jpg|jpeg|gif|webp|svg|css|js|pdf|zip)$/i.test(p)) return false;
    if (/^\/(tag|tags|category|categories|author|authors|about|contact|search|page|wp-content|wp-json)\b/i.test(p)) {
      return false;
    }
    if (p === '/' || p === '') return false;
    if (/\/\d{4}\/\d{2}\//.test(p)) return true;
    if (/\/(blog|posts|post|p|articles|article|writing|notes|essays|stories)\/[^/]+/.test(p)) return true;
    return false;
  } catch {
    return false;
  }
}

export function isListingPath(urlStr: string): boolean {
  try {
    const p = new URL(urlStr).pathname.toLowerCase().replace(/\/+$/, '');
    if (p === '') return true;
    if (
      /^\/(blog|posts|post|articles|article|writing|notes|essays|stories|archive|all|latest|feed|journal)$/i.test(
        p
      )
    ) {
      return true;
    }
    if (
      /^\/(@[^/]+|u\/[^/]+|author\/[^/]+|authors\/[^/]+|tag\/[^/]+|tags\/[^/]+|category\/[^/]+|categories\/[^/]+|page\/\d+)$/i.test(
        p
      )
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * True only when the typed URL itself is a single article, rather than a feed,
 * sitemap, profile, or listing page. The browser-style User-Agent is allowed
 * for this case only, and only after the rights checkbox is confirmed.
 */
export function isSingleArticleUrl(rawUrl: string): boolean {
  const medium = resolveMediumTarget(rawUrl);
  if (medium.isMedium) return medium.kind === 'single-post';
  try {
    const p = new URL(rawUrl).pathname.toLowerCase();
    if (
      /\.(xml|rss|atom|json)$/i.test(p) ||
      /sitemap/i.test(p) ||
      /\/(feed|rss|atom)\/?$/i.test(p)
    ) {
      return false;
    }
    if (isListingPath(rawUrl)) return false;
    return looksLikePostUrl(rawUrl);
  } catch {
    return false;
  }
}

function blockedMessage(label: string, reason: string, rightsMissing: boolean): string {
  if (rightsMissing) {
    return `${label} blocked the request (${reason}). Tick "I wrote these posts, or I have the right to republish them", or use [ Medium export ZIP ] / [ Saved page HTML ] above.`;
  }
  return `${label} blocked the request (${reason}) and Pomegranate stopped instead of retrying around the challenge. Use [ Medium export ZIP ] or [ Saved page HTML ] above, then try again.`;
}

function lockedMessage(label: string): string {
  return `${label} is marked member-only or paywalled. Pomegranate will not extract locked text. Use your Medium export ZIP, or save the page yourself only if you have the right to republish it.`;
}

function savedHtmlTooLarge(bytes: number): string {
  return `Saved HTML is ${(bytes / (1024 * 1024)).toFixed(1)} MB; the limit is ${(MAX_SAVED_HTML_BYTES / (1024 * 1024)).toFixed(0)} MB.`;
}

function discoveredPostFromExtracted(extracted: ExtractedPost, importedFrom: string): DiscoveredPost {
  return {
    id: makePostId(extracted.canonicalUrl || importedFrom),
    title: extracted.title,
    pubDate: extracted.pubDate,
    canonicalUrl: extracted.canonicalUrl || importedFrom,
    importedFrom,
    excerpt: extracted.excerpt,
    tags: extracted.tags,
    wordCount: extracted.wordCount,
    imageCount: extracted.imageCount,
    cachedMarkdown: extracted.markdown,
    images: extracted.images,
    suggestedFilename: `${slugifyTitle(extracted.title)}.md`,
  };
}

function extractBestFromHtml(
  html: string,
  url: string
): { extracted: ExtractedPost | null; locked: boolean } {
  const medium = extractMediumPostFromHtml(html, url);
  if (medium?.isLocked) return { extracted: null, locked: true };
  if (medium && medium.post.wordCount >= 15 && medium.post.markdown.trim()) {
    return { extracted: medium.post, locked: false };
  }
  return { extracted: extractFromHtmlPage(html, url), locked: false };
}

export function discoverFeedLinksFromHtml(html: string, baseUrl: string): string[] {
  const { document } = parseHTML(html);
  const found: string[] = [];
  for (const link of Array.from(document.querySelectorAll('link[rel~="alternate"]'))) {
    const type = (link.getAttribute('type') || '').toLowerCase();
    const href = link.getAttribute('href')?.trim();
    if (!href) continue;
    if (type.includes('rss+xml') || type.includes('atom+xml') || type.includes('application/xml') || type.includes('text/xml')) {
      try {
        found.push(new URL(href, baseUrl).toString());
      } catch {}
    }
  }
  return Array.from(new Set(found));
}

export interface DiscoverOptions {
  url?: string;
  zipBuffer?: Buffer;
  zipFilename?: string;
  /** A browser-saved .html file, or pasted HTML, for manual fallback. */
  html?: string;
  savedHtmlFilename?: string;
  /** Required before a browser-style single-article fetch or saved-HTML import. */
  rightsConfirmed?: boolean;
  emit: (event: DiscoverEvent) => void;
  signal?: AbortSignal;
  fetchOptions?: SafeFetchOptions;
  maxPosts?: number;
}

/**
 * Runs the 5-step discovery pipeline and streams NDJSON-friendly DiscoverEvents.
 */
export async function discoverImportSource(options: DiscoverOptions): Promise<{
  posts: DiscoveredPost[];
  suggestions: ReturnType<typeof suggestSeries>;
}> {
  const { emit, signal, fetchOptions = {}, maxPosts = 500 } = options;
  const collected: DiscoveredPost[] = [];
  const seenCanon = new Set<string>();

  const pushPost = (p: DiscoveredPost) => {
    if (collected.length >= maxPosts) return;
    const key = (p.canonicalUrl || p.id).toLowerCase();
    if (seenCanon.has(key)) return;
    seenCanon.add(key);
    collected.push(p);
    emit({ type: 'post', post: p });
    emit({ type: 'progress', discovered: collected.length });
  };

  const emitSource = (source: ImportSourceKind, label: string, url?: string, zipSessionId?: string) => {
    emit({ type: 'source', source, label, url, zipSessionId });
  };

  // 2. Medium export ZIP
  if (options.zipBuffer) {
    const archive = parseMediumExportZip(options.zipBuffer);
    emitSource('zip', options.zipFilename || 'medium-export.zip', undefined, archive.sessionId);
    if (archive.skippedDrafts > 0) {
      emit({
        type: 'warning',
        message: `Skipped ${archive.skippedDrafts} draft file(s) from the Medium export ZIP.`,
      });
    }
    if (archive.posts.length === 0) {
      emit({
        type: 'warning',
        message: 'No published posts found under posts/*.html in this ZIP archive.',
      });
    }
    for (const post of archive.posts) {
      if (signal?.aborted) break;
      const sig = detectTitleSeriesSignal(post.title);
      if (sig && !post.seriesHint) {
        post.seriesHint = { name: sig.seriesName, part: sig.part, reason: sig.reason };
      }
      pushPost(post);
    }
    const suggestions = suggestSeries(collected);
    emit({ type: 'done', total: collected.length, suggestions });
    return { posts: collected, suggestions };
  }

  // 2.5 Saved page HTML fallback (browser-saved .html or pasted HTML)
  if (options.html !== undefined) {
    const savedHtml = options.html;
    const bytes = Buffer.byteLength(savedHtml, 'utf8');
    if (bytes > MAX_SAVED_HTML_BYTES) {
      throw new Error(savedHtmlTooLarge(bytes));
    }
    if (!options.rightsConfirmed) {
      throw new Error(
        'Rights confirmation is required before importing a saved page. Tick the rights checkbox and try again.'
      );
    }

    const filename = options.savedHtmlFilename || 'saved-page.html';
    let hintedUrl = '';
    if (options.url) {
      try {
        hintedUrl = normalizeImportUrl(options.url);
      } catch {}
    }
    emitSource('saved-html', filename, hintedUrl || undefined);

    let baseUrl = hintedUrl;
    if (!baseUrl) {
      const meta = extractHtmlMetadata(savedHtml, 'https://saved-html.local/');
      baseUrl =
        meta.canonicalUrl && !/saved-html\.local/i.test(meta.canonicalUrl)
          ? meta.canonicalUrl
          : 'https://saved-html.local/';
    }

    const best = extractBestFromHtml(savedHtml, baseUrl);
    if (best.locked) {
      emit({ type: 'warning', message: lockedMessage(filename) });
      emit({ type: 'done', total: 0, suggestions: [] });
      return { posts: [], suggestions: [] };
    }
    if (best.extracted && best.extracted.wordCount >= 15) {
      const sig = detectTitleSeriesSignal(best.extracted.title);
      const post = discoveredPostFromExtracted(best.extracted, hintedUrl || filename);
      if (sig) post.seriesHint = { name: sig.seriesName, part: sig.part, reason: sig.reason };
      pushPost(post);
      const suggestions = suggestSeries(collected);
      emit({ type: 'done', total: collected.length, suggestions });
      return { posts: collected, suggestions };
    }

    emit({
      type: 'warning',
      message:
        'This saved HTML did not contain a readable article body. Save the page again after it finishes loading, include the original URL in the link field so relative links resolve, or use your Medium export ZIP.',
    });
    emit({ type: 'done', total: 0, suggestions: [] });
    return { posts: [], suggestions: [] };
  }

  const normalizedUrl = normalizeImportUrl(options.url || '');
  const fetchOpts: SafeFetchOptions = { ...fetchOptions, signal };
  const rightsConfirmed = options.rightsConfirmed === true;
  const singleArticleInput = isSingleArticleUrl(normalizedUrl);
  const singleArticleFetchOpts: SafeFetchOptions = {
    ...fetchOpts,
    userAgent: BROWSER_USER_AGENT,
    headers: { ...BROWSER_PAGE_HEADERS, ...(fetchOptions.headers || {}) },
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  };

  // 1. Medium URL handling: single post vs profile/publication feed
  const medium = resolveMediumTarget(normalizedUrl);
  if (medium.isMedium) {
    if (medium.kind === 'single-post' && medium.postUrl) {
      emitSource('page', medium.label || 'Medium post', medium.postUrl);

      // Prefer the author/publication RSS feed first (clean content:encoded, avoids Medium HTML blocks)
      if (medium.feedUrl) {
        try {
          const feedAllowed = await isAllowedByRobots(medium.feedUrl, fetchOpts);
          if (feedAllowed) {
            const feedRes = await safeFetch(medium.feedUrl, fetchOpts);
            if (feedRes.status >= 200 && feedRes.status < 300) {
              const parsed = parseFeedOrSitemapXml(feedRes.body.toString('utf-8'), feedRes.url);
              const matched = matchMediumPostInFeed(parsed.posts, medium.postUrl);
              if (matched) {
                pushPost(matched);
                const suggestions = suggestSeries(collected);
                emit({ type: 'done', total: collected.length, suggestions });
                return { posts: collected, suggestions };
              }
            }
          }
        } catch {}
      }

      const mediumPageAllowed = await isAllowedByRobots(medium.postUrl, fetchOpts);
      if (!mediumPageAllowed) {
        emit({
          type: 'warning',
          message: `Medium's robots.txt disallows Pomegranate from fetching this article directly. Use [ Medium export ZIP ] or [ Saved page HTML ] above.`,
        });
        emit({ type: 'done', total: 0, suggestions: [] });
        return { posts: [], suggestions: [] };
      }

      if (!rightsConfirmed) {
        emit({
          type: 'warning',
          message:
            'This is a single Medium article. Tick the rights checkbox ("I wrote these posts, or I have the right to republish them") to allow a direct request for this article, or use [ Medium export ZIP ] / [ Saved page HTML ] above.',
        });
        emit({ type: 'done', total: 0, suggestions: [] });
        return { posts: [], suggestions: [] };
      }

      // Fallback for older Medium posts not in the latest-10 RSS feed or /p/<id> links:
      // fetch only that single post URL, with the browser-style UA the author's rights
      // confirmation unlocks. If it is still challenged, stop: do not retry or evade.
      try {
        const postRes = await safeFetch(medium.postUrl, singleArticleFetchOpts);
        const pageBody = postRes.body.toString('utf-8');
        const blocked = detectBlockedResponse(postRes.status, pageBody, postRes.headers);
        if (blocked) {
          emit({
            type: 'warning',
            message: blockedMessage('Medium', blocked.reason, false),
          });
          emit({ type: 'done', total: 0, suggestions: [] });
          return { posts: [], suggestions: [] };
        }
        if (postRes.status < 200 || postRes.status >= 300) {
          emit({
            type: 'warning',
            message: `Medium returned HTTP ${postRes.status}. Use [ Medium export ZIP ] or [ Saved page HTML ] above.`,
          });
          emit({ type: 'done', total: 0, suggestions: [] });
          return { posts: [], suggestions: [] };
        }

        const apollo = extractMediumPostFromHtml(pageBody, postRes.url);
        if (apollo?.isLocked) {
          emit({ type: 'warning', message: lockedMessage('This Medium post') });
          emit({ type: 'done', total: 0, suggestions: [] });
          return { posts: [], suggestions: [] };
        }
        if (apollo && apollo.post.wordCount >= 15 && apollo.post.markdown.trim()) {
          const sig = detectTitleSeriesSignal(apollo.post.title);
          const post = discoveredPostFromExtracted(apollo.post, medium.postUrl);
          if (sig) post.seriesHint = { name: sig.seriesName, part: sig.part, reason: sig.reason };
          pushPost(post);
          const suggestions = suggestSeries(collected);
          emit({ type: 'done', total: collected.length, suggestions });
          return { posts: collected, suggestions };
        }

        // Legacy JSON is a fallback only for a page that already returned 200.
        // Never use it when Medium marks the post locked.
        let legacy: ReturnType<typeof extractMediumPostFromLegacyJson> = null;
        try {
          const legacyUrl = new URL(postRes.url);
          legacyUrl.searchParams.set('format', 'json');
          const legacyRes = await safeFetch(legacyUrl.toString(), {
            ...singleArticleFetchOpts,
            accept: 'application/json,text/plain,*/*;q=0.8',
          });
          const legacyBody = legacyRes.body.toString('utf-8');
          if (
            legacyRes.status >= 200 &&
            legacyRes.status < 300 &&
            !detectBlockedResponse(legacyRes.status, legacyBody, legacyRes.headers)
          ) {
            legacy = extractMediumPostFromLegacyJson(legacyBody, postRes.url);
          }
        } catch {}

        if (legacy?.isLocked) {
          emit({ type: 'warning', message: lockedMessage('This Medium post') });
          emit({ type: 'done', total: 0, suggestions: [] });
          return { posts: [], suggestions: [] };
        }
        if (legacy && legacy.post.wordCount >= 15 && legacy.post.markdown.trim()) {
          const sig = detectTitleSeriesSignal(legacy.post.title);
          const post = discoveredPostFromExtracted(legacy.post, medium.postUrl);
          if (sig) post.seriesHint = { name: sig.seriesName, part: sig.part, reason: sig.reason };
          pushPost(post);
          const suggestions = suggestSeries(collected);
          emit({ type: 'done', total: collected.length, suggestions });
          return { posts: collected, suggestions };
        }

        const readable = extractBestFromHtml(pageBody, postRes.url);
        if (readable.locked) {
          emit({ type: 'warning', message: lockedMessage('This Medium post') });
          emit({ type: 'done', total: 0, suggestions: [] });
          return { posts: [], suggestions: [] };
        }
        if (readable.extracted && readable.extracted.wordCount >= 15) {
          const sig = detectTitleSeriesSignal(readable.extracted.title);
          const post = discoveredPostFromExtracted(readable.extracted, medium.postUrl);
          if (sig) post.seriesHint = { name: sig.seriesName, part: sig.part, reason: sig.reason };
          pushPost(post);
          const suggestions = suggestSeries(collected);
          emit({ type: 'done', total: collected.length, suggestions });
          return { posts: collected, suggestions };
        }

        emit({
          type: 'warning',
          message:
            'Medium returned the page, but Pomegranate could not find readable article text. Use [ Medium export ZIP ] or [ Saved page HTML ] above.',
        });
      } catch (err: any) {
        emit({
          type: 'warning',
          message: `${err?.message || 'Medium request failed'}. Use [ Medium export ZIP ] or [ Saved page HTML ] above.`,
        });
      }

      emit({ type: 'done', total: 0, suggestions: [] });
      return { posts: [], suggestions: [] };
    }

    if (medium.feedUrl) {
      const feedAllowed = await isAllowedByRobots(medium.feedUrl, fetchOpts);
      if (!feedAllowed) {
        throw new Error(`Blocked by robots.txt for ${medium.feedUrl}`);
      }
      emitSource('medium-feed', medium.label || 'Medium', medium.feedUrl);
      if (medium.kind === 'profile') {
        emit({
          type: 'warning',
          message:
            'Medium only shares the latest 10 posts of a profile publicly. For your full archive, request "Download your information" in Medium settings and use [ Medium export ZIP ]. Posts found here can still be imported now.',
        });
      }
      const res = await safeFetch(medium.feedUrl, fetchOpts);
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Medium feed returned HTTP ${res.status}`);
      }
      const parsed = parseFeedOrSitemapXml(res.body.toString('utf-8'), res.url);
      for (const post of parsed.posts) {
        if (signal?.aborted) break;
        pushPost({ ...post, canonicalUrl: cleanTrackingQuery(post.canonicalUrl) });
      }
      const suggestions = suggestSeries(collected);
      emit({ type: 'done', total: collected.length, suggestions });
      return { posts: collected, suggestions };
    }
  }

  // Helper to consume an RSS/Atom feed with pagination
  const consumeFeed = async (feedUrl: string, kindLabel: ImportSourceKind) => {
    let nextUrl: string | undefined = feedUrl;
    const visitedFeeds = new Set<string>();
    let page = 0;

    while (nextUrl && !visitedFeeds.has(nextUrl) && page < 20 && collected.length < maxPosts) {
      if (signal?.aborted) break;
      const allowed = await isAllowedByRobots(nextUrl, fetchOpts);
      if (!allowed) {
        if (page === 1) return false;
        break;
      }
      visitedFeeds.add(nextUrl);
      page++;
      const res = await safeFetch(nextUrl, fetchOpts);
      if (res.status < 200 || res.status >= 300) {
        if (page === 1) throw new Error(`Feed returned HTTP ${res.status}`);
        break;
      }
      const xmlText = res.body.toString('utf-8');
      const parsed = parseFeedOrSitemapXml(xmlText, res.url);
      if (parsed.kind !== 'rss' && parsed.kind !== 'atom') {
        return false;
      }
      if (page === 1) {
        emitSource(kindLabel, new URL(res.url).hostname, res.url);
      }
      for (const p of parsed.posts) {
        pushPost(p);
      }
      nextUrl = parsed.nextFeedUrl;
      // WordPress-style ?paged=N pagination hint if feed returned full page and no explicit rel=next
      if (!nextUrl && parsed.posts.length >= 10 && /\/feed\/?(\?|$)/i.test(res.url) && page === 1) {
        // Only follow if rel=next exists or leave at page 1 to avoid infinite empty ?paged loops
      }
    }
    return collected.length > 0;
  };

  // Helper to consume sitemap or sitemapindex
  const consumeSitemap = async (
    sitemapUrl: string,
    kindLabel: ImportSourceKind,
    robotsDisallowsCheck: boolean
  ): Promise<boolean> => {
    const queue = [sitemapUrl];
    const visitedSitemaps = new Set<string>();
    const candidatePages: string[] = [];

    while (queue.length > 0 && visitedSitemaps.size < 25) {
      if (signal?.aborted) break;
      const cur = queue.shift()!;
      if (visitedSitemaps.has(cur)) continue;
      visitedSitemaps.add(cur);

      try {
        const sitemapAllowed = await isAllowedByRobots(cur, fetchOpts);
        if (!sitemapAllowed) continue;
        const res = await safeFetch(cur, fetchOpts);
        if (res.status < 200 || res.status >= 300) continue;
        const parsed = parseFeedOrSitemapXml(res.body.toString('utf-8'), res.url);
        if (parsed.kind === 'sitemapindex' && parsed.sitemapUrls) {
          for (const sm of parsed.sitemapUrls) {
            if (!visitedSitemaps.has(sm)) queue.push(sm);
          }
        } else if (parsed.kind === 'sitemap' && parsed.pageUrls) {
          if (candidatePages.length === 0) {
            emitSource(kindLabel, new URL(res.url).hostname, res.url);
          }
          candidatePages.push(...parsed.pageUrls);
        }
      } catch {}
    }

    if (candidatePages.length === 0) return false;

    const postLike = candidatePages.filter(looksLikePostUrl);
    const toFetch = (postLike.length > 0 ? postLike : candidatePages.slice(0, 40)).slice(0, maxPosts);

    let cursor = 0;
    const concurrency = 4;
    async function worker() {
      while (cursor < toFetch.length && collected.length < maxPosts) {
        if (signal?.aborted) break;
        const pageUrl = toFetch[cursor++];
        try {
          if (robotsDisallowsCheck) {
            const allowed = await isAllowedByRobots(pageUrl, fetchOpts);
            if (!allowed) continue;
          }
          const pageRes = await safeFetch(pageUrl, fetchOpts);
          if (pageRes.status < 200 || pageRes.status >= 300) continue;
          const ct = (pageRes.headers.get('content-type') || '').toLowerCase();
          if (!ct.includes('html') && ct !== '') continue;
          const html = pageRes.body.toString('utf-8');
          const meta = extractHtmlMetadata(html, pageRes.url);
          if (!meta.isArticle && postLike.length === 0) continue;

          const best = extractBestFromHtml(html, pageRes.url);
          if (best.locked || !best.extracted) continue;
          const extracted = best.extracted;
          if (extracted.wordCount < 20) continue;
          const sig = detectTitleSeriesSignal(extracted.title);
          pushPost({
            ...discoveredPostFromExtracted(extracted, pageRes.url),
            seriesHint: sig ? { name: sig.seriesName, part: sig.part, reason: sig.reason } : null,
          });
        } catch {}
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, toFetch.length) }, () => worker()));
    return collected.length > 0;
  };

  // 5. Direct feed or sitemap URL
  const parsedInputUrl = new URL(normalizedUrl);
  const pathLower = parsedInputUrl.pathname.toLowerCase();
  if (/sitemap.*\.xml$/i.test(pathLower)) {
    if (!(await isAllowedByRobots(normalizedUrl, fetchOpts))) {
      throw new Error(`Blocked by robots.txt for ${normalizedUrl}`);
    }
    emitSource('direct-sitemap', parsedInputUrl.hostname, normalizedUrl);
    await consumeSitemap(normalizedUrl, 'direct-sitemap', true);
    const suggestions = suggestSeries(collected);
    emit({ type: 'done', total: collected.length, suggestions });
    return { posts: collected, suggestions };
  }
  if (/\.(xml|rss|atom)$/i.test(pathLower) || /\/(feed|rss|atom)\/?$/i.test(pathLower)) {
    if (!(await isAllowedByRobots(normalizedUrl, fetchOpts))) {
      throw new Error(`Blocked by robots.txt for ${normalizedUrl}`);
    }
    emitSource('direct-feed', parsedInputUrl.hostname, normalizedUrl);
    const ok = await consumeFeed(normalizedUrl, 'direct-feed');
    if (!ok) {
      await consumeSitemap(normalizedUrl, 'direct-sitemap', true);
    }
    const suggestions = suggestSeries(collected);
    emit({ type: 'done', total: collected.length, suggestions });
    return { posts: collected, suggestions };
  }

  // 3. Any URL: fetch HTML (respecting robots.txt) and look for feed autodiscovery
  const allowed = await isAllowedByRobots(normalizedUrl, fetchOpts);
  if (!allowed) {
    throw new Error(`Blocked by robots.txt for ${normalizedUrl}`);
  }

  const initialFetchOpts =
    rightsConfirmed && singleArticleInput ? singleArticleFetchOpts : fetchOpts;
  const initialRes = await safeFetch(normalizedUrl, initialFetchOpts);
  const bodyStr = initialRes.body.toString('utf-8');
  const initialBlocked = detectBlockedResponse(initialRes.status, bodyStr, initialRes.headers);
  if (initialBlocked) {
    throw new Error(
      blockedMessage(
        new URL(normalizedUrl).hostname,
        initialBlocked.reason,
        !rightsConfirmed && singleArticleInput
      )
    );
  }
  if (initialRes.status < 200 || initialRes.status >= 300) {
    throw new Error(`Page returned HTTP ${initialRes.status}`);
  }

  const contentType = (initialRes.headers.get('content-type') || '').toLowerCase();

  // If server returned XML directly even without .xml extension
  if (
    contentType.includes('xml') ||
    contentType.includes('rss') ||
    contentType.includes('atom') ||
    /^\s*<(?:rss|feed|urlset|sitemapindex)\b/i.test(bodyStr)
  ) {
    const parsed = parseFeedOrSitemapXml(bodyStr, initialRes.url);
    if (parsed.kind === 'rss' || parsed.kind === 'atom') {
      emitSource('direct-feed', new URL(initialRes.url).hostname, initialRes.url);
      for (const p of parsed.posts) pushPost(p);
      if (parsed.nextFeedUrl) await consumeFeed(parsed.nextFeedUrl, 'direct-feed');
      const suggestions = suggestSeries(collected);
      emit({ type: 'done', total: collected.length, suggestions });
      return { posts: collected, suggestions };
    }
    if (parsed.kind === 'sitemap' || parsed.kind === 'sitemapindex') {
      emitSource('direct-sitemap', new URL(initialRes.url).hostname, initialRes.url);
      await consumeSitemap(initialRes.url, 'direct-sitemap', true);
      const suggestions = suggestSeries(collected);
      emit({ type: 'done', total: collected.length, suggestions });
      return { posts: collected, suggestions };
    }
  }

  // Check if the user entered a specific single blog post URL (not a blog home/profile/archive index)
  const pageMeta = extractHtmlMetadata(bodyStr, initialRes.url);
  const treatAsSinglePost =
    !isListingPath(initialRes.url) &&
    !pageMeta.isListingCollection &&
    (pageMeta.hasStrongArticleMeta || looksLikePostUrl(initialRes.url));

  if (treatAsSinglePost) {
    const best = extractBestFromHtml(bodyStr, initialRes.url);
    if (best.locked) {
      emit({ type: 'warning', message: lockedMessage(new URL(initialRes.url).hostname) });
      emit({ type: 'done', total: 0, suggestions: [] });
      return { posts: [], suggestions: [] };
    }
    if (best.extracted && best.extracted.wordCount >= 15) {
      emitSource('page', new URL(initialRes.url).hostname, initialRes.url);
      pushPost(discoveredPostFromExtracted(best.extracted, initialRes.url));
      const suggestions = suggestSeries(collected);
      emit({ type: 'done', total: collected.length, suggestions });
      return { posts: collected, suggestions };
    }
  }

  // Try <link rel="alternate" type="application/rss+xml|atom+xml">
  const feedLinks = discoverFeedLinksFromHtml(bodyStr, initialRes.url);
  for (const feedLink of feedLinks) {
    if (signal?.aborted) break;
    try {
      const ok = await consumeFeed(feedLink, 'feed');
      if (ok) {
        const suggestions = suggestSeries(collected);
        emit({ type: 'done', total: collected.length, suggestions });
        return { posts: collected, suggestions };
      }
    } catch {}
  }

  // 4. Sitemap discovery (/sitemap.xml, /sitemap_index.xml, robots.txt Sitemap:)
  const origin = new URL(initialRes.url).origin;
  const robotsPolicy = await fetchRobotsPolicy(origin, fetchOpts);
  const sitemapCandidates = Array.from(
    new Set([
      ...robotsPolicy.sitemaps,
      `${origin}/sitemap.xml`,
      `${origin}/sitemap_index.xml`,
    ])
  );

  for (const smUrl of sitemapCandidates) {
    if (signal?.aborted) break;
    const ok = await consumeSitemap(smUrl, 'sitemap', true);
    if (ok) {
      const suggestions = suggestSeries(collected);
      emit({ type: 'done', total: collected.length, suggestions });
      return { posts: collected, suggestions };
    }
  }

  // Fallback: if the provided URL itself is a single article page even if it looked index-like
  if (pageMeta.isArticle) {
    const best = extractBestFromHtml(bodyStr, initialRes.url);
    if (best.locked) {
      emit({ type: 'warning', message: lockedMessage(new URL(initialRes.url).hostname) });
    } else if (best.extracted && best.extracted.wordCount >= 15) {
      emitSource('page', new URL(initialRes.url).hostname, initialRes.url);
      pushPost(discoveredPostFromExtracted(best.extracted, initialRes.url));
    }
  }

  if (collected.length === 0) {
    emit({
      type: 'warning',
      message:
        'Could not find an RSS/Atom feed or sitemap at this URL. If this site renders entirely with client-side JavaScript, paste its feed/sitemap URL directly, use the [ Saved page HTML ] fallback above, or export its posts.',
    });
  }

  const suggestions = suggestSeries(collected);
  emit({ type: 'done', total: collected.length, suggestions });
  return { posts: collected, suggestions };
}
