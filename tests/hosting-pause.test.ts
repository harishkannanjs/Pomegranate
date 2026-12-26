import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import {
  EXTERNAL_PAUSE_HOST_CONFIGS,
  PAUSE_HOST_ETA,
  SHARED_PAUSED_HTML_HELPER,
  getAllHostPauseStatuses,
  getHostPauseStatus,
  installHostPauseHook,
  patchNetlifyTomlForPause,
  patchPackageJsonForCloudflarePause,
  patchVercelJsonForPause,
  toggleHostPause,
  type ExternalPauseHost,
} from '../src/lib/hosting-pause';
import { shouldPauseCloudflareBuild } from '../scripts/cf-pages-gate.mjs';
import { writeNetlifyPausedDist } from '../scripts/emit-netlify-paused.mjs';
import { writeVercelPausedDist } from '../scripts/emit-vercel-paused.mjs';
import { writeCloudflarePausedDist } from '../scripts/emit-cloudflare-paused.mjs';
import { checkSiteReachable } from '../src/lib/deploy-status';

const tempDirs: string[] = [];

const OLD_NETLIFY_TOML = `[build]
  command = "bun run build"
  publish = "dist"

[build.environment]
  ROOT_BASE = "true"
  BUN_VERSION = "1.4.0"

[[headers]]
  for = "/*"
  [headers.values]
    X-Frame-Options = "DENY"
`;

const OLD_VERCEL_JSON = JSON.stringify(
  {
    $schema: 'https://openapi.vercel.sh/vercel.json',
    framework: 'astro',
    installCommand: 'bun install --frozen-lockfile',
    buildCommand: 'bun run build',
    outputDirectory: 'dist',
    env: { ROOT_BASE: 'true' },
  },
  null,
  2
) + '\n';

const OLD_PACKAGE_JSON = JSON.stringify(
  {
    name: 'pomegranate',
    type: 'module',
    scripts: {
      dev: 'astro dev',
      build: 'astro check && astro build && pagefind --site dist',
      test: 'vitest run',
    },
  },
  null,
  2
) + '\n';

function makeTempMultiHostFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-multi-pause-test-'));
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

  fs.writeFileSync(path.join(work, 'netlify.toml'), OLD_NETLIFY_TOML, 'utf-8');
  fs.writeFileSync(path.join(work, 'vercel.json'), OLD_VERCEL_JSON, 'utf-8');
  fs.writeFileSync(path.join(work, 'package.json'), OLD_PACKAGE_JSON, 'utf-8');
  fs.writeFileSync(path.join(work, 'profile.json'), '{"title":"Multi Host Blog"}\n', 'utf-8');
  g('add -A', work);
  g('commit -q -m "initial"', work);
  g('push -q -u origin master', work);
  g('remote set-head origin master', work);

  // Switch to feature branch with dirty edits + real local scripts copied from repo
  g('checkout -q -b feat/local-writing', work);
  fs.writeFileSync(path.join(work, 'profile.json'), '{"title":"Dirty Edit"}\n', 'utf-8');
  fs.writeFileSync(path.join(work, 'draft.md'), '# Uncommitted draft\n', 'utf-8');

  const localScripts = [
    SHARED_PAUSED_HTML_HELPER,
    'scripts/emit-netlify-paused.mjs',
    'scripts/emit-vercel-paused.mjs',
    'scripts/emit-cloudflare-paused.mjs',
    'scripts/cf-pages-gate.mjs',
  ];
  for (const rel of localScripts) {
    const src = path.resolve(process.cwd(), rel);
    const dst = path.join(work, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }

  return { root, bare, work, g, env };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch {}
  }
});

describe('Multi-platform isolated pause/resume (Netlify, Vercel, Cloudflare Pages)', { timeout: 90000 }, () => {
  it('patches netlify.toml, vercel.json, and package.json minimally and idempotently', () => {
    const n1 = patchNetlifyTomlForPause(OLD_NETLIFY_TOML);
    expect(n1.ok).toBe(true);
    if (n1.ok) {
      expect(n1.changed).toBe(true);
      expect(n1.content).toContain('.hosting/netlify-paused');
      expect(n1.content).toContain('BUN_VERSION = "1.4.0"');
      expect(n1.content).toContain('X-Frame-Options = "DENY"');
      const n2 = patchNetlifyTomlForPause(n1.content);
      expect(n2.ok && !n2.changed).toBe(true);
    }
    expect(
      patchNetlifyTomlForPause('[build]\n  command = "custom-cmd"\n').ok
    ).toBe(false);

    const v1 = patchVercelJsonForPause(OLD_VERCEL_JSON);
    expect(v1.ok).toBe(true);
    if (v1.ok) {
      expect(v1.changed).toBe(true);
      const parsed = JSON.parse(v1.content);
      expect(parsed.buildCommand).toContain('.hosting/vercel-paused');
      expect(parsed.installCommand).toBe('bun install --frozen-lockfile');
      expect(parsed.outputDirectory).toBe('dist');
      expect(parsed.env.ROOT_BASE).toBe('true');
      const v2 = patchVercelJsonForPause(v1.content);
      expect(v2.ok && !v2.changed).toBe(true);
    }
    expect(patchVercelJsonForPause('{"buildCommand":"custom-vercel-build"}').ok).toBe(false);

    const c1 = patchPackageJsonForCloudflarePause(OLD_PACKAGE_JSON);
    expect(c1.ok).toBe(true);
    if (c1.ok) {
      expect(c1.changed).toBe(true);
      const parsed = JSON.parse(c1.content);
      expect(parsed.scripts.build).toBe('node scripts/cf-pages-gate.mjs');
      expect(parsed.scripts.dev).toBe('astro dev');
      const c2 = patchPackageJsonForCloudflarePause(c1.content);
      expect(c2.ok && !c2.changed).toBe(true);
    }
    expect(patchPackageJsonForCloudflarePause('{"scripts":{"build":"custom"}}').ok).toBe(false);
  });

  it.each<ExternalPauseHost>(['netlify', 'vercel', 'cloudflare'])(
    'installs hook, pauses with ETA message, and deletes marker on resume for %s without cross-host impact',
    async (host) => {
      const { bare, work, g } = makeTempMultiHostFixture();
      const cfg = EXTERNAL_PAUSE_HOST_CONFIGS[host];
      const allHosts: ExternalPauseHost[] = ['netlify', 'vercel', 'cloudflare'];

      const before = await getHostPauseStatus(host, work, null);
      expect(before.hookReady).toBe(false);
      expect(before.hookState).toBe('missing-workflow');

      const refused = await toggleHostPause({ host, action: 'pause', cwd: work, defaultBranch: null });
      expect(refused.success).toBe(false);
      expect(refused.hookReady).toBe(false);

      const installRes = await installHostPauseHook({ host, cwd: work, defaultBranch: null });
      expect(installRes.success).toBe(true);
      expect(installRes.hookReady).toBe(true);
      expect(installRes.targetBranch).toBe('master');

      // Pause pushes ONLY this host's marker file with ETA in message
      const pauseRes = await toggleHostPause({
        host,
        action: 'pause',
        cwd: work,
        defaultBranch: null,
        note: `Maintenance on ${host}`,
      });
      expect(pauseRes.success).toBe(true);
      expect(pauseRes.paused).toBe(true);
      expect(pauseRes.message).toContain(PAUSE_HOST_ETA[host].pauseMinutes);

      const pauseFiles = g('diff-tree --no-commit-id --name-only -r master', bare);
      expect(pauseFiles).toBe(cfg.markerPath);

      const status = await getHostPauseStatus(host, work, null);
      expect(status.paused).toBe(true);
      expect(status.note).toBe(`Maintenance on ${host}`);

      // Other hosts remain unaffected/unpaused
      const all = await getAllHostPauseStatuses(work, null);
      for (const other of allHosts) {
        if (other !== host) {
          expect(all[other].paused).toBe(false);
        }
      }

      // Resume DELETES ONLY this host's marker file and states rebuild ETA
      const resumeRes = await toggleHostPause({
        host,
        action: 'resume',
        cwd: work,
        defaultBranch: null,
      });
      expect(resumeRes.success).toBe(true);
      expect(resumeRes.paused).toBe(false);
      expect(resumeRes.message).toContain(PAUSE_HOST_ETA[host].resumeMinutes);
      expect(resumeRes.message).toContain(cfg.markerPath);

      const resumeFiles = g('diff-tree --no-commit-id --name-only -r master', bare);
      expect(resumeFiles).toBe(cfg.markerPath);
      expect(() => g(`show master:${cfg.markerPath}`, bare)).toThrow();

      // Active branch, dirty local files, and worktree count stay clean
      expect(g('branch --show-current', work)).toBe('feat/local-writing');
      expect(fs.readFileSync(path.join(work, 'profile.json'), 'utf-8')).toBe('{"title":"Dirty Edit"}\n');
      expect(fs.existsSync(path.join(work, 'draft.md'))).toBe(true);
      const wtList = g('worktree list --porcelain', work);
      expect(wtList.match(/^worktree /gm)).toHaveLength(1);
    }
  );

  it('emits XSS-safe zero-JS paused bundles with platform-specific _redirects', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-emit-hosts-'));
    tempDirs.push(dir);
    fs.mkdirSync(path.join(dir, '.hosting'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify({ title: 'Demo <Site>' }), 'utf-8');

    // Netlify
    fs.writeFileSync(
      path.join(dir, '.hosting', 'netlify-paused'),
      JSON.stringify({ paused: true, note: '<b>Netlify note</b>' }),
      'utf-8'
    );
    writeNetlifyPausedDist(dir);
    const nHtml = fs.readFileSync(path.join(dir, 'dist', 'index.html'), 'utf-8');
    const nRedirects = fs.readFileSync(path.join(dir, 'dist', '_redirects'), 'utf-8');
    expect(nHtml).toContain('pomegranate-state');
    expect(nHtml).toContain('&lt;b&gt;Netlify note&lt;/b&gt;');
    expect(nHtml).not.toContain('<b>Netlify note</b>');
    expect(nRedirects).toContain('/robots.txt /robots.txt 200');
    expect(nRedirects).toContain('/* /index.html 200!');
    expect(nRedirects.indexOf('/robots.txt')).toBeLessThan(nRedirects.indexOf('/*'));

    // Vercel
    fs.writeFileSync(
      path.join(dir, '.hosting', 'vercel-paused'),
      JSON.stringify({ paused: true, note: 'Vercel pause' }),
      'utf-8'
    );
    writeVercelPausedDist(dir);
    expect(fs.readFileSync(path.join(dir, 'dist', 'index.html'), 'utf-8')).toContain('Vercel pause');
    expect(fs.existsSync(path.join(dir, 'dist', '_redirects'))).toBe(false);

    // Cloudflare Pages omits both _redirects and 404.html so native SPA fallback serves index.html (HTTP 200)
    fs.writeFileSync(
      path.join(dir, '.hosting', 'cloudflare-paused'),
      JSON.stringify({ paused: true, note: 'Cloudflare pause' }),
      'utf-8'
    );
    writeCloudflarePausedDist(dir);
    expect(fs.readFileSync(path.join(dir, 'dist', 'index.html'), 'utf-8')).toContain('Cloudflare pause');
    expect(fs.existsSync(path.join(dir, 'dist', '_redirects'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'dist', '404.html'))).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'dist', 'robots.txt'), 'utf-8')).toContain('Disallow: /');
  });

  it('rejects Netlify inline-comment and non-[build] hooks, preserves shared scripts, and matches fail-open marker semantics', async () => {
    const { bare, work, g } = makeTempMultiHostFixture();

    // Inline comment & non-[build] context must NOT pass evaluateNetlifyTomlHook
    expect(
      patchNetlifyTomlForPause(
        '[build]\n  command = "bun run build" # if [ -f .hosting/netlify-paused ]; then node scripts/emit-netlify-paused.mjs; fi\n'
      ).ok
    ).toBe(true); // patchable because existing command is still `bun run build`
    const previewOnly =
      '[build]\n  command = "bun run build"\n[context.deploy-preview]\n  command = "if [ -f .hosting/netlify-paused ]; then node scripts/emit-netlify-paused.mjs; fi"\n';
    const previewPatch = patchNetlifyTomlForPause(previewOnly);
    expect(previewPatch.ok && previewPatch.changed).toBe(true);

    // Install Netlify (commits scripts/lib/paused-html.mjs to origin/master)
    const nInstall = await installHostPauseHook({ host: 'netlify', cwd: work, defaultBranch: null });
    expect(nInstall.success).toBe(true);
    const originalHelper = g(`show master:${SHARED_PAUSED_HTML_HELPER}`, bare);

    // Mutate local scripts/lib/paused-html.mjs (dirty WIP) and install Vercel
    fs.writeFileSync(
      path.join(work, SHARED_PAUSED_HTML_HELPER),
      `${originalHelper}\n// DIRTY LOCAL WIP\n`,
      'utf-8'
    );
    const vInstall = await installHostPauseHook({ host: 'vercel', cwd: work, defaultBranch: null });
    expect(vInstall.success).toBe(true);
    expect(vInstall.changedFiles).not.toContain(SHARED_PAUSED_HTML_HELPER);
    expect(g(`show master:${SHARED_PAUSED_HTML_HELPER}`, bare)).not.toContain('DIRTY LOCAL WIP');

    // Marker JSON with paused:false must NOT report paused:true (matches isMarkerActivelyPaused)
    const env = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Author',
      GIT_AUTHOR_EMAIL: 'author@example.com',
      GIT_COMMITTER_NAME: 'Author',
      GIT_COMMITTER_EMAIL: 'author@example.com',
    };
    const cloneDir = path.join(path.dirname(work), 'clone-marker-check');
    execSync(`git clone -q --no-hardlinks "${bare}" "${cloneDir}"`, { env });
    fs.mkdirSync(path.join(cloneDir, '.hosting'), { recursive: true });
    fs.writeFileSync(
      path.join(cloneDir, '.hosting', 'cloudflare-paused'),
      JSON.stringify({ paused: false }),
      'utf-8'
    );
    execSync('git add .hosting/cloudflare-paused', { cwd: cloneDir, env });
    execSync('git commit -q -m "paused false marker"', { cwd: cloneDir, env });
    execSync('git push -q origin master', { cwd: cloneDir, env });

    const cfStatus = await getHostPauseStatus('cloudflare', work, null, undefined, { fetchRemote: true });
    expect(cfStatus.paused).toBe(false);
  });

  it('activates cf-pages-gate strictly on CF_PAGES=1 with active marker', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-cf-gate-'));
    tempDirs.push(dir);
    fs.mkdirSync(path.join(dir, '.hosting'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.hosting', 'cloudflare-paused'),
      JSON.stringify({ paused: true }),
      'utf-8'
    );

    expect(shouldPauseCloudflareBuild({}, dir)).toBe(false);
    expect(shouldPauseCloudflareBuild({ NETLIFY: 'true' }, dir)).toBe(false);
    expect(shouldPauseCloudflareBuild({ VERCEL: '1' }, dir)).toBe(false);
    expect(shouldPauseCloudflareBuild({ GITHUB_ACTIONS: 'true' }, dir)).toBe(false);
    expect(shouldPauseCloudflareBuild({ CF_PAGES: '1' }, dir)).toBe(true);
    expect(shouldPauseCloudflareBuild({ CF_PAGES: 'true' }, dir)).toBe(true);

    // Corrupt marker fails open
    fs.writeFileSync(path.join(dir, '.hosting', 'cloudflare-paused'), '{broken', 'utf-8');
    expect(shouldPauseCloudflareBuild({ CF_PAGES: '1' }, dir)).toBe(false);

    // Explicit paused:false fails open
    fs.writeFileSync(
      path.join(dir, '.hosting', 'cloudflare-paused'),
      JSON.stringify({ paused: false }),
      'utf-8'
    );
    expect(shouldPauseCloudflareBuild({ CF_PAGES: '1' }, dir)).toBe(false);
  });

  it('detects paused meta tag in checkSiteReachable()', async () => {
    const pausedRes = await checkSiteReachable('https://example.netlify.app/', {
      forceRefresh: true,
      fetchFn: async () =>
        new Response(
          '<!doctype html><html><head><meta name="pomegranate-state" content="paused" /></head><body>Paused</body></html>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
        ),
    });
    expect(pausedRes.reachable).toBe(true);
    expect(pausedRes.paused).toBe(true);
    expect(pausedRes.reason).toMatch(/paused screen is live/i);

    const liveRes = await checkSiteReachable('https://example.vercel.app/', {
      forceRefresh: true,
      fetchFn: async () =>
        new Response(
          '<!doctype html><html><head><title>Blog</title><!-- <meta name="pomegranate-state" content="paused" /> --></head><body>Hello</body></html>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
        ),
    });
    expect(liveRes.reachable).toBe(true);
    expect(liveRes.paused).toBe(false);

    // Attribute-reversed meta tag
    const revRes = await checkSiteReachable('https://example.pages.dev/', {
      forceRefresh: true,
      fetchFn: async () =>
        new Response(
          '<!doctype html><html><head><meta content="paused" name="pomegranate-state" /></head><body>Paused</body></html>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
        ),
    });
    expect(revRes.reachable).toBe(true);
    expect(revRes.paused).toBe(true);

    // Non-HTML response ignores meta text
    const jsonRes = await checkSiteReachable('https://example.com/data.json', {
      forceRefresh: true,
      fetchFn: async () =>
        new Response('<meta name="pomegranate-state" content="paused">', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });
    expect(jsonRes.reachable).toBe(true);
    expect(jsonRes.paused).toBe(false);
  });

  it('registers /api/hosting-pause/install before /api/hosting-pause and calls sharedGitMutex directly', () => {
    const astroCfg = fs.readFileSync(path.resolve(process.cwd(), 'astro.config.mjs'), 'utf-8');
    expect(astroCfg).not.toContain('sharedGitMutex.run');
    const installIdx = astroCfg.indexOf("registerApi('/api/hosting-pause/install'");
    const pauseIdx = astroCfg.indexOf("registerApi('/api/hosting-pause',");
    expect(installIdx).toBeGreaterThan(-1);
    expect(pauseIdx).toBeGreaterThan(-1);
    expect(installIdx).toBeLessThan(pauseIdx);
  });
});
