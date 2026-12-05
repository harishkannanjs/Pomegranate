import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates a clean, URL-safe file slug from a post title.
 */
export function slugifyTitle(title: string): string {
  const clean = String(title || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return clean || 'untitled';
}

export function slugifySeriesName(name: string): string {
  const clean = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'series';
}

export interface FilenameResolution {
  filename: string;
  slug: string;
  collision: boolean;
  originalFilename: string;
}

/**
 * Resolves a non-colliding `.md` filename inside `targetDir`, never overwriting
 * existing files on disk or files already planned in `plannedFiles`.
 * Suffixes `-imported`, then `-2`, `-3`, ...
 */
export function resolveUniqueFilename(
  titleOrSlug: string,
  targetDir: string,
  plannedFiles: Set<string> = new Set()
): FilenameResolution {
  const baseSlug = slugifyTitle(titleOrSlug.replace(/\.(md|mdx)$/i, ''));
  const originalFilename = `${baseSlug}.md`;

  const exists = (candidate: string): boolean => {
    const key = candidate.toLowerCase();
    if (plannedFiles.has(key)) return true;
    if (fs.existsSync(targetDir)) {
      try {
        const entries = fs.readdirSync(targetDir);
        if (entries.some((e) => e.toLowerCase() === key)) return true;
      } catch {}
    }
    return false;
  };

  if (!exists(originalFilename)) {
    return {
      filename: originalFilename,
      slug: baseSlug,
      collision: false,
      originalFilename,
    };
  }

  const importedName = `${baseSlug}-imported.md`;
  if (!exists(importedName)) {
    return {
      filename: importedName,
      slug: `${baseSlug}-imported`,
      collision: true,
      originalFilename,
    };
  }

  let n = 2;
  while (exists(`${baseSlug}-${n}.md`)) {
    n++;
  }
  const numberedName = `${baseSlug}-${n}.md`;
  return {
    filename: numberedName,
    slug: `${baseSlug}-${n}`,
    collision: true,
    originalFilename,
  };
}

/**
 * Checks whether a candidate filename already exists in `targetDir` on disk.
 */
export function checkFilenameExists(filename: string, targetDir: string): boolean {
  if (!fs.existsSync(targetDir)) return false;
  const clean = path.basename(filename).toLowerCase();
  try {
    return fs.readdirSync(targetDir).some((f) => f.toLowerCase() === clean);
  } catch {
    return false;
  }
}
