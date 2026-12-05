import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { moveToTrash } from '../trash';
import { notifyPostsChange } from '../posts/mutations';
import type { ImportManifest } from './types';

export interface UndoImportResult {
  success: boolean;
  importId: string;
  trashedFiles: string[];
  trashedImages: string[];
  errors: string[];
}

/**
 * Undoes an import batch recorded in `.pomegranate/imports/<id>.json` by moving
 * created posts into the existing `.trash/` buffer and archiving imported images into `.trash/imported/<id>/`.
 */
export async function undoImport(
  importId: string,
  options: { cwd?: string; onAfterUndo?: () => Promise<void> } = {}
): Promise<UndoImportResult> {
  const cwd = options.cwd ? path.resolve(options.cwd) : process.cwd();
  if (!importId || !/^[a-zA-Z0-9_-]+$/.test(importId)) {
    throw new Error('Invalid import ID');
  }

  const manifestPath = path.resolve(cwd, '.pomegranate', 'imports', `${importId}.json`);
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Import manifest not found: ${importId}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as ImportManifest;
  if (manifest.undoneAt) {
    return {
      success: true,
      importId,
      trashedFiles: [],
      trashedImages: [],
      errors: [],
    };
  }

  const trashedFiles: string[] = [];
  const trashedImages: string[] = [];
  const errors: string[] = [];

  // Move created blog markdown files to existing .trash/
  for (const relPath of manifest.files || []) {
    try {
      const normalized = path.normalize(relPath).replace(/\\/g, '/');
      if (
        (!normalized.startsWith('Blogs/standalone/') && !normalized.startsWith('Blogs/series/')) ||
        normalized.includes('..')
      ) {
        continue;
      }
      const absPath = path.resolve(cwd, normalized);
      if (!fs.existsSync(absPath)) continue;

      let title = path.basename(normalized).replace(/\.(md|mdx)$/i, '');
      try {
        const raw = fs.readFileSync(absPath, 'utf-8');
        const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
        if (fm) {
          const parsed = yaml.load(fm[1]) as Record<string, any> | null;
          if (parsed?.title) title = String(parsed.title);
        }
      } catch {}

      // Temporarily ensure moveToTrash operates relative to cwd
      if (cwd === process.cwd()) {
        await moveToTrash(normalized, { title });
      } else {
        const trashFilesDir = path.resolve(cwd, '.trash', 'files');
        fs.mkdirSync(trashFilesDir, { recursive: true });
        const metaPath = path.resolve(cwd, '.trash', 'metadata.json');
        let meta: Record<string, any> = {};
        if (fs.existsSync(metaPath)) {
          try {
            meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
          } catch {}
        }
        const trashId = `trash_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const storedFileName = `${trashId}-${path.basename(normalized)}`;
        fs.copyFileSync(absPath, path.join(trashFilesDir, storedFileName));
        fs.unlinkSync(absPath);
        meta[trashId] = {
          id: trashId,
          originalRelPath: normalized,
          storedFileName,
          trashedAt: Date.now(),
          expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
          title,
          audioFiles: [],
          manifestEntry: null,
          postSlug: '',
        };
        fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf-8');
      }

      trashedFiles.push(normalized);

      // Remove empty series directory if needed
      if (normalized.startsWith('Blogs/series/')) {
        const dir = path.dirname(absPath);
        try {
          if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
            fs.rmdirSync(dir);
          }
        } catch {}
      }
    } catch (err: any) {
      errors.push(`${relPath}: ${err?.message || 'trash failed'}`);
    }
  }

  // Move created images into .trash/imported/<importId>/ and remove empty dirs
  const publicImportedRoot = path.resolve(cwd, 'public', 'imported');
  for (const imgRel of manifest.images || []) {
    try {
      const normalized = path.normalize(imgRel).replace(/\\/g, '/');
      if (!normalized.startsWith('public/imported/') || normalized.includes('..')) continue;
      const absImg = path.resolve(cwd, normalized);
      if (!fs.existsSync(absImg)) continue;

      const relInsideImported = path.relative(publicImportedRoot, absImg);
      const trashImgDest = path.resolve(cwd, '.trash', 'imported', importId, relInsideImported);
      fs.mkdirSync(path.dirname(trashImgDest), { recursive: true });
      fs.copyFileSync(absImg, trashImgDest);
      fs.unlinkSync(absImg);
      trashedImages.push(normalized);

      // Clean up empty post image directory
      const parentDir = path.dirname(absImg);
      try {
        if (parentDir !== publicImportedRoot && fs.existsSync(parentDir) && fs.readdirSync(parentDir).length === 0) {
          fs.rmdirSync(parentDir);
        }
      } catch {}
    } catch (err: any) {
      errors.push(`${imgRel}: ${err?.message || 'image trash failed'}`);
    }
  }

  manifest.undoneAt = new Date().toISOString();
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf-8');

  notifyPostsChange({ type: 'undo-import' });
  if (options.onAfterUndo) {
    await options.onAfterUndo();
  }

  return {
    success: errors.length === 0,
    importId,
    trashedFiles,
    trashedImages,
    errors,
  };
}
