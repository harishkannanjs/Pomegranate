import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { sanitizeGitOutput } from './codespaces-git.ts';

const execFileAsync = promisify(execFileCb);

export const PAUSE_MARKER_PATH = '.github/pages-paused';
export const PAUSE_WORKFLOW_PATH = '.github/workflows/deploy.yml';
export const PAUSE_EMITTER_SCRIPT_PATH = 'scripts/emit-gh-pages-paused.mjs';
export const PAUSE_WORKFLOW_MARKER = '.github/pages-paused';
export const MAX_PAUSE_NOTE_LENGTH = 140;

const SAFE_BRANCH_NAME = /^[a-zA-Z0-9_.\-/]+$/;
const WORKFLOW_CHECK_REGEX = /(?:test\s+-f|\[[^\]]*-f)\s+['"]?\.github\/pages-paused['"]?/;
const WORKFLOW_SCRIPT_REGEX = /scripts\/emit-gh-pages-paused\.mjs/;
const BUILD_STEP_PATTERNS = [
  /bun\s+run\s+astro\s+check\b/,
  /bun\s+run\s+build:astro\b/,
  /bun\s+run\s+pagefind\b/,
];

export type GitHubPagesWorkflowState =
  | 'ready'
  | 'missing-workflow'
  | 'missing-script'
  | 'unreachable';

export type GitArgsRunner = (
  args: string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv; timeout?: number }
) => Promise<{ stdout: string; stderr: string }>;

export const defaultRunGit: GitArgsRunner = async (args, options) => {
  const result = await execFileAsync('git', args, {
    cwd: options.cwd,
    env: options.env ?? { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    timeout: options.timeout ?? 60000,
    maxBuffer: 10 * 1024 * 1024,
    shell: false,
  });
  return {
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? ''),
  };
};

export function sanitizePauseNote(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_PAUSE_NOTE_LENGTH);
}

export function isSafeBranchName(branch: unknown): branch is string {
  if (typeof branch !== 'string') return false;
  const trimmed = branch.trim();
  if (!trimmed || trimmed.startsWith('-') || trimmed.includes('..') || trimmed.endsWith('.lock')) {
    return false;
  }
  return SAFE_BRANCH_NAME.test(trimmed);
}

export interface GitHubPagesPauseStatus {
  paused: boolean;
  note: string;
  pausedAt: string | null;
  workflowReady: boolean;
  workflowState: GitHubPagesWorkflowState;
  targetBranch: string;
  fetchFailed?: boolean;
  fetchError?: string;
}

export interface ToggleGitHubPagesPauseResult {
  success: boolean;
  action: 'pause' | 'resume';
  paused: boolean;
  alreadyState?: boolean;
  commitSha?: string;
  targetBranch: string;
  workflowReady: boolean;
  workflowState: GitHubPagesWorkflowState;
  code?: InstallPauseWorkflowResult['code'];
  message?: string;
  error?: string;
  details?: string;
}

export interface InstallPauseWorkflowResult {
  success: boolean;
  alreadyReady?: boolean;
  commitSha?: string;
  targetBranch: string;
  workflowReady: boolean;
  workflowState: GitHubPagesWorkflowState;
  changedFiles?: string[];
  code?: 'WORKFLOW_PERMISSION' | 'BRANCH_PROTECTED' | 'NEEDS_SYNC' | 'AUTH_OR_RATE_LIMIT' | 'PATCH_FAILED' | 'MISSING_LOCAL_SCRIPT' | 'UNKNOWN';
  message?: string;
  error?: string;
  details?: string;
}

export function classifyPausePushError(raw: string): InstallPauseWorkflowResult['code'] {
  const lower = (raw || '').toLowerCase();
  if (
    (lower.includes('refusing to allow') && lower.includes('workflow')) ||
    lower.includes('without `workflow` scope') ||
    lower.includes('without workflow scope')
  ) {
    return 'WORKFLOW_PERMISSION';
  }
  if (
    lower.includes('protected branch') ||
    lower.includes('required status check') ||
    lower.includes('changes must be made through a pull request') ||
    lower.includes('gh006') ||
    lower.includes('gh013')
  ) {
    return 'BRANCH_PROTECTED';
  }
  if (
    lower.includes('fetch first') ||
    lower.includes('non-fast-forward') ||
    lower.includes('remote contains work')
  ) {
    return 'NEEDS_SYNC';
  }
  if (
    lower.includes('authentication failed') ||
    lower.includes('could not read username') ||
    lower.includes('permission to') ||
    lower.includes('403') ||
    lower.includes('401')
  ) {
    return 'AUTH_OR_RATE_LIMIT';
  }
  return 'UNKNOWN';
}

function stripYamlComments(content: string): string {
  return content
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');
}

export function evaluateWorkflowReadiness(
  workflowContent: string | null,
  hasEmitterScript: boolean
): GitHubPagesWorkflowState {
  if (workflowContent === null) return 'missing-workflow';
  const active = stripYamlComments(workflowContent);
  const hasMarkerCheck = WORKFLOW_CHECK_REGEX.test(active);
  const hasScriptCall = WORKFLOW_SCRIPT_REGEX.test(active);
  if (!hasMarkerCheck || !hasScriptCall) {
    return 'missing-workflow';
  }
  if (!hasEmitterScript) {
    return 'missing-script';
  }
  return 'ready';
}

/**
 * Minimally patches an existing `.github/workflows/deploy.yml` so GitHub Pages
 * serves `scripts/emit-gh-pages-paused.mjs` output when `.github/pages-paused` exists.
 * Preserves existing `bun-version`, permissions, concurrency, triggers, and deploy job.
 */
export function patchDeployWorkflowForPause(
  workflowContent: string
): { ok: true; content: string; changed: boolean } | { ok: false; error: string } {
  const existingState = evaluateWorkflowReadiness(workflowContent, true);
  if (existingState === 'ready') {
    return { ok: true, content: workflowContent, changed: false };
  }

  const eol = workflowContent.includes('\r\n') ? '\r\n' : '\n';
  const lines = workflowContent.split(/\r?\n/);

  // Map each line to its enclosing job name under `jobs:` (if any) so we never patch across jobs
  let jobsIndent = -1;
  let currentJobIndent = -1;
  let currentJob = '';
  const lineJobs: string[] = new Array(lines.length).fill('');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      lineJobs[i] = currentJob;
      continue;
    }
    const lineIndent = (line.match(/^(\s*)/) || ['', ''])[1].length;
    if (lineIndent === 0 && /^jobs\s*:/.test(trimmed)) {
      jobsIndent = 0;
      currentJob = '';
      currentJobIndent = -1;
    } else if (jobsIndent === 0) {
      if (lineIndent === 0) {
        jobsIndent = -1;
        currentJob = '';
        currentJobIndent = -1;
      } else if (currentJobIndent === -1 || lineIndent === currentJobIndent) {
        const jobMatch = trimmed.match(/^([a-zA-Z0-9_-]+)\s*:\s*$/);
        if (jobMatch) {
          currentJobIndent = lineIndent;
          currentJob = jobMatch[1];
        }
      }
    }
    lineJobs[i] = currentJob;
  }

  // Locate step boundaries (any mapping item `- <key>:`) while ignoring blank and comment lines
  const stepStarts: Array<{
    index: number;
    dashIndent: string;
    propIndent: string;
    job: string;
    firstKey: string;
    restOfLine: string;
  }> = [];
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^(\s*)(-\s+)([a-zA-Z0-9_-]+):(.*)$/);
    if (match) {
      stepStarts.push({
        index: i,
        dashIndent: match[1],
        propIndent: ' '.repeat(match[1].length + match[2].length),
        job: lineJobs[i],
        firstKey: match[3],
        restOfLine: match[4],
      });
    }
  }

  const matchedBlocks: Array<{
    start: number;
    end: number;
    dashIndent: string;
    propIndent: string;
    job: string;
    hasIf: boolean;
    firstLineIsBlockScalar: boolean;
  }> = [];

  for (const step of stepStarts) {
    const { index: start, dashIndent, propIndent, job, firstKey, restOfLine } = step;
    let end = lines.length;
    for (let j = start + 1; j < lines.length; j++) {
      const line = lines[j];
      const trimmed = line.trim();
      // Ignore blank lines and comments (even column-0 comments inside a step)
      if (!trimmed || trimmed.startsWith('#')) continue;
      const lineIndent = (line.match(/^(\s*)/) || ['', ''])[1].length;
      if (lineIndent < dashIndent.length) {
        end = j;
        break;
      }
      if (lineIndent === dashIndent.length && /^\s*-\s+/.test(line)) {
        end = j;
        break;
      }
    }

    const blockText = stripYamlComments(lines.slice(start, end).join('\n'));
    const isTargetBuildStep = BUILD_STEP_PATTERNS.some((re) => re.test(blockText));
    if (isTargetBuildStep) {
      const firstLineIsBlockScalar = /^\s*[|>][+-]?\d*\s*(?:#.*)?$/.test(restOfLine);
      const hasIf =
        firstKey === 'if' ||
        lines
          .slice(start + 1, end)
          .some((l) => l.startsWith(`${propIndent}if:`) && !l.trimStart().startsWith('#'));
      matchedBlocks.push({
        start,
        end,
        dashIndent,
        propIndent,
        job,
        hasIf,
        firstLineIsBlockScalar,
      });
    }
  }

  if (matchedBlocks.length === 0) {
    return {
      ok: false,
      error:
        'Could not locate the Astro/Pagefind build steps in deploy.yml to patch safely. Update the workflow manually on GitHub.',
    };
  }

  // Never patch across multiple jobs (a step output ID only exists within its own job)
  const uniqueJobs = new Set(matchedBlocks.map((b) => b.job));
  if (uniqueJobs.size > 1) {
    return {
      ok: false,
      error:
        'Matching build steps span multiple jobs in deploy.yml. Update the workflow manually so the pause output stays scoped to the Pages build job.',
    };
  }

  if (matchedBlocks.some((b) => b.firstLineIsBlockScalar)) {
    return {
      ok: false,
      error:
        'One or more build steps in deploy.yml start with a multiline block scalar (e.g., `- run: |`). Update the workflow manually on GitHub to avoid altering the shell script.',
    };
  }

  if (matchedBlocks.some((b) => b.hasIf)) {
    return {
      ok: false,
      error:
        'One or more build steps in deploy.yml already define a custom `if:` condition. Update the workflow manually to avoid overriding it.',
    };
  }

  // Require consistent dash indentation across matched build steps so YAML stays valid
  const baseIndent = matchedBlocks[0].dashIndent;
  if (!matchedBlocks.every((b) => b.dashIndent === baseIndent)) {
    return {
      ok: false,
      error: 'Build steps in deploy.yml use mixed indentation. Update the workflow manually on GitHub.',
    };
  }

  // Insert `if:` lines from bottom to top using each step's own property indent
  const nextLines = [...lines];
  for (let i = matchedBlocks.length - 1; i >= 0; i--) {
    const block = matchedBlocks[i];
    nextLines.splice(block.start + 1, 0, `${block.propIndent}if: steps.pages_pause.outputs.paused != 'true'`);
  }

  // Insert the pause-check and emitter steps right before the first matched build step
  const pausePropIndent = matchedBlocks[0].propIndent;
  const pauseSteps = [
    `${baseIndent}- name: Check GitHub Pages Pause Marker`,
    `${pausePropIndent}id: pages_pause`,
    `${pausePropIndent}run: |`,
    `${pausePropIndent}  if [ -f .github/pages-paused ]; then`,
    `${pausePropIndent}    echo "paused=true" >> "$GITHUB_OUTPUT"`,
    `${pausePropIndent}  else`,
    `${pausePropIndent}    echo "paused=false" >> "$GITHUB_OUTPUT"`,
    `${pausePropIndent}  fi`,
    '',
    `${baseIndent}- name: Emit Paused Page (GitHub Pages Only)`,
    `${pausePropIndent}if: steps.pages_pause.outputs.paused == 'true'`,
    `${pausePropIndent}run: node scripts/emit-gh-pages-paused.mjs`,
    '',
  ];

  nextLines.splice(matchedBlocks[0].start, 0, ...pauseSteps);
  const patched = nextLines.join(eol);

  // Sanity check that the patched YAML passes readiness verification and has exact guard count
  const guardMatches = stripYamlComments(patched).match(
    /^\s*if:\s*steps\.pages_pause\.outputs\.paused\s*!=\s*'true'\s*$/gm
  );
  if (
    evaluateWorkflowReadiness(patched, true) !== 'ready' ||
    !guardMatches ||
    guardMatches.length !== matchedBlocks.length
  ) {
    return {
      ok: false,
      error: 'Patched deploy.yml did not pass pause-readiness verification. Update the workflow manually.',
    };
  }

  return { ok: true, content: patched, changed: true };
}

export async function resolveDefaultBranch(
  cwd: string,
  hintBranch?: string | null,
  runGit: GitArgsRunner = defaultRunGit
): Promise<string> {
  if (isSafeBranchName(hintBranch)) return hintBranch.trim();

  try {
    const { stdout } = await runGit(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], {
      cwd,
    });
    const ref = stdout.trim().replace(/^origin\//, '');
    if (isSafeBranchName(ref)) return ref;
  } catch {}

  for (const candidate of ['master', 'main']) {
    try {
      await runGit(['show-ref', '--verify', '--quiet', `refs/remotes/origin/${candidate}`], { cwd });
      return candidate;
    } catch {}
  }

  return 'master';
}

export async function inheritCommitEnv(
  cwd: string,
  gitEnv: NodeJS.ProcessEnv,
  runGit: GitArgsRunner
): Promise<NodeJS.ProcessEnv> {
  const commitEnv: NodeJS.ProcessEnv = { ...gitEnv };
  try {
    const { stdout: nameOut } = await runGit(['config', 'user.name'], { cwd, env: gitEnv });
    if (nameOut.trim()) {
      commitEnv.GIT_AUTHOR_NAME = nameOut.trim();
      commitEnv.GIT_COMMITTER_NAME = nameOut.trim();
    }
  } catch {}
  try {
    const { stdout: emailOut } = await runGit(['config', 'user.email'], { cwd, env: gitEnv });
    if (emailOut.trim()) {
      commitEnv.GIT_AUTHOR_EMAIL = emailOut.trim();
      commitEnv.GIT_COMMITTER_EMAIL = emailOut.trim();
    }
  } catch {}
  return commitEnv;
}

/**
 * Reads GitHub Pages pause status exclusively from `origin/<targetBranch>` git objects.
 * Never touches the working tree, active branch, `profile.json`, or any other host.
 */
export async function getGitHubPagesPauseStatus(
  cwd: string = process.cwd(),
  hintBranch?: string | null,
  runGit: GitArgsRunner = defaultRunGit,
  options: { fetchRemote?: boolean } = {}
): Promise<GitHubPagesPauseStatus> {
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
      paused: false,
      note: '',
      pausedAt: null,
      workflowReady: false,
      workflowState: 'unreachable',
      targetBranch,
      fetchFailed: true,
      fetchError: fetchError || `Remote branch origin/${targetBranch} could not be found.`,
    };
  }

  let workflowContent: string | null = null;
  try {
    const { stdout } = await runGit(['show', `origin/${targetBranch}:${PAUSE_WORKFLOW_PATH}`], {
      cwd,
      env: gitEnv,
    });
    workflowContent = stdout;
  } catch {
    workflowContent = null;
  }

  let hasEmitterScript = false;
  try {
    await runGit(['cat-file', '-e', `origin/${targetBranch}:${PAUSE_EMITTER_SCRIPT_PATH}`], {
      cwd,
      env: gitEnv,
    });
    hasEmitterScript = true;
  } catch {
    hasEmitterScript = false;
  }

  const workflowState = evaluateWorkflowReadiness(workflowContent, hasEmitterScript);
  const workflowReady = workflowState === 'ready';

  let paused = false;
  let note = '';
  let pausedAt: string | null = null;

  try {
    const { stdout } = await runGit(['show', `origin/${targetBranch}:${PAUSE_MARKER_PATH}`], {
      cwd,
      env: gitEnv,
    });
    paused = true;
    const raw = stdout.trim();
    if (raw.startsWith('{')) {
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        note = sanitizePauseNote(parsed.note);
        pausedAt = typeof parsed.pausedAt === 'string' ? parsed.pausedAt : null;
      } catch {}
    }
  } catch {
    paused = false;
  }

  return {
    paused,
    note,
    pausedAt,
    workflowReady,
    workflowState,
    targetBranch,
    ...(fetchFailed ? { fetchFailed: true, fetchError } : {}),
  };
}

/**
 * Installs ONLY the minimal pause check in `.github/workflows/deploy.yml` and
 * `scripts/emit-gh-pages-paused.mjs` onto `origin/<targetBranch>` using an isolated
 * temporary git worktree. Never modifies the active branch, dirty edits, or `bun-version`.
 */
export async function installGitHubPagesPauseWorkflow(options: {
  cwd?: string;
  defaultBranch?: string | null;
  runGit?: GitArgsRunner;
}): Promise<InstallPauseWorkflowResult> {
  const cwd = options.cwd || process.cwd();
  const runGit = options.runGit || defaultRunGit;
  const gitEnv: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };

  const targetBranch = await resolveDefaultBranch(cwd, options.defaultBranch, runGit);
  if (!isSafeBranchName(targetBranch)) {
    return {
      success: false,
      targetBranch,
      workflowReady: false,
      workflowState: 'unreachable',
      code: 'UNKNOWN',
      error: 'Invalid target branch name.',
    };
  }

  const localScriptAbs = path.resolve(cwd, PAUSE_EMITTER_SCRIPT_PATH);
  if (!fs.existsSync(localScriptAbs)) {
    return {
      success: false,
      targetBranch,
      workflowReady: false,
      workflowState: 'missing-script',
      code: 'MISSING_LOCAL_SCRIPT',
      error: `Local helper script ${PAUSE_EMITTER_SCRIPT_PATH} is missing.`,
    };
  }

  try {
    await runGit(['fetch', '--quiet', 'origin', targetBranch], { cwd, env: gitEnv });
  } catch (err: any) {
    return {
      success: false,
      targetBranch,
      workflowReady: false,
      workflowState: 'unreachable',
      code: 'UNKNOWN',
      error: `Could not reach origin/${targetBranch}. Check your internet connection and Git login.`,
      details: sanitizeGitOutput(err?.stderr || err?.message || ''),
    };
  }

  const current = await getGitHubPagesPauseStatus(cwd, targetBranch, runGit);
  if (current.workflowState === 'ready') {
    return {
      success: true,
      alreadyReady: true,
      targetBranch,
      workflowReady: true,
      workflowState: 'ready',
      changedFiles: [],
      message: `origin/${targetBranch} already has the pause-aware workflow and helper script.`,
    };
  }

  let remoteWorkflow: string | null = null;
  try {
    const { stdout } = await runGit(['show', `origin/${targetBranch}:${PAUSE_WORKFLOW_PATH}`], {
      cwd,
      env: gitEnv,
    });
    remoteWorkflow = stdout;
  } catch {
    remoteWorkflow = null;
  }

  if (remoteWorkflow === null) {
    return {
      success: false,
      targetBranch,
      workflowReady: false,
      workflowState: 'missing-workflow',
      code: 'PATCH_FAILED',
      error: `Could not find ${PAUSE_WORKFLOW_PATH} on origin/${targetBranch}.`,
    };
  }

  const patchResult = patchDeployWorkflowForPause(remoteWorkflow);
  if (!patchResult.ok) {
    return {
      success: false,
      targetBranch,
      workflowReady: false,
      workflowState: current.workflowState,
      code: 'PATCH_FAILED',
      error: patchResult.error,
    };
  }

  const scriptContent = fs.readFileSync(localScriptAbs, 'utf-8');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-gh-pause-wf-'));
  const wtDir = path.join(tmpRoot, 'wt');

  try {
    await runGit(['worktree', 'add', '--detach', wtDir, `origin/${targetBranch}`], {
      cwd,
      env: gitEnv,
    });

    const filesToCommit: string[] = [];

    if (patchResult.changed) {
      const wfAbs = path.join(wtDir, PAUSE_WORKFLOW_PATH);
      fs.mkdirSync(path.dirname(wfAbs), { recursive: true });
      fs.writeFileSync(wfAbs, patchResult.content, 'utf-8');
      filesToCommit.push(PAUSE_WORKFLOW_PATH);
    }

    const wtScriptAbs = path.join(wtDir, PAUSE_EMITTER_SCRIPT_PATH);
    const needsScript =
      !fs.existsSync(wtScriptAbs) || current.workflowState === 'missing-script';
    if (needsScript) {
      fs.mkdirSync(path.dirname(wtScriptAbs), { recursive: true });
      fs.writeFileSync(wtScriptAbs, scriptContent, 'utf-8');
      filesToCommit.push(PAUSE_EMITTER_SCRIPT_PATH);
    }

    if (filesToCommit.length === 0) {
      return {
        success: true,
        alreadyReady: true,
        targetBranch,
        workflowReady: true,
        workflowState: 'ready',
        changedFiles: [],
        message: `origin/${targetBranch} is already ready for pausing.`,
      };
    }

    await runGit(['add', '--', ...filesToCommit], { cwd: wtDir, env: gitEnv });
    const commitEnv = await inheritCommitEnv(cwd, gitEnv, runGit);
    const commitMsg =
      filesToCommit.includes(PAUSE_WORKFLOW_PATH)
        ? 'chore(pages): enable isolated GitHub Pages pause check'
        : 'chore(pages): add GitHub Pages paused page emitter';

    await runGit(['commit', '--only', '-m', commitMsg, '--', ...filesToCommit], {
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
      alreadyReady: false,
      commitSha,
      targetBranch,
      workflowReady: true,
      workflowState: 'ready',
      changedFiles: filesToCommit,
      message: `Installed pause support on ${targetBranch} (${commitSha}): ${filesToCommit.join(', ')}. You can pause GitHub Pages now.`,
    };
  } catch (err: any) {
    const details = sanitizeGitOutput(err?.stderr || err?.message || '');
    const code = classifyPausePushError(details);
    const error =
      code === 'WORKFLOW_PERMISSION'
        ? `GitHub blocked pushing ${PAUSE_WORKFLOW_PATH} because your current Git login lacks the \`workflow\` scope. Update deploy.yml manually on GitHub using the link below.`
        : code === 'BRANCH_PROTECTED'
          ? `Branch ${targetBranch} is protected and rejected a direct push. Merge the pause workflow update via a pull request on GitHub.`
          : code === 'NEEDS_SYNC'
            ? `origin/${targetBranch} changed while installing. Click Re-check remote and try again.`
            : 'Could not push the pause workflow update to GitHub. Check your Git login and branch permissions.';
    return {
      success: false,
      targetBranch,
      workflowReady: false,
      workflowState: current.workflowState,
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

/**
 * Adds or removes ONLY `.github/pages-paused` on `origin/<targetBranch>` using an
 * isolated temporary git worktree so the user's active local branch, uncommitted edits,
 * `profile.json`, `package.json`, and other hosting platforms are never touched.
 * Uses existing local git credentials/SSH (zero OAuth, zero API keys, zero force-push).
 */
export async function toggleGitHubPagesPause(options: {
  cwd?: string;
  action: 'pause' | 'resume';
  defaultBranch?: string | null;
  note?: string;
  runGit?: GitArgsRunner;
}): Promise<ToggleGitHubPagesPauseResult> {
  const cwd = options.cwd || process.cwd();
  const action = options.action;
  const runGit = options.runGit || defaultRunGit;
  const gitEnv: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };

  const targetBranch = await resolveDefaultBranch(cwd, options.defaultBranch, runGit);
  if (!isSafeBranchName(targetBranch)) {
    return {
      success: false,
      action,
      paused: false,
      targetBranch,
      workflowReady: false,
      workflowState: 'unreachable',
      error: 'Invalid target branch name.',
    };
  }

  try {
    await runGit(['fetch', '--quiet', 'origin', targetBranch], { cwd, env: gitEnv });
  } catch (err: any) {
    return {
      success: false,
      action,
      paused: false,
      targetBranch,
      workflowReady: false,
      workflowState: 'unreachable',
      error: `Could not reach origin/${targetBranch}. Check your internet connection and Git login.`,
      details: sanitizeGitOutput(err?.stderr || err?.message || ''),
    };
  }

  const current = await getGitHubPagesPauseStatus(cwd, targetBranch, runGit);

  if (action === 'pause' && !current.workflowReady) {
    return {
      success: false,
      action,
      paused: current.paused,
      targetBranch,
      workflowReady: false,
      workflowState: current.workflowState,
      error:
        current.workflowState === 'missing-script'
          ? `Your ${targetBranch} branch has the pause check in ${PAUSE_WORKFLOW_PATH}, but is missing ${PAUSE_EMITTER_SCRIPT_PATH}. Install it before pausing.`
          : `Your ${targetBranch} branch does not yet have the updated ${PAUSE_WORKFLOW_PATH} pause check. Install or merge that workflow update to ${targetBranch} once before pausing.`,
    };
  }

  if (action === 'resume' && !current.paused) {
    return {
      success: true,
      action,
      paused: false,
      alreadyState: true,
      targetBranch,
      workflowReady: current.workflowReady,
      workflowState: current.workflowState,
      message: 'GitHub Pages is already resumed.',
    };
  }

  const nextNote = sanitizePauseNote(options.note);
  if (action === 'pause' && current.paused && current.note === nextNote) {
    return {
      success: true,
      action,
      paused: true,
      alreadyState: true,
      targetBranch,
      workflowReady: current.workflowReady,
      workflowState: current.workflowState,
      message: 'GitHub Pages is already paused.',
    };
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-gh-pause-'));
  const wtDir = path.join(tmpRoot, 'wt');

  try {
    await runGit(['worktree', 'add', '--detach', wtDir, `origin/${targetBranch}`], {
      cwd,
      env: gitEnv,
    });

    const markerAbs = path.join(wtDir, PAUSE_MARKER_PATH);
    let commitMsg = '';

    if (action === 'pause') {
      fs.mkdirSync(path.dirname(markerAbs), { recursive: true });
      const payload = {
        paused: true,
        note: nextNote,
        pausedAt: new Date().toISOString(),
      };
      fs.writeFileSync(markerAbs, JSON.stringify(payload, null, 2) + '\n', 'utf-8');
      await runGit(['add', '--', PAUSE_MARKER_PATH], { cwd: wtDir, env: gitEnv });
      commitMsg = 'chore(pages): pause GitHub Pages';
    } else {
      await runGit(['rm', '--', PAUSE_MARKER_PATH], { cwd: wtDir, env: gitEnv });
      commitMsg = 'chore(pages): resume GitHub Pages';
    }

    const commitEnv = await inheritCommitEnv(cwd, gitEnv, runGit);

    await runGit(['commit', '--only', '-m', commitMsg, '--', PAUSE_MARKER_PATH], {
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
      action,
      paused: action === 'pause',
      alreadyState: false,
      commitSha,
      targetBranch,
      workflowReady: current.workflowReady,
      workflowState: current.workflowState,
      message:
        action === 'pause'
          ? `Paused GitHub Pages on ${targetBranch} (${commitSha}). GitHub Actions will switch the site to the paused screen in ~30–120s.`
          : `Resumed GitHub Pages on ${targetBranch} (${commitSha}). GitHub Actions will rebuild and restore the site in ~30–120s.`,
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
              ? 'Could not push the pause marker to GitHub. Check your Git login and branch permissions.'
              : 'Could not push the resume change to GitHub. Check your Git login and branch permissions.';
    return {
      success: false,
      action,
      paused: current.paused,
      targetBranch,
      workflowReady: current.workflowReady,
      workflowState: current.workflowState,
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
