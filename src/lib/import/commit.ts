import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import yaml from 'js-yaml';
import { saveUploadedBlogPost } from '../posts/upload-blog';
import { extractFromFeedHtml, extractFromHtmlPage, normalizeDateString } from './extract';
import { downloadPostImages } from './images';
import { extractMediumPostFromHtml } from './medium';
import { isSingleArticleUrl } from './discover';
import { resolveUniqueFilename, slugifySeriesName } from './slug';
import {
  BROWSER_PAGE_HEADERS,
  BROWSER_USER_AGENT,
  detectBlockedResponse,
  isAllowedByRobots,
  safeFetch,
  type SafeFetchOptions,
} from './ssrf';
import { getZipSessionEntry } from './zip';
import type { CommitEvent, CommitItemInput, CommitOptions, ImportManifest } from './types';

export interface FetchPostInput {
  url?: string;
  zipSessionId?: string;
  zipEntry?: string;
  cachedHtml?: string;
  cachedMarkdown?: string;
  title?: string;
  pubDate?: string;
  tags?: string[];
  description?: string;
  canonicalUrl?: string;
  importedFrom?: string;
  /** Allows the browser-style UA for a single article the author confirmed. */
  rightsConfirmed?: boolean;
}

export interface FetchPostResult {
  markdown: string;
  frontmatter: {
    title: string;
    pubDate: string;
    description: string;
    tags: string[];
    canonicalUrl: string;
    importedFrom: string;
  };
  images: string[];
  wordCount: number;
}

/**
 * Resolves and converts a single discovered post into sanitized Markdown + frontmatter.
 */
export async function fetchAndConvertPost(
  input: FetchPostInput,
  fetchOptions: SafeFetchOptions = {}
): Promise<FetchPostResult> {
  // 1. Pre-converted Markdown already supplied
  if (input.cachedMarkdown && input.cachedMarkdown.trim()) {
    const title = input.title || 'Untitled Post';
    const pubDate = normalizeDateString(input.pubDate) || new Date().toISOString().split('T')[0];
    const tags = Array.isArray(input.tags) && input.tags.length > 0 ? input.tags : ['imported'];
    const description = input.description || `Imported article: ${title}`;
    const canonicalUrl = input.canonicalUrl || input.url || '';
    const importedFrom = input.importedFrom || canonicalUrl;
    const images = Array.from(input.cachedMarkdown.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g)).map(
      (m) => m[1]
    );
    return {
      markdown: input.cachedMarkdown,
      frontmatter: { title, pubDate, description, tags, canonicalUrl, importedFrom },
      images,
      wordCount: input.cachedMarkdown.split(/\s+/).filter(Boolean).length,
    };
  }

  // 2. Medium export ZIP entry
  if (input.zipSessionId && input.zipEntry) {
    const entry = getZipSessionEntry(input.zipSessionId, input.zipEntry);
    if (!entry) {
      throw new Error(`ZIP entry session expired or missing (${input.zipEntry}). Please re-upload the ZIP.`);
    }
    return {
      markdown: entry.markdown,
      frontmatter: {
        title: input.title || entry.post.title,
        pubDate: normalizeDateString(input.pubDate || entry.post.pubDate) || new Date().toISOString().split('T')[0],
        description: input.description || entry.post.excerpt || `Imported article: ${entry.post.title}`,
        tags: input.tags?.length ? input.tags : entry.post.tags,
        canonicalUrl: entry.post.canonicalUrl,
        importedFrom: entry.post.importedFrom,
      },
      images: entry.images,
      wordCount: entry.post.wordCount,
    };
  }

  // 3. Feed content:encoded HTML
  if (input.cachedHtml && input.cachedHtml.trim()) {
    const canonicalUrl = input.canonicalUrl || input.url || 'https://example.com/';
    const extracted = extractFromFeedHtml(input.cachedHtml, {
      title: input.title || 'Untitled Post',
      pubDate: input.pubDate,
      canonicalUrl,
      tags: input.tags,
      description: input.description,
    });
    return {
      markdown: extracted.markdown,
      frontmatter: {
        title: extracted.title,
        pubDate: extracted.pubDate,
        description: extracted.description,
        tags: extracted.tags,
        canonicalUrl: extracted.canonicalUrl,
        importedFrom: input.importedFrom || canonicalUrl,
      },
      images: extracted.images,
      wordCount: extracted.wordCount,
    };
  }

  // 4. Remote page fetch with SSRF + robots.txt guard
  if (!input.url) {
    throw new Error('Missing post URL or cached content');
  }
  const allowed = await isAllowedByRobots(input.url, fetchOptions);
  if (!allowed) {
    throw new Error(`Blocked by robots.txt: ${input.url}`);
  }
  const useSingleArticleUa = input.rightsConfirmed === true && isSingleArticleUrl(input.url);
  const requestOptions: SafeFetchOptions = useSingleArticleUa
    ? {
        ...fetchOptions,
        userAgent: BROWSER_USER_AGENT,
        headers: { ...BROWSER_PAGE_HEADERS, ...(fetchOptions.headers || {}) },
        accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      }
    : fetchOptions;
  const res = await safeFetch(input.url, requestOptions);
  const html = res.body.toString('utf-8');
  const blocked = detectBlockedResponse(res.status, html, res.headers);
  if (blocked) {
    throw new Error(`Blocked (${blocked.reason}) fetching ${input.url}`);
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status} fetching ${input.url}`);
  }
  const medium = extractMediumPostFromHtml(html, res.url);
  if (medium?.isLocked) {
    throw new Error('This Medium post is marked member-only or paywalled; refusing to extract locked text');
  }
  const extracted =
    medium && medium.post.wordCount >= 15 && medium.post.markdown.trim()
      ? medium.post
      : extractFromHtmlPage(html, res.url);
  if (!extracted.markdown.trim()) {
    throw new Error('Could not extract readable article content (site may require JavaScript)');
  }
  return {
    markdown: extracted.markdown,
    frontmatter: {
      title: input.title || extracted.title,
      pubDate: normalizeDateString(input.pubDate) || extracted.pubDate,
      description: input.description || extracted.description,
      tags: input.tags?.length ? input.tags : extracted.tags,
      canonicalUrl: input.canonicalUrl || extracted.canonicalUrl,
      importedFrom: input.importedFrom || res.url,
    },
    images: extracted.images,
    wordCount: extracted.wordCount,
  };
}

export interface CommitImportParams {
  items: CommitItemInput[];
  options: CommitOptions;
  emit?: (event: CommitEvent) => void;
  cwd?: string;
  currentBase?: string;
  onAfterSave?: () => Promise<void>;
  signal?: AbortSignal;
  fetchOptions?: SafeFetchOptions;
}

/**
 * Commits selected import items sequentially/cleanly through the canonical
 * `saveUploadedBlogPost` write path, downloads images, isolates failures,
 * and writes an undo manifest to `.pomegranate/imports/<id>.json`.
 */
export async function commitImport(params: CommitImportParams): Promise<ImportManifest> {
  const {
    items,
    options,
    emit = () => {},
    cwd = process.cwd(),
    currentBase = '',
    onAfterSave,
    signal,
    fetchOptions = {},
  } = params;

  if (!options.rightsConfirmed) {
    throw new Error('Rights confirmation is required before importing posts.');
  }

  const importId = `imp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const blogsRoot = path.resolve(cwd, 'Blogs');
  const plannedByDir = new Map<string, Set<string>>();

  const getPlannedSet = (dir: string): Set<string> => {
    let set = plannedByDir.get(dir);
    if (!set) {
      set = new Set<string>();
      plannedByDir.set(dir, set);
    }
    return set;
  };

  // Precompute series totals across this import batch + existing series files
  const batchSeriesMax = new Map<string, number>();
  for (const item of items) {
    if (item.track === 'series' && item.seriesName) {
      const sSlug = slugifySeriesName(item.seriesName);
      const part = item.seriesPart || 1;
      batchSeriesMax.set(sSlug, Math.max(batchSeriesMax.get(sSlug) || 0, part));
    }
  }

  const manifest: ImportManifest = {
    id: importId,
    createdAt: new Date().toISOString(),
    source: options.source || 'bulk-import',
    files: [],
    images: [],
    items: [],
  };

  let succeeded = 0;
  let failed = 0;
  let totalImagesSaved = 0;

  for (let i = 0; i < items.length; i++) {
    if (signal?.aborted) break;
    const item = items[i];
    emit({ type: 'item-start', id: item.id, index: i, total: items.length });

    try {
      const converted = await fetchAndConvertPost(
        {
          url: item.canonicalUrl,
          zipSessionId: item.zipSessionId,
          zipEntry: item.zipEntry,
          cachedHtml: item.cachedHtml,
          cachedMarkdown: item.markdown,
          title: item.title,
          pubDate: item.pubDate,
          tags: item.tags,
          description: item.description,
          canonicalUrl: item.canonicalUrl,
          importedFrom: item.importedFrom,
          rightsConfirmed: options.rightsConfirmed,
        },
        { ...fetchOptions, signal }
      );
      emit({ type: 'item-stage', id: item.id, stage: 'converted' });

      // Strip leading YAML frontmatter if caller sent full document markdown
      let bodyMarkdown = converted.markdown;
      const fmMatch = bodyMarkdown.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
      let parsedBodyFm: Record<string, any> = {};
      if (fmMatch) {
        try {
          parsedBodyFm = (yaml.load(fmMatch[1]) as Record<string, any>) || {};
        } catch {}
        bodyMarkdown = bodyMarkdown.slice(fmMatch[0].length).trimStart();
      }

      const isSeries = item.track === 'series';
      const cleanSeries = isSeries ? slugifySeriesName(item.seriesName || '') : '';
      const targetDir = isSeries
        ? path.resolve(blogsRoot, 'series', cleanSeries)
        : path.resolve(blogsRoot, 'standalone');

      const plannedSet = getPlannedSet(targetDir);
      const resolution = resolveUniqueFilename(
        item.filename || item.title || converted.frontmatter.title,
        targetDir,
        plannedSet
      );
      plannedSet.add(resolution.filename.toLowerCase());

      let savedImages: string[] = [];
      let imageWarnings: string[] = [];
      if (options.downloadImages) {
        const imgSlug = isSeries ? `${cleanSeries}-${resolution.slug}` : resolution.slug;
        const imgResult = await downloadPostImages(bodyMarkdown, imgSlug, {
          cwd,
          fetchOptions: { ...fetchOptions, signal },
        });
        bodyMarkdown = imgResult.markdown;
        savedImages = imgResult.savedImages;
        imageWarnings = imgResult.warnings;
      }
      emit({ type: 'item-stage', id: item.id, stage: 'images' });

      const resolvedTitle = (item.title || converted.frontmatter.title || parsedBodyFm.title || 'Untitled Post').trim();
      const resolvedPubDate =
        normalizeDateString(item.pubDate || converted.frontmatter.pubDate || parsedBodyFm.pubDate) ||
        new Date().toISOString().split('T')[0];
      const resolvedTags =
        item.tags && item.tags.length > 0
          ? item.tags
          : converted.frontmatter.tags.length > 0
            ? converted.frontmatter.tags
            : ['imported'];
      const resolvedDescription =
        item.description || converted.frontmatter.description || parsedBodyFm.description;

      const batchTotal = isSeries
        ? Math.max(item.seriesTotal || 1, item.seriesPart || 1, batchSeriesMax.get(cleanSeries) || 1)
        : undefined;

      const saveRes = await saveUploadedBlogPost(
        {
          type: isSeries ? 'series' : 'standalone',
          seriesName: isSeries ? item.seriesName || cleanSeries : undefined,
          episode: isSeries ? item.seriesPart || 1 : undefined,
          totalEpisodes: batchTotal,
          filename: resolution.filename,
          content: bodyMarkdown,
          title: resolvedTitle,
          tags: resolvedTags,
          pubDate: resolvedPubDate,
          description: resolvedDescription,
          draft: Boolean(options.draft),
          canonicalUrl: item.canonicalUrl || converted.frontmatter.canonicalUrl || undefined,
          importedFrom: item.importedFrom || converted.frontmatter.importedFrom || undefined,
          importId,
        },
        { cwd, currentBase, onAfterSave }
      );

      if (saveRes.status !== 200 || !saveRes.payload.success || !saveRes.payload.filePath) {
        throw new Error(saveRes.payload.error || `Upload failed with status ${saveRes.status}`);
      }

      emit({ type: 'item-stage', id: item.id, stage: 'saved' });

      succeeded++;
      totalImagesSaved += savedImages.length;
      manifest.files.push(saveRes.payload.filePath);
      manifest.images.push(...savedImages);
      manifest.items.push({
        id: item.id,
        title: resolvedTitle,
        filePath: saveRes.payload.filePath,
        postSlug: saveRes.payload.postSlug || '',
        canonicalUrl: item.canonicalUrl || converted.frontmatter.canonicalUrl,
        images: savedImages,
      });

      emit({
        type: 'item-done',
        id: item.id,
        success: true,
        filePath: saveRes.payload.filePath,
        postSlug: saveRes.payload.postSlug || '',
        url: saveRes.payload.url || '',
        imagesSaved: savedImages,
        imageWarnings,
        renamedFrom: resolution.collision ? resolution.originalFilename : undefined,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') break;
      failed++;
      emit({
        type: 'item-error',
        id: item.id,
        success: false,
        error: err?.message || 'Failed to import post',
      });
    }
  }

  const manifestsDir = path.resolve(cwd, '.pomegranate', 'imports');
  fs.mkdirSync(manifestsDir, { recursive: true });
  const manifestPath = path.join(manifestsDir, `${importId}.json`);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf-8');

  emit({
    type: 'done',
    importId,
    total: items.length,
    succeeded,
    failed,
    imagesSaved: totalImagesSaved,
    manifestPath: `.pomegranate/imports/${importId}.json`,
  });

  return manifest;
}
