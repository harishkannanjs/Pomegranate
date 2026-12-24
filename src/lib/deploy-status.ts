import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { exec as execCb } from 'node:child_process';
import {
  UPSTREAM_REPO,
  FALLBACK_RESUME_URL,
  buildGitHubRepoUrls,
  getCurrentBranch,
  getGitRemotes,
  isForkRemote,
  isMergeInProgress,
  parseGitHubRemote,
  readPomegranateState,
  sanitizeGitOutput,
  type ExecFn,
} from './codespaces-git.ts';
import { parsePostFile } from './posts/reader.ts';
import { readLocalVersion } from './update-check.ts';

const execAsync = promisify(execCb);

const defaultExec: ExecFn = async (cmd, options = {}) => {
  const result = await execAsync(cmd, {
    cwd: options.cwd,
    timeout: options.timeout ?? 30000,
    maxBuffer: options.maxBuffer ?? 20 * 1024 * 1024,
    env: options.env,
  });
  return {
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? ''),
  };
};

export const WARN_FILE_BYTES = 50 * 1024 * 1024; // 50 MB GitHub warning threshold
export const BLOCK_FILE_BYTES = 100 * 1024 * 1024; // 100 MB GitHub hard limit
export const MAX_DIFF_LINES = 300;
export const STATUS_CACHE_TTL_MS = 60 * 1000;
export const REPO_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export interface CanonicalGitHubRepo {
  owner: string;
  repo: string;
  fullName: string;
  localFullName: string;
  renamed: boolean;
  canonicalRemoteUrl: string;
  defaultBranch?: string;
  hasPages?: boolean;
  fromCache?: boolean;
}

export type ChangeCategory = 'post' | 'settings' | 'asset' | 'other';
export type ChangeStatus = 'new' | 'edited' | 'deleted' | 'renamed';

export interface ChangedEntry {
  path: string;
  title: string;
  category: ChangeCategory;
  status: ChangeStatus;
  isDraft: boolean;
  isTracked: boolean;
  sizeBytes: number;
}

export interface PrePushWarning {
  severity: 'info' | 'warning' | 'danger';
  code: 'DRAFT_PUBLIC' | 'LARGE_FILE' | 'BLOCKED_FILE' | 'SECRET_FILE' | 'SECRET_CONTENT';
  message: string;
  path?: string;
}

export interface RecentCommit {
  sha: string;
  shortSha: string;
  message: string;
  authoredAt: string;
  authorEmail: string;
  isMerge: boolean;
  parentCount: number;
  url: string | null;
}

export interface RevertEligibility {
  allowed: boolean;
  reason: string;
  headSha?: string;
  headMessage?: string;
}

export interface LiveDeployStatus {
  state: 'live' | 'building' | 'queued' | 'failed' | 'not_run' | 'unavailable';
  summary: string;
  runUrl?: string;
  updatedAt?: string;
  commitSha?: string;
  checkedAt: string;
  pagesStatus?: string;
}

export interface SiteReachabilityResult {
  reachable: boolean;
  paused?: boolean;
  status?: number;
  checkedAt: string;
  reason?: string;
  cacheAgeSeconds?: number;
  cacheStatus?: string;
}

export interface UnifiedDeployStatus {
  success: true;
  isCodespaces: boolean;
  codespaceHost: string | null;
  isFork: boolean;
  owner: string | null;
  repo: string | null;
  repoName: string | null;
  repoRenamed: boolean;
  localRemoteSlug: string | null;
  canonicalRemoteUrl: string | null;
  renameCommand: string | null;
  upstreamRenamed: boolean;
  defaultBranch: string | null;
  branch: string;
  branches: string[];
  remote: string;
  upstream: string;
  repoUrl: string | null;
  actionsUrl: string | null;
  workflowUrl: string | null;
  pagesSettingsUrl: string | null;
  pagesUrl: string;
  syncForkUrl: string;
  resumeUrl: string | null;
  fallbackResumeUrl: string;
  changedFiles: string[];
  changedCount: number;
  changes: ChangedEntry[];
  counts: { new: number; edited: number; deleted: number; draft: number };
  warnings: PrePushWarning[];
  aheadCount: number;
  behindCount: number;
  unpushedCommits: number;
  lastCommit: string;
  recentCommits: RecentCommit[];
  isClean: boolean;
  publicAcked: boolean;
  publicAckedAt: string | null;
  lastPushedAt: string | null;
  mergeInProgress: boolean;
  revertEligibility: RevertEligibility;
  deployTargets: { vercel?: string; netlify?: string; cloudflare?: string };
  deployPaused: { github?: boolean; netlify?: boolean; vercel?: boolean; cloudflare?: boolean };
  deployPausedNotes: { github?: string; netlify?: string; vercel?: string; cloudflare?: string };
  deployHidden: { github?: boolean };
  hasPages: boolean | null;
  version: string;
}

const SECRET_FILE_PATTERNS = [
  /(^|\/)\.env($|\.(?!example$).+)/i,
  /\.(pem|key|p12|pfx|jks)$/i,
  /(^|\/)(id_rsa|id_ed25519|id_ecdsa|id_dsa)$/i,
  /(^|\/)credentials\.json$/i,
  /(^|\/)\.pomegranate\/auth\.json$/i,
];

const SECRET_CONTENT_PATTERNS = [
  /gh[opsu]_[a-zA-Z0-9]{20,}/,
  /github_pat_[a-zA-Z0-9_]{20,}/,
  /gsk_[a-zA-Z0-9]{20,}/,
  /-----BEGIN (?:RSA |EC |OPENSSH |PRIVATE )?KEY-----/,
];

const FORBIDDEN_GIT_PREFIXES = ['.git/', '.git', '.pomegranate/', '.pomegranate', '.trash/', '.trash'];

export function isPlaceholderUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl || !rawUrl.trim()) return true;
  let candidate = rawUrl.trim();
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'username.github.io' ||
      host.endsWith('.example.com') ||
      host === 'example.com' ||
      host === 'example.github.io'
    );
  } catch {
    return true;
  }
}

export function normalizeHttpsUrl(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, ''));
  } catch {
    return null;
  }
}

/**
 * Resolves the canonical `site` origin for root-host builds (Netlify, Vercel,
 * Cloudflare Pages, or ROOT_BASE=true) using each platform's official env var,
 * falling back to non-placeholder profile.json `siteUrl`.
 */
export function resolveRootHostSiteUrl(
  env: Record<string, string | undefined> = process.env,
  profileSiteUrl?: string
): string {
  // Netlify: URL (includes scheme)
  if (env.URL && !isPlaceholderUrl(env.URL)) {
    const norm = normalizeHttpsUrl(env.URL);
    if (norm) return new URL(norm).origin;
  }

  // Vercel: VERCEL_PROJECT_PRODUCTION_URL (no scheme), then VERCEL_URL (no scheme)
  const vercelHost = env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL;
  if (vercelHost && !isPlaceholderUrl(vercelHost)) {
    const norm = normalizeHttpsUrl(vercelHost);
    if (norm) return new URL(norm).origin;
  }

  // Cloudflare Pages: CF_PAGES_URL (includes scheme)
  if (env.CF_PAGES_URL && !isPlaceholderUrl(env.CF_PAGES_URL)) {
    const norm = normalizeHttpsUrl(env.CF_PAGES_URL);
    if (norm) return new URL(norm).origin;
  }

  // User-settable fallback: profile.json siteUrl (when non-placeholder)
  if (profileSiteUrl && !isPlaceholderUrl(profileSiteUrl)) {
    const norm = normalizeHttpsUrl(profileSiteUrl);
    if (norm) return new URL(norm).origin;
  }

  return 'https://example.github.io';
}

export function resolveLiveSiteUrl(options: {
  owner?: string | null;
  repo?: string | null;
  profileSiteUrl?: string;
}): string {
  if (options.profileSiteUrl && !isPlaceholderUrl(options.profileSiteUrl)) {
    const norm = normalizeHttpsUrl(options.profileSiteUrl);
    if (norm) return norm;
  }
  if (options.owner && options.repo) {
    return buildGitHubRepoUrls(options.owner, options.repo).pagesUrl;
  }
  return '';
}

function normalizeRelPath(relPath: string): string {
  return String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .trim();
}

export function resolveSafeRepoFile(cwd: string, relPath: string): { absPath: string; relPath: string } | null {
  const norm = normalizeRelPath(relPath);
  if (!norm || norm.includes('\0') || path.isAbsolute(norm)) return null;
  if (norm.split('/').some((seg) => seg === '..')) return null;

  for (const forbidden of FORBIDDEN_GIT_PREFIXES) {
    if (norm === forbidden || norm.startsWith(`${forbidden}/`)) {
      return null;
    }
  }

  const rootResolved = path.resolve(cwd);
  const absPath = path.resolve(rootResolved, norm);
  if (absPath !== rootResolved && !absPath.startsWith(rootResolved + path.sep)) {
    return null;
  }
  return { absPath, relPath: norm };
}

function labelForNonPost(relPath: string): { title: string; category: ChangeCategory } {
  const lower = relPath.toLowerCase();
  if (lower === 'profile.json') return { title: 'Site settings & profile', category: 'settings' };
  if (lower.startsWith('public/profile-logo.')) return { title: 'Author profile logo', category: 'asset' };
  if (lower.startsWith('public/')) return { title: path.basename(relPath), category: 'asset' };
  if (lower.startsWith('.github/workflows/')) return { title: 'GitHub Pages workflow', category: 'settings' };
  if (lower === 'netlify.toml' || lower === 'vercel.json' || lower === 'wrangler.toml') {
    return { title: `Hosting config (${relPath})`, category: 'settings' };
  }
  return { title: path.basename(relPath) || relPath, category: 'other' };
}

function readTitleFromMarkdownFile(absPath: string, relPath: string): { title: string; isDraft: boolean } {
  try {
    if (fs.existsSync(absPath)) {
      const blogsRoot = path.resolve(path.dirname(absPath), '..');
      const record = parsePostFile(absPath, blogsRoot.endsWith('Blogs') ? blogsRoot : path.dirname(absPath));
      if (record?.title) {
        return { title: record.title, isDraft: Boolean(record.draft) };
      }
    }
  } catch {}
  const base = path.basename(relPath).replace(/\.(md|mdx)$/i, '');
  const clean = base.replace(/^\d+[-_.\s]+/, '').replace(/[-_]+/g, ' ').trim();
  const title = clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : base;
  return { title, isDraft: false };
}

function mapPorcelainStatus(xy: string): { status: ChangeStatus; isTracked: boolean } {
  if (xy === '??') return { status: 'new', isTracked: false };
  if (xy.includes('D')) return { status: 'deleted', isTracked: true };
  if (xy.includes('R')) return { status: 'renamed', isTracked: true };
  if (xy[0] === 'A') return { status: 'new', isTracked: true };
  return { status: 'edited', isTracked: true };
}

export async function parseChangedEntries(
  cwd: string = process.cwd(),
  execFn: ExecFn = defaultExec
): Promise<{ entries: ChangedEntry[]; rawLines: string[] }> {
  let rawLines: string[] = [];
  const entries: ChangedEntry[] = [];

  try {
    const { stdout } = await execFn('git status --porcelain=v1 -uall', { cwd });
    const lines = stdout.split(/\r?\n/).filter((l) => l.length >= 4);
    rawLines = lines.map((l) => l.trim()).filter(Boolean);

    for (const line of lines) {
      const xy = line.slice(0, 2);
      let filePart = line.slice(3).trim();
      if (filePart.includes(' -> ')) {
        filePart = filePart.split(' -> ').pop()!.trim();
      }
      if (filePart.startsWith('"') && filePart.endsWith('"')) {
        filePart = filePart.slice(1, -1);
      }
      const relPath = normalizeRelPath(filePart);
      if (!relPath) continue;

      const { status, isTracked } = mapPorcelainStatus(xy);
      const absPath = path.resolve(cwd, relPath);
      let sizeBytes = 0;
      try {
        if (status !== 'deleted' && fs.existsSync(absPath)) {
          const stat = fs.statSync(absPath);
          if (stat.isFile()) sizeBytes = stat.size;
        }
      } catch {}

      if (/^Blogs\/.*\.(md|mdx)$/i.test(relPath)) {
        const { title, isDraft } = readTitleFromMarkdownFile(absPath, relPath);
        entries.push({
          path: relPath,
          title,
          category: 'post',
          status,
          isDraft,
          isTracked,
          sizeBytes,
        });
      } else {
        const meta = labelForNonPost(relPath);
        entries.push({
          path: relPath,
          title: meta.title,
          category: meta.category,
          status,
          isDraft: false,
          isTracked,
          sizeBytes,
        });
      }
    }
  } catch {}

  return { entries, rawLines };
}

export function computePrePushWarnings(entries: ChangedEntry[], cwd: string = process.cwd()): PrePushWarning[] {
  const warnings: PrePushWarning[] = [];

  for (const entry of entries) {
    if (entry.status === 'deleted') continue;

    if (entry.category === 'post' && entry.isDraft) {
      warnings.push({
        severity: 'warning',
        code: 'DRAFT_PUBLIC',
        path: entry.path,
        message: `Draft post "${entry.title}" will be publicly visible in your GitHub repository.`,
      });
    }

    if (entry.sizeBytes >= BLOCK_FILE_BYTES) {
      const mb = (entry.sizeBytes / (1024 * 1024)).toFixed(1);
      warnings.push({
        severity: 'danger',
        code: 'BLOCKED_FILE',
        path: entry.path,
        message: `"${entry.title}" is ${mb} MB (GitHub rejects files over 100 MB).`,
      });
    } else if (entry.sizeBytes >= WARN_FILE_BYTES) {
      const mb = (entry.sizeBytes / (1024 * 1024)).toFixed(1);
      warnings.push({
        severity: 'warning',
        code: 'LARGE_FILE',
        path: entry.path,
        message: `"${entry.title}" is ${mb} MB (GitHub warns on files over 50 MB).`,
      });
    }

    if (SECRET_FILE_PATTERNS.some((rx) => rx.test(entry.path))) {
      warnings.push({
        severity: 'danger',
        code: 'SECRET_FILE',
        path: entry.path,
        message: `"${entry.path}" looks like a secret or credential file. Remove or ignore it before pushing.`,
      });
      continue;
    }

    // Light scan of small text files for accidental tokens (never echoes the matched value)
    if (
      entry.sizeBytes > 0 &&
      entry.sizeBytes <= 512 * 1024 &&
      /\.(md|mdx|json|toml|yml|yaml|ts|js|mjs|astro|txt|env)$/i.test(entry.path)
    ) {
      try {
        const absPath = path.resolve(cwd, entry.path);
        const content = fs.readFileSync(absPath, 'utf-8');
        if (SECRET_CONTENT_PATTERNS.some((rx) => rx.test(content))) {
          warnings.push({
            severity: 'danger',
            code: 'SECRET_CONTENT',
            path: entry.path,
            message: `"${entry.title}" may contain a token or private key. Check it before pushing.`,
          });
        }
      } catch {}
    }
  }

  return warnings;
}

export async function getRecentCommits(
  cwd: string = process.cwd(),
  limit: number = 10,
  repoUrl: string | null = null,
  execFn: ExecFn = defaultExec
): Promise<RecentCommit[]> {
  try {
    const safeLimit = Math.max(1, Math.min(30, Math.floor(limit)));
    const sep = '\x1f';
    const { stdout } = await execFn(
      `git log -n ${safeLimit} --format=%H${sep}%h${sep}%s${sep}%aI${sep}%ae${sep}%P`,
      { cwd }
    );
    const commits: RecentCommit[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [sha, shortSha, message, authoredAt, authorEmail, parentsRaw] = line.split(sep);
      if (!sha) continue;
      const parents = (parentsRaw || '').trim().split(/\s+/).filter(Boolean);
      commits.push({
        sha: sha.trim(),
        shortSha: (shortSha || sha.slice(0, 7)).trim(),
        message: (message || '').trim() || '(no message)',
        authoredAt: (authoredAt || '').trim(),
        authorEmail: (authorEmail || '').trim(),
        isMerge: parents.length > 1,
        parentCount: parents.length,
        url: repoUrl ? `${repoUrl}/commit/${sha.trim()}` : null,
      });
    }
    return commits;
  } catch {
    return [];
  }
}

export async function getAheadBehind(
  cwd: string = process.cwd(),
  branch: string,
  execFn: ExecFn = defaultExec
): Promise<{ aheadCount: number; behindCount: number }> {
  try {
    const { stdout } = await execFn(`git rev-list --left-right --count HEAD...origin/${branch}`, {
      cwd,
    });
    const parts = stdout.trim().split(/\s+/);
    return {
      aheadCount: parseInt(parts[0] || '0', 10) || 0,
      behindCount: parseInt(parts[1] || '0', 10) || 0,
    };
  } catch {
    return { aheadCount: 0, behindCount: 0 };
  }
}

/**
 * Safe revert eligibility (User Rule #4):
 * Only allowed when working tree is clean AND HEAD is the user's own
 * non-merge commit that has already been pushed to origin/<branch>.
 */
export async function getRevertEligibility(
  cwd: string = process.cwd(),
  branch: string,
  changedCount: number,
  execFn: ExecFn = defaultExec
): Promise<RevertEligibility> {
  if (changedCount > 0) {
    return {
      allowed: false,
      reason: 'Save or discard your unsaved changes before undoing the last push.',
    };
  }

  let headSha = '';
  let headMessage = '';
  let authorEmail = '';
  let parentCount = 0;
  try {
    const sep = '\x1f';
    const { stdout } = await execFn(`git log -1 --format=%H${sep}%s${sep}%ae${sep}%P`, { cwd });
    const [sha, msg, email, parents] = stdout.trim().split(sep);
    headSha = (sha || '').trim();
    headMessage = (msg || '').trim();
    authorEmail = (email || '').trim().toLowerCase();
    parentCount = (parents || '').trim().split(/\s+/).filter(Boolean).length;
  } catch {
    return { allowed: false, reason: 'No commit history found yet.' };
  }

  if (!headSha) {
    return { allowed: false, reason: 'No commit history found yet.' };
  }

  if (parentCount > 1) {
    return {
      allowed: false,
      reason: 'The last commit is a merge commit, so automatic undo is disabled.',
      headSha,
      headMessage,
    };
  }

  if (parentCount === 0) {
    return {
      allowed: false,
      reason: 'Cannot undo the very first commit in the repository.',
      headSha,
      headMessage,
    };
  }

  // Must already be pushed to origin/<branch>
  try {
    await execFn(`git merge-base --is-ancestor HEAD origin/${branch}`, { cwd });
  } catch {
    return {
      allowed: false,
      reason: 'The last commit has not been pushed to GitHub yet.',
      headSha,
      headMessage,
    };
  }

  // Must be the user's own commit (author email matches git user.email when configured)
  let localEmail = '';
  try {
    const { stdout } = await execFn('git config user.email', { cwd });
    localEmail = stdout.trim().toLowerCase();
  } catch {}

  if (!localEmail) {
    return {
      allowed: false,
      reason: 'Set your git user.email first so Pomegranate can verify commit ownership.',
      headSha,
      headMessage,
    };
  }

  if (authorEmail !== localEmail) {
    return {
      allowed: false,
      reason: 'The last pushed commit was authored by someone else.',
      headSha,
      headMessage,
    };
  }

  return {
    allowed: true,
    reason: 'Creates a new revert commit and leaves history intact (never force-pushes).',
    headSha,
    headMessage,
  };
}

export function getRepoCachePath(cwd: string = process.cwd()): string {
  return path.resolve(cwd, '.pomegranate', 'repo-cache.json');
}

interface RepoCacheEntry {
  checkedAt: number;
  owner: string;
  repo: string;
  defaultBranch?: string;
  hasPages?: boolean;
}

const SAFE_GH_SEG = /^[a-zA-Z0-9._-]+$/;

/**
 * Resolves a GitHub repository's canonical `owner/repo` using the public
 * unauthenticated REST API (follows GitHub's rename redirects).
 * - Fixed host (`https://api.github.com`) and strict segment validation (SSRF-safe).
 * - Disk-cached at gitignored `.pomegranate/repo-cache.json` for 6 hours.
 * - Silently falls back to the parsed local `owner/repo` on any error/offline/rate limit.
 */
export async function resolveCanonicalGitHubRepo(
  owner: string,
  repo: string,
  options: {
    cwd?: string;
    fetchFn?: typeof fetch;
    now?: number;
    forceRefresh?: boolean;
  } = {}
): Promise<CanonicalGitHubRepo> {
  const localFullName = `${owner}/${repo}`;
  const fallback: CanonicalGitHubRepo = {
    owner,
    repo,
    fullName: localFullName,
    localFullName,
    renamed: false,
    canonicalRemoteUrl: `https://github.com/${owner}/${repo}.git`,
    fromCache: false,
  };

  if (
    !owner ||
    !repo ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..' ||
    !SAFE_GH_SEG.test(owner) ||
    !SAFE_GH_SEG.test(repo)
  ) {
    return fallback;
  }

  const cwd = options.cwd || process.cwd();
  const now = options.now ?? Date.now();
  const cacheKey = localFullName.toLowerCase();
  const cachePath = getRepoCachePath(cwd);

  let cacheMap: Record<string, RepoCacheEntry> = {};
  if (fs.existsSync(cachePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf-8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        cacheMap = parsed as Record<string, RepoCacheEntry>;
      }
    } catch {}
  }

  if (!options.forceRefresh) {
    const hit = cacheMap[cacheKey];
    if (hit && typeof hit.checkedAt === 'number' && now - hit.checkedAt < REPO_CACHE_TTL_MS) {
      const fullName = `${hit.owner}/${hit.repo}`;
      return {
        owner: hit.owner,
        repo: hit.repo,
        fullName,
        localFullName,
        renamed: fullName.toLowerCase() !== localFullName.toLowerCase(),
        canonicalRemoteUrl: `https://github.com/${hit.owner}/${hit.repo}.git`,
        defaultBranch: hit.defaultBranch,
        hasPages: hit.hasPages,
        fromCache: true,
      };
    }
  }

  const fetchFn = options.fetchFn || globalThis.fetch;
  try {
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const res = await fetchFn(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'Pomegranate-Dashboard/1.0',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      return fallback;
    }

    const data = (await res.json()) as any;
    const rawFullName = typeof data?.full_name === 'string' ? data.full_name.trim() : '';
    const validated = rawFullName ? parseGitHubRemote(`https://github.com/${rawFullName}`) : null;
    if (!validated) {
      return fallback;
    }

    const entry: RepoCacheEntry = {
      checkedAt: now,
      owner: validated.owner,
      repo: validated.repo,
      defaultBranch: typeof data?.default_branch === 'string' ? data.default_branch : undefined,
      hasPages: typeof data?.has_pages === 'boolean' ? data.has_pages : undefined,
    };

    try {
      const dir = path.resolve(cwd, '.pomegranate');
      fs.mkdirSync(dir, { recursive: true });
      cacheMap[cacheKey] = entry;
      fs.writeFileSync(cachePath, JSON.stringify(cacheMap, null, 2) + '\n', 'utf-8');
    } catch {}

    const fullName = `${validated.owner}/${validated.repo}`;
    return {
      owner: validated.owner,
      repo: validated.repo,
      fullName,
      localFullName,
      renamed: fullName.toLowerCase() !== localFullName.toLowerCase(),
      canonicalRemoteUrl: `https://github.com/${validated.owner}/${validated.repo}.git`,
      defaultBranch: entry.defaultBranch,
      hasPages: entry.hasPages,
      fromCache: false,
    };
  } catch {
    return fallback;
  }
}

export async function getUnifiedDeployStatus(options: {
  cwd?: string;
  env?: Record<string, string | undefined>;
  codespaceHost?: string | null;
  execFn?: ExecFn;
  fetchFn?: typeof fetch;
  forceRefreshRepo?: boolean;
} = {}): Promise<UnifiedDeployStatus> {
  const cwd = options.cwd || process.cwd();
  const env = options.env || process.env;
  const execFn = options.execFn || defaultExec;

  const isCodespaces = env.CODESPACES === 'true';
  const remotes = await getGitRemotes(cwd, execFn);
  const branch = await getCurrentBranch(cwd, execFn);
  const parsedOrigin = remotes.origin ? parseGitHubRemote(remotes.origin) : null;
  const parsedUpstream = remotes.upstream ? parseGitHubRemote(remotes.upstream) : null;

  const canonicalOrigin = parsedOrigin
    ? await resolveCanonicalGitHubRepo(parsedOrigin.owner, parsedOrigin.repo, {
        cwd,
        fetchFn: options.fetchFn,
        forceRefresh: options.forceRefreshRepo,
      })
    : null;
  const canonicalUpstream = parsedUpstream
    ? await resolveCanonicalGitHubRepo(parsedUpstream.owner, parsedUpstream.repo, {
        cwd,
        fetchFn: options.fetchFn,
        forceRefresh: options.forceRefreshRepo,
      })
    : null;

  const effectiveOwner = canonicalOrigin?.owner || null;
  const effectiveRepo = canonicalOrigin?.repo || null;
  const effectiveOriginUrl = canonicalOrigin?.canonicalRemoteUrl || remotes.origin;
  const effectiveUpstreamUrl = canonicalUpstream?.canonicalRemoteUrl || remotes.upstream;
  const isFork = isForkRemote(effectiveOriginUrl, effectiveUpstreamUrl, UPSTREAM_REPO);
  const urls = effectiveOwner && effectiveRepo ? buildGitHubRepoUrls(effectiveOwner, effectiveRepo) : null;

  let profileSiteUrl = '';
  let deployTargets: { vercel?: string; netlify?: string; cloudflare?: string } = {};
  let deployPaused: { github?: boolean; netlify?: boolean; vercel?: boolean; cloudflare?: boolean } = {};
  let deployPausedNotes: { github?: string; netlify?: string; vercel?: string; cloudflare?: string } = {};
  let deployHidden: { github?: boolean } = {};
  try {
    const pRaw = fs.readFileSync(path.resolve(cwd, 'profile.json'), 'utf-8');
    const pData = JSON.parse(pRaw);
    profileSiteUrl = typeof pData.siteUrl === 'string' ? pData.siteUrl : '';
    if (pData.deployTargets && typeof pData.deployTargets === 'object') {
      deployTargets = pData.deployTargets;
    }
    if (pData.deployPaused && typeof pData.deployPaused === 'object' && !Array.isArray(pData.deployPaused)) {
      deployPaused = pData.deployPaused;
    }
    if (pData.deployPausedNotes && typeof pData.deployPausedNotes === 'object' && !Array.isArray(pData.deployPausedNotes)) {
      deployPausedNotes = pData.deployPausedNotes;
    }
    if (pData.deployHidden && typeof pData.deployHidden === 'object' && !Array.isArray(pData.deployHidden)) {
      deployHidden = { github: pData.deployHidden.github === true };
    }
  } catch {}

  const pagesUrl = resolveLiveSiteUrl({
    owner: effectiveOwner,
    repo: effectiveRepo,
    profileSiteUrl,
  });

  const { entries: changes, rawLines: changedFiles } = await parseChangedEntries(cwd, execFn);
  const warnings = computePrePushWarnings(changes, cwd);
  const { aheadCount, behindCount } = await getAheadBehind(cwd, branch, execFn);

  let branches: string[] = [branch];
  try {
    const { stdout } = await execFn('git branch --format="%(refname:short)"', { cwd });
    const list = stdout
      .split(/\r?\n/)
      .map((b) => b.trim().replace(/^"|"$/g, ''))
      .filter(Boolean);
    if (list.length > 0) {
      branches = Array.from(new Set([branch, ...list]));
    }
  } catch {}

  const recentCommits = await getRecentCommits(cwd, 10, urls?.repoUrl || null, execFn);
  const lastCommit = recentCommits[0]
    ? `${recentCommits[0].shortSha} ${recentCommits[0].message}`
    : '';

  const counts = {
    new: changes.filter((c) => c.status === 'new').length,
    edited: changes.filter((c) => c.status === 'edited' || c.status === 'renamed').length,
    deleted: changes.filter((c) => c.status === 'deleted').length,
    draft: changes.filter((c) => c.category === 'post' && c.isDraft && c.status !== 'deleted').length,
  };

  const state = readPomegranateState(cwd);
  const mergeActive = await isMergeInProgress(cwd);
  const revertEligibility = await getRevertEligibility(cwd, branch, changes.length, execFn);

  const repoRenamed = Boolean(canonicalOrigin?.renamed);
  const renameCommand =
    repoRenamed && canonicalOrigin
      ? `git remote set-url origin ${canonicalOrigin.canonicalRemoteUrl}`
      : null;

  return {
    success: true,
    isCodespaces,
    codespaceHost: options.codespaceHost ?? null,
    isFork,
    owner: effectiveOwner,
    repo: effectiveRepo,
    repoName: effectiveRepo,
    repoRenamed,
    localRemoteSlug: canonicalOrigin?.localFullName || null,
    canonicalRemoteUrl: canonicalOrigin?.canonicalRemoteUrl || null,
    renameCommand,
    upstreamRenamed: Boolean(canonicalUpstream?.renamed),
    defaultBranch: canonicalOrigin?.defaultBranch || null,
    branch,
    branches,
    remote: remotes.origin || '',
    upstream: canonicalUpstream?.fullName || remotes.upstream || UPSTREAM_REPO,
    repoUrl: urls?.repoUrl || null,
    actionsUrl: urls?.actionsUrl || null,
    workflowUrl: urls ? `${urls.repoUrl}/actions/workflows/deploy.yml` : null,
    pagesSettingsUrl: urls?.pagesSettingsUrl || null,
    pagesUrl,
    syncForkUrl: urls?.syncForkUrl || `https://github.com/${UPSTREAM_REPO}`,
    resumeUrl: isFork && urls ? urls.resumeUrl : null,
    fallbackResumeUrl: FALLBACK_RESUME_URL,
    changedFiles,
    changedCount: changes.length,
    changes,
    counts,
    warnings,
    aheadCount,
    behindCount,
    unpushedCommits: aheadCount,
    lastCommit,
    recentCommits,
    isClean: changes.length === 0 && aheadCount === 0,
    publicAcked: Boolean(state.publicAcked),
    publicAckedAt: state.publicAckedAt || null,
    lastPushedAt: state.lastPushedAt || null,
    mergeInProgress: mergeActive,
    revertEligibility,
    deployTargets,
    deployPaused,
    deployPausedNotes,
    deployHidden,
    hasPages: typeof canonicalOrigin?.hasPages === 'boolean' ? canonicalOrigin.hasPages : null,
    version: readLocalVersion(cwd),
  };
}

export async function getGitDiffForFile(
  cwd: string,
  relPath: string,
  execFn: ExecFn = defaultExec
): Promise<{ success: boolean; diff?: string; truncated?: boolean; error?: string }> {
  const safe = resolveSafeRepoFile(cwd, relPath);
  if (!safe) {
    return { success: false, error: 'Invalid or protected file path.' };
  }

  let output = '';
  try {
    const { stdout } = await execFn(`git diff HEAD -- ${JSON.stringify(safe.relPath)}`, { cwd });
    output = stdout;
  } catch {}

  if (!output.trim() && fs.existsSync(safe.absPath)) {
    try {
      const stat = fs.statSync(safe.absPath);
      if (stat.size > 512 * 1024) {
        return { success: true, diff: `(File is ${(stat.size / (1024 * 1024)).toFixed(1)} MB — preview skipped.)` };
      }
      const rawBuf = fs.readFileSync(safe.absPath);
      if (rawBuf.includes(0)) {
        return { success: true, diff: '(Binary file — text diff unavailable.)' };
      }
      const text = rawBuf.toString('utf-8');
      output = text
        .split(/\r?\n/)
        .map((line) => `+ ${line}`)
        .join('\n');
    } catch (err: any) {
      return { success: false, error: sanitizeGitOutput(err?.message || 'Could not read file.') };
    }
  }

  if (!output.trim()) {
    output = '(No text diff available for this file.)';
  }

  const sanitized = sanitizeGitOutput(output);
  const lines = sanitized.split(/\r?\n/);
  const truncated = lines.length > MAX_DIFF_LINES;
  return {
    success: true,
    diff: truncated ? `${lines.slice(0, MAX_DIFF_LINES).join('\n')}\n... (truncated at ${MAX_DIFF_LINES} lines)` : sanitized,
    truncated,
  };
}

function backupFileToTrash(cwd: string, relPath: string, absPath: string): string {
  const trashRoot = path.resolve(cwd, '.trash');
  const filesDir = path.join(trashRoot, 'files');
  const metaPath = path.join(trashRoot, 'metadata.json');
  fs.mkdirSync(filesDir, { recursive: true });

  const id = `trash_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const baseName = path.basename(relPath);
  const storedFileName = `${id}-${baseName}`;
  const storedPath = path.join(filesDir, storedFileName);
  fs.copyFileSync(absPath, storedPath);

  let meta: Record<string, any> = {};
  if (fs.existsSync(metaPath)) {
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
    } catch {}
  }
  const now = Date.now();
  meta[id] = {
    id,
    originalRelPath: relPath,
    storedFileName,
    trashedAt: now,
    expiresAt: now + 7 * 24 * 60 * 60 * 1000,
    title: baseName.replace(/\.(md|mdx)$/i, ''),
    audioFiles: [],
    manifestEntry: null,
    postSlug: '',
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf-8');
  return id;
}

/**
 * Safely discards a single uncommitted file change after backing up any
 * existing working-tree content into `.trash/files/`.
 */
export async function discardUncommittedFile(
  cwd: string,
  relPath: string,
  execFn: ExecFn = defaultExec
): Promise<{ success: boolean; backedUp: boolean; trashId?: string; message?: string; error?: string }> {
  const safe = resolveSafeRepoFile(cwd, relPath);
  if (!safe) {
    return { success: false, backedUp: false, error: 'Invalid or protected file path.' };
  }

  let statusXy = '';
  try {
    const { stdout } = await execFn(`git status --porcelain=v1 -- ${JSON.stringify(safe.relPath)}`, { cwd });
    const firstLine = stdout.split(/\r?\n/).find((l) => l.length >= 4);
    if (!firstLine) {
      return { success: false, backedUp: false, error: 'That file has no unsaved changes.' };
    }
    statusXy = firstLine.slice(0, 2);
  } catch (err: any) {
    return { success: false, backedUp: false, error: sanitizeGitOutput(err?.message || 'Git status failed.') };
  }

  let backedUp = false;
  let trashId: string | undefined;
  if (fs.existsSync(safe.absPath) && fs.statSync(safe.absPath).isFile()) {
    try {
      trashId = backupFileToTrash(cwd, safe.relPath, safe.absPath);
      backedUp = true;
    } catch (err: any) {
      return {
        success: false,
        backedUp: false,
        error: `Could not back up file to .trash/: ${err?.message || 'unknown error'}`,
      };
    }
  }

  try {
    if (statusXy === '??') {
      if (fs.existsSync(safe.absPath)) fs.unlinkSync(safe.absPath);
      return {
        success: true,
        backedUp,
        trashId,
        message: 'Moved new file to Trash (.trash/).',
      };
    }

    if (statusXy[0] === 'A') {
      await execFn(`git rm --cached -f -- ${JSON.stringify(safe.relPath)}`, { cwd });
      if (fs.existsSync(safe.absPath)) fs.unlinkSync(safe.absPath);
      return {
        success: true,
        backedUp,
        trashId,
        message: 'Removed staged new file (backup saved in .trash/).',
      };
    }

    await execFn(`git checkout HEAD -- ${JSON.stringify(safe.relPath)}`, { cwd });
    return {
      success: true,
      backedUp,
      trashId,
      message: backedUp
        ? 'Restored previous saved version (your draft was backed up in .trash/).'
        : 'Restored previous saved version.',
    };
  } catch (err: any) {
    return {
      success: false,
      backedUp,
      trashId,
      error: sanitizeGitOutput(err?.stderr || err?.message || 'Could not discard change.'),
    };
  }
}

/**
 * Strict SSRF guard for reachability checks on user-supplied or Pages URLs.
 */
export function isSafePublicHttpUrl(urlStr: string): boolean {
  if (!urlStr || typeof urlStr !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(urlStr.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '[::1]' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false;
  }

  // Block private / loopback / link-local IPv4 literals
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [, aStr, bStr] = ipv4Match;
    const a = Number(aStr);
    const b = Number(bStr);
    if (a === 127 || a === 10 || a === 0) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
  }

  // Block IPv6 private/link-local literals
  if (host.startsWith('[') && (/^\[(?:fc|fd|fe80|::1)/i.test(host))) {
    return false;
  }

  return true;
}

const liveStatusCache = new Map<string, { at: number; data: LiveDeployStatus }>();
const siteReachCache = new Map<string, { at: number; data: SiteReachabilityResult }>();

export function clearDeployStatusCaches(): void {
  liveStatusCache.clear();
  siteReachCache.clear();
}

export async function checkLiveDeployStatus(options: {
  owner: string | null;
  repo: string | null;
  token?: string | null;
  fetchFn?: typeof fetch;
  now?: number;
  forceRefresh?: boolean;
}): Promise<LiveDeployStatus> {
  const now = options.now ?? Date.now();
  const checkedAt = new Date(now).toISOString();

  if (!options.owner || !options.repo) {
    return {
      state: 'unavailable',
      summary: 'Connect your GitHub repository to check deploy status.',
      checkedAt,
      pagesStatus: 'not connected',
    };
  }

  const key = `${options.owner}/${options.repo}`.toLowerCase();
  if (!options.forceRefresh) {
    const hit = liveStatusCache.get(key);
    if (hit && now - hit.at < STATUS_CACHE_TTL_MS) {
      return hit.data;
    }
  }

  const fetchFn = options.fetchFn || globalThis.fetch;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Pomegranate-Dashboard/1.0',
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  try {
    const url = `https://api.github.com/repos/${options.owner}/${options.repo}/actions/workflows/deploy.yml/runs?per_page=1`;
    const res = await fetchFn(url, { headers, signal: AbortSignal.timeout(5000) });

    if (res.status === 404) {
      const data: LiveDeployStatus = {
        state: 'not_run',
        summary: 'No GitHub Pages workflow runs found yet.',
        checkedAt,
        pagesStatus: 'not run yet',
      };
      liveStatusCache.set(key, { at: now, data });
      return data;
    }

    if (!res.ok) {
      const data: LiveDeployStatus = {
        state: 'unavailable',
        summary:
          res.status === 403 || res.status === 429
            ? 'GitHub rate limit reached — status unavailable right now.'
            : `Could not check GitHub Actions (HTTP ${res.status}).`,
        checkedAt,
        pagesStatus: 'unavailable',
      };
      liveStatusCache.set(key, { at: now, data });
      return data;
    }

    const json = (await res.json()) as any;
    const run = Array.isArray(json?.workflow_runs) ? json.workflow_runs[0] : null;
    if (!run) {
      const data: LiveDeployStatus = {
        state: 'not_run',
        summary: 'No deploys have run yet. Enable Actions on your fork and push once.',
        checkedAt,
        pagesStatus: 'not run yet',
      };
      liveStatusCache.set(key, { at: now, data });
      return data;
    }

    let state: LiveDeployStatus['state'] = 'unavailable';
    let summary = 'Unknown deploy status.';
    let pagesStatus = run.status || 'unknown';

    if (run.status === 'queued' || run.status === 'waiting' || run.status === 'pending') {
      state = 'queued';
      summary = 'Deploy queued on GitHub Actions.';
      pagesStatus = 'queued';
    } else if (run.status === 'in_progress') {
      state = 'building';
      summary = 'Building & deploying on GitHub Actions…';
      pagesStatus = 'building';
    } else if (run.status === 'completed') {
      if (run.conclusion === 'success') {
        state = 'live';
        summary = 'Last GitHub Pages deploy succeeded.';
        pagesStatus = 'succeeded';
      } else if (run.conclusion === 'failure' || run.conclusion === 'timed_out') {
        state = 'failed';
        summary = 'Last GitHub Pages deploy failed — open the run log for details.';
        pagesStatus = 'failed';
      } else {
        state = 'unavailable';
        summary = `Last deploy ended with status: ${run.conclusion || 'unknown'}.`;
        pagesStatus = String(run.conclusion || 'unknown');
      }
    }

    const data: LiveDeployStatus = {
      state,
      summary,
      runUrl: typeof run.html_url === 'string' ? run.html_url : undefined,
      updatedAt: typeof run.updated_at === 'string' ? run.updated_at : undefined,
      commitSha: typeof run.head_sha === 'string' ? run.head_sha.slice(0, 7) : undefined,
      checkedAt,
      pagesStatus,
    };
    liveStatusCache.set(key, { at: now, data });
    return data;
  } catch {
    return {
      state: 'unavailable',
      summary: 'Status unavailable right now (offline or timed out).',
      checkedAt,
      pagesStatus: 'unavailable',
    };
  }
}

export const MAX_CHECK_BODY_BYTES = 64 * 1024;
export const MAX_CHECK_REDIRECTS = 3;
export const SITE_CHECK_CACHE_TTL_MS = 15 * 1000;
const PAUSED_META_REGEX = /<meta\s+[^>]*name\s*=\s*["']pomegranate-state["'][^>]*content\s*=\s*["']paused["'][^>]*>|<meta\s+[^>]*content\s*=\s*["']paused["'][^>]*name\s*=\s*["']pomegranate-state["'][^>]*>/i;

async function readBodyCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    try {
      const txt = await res.text();
      return txt.slice(0, maxBytes);
    } catch {
      return '';
    }
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let total = 0;
  let out = '';
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      total += slice.byteLength;
      out += decoder.decode(slice, { stream: true });
      if (value.byteLength >= remaining) {
        try {
          await reader.cancel();
        } catch {}
        break;
      }
    }
    out += decoder.decode();
  } catch {}
  return out;
}

export async function checkSiteReachable(
  urlStr: string,
  options: { fetchFn?: typeof fetch; now?: number; forceRefresh?: boolean } = {}
): Promise<SiteReachabilityResult> {
  const now = options.now ?? Date.now();
  const checkedAt = new Date(now).toISOString();

  if (!isSafePublicHttpUrl(urlStr)) {
    return {
      reachable: false,
      paused: false,
      checkedAt,
      reason: 'Only public http:// or https:// URLs can be checked.',
    };
  }

  const key = urlStr.trim().toLowerCase();
  if (!options.forceRefresh) {
    const hit = siteReachCache.get(key);
    if (hit && now - hit.at < SITE_CHECK_CACHE_TTL_MS) {
      return hit.data;
    }
  }

  const fetchFn = options.fetchFn || globalThis.fetch;
  try {
    let currentUrl = new URL(urlStr.trim());
    currentUrl.searchParams.set('_pm_check', String(now));
    let res: Response | null = null;

    for (let hop = 0; hop <= MAX_CHECK_REDIRECTS; hop++) {
      if (!isSafePublicHttpUrl(currentUrl.toString())) {
        return {
          reachable: false,
          paused: false,
          checkedAt,
          reason: 'Blocked redirect to a non-public address.',
        };
      }
      res = await fetchFn(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'Cache-Control': 'no-cache, no-store',
          Pragma: 'no-cache',
        },
        signal: AbortSignal.timeout(5000),
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc || hop === MAX_CHECK_REDIRECTS) {
          break;
        }
        currentUrl = new URL(loc, currentUrl);
        continue;
      }
      break;
    }

    if (!res) {
      return {
        reachable: false,
        paused: false,
        checkedAt,
        reason: 'Could not reach site.',
      };
    }

    const bodySnippet = await readBodyCapped(res, MAX_CHECK_BODY_BYTES);
    const isPaused = PAUSED_META_REGEX.test(bodySnippet);
    const rawAge = res.headers.get('age');
    const parsedAge = rawAge !== null ? Number.parseInt(rawAge, 10) : NaN;
    const cacheAgeSeconds = Number.isFinite(parsedAge) && parsedAge >= 0 ? parsedAge : undefined;
    const cacheStatus =
      res.headers.get('x-cache') ||
      res.headers.get('cf-cache-status') ||
      res.headers.get('x-vercel-cache') ||
      undefined;

    const data: SiteReachabilityResult = {
      reachable: res.ok,
      paused: isPaused,
      status: res.status,
      checkedAt,
      cacheAgeSeconds,
      cacheStatus: cacheStatus ? cacheStatus.slice(0, 48) : undefined,
      reason: isPaused
        ? `Serving paused maintenance page (HTTP ${res.status})`
        : res.ok
          ? `Responded (HTTP ${res.status})`
          : `Returned HTTP ${res.status}`,
    };
    siteReachCache.set(key, { at: now, data });
    return data;
  } catch {
    const data: SiteReachabilityResult = {
      reachable: false,
      paused: false,
      checkedAt,
      reason: 'Could not reach site (offline, DNS not ready, or timed out).',
    };
    siteReachCache.set(key, { at: now, data });
    return data;
  }
}
