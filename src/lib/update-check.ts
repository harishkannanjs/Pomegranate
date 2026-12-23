import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { exec as execCb } from 'node:child_process';
import {
  UPSTREAM_REPO,
  buildGitHubRepoUrls,
  getConflictingFiles,
  getGitRemotes,
  parseGitHubRemote,
  readPomegranateState,
  resolveBlogsOnlyConflicts,
  sanitizeGitOutput,
  sharedGitMutex,
  type ExecFn,
} from './codespaces-git';

const execAsync = promisify(execCb);

export const UPSTREAM = UPSTREAM_REPO;
export const UPDATE_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const UPDATE_USER_AGENT = 'Pomegranate-Update-Checker/1.0 (+https://github.com/harishkannanjs/Pomegranate)';

export interface UpdateCacheRecord {
  checkedAt: number;
  latestVersion: string;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt?: string;
}

export interface UpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  releaseNotes?: string;
  publishedAt?: string;
  skipped?: boolean;
  remindedLater?: boolean;
  fromCache?: boolean;
}

export interface UpdateApplyResult {
  success: boolean;
  dirty?: boolean;
  conflict?: boolean;
  conflictingFiles?: string[];
  depsInstalled?: boolean;
  rebuildNeeded?: boolean;
  syncForkUrl?: string;
  changedFiles?: string[];
  message: string;
  action?: string;
  details?: string;
}

const defaultExec: ExecFn = async (cmd, options = {}) => {
  const result = await execAsync(cmd, {
    cwd: options.cwd,
    timeout: options.timeout ?? 90000,
    maxBuffer: options.maxBuffer ?? 20 * 1024 * 1024,
    env: options.env,
  });
  return {
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? ''),
  };
};

/**
 * Strips HTML tags and unsafe markup so remote release notes are rendered strictly as plain text.
 */
export function stripHtml(input: string): string {
  if (!input) return '';
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

/**
 * Parses a strict X.Y.Z semver string (leading `v` allowed).
 * Pre-release versions (e.g. `2.0.0-beta.1`) return null and are ignored.
 */
export function parseStableSemver(version: string): [number, number, number] | null {
  if (!version || typeof version !== 'string') return null;
  const cleaned = version.trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * Compares two stable semver strings.
 * Returns:
 *   1 if a > b
 *  -1 if a < b
 *   0 if equal or if either version is invalid / pre-release.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseStableSemver(a);
  const pb = parseStableSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

export function getUpdateCachePath(cwd: string = process.cwd()): string {
  return path.resolve(cwd, '.pomegranate', 'update-cache.json');
}

export function readLocalVersion(cwd: string = process.cwd()): string {
  try {
    const pkgPath = path.resolve(cwd, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
    return typeof pkg.version === 'string' ? pkg.version.trim() : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function readUpdateCache(cwd: string): UpdateCacheRecord | null {
  const cachePath = getUpdateCachePath(cwd);
  if (!fs.existsSync(cachePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf-8'));
    if (
      parsed &&
      typeof parsed.checkedAt === 'number' &&
      typeof parsed.latestVersion === 'string'
    ) {
      return parsed as UpdateCacheRecord;
    }
  } catch {}
  return null;
}

function writeUpdateCache(cwd: string, record: UpdateCacheRecord): void {
  try {
    const dir = path.resolve(cwd, '.pomegranate');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const cachePath = getUpdateCachePath(cwd);
    fs.writeFileSync(cachePath, JSON.stringify(record, null, 2) + '\n', 'utf-8');
  } catch {}
}

/**
 * Checks GitHub releases/latest unauthenticated with 6-hour cache.
 * Fails silently (returns `{ hasUpdate: false, currentVersion }`) on any error,
 * rate limit, pre-release, or offline condition.
 */
export async function checkForUpdates(options?: {
  cwd?: string;
  currentVersion?: string;
  fetchFn?: typeof fetch;
  now?: number;
  forceRefresh?: boolean;
}): Promise<UpdateCheckResult> {
  const cwd = options?.cwd || process.cwd();
  const currentVersion = options?.currentVersion || readLocalVersion(cwd);
  const fetchFn = options?.fetchFn || globalThis.fetch;
  const now = options?.now ?? Date.now();
  const state = readPomegranateState(cwd);

  const buildResult = (rec: UpdateCacheRecord, fromCache: boolean): UpdateCheckResult => {
    // Ignore pre-release versions strictly
    if (!parseStableSemver(rec.latestVersion)) {
      return { hasUpdate: false, currentVersion, fromCache };
    }
    const isNewer = compareSemver(rec.latestVersion, currentVersion) > 0;
    if (!isNewer) {
      return { hasUpdate: false, currentVersion, latestVersion: rec.latestVersion, fromCache };
    }
    const skipped = state.skippedUpdateVersion === rec.latestVersion;
    const remindedLater =
      typeof state.remindLaterAt === 'number' && state.remindLaterAt > now;
    return {
      hasUpdate: !skipped && !remindedLater,
      currentVersion,
      latestVersion: rec.latestVersion,
      releaseUrl: rec.releaseUrl,
      releaseNotes: stripHtml(rec.releaseNotes || ''),
      publishedAt: rec.publishedAt,
      skipped,
      remindedLater,
      fromCache,
    };
  };

  if (!options?.forceRefresh) {
    const cached = readUpdateCache(cwd);
    if (cached && now - cached.checkedAt < UPDATE_CACHE_TTL_MS) {
      return buildResult(cached, true);
    }
  }

  try {
    const res = await fetchFn(`https://api.github.com/repos/${UPSTREAM}/releases/latest`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': UPDATE_USER_AGENT,
      },
    });

    // Honor rate limits and errors silently
    if (!res.ok) {
      return { hasUpdate: false, currentVersion };
    }

    const data = (await res.json()) as any;
    if (!data || data.prerelease === true || data.draft === true) {
      return { hasUpdate: false, currentVersion };
    }

    const tag = typeof data.tag_name === 'string' ? data.tag_name.trim() : '';
    const latestVersion = tag.replace(/^v/i, '');
    if (!parseStableSemver(latestVersion)) {
      return { hasUpdate: false, currentVersion };
    }

    const record: UpdateCacheRecord = {
      checkedAt: now,
      latestVersion,
      releaseUrl:
        typeof data.html_url === 'string' && data.html_url.startsWith('https://github.com/')
          ? data.html_url
          : `https://github.com/${UPSTREAM}/releases/latest`,
      releaseNotes: stripHtml(typeof data.body === 'string' ? data.body : ''),
      publishedAt: typeof data.published_at === 'string' ? data.published_at : undefined,
    };

    writeUpdateCache(cwd, record);
    return buildResult(record, false);
  } catch {
    return { hasUpdate: false, currentVersion };
  }
}

/**
 * Safely merges upstream master into the current branch.
 * - Refuses if working tree is dirty.
 * - Fetches public upstream URL (no auth required).
 * - On ANY conflict: runs `git merge --abort` and returns Sync fork link.
 * - Runs `bun install --frozen-lockfile` if package.json or bun.lock changed.
 * - Flags `rebuildNeeded: true` if .devcontainer/** changed.
 */
export async function applyUpstreamUpdate(options?: {
  cwd?: string;
  upstreamUrl?: string;
  upstreamBranch?: string;
  execFn?: ExecFn;
  skipMutex?: boolean;
}): Promise<UpdateApplyResult> {
  const run = async (): Promise<UpdateApplyResult> => {
    const cwd = options?.cwd || process.cwd();
    const execFn = options?.execFn || defaultExec;
    const upstreamUrl = options?.upstreamUrl || `https://github.com/${UPSTREAM}.git`;
    const upstreamBranch = options?.upstreamBranch || 'master';

    const remotes = await getGitRemotes(cwd, execFn);
    const parsedOrigin = remotes.origin ? parseGitHubRemote(remotes.origin) : null;
    const syncForkUrl = parsedOrigin
      ? buildGitHubRepoUrls(parsedOrigin.owner, parsedOrigin.repo).syncForkUrl
      : `https://github.com/${UPSTREAM}`;

    // Refuse if working tree is dirty
    const { stdout: statusOut } = await execFn('git status --porcelain', { cwd });
    if (statusOut.trim().length > 0) {
      return {
        success: false,
        dirty: true,
        syncForkUrl,
        message: 'Save your changes to GitHub before updating Pomegranate.',
        action: 'Click "Push to GitHub" first, then run the update again.',
      };
    }

    let beforeHead = '';
    try {
      const { stdout } = await execFn('git rev-parse HEAD', { cwd });
      beforeHead = stdout.trim();
    } catch {}

    // Fetch public upstream URL without requiring an upstream remote
    try {
      await execFn(`git fetch ${JSON.stringify(upstreamUrl)} ${upstreamBranch}`, {
        cwd,
        timeout: 90000,
      });
    } catch (fetchErr: any) {
      const details = sanitizeGitOutput(
        String(fetchErr?.stderr ?? fetchErr?.message ?? '').trim()
      );
      return {
        success: false,
        syncForkUrl,
        message: 'Could not download the latest update from GitHub right now.',
        action: 'Check your connection and try again, or use "Sync fork" on GitHub.',
        details,
      };
    }

    // Attempt clean merge (auto-resolve conflicts strictly inside Blogs/ in favour of user)
    let autoResolvedBlogs = false;
    let autoResolvedFiles: string[] = [];
    try {
      await execFn('git merge --no-edit FETCH_HEAD', { cwd });
    } catch (mergeErr: any) {
      const conflictingFiles = await getConflictingFiles(cwd, execFn);
      const blogsResolved = await resolveBlogsOnlyConflicts(cwd, conflictingFiles, execFn);
      if (blogsResolved.resolved) {
        autoResolvedBlogs = true;
        autoResolvedFiles = blogsResolved.resolvedFiles;
      } else {
        try {
          await execFn('git merge --abort', { cwd });
        } catch {}
        const details = sanitizeGitOutput(
          String(mergeErr?.stderr ?? mergeErr?.stdout ?? mergeErr?.message ?? '').trim()
        );
        return {
          success: false,
          conflict: true,
          conflictingFiles,
          syncForkUrl,
          message:
            conflictingFiles.length > 0
              ? `This update could not be merged automatically because these files changed: ${conflictingFiles.join(', ')}.`
              : 'This update could not be merged automatically. Nothing was changed in your repo.',
          action: 'Use "Sync fork" on GitHub to review and finish updating.',
          details,
        };
      }
    }

    // Detect changed files to decide whether deps install or container rebuild is needed
    let changedFiles: string[] = [];
    if (beforeHead) {
      try {
        const { stdout } = await execFn(`git diff --name-only ${beforeHead}..HEAD`, { cwd });
        changedFiles = stdout
          .split(/\r?\n/)
          .map((f) => f.trim())
          .filter(Boolean);
      } catch {}
    }

    const depsChanged = changedFiles.some((f) => f === 'package.json' || f === 'bun.lock');
    const rebuildNeeded = changedFiles.some((f) => f.startsWith('.devcontainer/'));

    let depsInstalled = false;
    if (depsChanged) {
      try {
        await execFn('bun install --frozen-lockfile', { cwd, timeout: 120000 });
        depsInstalled = true;
      } catch (depErr: any) {
        const details = sanitizeGitOutput(String(depErr?.stderr ?? depErr?.message ?? '').trim());
        return {
          success: true,
          depsInstalled: false,
          rebuildNeeded,
          changedFiles,
          syncForkUrl,
          message: 'Update merged, but dependency installation needs attention.',
          action: 'Rebuild the Codespace (Command Palette → "Codespaces: Rebuild Container").',
          details,
        };
      }
    }

    return {
      success: true,
      depsInstalled,
      rebuildNeeded,
      changedFiles,
      syncForkUrl,
      message: rebuildNeeded
        ? 'Update merged! Rebuild the Codespace to finish updating.'
        : autoResolvedBlogs
          ? `Update merged successfully! Kept your version of: ${autoResolvedFiles.join(', ')}.`
          : 'Update merged successfully! Ready to push to your GitHub copy.',
      action: rebuildNeeded
        ? 'Open Command Palette → "Codespaces: Rebuild Container".'
        : undefined,
    };
  };

  return options?.skipMutex ? run() : sharedGitMutex(run);
}
