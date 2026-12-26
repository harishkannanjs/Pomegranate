import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import {
  PAUSE_EMITTER_SCRIPT_PATH,
  PAUSE_MARKER_PATH,
  PAUSE_WORKFLOW_PATH,
  evaluateWorkflowReadiness,
  getGitHubPagesPauseStatus,
  installGitHubPagesPauseWorkflow,
  patchDeployWorkflowForPause,
  sanitizePauseNote,
  toggleGitHubPagesPause,
  type GitArgsRunner,
} from '../src/lib/github-pages-pause';
import { renderPausedHtml, writePausedDist } from '../scripts/emit-gh-pages-paused.mjs';

const tempDirs: string[] = [];

const SAMPLE_OLD_WORKFLOW = `name: Deploy Pomegranate to GitHub Pages

on:
  push:
    branches: [main, master]
  workflow_dispatch:

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Bun Runtime
        uses: oven-sh/setup-bun@v2
        with:
          bun-version: latest

      - name: Install dependencies
        run: bun install --frozen-lockfile

      - name: Verify Types and Content Schema
        run: bun run astro check

      - name: Build Static Site & OG Images
        run: bun run build:astro
        env:
          BASE_PATH: \${{ steps.pages.outputs.base_path }}

      - name: Build Pagefind Static Search Index
        run: bun run pagefind

      - name: Upload Pages Artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: './dist'
`;

const SAMPLE_PAUSE_WORKFLOW = patchDeployWorkflowForPause(SAMPLE_OLD_WORKFLOW);
if (!SAMPLE_PAUSE_WORKFLOW.ok) {
  throw new Error(`Fixture failed to patch sample workflow: ${SAMPLE_PAUSE_WORKFLOW.error}`);
}
const SAMPLE_PAUSE_WORKFLOW_CONTENT = SAMPLE_PAUSE_WORKFLOW.content;

function makeTempFixture(mode: 'none' | 'ready' | 'missing-script' | 'comment-only') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-gh-pause-test-'));
  tempDirs.push(root);
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Author',
    GIT_AUTHOR_EMAIL: 'author@example.com',
    GIT_COMMITTER_NAME: 'Author',
    GIT_COMMITTER_EMAIL: 'author@example.com',
  };
  const g = (args: string, cwd = root) =>
    execSync(`git ${args}`, {
      cwd,
      env,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();

  const bare = path.join(root, 'origin.git');
  const work = path.join(root, 'work');
  fs.mkdirSync(bare);
  fs.mkdirSync(work);
  g('init --bare -b master', bare);
  g(`clone -q --no-hardlinks "${bare}" "${work}"`, root);
  g('config --local user.name "Author"', work);
  g('config --local user.email "author@example.com"', work);
  g('config --local core.fsmonitor false', work);

  fs.mkdirSync(path.join(work, '.github', 'workflows'), { recursive: true });
  const wfContent =
    mode === 'ready' || mode === 'missing-script'
      ? SAMPLE_PAUSE_WORKFLOW_CONTENT
      : mode === 'comment-only'
        ? `${SAMPLE_OLD_WORKFLOW}\n# if [ -f .github/pages-paused ]; then node scripts/emit-gh-pages-paused.mjs; fi\n`
        : SAMPLE_OLD_WORKFLOW;
  fs.writeFileSync(path.join(work, PAUSE_WORKFLOW_PATH), wfContent, 'utf-8');
  if (mode === 'ready') {
    fs.mkdirSync(path.join(work, 'scripts'), { recursive: true });
    fs.writeFileSync(
      path.join(work, PAUSE_EMITTER_SCRIPT_PATH),
      '// emitter fixture\n',
      'utf-8'
    );
  }
  fs.writeFileSync(path.join(work, 'profile.json'), '{"title":"My Blog"}\n', 'utf-8');
  g('add -A', work);
  g('commit -q -m "initial"', work);
  g('push -q -u origin master', work);
  g('remote set-head origin master', work);

  // Switch user to a feature branch with uncommitted dirty edits and local emitter script
  g('checkout -q -b feat/writing', work);
  fs.writeFileSync(path.join(work, 'profile.json'), '{"title":"Dirty Local Edit"}\n', 'utf-8');
  fs.writeFileSync(path.join(work, 'draft.md'), '# Uncommitted draft\n', 'utf-8');
  fs.mkdirSync(path.join(work, 'scripts'), { recursive: true });
  fs.writeFileSync(
    path.join(work, PAUSE_EMITTER_SCRIPT_PATH),
    '// local emitter script\n',
    'utf-8'
  );

  return { root, bare, work, g, env };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {}
  }
});

describe('GitHub Pages-only isolated pause/resume', { timeout: 60000 }, () => {
  it('refuses cleanly when origin/master deploy.yml lacks the pause marker check', async () => {
    const { work } = makeTempFixture('none');
    const status = await getGitHubPagesPauseStatus(work, 'master');
    expect(status.workflowReady).toBe(false);
    expect(status.workflowState).toBe('missing-workflow');
    expect(status.paused).toBe(false);

    const res = await toggleGitHubPagesPause({
      cwd: work,
      action: 'pause',
      defaultBranch: 'master',
      note: 'Maintenance',
    });
    expect(res.success).toBe(false);
    expect(res.workflowReady).toBe(false);
    expect(res.workflowState).toBe('missing-workflow');
    expect(res.error).toMatch(/deploy\.yml/i);
  });

  it('rejects comment-only marker references and detects missing helper script', async () => {
    const commentFixture = makeTempFixture('comment-only');
    const commentStatus = await getGitHubPagesPauseStatus(commentFixture.work, null);
    expect(commentStatus.targetBranch).toBe('master');
    expect(commentStatus.workflowReady).toBe(false);
    expect(commentStatus.workflowState).toBe('missing-workflow');

    const missingScriptFixture = makeTempFixture('missing-script');
    const scriptStatus = await getGitHubPagesPauseStatus(missingScriptFixture.work, null);
    expect(scriptStatus.workflowReady).toBe(false);
    expect(scriptStatus.workflowState).toBe('missing-script');

    const pauseRes = await toggleGitHubPagesPause({
      cwd: missingScriptFixture.work,
      action: 'pause',
      defaultBranch: null,
      note: 'Test',
    });
    expect(pauseRes.success).toBe(false);
    expect(pauseRes.workflowState).toBe('missing-script');
    expect(pauseRes.error).toMatch(/emit-gh-pages-paused\.mjs/i);
  });

  it('minimally patches deploy.yml while preserving bun-version and staying idempotent', () => {
    const patched = patchDeployWorkflowForPause(SAMPLE_OLD_WORKFLOW);
    expect(patched.ok).toBe(true);
    if (!patched.ok) return;
    expect(patched.changed).toBe(true);
    expect(patched.content).toContain('bun-version: latest');
    expect(patched.content).toContain("if: steps.pages_pause.outputs.paused == 'true'");
    expect(patched.content).toContain("if: steps.pages_pause.outputs.paused != 'true'");
    expect(evaluateWorkflowReadiness(patched.content, true)).toBe('ready');
    expect(evaluateWorkflowReadiness(patched.content, false)).toBe('missing-script');

    const twice = patchDeployWorkflowForPause(patched.content);
    expect(twice.ok).toBe(true);
    if (!twice.ok) return;
    expect(twice.changed).toBe(false);
    expect(twice.content).toBe(patched.content);

    // Refuses to override custom if: condition
    const withCustomIf = SAMPLE_OLD_WORKFLOW.replace(
      '- name: Build Pagefind Static Search Index',
      "- name: Build Pagefind Static Search Index\n        if: github.ref == 'refs/heads/master'"
    );
    const refused = patchDeployWorkflowForPause(withCustomIf);
    expect(refused.ok).toBe(false);

    // Refuses multiline `- run: |` scalar so shell script is never corrupted
    const withBlockRun = `name: Deploy
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - run: |
          bun run astro check
          bun run build:astro
          bun run pagefind
`;
    expect(patchDeployWorkflowForPause(withBlockRun).ok).toBe(false);

    // Refuses `- if:` starting key (does not skip guard or override condition)
    const withLeadingIf = `name: Deploy
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - if: always()
        run: bun run build:astro
`;
    expect(patchDeployWorkflowForPause(withLeadingIf).ok).toBe(false);

    // Column-0 comment inside a step must not prematurely end the step block
    const withCol0Comment = SAMPLE_OLD_WORKFLOW.replace(
      '      - name: Build Static Site & OG Images\n',
      '      - name: Build Static Site & OG Images\n# column-zero note\n'
    );
    const col0Res = patchDeployWorkflowForPause(withCol0Comment);
    expect(col0Res.ok).toBe(true);
    if (col0Res.ok) {
      expect(
        col0Res.content.match(/if:\s*steps\.pages_pause\.outputs\.paused\s*!=\s*'true'/g)
      ).toHaveLength(3);
    }

    // 4-space property indent (`-   name:`) keeps inserted `if:` aligned
    const withWideIndent = `name: Deploy
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      -   name: Build Static Site
          run: bun run build:astro
`;
    const wideRes = patchDeployWorkflowForPause(withWideIndent);
    expect(wideRes.ok).toBe(true);
    if (wideRes.ok) {
      expect(wideRes.content).toContain("          if: steps.pages_pause.outputs.paused != 'true'");
    }

    // Refuses workflows with matching build steps in multiple jobs
    const multiJob = `${SAMPLE_OLD_WORKFLOW}
  second_job:
    runs-on: ubuntu-latest
    steps:
      - name: Build again
        run: bun run build:astro
`;
    expect(patchDeployWorkflowForPause(multiJob).ok).toBe(false);
  });

  it('installs ONLY workflow + helper script in an isolated worktree, then pauses cleanly', async () => {
    const { bare, work, g } = makeTempFixture('none');

    // No defaultBranch hint: must resolve origin/HEAD (master), NOT checked-out feat/writing
    const installRes = await installGitHubPagesPauseWorkflow({
      cwd: work,
      defaultBranch: null,
    });
    expect(installRes.success).toBe(true);
    expect(installRes.targetBranch).toBe('master');
    expect(installRes.workflowReady).toBe(true);
    expect(installRes.workflowState).toBe('ready');
    expect(installRes.changedFiles?.sort()).toEqual(
      [PAUSE_WORKFLOW_PATH, PAUSE_EMITTER_SCRIPT_PATH].sort()
    );

    const installedFiles = g('diff-tree --no-commit-id --name-only -r master', bare)
      .split(/\r?\n/)
      .sort();
    expect(installedFiles).toEqual([PAUSE_WORKFLOW_PATH, PAUSE_EMITTER_SCRIPT_PATH].sort());

    // Preserved origin/master's bun-version: latest
    const remoteWf = g(`show master:${PAUSE_WORKFLOW_PATH}`, bare);
    expect(remoteWf).toContain('bun-version: latest');

    // Active branch & dirty local files untouched
    expect(g('branch --show-current', work)).toBe('feat/writing');
    expect(fs.readFileSync(path.join(work, 'profile.json'), 'utf-8')).toBe(
      '{"title":"Dirty Local Edit"}\n'
    );
    expect(fs.existsSync(path.join(work, 'draft.md'))).toBe(true);

    // Pause now succeeds
    const pauseRes = await toggleGitHubPagesPause({
      cwd: work,
      action: 'pause',
      defaultBranch: null,
      note: 'Back soon',
    });
    expect(pauseRes.success).toBe(true);
    expect(pauseRes.paused).toBe(true);
  });

  it('installs only the missing script when deploy.yml is already pause-aware', async () => {
    const { bare, work, g } = makeTempFixture('missing-script');
    const installRes = await installGitHubPagesPauseWorkflow({ cwd: work, defaultBranch: null });
    expect(installRes.success).toBe(true);
    expect(installRes.changedFiles).toEqual([PAUSE_EMITTER_SCRIPT_PATH]);

    const installedFiles = g('diff-tree --no-commit-id --name-only -r master', bare);
    expect(installedFiles).toBe(PAUSE_EMITTER_SCRIPT_PATH);
  });

  it('refreshes stale remote-tracking refs when fetchRemote is true', async () => {
    const { root, bare, work, g, env } = makeTempFixture('none');
    const other = path.join(root, 'other');
    g(`clone -q --no-hardlinks "${bare}" "${other}"`, root);
    g('config --local user.name "Other"', other);
    g('config --local user.email "other@example.com"', other);
    fs.writeFileSync(path.join(other, PAUSE_WORKFLOW_PATH), SAMPLE_PAUSE_WORKFLOW_CONTENT, 'utf-8');
    fs.mkdirSync(path.join(other, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(other, PAUSE_EMITTER_SCRIPT_PATH), '// emitter\n', 'utf-8');
    g('add -A', other);
    g('commit -q -m "enable pause"', other);
    execSync('git push -q origin master', { cwd: other, env });

    const stale = await getGitHubPagesPauseStatus(work, null);
    expect(stale.workflowReady).toBe(false);

    const refreshed = await getGitHubPagesPauseStatus(work, null, undefined, { fetchRemote: true });
    expect(refreshed.workflowReady).toBe(true);
    expect(refreshed.workflowState).toBe('ready');
  });

  it('classifies workflow scope push rejection cleanly without leaking tokens', async () => {
    const { work } = makeTempFixture('none');
    const runGit: GitArgsRunner = async (args, options) => {
      if (args[0] === 'push') {
        const err = new Error('push failed') as Error & { stderr?: string };
        err.stderr =
          'refusing to allow an OAuth App to create or update workflow `.github/workflows/deploy.yml` without `workflow` scope (gho_1234567890abcdefghij)';
        throw err;
      }
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const res = await promisify(execFile)('git', args, {
        cwd: options.cwd,
        env: options.env ?? { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        shell: false,
      });
      return { stdout: String(res.stdout ?? ''), stderr: String(res.stderr ?? '') };
    };

    const res = await installGitHubPagesPauseWorkflow({ cwd: work, defaultBranch: 'master', runGit });
    expect(res.success).toBe(false);
    expect(res.code).toBe('WORKFLOW_PERMISSION');
    expect(res.details).not.toContain('gho_1234567890abcdefghij');
    expect(res.details).toContain('[REDACTED_TOKEN]');

    // Verify worktree was cleaned up even after push failure
    const wtList = execSync('git worktree list --porcelain', { cwd: work, encoding: 'utf-8' });
    expect(wtList.match(/^worktree /gm)).toHaveLength(1);
  });

  it('registers pause install-workflow route before /api/gh-pages-pause and calls sharedGitMutex directly', () => {
    const astroCfg = fs.readFileSync(path.resolve(process.cwd(), 'astro.config.mjs'), 'utf-8');
    expect(astroCfg).not.toContain('sharedGitMutex.run');
    const installIdx = astroCfg.indexOf("registerApi('/api/gh-pages-pause/install-workflow'");
    const pauseIdx = astroCfg.indexOf("registerApi('/api/gh-pages-pause',");
    expect(installIdx).toBeGreaterThan(-1);
    expect(pauseIdx).toBeGreaterThan(-1);
    expect(installIdx).toBeLessThan(pauseIdx);
  });

  it('classifies branch protection push errors on toggleGitHubPagesPause', async () => {
    const { work } = makeTempFixture('ready');
    const runGit: GitArgsRunner = async (args, options) => {
      if (args[0] === 'push') {
        const err = new Error('push failed') as Error & { stderr?: string };
        err.stderr = 'remote: error: GH006: Protected branch update failed for refs/heads/master.';
        throw err;
      }
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const res = await promisify(execFile)('git', args, {
        cwd: options.cwd,
        env: options.env ?? { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        shell: false,
      });
      return { stdout: String(res.stdout ?? ''), stderr: String(res.stderr ?? '') };
    };

    const res = await toggleGitHubPagesPause({
      cwd: work,
      action: 'pause',
      defaultBranch: 'master',
      note: 'Test',
      runGit,
    });
    expect(res.success).toBe(false);
    expect(res.code).toBe('BRANCH_PROTECTED');
    expect(res.error).toMatch(/protected/i);
  });

  it('pauses and resumes ONLY .github/pages-paused without touching active branch or dirty files', async () => {
    const { bare, work, g } = makeTempFixture('ready');

    const pauseRes = await toggleGitHubPagesPause({
      cwd: work,
      action: 'pause',
      defaultBranch: 'master',
      note: 'Under construction\n<script>alert(1)</script>',
    });
    expect(pauseRes.success).toBe(true);
    expect(pauseRes.paused).toBe(true);
    expect(pauseRes.commitSha).toBeTruthy();

    // Active branch & dirty local files MUST be untouched
    expect(g('branch --show-current', work)).toBe('feat/writing');
    expect(fs.readFileSync(path.join(work, 'profile.json'), 'utf-8')).toBe(
      '{"title":"Dirty Local Edit"}\n'
    );
    expect(fs.existsSync(path.join(work, 'draft.md'))).toBe(true);
    expect(fs.existsSync(path.join(work, PAUSE_MARKER_PATH))).toBe(false);

    // Pause commit on origin touched ONLY .github/pages-paused
    const pauseFiles = g('diff-tree --no-commit-id --name-only -r master', bare);
    expect(pauseFiles).toBe(PAUSE_MARKER_PATH);

    const pausedStatus = await getGitHubPagesPauseStatus(work, 'master');
    expect(pausedStatus.paused).toBe(true);
    expect(pausedStatus.note).toBe('Under construction <script>alert(1)</script>');

    // Resume removes ONLY .github/pages-paused
    const resumeRes = await toggleGitHubPagesPause({
      cwd: work,
      action: 'resume',
      defaultBranch: 'master',
    });
    expect(resumeRes.success).toBe(true);
    expect(resumeRes.paused).toBe(false);

    const resumeFiles = g('diff-tree --no-commit-id --name-only -r master', bare);
    expect(resumeFiles).toBe(PAUSE_MARKER_PATH);

    const resumedStatus = await getGitHubPagesPauseStatus(work, 'master');
    expect(resumedStatus.paused).toBe(false);

    // Local dirty edits STILL untouched
    expect(g('branch --show-current', work)).toBe('feat/writing');
    expect(fs.readFileSync(path.join(work, 'profile.json'), 'utf-8')).toBe(
      '{"title":"Dirty Local Edit"}\n'
    );
    expect(fs.existsSync(path.join(work, 'draft.md'))).toBe(true);
  });

  it('sanitizes notes and renders zero-JS, zero-hex, XSS-safe paused HTML', () => {
    expect(sanitizePauseNote('a\n\tb   c'.padEnd(200, 'x')).length).toBe(140);
    const html = renderPausedHtml({
      title: 'My <Blog>',
      note: '<script>alert(1)</script>\nBack soon',
    });
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; Back soon');
    expect(html).toContain('&lt;Blog&gt;');
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toContain('noindex, nofollow');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-gh-emit-'));
    tempDirs.push(dir);
    fs.mkdirSync(path.join(dir, '.github'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify({ title: 'Demo' }), 'utf-8');
    fs.writeFileSync(
      path.join(dir, '.github', 'pages-paused'),
      JSON.stringify({ paused: true, note: 'Back Monday' }),
      'utf-8'
    );
    writePausedDist(dir);
    const idx = fs.readFileSync(path.join(dir, 'dist', 'index.html'), 'utf-8');
    const err404 = fs.readFileSync(path.join(dir, 'dist', '404.html'), 'utf-8');
    expect(idx).toBe(err404);
    expect(idx).toContain('Back Monday');
    expect(fs.readFileSync(path.join(dir, 'dist', 'robots.txt'), 'utf-8')).toContain('Disallow: /');
  });
});
