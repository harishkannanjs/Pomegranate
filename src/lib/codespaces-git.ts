import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { exec as execCb, execFile as execFileCb } from 'node:child_process';

const execAsync = promisify(execCb);
const execFileAsync = promisify(execFileCb);

export const UPSTREAM_REPO = 'harishkannanjs/Pomegranate';
export const UPSTREAM_REPOS = ['harishkannanjs/Pomegranate', 'harishkannanjs/glyph.sh'] as const;
export const FALLBACK_RESUME_URL = 'https://github.com/codespaces';
export const DEFAULT_CONNECT_MESSAGE = 'Connect to GitHub from Pomegranate';

export interface ParsedGitHubRepo {
  owner: string;
  repo: string;
}

export interface PomegranateState {
  publicAcked?: boolean;
  publicAckedAt?: string;
  lastPushedAt?: string;
  skippedUpdateVersion?: string;
  remindLaterAt?: number;
}

export interface ClassifiedGitError {
  code:
    | 'NOT_CONNECTED'
    | 'MERGE_IN_PROGRESS'
    | 'NEEDS_SYNC'
    | 'CONFLICT'
    | 'NETWORK_OFFLINE'
    | 'AUTH_OR_RATE_LIMIT'
    | 'REPO_NOT_FOUND'
    | 'DISK_PERMISSION'
    | 'WORKFLOW_PERMISSION'
    | 'UNKNOWN';
  message: string;
  action: string;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
}

export type ExecFn = (
  cmd: string,
  options?: { cwd?: string; timeout?: number; maxBuffer?: number; env?: NodeJS.ProcessEnv }
) => Promise<ExecResult>;

export type PtyConnectCommitFn = (cwd: string) => Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
}>;

export interface RemoteMap {
  origin?: string;
  upstream?: string;
  [name: string]: string | undefined;
}

export interface AlignResult {
  success: boolean;
  aligned: boolean;
  strategy?: 'up-to-date' | 'reset-to-saved' | 'merged' | 'needs-merge-confirm' | 'conflict-aborted';
  needsSync?: boolean;
  conflict?: boolean;
  conflictingFiles?: string[];
  code?: string;
  message: string;
  action?: string;
  details?: string;
}

export interface EnsureForkResult {
  success: boolean;
  connected: boolean;
  forkedNow?: boolean;
  isFork?: boolean;
  owner?: string;
  repo?: string;
  origin?: string;
  upstream?: string;
  aligned?: boolean;
  strategy?: AlignResult['strategy'];
  needsSync?: boolean;
  conflict?: boolean;
  conflictingFiles?: string[];
  code?: string;
  message: string;
  action?: string;
  details?: string;
}

export interface CodespacesPushResult {
  success: boolean;
  branch: string;
  remote?: string;
  owner?: string;
  repo?: string;
  repoUrl?: string;
  hasNewCommit?: boolean;
  retried?: boolean;
  needsSync?: boolean;
  conflict?: boolean;
  conflictingFiles?: string[];
  workflowPermissionError?: boolean;
  syncForkUrl?: string;
  lastCommit?: string;
  lastPushedAt?: string;
  commitOutput?: string;
  pushOutput?: string;
  code?: string;
  message: string;
  action?: string;
  error?: string;
  details?: string;
}

const SAFE_GH_SEGMENT = /^[a-zA-Z0-9._-]+$/;
const SAFE_BRANCH_NAME = /^[a-zA-Z0-9_.\-/]+$/;

const defaultExec: ExecFn = async (cmd, options = {}) => {
  const result = await execAsync(cmd, {
    cwd: options.cwd,
    timeout: options.timeout ?? 60000,
    maxBuffer: options.maxBuffer ?? 20 * 1024 * 1024,
    env: options.env,
  });
  return {
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? ''),
  };
};

/**
 * Redacts GitHub tokens and authorization headers from any git output.
 */
export function sanitizeGitOutput(text: string): string {
  if (!text) return '';
  return text
    .replace(/gh[opsu]_[a-zA-Z0-9]{20,}/gi, '[REDACTED_TOKEN]')
    .replace(/github_pat_[a-zA-Z0-9_]{20,}/gi, '[REDACTED_TOKEN]')
    .replace(/AUTHORIZATION:\s*basic\s+[a-zA-Z0-9+/=]+/gi, 'AUTHORIZATION: [REDACTED]')
    .replace(/x-access-token:[a-zA-Z0-9_.-]+/gi, 'x-access-token:[REDACTED]');
}

/**
 * Strictly parses github.com repository URLs only.
 * Returns null for non-GitHub hosts, malformed URLs, or unsafe segments.
 */
export function parseGitHubRemote(remoteUrl: string): ParsedGitHubRepo | null {
  if (!remoteUrl || typeof remoteUrl !== 'string') return null;
  const trimmed = remoteUrl.trim();
  if (!trimmed) return null;

  let owner = '';
  let repo = '';

  // SCP-style SSH: git@github.com:owner/repo(.git)
  const scpMatch = trimmed.match(/^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
  if (scpMatch) {
    owner = scpMatch[1];
    repo = scpMatch[2];
  } else {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }

    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com') return null;
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'ssh:') return null;
    if (parsed.protocol === 'ssh:' && parsed.username !== 'git') return null;

    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length !== 2) return null;
    owner = segments[0];
    repo = segments[1].replace(/\.git$/i, '');
  }

  if (
    !owner ||
    !repo ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..' ||
    !SAFE_GH_SEGMENT.test(owner) ||
    !SAFE_GH_SEGMENT.test(repo)
  ) {
    return null;
  }

  return { owner, repo };
}

/**
 * Returns true if origin is a valid github.com repo that differs from upstream.
 */
export function isForkRemote(
  originUrl: string | undefined,
  upstreamUrl?: string | undefined,
  defaultUpstreamSlug: string = UPSTREAM_REPO
): boolean {
  const origin = originUrl ? parseGitHubRemote(originUrl) : null;
  if (!origin) return false;

  const originSlug = `${origin.owner}/${origin.repo}`.toLowerCase();
  const upstream = upstreamUrl ? parseGitHubRemote(upstreamUrl) : null;

  if (upstream) {
    const upstreamSlug = `${upstream.owner}/${upstream.repo}`.toLowerCase();
    if (originSlug === upstreamSlug) return false;
  }

  if (defaultUpstreamSlug && defaultUpstreamSlug !== UPSTREAM_REPO) {
    return originSlug !== defaultUpstreamSlug.toLowerCase();
  }

  return !UPSTREAM_REPOS.some((slug) => slug.toLowerCase() === originSlug);
}

/**
 * Builds validated github.com URLs for a parsed owner/repo.
 */
export function buildGitHubRepoUrls(owner: string, repo: string) {
  const isUserSite = repo.toLowerCase() === `${owner.toLowerCase()}.github.io`;
  return {
    repoUrl: `https://github.com/${owner}/${repo}`,
    actionsUrl: `https://github.com/${owner}/${repo}/actions`,
    pagesSettingsUrl: `https://github.com/${owner}/${repo}/settings/pages`,
    pagesUrl: isUserSite ? `https://${owner}.github.io/` : `https://${owner}.github.io/${repo}/`,
    syncForkUrl: `https://github.com/${owner}/${repo}`,
    resumeUrl: `https://codespaces.new/${owner}/${repo}?quickstart=1`,
    fallbackResumeUrl: FALLBACK_RESUME_URL,
  };
}

/**
 * Maps raw git / network errors to ONE plain-language message and ONE suggested action.
 */
export function classifyGitError(rawError: string): ClassifiedGitError {
  const text = (rawError || '').toLowerCase();

  if (
    text.includes('refusing to allow') &&
    (text.includes('workflow') || text.includes('workflows'))
  ) {
    return {
      code: 'WORKFLOW_PERMISSION',
      message:
        'GitHub blocked pushing an update to workflow files from this Codespace.',
      action: "Use 'Sync fork' on GitHub to finish this update.",
    };
  }

  if (
    text.includes('merge in progress') ||
    text.includes('you have unmerged paths') ||
    text.includes('merge_head')
  ) {
    return {
      code: 'MERGE_IN_PROGRESS',
      message: 'A previous sync is still open in your repository.',
      action: 'Choose which version to keep to finish or cancel the sync before pushing.',
    };
  }

  if (text.includes('conflict') || text.includes('automatic merge failed')) {
    return {
      code: 'CONFLICT',
      message: 'Both your saved blog and this Codespace changed the same file.',
      action: 'Pick whether to keep your saved version or keep what you just wrote.',
    };
  }

  if (
    text.includes('fetch first') ||
    text.includes('non-fast-forward') ||
    text.includes('updates were rejected because the remote contains work')
  ) {
    return {
      code: 'NEEDS_SYNC',
      message: 'Your GitHub copy has newer changes than this Codespace.',
      action: 'Click Push to GitHub again to sync and save your changes.',
    };
  }

  if (
    text.includes('could not resolve host') ||
    text.includes('failed to connect') ||
    text.includes('network is unreachable') ||
    text.includes('timed out') ||
    text.includes('connection reset') ||
    text.includes('unable to access')
  ) {
    return {
      code: 'NETWORK_OFFLINE',
      message: 'Could not reach GitHub right now.',
      action: 'Check your internet connection and try again in a moment.',
    };
  }

  if (
    text.includes('repository not found') ||
    text.includes('not found') ||
    text.includes('does not appear to be a git repository')
  ) {
    return {
      code: 'REPO_NOT_FOUND',
      message: 'Your GitHub repository could not be found.',
      action: 'Check if the repository was renamed or deleted on GitHub.',
    };
  }

  if (
    text.includes('403') ||
    text.includes('rate limit') ||
    text.includes('429') ||
    text.includes('permission to') ||
    text.includes('authentication failed') ||
    text.includes('could not read username') ||
    text.includes('http 401')
  ) {
    return {
      code: 'AUTH_OR_RATE_LIMIT',
      message: 'GitHub temporarily declined permission for this push.',
      action: 'Wait a minute and try again, or verify your GitHub access on github.com.',
    };
  }

  if (
    text.includes('permission denied') ||
    text.includes('read-only file system') ||
    text.includes('no space left') ||
    text.includes('eacces') ||
    text.includes('enospc')
  ) {
    return {
      code: 'DISK_PERMISSION',
      message: 'Could not save files in this Codespace due to disk or permission limits.',
      action: 'Free up disk space or restart the Codespace and try again.',
    };
  }

  return {
    code: 'UNKNOWN',
    message: 'Could not finish pushing to GitHub.',
    action: 'Try again, or open "Show details" for technical information.',
  };
}

/**
 * Serializes async git operations so concurrent requests can never interleave.
 */
export function createGitMutex() {
  let chain: Promise<void> = Promise.resolve();
  return async function runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = chain;
    chain = prev.then(() => next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };
}

export const sharedGitMutex = createGitMutex();

export function getStateFilePath(cwd: string = process.cwd()): string {
  return path.resolve(cwd, '.pomegranate', 'state.json');
}

export function readPomegranateState(cwd: string = process.cwd()): PomegranateState {
  const filePath = getStateFilePath(cwd);
  if (!fs.existsSync(filePath)) return {};
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as PomegranateState;
    }
  } catch {}
  return {};
}

export function writePomegranateState(
  cwd: string = process.cwd(),
  patch: Partial<PomegranateState>
): PomegranateState {
  const dir = path.resolve(cwd, '.pomegranate');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const current = readPomegranateState(cwd);
  const next: PomegranateState = { ...current, ...patch };
  const filePath = getStateFilePath(cwd);
  const tmpPath = `${filePath}.tmp.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2) + '\n', 'utf-8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    fs.copyFileSync(tmpPath, filePath);
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
  }
  return next;
}

/**
 * Parses `git remote -v` output into a map of remote name -> fetch URL.
 */
export function parseRemoteList(output: string): RemoteMap {
  const map: RemoteMap = {};
  for (const line of (output || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([^\s]+)\s+([^\s]+)(?:\s+\((fetch|push)\))?$/);
    if (!match) continue;
    const [, name, url, kind] = match;
    if (!kind || kind === 'fetch' || !map[name]) {
      map[name] = url;
    }
  }
  return map;
}

export async function getGitRemotes(
  cwd: string = process.cwd(),
  execFn: ExecFn = defaultExec
): Promise<RemoteMap> {
  try {
    const { stdout } = await execFn('git remote -v', { cwd });
    return parseRemoteList(stdout);
  } catch {
    return {};
  }
}

export async function getCurrentBranch(
  cwd: string = process.cwd(),
  execFn: ExecFn = defaultExec
): Promise<string> {
  try {
    const { stdout } = await execFn('git branch --show-current', { cwd });
    const branch = stdout.trim();
    if (branch && SAFE_BRANCH_NAME.test(branch)) return branch;
  } catch {}
  return 'master';
}

export async function isMergeInProgress(cwd: string = process.cwd()): Promise<boolean> {
  try {
    const mergeHeadPath = path.resolve(cwd, '.git', 'MERGE_HEAD');
    return fs.existsSync(mergeHeadPath);
  } catch {
    return false;
  }
}

export async function getConflictingFiles(
  cwd: string = process.cwd(),
  execFn: ExecFn = defaultExec
): Promise<string[]> {
  try {
    const { stdout } = await execFn('git diff --name-only --diff-filter=U', { cwd });
    return stdout
      .split(/\r?\n/)
      .map((f) => f.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * If a merge conflict involves ONLY paths under `Blogs/`, resolves every conflicting
 * path in favour of the user (`--ours` for content conflicts; keep deleted if the
 * user deleted it; keep modified if upstream deleted it) and completes the merge commit.
 * Returns `{ resolved: false }` immediately if any conflicting path is outside `Blogs/`.
 */
export async function resolveBlogsOnlyConflicts(
  cwd: string = process.cwd(),
  conflictingFiles: string[],
  execFn: ExecFn = defaultExec
): Promise<{ resolved: boolean; resolvedFiles: string[]; details?: string }> {
  const normalized = conflictingFiles.map((f) => f.replace(/\\/g, '/').trim()).filter(Boolean);
  if (normalized.length === 0) {
    return { resolved: false, resolvedFiles: [] };
  }
  if (!normalized.every((f) => f.startsWith('Blogs/'))) {
    return { resolved: false, resolvedFiles: [] };
  }

  try {
    const { stdout: statusOut } = await execFn('git status --porcelain', { cwd });
    const statusMap = new Map<string, string>();
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const xy = line.slice(0, 2);
      const rawPath = line.slice(3).trim().replace(/^"|"$/g, '').replace(/\\/g, '/');
      statusMap.set(rawPath, xy);
    }

    for (const file of normalized) {
      const xy = statusMap.get(file) || 'UU';
      const quoted = JSON.stringify(file);
      if (xy === 'DU' || xy === 'DD' || xy === 'UA') {
        // User deleted it (or upstream added something user didn't have) -> keep deleted
        await execFn(`git rm -f -- ${quoted}`, { cwd });
      } else if (xy === 'UD' || xy === 'AU') {
        // User modified/added it, upstream deleted it -> keep user's version
        await execFn(`git add -- ${quoted}`, { cwd });
      } else {
        // UU / AA content conflict -> keep user's side (--ours)
        await execFn(`git checkout --ours -- ${quoted}`, { cwd });
        await execFn(`git add -- ${quoted}`, { cwd });
      }
    }

    const remaining = await getConflictingFiles(cwd, execFn);
    if (remaining.length > 0) {
      return { resolved: false, resolvedFiles: [] };
    }

    const { stdout, stderr } = await execFn('git commit --no-edit', { cwd });
    return {
      resolved: true,
      resolvedFiles: normalized,
      details: sanitizeGitOutput(`${stdout}\n${stderr}`.trim()),
    };
  } catch (err: any) {
    return {
      resolved: false,
      resolvedFiles: [],
      details: sanitizeGitOutput(String(err?.stderr ?? err?.message ?? '').trim()),
    };
  }
}

async function refExists(
  ref: string,
  cwd: string,
  execFn: ExecFn
): Promise<boolean> {
  try {
    await execFn(`git rev-parse --verify --quiet ${ref}`, { cwd });
    return true;
  } catch {
    return false;
  }
}

/**
 * Default PTY-wrapped empty connect commit used in GitHub Codespaces.
 * GitHub installs a git wrapper at /usr/local/bin/git that prompts interactively
 * to fork/link on the first commit. Supplying `y` under a pseudo-terminal triggers
 * automatic fork/link creation. Never judge success from stderr/exit code —
 * callers MUST re-read `git remote -v`.
 */
export const defaultPtyConnectCommit: PtyConnectCommitFn = async (cwd: string) => {
  const innerCmd = `script -qc 'git commit --allow-empty -m "${DEFAULT_CONNECT_MESSAGE}"' /dev/null <<< "y"`;
  try {
    const { stdout, stderr } = await execFileAsync('bash', ['-c', innerCmd], {
      cwd,
      timeout: 120000,
      maxBuffer: 10 * 1024 * 1024,
    });
    return {
      stdout: String(stdout ?? ''),
      stderr: String(stderr ?? ''),
      exitCode: 0,
    };
  } catch (err: any) {
    return {
      stdout: String(err?.stdout ?? ''),
      stderr: String(err?.stderr ?? err?.message ?? ''),
      exitCode: typeof err?.code === 'number' ? err.code : 1,
    };
  }
};

async function resolveUpstreamBaseRef(
  cwd: string,
  branch: string,
  execFn: ExecFn
): Promise<string | null> {
  const branchRef = `upstream/${branch}`;
  if (await refExists(branchRef, cwd, execFn)) {
    return branchRef;
  }
  try {
    const { stdout } = await execFn('git symbolic-ref --quiet --short refs/remotes/upstream/HEAD', {
      cwd,
    });
    const symRef = stdout.trim();
    if (symRef && (await refExists(symRef, cwd, execFn))) {
      return symRef;
    }
  } catch {}
  for (const fallback of ['upstream/master', 'upstream/main']) {
    if (await refExists(fallback, cwd, execFn)) {
      return fallback;
    }
  }
  return null;
}

/**
 * Aligns the local branch with origin/<branch> safely after connecting/fetching.
 * - Clean working tree AND only local commit vs upstream/<current-branch> (or upstream default branch)
 *   is the empty connect commit: runs `git reset --hard origin/<branch>` (the ONLY reset --hard allowed in the codebase).
 * - Otherwise if origin/<branch> has commits HEAD lacks:
 *   requests confirmation (unless alignAction is supplied), runs `git merge`, and on ANY
 *   conflict immediately runs `git merge --abort` so the repo is never left half-merged.
 */
export async function alignWithOrigin(options: {
  cwd?: string;
  branch?: string;
  alignAction?: 'merge' | 'theirs' | 'ours';
  execFn?: ExecFn;
}): Promise<AlignResult> {
  const cwd = options.cwd || process.cwd();
  const execFn = options.execFn || defaultExec;
  const branch = options.branch || (await getCurrentBranch(cwd, execFn));

  if (await isMergeInProgress(cwd)) {
    const conflictingFiles = await getConflictingFiles(cwd, execFn);
    const classified = classifyGitError('merge in progress');
    return {
      success: false,
      aligned: false,
      code: classified.code,
      message: classified.message,
      action: classified.action,
      conflictingFiles,
    };
  }

  const originRef = `origin/${branch}`;
  const hasOriginRef = await refExists(originRef, cwd, execFn);
  if (!hasOriginRef) {
    return {
      success: true,
      aligned: true,
      strategy: 'up-to-date',
      message: 'Your repository is connected and ready to push.',
    };
  }

  let behindCount = 0;
  try {
    const { stdout } = await execFn(`git rev-list --count HEAD..${originRef}`, { cwd });
    behindCount = parseInt(stdout.trim(), 10) || 0;
  } catch {
    behindCount = 0;
  }

  if (behindCount === 0) {
    return {
      success: true,
      aligned: true,
      strategy: 'up-to-date',
      message: 'Your Codespace is up to date with your GitHub copy.',
    };
  }

  // Check if working tree is clean
  let isCleanTree = false;
  try {
    const { stdout } = await execFn('git status --porcelain', { cwd });
    isCleanTree = stdout.trim().length === 0;
  } catch {
    isCleanTree = false;
  }

  // Clean returning user path: clean tree AND diff against upstream/<current-branch> (fallback: upstream default)
  // is empty AND the only local commit not on that upstream ref is the single empty connect commit.
  const upstreamRef = await resolveUpstreamBaseRef(cwd, branch, execFn);
  if (isCleanTree && upstreamRef) {
    let diffMatchesUpstream = false;
    let aheadOfUpstream = -1;
    try {
      await execFn(`git diff --quiet ${upstreamRef} HEAD`, { cwd });
      diffMatchesUpstream = true;
    } catch {
      diffMatchesUpstream = false;
    }
    try {
      const { stdout } = await execFn(`git rev-list --count ${upstreamRef}..HEAD`, { cwd });
      aheadOfUpstream = parseInt(stdout.trim(), 10);
    } catch {
      aheadOfUpstream = -1;
    }

    if (diffMatchesUpstream && aheadOfUpstream === 1) {
      await execFn(`git reset --hard ${originRef}`, { cwd });
      return {
        success: true,
        aligned: true,
        strategy: 'reset-to-saved',
        message: 'Restored your saved blog from your GitHub copy.',
      };
    }
  }

  // Divergent edits: ask user before merging unless explicitly chosen
  if (!options.alignAction) {
    return {
      success: false,
      aligned: false,
      needsSync: true,
      strategy: 'needs-merge-confirm',
      code: 'NEEDS_SYNC',
      message: "You already have a saved blog. Merge it with what you've written?",
      action: 'Choose how to sync your saved blog with this Codespace.',
    };
  }

  const mergeFlags =
    options.alignAction === 'theirs'
      ? '--no-edit -X theirs'
      : options.alignAction === 'ours'
        ? '--no-edit -X ours'
        : '--no-edit';

  try {
    const { stdout, stderr } = await execFn(`git merge ${mergeFlags} ${originRef}`, { cwd });
    return {
      success: true,
      aligned: true,
      strategy: 'merged',
      message: 'Synced your saved blog with your latest edits.',
      details: sanitizeGitOutput(`${stdout}\n${stderr}`.trim()),
    };
  } catch (err: any) {
    const conflictingFiles = await getConflictingFiles(cwd, execFn);
    if (conflictingFiles.length > 0) {
      const blogsResolved = await resolveBlogsOnlyConflicts(cwd, conflictingFiles, execFn);
      if (blogsResolved.resolved) {
        return {
          success: true,
          aligned: true,
          strategy: 'merged',
          message: 'Synced your saved blog and kept your local version of your posts.',
          details: blogsResolved.details,
        };
      }
    }
    try {
      await execFn('git merge --abort', { cwd });
    } catch {}
    const details = sanitizeGitOutput(
      String(err?.stderr ?? err?.stdout ?? err?.message ?? '').trim()
    );
    return {
      success: false,
      aligned: false,
      conflict: true,
      conflictingFiles,
      strategy: 'conflict-aborted',
      code: 'CONFLICT',
      message:
        conflictingFiles.length > 0
          ? `Both your saved blog and this Codespace changed: ${conflictingFiles.join(', ')}.`
          : 'Both your saved blog and this Codespace changed the same file.',
      action: 'Choose "Keep my saved version" or "Keep what I just wrote" to continue.',
      details,
    };
  }
}

/**
 * Connects a Codespace to the user's fork (using the proven PTY method if needed),
 * verifies the fork strictly via `git remote -v`, fetches origin, and aligns safely.
 */
export async function ensureForkAndAlign(options: {
  cwd?: string;
  branch?: string;
  alignAction?: 'merge' | 'theirs' | 'ours';
  upstreamSlug?: string;
  execFn?: ExecFn;
  runPtyConnectCommit?: PtyConnectCommitFn;
}): Promise<EnsureForkResult> {
  const cwd = options.cwd || process.cwd();
  const execFn = options.execFn || defaultExec;
  const runPty = options.runPtyConnectCommit || defaultPtyConnectCommit;
  const upstreamSlug = options.upstreamSlug || UPSTREAM_REPO;
  const branch = options.branch || (await getCurrentBranch(cwd, execFn));

  let remotes = await getGitRemotes(cwd, execFn);
  let forkedNow = false;
  let connectDetails = '';

  if (!isForkRemote(remotes.origin, remotes.upstream, upstreamSlug)) {
    const ptyResult = await runPty(cwd);
    connectDetails = sanitizeGitOutput(`${ptyResult.stdout}\n${ptyResult.stderr}`.trim());

    // CRITICAL (Phase 1B): never judge success from stderr/exit code; re-read git remote -v
    remotes = await getGitRemotes(cwd, execFn);
    if (!isForkRemote(remotes.origin, remotes.upstream, upstreamSlug)) {
      const classified = classifyGitError(connectDetails);
      return {
        success: false,
        connected: false,
        isFork: false,
        origin: remotes.origin,
        upstream: remotes.upstream,
        code: classified.code === 'UNKNOWN' ? 'NOT_CONNECTED' : classified.code,
        message: 'Could not connect this Codespace to your GitHub account yet.',
        action: 'Try clicking "Push to GitHub" again, or check your internet connection.',
        details: connectDetails,
      };
    }
    forkedNow = true;
  }

  const parsedOrigin = remotes.origin ? parseGitHubRemote(remotes.origin) : null;

  // Immediately fetch origin
  try {
    await execFn('git fetch origin', { cwd, timeout: 60000 });
  } catch (err: any) {
    const details = sanitizeGitOutput(
      String(err?.stderr ?? err?.stdout ?? err?.message ?? '').trim()
    );
    const classified = classifyGitError(details);
    return {
      success: false,
      connected: true,
      forkedNow,
      isFork: true,
      owner: parsedOrigin?.owner,
      repo: parsedOrigin?.repo,
      origin: remotes.origin,
      upstream: remotes.upstream,
      code: classified.code,
      message: classified.message,
      action: classified.action,
      details,
    };
  }

  const alignResult = await alignWithOrigin({
    cwd,
    branch,
    alignAction: options.alignAction,
    execFn,
  });

  return {
    success: alignResult.success,
    connected: true,
    forkedNow,
    isFork: true,
    owner: parsedOrigin?.owner,
    repo: parsedOrigin?.repo,
    origin: remotes.origin,
    upstream: remotes.upstream,
    aligned: alignResult.aligned,
    strategy: alignResult.strategy,
    needsSync: alignResult.needsSync,
    conflict: alignResult.conflict,
    conflictingFiles: alignResult.conflictingFiles,
    code: alignResult.code,
    message: alignResult.message,
    action: alignResult.action,
    details: alignResult.details || connectDetails || undefined,
  };
}

function isNonFastForwardError(text: string): boolean {
  return /fetch first|non-fast-forward|updates were rejected because the remote contains work/i.test(
    text
  );
}

/**
 * Codespaces-safe push helper:
 * - Refuses while a merge is in progress.
 * - Skips commit when the working tree is clean.
 * - Never force-pushes.
 * - On non-fast-forward / fetch first, attempts align and retries ONCE (when safe).
 * - Handles workflow permission rejections gracefully with a Sync fork link.
 */
export async function pushChangesInCodespaces(options: {
  cwd?: string;
  branch?: string;
  message?: string;
  alignAction?: 'merge' | 'theirs' | 'ours';
  checkRemoteFirst?: boolean;
  skipMutex?: boolean;
  execFn?: ExecFn;
  env?: NodeJS.ProcessEnv;
}): Promise<CodespacesPushResult> {
  const run = async (): Promise<CodespacesPushResult> => {
    const cwd = options.cwd || process.cwd();
    const execFn = options.execFn || defaultExec;
    const branch =
      options.branch && SAFE_BRANCH_NAME.test(options.branch.trim())
        ? options.branch.trim()
        : await getCurrentBranch(cwd, execFn);

    const remotes = await getGitRemotes(cwd, execFn);
    const parsedOrigin = remotes.origin ? parseGitHubRemote(remotes.origin) : null;
    const urls = parsedOrigin ? buildGitHubRepoUrls(parsedOrigin.owner, parsedOrigin.repo) : null;

    if (await isMergeInProgress(cwd)) {
      const conflictingFiles = await getConflictingFiles(cwd, execFn);
      const classified = classifyGitError('merge in progress');
      return {
        success: false,
        branch,
        remote: remotes.origin,
        owner: parsedOrigin?.owner,
        repo: parsedOrigin?.repo,
        repoUrl: urls?.repoUrl,
        syncForkUrl: urls?.syncForkUrl,
        conflictingFiles,
        code: classified.code,
        message: classified.message,
        action: classified.action,
      };
    }

    // Optional early remote check for subsequent clicks
    if (options.checkRemoteFirst) {
      try {
        await execFn('git fetch origin', { cwd, timeout: 60000 });
        const preAlign = await alignWithOrigin({
          cwd,
          branch,
          alignAction: options.alignAction,
          execFn,
        });
        if (!preAlign.success) {
          return {
            success: false,
            branch,
            remote: remotes.origin,
            owner: parsedOrigin?.owner,
            repo: parsedOrigin?.repo,
            repoUrl: urls?.repoUrl,
            syncForkUrl: urls?.syncForkUrl,
            needsSync: preAlign.needsSync,
            conflict: preAlign.conflict,
            conflictingFiles: preAlign.conflictingFiles,
            code: preAlign.code,
            message: preAlign.message,
            action: preAlign.action,
            details: preAlign.details,
          };
        }
      } catch (fetchErr: any) {
        const raw = sanitizeGitOutput(String(fetchErr?.stderr ?? fetchErr?.message ?? '').trim());
        const classified = classifyGitError(raw);
        return {
          success: false,
          branch,
          remote: remotes.origin,
          owner: parsedOrigin?.owner,
          repo: parsedOrigin?.repo,
          repoUrl: urls?.repoUrl,
          syncForkUrl: urls?.syncForkUrl,
          code: classified.code,
          message: classified.message,
          action: classified.action,
          details: raw,
        };
      }
    }

    // Stage all changes and commit ONLY if dirty
    await execFn('git add -A', { cwd });
    const { stdout: statusOut } = await execFn('git status --porcelain', { cwd });
    let hasNewCommit = false;
    let commitOutput = 'No local changes to commit.';

    if (statusOut.trim().length > 0) {
      const commitMsg =
        options.message && options.message.trim()
          ? options.message.trim()
          : `Update from Pomegranate ${new Date().toISOString()}`;
      const { stdout } = await execFn(`git commit -m ${JSON.stringify(commitMsg)}`, { cwd });
      commitOutput = sanitizeGitOutput(stdout.trim());
      hasNewCommit = true;
    }

    const doPush = async () => {
      const result = await execFn(`git push -u origin ${branch}`, {
        cwd,
        timeout: 90000,
        env: options.env,
      });
      return sanitizeGitOutput(`${result.stdout}\n${result.stderr}`.trim());
    };

    let pushOutput = '';
    let retried = false;

    try {
      pushOutput = await doPush();
    } catch (pushErr: any) {
      const raw = sanitizeGitOutput(
        String(pushErr?.stderr ?? pushErr?.stdout ?? pushErr?.message ?? '').trim()
      );
      const classified = classifyGitError(raw);

      if (classified.code === 'WORKFLOW_PERMISSION') {
        return {
          success: false,
          branch,
          remote: remotes.origin,
          owner: parsedOrigin?.owner,
          repo: parsedOrigin?.repo,
          repoUrl: urls?.repoUrl,
          syncForkUrl: urls?.syncForkUrl,
          hasNewCommit,
          workflowPermissionError: true,
          code: 'WORKFLOW_PERMISSION',
          message: classified.message,
          action: classified.action,
          error: raw,
          details: raw,
        };
      }

      if (isNonFastForwardError(raw)) {
        try {
          await execFn('git fetch origin', { cwd, timeout: 60000 });
        } catch {}

        const alignResult = await alignWithOrigin({
          cwd,
          branch,
          alignAction: options.alignAction || 'merge',
          execFn,
        });

        if (!alignResult.success) {
          return {
            success: false,
            branch,
            remote: remotes.origin,
            owner: parsedOrigin?.owner,
            repo: parsedOrigin?.repo,
            repoUrl: urls?.repoUrl,
            syncForkUrl: urls?.syncForkUrl,
            hasNewCommit,
            needsSync: alignResult.needsSync ?? true,
            conflict: alignResult.conflict,
            conflictingFiles: alignResult.conflictingFiles,
            code: alignResult.code || 'NEEDS_SYNC',
            message: alignResult.message,
            action: alignResult.action,
            error: raw,
            details: alignResult.details || raw,
          };
        }

        // Retry ONCE after clean merge — never force-push
        retried = true;
        try {
          pushOutput = await doPush();
        } catch (retryErr: any) {
          const retryRaw = sanitizeGitOutput(
            String(retryErr?.stderr ?? retryErr?.stdout ?? retryErr?.message ?? '').trim()
          );
          const retryClassified = classifyGitError(retryRaw);
          return {
            success: false,
            branch,
            remote: remotes.origin,
            owner: parsedOrigin?.owner,
            repo: parsedOrigin?.repo,
            repoUrl: urls?.repoUrl,
            syncForkUrl: urls?.syncForkUrl,
            hasNewCommit,
            retried,
            needsSync: retryClassified.code === 'NEEDS_SYNC',
            workflowPermissionError: retryClassified.code === 'WORKFLOW_PERMISSION',
            code: retryClassified.code,
            message: retryClassified.message,
            action: retryClassified.action,
            error: retryRaw,
            details: retryRaw,
          };
        }
      } else {
        return {
          success: false,
          branch,
          remote: remotes.origin,
          owner: parsedOrigin?.owner,
          repo: parsedOrigin?.repo,
          repoUrl: urls?.repoUrl,
          syncForkUrl: urls?.syncForkUrl,
          hasNewCommit,
          code: classified.code,
          message: classified.message,
          action: classified.action,
          error: raw,
          details: raw,
        };
      }
    }

    let lastCommit = '';
    try {
      const { stdout } = await execFn('git log -1 --oneline', { cwd });
      lastCommit = stdout.trim();
    } catch {}

    const lastPushedAt = new Date().toISOString();
    try {
      writePomegranateState(cwd, { lastPushedAt });
    } catch {}

    return {
      success: true,
      branch,
      remote: remotes.origin,
      owner: parsedOrigin?.owner,
      repo: parsedOrigin?.repo,
      repoUrl: urls?.repoUrl,
      syncForkUrl: urls?.syncForkUrl,
      hasNewCommit,
      retried,
      lastCommit,
      lastPushedAt,
      commitOutput,
      pushOutput,
      message: 'Saved to GitHub!',
    };
  };

  return options.skipMutex ? run() : sharedGitMutex(run);
}
