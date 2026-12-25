import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import {
  parseGitHubRemote,
  isForkRemote,
  buildGitHubRepoUrls,
  sanitizeGitOutput,
  classifyGitError,
  createGitMutex,
  alignWithOrigin,
  ensureForkAndAlign,
  pushChangesInCodespaces,
  readPomegranateState,
  writePomegranateState,
} from '../src/lib/codespaces-git';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const FAST_GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'Test User',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test User',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

function git(cmd: string, cwd: string): string {
  return execSync(`git ${cmd}`, {
    cwd,
    encoding: 'utf-8',
    env: FAST_GIT_ENV,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function configureUser(cwd: string) {
  git('config --local pull.rebase false', cwd);
  git('config --local core.fsmonitor false', cwd);
  git('config --local user.email "test@example.com"', cwd);
  git('config --local user.name "Test User"', cwd);
}

/**
 * Creates a bare upstream, a bare user fork, and a local working clone
 * wired with `origin` = fork and `upstream` = upstream.
 */
function createFixture() {
  const root = makeTempDir('pm-cs-git-');
  const upstreamBare = path.join(root, 'upstream.git');
  const forkBare = path.join(root, 'fork.git');
  const seed = path.join(root, 'seed');
  const work = path.join(root, 'work');
  const other = path.join(root, 'other');

  fs.mkdirSync(upstreamBare);
  fs.mkdirSync(forkBare);
  git('init --bare -b master', upstreamBare);
  git('init --bare -b master', forkBare);

  // Seed upstream with initial file and .gitignore matching real repo
  git(`clone -q --no-hardlinks "${upstreamBare}" "${seed}"`, root);
  configureUser(seed);
  fs.writeFileSync(path.join(seed, '.gitignore'), '.pomegranate/\n', 'utf-8');
  fs.writeFileSync(path.join(seed, 'post.md'), 'initial upstream content\n', 'utf-8');
  git('add -A', seed);
  git('commit -q -m "initial"', seed);
  git('push -q -u origin master', seed);
  git(`remote add fork "${forkBare}"`, seed);
  git('push -q fork master', seed);

  // Clone working repo from upstream, then attach fork as origin and upstream as upstream
  git(`clone -q --no-hardlinks "${upstreamBare}" "${work}"`, root);
  configureUser(work);
  git(`remote rename origin upstream`, work);
  git(`remote add origin "${forkBare}"`, work);
  git('fetch -q origin', work);

  // Separate clone representing user's earlier saved blog in fork
  git(`clone -q --no-hardlinks "${forkBare}" "${other}"`, root);
  configureUser(other);

  return { root, upstreamBare, forkBare, work, other };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

describe('codespaces-git helpers', () => {
  it('parses strictly github.com remotes and rejects invalid hosts', () => {
    expect(parseGitHubRemote('https://github.com/alice/Pomegranate.git')).toEqual({
      owner: 'alice',
      repo: 'Pomegranate',
    });
    expect(parseGitHubRemote('git@github.com:alice/Pomegranate.git')).toEqual({
      owner: 'alice',
      repo: 'Pomegranate',
    });
    expect(parseGitHubRemote('ssh://git@github.com/alice/Pomegranate.git')).toEqual({
      owner: 'alice',
      repo: 'Pomegranate',
    });
    expect(parseGitHubRemote('https://gitlab.com/alice/Pomegranate.git')).toBeNull();
    expect(parseGitHubRemote('https://github.com/alice/repo/extra')).toBeNull();
    expect(parseGitHubRemote('https://github.com/../etc')).toBeNull();
    expect(parseGitHubRemote('')).toBeNull();
  });

  it('detects forks accurately', () => {
    expect(
      isForkRemote(
        'https://github.com/alice/Pomegranate.git',
        'https://github.com/harishkannanjs/Pomegranate.git'
      )
    ).toBe(true);
    expect(isForkRemote('https://github.com/harishkannanjs/Pomegranate.git')).toBe(false);
    expect(isForkRemote('https://evil.com/alice/Pomegranate.git')).toBe(false);
  });

  it('builds project and user site URLs accurately', () => {
    const proj = buildGitHubRepoUrls('alice', 'Pomegranate');
    expect(proj.pagesUrl).toBe('https://alice.github.io/Pomegranate/');
    expect(proj.pagesSettingsUrl).toBe('https://github.com/alice/Pomegranate/settings/pages');
    expect(proj.resumeUrl).toBe('https://codespaces.new/alice/Pomegranate?quickstart=1');

    const userSite = buildGitHubRepoUrls('alice', 'alice.github.io');
    expect(userSite.pagesUrl).toBe('https://alice.github.io/');
  });

  it('redacts tokens and auth headers from git output', () => {
    const raw =
      'fatal: gho_1234567890abcdefghijklmnop AUTHORIZATION: basic dXNlcjpwYXNz x-access-token:secret123';
    const clean = sanitizeGitOutput(raw);
    expect(clean).not.toContain('gho_1234567890');
    expect(clean).not.toContain('dXNlcjpwYXNz');
    expect(clean).not.toContain('secret123');
    expect(clean).toContain('[REDACTED');
  });

  it('classifies key error conditions into plain language', () => {
    expect(
      classifyGitError(
        'refusing to allow a GitHub App to create or update workflow `.github/workflows/deploy.yml`'
      ).code
    ).toBe('WORKFLOW_PERMISSION');
    expect(classifyGitError('error: failed to push some refs (fetch first)').code).toBe(
      'NEEDS_SYNC'
    );
    expect(classifyGitError('CONFLICT (content): Merge conflict in post.md').code).toBe('CONFLICT');
    expect(classifyGitError('Could not resolve host: github.com').code).toBe('NETWORK_OFFLINE');
    expect(classifyGitError('Repository not found').code).toBe('REPO_NOT_FOUND');
    expect(classifyGitError('HTTP 403 rate limit exceeded').code).toBe('AUTH_OR_RATE_LIMIT');
    expect(classifyGitError('No space left on device').code).toBe('DISK_PERMISSION');
  });

  it('persists state atomically in .pomegranate/state.json', () => {
    const dir = makeTempDir('pm-state-');
    writePomegranateState(dir, { publicAcked: true, lastPushedAt: '2026-12-23T00:00:00.000Z' });
    const state = readPomegranateState(dir);
    expect(state.publicAcked).toBe(true);
    expect(state.lastPushedAt).toBe('2026-12-23T00:00:00.000Z');
  });
});

describe('codespaces-git temp-repo alignment & push flows', { timeout: 120000 }, () => {
  it('(i) clean returning user with empty connect commit resets cleanly to origin/master', async () => {
    const { work, other } = createFixture();

    // Returning user has a newer saved commit on their fork
    fs.writeFileSync(path.join(other, 'saved-post.md'), 'my saved blog\n', 'utf-8');
    git('add -A', other);
    git('commit -m "saved blog"', other);
    git('push origin master', other);

    // Working codespace made the empty connect commit on top of upstream/master
    git('commit --allow-empty -m "Connect to GitHub from Pomegranate"', work);
    git('fetch origin', work);

    const res = await alignWithOrigin({ cwd: work, branch: 'master' });
    expect(res.success).toBe(true);
    expect(res.aligned).toBe(true);
    expect(res.strategy).toBe('reset-to-saved');
    expect(fs.existsSync(path.join(work, 'saved-post.md'))).toBe(true);
    expect(git('status --porcelain', work)).toBe('');
  });

  it('(i-b) clean returning user on a feature branch resets cleanly using upstream/<branch> or default fallback', async () => {
    const { work, other } = createFixture();
    const branch = 'feat/codespaces-launch';

    // Create feature branch on fork with a saved commit
    git(`checkout -b ${branch}`, other);
    fs.writeFileSync(path.join(other, 'branch-saved.md'), 'saved on feature branch\n', 'utf-8');
    git('add -A', other);
    git('commit -m "saved on branch"', other);
    git(`push -u origin ${branch}`, other);

    // Codespace starts on same feature branch (no upstream/<branch> ref, falls back to upstream/master)
    git(`checkout -b ${branch}`, work);
    git('commit --allow-empty -m "Connect to GitHub from Pomegranate"', work);
    git('fetch origin', work);

    const res = await alignWithOrigin({ cwd: work, branch });
    expect(res.success).toBe(true);
    expect(res.aligned).toBe(true);
    expect(res.strategy).toBe('reset-to-saved');
    expect(fs.existsSync(path.join(work, 'branch-saved.md'))).toBe(true);
    expect(git('status --porcelain', work)).toBe('');
  });

  it('(ii) divergent non-conflicting edits merge cleanly when confirmed', async () => {
    const { work, other } = createFixture();

    // Fork adds file A
    fs.writeFileSync(path.join(other, 'remote.md'), 'from fork\n', 'utf-8');
    git('add -A', other);
    git('commit -m "fork edit"', other);
    git('push origin master', other);

    // Local adds file B
    fs.writeFileSync(path.join(work, 'local.md'), 'from codespace\n', 'utf-8');
    git('add -A', work);
    git('commit -m "local edit"', work);
    git('fetch origin', work);

    // First call asks for confirmation
    const ask = await alignWithOrigin({ cwd: work, branch: 'master' });
    expect(ask.success).toBe(false);
    expect(ask.needsSync).toBe(true);

    // Confirmed call merges cleanly
    const merged = await alignWithOrigin({ cwd: work, branch: 'master', alignAction: 'merge' });
    expect(merged.success).toBe(true);
    expect(merged.strategy).toBe('merged');
    expect(fs.existsSync(path.join(work, 'remote.md'))).toBe(true);
    expect(fs.existsSync(path.join(work, 'local.md'))).toBe(true);
    expect(git('status --porcelain', work)).toBe('');
  });

  it('(iii) conflicting edits abort cleanly and leave git status clean', async () => {
    const { work, other } = createFixture();

    // Both sides edit post.md differently
    fs.writeFileSync(path.join(other, 'post.md'), 'remote version\n', 'utf-8');
    git('add -A', other);
    git('commit -m "remote edit"', other);
    git('push origin master', other);

    fs.writeFileSync(path.join(work, 'post.md'), 'local version\n', 'utf-8');
    git('add -A', work);
    git('commit -m "local edit"', work);
    git('fetch origin', work);

    const res = await alignWithOrigin({ cwd: work, branch: 'master', alignAction: 'merge' });
    expect(res.success).toBe(false);
    expect(res.conflict).toBe(true);
    expect(res.conflictingFiles).toContain('post.md');
    expect(res.strategy).toBe('conflict-aborted');
    // Crucial invariant: repo must be clean after abort, never half-merged
    expect(git('status --porcelain', work)).toBe('');
    expect(fs.existsSync(path.join(work, '.git', 'MERGE_HEAD'))).toBe(false);
  });

  it('first-push ensureForkAndAlign judges success strictly by git remote -v even if pty exits non-zero', async () => {
    const { work, forkBare, upstreamBare } = createFixture();
    // Simulate starting before fork: origin points to upstream
    git(`remote set-url origin "${upstreamBare}"`, work);
    git('remote remove upstream', work);

    let ptyCalled = false;
    const res = await ensureForkAndAlign({
      cwd: work,
      branch: 'master',
      upstreamSlug: 'harishkannanjs/Pomegranate',
      execFn: async (cmd, opts) => {
        if (cmd === 'git remote -v') {
          if (!ptyCalled) {
            return {
              stdout:
                'origin\thttps://github.com/harishkannanjs/Pomegranate.git (fetch)\n' +
                'origin\thttps://github.com/harishkannanjs/Pomegranate.git (push)\n',
              stderr: '',
            };
          }
          return {
            stdout:
              'origin\thttps://github.com/alice/Pomegranate.git (fetch)\n' +
              'origin\thttps://github.com/alice/Pomegranate.git (push)\n' +
              'upstream\thttps://github.com/harishkannanjs/Pomegranate.git (fetch)\n' +
              'upstream\thttps://github.com/harishkannanjs/Pomegranate.git (push)\n',
            stderr: '',
          };
        }
        if (cmd === 'git fetch origin') {
          return { stdout: '', stderr: '' };
        }
        return {
          stdout: execSync(cmd, { cwd: opts?.cwd || work, encoding: 'utf-8' }),
          stderr: '',
        };
      },
      runPtyConnectCommit: async () => {
        ptyCalled = true;
        // Simulate harmless git wrapper noise + non-zero exit code despite fork succeeding
        return {
          stdout: '',
          stderr: "fatal: couldn't find remote ref codespace-123",
          exitCode: 1,
        };
      },
    });

    expect(ptyCalled).toBe(true);
    expect(res.success).toBe(true);
    expect(res.connected).toBe(true);
    expect(res.forkedNow).toBe(true);
    expect(res.owner).toBe('alice');
    expect(res.repo).toBe('Pomegranate');
    expect(forkBare).toBeTruthy();
  });

  it('clean-tree push is a no-op commit', async () => {
    const { work } = createFixture();
    const beforeHead = git('rev-parse HEAD', work);
    const res = await pushChangesInCodespaces({ cwd: work, branch: 'master', skipMutex: true });
    expect(res.success).toBe(true);
    expect(res.hasNewCommit).toBe(false);
    expect(git('rev-parse HEAD', work)).toBe(beforeHead);
  });

  it('retries push ONCE after non-fast-forward when remote edits merge cleanly', async () => {
    const { work, other } = createFixture();

    // Remote has a new non-conflicting file
    fs.writeFileSync(path.join(other, 'remote-new.md'), 'hello remote\n', 'utf-8');
    git('add -A', other);
    git('commit -m "remote commit"', other);
    git('push origin master', other);

    // Local has a different new file
    fs.writeFileSync(path.join(work, 'local-new.md'), 'hello local\n', 'utf-8');
    const res = await pushChangesInCodespaces({
      cwd: work,
      branch: 'master',
      message: 'local save',
      skipMutex: true,
    });
    expect(res.success).toBe(true);
    expect(res.hasNewCommit).toBe(true);
    expect(res.retried).toBe(true);
    expect(git('status --porcelain', work)).toBe('');
  });

  it('refuses push while a merge is in progress', async () => {
    const { work } = createFixture();
    fs.writeFileSync(path.join(work, '.git', 'MERGE_HEAD'), 'deadbeef\n', 'utf-8');
    const res = await pushChangesInCodespaces({ cwd: work, branch: 'master', skipMutex: true });
    expect(res.success).toBe(false);
    expect(res.code).toBe('MERGE_IN_PROGRESS');
    fs.unlinkSync(path.join(work, '.git', 'MERGE_HEAD'));
  });

  it('serializes concurrent operations with createGitMutex', async () => {
    const runExclusive = createGitMutex();
    const order: string[] = [];

    const p1 = runExclusive(async () => {
      order.push('start-1');
      await new Promise((r) => setTimeout(r, 40));
      order.push('end-1');
      return 1;
    });
    const p2 = runExclusive(async () => {
      order.push('start-2');
      await new Promise((r) => setTimeout(r, 10));
      order.push('end-2');
      return 2;
    });

    const results = await Promise.all([p1, p2]);
    expect(results).toEqual([1, 2]);
    expect(order).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
  });
});
