import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeGitOutput } from './codespaces-git.ts';
import {
  classifyPausePushError,
  defaultRunGit,
  getGitHubPagesPauseStatus,
  inheritCommitEnv,
  installGitHubPagesPauseWorkflow,
  isSafeBranchName,
  resolveDefaultBranch,
  sanitizePauseNote,
  toggleGitHubPagesPause,
  type GitArgsRunner,
  type GitHubPagesWorkflowState,
  type InstallPauseWorkflowResult,
} from './github-pages-pause.ts';

export type PauseHost = 'github' | 'netlify' | 'vercel' | 'cloudflare';
export type ExternalPauseHost = Exclude<PauseHost, 'github'>;

export const PAUSE_HOSTS: readonly PauseHost[] = ['github', 'netlify', 'vercel', 'cloudflare'];
export const SHARED_PAUSED_HTML_HELPER = 'scripts/lib/paused-html.mjs';

export function isPauseHost(raw: unknown): raw is PauseHost {
  return raw === 'github' || raw === 'netlify' || raw === 'vercel' || raw === 'cloudflare';
}

export interface HostPauseEta {
  pauseMinutes: string;
  resumeMinutes: string;
}

export const PAUSE_HOST_ETA: Record<PauseHost, HostPauseEta> = {
  github: {
    pauseMinutes: '1–2 minutes (up to ~3 min if a prior deploy is queued)',
    resumeMinutes: '2–4 minutes',
  },
  netlify: {
    pauseMinutes: '1–2 minutes',
    resumeMinutes: '2–4 minutes',
  },
  vercel: {
    pauseMinutes: '30–90 seconds (~1–2 minutes)',
    resumeMinutes: '2–3 minutes',
  },
  cloudflare: {
    pauseMinutes: '1–3 minutes',
    resumeMinutes: '2–4 minutes',
  },
};

export interface ExternalHostPauseConfig {
  host: ExternalPauseHost;
  label: string;
  markerPath: string;
  hookConfigPath: string;
  emitterScriptPath: string;
  gateScriptPath?: string;
  editConfigHint: string;
  requiredScripts: string[];
}

export const EXTERNAL_PAUSE_HOST_CONFIGS: Record<ExternalPauseHost, ExternalHostPauseConfig> = {
  netlify: {
    host: 'netlify',
    label: 'Netlify',
    markerPath: '.hosting/netlify-paused',
    hookConfigPath: 'netlify.toml',
    emitterScriptPath: 'scripts/emit-netlify-paused.mjs',
    editConfigHint: 'netlify.toml',
    requiredScripts: [SHARED_PAUSED_HTML_HELPER, 'scripts/emit-netlify-paused.mjs'],
  },
  vercel: {
    host: 'vercel',
    label: 'Vercel',
    markerPath: '.hosting/vercel-paused',
    hookConfigPath: 'vercel.json',
    emitterScriptPath: 'scripts/emit-vercel-paused.mjs',
    editConfigHint: 'vercel.json',
    requiredScripts: [SHARED_PAUSED_HTML_HELPER, 'scripts/emit-vercel-paused.mjs'],
  },
  cloudflare: {
    host: 'cloudflare',
    label: 'Cloudflare Pages',
    markerPath: '.hosting/cloudflare-paused',
    hookConfigPath: 'package.json',
    emitterScriptPath: 'scripts/emit-cloudflare-paused.mjs',
    gateScriptPath: 'scripts/cf-pages-gate.mjs',
    editConfigHint: 'package.json',
    requiredScripts: [
      SHARED_PAUSED_HTML_HELPER,
      'scripts/emit-cloudflare-paused.mjs',
      'scripts/cf-pages-gate.mjs',
    ],
  },
};

export const NETLIFY_PAUSE_COMMAND =
  'if [ -f .hosting/netlify-paused ]; then node scripts/emit-netlify-paused.mjs; else bun run build; fi';
export const VERCEL_PAUSE_COMMAND =
  'if [ -f .hosting/vercel-paused ]; then node scripts/emit-vercel-paused.mjs; else bun run build; fi';
export const CLOUDFLARE_GATE_BUILD_COMMAND = 'node scripts/cf-pages-gate.mjs';

export interface HostPauseStatus {
  host: PauseHost;
  paused: boolean;
  note: string;
  pausedAt: string | null;
  hookReady: boolean;
  hookState: GitHubPagesWorkflowState;
  targetBranch: string;
  markerPath: string;
  hookConfigPath: string;
  eta: HostPauseEta;
  fetchFailed?: boolean;
  fetchError?: string;
}

export interface ToggleHostPauseResult {
  success: boolean;
  host: PauseHost;
  action: 'pause' | 'resume';
  paused: boolean;
  alreadyState?: boolean;
  commitSha?: string;
  targetBranch: string;
  hookReady: boolean;
  hookState: GitHubPagesWorkflowState;
  eta: HostPauseEta;
  code?: InstallPauseWorkflowResult['code'];
  message?: string;
  error?: string;
  details?: string;
}

export interface InstallHostPauseHookResult {
  success: boolean;
  host: PauseHost;
  alreadyReady?: boolean;
  commitSha?: string;
  targetBranch: string;
  hookReady: boolean;
  hookState: GitHubPagesWorkflowState;
  changedFiles?: string[];
  code?: InstallPauseWorkflowResult['code'];
  message?: string;
  error?: string;
  details?: string;
}

function parsePausedMarkerContent(rawStdout: string): {
  paused: boolean;
  note: string;
  pausedAt: string | null;
} {
  const raw = (rawStdout || '').trim();
  if (!raw) return { paused: true, note: '', pausedAt: null };
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (!parsed || parsed.paused !== true) {
        return { paused: false, note: '', pausedAt: null };
      }
      return {
        paused: true,
        note: sanitizePauseNote(parsed.note),
        pausedAt: typeof parsed.pausedAt === 'string' ? parsed.pausedAt : null,
      };
    } catch {
      // Match `isMarkerActivelyPaused` fail-open semantics on corrupt JSON
      return { paused: false, note: '', pausedAt: null };
    }
  }
  return { paused: true, note: '', pausedAt: null };
}

function parseNetlifyBuildCommand(content: string): {
  lineIdx: number;
  indent: string;
  command: string;
} | null {
  const lines = content.split(/\r?\n/);
  let inBuildSection = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const sectionMatch = trimmed.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      inBuildSection = sectionMatch[1].trim() === 'build';
      continue;
    }
    if (inBuildSection) {
      const cmdMatch = lines[i].match(/^(\s*)command\s*=\s*(["'])(.*)\2\s*(?:#.*)?$/);
      if (cmdMatch) {
        return { lineIdx: i, indent: cmdMatch[1], command: cmdMatch[3].trim() };
      }
    }
  }
  return null;
}

export function evaluateNetlifyTomlHook(content: string | null): boolean {
  if (!content) return false;
  const parsed = parseNetlifyBuildCommand(content);
  if (!parsed) return false;
  return (
    parsed.command.includes('.hosting/netlify-paused') &&
    parsed.command.includes('emit-netlify-paused.mjs')
  );
}

export function patchNetlifyTomlForPause(
  content: string
): { ok: true; content: string; changed: boolean } | { ok: false; error: string } {
  if (evaluateNetlifyTomlHook(content)) {
    return { ok: true, content, changed: false };
  }

  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const found = parseNetlifyBuildCommand(content);

  if (!found) {
    return {
      ok: false,
      error:
        'Could not locate [build] command in netlify.toml to patch safely. Update netlify.toml manually on GitHub.',
    };
  }

  const normalizedExisting = found.command || 'bun run build';
  if (normalizedExisting !== 'bun run build' && normalizedExisting !== 'node scripts/cf-pages-gate.mjs') {
    return {
      ok: false,
      error: `Custom Netlify build command "${normalizedExisting}" detected. Update netlify.toml manually to avoid overriding it.`,
    };
  }

  const nextLines = [...lines];
  nextLines[found.lineIdx] = `${found.indent}command = "${NETLIFY_PAUSE_COMMAND}"`;
  const patched = nextLines.join(eol);
  if (!evaluateNetlifyTomlHook(patched)) {
    return { ok: false, error: 'Patched netlify.toml failed verification.' };
  }
  return { ok: true, content: patched, changed: true };
}

export function evaluateVercelJsonHook(content: string | null): boolean {
  if (!content) return false;
  try {
    const parsed = JSON.parse(content);
    const cmd = typeof parsed?.buildCommand === 'string' ? parsed.buildCommand : '';
    return cmd.includes('.hosting/vercel-paused') && cmd.includes('emit-vercel-paused.mjs');
  } catch {
    return false;
  }
}

export function patchVercelJsonForPause(
  content: string
): { ok: true; content: string; changed: boolean } | { ok: false; error: string } {
  if (evaluateVercelJsonHook(content)) {
    return { ok: true, content, changed: false };
  }

  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(content);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: 'vercel.json must be a JSON object.' };
    }
    parsed = raw as Record<string, unknown>;
  } catch {
    return { ok: false, error: 'Could not parse vercel.json safely.' };
  }

  const existingCmd = typeof parsed.buildCommand === 'string' ? parsed.buildCommand.trim() : '';
  if (
    existingCmd &&
    existingCmd !== 'bun run build' &&
    existingCmd !== 'node scripts/cf-pages-gate.mjs'
  ) {
    return {
      ok: false,
      error: `Custom Vercel buildCommand "${existingCmd}" detected. Update vercel.json manually to avoid overriding it.`,
    };
  }

  parsed.buildCommand = VERCEL_PAUSE_COMMAND;
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const next = JSON.stringify(parsed, null, 2).replace(/\n/g, eol) + eol;
  return { ok: true, content: next, changed: true };
}

export function evaluatePackageJsonCloudflareHook(content: string | null): boolean {
  if (!content) return false;
  try {
    const parsed = JSON.parse(content);
    const build = typeof parsed?.scripts?.build === 'string' ? parsed.scripts.build : '';
    return build.includes('scripts/cf-pages-gate.mjs');
  } catch {
    return false;
  }
}

export function patchPackageJsonForCloudflarePause(
  content: string
): { ok: true; content: string; changed: boolean } | { ok: false; error: string } {
  if (evaluatePackageJsonCloudflareHook(content)) {
    return { ok: true, content, changed: false };
  }

  let parsed: Record<string, any>;
  try {
    const raw = JSON.parse(content);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: 'package.json must be a JSON object.' };
    }
    parsed = raw as Record<string, any>;
  } catch {
    return { ok: false, error: 'Could not parse package.json safely.' };
  }

  const existingBuild = typeof parsed?.scripts?.build === 'string' ? parsed.scripts.build.trim() : '';
  if (existingBuild !== 'astro check && astro build && pagefind --site dist') {
    return {
      ok: false,
      error: `Unexpected package.json build script "${existingBuild}". Update package.json manually to avoid overriding it.`,
    };
  }

  parsed.scripts.build = CLOUDFLARE_GATE_BUILD_COMMAND;
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const next = JSON.stringify(parsed, null, 2).replace(/\n/g, eol) + eol;
  return { ok: true, content: next, changed: true };
}

function evaluateExternalConfig(host: ExternalPauseHost, content: string | null): boolean {
  if (host === 'netlify') return evaluateNetlifyTomlHook(content);
  if (host === 'vercel') return evaluateVercelJsonHook(content);
  return evaluatePackageJsonCloudflareHook(content);
}

function patchExternalConfig(
  host: ExternalPauseHost,
  content: string
): { ok: true; content: string; changed: boolean } | { ok: false; error: string } {
  if (host === 'netlify') return patchNetlifyTomlForPause(content);
  if (host === 'vercel') return patchVercelJsonForPause(content);
  return patchPackageJsonForCloudflarePause(content);
}

export async function getHostPauseStatus(
  host: PauseHost,
  cwd: string = process.cwd(),
  hintBranch?: string | null,
  runGit: GitArgsRunner = defaultRunGit,
  options: { fetchRemote?: boolean } = {}
): Promise<HostPauseStatus> {
  if (host === 'github') {
    const gh = await getGitHubPagesPauseStatus(cwd, hintBranch, runGit, options);
    return {
      host: 'github',
      paused: gh.paused,
      note: gh.note,
      pausedAt: gh.pausedAt,
      hookReady: gh.workflowReady,
      hookState: gh.workflowState,
      targetBranch: gh.targetBranch,
      markerPath: '.github/pages-paused',
      hookConfigPath: '.github/workflows/deploy.yml',
      eta: PAUSE_HOST_ETA.github,
      ...(gh.fetchFailed ? { fetchFailed: true, fetchError: gh.fetchError } : {}),
    };
  }

  const cfg = EXTERNAL_PAUSE_HOST_CONFIGS[host];
  const targetBranch = await resolveDefaultBranch(cwd, hintBranch, runGit);
  const gitEnv: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  let fetchFailed = false;
  let fetchError: string | undefined;

  if (options.fetchRemote) {
    try {
      await runGit(['fetch', '--quiet', 'origin', targetBranch], { cwd, env: gitEnv });
    } catch (err: any) {
      fetchFailed = true;
      fetchError = sanitizeGitOutput(err?.stderr || err?.message || 'Could not reach origin.');
    }
  }

  let hasOriginRef = true;
  try {
    await runGit(['show-ref', '--verify', '--quiet', `refs/remotes/origin/${targetBranch}`], {
      cwd,
      env: gitEnv,
    });
  } catch {
    hasOriginRef = false;
  }

  if (!hasOriginRef) {
    return {
      host,
      paused: false,
      note: '',
      pausedAt: null,
      hookReady: false,
      hookState: 'unreachable',
      targetBranch,
      markerPath: cfg.markerPath,
      hookConfigPath: cfg.hookConfigPath,
      eta: PAUSE_HOST_ETA[host],
      fetchFailed: true,
      fetchError: fetchError || `Remote branch origin/${targetBranch} could not be found.`,
    };
  }

  let configContent: string | null = null;
  try {
    const { stdout } = await runGit(['show', `origin/${targetBranch}:${cfg.hookConfigPath}`], {
      cwd,
      env: gitEnv,
    });
    configContent = stdout;
  } catch {
    configContent = null;
  }

  const hasHook = evaluateExternalConfig(host, configContent);
  let hasAllScripts = true;
  if (hasHook) {
    for (const scriptPath of cfg.requiredScripts) {
      try {
        await runGit(['cat-file', '-e', `origin/${targetBranch}:${scriptPath}`], {
          cwd,
          env: gitEnv,
        });
      } catch {
        hasAllScripts = false;
        break;
      }
    }
  }

  const hookState: GitHubPagesWorkflowState = !hasHook
    ? 'missing-workflow'
    : !hasAllScripts
      ? 'missing-script'
      : 'ready';

  let paused = false;
  let note = '';
  let pausedAt: string | null = null;
  try {
    const { stdout } = await runGit(['show', `origin/${targetBranch}:${cfg.markerPath}`], {
      cwd,
      env: gitEnv,
    });
    const parsedMarker = parsePausedMarkerContent(stdout);
    paused = parsedMarker.paused;
    note = parsedMarker.note;
    pausedAt = parsedMarker.pausedAt;
  } catch {
    paused = false;
  }

  return {
    host,
    paused,
    note,
    pausedAt,
    hookReady: hookState === 'ready',
    hookState,
    targetBranch,
    markerPath: cfg.markerPath,
    hookConfigPath: cfg.hookConfigPath,
    eta: PAUSE_HOST_ETA[host],
    ...(fetchFailed ? { fetchFailed: true, fetchError } : {}),
  };
}

export async function getAllHostPauseStatuses(
  cwd: string = process.cwd(),
  hintBranch?: string | null,
  runGit: GitArgsRunner = defaultRunGit,
  options: { fetchRemote?: boolean } = {}
): Promise<Record<PauseHost, HostPauseStatus>> {
  const github = await getHostPauseStatus('github', cwd, hintBranch, runGit, {
    fetchRemote: Boolean(options.fetchRemote),
  });
  const branch = github.targetBranch || hintBranch || null;
  const netlify = await getHostPauseStatus('netlify', cwd, branch, runGit);
  const vercel = await getHostPauseStatus('vercel', cwd, branch, runGit);
  const cloudflare = await getHostPauseStatus('cloudflare', cwd, branch, runGit);

  if (github.fetchFailed) {
    for (const s of [netlify, vercel, cloudflare]) {
      if (!s.fetchFailed) {
        s.fetchFailed = true;
        s.fetchError = github.fetchError;
      }
    }
  }

  return { github, netlify, vercel, cloudflare };
}

export async function installHostPauseHook(options: {
  host: PauseHost;
  cwd?: string;
  defaultBranch?: string | null;
  runGit?: GitArgsRunner;
}): Promise<InstallHostPauseHookResult> {
  if (options.host === 'github') {
    const res = await installGitHubPagesPauseWorkflow({
      cwd: options.cwd,
      defaultBranch: options.defaultBranch,
      runGit: options.runGit,
    });
    return {
      success: res.success,
      host: 'github',
      alreadyReady: res.alreadyReady,
      commitSha: res.commitSha,
      targetBranch: res.targetBranch,
      hookReady: res.workflowReady,
      hookState: res.workflowState,
      changedFiles: res.changedFiles,
      code: res.code,
      message: res.message,
      error: res.error,
      details: res.details,
    };
  }

  const host = options.host;
  const cfg = EXTERNAL_PAUSE_HOST_CONFIGS[host];
  const cwd = options.cwd || process.cwd();
  const runGit = options.runGit || defaultRunGit;
  const gitEnv: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };

  const targetBranch = await resolveDefaultBranch(cwd, options.defaultBranch, runGit);
  if (!isSafeBranchName(targetBranch)) {
    return {
      success: false,
      host,
      targetBranch,
      hookReady: false,
      hookState: 'unreachable',
      code: 'UNKNOWN',
      error: 'Invalid target branch name.',
    };
  }

  for (const scriptPath of cfg.requiredScripts) {
    if (!fs.existsSync(path.resolve(cwd, scriptPath))) {
      return {
        success: false,
        host,
        targetBranch,
        hookReady: false,
        hookState: 'missing-script',
        code: 'MISSING_LOCAL_SCRIPT',
        error: `Local helper script ${scriptPath} is missing.`,
      };
    }
  }

  try {
    await runGit(['fetch', '--quiet', 'origin', targetBranch], { cwd, env: gitEnv });
  } catch (err: any) {
    return {
      success: false,
      host,
      targetBranch,
      hookReady: false,
      hookState: 'unreachable',
      code: 'UNKNOWN',
      error: `Could not reach origin/${targetBranch}. Check your internet connection and Git login.`,
      details: sanitizeGitOutput(err?.stderr || err?.message || ''),
    };
  }

  const current = await getHostPauseStatus(host, cwd, targetBranch, runGit);
  if (current.hookState === 'ready') {
    return {
      success: true,
      host,
      alreadyReady: true,
      targetBranch,
      hookReady: true,
      hookState: 'ready',
      changedFiles: [],
      message: `origin/${targetBranch} already has the ${cfg.label} pause hook and helper scripts.`,
    };
  }

  let remoteConfig: string | null = null;
  try {
    const { stdout } = await runGit(['show', `origin/${targetBranch}:${cfg.hookConfigPath}`], {
      cwd,
      env: gitEnv,
    });
    remoteConfig = stdout;
  } catch {
    remoteConfig = null;
  }

  if (remoteConfig === null) {
    return {
      success: false,
      host,
      targetBranch,
      hookReady: false,
      hookState: 'missing-workflow',
      code: 'PATCH_FAILED',
      error: `Could not find ${cfg.hookConfigPath} on origin/${targetBranch}.`,
    };
  }

  const patchResult = patchExternalConfig(host, remoteConfig);
  if (!patchResult.ok) {
    return {
      success: false,
      host,
      targetBranch,
      hookReady: false,
      hookState: current.hookState,
      code: 'PATCH_FAILED',
      error: patchResult.error,
    };
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), `pm-pause-hook-${host}-`));
  const wtDir = path.join(tmpRoot, 'wt');

  try {
    await runGit(['worktree', 'add', '--detach', wtDir, `origin/${targetBranch}`], {
      cwd,
      env: gitEnv,
    });

    const filesToCommit: string[] = [];

    if (patchResult.changed) {
      const cfgAbs = path.join(wtDir, cfg.hookConfigPath);
      fs.mkdirSync(path.dirname(cfgAbs), { recursive: true });
      fs.writeFileSync(cfgAbs, patchResult.content, 'utf-8');
      filesToCommit.push(cfg.hookConfigPath);
    }

    for (const scriptPath of cfg.requiredScripts) {
      const localAbs = path.resolve(cwd, scriptPath);
      const wtAbs = path.join(wtDir, scriptPath);
      // Never overwrite an already-committed shared helper or script on origin (protects other hosts from dirty local WIP)
      if (!fs.existsSync(wtAbs)) {
        const localBody = fs.readFileSync(localAbs, 'utf-8');
        fs.mkdirSync(path.dirname(wtAbs), { recursive: true });
        fs.writeFileSync(wtAbs, localBody, 'utf-8');
        filesToCommit.push(scriptPath);
      }
    }

    if (filesToCommit.length === 0) {
      return {
        success: true,
        host,
        alreadyReady: true,
        targetBranch,
        hookReady: true,
        hookState: 'ready',
        changedFiles: [],
        message: `origin/${targetBranch} is already ready to pause ${cfg.label}.`,
      };
    }

    await runGit(['add', '--', ...filesToCommit], { cwd: wtDir, env: gitEnv });
    const commitEnv = await inheritCommitEnv(cwd, gitEnv, runGit);
    await runGit(
      ['commit', '--only', '-m', `chore(pages): enable isolated ${cfg.label} pause hook`, '--', ...filesToCommit],
      { cwd: wtDir, env: commitEnv }
    );

    const { stdout: shaOut } = await runGit(['rev-parse', '--short', 'HEAD'], {
      cwd: wtDir,
      env: gitEnv,
    });
    const commitSha = shaOut.trim();

    await runGit(['push', 'origin', `HEAD:refs/heads/${targetBranch}`], {
      cwd: wtDir,
      env: gitEnv,
    });

    return {
      success: true,
      host,
      alreadyReady: false,
      commitSha,
      targetBranch,
      hookReady: true,
      hookState: 'ready',
      changedFiles: filesToCommit,
      message: `Installed ${cfg.label} pause hook on ${targetBranch} (${commitSha}). You can pause ${cfg.label} now.`,
    };
  } catch (err: any) {
    const details = sanitizeGitOutput(err?.stderr || err?.message || '');
    const code = classifyPausePushError(details);
    const error =
      code === 'BRANCH_PROTECTED'
        ? `Branch ${targetBranch} is protected and rejected a direct push. Merge the ${cfg.label} pause hook via a pull request on GitHub.`
        : code === 'NEEDS_SYNC'
          ? `origin/${targetBranch} changed while installing. Click Re-check remote and try again.`
          : code === 'AUTH_OR_RATE_LIMIT'
            ? 'GitHub declined permission to push. Check your Git login and repository access.'
            : `Could not push the ${cfg.label} pause hook to GitHub. Check your Git login and branch permissions.`;
    return {
      success: false,
      host,
      targetBranch,
      hookReady: false,
      hookState: current.hookState,
      code,
      error,
      details,
    };
  } finally {
    try {
      await runGit(['worktree', 'remove', '--force', wtDir], { cwd, env: gitEnv });
    } catch {}
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
    try {
      await runGit(['worktree', 'prune'], { cwd, env: gitEnv });
    } catch {}
  }
}

export async function toggleHostPause(options: {
  host: PauseHost;
  action: 'pause' | 'resume';
  cwd?: string;
  defaultBranch?: string | null;
  note?: string;
  runGit?: GitArgsRunner;
}): Promise<ToggleHostPauseResult> {
  if (options.host === 'github') {
    const res = await toggleGitHubPagesPause({
      cwd: options.cwd,
      action: options.action,
      defaultBranch: options.defaultBranch,
      note: options.note,
      runGit: options.runGit,
    });
    const eta = PAUSE_HOST_ETA.github;
    const message =
      res.success && !res.alreadyState && res.commitSha
        ? options.action === 'pause'
          ? `Paused GitHub Pages on ${res.targetBranch} (${res.commitSha}). Pause will take effect in ~${eta.pauseMinutes}.`
          : `Resumed GitHub Pages on ${res.targetBranch} (${res.commitSha}). Full site will be back online in ~${eta.resumeMinutes}.`
        : res.message;
    return {
      success: res.success,
      host: 'github',
      action: options.action,
      paused: res.paused,
      alreadyState: res.alreadyState,
      commitSha: res.commitSha,
      targetBranch: res.targetBranch,
      hookReady: res.workflowReady,
      hookState: res.workflowState,
      eta,
      code: res.code,
      message,
      error: res.error,
      details: res.details,
    };
  }

  const host = options.host;
  const cfg = EXTERNAL_PAUSE_HOST_CONFIGS[host];
  const eta = PAUSE_HOST_ETA[host];
  const cwd = options.cwd || process.cwd();
  const action = options.action;
  const runGit = options.runGit || defaultRunGit;
  const gitEnv: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };

  const targetBranch = await resolveDefaultBranch(cwd, options.defaultBranch, runGit);
  if (!isSafeBranchName(targetBranch)) {
    return {
      success: false,
      host,
      action,
      paused: false,
      targetBranch,
      hookReady: false,
      hookState: 'unreachable',
      eta,
      error: 'Invalid target branch name.',
    };
  }

  try {
    await runGit(['fetch', '--quiet', 'origin', targetBranch], { cwd, env: gitEnv });
  } catch (err: any) {
    return {
      success: false,
      host,
      action,
      paused: false,
      targetBranch,
      hookReady: false,
      hookState: 'unreachable',
      eta,
      error: `Could not reach origin/${targetBranch}. Check your internet connection and Git login.`,
      details: sanitizeGitOutput(err?.stderr || err?.message || ''),
    };
  }

  const current = await getHostPauseStatus(host, cwd, targetBranch, runGit);

  if (action === 'pause' && !current.hookReady) {
    return {
      success: false,
      host,
      action,
      paused: current.paused,
      targetBranch,
      hookReady: false,
      hookState: current.hookState,
      eta,
      error:
        current.hookState === 'missing-script'
          ? `Your ${targetBranch} branch has the ${cfg.label} hook in ${cfg.hookConfigPath}, but is missing one or more helper scripts (${cfg.requiredScripts.join(', ')}). Install them before pausing.`
          : `Your ${targetBranch} branch does not yet have the ${cfg.label} pause hook in ${cfg.hookConfigPath}. Install or merge it once before pausing.`,
    };
  }

  if (action === 'resume' && !current.paused) {
    return {
      success: true,
      host,
      action,
      paused: false,
      alreadyState: true,
      targetBranch,
      hookReady: current.hookReady,
      hookState: current.hookState,
      eta,
      message: `${cfg.label} is already resumed.`,
    };
  }

  const nextNote = sanitizePauseNote(options.note);
  if (action === 'pause' && current.paused && current.note === nextNote) {
    return {
      success: true,
      host,
      action,
      paused: true,
      alreadyState: true,
      targetBranch,
      hookReady: current.hookReady,
      hookState: current.hookState,
      eta,
      message: `${cfg.label} is already paused.`,
    };
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), `pm-pause-${host}-`));
  const wtDir = path.join(tmpRoot, 'wt');

  try {
    await runGit(['worktree', 'add', '--detach', wtDir, `origin/${targetBranch}`], {
      cwd,
      env: gitEnv,
    });

    const markerAbs = path.join(wtDir, cfg.markerPath);
    let commitMsg = '';

    if (action === 'pause') {
      fs.mkdirSync(path.dirname(markerAbs), { recursive: true });
      const payload = {
        host,
        paused: true,
        note: nextNote,
        pausedAt: new Date().toISOString(),
      };
      fs.writeFileSync(markerAbs, JSON.stringify(payload, null, 2) + '\n', 'utf-8');
      await runGit(['add', '--', cfg.markerPath], { cwd: wtDir, env: gitEnv });
      commitMsg = `chore(pages): pause ${cfg.label}`;
    } else {
      await runGit(['rm', '--', cfg.markerPath], { cwd: wtDir, env: gitEnv });
      commitMsg = `chore(pages): resume ${cfg.label}`;
    }

    const commitEnv = await inheritCommitEnv(cwd, gitEnv, runGit);
    await runGit(['commit', '--only', '-m', commitMsg, '--', cfg.markerPath], {
      cwd: wtDir,
      env: commitEnv,
    });

    const { stdout: shaOut } = await runGit(['rev-parse', '--short', 'HEAD'], {
      cwd: wtDir,
      env: gitEnv,
    });
    const commitSha = shaOut.trim();

    await runGit(['push', 'origin', `HEAD:refs/heads/${targetBranch}`], {
      cwd: wtDir,
      env: gitEnv,
    });

    return {
      success: true,
      host,
      action,
      paused: action === 'pause',
      alreadyState: false,
      commitSha,
      targetBranch,
      hookReady: current.hookReady,
      hookState: current.hookState,
      eta,
      message:
        action === 'pause'
          ? `Paused ${cfg.label} on ${targetBranch} (${commitSha}). Pause will take effect in ~${eta.pauseMinutes}.`
          : `Resumed ${cfg.label} on ${targetBranch} (${commitSha}). Deleted ${cfg.markerPath}; full site will be back online in ~${eta.resumeMinutes}.`,
    };
  } catch (err: any) {
    const details = sanitizeGitOutput(err?.stderr || err?.message || '');
    const code = classifyPausePushError(details);
    const error =
      code === 'BRANCH_PROTECTED'
        ? `Branch ${targetBranch} is protected and rejected a direct push. Pause/resume requires push permission to ${targetBranch}.`
        : code === 'NEEDS_SYNC'
          ? `origin/${targetBranch} changed while pushing. Click Re-check remote and try again.`
          : code === 'AUTH_OR_RATE_LIMIT'
            ? 'GitHub declined permission to push. Check your Git login and repository access.'
            : action === 'pause'
              ? `Could not push the ${cfg.label} pause marker to GitHub. Check your Git login and branch permissions.`
              : `Could not push the ${cfg.label} resume change to GitHub. Check your Git login and branch permissions.`;
    return {
      success: false,
      host,
      action,
      paused: current.paused,
      targetBranch,
      hookReady: current.hookReady,
      hookState: current.hookState,
      eta,
      code,
      error,
      details,
    };
  } finally {
    try {
      await runGit(['worktree', 'remove', '--force', wtDir], { cwd, env: gitEnv });
    } catch {}
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
    try {
      await runGit(['worktree', 'prune'], { cwd, env: gitEnv });
    } catch {}
  }
}
