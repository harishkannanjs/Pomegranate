import { glob } from 'astro/loaders';
import fs from 'node:fs';
import path from 'node:path';
import { parsePostFile } from './posts/reader';

/**
 * Formats a slug, folder name, or filename into a human-readable title.
 * Handles kebab-case, snake_case, leading numbering, and common security/dev acronyms.
 */
export function formatTitleFromSlug(slug: string): string {
  // Strip file extension if present
  let clean = slug.replace(/\.(md|mdx)$/i, '');

  // Strip leading numbering prefixes: "01-", "01_", "1-", "part-1-", "part_1_"
  clean = clean.replace(/^(?:part[-_]?)?\d+[-_]/i, '');

  // Replace dashes and underscores with spaces
  clean = clean.replace(/[-_]+/g, ' ').trim();

  // Acronyms and technical terms to preserve exact uppercase/special casing
  const specialWords: Record<string, string> = {
    alpc: 'ALPC',
    ipc: 'IPC',
    dr0: 'DR0',
    dr1: 'DR1',
    dr2: 'DR2',
    dr3: 'DR3',
    dr6: 'DR6',
    dr7: 'DR7',
    pte: 'PTE',
    cpu: 'CPU',
    pid: 'PID',
    api: 'API',
    rpc: 'RPC',
    dll: 'DLL',
    cli: 'CLI',
    toc: 'TOC',
    ui: 'UI',
    x86: 'x86',
    'x86-64': 'x86-64',
    x64: 'x64',
    arm64: 'ARM64',
    rust: 'Rust',
    linux: 'Linux',
    windows: 'Windows',
    hyperv: 'Hyper-V',
    'hyper-v': 'Hyper-V',
    ntoskrnl: 'ntoskrnl.exe',
  };

  const lowerArticles = new Set([
    'a', 'an', 'the', 'and', 'but', 'or', 'for', 'nor', 'on', 'at', 'to', 'from', 'by', 'of', 'in'
  ]);

  return clean
    .split(/\s+/)
    .filter(Boolean)
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (specialWords[lower]) return specialWords[lower];
      if (index > 0 && lowerArticles.has(lower)) return lower;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

/**
 * Extracts numeric part from filename prefix if present.
 * e.g. "01-kernel-alpc-race.mdx" -> 1
 * "part-2-dr7.md" -> 2
 */
export function extractPartNumber(filename: string): number | null {
  const clean = filename.replace(/\.(md|mdx)$/i, '');
  const match = clean.match(/^(?:part[-_]?)?(\d+)(?:[-_]|$)/i);
  if (match) {
    const num = parseInt(match[1], 10);
    if (!isNaN(num) && num > 0) return num;
  }
  return null;
}

/**
 * Dynamically infers and augments blog post metadata based on location:
 * - Inside Blogs/series/<seriesName>/... -> dynamically sets series, seriesPart, seriesTotal, and title
 * - Inside Blogs/standalone/... -> dynamically clears series fields, sets standalone title
 * - Missing title, pubDate, description, tags, or draft are safely auto-inferred
 */
export function enhanceBlogData(
  id: string,
  rawFrontmatter: Record<string, any>,
  filePath: string
): Record<string, any> {
  if (filePath && fs.existsSync(filePath)) {
    try {
      const record = parsePostFile(filePath);
      return {
        ...rawFrontmatter,
        title: record.title,
        description: record.description,
        pubDate: record.pubDate,
        ...(record.updatedDate ? { updatedDate: record.updatedDate } : {}),
        tags: record.tags,
        draft: record.draft,
        ...(record.heroImage ? { heroImage: record.heroImage } : {}),
        ...(record.series ? {
          series: record.series,
          seriesPart: record.seriesPart,
          seriesTotal: record.seriesTotal,
        } : {}),
        words: record.wordCount,
        ...(record.changelog ? { changelog: record.changelog } : {}),
        ...(record.canonicalUrl ? { canonicalUrl: record.canonicalUrl } : {}),
        ...(record.importedFrom ? { importedFrom: record.importedFrom } : {}),
        ...(record.importId ? { importId: record.importId } : {}),
      };
    } catch {}
  }

  const data = { ...rawFrontmatter };
  const normalizedPath = filePath.replace(/\\/g, '/');
  const normalizedId = id.replace(/\\/g, '/');
  const isSeries = normalizedId.toLowerCase().startsWith('series/') || /\/blogs\/series\//i.test(normalizedPath);
  const isStandalone = normalizedId.toLowerCase().startsWith('standalone/') || /\/blogs\/standalone\//i.test(normalizedPath);

  const leafFilename = path.basename(filePath);

  // Read file content once for metadata extraction & word count
  let contentWithoutFrontmatter = '';
  try {
    if (filePath && fs.existsSync(filePath)) {
      const rawFile = fs.readFileSync(filePath, 'utf-8');
      contentWithoutFrontmatter = rawFile.replace(/^---[\s\S]*?---/, '');
    }
  } catch {}

  // Dynamic Title: frontmatter title takes priority, then leading markdown H1, then filename
  if (!data.title || typeof data.title !== 'string' || data.title.trim() === '') {
    const h1Match = contentWithoutFrontmatter.match(/^#\s+(.+)$/m);
    if (h1Match && h1Match[1].trim()) {
      data.title = h1Match[1].trim();
    } else {
      data.title = formatTitleFromSlug(leafFilename);
    }
  }

  if (isSeries) {
    // Determine series folder name
    let seriesFolderName = '';
    if (normalizedId.startsWith('series/')) {
      const segs = normalizedId.split('/');
      if (segs.length > 1) seriesFolderName = segs[1];
    } else {
      const match = normalizedPath.match(/\/Blogs\/series\/([^/]+)/i);
      if (match) seriesFolderName = match[1];
    }

    // Dynamic Series Name
    if (!data.series) {
      data.series = formatTitleFromSlug(seriesFolderName || 'Series');
    }

    // Scan sibling files in the same series folder to count total and resolve sequence
    const seriesDir = path.dirname(filePath);
    let siblingFiles: string[] = [];
    try {
      if (fs.existsSync(seriesDir)) {
        siblingFiles = fs.readdirSync(seriesDir)
          .filter((f) => /\.(md|mdx)$/i.test(f))
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
      }
    } catch {}

    const totalSiblings = siblingFiles.length > 0 ? siblingFiles.length : 1;

    // Series Part Number: Check frontmatter, episode tags, filename prefix, or file index
    if (data.seriesPart === undefined || data.seriesPart === null) {
      if (Array.isArray(data.tags)) {
        const epTag = data.tags.find((t: any) => typeof t === 'string' && /^episode-\d+$/i.test(t));
        if (epTag) {
          const parsed = parseInt(epTag.replace(/^episode-/i, ''), 10);
          if (!isNaN(parsed) && parsed > 0) {
            data.seriesPart = parsed;
          }
        }
      }
    }

    if (data.seriesPart === undefined || data.seriesPart === null) {
      const parsedPart = extractPartNumber(leafFilename);
      if (parsedPart !== null) {
        data.seriesPart = parsedPart;
      } else {
        const fileIdx = siblingFiles.indexOf(leafFilename);
        data.seriesPart = fileIdx !== -1 ? fileIdx + 1 : 1;
      }
    }

    // Ensure episode tag is present in data.tags
    if (data.seriesPart !== undefined && data.seriesPart !== null) {
      const epTag = `episode-${data.seriesPart}`;
      if (Array.isArray(data.tags)) {
        if (!data.tags.includes(epTag)) {
          data.tags.push(epTag);
        }
      } else {
        data.tags = [epTag];
      }
    }

    // Determine max part and max seriesTotal across all files in this series folder
    let maxSiblingPart = totalSiblings;
    let maxExplicitTotal = 0;
    for (const sib of siblingFiles) {
      try {
        const sibPath = path.join(seriesDir, sib);
        const rawContent = fs.readFileSync(sibPath, 'utf-8');
        const match = rawContent.match(/seriesPart:\s*(\d+)/i) || rawContent.match(/episode-(\d+)/i);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > maxSiblingPart) maxSiblingPart = num;
        }
        const totalMatch = rawContent.match(/seriesTotal:\s*(\d+)/i);
        if (totalMatch) {
          const tNum = parseInt(totalMatch[1], 10);
          if (!isNaN(tNum) && tNum > maxExplicitTotal) maxExplicitTotal = tNum;
        }
      } catch {}
    }

    // Series Total: respects explicit user specification, or highest known episode count
    const explicitTotal = (typeof data.seriesTotal === 'number' && data.seriesTotal > 0) ? data.seriesTotal : maxExplicitTotal;
    data.seriesTotal = Math.max(explicitTotal || 0, totalSiblings, maxSiblingPart, data.seriesPart || 1);
  } else if (isStandalone) {
    // Standalone writeup - ensure no dangling series fields so schema refinement passes
    delete data.series;
    delete data.seriesPart;
    delete data.seriesTotal;
  } else {
    // Other root posts - if series explicitly specified in frontmatter, ensure part & total exist
    if (data.series) {
      data.seriesPart = typeof data.seriesPart === 'number' && data.seriesPart > 0 ? data.seriesPart : 1;
      data.seriesTotal = typeof data.seriesTotal === 'number' && data.seriesTotal >= data.seriesPart ? data.seriesTotal : Math.max(data.seriesPart, 1);
    } else {
      delete data.series;
      delete data.seriesPart;
      delete data.seriesTotal;
    }
  }

  // Exact word count calculated directly from actual file content (no guesswork)
  if (data.words === undefined) {
    try {
      const wordCount = contentWithoutFrontmatter
        .replace(/<[^>]*>/g, '')
        .replace(/[#*`~_\[\]()]/g, '')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length;
      data.words = wordCount;
    } catch {
      data.words = 0;
    }
  }

  // Description fallback
  if (!data.description || typeof data.description !== 'string' || data.description.trim() === '') {
    const paragraphs = contentWithoutFrontmatter
      .split(/\n\s*\n/)
      .map((p) => p.replace(/<[^>]*>/g, '').replace(/[#*`~_\[\]()]/g, '').trim())
      .filter((p) => p.length > 20 && !p.startsWith('#'));
    if (paragraphs.length > 0) {
      data.description = paragraphs[0].slice(0, 160).trim() + (paragraphs[0].length > 160 ? '...' : '');
    } else {
      data.description = `Notes and article on ${data.title}.`;
    }
  }

  // Publication date fallback
  if (!data.pubDate) {
    try {
      if (filePath && fs.existsSync(filePath)) {
        const stat = fs.statSync(filePath);
        data.pubDate = stat.birthtime || stat.mtime || new Date();
      } else {
        data.pubDate = new Date();
      }
    } catch {
      data.pubDate = new Date();
    }
  }

  // Tags fallback
  if (!data.tags || !Array.isArray(data.tags) || data.tags.length === 0) {
    if (isSeries && data.series) {
      const tagSlug = String(data.series)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      data.tags = [tagSlug || 'series'];
    } else {
      data.tags = ['general'];
    }
  }

  // Draft fallback
  data.draft = Boolean(data.draft);

  return data;
}

const BLOG_FILE_EXT_RE = /\.(md|mdx)$/i;

function pathKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Recursively collects every Markdown/MDX source file currently present under Blogs/.
 */
function collectBlogFileKeys(blogsAbsDir: string): Set<string> {
  const keys = new Set<string>();
  const walk = (dir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (BLOG_FILE_EXT_RE.test(entry.name)) {
        keys.add(pathKey(fullPath));
      }
    }
  };
  walk(blogsAbsDir);
  return keys;
}

/**
 * Removes content-store entries whose backing Markdown file no longer exists on disk.
 * Astro's glob loader early-returns when the base directory currently matches zero files,
 * leaving previously cached entries behind; this sweep guarantees deleted posts vanish.
 */
function cleanupStaleStoreEntries(store: any, blogsAbsDir: string): void {
  if (!store || typeof store.keys !== 'function' || typeof store.get !== 'function') return;

  let existingFiles: Set<string>;
  try {
    existingFiles = collectBlogFileKeys(blogsAbsDir);
  } catch {
    return;
  }

  for (const key of Array.from(store.keys() as Iterable<string>)) {
    const entry = store.get(key);
    const id = String(entry?.id || key || '');
    let filePresent = false;

    if (entry?.filePath) {
      filePresent = existingFiles.has(pathKey(path.resolve(process.cwd(), entry.filePath)));
    } else if (id) {
      const cleanId = id.replace(BLOG_FILE_EXT_RE, '').replace(/^\/+/, '');
      filePresent =
        existingFiles.has(pathKey(path.resolve(blogsAbsDir, `${cleanId}.md`))) ||
        existingFiles.has(pathKey(path.resolve(blogsAbsDir, `${cleanId}.mdx`)));
    }

    if (!filePresent) {
      try {
        store.delete(key);
      } catch {}
    }
  }
}

/**
 * Creates the Astro 5 Content Layer loader that points to `./Blogs` at repository root
 * and dynamically intercepts `parseData` to enrich entries.
 */
export function createBlogLoader() {
  // Support both ./Blogs and ./blogs casing across Windows and Linux environments
  let blogsBase = './Blogs';
  if (!fs.existsSync(path.resolve(process.cwd(), 'Blogs')) && fs.existsSync(path.resolve(process.cwd(), 'blogs'))) {
    blogsBase = './blogs';
  }
  const blogsAbsDir = path.resolve(process.cwd(), blogsBase);
  const baseLoader = glob({ pattern: '**/*.{md,mdx}', base: blogsBase });
  let latestContext: any = null;
  let resyncInFlight: Promise<void> | null = null;
  let resyncQueued = false;

  const touchRoutes = () => {
    try {
      const routes = [
        path.resolve(process.cwd(), 'src', 'pages', 'blog', '[...slug].astro'),
        path.resolve(process.cwd(), 'src', 'pages', 'index.astro'),
        path.resolve(process.cwd(), 'src', 'pages', 'about.astro'),
      ];
      const now = new Date();
      for (const r of routes) {
        if (fs.existsSync(r)) {
          try {
            fs.utimesSync(r, now, now);
          } catch {}
        }
      }
    } catch {}
  };

  // Re-run the loader through Astro's serialized Content Layer queue when available so
  // watcher events never race with API-triggered syncs or stack duplicate listeners.
  const runSerializedSync = async (): Promise<boolean> => {
    try {
      const { pathToFileURL } = await import('node:url');
      const clPath = path.resolve(process.cwd(), 'node_modules/astro/dist/content/content-layer.js');
      if (!fs.existsSync(clPath)) return false;
      const clModule: any = await import(/* @vite-ignore */ pathToFileURL(clPath).href);
      const clInstance = clModule?.globalContentLayer?.get?.();
      if (clInstance && typeof clInstance.sync === 'function') {
        await clInstance.sync();
        return true;
      }
    } catch {}
    return false;
  };

  const resyncFromDisk = (): Promise<void> => {
    if (resyncInFlight) {
      resyncQueued = true;
      return resyncInFlight;
    }

    resyncInFlight = (async () => {
      do {
        resyncQueued = false;
        let synced = false;
        try {
          synced = await runSerializedSync();
        } catch {}

        if (!synced && latestContext) {
          // Fallback for environments without the global Content Layer singleton
          try {
            await baseLoader.load(latestContext);
            cleanupStaleStoreEntries(latestContext.store, blogsAbsDir);
          } catch (err: any) {
            latestContext.logger?.error(`[dynamic-blogs-root-loader] Error reloading blog entries: ${err.message}`);
          }
        }

        touchRoutes();
      } while (resyncQueued);
    })().finally(() => {
      resyncInFlight = null;
    });

    return resyncInFlight;
  };

  return {
    name: 'dynamic-blogs-root-loader',
    load: async (context: any) => {
      latestContext = context;

      if (!(context.parseData as any)?.__pomegranateEnriched) {
        const originalParseData = context.parseData;
        const wrappedParseData = async (props: { id: string; data: Record<string, any>; filePath?: string }) => {
          const enhanced = enhanceBlogData(props.id, props.data, props.filePath || '');
          return originalParseData({
            ...props,
            data: enhanced,
          });
        };
        (wrappedParseData as any).__pomegranateEnriched = true;
        context.parseData = wrappedParseData;
      }

      const result = await baseLoader.load(context);

      // Remove any cached entries whose source files are gone from Blogs/
      cleanupStaleStoreEntries(context.store, blogsAbsDir);

      // Safeguard against Astro 5's glob loader early exit when the base directory starts
      // with 0 files (it skips registering its own watchers in that case). Astro clears
      // tracked listeners at the start of every full sync, so attach fresh listeners here.
      if (context.watcher) {
        if (fs.existsSync(blogsAbsDir)) {
          context.watcher.add(blogsAbsDir);
        }
        const originalContext = context;
        let debounceTimer: ReturnType<typeof setTimeout> | null = null;

        const handleBlogChange = (changedPath: string) => {
          const norm = String(changedPath || '').replace(/\\/g, '/');
          if (!/(^|\/)blogs\//i.test(norm) || !BLOG_FILE_EXT_RE.test(norm)) return;
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            debounceTimer = null;
            resyncFromDisk().catch((err: any) => {
              originalContext.logger?.error?.(`[dynamic-blogs-root-loader] Error resyncing blog entries: ${err?.message || err}`);
            });
          }, 300);
        };

        context.watcher.on('add', handleBlogChange);
        context.watcher.on('change', handleBlogChange);
        context.watcher.on('unlink', handleBlogChange);
      }

      return result;
    },
  };
}
