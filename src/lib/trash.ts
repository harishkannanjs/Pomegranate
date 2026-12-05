import fs from 'node:fs';
import path from 'node:path';

export interface TrashEntry {
  id: string;
  originalRelPath: string;
  storedFileName: string;
  trashedAt: number;
  expiresAt: number;
  title: string;
  audioFiles?: string[];
  manifestEntry?: any;
  postSlug?: string;
}

const TRASH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const TRASH_ROOT = path.resolve(process.cwd(), '.trash');
const METADATA_PATH = path.join(TRASH_ROOT, 'metadata.json');

function ensureTrashDirs(): void {
  fs.mkdirSync(TRASH_ROOT, { recursive: true });
  fs.mkdirSync(path.join(TRASH_ROOT, 'files'), { recursive: true });
  fs.mkdirSync(path.join(TRASH_ROOT, 'audio'), { recursive: true });
}

export function getTrashMetadata(): Record<string, TrashEntry> {
  ensureTrashDirs();
  if (!fs.existsSync(METADATA_PATH)) {
    return {};
  }
  try {
    return JSON.parse(fs.readFileSync(METADATA_PATH, 'utf-8'));
  } catch {
    return {};
  }
}

export function saveTrashMetadata(meta: Record<string, TrashEntry>): void {
  ensureTrashDirs();
  fs.writeFileSync(METADATA_PATH, JSON.stringify(meta, null, 2), 'utf-8');
}

/**
 * Moves an article and its related audio assets to the .trash/ buffer.
 */
export async function moveToTrash(
  relPath: string,
  options: {
    title?: string;
    audioFiles?: string[];
    manifestEntry?: any;
    postSlug?: string;
  } = {}
): Promise<TrashEntry> {
  ensureTrashDirs();
  const root = TRASH_ROOT;
  const absPath = path.resolve(process.cwd(), relPath);

  if (!fs.existsSync(absPath)) {
    throw new Error(`Cannot trash file: file not found at ${relPath}`);
  }

  const trashId = `trash_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const baseName = path.basename(relPath);
  const storedFileName = `${trashId}-${baseName}`;
  const storedFilePath = path.join(root, 'files', storedFileName);

  // Move Markdown file to .trash/files/
  fs.copyFileSync(absPath, storedFilePath);
  fs.unlinkSync(absPath);

  // Move any associated audio files
  const archivedAudioFiles: string[] = [];
  if (Array.isArray(options.audioFiles)) {
    for (const aPath of options.audioFiles) {
      const absAudio = path.resolve(process.cwd(), aPath);
      if (fs.existsSync(absAudio)) {
        const audioBase = path.basename(aPath);
        const storedAudioName = `${trashId}-${audioBase}`;
        const storedAudioPath = path.join(root, 'audio', storedAudioName);
        fs.copyFileSync(absAudio, storedAudioPath);
        fs.unlinkSync(absAudio);
        archivedAudioFiles.push(aPath);
      }
    }
  }

  const now = Date.now();
  const entry: TrashEntry = {
    id: trashId,
    originalRelPath: relPath.replace(/\\/g, '/'),
    storedFileName,
    trashedAt: now,
    expiresAt: now + TRASH_RETENTION_MS,
    title: options.title || baseName.replace(/\.(md|mdx)$/i, ''),
    audioFiles: archivedAudioFiles,
    manifestEntry: options.manifestEntry || null,
    postSlug: options.postSlug || '',
  };

  const meta = getTrashMetadata();
  meta[trashId] = entry;
  saveTrashMetadata(meta);

  return entry;
}

/**
 * Restores a soft-deleted article and its assets from .trash/ back to disk.
 */
export async function restoreFromTrash(trashId: string): Promise<{
  success: boolean;
  restoredPath: string;
  entry: TrashEntry;
}> {
  ensureTrashDirs();
  const root = TRASH_ROOT;
  const meta = getTrashMetadata();
  const entry = meta[trashId];

  if (!entry) {
    throw new Error(`Trash entry not found: ${trashId}`);
  }

  const storedFilePath = path.join(root, 'files', entry.storedFileName);
  if (!fs.existsSync(storedFilePath)) {
    delete meta[trashId];
    saveTrashMetadata(meta);
    throw new Error(`Stored trash file missing: ${entry.storedFileName}`);
  }

  // Restore Markdown file
  const targetAbs = path.resolve(process.cwd(), entry.originalRelPath);
  fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
  fs.copyFileSync(storedFilePath, targetAbs);
  fs.unlinkSync(storedFilePath);

  // Restore audio files if archived
  if (Array.isArray(entry.audioFiles)) {
    for (const aPath of entry.audioFiles) {
      const audioBase = path.basename(aPath);
      const storedAudioPath = path.join(root, 'audio', `${trashId}-${audioBase}`);
      if (fs.existsSync(storedAudioPath)) {
        const targetAudioAbs = path.resolve(process.cwd(), aPath);
        fs.mkdirSync(path.dirname(targetAudioAbs), { recursive: true });
        fs.copyFileSync(storedAudioPath, targetAudioAbs);
        fs.unlinkSync(storedAudioPath);
      }
    }
  }

  delete meta[trashId];
  saveTrashMetadata(meta);

  return {
    success: true,
    restoredPath: entry.originalRelPath,
    entry,
  };
}

/**
 * Scans .trash/ and deletes items older than 7 days (or expired).
 */
export async function purgeExpiredTrash(): Promise<number> {
  ensureTrashDirs();
  const root = TRASH_ROOT;
  const meta = getTrashMetadata();
  const now = Date.now();
  let purgedCount = 0;

  for (const [id, entry] of Object.entries(meta)) {
    if (now >= entry.expiresAt) {
      const storedFilePath = path.join(root, 'files', entry.storedFileName);
      if (fs.existsSync(storedFilePath)) {
        try {
          fs.unlinkSync(storedFilePath);
        } catch {}
      }

      if (Array.isArray(entry.audioFiles)) {
        for (const aPath of entry.audioFiles) {
          const audioBase = path.basename(aPath);
          const storedAudio = path.join(root, 'audio', `${id}-${audioBase}`);
          if (fs.existsSync(storedAudio)) {
            try {
              fs.unlinkSync(storedAudio);
            } catch {}
          }
        }
      }

      delete meta[id];
      purgedCount++;
    }
  }

  if (purgedCount > 0) {
    saveTrashMetadata(meta);
  }

  return purgedCount;
}

/**
 * Lists all active entries in the trash buffer.
 */
export async function listTrash(): Promise<TrashEntry[]> {
  const meta = getTrashMetadata();
  return Object.values(meta).sort((a, b) => b.trashedAt - a.trashedAt);
}

/**
 * Gets a specific trash entry by ID.
 */
export async function getTrashEntry(id: string): Promise<TrashEntry | null> {
  const meta = getTrashMetadata();
  return meta[id] || null;
}
/**
 * Reads the content of an archived Markdown post in the trash buffer for previewing.
 */
export async function readTrashContent(trashId: string): Promise<{
  id: string;
  entry: TrashEntry;
  content: string;
} | null> {
  ensureTrashDirs();
  const root = TRASH_ROOT;
  const meta = getTrashMetadata();
  const entry = meta[trashId];
  if (!entry) return null;

  const storedFilePath = path.join(root, 'files', entry.storedFileName);
  if (!fs.existsSync(storedFilePath)) {
    return null;
  }

  const content = fs.readFileSync(storedFilePath, 'utf-8');
  return {
    id: trashId,
    entry,
    content,
  };
}


/**
 * Permanently removes a specific trash entry and its files from the .trash/ buffer.
 */
export async function deletePermanently(trashId: string): Promise<boolean> {
  ensureTrashDirs();
  const root = TRASH_ROOT;
  const meta = getTrashMetadata();
  const entry = meta[trashId];
  if (!entry) return false;

  const storedFilePath = path.join(root, 'files', entry.storedFileName);
  if (fs.existsSync(storedFilePath)) {
    try {
      fs.unlinkSync(storedFilePath);
    } catch {}
  }

  if (Array.isArray(entry.audioFiles)) {
    for (const aPath of entry.audioFiles) {
      const audioBase = path.basename(aPath);
      const storedAudio = path.join(root, 'audio', `${trashId}-${audioBase}`);
      if (fs.existsSync(storedAudio)) {
        try {
          fs.unlinkSync(storedAudio);
        } catch {}
      }
    }
  }

  delete meta[trashId];
  saveTrashMetadata(meta);
  return true;
}

/**
 * Permanently empties all entries and archives from the .trash/ buffer.
 */
export async function emptyAllTrash(): Promise<number> {
  ensureTrashDirs();
  const root = TRASH_ROOT;
  const meta = getTrashMetadata();
  const ids = Object.keys(meta);

  for (const id of ids) {
    const entry = meta[id];
    if (entry) {
      const storedFilePath = path.join(root, 'files', entry.storedFileName);
      if (fs.existsSync(storedFilePath)) {
        try {
          fs.unlinkSync(storedFilePath);
        } catch {}
      }

      if (Array.isArray(entry.audioFiles)) {
        for (const aPath of entry.audioFiles) {
          const audioBase = path.basename(aPath);
          const storedAudio = path.join(root, 'audio', `${id}-${audioBase}`);
          if (fs.existsSync(storedAudio)) {
            try {
              fs.unlinkSync(storedAudio);
            } catch {}
          }
        }
      }
    }
  }

  saveTrashMetadata({});
  return ids.length;
}
