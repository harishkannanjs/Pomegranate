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
import type { ExternalDeploySignal, ExternalHostPlatform } from './host-state.ts';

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
  isPushed?: boolean;
}

export interface LastUndoneCommit {
  sha: string;
  shortSha: string;
  message: string;
  branch: string;
  wasPushed: boolean;
  newHeadSha: string;
  undoneAt: string;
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
  lastUndoneCommit: LastUndoneCommit | null;
  deployTargets: { vercel?: string; netlify?: string; cloudflare?: string };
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

function hasInProgressGitOperation(cwd: string): string | null {
  try {
    const dotGitPath = path.resolve(cwd, '.git');
    if (!fs.existsSync(dotGitPath) || !fs.statSync(dotGitPath).isDirectory()) {
      return null;
    }
    if (fs.existsSync(path.join(dotGitPath, 'MERGE_HEAD'))) return 'merge';
    if (fs.existsSync(path.join(dotGitPath, 'REVERT_HEAD'))) return 'revert';
    if (fs.existsSync(path.join(dotGitPath, 'CHERRY_PICK_HEAD'))) return 'cherry-pick';
    if (
      fs.existsSync(path.join(dotGitPath, 'rebase-merge')) ||
      fs.existsSync(path.join(dotGitPath, 'rebase-apply'))
    ) {
      return 'rebase';
    }
  } catch {}
  return null;
}

const SAFE_REVERT_BRANCH_RE = /^[a-zA-Z0-9_.\-/]+$/;

/**
 * Safe soft-reset undo eligibility:
 * Uses `git reset --soft HEAD~1` which never overwrites working tree files,
 * never deletes untracked files, and never force-pushes. Always available for
 * non-merge, non-root commits (pushed or unpushed, clean or dirty tree) as
 * long as no other git operation is in progress.
 */
export async function getRevertEligibility(
  cwd: string = process.cwd(),
  branch: string,
  changedCount: number,
  execFn: ExecFn = defaultExec
): Promise<RevertEligibility> {
  const activeOp = hasInProgressGitOperation(cwd);
  if (activeOp) {
    return {
      allowed: false,
      reason: `Finish or abort the in-progress git ${activeOp} before undoing the last commit.`,
    };
  }

  let headSha = '';
  let headMessage = '';
  let parentCount = 0;
  try {
    const sep = '\x1f';
    const { stdout } = await execFn(`git log -1 --format=%H${sep}%s${sep}%ae${sep}%P`, { cwd });
    const [sha, msg, , parents] = stdout.trim().split(sep);
    headSha = (sha || '').trim();
    headMessage = (msg || '').trim();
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

  const trimmedBranch = (branch || '').trim();
  if (!trimmedBranch || trimmedBranch === 'HEAD' || !SAFE_REVERT_BRANCH_RE.test(trimmedBranch)) {
    return {
      allowed: false,
      reason: 'Switch to a branch before undoing the last commit.',
      headSha,
      headMessage,
    };
  }

  let isPushed = false;
  try {
    await execFn(`git merge-base --is-ancestor HEAD origin/${trimmedBranch}`, { cwd });
    isPushed = true;
  } catch {
    isPushed = false;
  }

  const dirtySuffix =
    changedCount > 0
      ? ` Existing uncommitted files (${changedCount}) stay untouched.`
      : '';

  return {
    allowed: true,
    isPushed,
    reason: isPushed
      ? `Brings the last pushed commit back as unsaved changes without touching local edits or untracked files (never force-pushes).${dirtySuffix}`
      : `Brings the last local commit back as unsaved changes without touching local edits or untracked files.${dirtySuffix}`,
    headSha,
    headMessage,
  };
}

export function getLastUndoneCommitPath(cwd: string = process.cwd()): string {
  return path.resolve(cwd, '.pomegranate', 'last-undone-commit.json');
}

/**
 * Checks whether the last soft-reset undone commit stored in
 * `.pomegranate/last-undone-commit.json` can still be restored losslessly
 * via `git reset --soft ORIG_HEAD`.
 */
export async function getLastUndoneCommit(
  cwd: string = process.cwd(),
  branch: string,
  execFn: ExecFn = defaultExec
): Promise<LastUndoneCommit | null> {
  if (hasInProgressGitOperation(cwd)) return null;

  const metaPath = getLastUndoneCommitPath(cwd);
  let raw: Record<string, unknown>;
  try {
    if (!fs.existsSync(metaPath)) return null;
    raw = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
  } catch {
    return null;
  }

  if (!raw || typeof raw !== 'object' || raw.restoredAt) return null;
  const sha = typeof raw.sha === 'string' ? raw.sha.trim() : '';
  if (!sha || !/^[a-f0-9]{7,40}$/i.test(sha)) return null;

  const recordedBranch = typeof raw.branch === 'string' ? raw.branch.trim() : '';
  if (recordedBranch && branch && recordedBranch !== branch) return null;

  let origHeadSha = '';
  let headSha = '';
  try {
    const [{ stdout: origOut }, { stdout: headOut }] = await Promise.all([
      execFn('git rev-parse --verify ORIG_HEAD', { cwd }),
      execFn('git rev-parse --verify HEAD', { cwd }),
    ]);
    origHeadSha = origOut.trim();
    headSha = headOut.trim();
  } catch {
    return null;
  }

  if (!origHeadSha || !headSha) return null;
  if (origHeadSha.toLowerCase() !== sha.toLowerCase()) return null;
  if (headSha.toLowerCase() === origHeadSha.toLowerCase()) return null;

  const newHeadSha = typeof raw.newHeadSha === 'string' ? raw.newHeadSha.trim() : '';
  if (newHeadSha && !headSha.toLowerCase().startsWith(newHeadSha.toLowerCase())) {
    return null;
  }

  return {
    sha: origHeadSha,
    shortSha: typeof raw.shortSha === 'string' && raw.shortSha.trim() ? raw.shortSha.trim() : origHeadSha.slice(0, 7),
    message: typeof raw.message === 'string' ? raw.message.trim() : '',
    branch: recordedBranch || branch,
    wasPushed: Boolean(raw.wasPushed),
    newHeadSha,
    undoneAt: typeof raw.undoneAt === 'string' ? raw.undoneAt : '',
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
  let deployHidden: { github?: boolean } = {};
  try {
    const pRaw = fs.readFileSync(path.resolve(cwd, 'profile.json'), 'utf-8');
    const pData = JSON.parse(pRaw);
    profileSiteUrl = typeof pData.siteUrl === 'string' ? pData.siteUrl : '';
    if (pData.deployTargets && typeof pData.deployTargets === 'object') {
      deployTargets = pData.deployTargets;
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
  const lastUndoneCommit = await getLastUndoneCommit(cwd, branch, execFn);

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
    lastUndoneCommit,
    deployTargets,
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

export interface ExternalDeploySignalsMap {
  vercel: ExternalDeploySignal;
  netlify: ExternalDeploySignal;
  cloudflare: ExternalDeploySignal;
}

export interface NetlifySiteLinkInfo {
  linkedRepoUrl: string | null;
  matchesRepo: boolean | null;
  publishedState: string | null;
  commitRef: string | null;
  sslUrl: string | null;
}

const liveStatusCache = new Map<string, { at: number; data: LiveDeployStatus }>();
const siteReachCache = new Map<string, { at: number; data: SiteReachabilityResult }>();
const externalSignalsCache = new Map<string, { at: number; data: ExternalDeploySignalsMap }>();
const externalDeploymentUrlsCache = new Map<
  string,
  { at: number; data: Partial<Record<ExternalHostPlatform, string>> }
>();
const netlifyLinkCache = new Map<string, { at: number; data: NetlifySiteLinkInfo | null }>();

export function clearDeployStatusCaches(): void {
  liveStatusCache.clear();
  siteReachCache.clear();
  externalSignalsCache.clear();
  externalDeploymentUrlsCache.clear();
  netlifyLinkCache.clear();
}

function emptyExternalSignal(
  state: ExternalDeploySignal['state'] = 'none',
  summary = ''
): ExternalDeploySignal {
  return { state, summary, source: 'none' };
}

function isAllowedProviderHost(platform: ExternalHostPlatform, host: string): boolean {
  const lower = host.toLowerCase();
  if (platform === 'vercel') {
    return lower === 'vercel.com' || lower.endsWith('.vercel.app');
  }
  if (platform === 'netlify') {
    return lower === 'app.netlify.com' || lower.endsWith('.netlify.app');
  }
  return lower === 'dash.cloudflare.com' || lower.endsWith('.pages.dev');
}

export function sanitizeProviderUrl(
  platform: ExternalHostPlatform,
  rawUrl: string | undefined | null
): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
  if (!isAllowedProviderHost(platform, parsed.hostname)) return undefined;
  return parsed.toString();
}

function extractVercelProjectUrl(deploymentUrl: string | undefined): string | undefined {
  if (!deploymentUrl) return undefined;
  try {
    const parsed = new URL(deploymentUrl);
    if (parsed.hostname.toLowerCase() !== 'vercel.com') return undefined;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      return `https://vercel.com/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`;
    }
  } catch {}
  return undefined;
}

function extractDetectedLiveUrl(
  platform: ExternalHostPlatform,
  candidates: Array<string | undefined | null>
): string | undefined {
  const suffix =
    platform === 'vercel'
      ? '.vercel.app'
      : platform === 'netlify'
        ? '.netlify.app'
        : '.pages.dev';

  const rx = new RegExp(`https://[a-z0-9.-]+\\${suffix}(?:/[a-z0-9._~:/?#\\[\\]@!$&'()*+,;=-]*)?`, 'gi');

  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const matches = raw.match(rx) || [];
    for (const m of matches) {
      const cleaned = m.replace(/[).,;'"`]+$/, '');
      const safe = sanitizeProviderUrl(platform, cleaned);
      if (safe && new URL(safe).hostname.toLowerCase().endsWith(suffix)) {
        return new URL(safe).origin;
      }
    }
  }
  return undefined;
}

function isSafeRepoSegment(seg: string | null | undefined): seg is string {
  return Boolean(seg && seg !== '.' && seg !== '..' && SAFE_GH_SEG.test(seg));
}

function mapStatusState(raw: string | undefined): ExternalDeploySignal['state'] {
  const s = (raw || '').toLowerCase();
  if (s === 'success') return 'success';
  if (s === 'pending' || s === 'queued' || s === 'in_progress') return 'pending';
  if (s === 'failure' || s === 'timed_out') return 'failure';
  if (s === 'error' || s === 'cancelled') return 'error';
  return 'none';
}

function mapCheckRunState(status?: string, conclusion?: string | null): ExternalDeploySignal['state'] {
  const st = (status || '').toLowerCase();
  if (st === 'queued' || st === 'waiting' || st === 'pending' || st === 'in_progress') {
    return 'pending';
  }
  if (st === 'completed') {
    const c = (conclusion || '').toLowerCase();
    if (c === 'success') return 'success';
    if (c === 'failure' || c === 'timed_out' || c === 'action_required') return 'failure';
    if (c === 'cancelled' || c === 'startup_failure') return 'error';
  }
  return 'none';
}

function pickBestSignal(
  platform: ExternalHostPlatform,
  label: string,
  candidates: ExternalDeploySignal[]
): ExternalDeploySignal {
  const actionable = candidates.filter((c) => c.state !== 'none' && c.state !== 'unavailable');
  if (actionable.length === 0) return emptyExternalSignal('none', '');

  actionable.sort((a, b) => {
    const ta = a.updatedAt ? Date.parse(a.updatedAt) || 0 : 0;
    const tb = b.updatedAt ? Date.parse(b.updatedAt) || 0 : 0;
    return tb - ta;
  });

  const best = { ...actionable[0] };
  if (!best.summary) {
    best.summary =
      best.state === 'success'
        ? `${label} deployment confirmed on GitHub.`
        : best.state === 'pending'
          ? `Deploying on ${label}...`
          : `Latest ${label} deployment failed on GitHub.`;
  }
  if (platform === 'vercel' && best.deploymentUrl && !best.projectUrl) {
    best.projectUrl = extractVercelProjectUrl(best.deploymentUrl);
  }
  return best;
}

/**
 * Checks GitHub Commit Statuses + Check Runs on the remote branch tip to detect
 * external host deployments (Vercel, Netlify, Cloudflare Pages) with zero backend
 * and zero extra setup on public repos (optional Device Flow token for private repos).
 */
export async function checkExternalDeploySignals(options: {
  owner: string | null;
  repo: string | null;
  ref?: string | null;
  token?: string | null;
  fetchFn?: typeof fetch;
  now?: number;
  forceRefresh?: boolean;
}): Promise<ExternalDeploySignalsMap> {
  const now = options.now ?? Date.now();
  const unavailable = (summary: string): ExternalDeploySignalsMap => ({
    vercel: emptyExternalSignal('unavailable', summary),
    netlify: emptyExternalSignal('unavailable', summary),
    cloudflare: emptyExternalSignal('unavailable', summary),
  });

  if (!isSafeRepoSegment(options.owner) || !isSafeRepoSegment(options.repo)) {
    return unavailable('Connect your GitHub repository to check external deploy status.');
  }

  const ref = (options.ref || 'HEAD').trim() || 'HEAD';
  const key = `${options.owner}/${options.repo}@${ref}`.toLowerCase();
  if (!options.forceRefresh) {
    const hit = externalSignalsCache.get(key);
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

  const base = `https://api.github.com/repos/${encodeURIComponent(options.owner)}/${encodeURIComponent(options.repo)}/commits/${encodeURIComponent(ref)}`;

  try {
    const [statusRes, checksRes] = await Promise.allSettled([
      fetchFn(`${base}/status`, { headers, signal: AbortSignal.timeout(5000) }),
      fetchFn(`${base}/check-runs?per_page=30`, { headers, signal: AbortSignal.timeout(5000) }),
    ]);

    let anyOk = false;
    let rateLimited = false;
    const buckets: Record<ExternalHostPlatform, ExternalDeploySignal[]> = {
      vercel: [],
      netlify: [],
      cloudflare: [],
    };

    if (statusRes.status === 'fulfilled') {
      const res = statusRes.value;
      if (res.ok) {
        anyOk = true;
        const json = (await res.json().catch(() => ({}))) as any;
        const statuses: any[] = Array.isArray(json?.statuses) ? json.statuses : [];
        for (const st of statuses) {
          const ctx = typeof st?.context === 'string' ? st.context.trim() : '';
          let platform: ExternalHostPlatform | null = null;
          if (/^vercel(\b|$)/i.test(ctx)) platform = 'vercel';
          else if (/^(?:deploy\/)?netlify(\b|$)/i.test(ctx)) platform = 'netlify';
          else if (/^cloudflare(\b|$)/i.test(ctx)) platform = 'cloudflare';
          if (!platform) continue;

          const state = mapStatusState(st?.state);
          const deploymentUrl = sanitizeProviderUrl(platform, st?.target_url);
          const description = typeof st?.description === 'string' ? st.description.trim() : '';
          buckets[platform].push({
            state,
            summary: description,
            source: 'status',
            deploymentUrl,
            projectUrl: platform === 'vercel' ? extractVercelProjectUrl(deploymentUrl) : undefined,
            detectedLiveUrl: extractDetectedLiveUrl(platform, [st?.target_url, description]),
            updatedAt: typeof st?.updated_at === 'string' ? st.updated_at : undefined,
            context: ctx || undefined,
          });
        }
      } else if (res.status === 403 || res.status === 429) {
        rateLimited = true;
      }
    }

    if (checksRes.status === 'fulfilled') {
      const res = checksRes.value;
      if (res.ok) {
        anyOk = true;
        const json = (await res.json().catch(() => ({}))) as any;
        const runs: any[] = Array.isArray(json?.check_runs) ? json.check_runs : [];
        for (const run of runs) {
          const slug = typeof run?.app?.slug === 'string' ? run.app.slug.toLowerCase() : '';
          const name = typeof run?.name === 'string' ? run.name.trim() : '';
          let platform: ExternalHostPlatform | null = null;
          if (slug === 'vercel' || /^vercel(\b|$)/i.test(name)) platform = 'vercel';
          else if (slug === 'netlify' || /^netlify(\b|$)/i.test(name)) platform = 'netlify';
          else if (slug === 'cloudflare-pages' || /^cloudflare pages/i.test(name)) {
            platform = 'cloudflare';
          }
          if (!platform) continue;

          const state = mapCheckRunState(run?.status, run?.conclusion);
          const deploymentUrl = sanitizeProviderUrl(platform, run?.details_url || run?.html_url);
          const title = typeof run?.output?.title === 'string' ? run.output.title.trim() : '';
          const summaryText =
            typeof run?.output?.summary === 'string' ? run.output.summary.trim() : '';
          buckets[platform].push({
            state,
            summary: title,
            source: 'check_run',
            deploymentUrl,
            projectUrl: platform === 'vercel' ? extractVercelProjectUrl(deploymentUrl) : undefined,
            detectedLiveUrl: extractDetectedLiveUrl(platform, [
              run?.details_url,
              summaryText,
              title,
            ]),
            updatedAt:
              typeof run?.completed_at === 'string'
                ? run.completed_at
                : typeof run?.started_at === 'string'
                  ? run.started_at
                  : undefined,
            context: name || slug || undefined,
          });
        }
      } else if (res.status === 403 || res.status === 429) {
        rateLimited = true;
      }
    }

    if (!anyOk) {
      const msg = rateLimited
        ? 'GitHub rate limit reached — external deploy detection paused briefly.'
        : 'Could not read external deploy status from GitHub right now.';
      const data = unavailable(msg);
      externalSignalsCache.set(key, { at: now, data });
      return data;
    }

    const data: ExternalDeploySignalsMap = {
      vercel: pickBestSignal('vercel', 'Vercel', buckets.vercel),
      netlify: pickBestSignal('netlify', 'Netlify', buckets.netlify),
      cloudflare: pickBestSignal('cloudflare', 'Cloudflare Pages', buckets.cloudflare),
    };
    externalSignalsCache.set(key, { at: now, data });
    return data;
  } catch {
    return unavailable('External deploy status unavailable right now (offline or timed out).');
  }
}

/**
 * Discovers actual hosted live URLs (`*.vercel.app`, `*.netlify.app`, `*.pages.dev`)
 * via GitHub's Deployments API `environment_url`, which stays available on public repos
 * without auth (and forwards the Device Flow token on private repos).
 *
 * Strictly ignores dashboard URLs (`vercel.com`, `app.netlify.com`, `dash.cloudflare.com`)
 * because those return HTTP 200 even after a project is deleted.
 */
export async function discoverExternalDeploymentUrls(options: {
  owner: string | null;
  repo: string | null;
  token?: string | null;
  fetchFn?: typeof fetch;
  now?: number;
  forceRefresh?: boolean;
}): Promise<Partial<Record<ExternalHostPlatform, string>>> {
  const now = options.now ?? Date.now();
  if (!isSafeRepoSegment(options.owner) || !isSafeRepoSegment(options.repo)) {
    return {};
  }

  const key = `${options.owner}/${options.repo}`.toLowerCase();
  if (!options.forceRefresh) {
    const hit = externalDeploymentUrlsCache.get(key);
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

  const repoBase = `https://api.github.com/repos/${encodeURIComponent(options.owner)}/${encodeURIComponent(options.repo)}`;
  try {
    const depRes = await fetchFn(`${repoBase}/deployments?per_page=10`, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    if (!depRes.ok) {
      externalDeploymentUrlsCache.set(key, { at: now, data: {} });
      return {};
    }
    const parsedDeps = await depRes.json().catch(() => null);
    const deployments: any[] = Array.isArray(parsedDeps) ? parsedDeps : [];

    const classify = (dep: any): ExternalHostPlatform | null => {
      const env = typeof dep?.environment === 'string' ? dep.environment.toLowerCase() : '';
      const login = typeof dep?.creator?.login === 'string' ? dep.creator.login.toLowerCase() : '';
      const desc = typeof dep?.description === 'string' ? dep.description.toLowerCase() : '';
      if (login.includes('vercel') || env.includes('vercel') || desc.includes('vercel')) {
        return 'vercel';
      }
      if (login.includes('netlify') || env.includes('netlify') || desc.includes('netlify')) {
        return 'netlify';
      }
      if (
        login.includes('cloudflare') ||
        env.includes('cloudflare') ||
        env.includes('pages') ||
        desc.includes('cloudflare')
      ) {
        return 'cloudflare';
      }
      return null;
    };

    const chosen: Partial<Record<ExternalHostPlatform, { id: number; isProd: boolean; at: number }>> = {};
    for (const dep of deployments) {
      const platform = classify(dep);
      const id = typeof dep?.id === 'number' && Number.isFinite(dep.id) && dep.id > 0 ? dep.id : null;
      if (!platform || id === null) continue;
      const env = typeof dep?.environment === 'string' ? dep.environment.toLowerCase() : '';
      const isProd = env.includes('production') || env === 'prod';
      const at = typeof dep?.updated_at === 'string' ? Date.parse(dep.updated_at) || 0 : 0;
      const prev = chosen[platform];
      if (!prev || (isProd && !prev.isProd) || (isProd === prev.isProd && at > prev.at)) {
        chosen[platform] = { id, isProd, at };
      }
    }

    const result: Partial<Record<ExternalHostPlatform, string>> = {};
    await Promise.allSettled(
      (Object.entries(chosen) as Array<[ExternalHostPlatform, { id: number }]>).map(
        async ([platform, info]) => {
          const suffix =
            platform === 'vercel'
              ? '.vercel.app'
              : platform === 'netlify'
                ? '.netlify.app'
                : '.pages.dev';
          const stRes = await fetchFn(`${repoBase}/deployments/${info.id}/statuses?per_page=3`, {
            headers,
            signal: AbortSignal.timeout(5000),
          });
          if (!stRes.ok) return;
          const statuses = (await stRes.json().catch(() => [])) as any[];
          if (!Array.isArray(statuses)) return;
          for (const st of statuses) {
            const candidates = [st?.environment_url, st?.target_url];
            for (const raw of candidates) {
              const safe = sanitizeProviderUrl(platform, raw);
              if (safe) {
                const parsed = new URL(safe);
                if (parsed.hostname.toLowerCase().endsWith(suffix)) {
                  result[platform] = parsed.origin;
                  return;
                }
              }
            }
          }
        }
      )
    );

    externalDeploymentUrlsCache.set(key, { at: now, data: result });
    return result;
  } catch {
    return {};
  }
}

/**
 * Verifies a public `*.netlify.app` site's linked GitHub repo via Netlify's
 * unauthenticated site metadata endpoint (strictly restricted to `.netlify.app` hostnames).
 */
export async function checkNetlifySiteLink(
  urlStr: string,
  expectedOwner: string | null,
  expectedRepo: string | null,
  options: { fetchFn?: typeof fetch; now?: number; forceRefresh?: boolean } = {}
): Promise<NetlifySiteLinkInfo | null> {
  if (!urlStr || typeof urlStr !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(urlStr.trim());
  } catch {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (!hostname.endsWith('.netlify.app') || !/^[a-z0-9.-]+\.netlify\.app$/.test(hostname)) {
    return null;
  }

  const now = options.now ?? Date.now();
  const key = `${hostname}|${expectedOwner || ''}/${expectedRepo || ''}`.toLowerCase();
  if (!options.forceRefresh) {
    const hit = netlifyLinkCache.get(key);
    if (hit && now - hit.at < SITE_CHECK_CACHE_TTL_MS) {
      return hit.data;
    }
  }

  const fetchFn = options.fetchFn || globalThis.fetch;
  try {
    const res = await fetchFn(
      `https://api.netlify.com/api/v1/sites/${encodeURIComponent(hostname)}`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Pomegranate-Dashboard/1.0',
        },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!res.ok) {
      netlifyLinkCache.set(key, { at: now, data: null });
      return null;
    }
    const json = (await res.json().catch(() => null)) as any;
    if (!json || typeof json !== 'object') {
      netlifyLinkCache.set(key, { at: now, data: null });
      return null;
    }
    const linkedRepoUrl =
      typeof json.repo_url === 'string' && json.repo_url.trim() ? json.repo_url.trim() : null;
    const parsedLinked = linkedRepoUrl ? parseGitHubRemote(linkedRepoUrl) : null;
    const expectedNorm =
      isSafeRepoSegment(expectedOwner) && isSafeRepoSegment(expectedRepo)
        ? `https://github.com/${expectedOwner}/${expectedRepo}`.toLowerCase()
        : null;
    const linkedNorm = parsedLinked
      ? `https://github.com/${parsedLinked.owner}/${parsedLinked.repo}`.toLowerCase()
      : null;
    const matchesRepo = expectedNorm && linkedNorm ? linkedNorm === expectedNorm : null;
    const info: NetlifySiteLinkInfo = {
      linkedRepoUrl: parsedLinked
        ? `https://github.com/${parsedLinked.owner}/${parsedLinked.repo}`
        : null,
      matchesRepo,
      publishedState:
        typeof json.published_deploy?.state === 'string' ? json.published_deploy.state : null,
      commitRef:
        typeof json.published_deploy?.commit_ref === 'string'
          ? json.published_deploy.commit_ref.slice(0, 7)
          : null,
      sslUrl: sanitizeProviderUrl('netlify', json.ssl_url) || null,
    };
    netlifyLinkCache.set(key, { at: now, data: info });
    return info;
  } catch {
    return null;
  }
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

export const MAX_CHECK_REDIRECTS = 3;
export const SITE_CHECK_CACHE_TTL_MS = 15 * 1000;

const PAUSED_META_NAME_FIRST =
  /<meta\s+(?:[^>]*\s)?name\s*=\s*["']pomegranate-state["']\s+(?:[^>]*\s)?content\s*=\s*["']paused["'][^>]*>/i;
const PAUSED_META_CONTENT_FIRST =
  /<meta\s+(?:[^>]*\s)?content\s*=\s*["']paused["']\s+(?:[^>]*\s)?name\s*=\s*["']pomegranate-state["'][^>]*>/i;

function hasPausedMeta(htmlSnippet: string): boolean {
  const withoutComments = htmlSnippet.replace(/<!--[\s\S]*?-->/g, '');
  return (
    PAUSED_META_NAME_FIRST.test(withoutComments) ||
    PAUSED_META_CONTENT_FIRST.test(withoutComments)
  );
}

async function readPausedMetaFlag(res: Response): Promise<boolean> {
  if (!res.ok) {
    await res.body?.cancel?.().catch(() => {});
    return false;
  }
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType && !contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
    await res.body?.cancel?.().catch(() => {});
    return false;
  }
  const MAX_BYTES = 16 * 1024;
  let snippet = '';
  try {
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let total = 0;
      while (total < MAX_BYTES) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          snippet += decoder.decode(value, { stream: true });
          if (hasPausedMeta(snippet)) {
            await reader.cancel().catch(() => {});
            return true;
          }
          if (/<\/head>/i.test(snippet)) {
            await reader.cancel().catch(() => {});
            return false;
          }
        }
      }
      snippet += decoder.decode();
      await reader.cancel().catch(() => {});
    } else if (typeof res.text === 'function') {
      snippet = (await res.text()).slice(0, MAX_BYTES);
    }
  } catch {
    return false;
  }
  return hasPausedMeta(snippet);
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
        checkedAt,
        reason: 'Could not reach site.',
      };
    }

    const rawAge = res.headers.get('age');
    const parsedAge = rawAge !== null ? Number.parseInt(rawAge, 10) : NaN;
    const cacheAgeSeconds = Number.isFinite(parsedAge) && parsedAge >= 0 ? parsedAge : undefined;
    const cacheStatus =
      res.headers.get('x-cache') ||
      res.headers.get('cf-cache-status') ||
      res.headers.get('x-vercel-cache') ||
      undefined;

    const paused = await readPausedMetaFlag(res);

    const data: SiteReachabilityResult = {
      reachable: res.ok,
      paused,
      status: res.status,
      checkedAt,
      cacheAgeSeconds,
      cacheStatus: cacheStatus ? cacheStatus.slice(0, 48) : undefined,
      reason: res.ok
        ? paused
          ? `Paused screen is live (HTTP ${res.status})`
          : `Responded (HTTP ${res.status})`
        : `Returned HTTP ${res.status}`,
    };
    siteReachCache.set(key, { at: now, data });
    return data;
  } catch {
    const data: SiteReachabilityResult = {
      reachable: false,
      checkedAt,
      reason: 'Could not reach site (offline, DNS not ready, or timed out).',
    };
    siteReachCache.set(key, { at: now, data });
    return data;
  }
}
