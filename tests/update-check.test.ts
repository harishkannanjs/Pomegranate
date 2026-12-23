import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import {
  compareSemver,
  stripHtml,
  checkForUpdates,
  applyUpstreamUpdate,
  getUpdateCachePath,
} from '../src/lib/update-check';
import { writePomegranateState } from '../src/lib/codespaces-git';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cmd: string, cwd: string): string {
  return execSync(`git ${cmd}`, {
    cwd,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function configureUser(cwd: string) {
  git('config user.email "test@example.com"', cwd);
  git('config user.name "Test User"', cwd);
  git('config pull.rebase false', cwd);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

describe('update-check', { timeout: 60000 }, () => {
  it('compares stable semver versions accurately and ignores pre-releases', () => {
    expect(compareSemver('1.0.0', '1.0.1')).toBe(-1);
    expect(compareSemver('1.0.1', '1.1.0')).toBe(-1);
    expect(compareSemver('1.1.0', '2.0.0')).toBe(-1);
    expect(compareSemver('2.0.0', '1.1.0')).toBe(1);
    expect(compareSemver('1.0.0', 'v1.0.0')).toBe(0);
    // Pre-release ignored
    expect(compareSemver('2.0.0-beta.1', '1.0.0')).toBe(0);
    expect(compareSemver('1.2.0-rc.1', '1.0.0')).toBe(0);
  });

  it('strips HTML tags and scripts safely from release notes', () => {
    const clean = stripHtml('<h2>v2.0</h2><script>alert(1)</script><p>Hello &amp; welcome!</p>');
    expect(clean).not.toContain('<script>');
    expect(clean).not.toContain('alert(1)');
    expect(clean).not.toContain('<h2>');
    expect(clean).toContain('v2.0');
    expect(clean).toContain('Hello & welcome!');
  });

  it('caches results for 6 hours and honors skip / remindLater', async () => {
    const dir = makeTempDir('pm-upd-cache-');
    let calls = 0;
    const mockFetch = async () => {
      calls++;
      return new Response(
        JSON.stringify({
          tag_name: 'v1.2.0',
          html_url: 'https://github.com/harishkannanjs/Pomegranate/releases/tag/v1.2.0',
          body: '<b>Release notes</b>',
          prerelease: false,
          draft: false,
        }),
        { status: 200 }
      );
    };

    const t0 = 1_700_000_000_000;
    const r1 = await checkForUpdates({
      cwd: dir,
      currentVersion: '1.0.0',
      fetchFn: mockFetch as typeof fetch,
      now: t0,
    });
    expect(r1.hasUpdate).toBe(true);
    expect(r1.latestVersion).toBe('1.2.0');
    expect(r1.releaseNotes).toBe('Release notes');
    expect(r1.fromCache).toBe(false);
    expect(calls).toBe(1);
    expect(fs.existsSync(getUpdateCachePath(dir))).toBe(true);

    // Within 6h TTL -> cache hit, no extra fetch
    const r2 = await checkForUpdates({
      cwd: dir,
      currentVersion: '1.0.0',
      fetchFn: mockFetch as typeof fetch,
      now: t0 + 60 * 60 * 1000,
    });
    expect(r2.hasUpdate).toBe(true);
    expect(r2.fromCache).toBe(true);
    expect(calls).toBe(1);

    // Skip this version hides banner
    writePomegranateState(dir, { skippedUpdateVersion: '1.2.0' });
    const r3 = await checkForUpdates({
      cwd: dir,
      currentVersion: '1.0.0',
      fetchFn: mockFetch as typeof fetch,
      now: t0 + 2 * 60 * 60 * 1000,
    });
    expect(r3.hasUpdate).toBe(false);
    expect(r3.skipped).toBe(true);
  });

  it('fails silently on 404 (no release yet), network error, rate limit, or pre-release response', async () => {
    const dir = makeTempDir('pm-upd-err-');
    const noRelease = await checkForUpdates({
      cwd: dir,
      currentVersion: '1.0.0',
      fetchFn: (async () => new Response('Not Found', { status: 404 })) as typeof fetch,
    });
    expect(noRelease.hasUpdate).toBe(false);
    expect(fs.existsSync(getUpdateCachePath(dir))).toBe(false);

    const offline = await checkForUpdates({
      cwd: dir,
      currentVersion: '1.0.0',
      fetchFn: (async () => {
        throw new Error('offline');
      }) as typeof fetch,
    });
    expect(offline.hasUpdate).toBe(false);

    const rateLimited = await checkForUpdates({
      cwd: dir,
      currentVersion: '1.0.0',
      fetchFn: (async () => new Response('rate limit', { status: 403 })) as typeof fetch,
    });
    expect(rateLimited.hasUpdate).toBe(false);

    const prerelease = await checkForUpdates({
      cwd: dir,
      currentVersion: '1.0.0',
      fetchFn: (async () =>
        new Response(JSON.stringify({ tag_name: 'v2.0.0-alpha.1', prerelease: true }), {
          status: 200,
        })) as typeof fetch,
    });
    expect(prerelease.hasUpdate).toBe(false);
  });

  it('refuses update merge when working tree is dirty', async () => {
    const dir = makeTempDir('pm-upd-dirty-');
    git('init -b master', dir);
    configureUser(dir);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'init\n', 'utf-8');
    git('add -A', dir);
    git('commit -m "init"', dir);

    // Dirty the tree
    fs.writeFileSync(path.join(dir, 'a.txt'), 'unsaved\n', 'utf-8');
    const res = await applyUpstreamUpdate({ cwd: dir, skipMutex: true });
    expect(res.success).toBe(false);
    expect(res.dirty).toBe(true);
  });

  it('auto-resolves Blogs-only content conflict in favour of user (a)', async () => {
    const root = makeTempDir('pm-upd-blogs-edit-');
    const upstream = path.join(root, 'upstream');
    const user = path.join(root, 'user');

    fs.mkdirSync(path.join(upstream, 'Blogs', 'standalone'), { recursive: true });
    git('init -b master', upstream);
    configureUser(upstream);
    const sampleRel = 'Blogs/standalone/welcome-to-pomegranate.md';
    fs.writeFileSync(path.join(upstream, sampleRel), 'original sample\n', 'utf-8');
    git('add -A', upstream);
    git('commit -m "initial"', upstream);

    git(`clone "${upstream}" "${user}"`, root);
    configureUser(user);

    // Upstream updates the sample post
    fs.writeFileSync(path.join(upstream, sampleRel), 'upstream edited sample\n', 'utf-8');
    git('add -A', upstream);
    git('commit -m "upstream sample tweak"', upstream);

    // User edits the same sample post
    fs.writeFileSync(path.join(user, sampleRel), 'user custom sample\n', 'utf-8');
    git('add -A', user);
    git('commit -m "user edited sample"', user);

    const res = await applyUpstreamUpdate({
      cwd: user,
      upstreamUrl: upstream,
      upstreamBranch: 'master',
      skipMutex: true,
    });
    expect(res.success).toBe(true);
    expect(fs.readFileSync(path.join(user, sampleRel), 'utf-8').replace(/\r\n/g, '\n')).toBe(
      'user custom sample\n'
    );
    expect(git('status --porcelain', user)).toBe('');
    expect(fs.existsSync(path.join(user, '.git', 'MERGE_HEAD'))).toBe(false);
  });

  it('keeps deleted Blogs sample post deleted when upstream edits it (b)', async () => {
    const root = makeTempDir('pm-upd-blogs-del-');
    const upstream = path.join(root, 'upstream');
    const user = path.join(root, 'user');

    fs.mkdirSync(path.join(upstream, 'Blogs', 'standalone'), { recursive: true });
    git('init -b master', upstream);
    configureUser(upstream);
    const sampleRel = 'Blogs/standalone/welcome-to-pomegranate.md';
    fs.writeFileSync(path.join(upstream, sampleRel), 'original sample\n', 'utf-8');
    git('add -A', upstream);
    git('commit -m "initial"', upstream);

    git(`clone "${upstream}" "${user}"`, root);
    configureUser(user);

    // Upstream modifies the sample post
    fs.writeFileSync(path.join(upstream, sampleRel), 'upstream edited sample\n', 'utf-8');
    git('add -A', upstream);
    git('commit -m "upstream sample tweak"', upstream);

    // User deletes the sample post
    fs.unlinkSync(path.join(user, sampleRel));
    git('add -A', user);
    git('commit -m "user deleted sample"', user);

    const res = await applyUpstreamUpdate({
      cwd: user,
      upstreamUrl: upstream,
      upstreamBranch: 'master',
      skipMutex: true,
    });
    expect(res.success).toBe(true);
    expect(fs.existsSync(path.join(user, sampleRel))).toBe(false);
    expect(git('status --porcelain', user)).toBe('');
    expect(fs.existsSync(path.join(user, '.git', 'MERGE_HEAD'))).toBe(false);
  });

  it('aborts cleanly on mixed conflict (one Blogs path + one src path) (c)', async () => {
    const root = makeTempDir('pm-upd-blogs-mixed-');
    const upstream = path.join(root, 'upstream');
    const user = path.join(root, 'user');

    fs.mkdirSync(path.join(upstream, 'Blogs', 'standalone'), { recursive: true });
    fs.mkdirSync(path.join(upstream, 'src'), { recursive: true });
    git('init -b master', upstream);
    configureUser(upstream);
    const sampleRel = 'Blogs/standalone/welcome-to-pomegranate.md';
    const srcRel = 'src/app.ts';
    fs.writeFileSync(path.join(upstream, sampleRel), 'original sample\n', 'utf-8');
    fs.writeFileSync(path.join(upstream, srcRel), 'export const v = 1;\n', 'utf-8');
    git('add -A', upstream);
    git('commit -m "initial"', upstream);

    git(`clone "${upstream}" "${user}"`, root);
    configureUser(user);

    fs.writeFileSync(path.join(upstream, sampleRel), 'upstream sample\n', 'utf-8');
    fs.writeFileSync(path.join(upstream, srcRel), 'export const v = 2;\n', 'utf-8');
    git('add -A', upstream);
    git('commit -m "upstream edits"', upstream);

    fs.writeFileSync(path.join(user, sampleRel), 'user sample\n', 'utf-8');
    fs.writeFileSync(path.join(user, srcRel), 'export const v = 99;\n', 'utf-8');
    git('add -A', user);
    git('commit -m "user edits"', user);

    const res = await applyUpstreamUpdate({
      cwd: user,
      upstreamUrl: upstream,
      upstreamBranch: 'master',
      skipMutex: true,
    });
    expect(res.success).toBe(false);
    expect(res.conflict).toBe(true);
    expect(res.conflictingFiles).toContain(sampleRel);
    expect(res.conflictingFiles).toContain(srcRel);
    expect(git('status --porcelain', user)).toBe('');
    expect(fs.existsSync(path.join(user, '.git', 'MERGE_HEAD'))).toBe(false);
  });

  it('aborts cleanly on upstream merge conflict and leaves git status clean', async () => {
    const root = makeTempDir('pm-upd-conflict-');
    const upstream = path.join(root, 'upstream');
    const user = path.join(root, 'user');

    fs.mkdirSync(upstream);
    git('init -b master', upstream);
    configureUser(upstream);
    fs.writeFileSync(path.join(upstream, 'core.txt'), 'base\n', 'utf-8');
    git('add -A', upstream);
    git('commit -m "base"', upstream);

    git(`clone "${upstream}" "${user}"`, root);
    configureUser(user);

    // Divergent edits to core.txt
    fs.writeFileSync(path.join(upstream, 'core.txt'), 'upstream v2\n', 'utf-8');
    git('add -A', upstream);
    git('commit -m "upstream v2"', upstream);

    fs.writeFileSync(path.join(user, 'core.txt'), 'user custom\n', 'utf-8');
    git('add -A', user);
    git('commit -m "user edit"', user);

    const res = await applyUpstreamUpdate({
      cwd: user,
      upstreamUrl: upstream,
      upstreamBranch: 'master',
      skipMutex: true,
    });
    expect(res.success).toBe(false);
    expect(res.conflict).toBe(true);
    expect(res.conflictingFiles).toContain('core.txt');
    expect(res.syncForkUrl).toBeTruthy();
    expect(git('status --porcelain', user)).toBe('');
    expect(fs.existsSync(path.join(user, '.git', 'MERGE_HEAD'))).toBe(false);
  });

  it('flags rebuildNeeded when .devcontainer/ changes in upstream update', async () => {
    const root = makeTempDir('pm-upd-rebuild-');
    const upstream = path.join(root, 'upstream');
    const user = path.join(root, 'user');

    fs.mkdirSync(upstream);
    git('init -b master', upstream);
    configureUser(upstream);
    fs.writeFileSync(path.join(upstream, 'README.md'), 'v1\n', 'utf-8');
    git('add -A', upstream);
    git('commit -m "v1"', upstream);

    git(`clone "${upstream}" "${user}"`, root);
    configureUser(user);

    fs.mkdirSync(path.join(upstream, '.devcontainer'), { recursive: true });
    fs.writeFileSync(path.join(upstream, '.devcontainer', 'devcontainer.json'), '{}\n', 'utf-8');
    git('add -A', upstream);
    git('commit -m "update devcontainer"', upstream);

    const res = await applyUpstreamUpdate({
      cwd: user,
      upstreamUrl: upstream,
      upstreamBranch: 'master',
      skipMutex: true,
    });
    expect(res.success).toBe(true);
    expect(res.rebuildNeeded).toBe(true);
  });

  it('release-check.mjs passes for matching version and fails when missing', () => {
    const scriptPath = path.resolve(process.cwd(), 'scripts', 'release-check.mjs');
    const out = execSync(`node "${scriptPath}"`, { encoding: 'utf-8' });
    expect(out).toContain('OK');

    const badDir = makeTempDir('pm-rel-bad-');
    fs.writeFileSync(
      path.join(badDir, 'package.json'),
      JSON.stringify({ version: '9.9.9' }),
      'utf-8'
    );
    fs.writeFileSync(path.join(badDir, 'CHANGELOG.md'), '## [1.0.0]\n', 'utf-8');
    expect(() => execSync(`node "${scriptPath}" "${badDir}"`, { stdio: 'pipe' })).toThrow();
  });
});
