import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import yaml from 'js-yaml';
import type { PostRecord, PostTrack, PostStatus } from './types';
import { validatePostFrontmatter } from './schema';
import { formatTitleFromSlug, extractPartNumber } from '../blog-loader';

/**
 * Normalizes any Windows/POSIX path separators to forward slashes.
 */
export function normalizePath(p?: string): string {
  return String(p || '').replace(/\\/g, '/');
}

/**
 * Converts a string to a clean URL-friendly GitHub slug.
 */
export function toSlug(str: string): string {
  return str
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Computes SHA-256 hash of a string.
 */
export function computeHash(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf-8').digest('hex');
}

/**
 * Resolves the repository root and Blogs root.
 */
export function getBlogsRoot(customRoot?: string): string {
  if (customRoot) return path.resolve(customRoot);
  const standardBlogs = path.resolve(process.cwd(), 'Blogs');
  if (fs.existsSync(standardBlogs)) return standardBlogs;
  const lowercaseBlogs = path.resolve(process.cwd(), 'blogs');
  if (fs.existsSync(lowercaseBlogs)) return lowercaseBlogs;
  return standardBlogs;
}

/**
 * Checks whether audio narration exists for a post slug.
 */
function checkAudioExists(slug: string): boolean {
  try {
    const rawBase = slug.split('/').pop() || slug;
    const directMp3 = path.resolve(process.cwd(), 'public', 'audio', `${rawBase}.mp3`);
    if (fs.existsSync(directMp3)) return true;

    const manifestPath = path.resolve(process.cwd(), 'public', 'audio', 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      if (manifest[slug] || manifest[rawBase]) return true;
    }
  } catch {}
  return false;
}

/**
 * Reads and parses a single post file into a canonical PostRecord.
 * Resilient: malformed files return status='needs-attention' instead of throwing.
 */
export function parsePostFile(absPath: string, blogsRoot: string = getBlogsRoot()): PostRecord {
  const normAbs = normalizePath(absPath);
  const normRoot = normalizePath(blogsRoot);
  const relInsideBlogs = normAbs.startsWith(normRoot)
    ? normAbs.slice(normRoot.length).replace(/^\/+/, '')
    : path.basename(normAbs);

  const rootName = path.basename(blogsRoot);
  const filePath = `${rootName}/${relInsideBlogs}`;

  const isSeries = relInsideBlogs.toLowerCase().startsWith('series/');
  const track: PostTrack = isSeries ? 'series' : 'standalone';

  const leafFilename = path.basename(absPath);
  const rawBase = leafFilename.replace(/\.(md|mdx)$/i, '');
  const fileSlug = toSlug(rawBase);

  let seriesName: string | undefined;
  let seriesPart: number | undefined;
  let seriesTotal: number | undefined;
  let postSlug: string;
  let id: string;

  if (isSeries) {
    const segments = relInsideBlogs.split('/');
    const folderName = segments.length > 1 ? segments[1] : 'general';
    const folderSlug = toSlug(folderName);
    seriesName = formatTitleFromSlug(folderName);
    postSlug = `series/${folderSlug}/${fileSlug}`;
    id = `series/${folderSlug}/${fileSlug}`;

    // Extract episode number
    const extractedNum = extractPartNumber(leafFilename);
    seriesPart = extractedNum !== null ? extractedNum : 1;
  } else {
    postSlug = `standalone/${fileSlug}`;
    id = `standalone/${fileSlug}`;
  }

  let rawContent = '';
  try {
    rawContent = fs.readFileSync(absPath, 'utf-8');
  } catch (err: any) {
    return {
      id,
      slug: postSlug,
      track,
      series: seriesName,
      seriesPart,
      seriesTotal,
      title: formatTitleFromSlug(leafFilename),
      description: 'Unable to read file from disk.',
      pubDate: new Date(),
      draft: true,
      tags: ['broken'],
      wordCount: 0,
      readingMinutes: 0,
      hasAudio: false,
      filePath,
      contentHash: '',
      body: '',
      rawContent: '',
      status: 'needs-attention',
      statusReason: `Filesystem read error: ${err.message}`,
    };
  }

  // Parse frontmatter
  let rawFrontmatter: Record<string, any> = {};
  let body = rawContent;
  let parseError: string | null = null;

  const fmMatch = rawContent.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (fmMatch) {
    try {
      const parsed = yaml.load(fmMatch[1]);
      if (parsed && typeof parsed === 'object') {
        rawFrontmatter = parsed;
      }
      body = rawContent.slice(fmMatch[0].length);
    } catch (err: any) {
      parseError = `YAML frontmatter parsing failed: ${err.message}`;
    }
  }

  // Inferences
  let title = typeof rawFrontmatter.title === 'string' && rawFrontmatter.title.trim()
    ? rawFrontmatter.title.trim()
    : '';
  if (!title) {
    const titleRegex = rawContent.match(/^title:\s*["']?([^"'\r\n]+)["']?/m);
    if (titleRegex && titleRegex[1].trim()) {
      title = titleRegex[1].trim();
    } else {
      const h1Match = body.match(/^#\s+(.+)$/m);
      if (h1Match && h1Match[1].trim()) {
        title = h1Match[1].trim();
      } else {
        title = formatTitleFromSlug(leafFilename);
      }
    }
  }

  let description = typeof rawFrontmatter.description === 'string' && rawFrontmatter.description.trim()
    ? rawFrontmatter.description.trim()
    : '';
  if (!description) {
    const paragraphs = body
      .split(/\n\s*\n/)
      .map((p) => p.replace(/<[^>]*>/g, '').replace(/[#*`~_\[\]()]/g, '').trim())
      .filter((p) => p.length > 20 && !p.startsWith('#'));
    if (paragraphs.length > 0) {
      description = paragraphs[0].slice(0, 160).trim() + (paragraphs[0].length > 160 ? '...' : '');
    } else {
      description = `Notes and article on ${title}.`;
    }
  }

  let pubDate: Date;
  if (rawFrontmatter.pubDate) {
    const parsed = new Date(rawFrontmatter.pubDate);
    pubDate = isNaN(parsed.getTime()) ? new Date() : parsed;
  } else {
    try {
      const stat = fs.statSync(absPath);
      pubDate = stat.birthtime && !isNaN(stat.birthtime.getTime()) ? stat.birthtime : stat.mtime || new Date();
    } catch {
      pubDate = new Date();
    }
  }

  let updatedDate: Date | undefined;
  if (rawFrontmatter.updatedDate) {
    const parsed = new Date(rawFrontmatter.updatedDate);
    if (!isNaN(parsed.getTime())) updatedDate = parsed;
  }

  const draft = typeof rawFrontmatter.draft === 'boolean' ? rawFrontmatter.draft : false;

  let tags: string[] = [];
  if (Array.isArray(rawFrontmatter.tags) && rawFrontmatter.tags.length > 0) {
    tags = rawFrontmatter.tags.map((t) => String(t).trim()).filter(Boolean);
  } else if (isSeries && seriesName) {
    tags = [toSlug(seriesName)];
  } else {
    tags = ['general'];
  }

  if (isSeries) {
    if (typeof rawFrontmatter.series === 'string' && rawFrontmatter.series.trim()) {
      seriesName = rawFrontmatter.series.trim();
    }
    if (typeof rawFrontmatter.seriesPart === 'number' && rawFrontmatter.seriesPart > 0) {
      seriesPart = rawFrontmatter.seriesPart;
    }
    if (typeof rawFrontmatter.seriesTotal === 'number' && rawFrontmatter.seriesTotal > 0) {
      seriesTotal = rawFrontmatter.seriesTotal;
    }

    // Add episode tag if not present
    if (seriesPart !== undefined) {
      const epTag = `episode-${seriesPart}`;
      if (!tags.includes(epTag)) {
        tags.push(epTag);
      }
    }
  }

  // Calculate word count and reading time
  const cleanBody = body
    .replace(/<[^>]*>/g, '')
    .replace(/[#*`~_\[\]()]/g, '')
    .trim();
  const wordCount = typeof rawFrontmatter.words === 'number' && rawFrontmatter.words > 0
    ? rawFrontmatter.words
    : cleanBody ? cleanBody.split(/\s+/).filter(Boolean).length : 0;
  const readingMinutes = Math.max(1, Math.ceil(wordCount / 200));

  const contentHash = computeHash(body);
  const hasAudio = checkAudioExists(postSlug);

  // Validate frontmatter against schema
  let status: PostStatus = 'ok';
  let statusReason: string | undefined;

  if (parseError) {
    status = 'needs-attention';
    statusReason = parseError;
  } else {
    const candidateData = {
      title,
      description,
      pubDate,
      updatedDate,
      tags,
      draft,
      heroImage: rawFrontmatter.heroImage,
      series: isSeries ? seriesName : undefined,
      seriesPart: isSeries ? seriesPart : undefined,
      seriesTotal: isSeries ? (seriesTotal || seriesPart || 1) : undefined,
      words: wordCount,
      changelog: rawFrontmatter.changelog,
      canonicalUrl: typeof rawFrontmatter.canonicalUrl === 'string' ? rawFrontmatter.canonicalUrl : undefined,
      importedFrom: typeof rawFrontmatter.importedFrom === 'string' ? rawFrontmatter.importedFrom : undefined,
      importId: typeof rawFrontmatter.importId === 'string' ? rawFrontmatter.importId : undefined,
    };

    const validation = validatePostFrontmatter(candidateData);
    if (!validation.success) {
      status = 'needs-attention';
      statusReason = validation.errors?.join('; ') || 'Frontmatter schema validation failed';
    }
  }

  return {
    id,
    slug: postSlug,
    track,
    series: isSeries ? seriesName : undefined,
    seriesPart: isSeries ? seriesPart : undefined,
    seriesTotal: isSeries ? (seriesTotal || 1) : undefined,
    title,
    description,
    pubDate,
    updatedDate,
    draft,
    tags,
    heroImage: rawFrontmatter.heroImage,
    wordCount,
    readingMinutes,
    hasAudio,
    filePath,
    contentHash,
    body,
    rawContent,
    status,
    statusReason,
    changelog: rawFrontmatter.changelog,
    canonicalUrl: typeof rawFrontmatter.canonicalUrl === 'string' ? rawFrontmatter.canonicalUrl : undefined,
    importedFrom: typeof rawFrontmatter.importedFrom === 'string' ? rawFrontmatter.importedFrom : undefined,
    importId: typeof rawFrontmatter.importId === 'string' ? rawFrontmatter.importId : undefined,
  };
}

/**
 * Scans the entire Blogs directory and returns all canonical PostRecords.
 * Resolves series totals across siblings to ensure derived consistency.
 */
export function readAllPosts(customBlogsRoot?: string): PostRecord[] {
  const blogsRoot = getBlogsRoot(customBlogsRoot);
  if (!fs.existsSync(blogsRoot)) return [];

  const records: PostRecord[] = [];

  // 1. Scan standalone posts
  const standaloneDir = path.join(blogsRoot, 'standalone');
  if (fs.existsSync(standaloneDir)) {
    try {
      const files = fs.readdirSync(standaloneDir)
        .filter((f) => /\.(md|mdx)$/i.test(f))
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

      for (const file of files) {
        const fullPath = path.join(standaloneDir, file);
        records.push(parsePostFile(fullPath, blogsRoot));
      }
    } catch {}
  }

  // 2. Scan series posts
  const seriesDir = path.join(blogsRoot, 'series');
  if (fs.existsSync(seriesDir)) {
    try {
      const folders = fs.readdirSync(seriesDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();

      for (const folder of folders) {
        const folderPath = path.join(seriesDir, folder);
        const files = fs.readdirSync(folderPath)
          .filter((f) => /\.(md|mdx)$/i.test(f))
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

        const seriesRecords: PostRecord[] = [];
        for (const file of files) {
          const fullPath = path.join(folderPath, file);
          seriesRecords.push(parsePostFile(fullPath, blogsRoot));
        }

        // Derive seriesTotal across siblings
        const maxSiblingPart = seriesRecords.reduce((max, r) => Math.max(max, r.seriesPart || 1), seriesRecords.length);
        const maxExplicitTotal = seriesRecords.reduce((max, r) => Math.max(max, r.seriesTotal || 0), 0);
        const derivedTotal = Math.max(maxExplicitTotal, maxSiblingPart, seriesRecords.length);

        for (const r of seriesRecords) {
          r.seriesTotal = derivedTotal;
          records.push(r);
        }
      }
    } catch {}
  }

  // Canonical sort: pubDate descending, then title ascending
  return records.sort((a, b) => {
    const timeA = a.pubDate ? a.pubDate.getTime() : 0;
    const timeB = b.pubDate ? b.pubDate.getTime() : 0;
    if (timeB !== timeA) return timeB - timeA;
    return a.title.localeCompare(b.title);
  });
}
