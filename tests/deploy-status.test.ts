import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import {
  BLOCK_FILE_BYTES,
  WARN_FILE_BYTES,
  checkExternalDeploySignals,
  checkLiveDeployStatus,
  checkNetlifySiteLink,
  checkSiteReachable,
  clearDeployStatusCaches,
  computePrePushWarnings,
  discardUncommittedFile,
  discoverExternalDeploymentUrls,
  getGitDiffForFile,
  getRevertEligibility,
  getUnifiedDeployStatus,
  isPlaceholderUrl,
  isSafePublicHttpUrl,
  resolveCanonicalGitHubRepo,
  resolveLiveSiteUrl,
  resolveRootHostSiteUrl,
  resolveSafeRepoFile,
  sanitizeProviderUrl,
  type ChangedEntry,
} from '../src/lib/deploy-status';
import { isForkRemote } from '../src/lib/codespaces-git';
import { isClientIdConfigured, initiateDeviceFlow } from '../src/lib/github-device-flow';

const tempDirs: string[] = [];

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-deploy-status-'));
  tempDirs.push(dir);
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Author One',
    GIT_AUTHOR_EMAIL: 'author@example.com',
    GIT_COMMITTER_NAME: 'Author One',
    GIT_COMMITTER_EMAIL: 'author@example.com',
  };
  const g = (cmd: string, cwd = dir) =>
    execSync(`git ${cmd}`, {
      cwd,
      env,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();

  const bare = path.join(dir, 'origin.git');
  const work = path.join(dir, 'work');
  fs.mkdirSync(bare);
  fs.mkdirSync(work);
  g('init --bare -b master', bare);
  g(`clone -q --no-hardlinks "${bare}" "${work}"`, dir);
  g('config --local user.name "Author One"', work);
  g('config --local user.email "author@example.com"', work);
  g('config --local core.fsmonitor false', work);
  g('config --local pull.rebase false', work);

  fs.mkdirSync(path.join(work, 'Blogs', 'standalone'), { recursive: true });
  fs.writeFileSync(
    path.join(work, 'Blogs', 'standalone', 'first-post.md'),
    '---\ntitle: "First Post"\ndraft: false\n---\n\nHello world\n',
    'utf-8'
  );
  fs.writeFileSync(path.join(work, '.gitignore'), '.pomegranate/\n.trash/\n', 'utf-8');
  g('add -A', work);
  g('commit -q -m "initial post"', work);
  g('push -q -u origin master', work);

  return { dir, bare, work, g, env };
}

afterEach(() => {
  clearDeployStatusCaches();
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

describe('deploy-status helpers', () => {
  it('isForkRemote compares strictly against canonical upstream (no hard-coded glyph.sh alias)', () => {
    expect(isForkRemote('https://github.com/harishkannanjs/Pomegranate.git')).toBe(false);
    expect(isForkRemote('https://github.com/harishkannanjs/glyph.sh.git')).toBe(true);
    expect(isForkRemote('https://github.com/alice/Pomegranate.git')).toBe(true);
    expect(
      isForkRemote(
        'https://github.com/alice/Pomegranate.git',
        'https://github.com/alice/Pomegranate.git'
      )
    ).toBe(false);
  });

  it('resolveCanonicalGitHubRepo handles renamed repos, caching, rate limits, offline, and invalid responses', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-repo-cache-'));
    tempDirs.push(dir);

    let calls = 0;
    const renamedFetch = async () => {
      calls++;
      return new Response(
        JSON.stringify({
          full_name: 'harishkannanjs/Pomegranate',
          default_branch: 'master',
          has_pages: true,
        }),
        { status: 200 }
      );
    };

    const first = await resolveCanonicalGitHubRepo('harishkannanjs', 'glyph.sh', {
      cwd: dir,
      fetchFn: renamedFetch as any,
      now: 1000,
    });
    expect(first.fullName).toBe('harishkannanjs/Pomegranate');
    expect(first.owner).toBe('harishkannanjs');
    expect(first.repo).toBe('Pomegranate');
    expect(first.renamed).toBe(true);
    expect(first.canonicalRemoteUrl).toBe('https://github.com/harishkannanjs/Pomegranate.git');
    expect(first.defaultBranch).toBe('master');
    expect(first.hasPages).toBe(true);
    expect(first.fromCache).toBe(false);
    expect(calls).toBe(1);

    // Second call within 6h uses disk cache
    const cached = await resolveCanonicalGitHubRepo('harishkannanjs', 'glyph.sh', {
      cwd: dir,
      fetchFn: renamedFetch as any,
      now: 2000,
    });
    expect(cached.fromCache).toBe(true);
    expect(cached.renamed).toBe(true);
    expect(calls).toBe(1);

    // Rate limit (403) falls back silently to local remote
    const limited = await resolveCanonicalGitHubRepo('alice', 'old-name', {
      cwd: dir,
      fetchFn: (async () => new Response('rate limit', { status: 403 })) as any,
      forceRefresh: true,
    });
    expect(limited.fullName).toBe('alice/old-name');
    expect(limited.renamed).toBe(false);

    // Offline / network throw falls back silently
    const offline = await resolveCanonicalGitHubRepo('alice', 'old-name', {
      cwd: dir,
      fetchFn: (async () => {
        throw new Error('ENOTFOUND');
      }) as any,
      forceRefresh: true,
    });
    expect(offline.fullName).toBe('alice/old-name');
    expect(offline.renamed).toBe(false);

    // Unsafe segment rejected before fetch
    const unsafe = await resolveCanonicalGitHubRepo('..', 'etc', {
      cwd: dir,
      fetchFn: (async () => {
        throw new Error('should not call fetch');
      }) as any,
    });
    expect(unsafe.renamed).toBe(false);
  });

  it('uses canonical owner/repo for fork whose upstream was renamed and builds canonical URLs', async () => {
    const { work, g } = makeTempRepo();
    g('remote set-url origin https://github.com/harishkannanjs/glyph.sh.git', work);

    const status = await getUnifiedDeployStatus({
      cwd: work,
      env: {},
      fetchFn: (async (url: string) => {
        if (url.includes('/harishkannanjs/glyph.sh')) {
          return new Response(
            JSON.stringify({
              full_name: 'harishkannanjs/Pomegranate',
              default_branch: 'master',
              has_pages: true,
            }),
            { status: 200 }
          );
        }
        return new Response('not found', { status: 404 });
      }) as any,
      forceRefreshRepo: true,
    });

    expect(status.owner).toBe('harishkannanjs');
    expect(status.repo).toBe('Pomegranate');
    expect(status.isFork).toBe(false);
    expect(status.repoRenamed).toBe(true);
    expect(status.localRemoteSlug).toBe('harishkannanjs/glyph.sh');
    expect(status.renameCommand).toBe(
      'git remote set-url origin https://github.com/harishkannanjs/Pomegranate.git'
    );
    expect(status.pagesUrl).toBe('https://harishkannanjs.github.io/Pomegranate/');
    expect(status.repoUrl).toBe('https://github.com/harishkannanjs/Pomegranate');
    expect(status.workflowUrl).toBe(
      'https://github.com/harishkannanjs/Pomegranate/actions/workflows/deploy.yml'
    );

    // Fork whose upstream was renamed
    g('remote set-url origin https://github.com/alice/my-blog.git', work);
    g('remote add upstream https://github.com/harishkannanjs/glyph.sh.git', work);
    const forkStatus = await getUnifiedDeployStatus({
      cwd: work,
      env: {},
      fetchFn: (async (url: string) => {
        if (url.includes('/alice/my-blog')) {
          return new Response(JSON.stringify({ full_name: 'alice/my-blog' }), { status: 200 });
        }
        if (url.includes('/harishkannanjs/glyph.sh')) {
          return new Response(JSON.stringify({ full_name: 'harishkannanjs/Pomegranate' }), {
            status: 200,
          });
        }
        return new Response('not found', { status: 404 });
      }) as any,
      forceRefreshRepo: true,
    });
    expect(forkStatus.isFork).toBe(true);
    expect(forkStatus.upstreamRenamed).toBe(true);
    expect(forkStatus.upstream).toBe('harishkannanjs/Pomegranate');
  });

  it('detects placeholder client ID and blocks default Device Flow start cleanly', async () => {
    expect(isClientIdConfigured({})).toBe(false);
    expect(isClientIdConfigured({ GITHUB_CLIENT_ID: 'Ov23li7vQ1bPomegranateApp' })).toBe(false);
    expect(isClientIdConfigured({ GITHUB_CLIENT_ID: 'Iv1.realclientid123' })).toBe(true);

    const prev = process.env.GITHUB_CLIENT_ID;
    delete process.env.GITHUB_CLIENT_ID;
    try {
      await expect(initiateDeviceFlow()).rejects.toThrow(/computer's Git login/i);
    } finally {
      if (prev !== undefined) process.env.GITHUB_CLIENT_ID = prev;
    }
  });

  it('resolves root-host site URLs from official platform env vars and ignores placeholders', () => {
    expect(isPlaceholderUrl('https://username.github.io/Pomegranate')).toBe(true);
    expect(isPlaceholderUrl('https://alice.github.io/blog')).toBe(false);

    expect(
      resolveRootHostSiteUrl(
        { URL: 'https://my-blog.netlify.app' },
        'https://username.github.io/Pomegranate'
      )
    ).toBe('https://my-blog.netlify.app');
    expect(
      resolveRootHostSiteUrl(
        {
          VERCEL_PROJECT_PRODUCTION_URL: 'my-blog.vercel.app',
          VERCEL_URL: 'preview-123.vercel.app',
        },
        ''
      )
    ).toBe('https://my-blog.vercel.app');
    expect(resolveRootHostSiteUrl({ VERCEL_URL: 'preview-123.vercel.app' }, '')).toBe(
      'https://preview-123.vercel.app'
    );
    expect(resolveRootHostSiteUrl({ CF_PAGES_URL: 'https://abc.my-blog.pages.dev' }, '')).toBe(
      'https://abc.my-blog.pages.dev'
    );
    expect(resolveRootHostSiteUrl({}, 'https://blog.example.org')).toBe('https://blog.example.org');
    expect(resolveRootHostSiteUrl({}, 'https://username.github.io/Pomegranate')).toBe(
      'https://example.github.io'
    );
    expect(
      resolveLiveSiteUrl({
        owner: 'alice',
        repo: 'my-blog',
        profileSiteUrl: 'https://username.github.io/Pomegranate',
      })
    ).toBe('https://alice.github.io/my-blog/');
  });

  it('blocks path traversal and protected dirs in resolveSafeRepoFile', () => {
    const root = os.tmpdir();
    expect(resolveSafeRepoFile(root, '../secret.txt')).toBeNull();
    expect(resolveSafeRepoFile(root, '.git/config')).toBeNull();
    expect(resolveSafeRepoFile(root, '.pomegranate/auth.json')).toBeNull();
    expect(resolveSafeRepoFile(root, '.trash/metadata.json')).toBeNull();
    expect(resolveSafeRepoFile(root, 'Blogs/standalone/hello.md')?.relPath).toBe(
      'Blogs/standalone/hello.md'
    );
  });

  it('computes pre-push warnings for drafts, large files, and secrets without echoing tokens', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-warn-'));
    tempDirs.push(dir);
    const fakeToken = 'ghp_1234567890abcdefghijklmnop';
    fs.writeFileSync(path.join(dir, 'note.md'), `token=${fakeToken}\n`, 'utf-8');

    const entries: ChangedEntry[] = [
      {
        path: 'Blogs/standalone/draft.md',
        title: 'Secret Draft',
        category: 'post',
        status: 'new',
        isDraft: true,
        isTracked: false,
        sizeBytes: 100,
      },
      {
        path: 'public/big.mp4',
        title: 'big.mp4',
        category: 'asset',
        status: 'new',
        isDraft: false,
        isTracked: false,
        sizeBytes: WARN_FILE_BYTES + 1,
      },
      {
        path: 'public/huge.bin',
        title: 'huge.bin',
        category: 'asset',
        status: 'new',
        isDraft: false,
        isTracked: false,
        sizeBytes: BLOCK_FILE_BYTES + 1,
      },
      {
        path: '.env.local',
        title: '.env.local',
        category: 'other',
        status: 'new',
        isDraft: false,
        isTracked: false,
        sizeBytes: 20,
      },
      {
        path: 'note.md',
        title: 'note.md',
        category: 'other',
        status: 'new',
        isDraft: false,
        isTracked: false,
        sizeBytes: 40,
      },
    ];

    const warnings = computePrePushWarnings(entries, dir);
    expect(warnings.some((w) => w.code === 'DRAFT_PUBLIC')).toBe(true);
    expect(warnings.some((w) => w.code === 'LARGE_FILE')).toBe(true);
    expect(warnings.some((w) => w.code === 'BLOCKED_FILE')).toBe(true);
    expect(warnings.some((w) => w.code === 'SECRET_FILE')).toBe(true);
    expect(warnings.some((w) => w.code === 'SECRET_CONTENT')).toBe(true);
    expect(JSON.stringify(warnings)).not.toContain(fakeToken);
  });

  it('rejects private/loopback/link-local URLs in SSRF guard', () => {
    expect(isSafePublicHttpUrl('https://alice.github.io/blog/')).toBe(true);
    expect(isSafePublicHttpUrl('http://localhost:4321')).toBe(false);
    expect(isSafePublicHttpUrl('http://127.0.0.1/admin')).toBe(false);
    expect(isSafePublicHttpUrl('http://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafePublicHttpUrl('http://10.0.0.1/')).toBe(false);
    expect(isSafePublicHttpUrl('http://192.168.1.1/')).toBe(false);
    expect(isSafePublicHttpUrl('file:///etc/passwd')).toBe(false);
    expect(isSafePublicHttpUrl('javascript:alert(1)')).toBe(false);
  });

  it('checks live GitHub Actions status truthfully and handles rate limit / failure', async () => {
    const okFetch = async () =>
      new Response(
        JSON.stringify({
          workflow_runs: [
            {
              status: 'completed',
              conclusion: 'success',
              html_url: 'https://github.com/alice/blog/actions/runs/1',
              updated_at: '2026-12-24T00:00:00Z',
              head_sha: 'abcdef1234567',
            },
          ],
        }),
        { status: 200 }
      );
    const live = await checkLiveDeployStatus({
      owner: 'alice',
      repo: 'blog',
      fetchFn: okFetch as any,
      forceRefresh: true,
    });
    expect(live.state).toBe('live');
    expect(live.pagesStatus).toBe('succeeded');
    expect(live.commitSha).toBe('abcdef1');

    const rateFetch = async () => new Response('rate limit', { status: 403 });
    const limited = await checkLiveDeployStatus({
      owner: 'alice',
      repo: 'blog',
      fetchFn: rateFetch as any,
      forceRefresh: true,
    });
    expect(limited.state).toBe('unavailable');
    expect(limited.summary).toMatch(/rate limit/i);

    const reach = await checkSiteReachable('https://alice.github.io/blog/', {
      fetchFn: (async () => new Response('', { status: 200 })) as any,
      forceRefresh: true,
    });
    expect(reach.reachable).toBe(true);

    const blocked = await checkSiteReachable('http://127.0.0.1:4321/', {
      forceRefresh: true,
    });
    expect(blocked.reachable).toBe(false);
  });

  it('checkSiteReachable adds cache buster, blocks private redirects, caps redirects, and surfaces CDN cache metadata', async () => {
    // 1. Sends cache-busting query param & manual redirect mode
    let requestedUrl = '';
    const okRes = await checkSiteReachable('https://alice.github.io/blog/', {
      now: 1234567,
      forceRefresh: true,
      fetchFn: (async (url: string, init?: RequestInit) => {
        requestedUrl = url;
        expect(init?.method).toBe('GET');
        expect(init?.redirect).toBe('manual');
        return new Response('<!doctype html><html><body>Hello</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }) as any,
    });
    expect(requestedUrl).toContain('_pm_check=1234567');
    expect(okRes.reachable).toBe(true);
    expect(okRes.status).toBe(200);

    // 2. Blocks redirect hop to loopback/private IP
    const ssrfRedirect = await checkSiteReachable('https://alice.github.io/blog/', {
      forceRefresh: true,
      fetchFn: (async () =>
        new Response('', {
          status: 302,
          headers: { Location: 'http://127.0.0.1:4321/settings' },
        })) as any,
    });
    expect(ssrfRedirect.reachable).toBe(false);
    expect(ssrfRedirect.reason).toMatch(/non-public/i);

    // 3. Caps redirects at 3 hops
    let hops = 0;
    const loopRedirect = await checkSiteReachable('https://alice.github.io/loop', {
      forceRefresh: true,
      fetchFn: (async () => {
        hops++;
        return new Response('', {
          status: 302,
          headers: { Location: `https://alice.github.io/hop-${hops}` },
        });
      }) as any,
    });
    expect(hops).toBe(4); // initial + 3 redirect hops
    expect(loopRedirect.reachable).toBe(false);

    // 4. Sends no-store/no-cache request headers and surfaces CDN cache metadata
    const cachedRes = await checkSiteReachable('https://alice.github.io/cached', {
      forceRefresh: true,
      fetchFn: (async (_url: string, init?: RequestInit) => {
        const hdrs = init?.headers as Record<string, string>;
        expect(hdrs['Cache-Control']).toBe('no-cache, no-store');
        expect(hdrs['Pragma']).toBe('no-cache');
        return new Response('<html><body>Hello</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html', Age: '95', 'X-Cache': 'HIT' },
        });
      }) as any,
    });
    expect(cachedRes.reachable).toBe(true);
    expect(cachedRes.cacheAgeSeconds).toBe(95);
    expect(cachedRes.cacheStatus).toBe('HIT');
  });
});

describe('deploy-status temp git repo flows', { timeout: 60000 }, () => {
  it('tracks human post titles, diffs, safe discard to .trash, and revert eligibility', async () => {
    const { work, g } = makeTempRepo();

    // Initially clean & only 1 initial commit (parentCount === 0 -> revert disallowed)
    const initStatus = await getUnifiedDeployStatus({ cwd: work, env: {} });
    expect(initStatus.isClean).toBe(true);
    expect(initStatus.revertEligibility.allowed).toBe(false);

    // Add a second pushed commit by Author One -> revert allowed
    fs.writeFileSync(
      path.join(work, 'Blogs', 'standalone', 'second-post.md'),
      '---\ntitle: "Second Post"\ndraft: false\n---\n\nBody\n',
      'utf-8'
    );
    g('add -A', work);
    g('commit -q -m "add second post"', work);
    g('push -q origin master', work);

    const pushedElig = await getRevertEligibility(work, 'master', 0);
    expect(pushedElig.allowed).toBe(true);
    expect(pushedElig.isPushed).toBe(true);

    // Dirty working tree still allows lossless soft-reset undo
    const dirtyElig = await getRevertEligibility(work, 'master', 2);
    expect(dirtyElig.allowed).toBe(true);
    expect(dirtyElig.isPushed).toBe(true);

    // Add an unpushed commit -> soft-reset undo still allowed
    fs.writeFileSync(
      path.join(work, 'Blogs', 'standalone', 'local-only.md'),
      '---\ntitle: "Local Only"\ndraft: true\n---\n\nDraft\n',
      'utf-8'
    );
    g('add -A', work);
    g('commit -q -m "unpushed local"', work);
    const unpushedElig = await getRevertEligibility(work, 'master', 0);
    expect(unpushedElig.allowed).toBe(true);
    expect(unpushedElig.isPushed).toBe(false);

    // Edit tracked file + create untracked draft
    const firstPath = 'Blogs/standalone/first-post.md';
    const newPath = 'Blogs/standalone/unsaved-draft.md';
    fs.writeFileSync(
      path.join(work, firstPath),
      '---\ntitle: "First Post"\ndraft: false\n---\n\nEdited line\n',
      'utf-8'
    );
    fs.writeFileSync(
      path.join(work, newPath),
      '---\ntitle: "Unsaved Draft"\ndraft: true\n---\n\nWork in progress\n',
      'utf-8'
    );

    const dirtyStatus = await getUnifiedDeployStatus({ cwd: work, env: {} });
    expect(dirtyStatus.changedCount).toBe(2);
    expect(dirtyStatus.changes.map((c) => c.title).sort()).toEqual(['First Post', 'Unsaved Draft']);
    expect(dirtyStatus.warnings.some((w) => w.code === 'DRAFT_PUBLIC')).toBe(true);

    // Diff redacts tokens and caps lines
    const diffRes = await getGitDiffForFile(work, firstPath);
    expect(diffRes.success).toBe(true);
    expect(diffRes.diff).toContain('Edited line');

    // Discard untracked draft -> moved to .trash/
    const discardNew = await discardUncommittedFile(work, newPath);
    expect(discardNew.success).toBe(true);
    expect(discardNew.backedUp).toBe(true);
    expect(fs.existsSync(path.join(work, newPath))).toBe(false);
    expect(fs.existsSync(path.join(work, '.trash', 'files'))).toBe(true);

    // Discard tracked edit -> backed up to .trash/ and restored to HEAD
    const discardEdit = await discardUncommittedFile(work, firstPath);
    expect(discardEdit.success).toBe(true);
    expect(discardEdit.backedUp).toBe(true);
    expect(fs.readFileSync(path.join(work, firstPath), 'utf-8')).toContain('Hello world');
  });
});

describe('external deploy signal tracking (zero-backend)', () => {
  it('sanitizeProviderUrl enforces https and strict per-provider host allowlists', () => {
    expect(sanitizeProviderUrl('vercel', 'https://vercel.com/team/proj/dpl123')).toBe(
      'https://vercel.com/team/proj/dpl123'
    );
    expect(sanitizeProviderUrl('vercel', 'https://my-app.vercel.app/')).toBe(
      'https://my-app.vercel.app/'
    );
    expect(sanitizeProviderUrl('vercel', 'https://evil.example.com/vercel')).toBeUndefined();
    expect(sanitizeProviderUrl('vercel', 'http://vercel.com/team/proj')).toBeUndefined();
    expect(sanitizeProviderUrl('netlify', 'https://my-site.netlify.app')).toBe(
      'https://my-site.netlify.app/'
    );
    expect(sanitizeProviderUrl('netlify', 'https://netlify.app.evil.com')).toBeUndefined();
    expect(sanitizeProviderUrl('cloudflare', 'https://my-blog.pages.dev')).toBe(
      'https://my-blog.pages.dev/'
    );
    expect(sanitizeProviderUrl('cloudflare', 'javascript:alert(1)')).toBeUndefined();
  });

  it('checkExternalDeploySignals parses Vercel duplicate statuses, Cloudflare Pages check-run URLs, forwards Bearer token, and caches', async () => {
    const calls: Array<{ url: string; auth?: string }> = [];
    const mockFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      calls.push({ url, auth });
      if (url.endsWith('/status')) {
        return new Response(
          JSON.stringify({
            statuses: [
              {
                context: 'Vercel',
                state: 'pending',
                description: 'Vercel is deploying your app',
                target_url: 'https://vercel.com/harish/pomegranate/old123',
                updated_at: '2026-12-26T11:36:00Z',
              },
              {
                context: 'Vercel',
                state: 'success',
                description: 'Deployment has completed',
                target_url: 'https://vercel.com/harish/pomegranate/new456',
                updated_at: '2026-12-26T11:37:36Z',
              },
              {
                context: 'Vercel – spoof',
                state: 'failure',
                description: 'Spoofed host test',
                target_url: 'https://evil.example.com/phish',
                updated_at: '2026-12-26T11:35:00Z',
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          check_runs: [
            {
              name: 'Cloudflare Pages',
              status: 'completed',
              conclusion: 'success',
              app: { slug: 'cloudflare-pages' },
              details_url: 'https://dash.cloudflare.com/abc/pages/view/my-blog',
              output: {
                title: 'Deployment complete',
                summary:
                  'Preview URL: https://my-blog-xyz.pages.dev/ and ignored https://evil.example.com',
              },
              completed_at: '2026-12-26T11:38:00Z',
            },
          ],
        }),
        { status: 200 }
      );
    };

    const res = await checkExternalDeploySignals({
      owner: 'harishkannanjs',
      repo: 'Pomegranate',
      ref: 'master',
      token: 'gho_testtoken123',
      fetchFn: mockFetch as any,
      now: 10_000,
    });

    expect(calls.length).toBe(2);
    expect(calls.every((c) => c.auth === 'Bearer gho_testtoken123')).toBe(true);
    expect(res.vercel).toMatchObject({
      state: 'success',
      summary: 'Deployment has completed',
      source: 'status',
      deploymentUrl: 'https://vercel.com/harish/pomegranate/new456',
      projectUrl: 'https://vercel.com/harish/pomegranate',
    });
    expect(res.cloudflare).toMatchObject({
      state: 'success',
      source: 'check_run',
      detectedLiveUrl: 'https://my-blog-xyz.pages.dev',
      deploymentUrl: 'https://dash.cloudflare.com/abc/pages/view/my-blog',
    });
    expect(res.netlify.state).toBe('none');

    // Second call within TTL uses cache
    const cached = await checkExternalDeploySignals({
      owner: 'harishkannanjs',
      repo: 'Pomegranate',
      ref: 'master',
      fetchFn: mockFetch as any,
      now: 20_000,
    });
    expect(calls.length).toBe(2);
    expect(cached.vercel.state).toBe('success');

    // Gracefully degrades on rate limit when force-refreshed
    const limited = await checkExternalDeploySignals({
      owner: 'harishkannanjs',
      repo: 'Pomegranate',
      ref: 'master',
      forceRefresh: true,
      fetchFn: (async () => new Response('rate limit', { status: 403 })) as any,
      now: 30_000,
    });
    expect(limited.vercel.state).toBe('unavailable');
    expect(limited.vercel.summary).toContain('rate limit');
  });

  it('discoverExternalDeploymentUrls extracts allowlisted live URLs from GitHub Deployments API, prefers Production, rejects spoofed hosts, and caches', async () => {
    const calls: string[] = [];
    const mockFetch = async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/deployments?')) {
        return new Response(
          JSON.stringify([
            {
              id: 101,
              environment: 'Preview',
              creator: { login: 'vercel[bot]' },
              updated_at: '2026-12-27T10:00:00Z',
            },
            {
              id: 102,
              environment: 'Production',
              creator: { login: 'vercel[bot]' },
              updated_at: '2026-12-26T10:00:00Z',
            },
            {
              id: 201,
              environment: 'Production',
              creator: { login: 'netlify[bot]' },
              updated_at: '2026-12-26T10:00:00Z',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/deployments/102/statuses')) {
        return new Response(
          JSON.stringify([
            {
              state: 'success',
              environment_url: 'https://pomegranate-eosin.vercel.app/',
              target_url: 'https://vercel.com/harish/pomegranate/abc',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/deployments/201/statuses')) {
        return new Response(
          JSON.stringify([
            {
              state: 'success',
              environment_url: 'https://evil.example.com/spoof',
              target_url: 'http://my-site.netlify.app/',
            },
          ]),
          { status: 200 }
        );
      }
      return new Response('[]', { status: 200 });
    };

    const res = await discoverExternalDeploymentUrls({
      owner: 'harishkannanjs',
      repo: 'Pomegranate',
      fetchFn: mockFetch as any,
      now: 100_000,
    });
    expect(res.vercel).toBe('https://pomegranate-eosin.vercel.app');
    expect(res.netlify).toBeUndefined();
    expect(calls.some((u) => u.includes('/deployments/102/statuses'))).toBe(true);
    expect(calls.some((u) => u.includes('/deployments/101/statuses'))).toBe(false);

    // Cached inside TTL
    const countBefore = calls.length;
    const cached = await discoverExternalDeploymentUrls({
      owner: 'harishkannanjs',
      repo: 'Pomegranate',
      fetchFn: mockFetch as any,
      now: 105_000,
    });
    expect(cached.vercel).toBe('https://pomegranate-eosin.vercel.app');
    expect(calls.length).toBe(countBefore);

    // Rate-limit gracefully degrades to {}
    const limited = await discoverExternalDeploymentUrls({
      owner: 'harishkannanjs',
      repo: 'Pomegranate',
      forceRefresh: true,
      fetchFn: (async () => new Response('rate limit', { status: 403 })) as any,
      now: 200_000,
    });
    expect(limited).toEqual({});
  });

  it('checkNetlifySiteLink matches repo_url, flags copy repos, and rejects non-.netlify.app hosts', async () => {
    let called = false;
    const guardRes = await checkNetlifySiteLink(
      'https://evil.example.com',
      'harishkannanjs',
      'Pomegranate',
      {
        fetchFn: (async () => {
          called = true;
          return new Response('{}', { status: 200 });
        }) as any,
      }
    );
    expect(guardRes).toBeNull();
    expect(called).toBe(false);

    const matchRes = await checkNetlifySiteLink(
      'https://pomegranate-tool2.netlify.app/',
      'harishkannanjs',
      'Pomegranate',
      {
        fetchFn: (async () =>
          new Response(
            JSON.stringify({
              repo_url: 'https://github.com/harishkannanjs/Pomegranate',
              ssl_url: 'https://pomegranate-tool2.netlify.app',
              published_deploy: { state: 'ready', commit_ref: '856d90f316013db3' },
            }),
            { status: 200 }
          )) as any,
        now: 1000,
      }
    );
    expect(matchRes).toMatchObject({
      linkedRepoUrl: 'https://github.com/harishkannanjs/Pomegranate',
      matchesRepo: true,
      publishedState: 'ready',
      commitRef: '856d90f',
    });

    const mismatchRes = await checkNetlifySiteLink(
      'https://copy-site.netlify.app/',
      'harishkannanjs',
      'Pomegranate',
      {
        fetchFn: (async () =>
          new Response(
            JSON.stringify({
              repo_url: 'https://github.com/harishkannanjs/Pomegranate-9b804',
              ssl_url: 'https://copy-site.netlify.app',
              published_deploy: { state: 'ready', commit_ref: 'abc1234567' },
            }),
            { status: 200 }
          )) as any,
        now: 2000,
      }
    );
    expect(mismatchRes).toMatchObject({
      linkedRepoUrl: 'https://github.com/harishkannanjs/Pomegranate-9b804',
      matchesRepo: false,
    });
  });
});
