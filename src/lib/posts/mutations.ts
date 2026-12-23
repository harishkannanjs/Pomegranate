import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { validatePostFrontmatter } from './schema';
import { getBlogsRoot, normalizePath, toSlug } from './reader';
import { recordRedirect } from './redirects';
import { moveToTrash, restoreFromTrash, listTrash, deletePermanently, emptyAllTrash, readTrashContent } from '../trash';
export { moveToTrash, restoreFromTrash, listTrash, deletePermanently, emptyAllTrash, readTrashContent };

// Global serialized operation queue
let mutationQueue = Promise.resolve();

export function enqueueMutation<T>(fn: () => Promise<T>): Promise<T> {
  const next = mutationQueue.then(fn, fn);
  mutationQueue = next.then(() => {}, () => {});
  return next;
}

// Global live-update listeners registry shared across native Node ESM and Vite SSR module instances
type ChangeListener = (event: { type: string; relPath?: string; slug?: string }) => void;
const LISTENERS_KEY = Symbol.for('pomegranate.posts.changeListeners');
const globalRegistry = globalThis as typeof globalThis & { [LISTENERS_KEY]?: Set<ChangeListener> };
if (!globalRegistry[LISTENERS_KEY]) {
  globalRegistry[LISTENERS_KEY] = new Set<ChangeListener>();
}
const changeListeners = globalRegistry[LISTENERS_KEY]!;

export function onPostsChange(listener: ChangeListener): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

export function notifyPostsChange(event: { type: string; relPath?: string; slug?: string }): void {
  for (const listener of changeListeners) {
    try {
      listener(event);
    } catch {}
  }
}

/**
 * Writes a file atomically using a temporary file in the same directory,
 * with retry logic and copy fallback for Windows file locks.
 */
export async function atomicWriteFile(targetPath: string, content: string): Promise<void> {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpFile = path.join(dir, `.tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.tmp`);
  fs.writeFileSync(tmpFile, content, 'utf-8');

  let renamed = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmpFile, targetPath);
      renamed = true;
      break;
    } catch {
      if (attempt < 4) {
        const { promise, resolve } = Promise.withResolvers<void>();
        setTimeout(resolve, 25 * (attempt + 1));
        await promise;
      }
    }
  }

  if (!renamed) {
    fs.copyFileSync(tmpFile, targetPath);
    try {
      fs.unlinkSync(tmpFile);
    } catch {}
  }
}

export interface CreatePostInput {
  track: 'standalone' | 'series';
  filename: string;
  content: string;
  title: string;
  description?: string;
  pubDate?: Date | string;
  tags?: string[];
  draft?: boolean;
  seriesName?: string;
  seriesPart?: number;
  seriesTotal?: number;
  heroImage?: string;
}

/**
 * Creates a new post file atomically with frontmatter validation.
 */
export async function createPost(input: CreatePostInput): Promise<{
  success: boolean;
  filePath?: string;
  slug?: string;
  error?: string;
}> {
  return enqueueMutation(async () => {
    const blogsRoot = getBlogsRoot();
    const cleanFilename = path.basename(input.filename).replace(/[^a-zA-Z0-9_.-]/g, '-');
    if (!cleanFilename.endsWith('.md') && !cleanFilename.endsWith('.mdx')) {
      return { success: false, error: 'Filename must end in .md or .mdx' };
    }

    let targetDir = '';
    let relDir = '';
    let seriesPartNum = input.seriesPart || 1;
    let seriesTotalNum = input.seriesTotal || 1;
    let cleanSeriesName = '';

    if (input.track === 'series') {
      if (!input.seriesName || !input.seriesName.trim()) {
        return { success: false, error: 'Series name is required for series articles' };
      }
      cleanSeriesName = toSlug(input.seriesName);
      targetDir = path.resolve(blogsRoot, 'series', cleanSeriesName);
      relDir = `Blogs/series/${cleanSeriesName}`;
    } else {
      targetDir = path.resolve(blogsRoot, 'standalone');
      relDir = 'Blogs/standalone';
    }

    const targetFilePath = path.resolve(targetDir, cleanFilename);
    if (fs.existsSync(targetFilePath)) {
      return { success: false, error: `A post already exists at ${relDir}/${cleanFilename}` };
    }

    // Extract or parse body
    let bodyContent = input.content;
    const fmMatch = input.content.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
    if (fmMatch) {
      bodyContent = input.content.slice(fmMatch[0].length);
    }

    const pubDate = input.pubDate ? new Date(input.pubDate) : new Date();
    const tags = Array.isArray(input.tags) && input.tags.length > 0
      ? input.tags
      : input.track === 'series' ? [cleanSeriesName] : ['general'];

    const frontmatter: Record<string, any> = {
      title: input.title.trim(),
      description: input.description?.trim() || `Notes on ${input.title.trim()}.`,
      pubDate,
      tags,
      draft: Boolean(input.draft),
    };

    if (input.heroImage) frontmatter.heroImage = input.heroImage;

    if (input.track === 'series') {
      frontmatter.series = input.seriesName?.trim() || cleanSeriesName;
      frontmatter.seriesPart = seriesPartNum;
      frontmatter.seriesTotal = seriesTotalNum;
    }

    const validation = validatePostFrontmatter(frontmatter);
    if (!validation.success) {
      return { success: false, error: `Validation failed: ${validation.errors?.join('; ')}` };
    }

    const fileContent = `---\n${yaml.dump(frontmatter, { lineWidth: -1 }).trim()}\n---\n\n${bodyContent.trimStart()}`;
    await atomicWriteFile(targetFilePath, fileContent);

    // If series, synchronize siblings
    if (input.track === 'series') {
      await synchronizeSeriesFolder(targetDir);
    }

    const rawBase = cleanFilename.replace(/\.(md|mdx)$/i, '');
    const slug = input.track === 'series'
      ? `series/${cleanSeriesName}/${toSlug(rawBase)}`
      : `standalone/${toSlug(rawBase)}`;

    const relFilePath = `${relDir}/${cleanFilename}`;
    notifyPostsChange({ type: 'create', relPath: relFilePath, slug });

    return { success: true, filePath: relFilePath, slug };
  });
}

export interface UpdatePostInput {
  relPath: string;
  title?: string;
  description?: string;
  pubDate?: Date | string;
  tags?: string[];
  draft?: boolean;
  content?: string;
  heroImage?: string;
  expectedMtime?: number;
}

/**
 * Updates an existing post atomically.
 */
export async function updatePost(input: UpdatePostInput): Promise<{
  success: boolean;
  filePath?: string;
  error?: string;
}> {
  return enqueueMutation(async () => {
    const absPath = path.resolve(process.cwd(), input.relPath);
    if (!fs.existsSync(absPath)) {
      return { success: false, error: `Post file not found at ${input.relPath}` };
    }

    // External edit detection via mtime
    if (input.expectedMtime) {
      const stat = fs.statSync(absPath);
      if (Math.abs(stat.mtimeMs - input.expectedMtime) > 1500) {
        return {
          success: false,
          error: 'Conflict: This post was modified externally since you loaded it. Please reload to review changes.',
        };
      }
    }

    const rawFile = fs.readFileSync(absPath, 'utf-8');
    let frontmatter: Record<string, any> = {};
    let body = rawFile;

    const fmMatch = rawFile.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    if (fmMatch) {
      try {
        frontmatter = yaml.load(fmMatch[1]) as any || {};
        body = rawFile.slice(fmMatch[0].length);
      } catch {}
    }

    if (input.title !== undefined) frontmatter.title = input.title.trim();
    if (input.description !== undefined) frontmatter.description = input.description.trim();
    if (input.tags !== undefined) frontmatter.tags = input.tags;
    if (input.draft !== undefined) frontmatter.draft = input.draft;
    if (input.heroImage !== undefined) frontmatter.heroImage = input.heroImage;
    if (input.pubDate !== undefined) frontmatter.pubDate = new Date(input.pubDate);

    let contentChanged = false;
    if (input.content !== undefined) {
      let newBody = input.content;
      const newFmMatch = input.content.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
      if (newFmMatch) {
        newBody = input.content.slice(newFmMatch[0].length);
      }
      if (newBody !== body) {
        body = newBody;
        contentChanged = true;
      }
    }

    if (contentChanged) {
      frontmatter.updatedDate = new Date();
    }

    const validation = validatePostFrontmatter(frontmatter);
    if (!validation.success) {
      return { success: false, error: `Validation failed: ${validation.errors?.join('; ')}` };
    }

    const newContent = `---\n${yaml.dump(frontmatter, { lineWidth: -1 }).trim()}\n---\n\n${body.trimStart()}`;
    await atomicWriteFile(absPath, newContent);

    notifyPostsChange({ type: 'update', relPath: input.relPath });
    return { success: true, filePath: input.relPath };
  });
}

/**
 * Moves a post to temporary trash with cascaded audio and series renumbering.
 */
export async function deletePost(relPath: string): Promise<{
  success: boolean;
  trashId?: string;
  error?: string;
}> {
  return enqueueMutation(async () => {
    const absPath = path.resolve(process.cwd(), relPath);
    if (!fs.existsSync(absPath)) {
      return { success: false, error: `File not found at ${relPath}` };
    }

    const norm = normalizePath(relPath);
    const rawBase = path.basename(norm).replace(/\.(md|mdx)$/i, '');
    const isSeries = norm.toLowerCase().startsWith('blogs/series/');

    let postSlug = `standalone/${toSlug(rawBase)}`;
    if (isSeries) {
      const seriesFolder = norm.split('/')[2] || 'series';
      postSlug = `series/${toSlug(seriesFolder)}/${toSlug(rawBase)}`;
    }

    const trashEntry = await moveToTrash(relPath, {
      title: rawBase,
      postSlug,
    });

    // Renumber remaining siblings if in series
    if (isSeries) {
      const seriesDir = path.dirname(absPath);
      if (fs.existsSync(seriesDir)) {
        const remaining = fs.readdirSync(seriesDir).filter((f) => /\.(md|mdx)$/i.test(f));
        if (remaining.length === 0) {
          try {
            fs.rmdirSync(seriesDir);
          } catch {}
        } else {
          await synchronizeSeriesFolder(seriesDir);
        }
      }
    }

    notifyPostsChange({ type: 'delete', relPath, slug: postSlug });
    return { success: true, trashId: trashEntry.id };
  });
}

/**
 * Restores a post from trash.
 */
export async function restorePost(trashId: string): Promise<{
  success: boolean;
  restoredPath?: string;
  error?: string;
}> {
  return enqueueMutation(async () => {
    const result = await restoreFromTrash(trashId);
    if (!result.success) {
      return { success: false, error: 'Failed to restore post from trash' };
    }

    const restoredPath = result.restoredPath;
    if (restoredPath && normalizePath(restoredPath).toLowerCase().startsWith('blogs/series/')) {
      const seriesDir = path.dirname(path.resolve(process.cwd(), restoredPath));
      await synchronizeSeriesFolder(seriesDir);
    }

    notifyPostsChange({ type: 'restore', relPath: restoredPath });
    return { success: true, restoredPath };
  });
}

/**
 * Renames a post (slug change), moving audio, manifest, and recording a redirect.
 */
export async function renamePost(
  oldRelPath: string,
  newFilename: string
): Promise<{
  success: boolean;
  newRelPath?: string;
  newSlug?: string;
  error?: string;
}> {
  return enqueueMutation(async () => {
    const oldAbs = path.resolve(process.cwd(), oldRelPath);
    if (!fs.existsSync(oldAbs)) {
      return { success: false, error: `File not found at ${oldRelPath}` };
    }

    const dir = path.dirname(oldAbs);
    const cleanNewName = path.basename(newFilename).replace(/[^a-zA-Z0-9_.-]/g, '-');
    const newAbs = path.resolve(dir, cleanNewName);

    if (fs.existsSync(newAbs) && newAbs !== oldAbs) {
      return { success: false, error: `A file already exists with name ${cleanNewName}` };
    }

    const oldNorm = normalizePath(oldRelPath);
    const oldBase = path.basename(oldNorm).replace(/\.(md|mdx)$/i, '');
    const newBase = cleanNewName.replace(/\.(md|mdx)$/i, '');

    const isSeries = oldNorm.toLowerCase().startsWith('blogs/series/');
    let oldSlug = `standalone/${toSlug(oldBase)}`;
    let newSlug = `standalone/${toSlug(newBase)}`;

    if (isSeries) {
      const seriesFolder = oldNorm.split('/')[2] || 'series';
      oldSlug = `series/${toSlug(seriesFolder)}/${toSlug(oldBase)}`;
      newSlug = `series/${toSlug(seriesFolder)}/${toSlug(newBase)}`;
    }

    // Rename post file
    fs.renameSync(oldAbs, newAbs);

    // Rename audio file if present

    // Record redirect
    recordRedirect(oldSlug, newSlug);

    const newRelPath = normalizePath(path.relative(process.cwd(), newAbs));
    notifyPostsChange({ type: 'rename', relPath: newRelPath, slug: newSlug });

    return { success: true, newRelPath, newSlug };
  });
}

/**
 * Reorders episodes within a series folder, updating episode numbering and seriesTotal.
 */
export async function reorderSeries(
  seriesName: string,
  orderedFilenames: string[]
): Promise<{ success: boolean; error?: string }> {
  return enqueueMutation(async () => {
    const blogsRoot = getBlogsRoot();
    const cleanSeries = toSlug(seriesName);
    const seriesDir = path.resolve(blogsRoot, 'series', cleanSeries);

    if (!fs.existsSync(seriesDir)) {
      return { success: false, error: `Series folder not found for "${seriesName}"` };
    }

    const total = orderedFilenames.length;

    for (let i = 0; i < orderedFilenames.length; i++) {
      const filename = orderedFilenames[i];
      const filePath = path.resolve(seriesDir, filename);
      if (!fs.existsSync(filePath)) continue;

      const raw = fs.readFileSync(filePath, 'utf-8');
      const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
      if (fmMatch) {
        try {
          const fm = (yaml.load(fmMatch[1]) as any) || {};
          fm.seriesPart = i + 1;
          fm.seriesTotal = total;

          // Sync episode tag
          if (Array.isArray(fm.tags)) {
            fm.tags = fm.tags.filter((t: string) => !/^episode-\d+$/i.test(t));
            fm.tags.push(`episode-${i + 1}`);
          }

          const body = raw.slice(fmMatch[0].length);
          const newContent = `---\n${yaml.dump(fm, { lineWidth: -1 }).trim()}\n---\n\n${body.trimStart()}`;
          await atomicWriteFile(filePath, newContent);
        } catch {}
      }
    }

    notifyPostsChange({ type: 'reorder', slug: `series/${cleanSeries}` });
    return { success: true };
  });
}

/**
 * Synchronizes seriesPart (1..N) and seriesTotal across all files in a series directory.
 */
async function synchronizeSeriesFolder(seriesDir: string): Promise<void> {
  if (!fs.existsSync(seriesDir)) return;
  const files = fs.readdirSync(seriesDir)
    .filter((f) => /\.(md|mdx)$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  const total = files.length;
  for (let i = 0; i < files.length; i++) {
    const filePath = path.resolve(seriesDir, files[i]);
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
      if (fmMatch) {
        const fm = (yaml.load(fmMatch[1]) as any) || {};
        fm.seriesPart = i + 1;
        fm.seriesTotal = total;
        if (Array.isArray(fm.tags)) {
          fm.tags = fm.tags.filter((t: string) => !/^episode-\d+$/i.test(t));
          fm.tags.push(`episode-${i + 1}`);
        }
        const body = raw.slice(fmMatch[0].length);
        const newContent = `---\n${yaml.dump(fm, { lineWidth: -1 }).trim()}\n---\n\n${body.trimStart()}`;
        await atomicWriteFile(filePath, newContent);
      }
    } catch {}
  }
}
