import fs from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';

export interface ExportFileEntry {
  /** Absolute path on disk (verified inside repo root, not a symlink) */
  absPath: string;
  /** POSIX forward-slash relative path inside the ZIP archive */
  zipPath: string;
  /** File size in bytes at enumeration time */
  size: number;
  /** File modification timestamp */
  mtime: Date;
}

/** Directories that must never be included in a codebase ZIP export. */
const EXCLUDED_DIR_NAMES = new Set([
  '.git',
  'node_modules',
  'dist',
  '.astro',
  '.pomegranate',
  '.blogly',
  '.trash',
  '.tesseract-cache',
  'tools',
  '.cache',
  'test-results',
  'playwright-report',
  '__pycache__',
]);

/** Directory name prefixes indicating temporary/browser scratch directories. */
const EXCLUDED_DIR_PREFIXES = ['.tmp', '.chrome', '.cdp'];

/** Exact filenames excluded across all directories. */
const EXCLUDED_FILE_NAMES = new Set([
  'bun.lockb',
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
  'dev-server.log',
]);

/** Environment template files that are safe and intentional to keep. */
const ALLOWED_ENV_FILES = new Set(['.env.example', '.env.sample', '.env.template']);

/** Extensions stored uncompressed (ZipPassThrough) for speed and low CPU usage. */
const INCOMPRESSIBLE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.avif',
  '.ico',
  '.woff',
  '.woff2',
  '.zip',
  '.gz',
  '.tgz',
  '.bz2',
  '.xz',
  '.br',
  '.7z',
  '.mp3',
  '.mp4',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.webm',
  '.mov',
  '.pdf',
  '.wasm',
  '.onnx',
]);

const STREAM_CHUNK_SIZE = 256 * 1024;
const OPEN_RETRY_ATTEMPTS = 3;
// DOS ZIP timestamps only support years 1980..2099 (in local time); pad by 1 day for TZ safety
const MIN_ZIP_MTIME = new Date('1980-01-02T00:00:00.000Z').getTime();
const MAX_ZIP_MTIME = new Date('2099-12-30T23:59:59.000Z').getTime();

function clampZipMtime(mtime: Date): Date {
  const ms = mtime.getTime();
  if (!Number.isFinite(ms) || ms < MIN_ZIP_MTIME || ms > MAX_ZIP_MTIME) {
    return new Date(Math.min(Math.max(Number.isFinite(ms) ? ms : Date.now(), MIN_ZIP_MTIME), MAX_ZIP_MTIME));
  }
  return mtime;
}

function toPosix(relPath: string): string {
  return relPath.split(path.sep).join('/');
}

function isInsideRoot(candidatePath: string, realRoot: string): boolean {
  const rel = path.relative(realRoot, candidatePath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function shouldExcludeDirectory(relPosixDir: string, dirName: string): boolean {
  const lowerName = dirName.toLowerCase();
  if (EXCLUDED_DIR_NAMES.has(lowerName)) return true;
  if (EXCLUDED_DIR_PREFIXES.some((prefix) => lowerName.startsWith(prefix))) return true;
  // Matches .gitignore: spike/**/dist/
  if (lowerName === 'dist' && (relPosixDir.startsWith('spike/') || relPosixDir === 'spike/dist')) {
    return true;
  }
  return false;
}

export function shouldExcludeFile(relPosixPath: string, fileName: string): boolean {
  const lowerName = fileName.toLowerCase();
  const lowerRel = relPosixPath.toLowerCase();

  // Environment secrets (allow .env.example / .sample / .template)
  if (lowerName === '.env' || (lowerName.startsWith('.env.') && !ALLOWED_ENV_FILES.has(lowerName))) {
    return true;
  }

  // Legacy & current local auth/credential JSON files at any depth
  if (
    (lowerName.startsWith('.pomegranate') || lowerName.startsWith('.blogly')) &&
    lowerName.endsWith('.json')
  ) {
    return true;
  }

  // Private keys / certificates
  if (
    lowerName.endsWith('.pem') ||
    lowerName.endsWith('.key') ||
    lowerName.endsWith('.p12') ||
    lowerName.endsWith('.pfx')
  ) {
    return true;
  }

  // Exact OS / lock / dev-log filenames
  if (EXCLUDED_FILE_NAMES.has(lowerName)) return true;

  // Logs
  if (
    lowerName.endsWith('.log') ||
    lowerName.startsWith('npm-debug.log') ||
    lowerName.startsWith('yarn-debug.log') ||
    lowerName.startsWith('yarn-error.log') ||
    lowerName.startsWith('pnpm-debug.log')
  ) {
    return true;
  }

  // Temp, backup, and editor swap files
  if (
    lowerName.startsWith('_tmp_') ||
    lowerName.startsWith('.tmp') ||
    lowerName.endsWith('.tmp') ||
    lowerName.endsWith('.temp') ||
    lowerName.endsWith('.bak') ||
    lowerName.endsWith('.swp') ||
    lowerName.endsWith('.swo')
  ) {
    return true;
  }

  // Large OCR & local voice model weights (.gitignore parity)
  if (lowerName.endsWith('.traineddata')) return true;
  if (lowerRel.startsWith('src/lib/audio/models/') && lowerName.endsWith('.onnx')) return true;

  // Neural listen spike build artifacts (.gitignore parity)
  if (lowerRel.startsWith('spike/') && lowerName.endsWith('.wav')) return true;

  return false;
}

/**
 * Recursively collects the full, up-to-date codebase rooted at `rootDir`,
 * excluding dependencies, build outputs, VCS metadata, local secrets/auth,
 * caches, model weights, and temporary/backup debris.
 * Symlinks are never followed.
 */
export function collectExportFiles(rootDir: string): ExportFileEntry[] {
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const entries: ExportFileEntry[] = [];

  const walk = (currentDir: string) => {
    let dirItems: fs.Dirent[];
    try {
      dirItems = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') return;
      throw err;
    }

    dirItems.sort((a, b) => a.name.localeCompare(b.name));

    for (const item of dirItems) {
      // Never follow symlinks (prevents cycles and root escape)
      if (item.isSymbolicLink()) continue;

      const absPath = path.join(currentDir, item.name);
      const relPosix = toPosix(path.relative(realRoot, absPath));
      if (!relPosix || relPosix.startsWith('..') || path.isAbsolute(relPosix)) continue;

      if (item.isDirectory()) {
        if (shouldExcludeDirectory(relPosix, item.name)) continue;
        walk(absPath);
        continue;
      }

      if (!item.isFile()) continue;
      if (shouldExcludeFile(relPosix, item.name)) continue;

      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(absPath);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'ENOENT') continue;
        throw err;
      }
      if (!stat.isFile() || stat.isSymbolicLink()) continue;

      let realFile: string;
      try {
        realFile = fs.realpathSync(absPath);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'ENOENT') continue;
        throw err;
      }
      if (!isInsideRoot(realFile, realRoot)) continue;

      entries.push({
        absPath: realFile,
        zipPath: relPosix,
        size: stat.size,
        mtime: stat.mtime,
      });
    }
  };

  walk(realRoot);
  return entries;
}

function waitForDrain(res: ServerResponse): Promise<void> {
  if (res.destroyed || res.writableEnded) return Promise.resolve();
  return new Promise((resolve) => {
    const cleanup = () => {
      res.off('drain', onEvent);
      res.off('close', onEvent);
      res.off('error', onEvent);
    };
    const onEvent = () => {
      cleanup();
      resolve();
    };
    res.once('drain', onEvent);
    res.once('close', onEvent);
    res.once('error', onEvent);
  });
}

async function openFileHandleWithRetry(absPath: string): Promise<fs.promises.FileHandle> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < OPEN_RETRY_ATTEMPTS; attempt++) {
    try {
      return await fs.promises.open(absPath, 'r');
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if ((code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') && attempt < OPEN_RETRY_ATTEMPTS - 1) {
        await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

/**
 * Streams a complete, freshly compressed ZIP archive of `rootDir` directly
 * to `res` using pure-JS `fflate` (no shell commands, no temp files).
 */
export async function streamSiteExportZip(
  rootDir: string,
  res: ServerResponse,
  downloadFilename = 'pomegranate-site-export.zip'
): Promise<{ fileCount: number; uncompressedBytes: number }> {
  const files = collectExportFiles(rootDir);
  if (files.length === 0) {
    throw new Error('No exportable files were found in the repository.');
  }

  const uncompressedBytes = files.reduce((sum, f) => sum + f.size, 0);
  const safeFilename = downloadFilename.replace(/[^a-zA-Z0-9._-]/g, '_') || 'pomegranate-site-export.zip';

  let aborted = false;
  let zipError: Error | null = null;
  let needsDrain = false;
  let streamFinalized = false;
  let resolveFinal!: () => void;
  let rejectFinal!: (err: Error) => void;

  const finalPromise = new Promise<void>((resolve, reject) => {
    resolveFinal = resolve;
    rejectFinal = reject;
  });
  // Prevent unhandledRejection if response errors before await finalPromise
  finalPromise.catch(() => {});

  const onResClose = () => {
    if (!res.writableEnded) {
      aborted = true;
      resolveFinal();
    }
  };
  const onResError = (err: Error) => {
    aborted = true;
    zipError = err;
    rejectFinal(err);
  };

  res.once('close', onResClose);
  res.once('error', onResError);

  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="${safeFilename}"`,
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Pragma: 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'X-Export-File-Count': String(files.length),
    'X-Export-Uncompressed-Bytes': String(uncompressedBytes),
  });

  const zip = new Zip((err, chunk, final) => {
    if (aborted) return;
    if (err) {
      zipError = err;
      aborted = true;
      rejectFinal(err);
      return;
    }
    if (chunk && chunk.byteLength > 0 && !res.destroyed && !res.writableEnded) {
      const buf = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      if (!res.write(buf)) {
        needsDrain = true;
      }
    }
    if (final) {
      streamFinalized = true;
      resolveFinal();
    }
  });

  const readBuffer = Buffer.allocUnsafe(STREAM_CHUNK_SIZE);

  try {
    for (const file of files) {
      if (aborted || res.destroyed) break;
      if (zipError) throw zipError;

      const ext = path.extname(file.zipPath).toLowerCase();
      const entry = INCOMPRESSIBLE_EXTENSIONS.has(ext)
        ? new ZipPassThrough(file.zipPath)
        : new ZipDeflate(file.zipPath, { level: 6 });

      entry.mtime = clampZipMtime(file.mtime);
      zip.add(entry);

      const handle = await openFileHandleWithRetry(file.absPath);
      try {
        let offset = 0;
        while (!aborted && !res.destroyed) {
          if (zipError) throw zipError;
          const { bytesRead } = await handle.read(readBuffer, 0, STREAM_CHUNK_SIZE, offset);
          if (bytesRead === 0) break;

          // Copy slice because fflate may inspect/emit synchronously before next read overwrites readBuffer
          const view = new Uint8Array(bytesRead);
          readBuffer.copy(view, 0, 0, bytesRead);
          entry.push(view, false);
          offset += bytesRead;

          if (needsDrain && !aborted && !res.destroyed) {
            needsDrain = false;
            await waitForDrain(res);
          }
        }
        if (!aborted && !res.destroyed) {
          entry.push(new Uint8Array(0), true);
          if (needsDrain && !aborted && !res.destroyed) {
            needsDrain = false;
            await waitForDrain(res);
          }
        }
      } finally {
        await handle.close().catch(() => {});
      }
    }

    if (!aborted && !res.destroyed) {
      if (zipError) throw zipError;
      zip.end();
      await finalPromise;
      if (!res.destroyed && !res.writableEnded) {
        res.end();
      }
    }
  } catch (err) {
    aborted = true;
    try {
      zip.terminate();
    } catch {}
    if (!res.destroyed && !res.writableEnded) {
      res.destroy(err instanceof Error ? err : new Error(String(err)));
    }
    throw err;
  } finally {
    res.off('close', onResClose);
    res.off('error', onResError);
    if (!streamFinalized && !res.destroyed && !res.writableEnded) {
      try {
        zip.terminate();
      } catch {}
    }
  }

  return { fileCount: files.length, uncompressedBytes };
}
