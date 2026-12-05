import path from 'node:path';
import crypto from 'node:crypto';
import yaml from 'js-yaml';
import { unzipSync } from 'fflate';
import { parseHTML } from 'linkedom';
import {
  countMarkdownWords,
  extractFromFeedHtml,
  extractFromHtmlPage,
  makeExcerpt,
  normalizeDateString,
} from './extract';
import { slugifyTitle } from './slug';
import type { DiscoveredPost } from './types';

export const MAX_ZIP_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_ZIP_ENTRIES = 5000;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 250 * 1024 * 1024; // 250 MB
export const MAX_ZIP_ENTRY_BYTES = 10 * 1024 * 1024; // 10 MB

export class ZipSafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipSafetyError';
  }
}

export interface ParsedZipEntry {
  entryName: string;
  post: DiscoveredPost;
  markdown: string;
  images: string[];
}

export interface ParsedZipArchive {
  sessionId: string;
  entries: Map<string, ParsedZipEntry>;
  posts: DiscoveredPost[];
  skippedDrafts: number;
  skippedNonPosts: number;
}

const zipSessions = new Map<string, { createdAt: number; archive: ParsedZipArchive }>();

function pruneZipSessions() {
  const now = Date.now();
  for (const [id, item] of zipSessions.entries()) {
    if (now - item.createdAt > 30 * 60 * 1000) {
      zipSessions.delete(id);
    }
  }
  while (zipSessions.size > 10) {
    const oldestKey = zipSessions.keys().next().value;
    if (!oldestKey) break;
    zipSessions.delete(oldestKey);
  }
}

export function getZipSessionEntry(sessionId: string, entryName: string): ParsedZipEntry | null {
  const session = zipSessions.get(sessionId);
  return session?.archive.entries.get(entryName) || null;
}

/**
 * Validates a ZIP entry path against zip-slip traversal or absolute paths.
 */
export function isSafeZipEntryName(name: string): boolean {
  if (!name || name.includes('\0')) return false;
  const norm = name.replace(/\\/g, '/');
  if (norm.startsWith('/') || /^[a-zA-Z]:/.test(norm)) return false;
  const parts = norm.split('/');
  if (parts.some((p) => p === '..')) return false;
  return true;
}

function classifyZipEntry(entryName: string): {
  isCandidate: boolean;
  isMediumPost: boolean;
  isDraft: boolean;
  kind: 'html' | 'markdown' | 'other';
} {
  const norm = entryName.replace(/\\/g, '/').replace(/^\/+/, '');
  const base = path.posix.basename(norm);
  if (!norm || norm.startsWith('__MACOSX/') || base.startsWith('.')) {
    return { isCandidate: false, isMediumPost: false, isDraft: false, kind: 'other' };
  }

  const isHtml = /\.html?$/i.test(base);
  const isMd = /\.(md|mdx|markdown)$/i.test(base);
  if (!isHtml && !isMd) {
    return { isCandidate: false, isMediumPost: false, isDraft: false, kind: 'other' };
  }

  if (/^draft_/i.test(base)) {
    return { isCandidate: false, isMediumPost: false, isDraft: true, kind: isHtml ? 'html' : 'markdown' };
  }

  const postsIdx = norm.toLowerCase().indexOf('posts/');
  const isMediumPost = postsIdx !== -1 && isHtml;

  return {
    isCandidate: true,
    isMediumPost,
    isDraft: false,
    kind: isHtml ? 'html' : 'markdown',
  };
}

function parseMarkdownZipEntry(rawMd: string, entryName: string): ParsedZipEntry {
  let fm: Record<string, any> = {};
  let body = rawMd;
  const fmMatch = rawMd.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (fmMatch) {
    try {
      const parsed = yaml.load(fmMatch[1]);
      if (parsed && typeof parsed === 'object') fm = parsed as Record<string, any>;
    } catch {}
    body = rawMd.slice(fmMatch[0].length);
  }

  const h1 = body.match(/^#\s+(.+)$/m)?.[1]?.trim() || '';
  const fileBaseTitle = path
    .basename(entryName, path.extname(entryName))
    .replace(/[-_]+/g, ' ')
    .trim();
  const title = (typeof fm.title === 'string' && fm.title.trim()) || h1 || fileBaseTitle || 'Untitled Post';
  const pubDate = normalizeDateString(fm.pubDate) || new Date().toISOString().split('T')[0];
  const tags = Array.isArray(fm.tags)
    ? fm.tags.map((t: any) => String(t).trim()).filter(Boolean)
    : [];
  const images = Array.from(body.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)).map((m) => m[1]);
  const cleanBody = body.trim();
  const excerpt = makeExcerpt(cleanBody, typeof fm.description === 'string' ? fm.description : '');
  const wordCount = countMarkdownWords(cleanBody);
  const canonicalUrl = typeof fm.canonicalUrl === 'string' ? fm.canonicalUrl : '';

  const post: DiscoveredPost = {
    id: `zip-${crypto.createHash('sha1').update(entryName).digest('hex').slice(0, 12)}`,
    title,
    pubDate,
    canonicalUrl,
    importedFrom: `zip:${entryName}`,
    excerpt,
    tags,
    wordCount,
    imageCount: images.length,
    cachedMarkdown: cleanBody,
    images,
    zipEntry: entryName,
    suggestedFilename: `${slugifyTitle(title)}.md`,
  };

  return { entryName, post, markdown: cleanBody, images };
}

function parseGenericHtmlZipEntry(html: string, entryName: string): ParsedZipEntry | null {
  const { document } = parseHTML(html);
  if (document.querySelector('h1.p-name') || document.querySelector('section.e-content') || document.querySelector('a.p-canonical')) {
    return parseMediumExportPostHtml(html, entryName);
  }
  const fallbackBase = path.basename(entryName, path.extname(entryName)).replace(/[-_]+/g, ' ').trim();
  const extracted = extractFromHtmlPage(html, `https://zip.local/${encodeURIComponent(entryName)}`);
  const title = extracted.title && extracted.title !== 'Untitled Post' ? extracted.title : fallbackBase || 'Untitled Post';
  const post: DiscoveredPost = {
    id: `zip-${crypto.createHash('sha1').update(entryName).digest('hex').slice(0, 12)}`,
    title,
    pubDate: extracted.pubDate,
    canonicalUrl: '',
    importedFrom: `zip:${entryName}`,
    excerpt: extracted.excerpt,
    tags: extracted.tags,
    wordCount: extracted.wordCount,
    imageCount: extracted.imageCount,
    cachedMarkdown: extracted.markdown,
    images: extracted.images,
    zipEntry: entryName,
    suggestedFilename: `${slugifyTitle(title)}.md`,
  };
  return { entryName, post, markdown: extracted.markdown, images: extracted.images };
}

/**
 * Parses a Medium Export HTML file (`posts/*.html`) into a DiscoveredPost + Markdown.
 */
export function parseMediumExportPostHtml(html: string, entryName: string): ParsedZipEntry | null {
  const { document } = parseHTML(html);

  const titleEl =
    document.querySelector('h1.p-name') ||
    document.querySelector('h1') ||
    document.querySelector('title');
  const title = titleEl?.textContent?.trim() || path.basename(entryName, path.extname(entryName));

  const timeEl = document.querySelector('time.dt-published') || document.querySelector('time[datetime]');
  const dateAttr = timeEl?.getAttribute('datetime') || timeEl?.textContent || '';
  const pubDate = normalizeDateString(dateAttr) || new Date().toISOString().split('T')[0];

  const canonicalEl =
    document.querySelector('a.p-canonical') || document.querySelector('link[rel="canonical"]');
  const canonicalUrl =
    canonicalEl?.getAttribute('href')?.trim() || `https://medium.com/p/${slugifyTitle(title)}`;

  const subtitleEl =
    document.querySelector('.p-summary') ||
    document.querySelector('h2.graf--subtitle') ||
    document.querySelector('section[data-field="subtitle"]');
  const description = subtitleEl?.textContent?.trim() || '';

  const tagEls = Array.from(document.querySelectorAll('a.p-category, footer a[href*="/tag/"]'));
  const tags = Array.from(
    new Set(tagEls.map((a) => a.textContent?.trim() || '').filter((t) => t.length > 0 && t.length < 40))
  ).slice(0, 8);

  const bodyEl =
    document.querySelector('section.e-content') ||
    document.querySelector('.e-content') ||
    document.querySelector('article') ||
    document.body;

  // Clone/strip duplicate title h1 and footer clutter
  if (bodyEl) {
    for (const h1 of Array.from(bodyEl.querySelectorAll('h1.p-name'))) {
      h1.remove();
    }
    for (const sub of Array.from(bodyEl.querySelectorAll('.p-summary'))) {
      sub.remove();
    }
  }

  const contentHtml = bodyEl?.innerHTML || '';
  const extracted = extractFromFeedHtml(contentHtml, {
    title,
    pubDate,
    canonicalUrl,
    tags,
    description,
  });

  const post: DiscoveredPost = {
    id: `zip-${crypto.createHash('sha1').update(entryName).digest('hex').slice(0, 12)}`,
    title: extracted.title,
    pubDate: extracted.pubDate,
    canonicalUrl: extracted.canonicalUrl,
    importedFrom: `medium-export:${entryName}`,
    excerpt: extracted.excerpt,
    tags: extracted.tags,
    wordCount: extracted.wordCount,
    imageCount: extracted.imageCount,
    cachedMarkdown: extracted.markdown,
    images: extracted.images,
    zipEntry: entryName,
    suggestedFilename: `${slugifyTitle(extracted.title)}.md`,
  };

  return {
    entryName,
    post,
    markdown: extracted.markdown,
    images: extracted.images,
  };
}

/**
 * Safely unpacks and parses a Medium Export ZIP buffer.
 * Enforces size caps, entry-count caps, zip-slip protection, and skips drafts/non-posts.
 */
export function parseMediumExportZip(zipBuffer: Buffer): ParsedZipArchive {
  if (!zipBuffer || zipBuffer.length === 0) {
    throw new ZipSafetyError('ZIP archive is empty');
  }
  if (zipBuffer.length > MAX_ZIP_BYTES) {
    throw new ZipSafetyError(`ZIP archive exceeds ${MAX_ZIP_BYTES / (1024 * 1024)} MB limit`);
  }

  let entryCount = 0;
  let totalUncompressed = 0;
  let skippedDrafts = 0;
  let skippedNonPosts = 0;

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(zipBuffer), {
      filter: (file) => {
        entryCount++;
        if (entryCount > MAX_ZIP_ENTRIES) {
          throw new ZipSafetyError(`ZIP contains more than ${MAX_ZIP_ENTRIES} entries`);
        }
        if (!isSafeZipEntryName(file.name)) {
          throw new ZipSafetyError(`Unsafe ZIP entry path rejected: ${file.name}`);
        }
        // Directory entry
        if (file.name.endsWith('/')) return false;

        const info = classifyZipEntry(file.name);
        if (info.isDraft) {
          skippedDrafts++;
          return false;
        }
        if (!info.isCandidate) {
          skippedNonPosts++;
          return false;
        }
        if (file.originalSize > MAX_ZIP_ENTRY_BYTES) {
          throw new ZipSafetyError(`ZIP entry "${file.name}" exceeds 10 MB limit`);
        }
        totalUncompressed += file.originalSize;
        if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
          throw new ZipSafetyError('ZIP uncompressed size exceeds 250 MB safety limit');
        }
        return true;
      },
    });
  } catch (err: any) {
    if (err instanceof ZipSafetyError) throw err;
    throw new ZipSafetyError(`Invalid or corrupted ZIP archive: ${err?.message || 'parse error'}`);
  }

  const sessionId = `zip_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const entries = new Map<string, ParsedZipEntry>();
  const posts: DiscoveredPost[] = [];

  const allEntries = Object.entries(files);
  const hasMediumPostsFolder = allEntries.some(([name]) => classifyZipEntry(name).isMediumPost);

  for (const [entryName, data] of allEntries) {
    const info = classifyZipEntry(entryName);
    if (hasMediumPostsFolder && !info.isMediumPost) {
      skippedNonPosts++;
      continue;
    }
    if (data.byteLength > MAX_ZIP_ENTRY_BYTES) {
      throw new ZipSafetyError(`ZIP entry "${entryName}" exceeds 10 MB limit`);
    }
    const rawText = Buffer.from(data).toString('utf-8');
    const parsed =
      info.kind === 'markdown'
        ? parseMarkdownZipEntry(rawText, entryName)
        : hasMediumPostsFolder
          ? parseMediumExportPostHtml(rawText, entryName)
          : parseGenericHtmlZipEntry(rawText, entryName);
    if (parsed) {
      parsed.post.zipSessionId = sessionId;
      entries.set(entryName, parsed);
      posts.push(parsed.post);
    }
  }

  const archive: ParsedZipArchive = {
    sessionId,
    entries,
    posts,
    skippedDrafts,
    skippedNonPosts,
  };

  pruneZipSessions();
  zipSessions.set(sessionId, { createdAt: Date.now(), archive });

  return archive;
}
