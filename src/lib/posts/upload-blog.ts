import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { slug as githubSlug } from 'github-slugger';
import { validatePostFrontmatter } from './schema';
import { atomicWriteFile, notifyPostsChange } from './mutations';

export interface UploadBlogInput {
  type?: 'standalone' | 'series' | string;
  seriesName?: string;
  episode?: number | string;
  totalEpisodes?: number | string;
  filename: string;
  content?: string;
  title?: string;
  tags?: string[];
  pubDate?: string;
  description?: string;
  oldRelPath?: string;
  expectedMtime?: number;
  draft?: boolean;
  canonicalUrl?: string;
  importedFrom?: string;
  importId?: string;
}

export interface UploadBlogOptions {
  cwd?: string;
  currentBase?: string;
  onAfterSave?: () => Promise<void>;
}

export interface UploadBlogResponse {
  status: number;
  payload: {
    success?: boolean;
    error?: string;
    message?: string;
    filePath?: string;
    postSlug?: string;
    url?: string;
    series?: string;
    episode?: number;
    totalEpisodes?: number;
    audioGenerated?: boolean;
    hasSubtitles?: boolean;
    mtime?: number;
  };
}

/**
 * Resolves the episode number for a series file from frontmatter, tags, or filename prefix.
 */
export function getFileEpisode(filePath: string, filename: string): number | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const frontmatterMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (frontmatterMatch) {
      const parsed = yaml.load(frontmatterMatch[1]) as Record<string, any> | null;
      if (parsed) {
        if (typeof parsed.seriesPart === 'number' && parsed.seriesPart > 0) {
          return parsed.seriesPart;
        }
        if (Array.isArray(parsed.tags)) {
          const epTag = parsed.tags.find((t) => typeof t === 'string' && /^episode-\d+$/i.test(t));
          if (epTag) {
            const num = parseInt(epTag.replace(/^episode-/i, ''), 10);
            if (!isNaN(num) && num > 0) return num;
          }
        }
      }
    }
  } catch {}
  const match = filename.match(/^(?:part[-_]?)?(\d+)(?:[-_]|$)/i);
  if (match) {
    const num = parseInt(match[1], 10);
    if (!isNaN(num) && num > 0) return num;
  }
  return null;
}

/**
 * Canonical single write path for saving blog posts (used by both /api/upload-blog and bulk import).
 * Enforces validation, path-traversal guard, series episode uniqueness, seriesTotal sync,
 * atomic file write, post-change notification, and route cache invalidation.
 */
export async function saveUploadedBlogPost(
  input: UploadBlogInput,
  options: UploadBlogOptions = {}
): Promise<UploadBlogResponse> {
  const cwd = options.cwd ? path.resolve(options.cwd) : process.cwd();
  const currentBase = (options.currentBase || '').replace(/\/+$/, '');

  const {
    type,
    seriesName,
    episode,
    totalEpisodes,
    filename,
    content,
    title,
    tags: explicitTags,
    pubDate: explicitPubDate,
    description: explicitDescription,
    oldRelPath,
    expectedMtime,
    draft: explicitDraft,
    canonicalUrl,
    importedFrom,
    importId,
  } = input;

  if (!filename || typeof filename !== 'string') {
    return { status: 400, payload: { error: 'Missing or invalid filename' } };
  }

  // Validate extension: strictly .md or .mdx
  const ext = path.extname(filename).toLowerCase();
  if (ext !== '.md' && ext !== '.mdx') {
    return { status: 400, payload: { error: 'Only .md and .mdx files are allowed' } };
  }

  // Sanitize filename to prevent directory traversal
  const cleanFilename = path.basename(filename).replace(/[^a-zA-Z0-9_.-]/g, '-');
  if (!cleanFilename || cleanFilename === '.' || cleanFilename === '..') {
    return { status: 400, payload: { error: 'Invalid file name' } };
  }

  // Determine target folder
  const blogsRoot = path.resolve(cwd, 'Blogs');
  let targetDir = '';
  let relDir = '';
  let cleanSeries = '';
  let episodeNum = 1;

  if (type === 'series') {
    if (!seriesName || typeof seriesName !== 'string' || !seriesName.trim()) {
      return { status: 400, payload: { error: 'Series name is required for series articles' } };
    }
    cleanSeries = seriesName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '');

    if (!cleanSeries) {
      return { status: 400, payload: { error: 'Invalid series name' } };
    }

    episodeNum = parseInt(String(episode ?? ''), 10);
    if (isNaN(episodeNum) || episodeNum < 1) {
      return { status: 400, payload: { error: 'Episode must be a valid positive number (1, 2, 3...)' } };
    }

    targetDir = path.resolve(blogsRoot, 'series', cleanSeries);
    relDir = `Blogs/series/${cleanSeries}`;

    // Check if another file in this series already uses this episode number
    if (fs.existsSync(targetDir)) {
      const siblingFiles = fs.readdirSync(targetDir).filter((f) => /\.(md|mdx)$/i.test(f));
      for (const sib of siblingFiles) {
        if (sib.toLowerCase() === cleanFilename.toLowerCase()) {
          continue; // Updating the same file is allowed
        }
        const sibPath = path.join(targetDir, sib);
        const sibEp = getFileEpisode(sibPath, sib);
        if (sibEp === episodeNum) {
          return {
            status: 400,
            payload: {
              error: `Episode ${episodeNum} is already assigned to "${sib}" in series "${cleanSeries}". Each episode in a series must be unique.`,
            },
          };
        }
      }
    }
  } else {
    targetDir = path.resolve(blogsRoot, 'standalone');
    relDir = 'Blogs/standalone';
  }

  // Security check: ensure targetDir stays within Blogs
  const normBlogsRoot = blogsRoot.toLowerCase();
  const normTargetDir = targetDir.toLowerCase();
  if (normTargetDir !== normBlogsRoot && !normTargetDir.startsWith(normBlogsRoot + path.sep)) {
    return { status: 403, payload: { error: 'Invalid target path' } };
  }

  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  // Process and inject frontmatter
  let frontmatter: Record<string, any> = {};
  let bodyContent = content || '';
  const frontmatterRegex = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
  const fmMatch = bodyContent.match(frontmatterRegex);

  if (fmMatch) {
    try {
      const parsed = yaml.load(fmMatch[1]);
      if (parsed && typeof parsed === 'object') {
        frontmatter = parsed as Record<string, any>;
      }
    } catch {}
    bodyContent = bodyContent.slice(fmMatch[0].length);
  }

  if (type === 'series') {
    const seriesDisplayName = cleanSeries
      .split(/[-_]+/)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');

    frontmatter.series = seriesDisplayName;
    frontmatter.seriesPart = episodeNum;

    let totalEpNum = parseInt(String(totalEpisodes ?? ''), 10);
    if (isNaN(totalEpNum) || totalEpNum < 1) {
      totalEpNum = episodeNum;
    }
    if (totalEpNum < episodeNum) {
      totalEpNum = episodeNum;
    }
    // Also factor in existing siblings count/max part
    if (fs.existsSync(targetDir)) {
      const siblingFiles = fs.readdirSync(targetDir).filter((f) => /\.(md|mdx)$/i.test(f));
      for (const sib of siblingFiles) {
        if (sib.toLowerCase() === cleanFilename.toLowerCase()) continue;
        const sibEp = getFileEpisode(path.join(targetDir, sib), sib);
        if (sibEp && sibEp > totalEpNum) totalEpNum = sibEp;
      }
      if (siblingFiles.length + 1 > totalEpNum) {
        const hasCurrent = siblingFiles.some((f) => f.toLowerCase() === cleanFilename.toLowerCase());
        totalEpNum = Math.max(totalEpNum, hasCurrent ? siblingFiles.length : siblingFiles.length + 1);
      }
    }
    frontmatter.seriesTotal = totalEpNum;

    // Add episode tag and series tag
    const epTag = `episode-${episodeNum}`;
    let tags = Array.isArray(frontmatter.tags) ? frontmatter.tags : [];
    tags = tags.filter((t) => typeof t === 'string' && !/^episode-\d+$/i.test(t));
    tags.push(epTag);
    if (!tags.includes(cleanSeries)) {
      tags.unshift(cleanSeries);
    }
    frontmatter.tags = tags;
  } else {
    // Standalone writeup - remove any series fields
    delete frontmatter.series;
    delete frontmatter.seriesPart;
    delete frontmatter.seriesTotal;
    if (Array.isArray(frontmatter.tags)) {
      frontmatter.tags = frontmatter.tags.filter((t) => typeof t === 'string' && !/^episode-\d+$/i.test(t));
    }
  }

  // Apply explicit metadata overrides if provided from dashboard
  if (title && typeof title === 'string' && title.trim()) {
    frontmatter.title = title.trim();
  }
  if (typeof explicitDescription === 'string') {
    if (explicitDescription.trim()) {
      frontmatter.description = explicitDescription.trim();
    } else {
      delete frontmatter.description;
    }
  }
  if (explicitPubDate && typeof explicitPubDate === 'string' && explicitPubDate.trim()) {
    frontmatter.pubDate = explicitPubDate.trim();
  }
  if (Array.isArray(explicitTags)) {
    const cleanedTags = explicitTags.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim());
    if (cleanedTags.length > 0) {
      if (type === 'series') {
        const epTag = `episode-${episodeNum}`;
        const mergedTags = cleanedTags.filter((t) => !/^episode-\d+$/i.test(t));
        if (!mergedTags.includes(cleanSeries)) mergedTags.unshift(cleanSeries);
        mergedTags.push(epTag);
        frontmatter.tags = mergedTags;
      } else {
        frontmatter.tags = cleanedTags;
      }
    } else if (type !== 'series') {
      frontmatter.tags = ['standalone'];
    }
  }
  if (explicitDraft !== undefined) {
    frontmatter.draft = Boolean(explicitDraft);
  }
  if (canonicalUrl && typeof canonicalUrl === 'string' && canonicalUrl.trim()) {
    frontmatter.canonicalUrl = canonicalUrl.trim();
  }
  if (importedFrom && typeof importedFrom === 'string' && importedFrom.trim()) {
    frontmatter.importedFrom = importedFrom.trim();
  }
  if (importId && typeof importId === 'string' && importId.trim()) {
    frontmatter.importId = importId.trim();
  }

  // Ensure title exists
  if (!frontmatter.title) {
    const headingMatch = bodyContent.match(/^#\s+(.+)$/m);
    if (headingMatch) {
      frontmatter.title = headingMatch[1].trim();
    } else {
      frontmatter.title = cleanFilename
        .replace(/\.(md|mdx)$/i, '')
        .replace(/^[0-9]+[-_]?/, '')
        .split(/[-_]+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
    }
  }

  // Ensure pubDate exists
  if (!frontmatter.pubDate) {
    frontmatter.pubDate = new Date().toISOString().split('T')[0];
  }

  // Ensure tags exists
  if (!Array.isArray(frontmatter.tags) || frontmatter.tags.length === 0) {
    frontmatter.tags = type === 'series' ? [cleanSeries, `episode-${episodeNum}`] : ['standalone'];
  }

  // Ensure description exists and is non-empty to satisfy blogSchema requirement
  if (!frontmatter.description || typeof frontmatter.description !== 'string' || !frontmatter.description.trim()) {
    const headingDesc = bodyContent.match(/^#\s+.+\r?\n\r?\n>\s+(.+)$/m);
    if (headingDesc && headingDesc[1].trim()) {
      frontmatter.description = headingDesc[1].trim();
    } else {
      const firstP = bodyContent
        .replace(/^#+.*$/gm, '')
        .split(/\n\s*\n/)
        .map((p) => p.replace(/<[^>]*>/g, '').replace(/[#*`~_\[\]()]/g, '').trim())
        .filter((p) => p.length > 5)[0];
      frontmatter.description = firstP
        ? firstP.slice(0, 160).trim() + (firstP.length > 160 ? '...' : '')
        : `Notes and article on ${frontmatter.title || cleanFilename}.`;
    }
  }

  const targetFilePath = path.resolve(targetDir, cleanFilename);
  if (expectedMtime && fs.existsSync(targetFilePath)) {
    try {
      const currentStat = fs.statSync(targetFilePath);
      if (Math.abs(currentStat.mtimeMs - expectedMtime) > 1500) {
        return {
          status: 409,
          payload: { error: 'Conflict: This post was modified externally since you loaded it. Please reload to review changes.' },
        };
      }
    } catch {}
  }

  const validation = validatePostFrontmatter(frontmatter);
  if (!validation.success) {
    return {
      status: 400,
      payload: { error: `Validation error: ${validation.errors?.join('; ')}` },
    };
  }

  const finalContent = `---\n${yaml.dump(frontmatter, { lineWidth: -1 }).trim()}\n---\n\n${bodyContent.trimStart()}`;
  await atomicWriteFile(targetFilePath, finalContent);

  // If editing an existing post and renamed, remove previous file cleanly
  if (oldRelPath && typeof oldRelPath === 'string') {
    const normOld = path.normalize(oldRelPath).replace(/\\/g, '/');
    if (normOld.toLowerCase().startsWith('blogs/standalone/') || normOld.toLowerCase().startsWith('blogs/series/')) {
      const oldAbs = path.resolve(cwd, normOld);
      if (fs.existsSync(oldAbs) && oldAbs !== targetFilePath) {
        try {
          fs.unlinkSync(oldAbs);
        } catch {}
      }
    }
  }

  // Synchronize seriesTotal across all files in this series folder
  if (type === 'series') {
    try {
      const totalEpNum = frontmatter.seriesTotal;
      const siblingFiles = fs.readdirSync(targetDir).filter((f) => /\.(md|mdx)$/i.test(f));
      for (const sib of siblingFiles) {
        const sibPath = path.resolve(targetDir, sib);
        if (sibPath === targetFilePath) continue;
        const sibRaw = fs.readFileSync(sibPath, 'utf-8');
        const sibFmMatch = sibRaw.match(frontmatterRegex);
        if (sibFmMatch) {
          const sibFm = yaml.load(sibFmMatch[1]) as Record<string, any> | null;
          if (sibFm && typeof sibFm === 'object') {
            if (sibFm.seriesTotal !== totalEpNum) {
              sibFm.seriesTotal = totalEpNum;
              const sibBody = sibRaw.slice(sibFmMatch[0].length);
              const newSibContent = `---\n${yaml.dump(sibFm, { lineWidth: -1 }).trim()}\n---\n\n${sibBody.trimStart()}`;
              fs.writeFileSync(sibPath, newSibContent, 'utf-8');
            }
          }
        }
      }
    } catch {}
  }

  const relFilePath = `${relDir}/${cleanFilename}`;
  const rawBase = cleanFilename.replace(/\.(md|mdx)$/i, '');
  const fileSlug = githubSlug(rawBase);
  const postSlug =
    type === 'series' ? `series/${githubSlug(cleanSeries)}/${fileSlug}` : `standalone/${fileSlug}`;

  if (options.onAfterSave) {
    await options.onAfterSave();
  } else {
    notifyPostsChange({ type: 'create', relPath: relFilePath, slug: postSlug });
  }

  return {
    status: 200,
    payload: {
      success: true,
      message:
        type === 'series'
          ? `Stored in ${relDir}/${cleanFilename} (Series: "${cleanSeries}", Part ${episodeNum} of ${frontmatter.seriesTotal})`
          : `Stored in ${relDir}/${cleanFilename}`,
      filePath: relFilePath,
      postSlug,
      url: currentBase ? `${currentBase}/blog/${postSlug}` : `/blog/${postSlug}`,
      series: cleanSeries,
      episode: episodeNum,
      totalEpisodes: frontmatter.seriesTotal,
      audioGenerated: false,
      hasSubtitles: false,
      mtime: fs.existsSync(targetFilePath) ? fs.statSync(targetFilePath).mtimeMs : undefined,
    },
  };
}
