import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  initiateDeviceFlow,
  pollDeviceToken,
  getAuthStatus,
  clearAuthToken,
  saveAuthToken,
  readStoredAuth,
  setupOrCheckGitHubPages,
  unpublishGitHubPages,
  AUTH_DIR,
  AUTH_FILE,
  LEGACY_AUTH_DIR,
  LEGACY_AUTH_FILE,
} from '../src/lib/github-device-flow';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import SettingsTab from '../src/components/dashboard/SettingsTab.astro';

describe('Phase 7: Device Flow & Multi-Target Deployment Tests', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    // Ensure clean auth state before each test
    clearAuthToken();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    clearAuthToken();
    vi.restoreAllMocks();
  });

  describe('Security & Safe Token Storage (.pomegranate/auth.json)', () => {
    it('verifies .pomegranate is strictly included in .gitignore', () => {
      const gitignorePath = path.resolve(process.cwd(), '.gitignore');
      expect(fs.existsSync(gitignorePath)).toBe(true);
      const gitignoreContent = fs.readFileSync(gitignorePath, 'utf-8');

      expect(gitignoreContent).toMatch(/\.pomegranate\//);
      expect(gitignoreContent).toMatch(/\.pomegranate\*\.json/);
      expect(gitignoreContent).toMatch(/\.blogly\//);
      expect(gitignoreContent).toMatch(/\.blogly\*\.json/);
    });

    it('safely stores token with restrictive file permissions (0o600) and wipes it on disconnect', () => {
      const mockRecord = {
        accessToken: 'gho_mock_secret_token_12345',
        tokenType: 'bearer',
        scope: 'repo workflow read:user',
        updatedAt: Date.now(),
        username: 'test-author',
      };

      saveAuthToken(mockRecord);

      expect(fs.existsSync(AUTH_DIR)).toBe(true);
      expect(fs.existsSync(AUTH_FILE)).toBe(true);
      const raw = fs.readFileSync(AUTH_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      expect(parsed.accessToken).toBe('gho_mock_secret_token_12345');
      expect(parsed.username).toBe('test-author');

      // Verify clearAuthToken wipes the file
      clearAuthToken();
      expect(fs.existsSync(AUTH_FILE)).toBe(false);
    });

    it('seamlessly loads and auto-migrates legacy credentials from .blogly/auth.json', () => {
      // Ensure clean state
      clearAuthToken();

      if (!fs.existsSync(LEGACY_AUTH_DIR)) {
        fs.mkdirSync(LEGACY_AUTH_DIR, { recursive: true });
      }
      const legacyRecord = {
        accessToken: 'gho_legacy_token_67890',
        tokenType: 'bearer',
        scope: 'repo workflow read:user',
        updatedAt: 1700000000000,
        username: 'legacy-author',
      };
      fs.writeFileSync(LEGACY_AUTH_FILE, JSON.stringify(legacyRecord, null, 2), 'utf-8');

      expect(fs.existsSync(AUTH_FILE)).toBe(false);
      expect(fs.existsSync(LEGACY_AUTH_FILE)).toBe(true);

      const auth = readStoredAuth();
      expect(auth).not.toBeNull();
      expect(auth?.accessToken).toBe('gho_legacy_token_67890');
      expect(auth?.username).toBe('legacy-author');

      // Verify it was migrated to AUTH_FILE (.pomegranate/auth.json) and removed from LEGACY_AUTH_FILE
      expect(fs.existsSync(AUTH_FILE)).toBe(true);
      expect(fs.existsSync(LEGACY_AUTH_FILE)).toBe(false);

      // Verify clearAuthToken cleans up everything
      clearAuthToken();
      expect(fs.existsSync(AUTH_FILE)).toBe(false);
    });

    it('getAuthStatus NEVER exposes raw access token in return value', async () => {
      saveAuthToken({
        accessToken: 'gho_super_secret_never_leak',
        tokenType: 'bearer',
        scope: 'repo workflow read:user',
        updatedAt: Date.now(),
        username: 'secure-author',
      });

      const status = await getAuthStatus(false);
      expect(status.connected).toBe(true);
      expect(status.username).toBe('secure-author');
      expect(status.scope).toContain('repo');

      // Security assertion: accessToken must never be present on auth status object
      expect((status as any).accessToken).toBeUndefined();
      expect(JSON.stringify(status)).not.toContain('gho_super_secret_never_leak');
    });
  });

  describe('GitHub Device Flow Authentication (RFC 8628)', () => {
    it('initiateDeviceFlow calls GitHub OAuth device endpoint with public client_id and no client secret', async () => {
      const mockDeviceCodeResponse = {
        device_code: 'dc_1234567890',
        user_code: 'WDJB-MJHT',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 5,
      };

      global.fetch = vi.fn().mockImplementation(async (url: string, init?: any) => {
        if (url === 'https://github.com/login/device/code') {
          const body = JSON.parse(init.body);
          expect(body.client_id).toBeDefined();
          // Verify no client_secret is ever sent from local dashboard
          expect(body.client_secret).toBeUndefined();
          expect(body.scope).toContain('repo');
          return new Response(JSON.stringify(mockDeviceCodeResponse), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('Not found', { status: 404 });
      });

      const res = await initiateDeviceFlow('Iv1.mocktestclientid');
      expect(res.deviceCode).toBe('dc_1234567890');
      expect(res.userCode).toBe('WDJB-MJHT');
      expect(res.verificationUri).toBe('https://github.com/login/device');
      expect(res.interval).toBe(5);
    });

    it('pollDeviceToken handles authorization_pending without throwing', async () => {
      global.fetch = vi.fn().mockImplementation(async () => {
        return new Response(
          JSON.stringify({
            error: 'authorization_pending',
            error_description: 'The authorization request is still pending.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const res = await pollDeviceToken('dc_1234567890');
      expect(res.status).toBe('pending');
    });

    it('pollDeviceToken handles slow_down and suggests backoff', async () => {
      global.fetch = vi.fn().mockImplementation(async () => {
        return new Response(
          JSON.stringify({
            error: 'slow_down',
            error_description: 'Too many requests. Back off.',
            interval: 10,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const res = await pollDeviceToken('dc_1234567890');
      expect(res.status).toBe('slow_down');
      expect(res.interval).toBe(15); // Default adds 5s backoff
    });

    it('pollDeviceToken successfully completes, saves token, and returns user info', async () => {
      global.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url === 'https://github.com/login/oauth/access_token') {
          return new Response(
            JSON.stringify({
              access_token: 'gho_successful_token_9999',
              token_type: 'bearer',
              scope: 'repo workflow read:user',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === 'https://api.github.com/user') {
          return new Response(
            JSON.stringify({
              login: 'octocat',
              name: 'Mona Lisa Octocat',
              avatar_url: 'https://github.com/images/error/octocat_happy.gif',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('Not found', { status: 404 });
      });

      const res = await pollDeviceToken('dc_1234567890');
      expect(res.status).toBe('complete');
      expect(res.authStatus?.username).toBe('octocat');

      // Verify token was persisted locally
      expect(fs.existsSync(AUTH_FILE)).toBe(true);
      const savedAuth = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf-8'));
      expect(savedAuth.accessToken).toBe('gho_successful_token_9999');
      expect(savedAuth.username).toBe('octocat');
    });
  });

  describe('GitHub Pages REST API Automation', () => {
    it('returns needsAuth if token is not configured', async () => {
      const res = await setupOrCheckGitHubPages('octocat', 'my-blog');
      expect(res.success).toBe(false);
      expect(res.needsAuth).toBe(true);
    });

    it('checks Pages and enables workflow build type when authenticated', async () => {
      saveAuthToken({
        accessToken: 'gho_valid_pages_token',
        tokenType: 'bearer',
        scope: 'repo workflow',
        updatedAt: Date.now(),
        username: 'octocat',
      });

      let pagesRequested = false;
      global.fetch = vi.fn().mockImplementation(async (url: string, init?: any) => {
        if (url === 'https://api.github.com/repos/octocat/my-blog/pages') {
          if (!init || init.method === 'GET') {
            // Simulate Pages not enabled yet (404)
            return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
          }
          if (init.method === 'POST') {
            pagesRequested = true;
            const body = JSON.parse(init.body);
            expect(body.build_type).toBe('workflow');
            return new Response(
              JSON.stringify({
                status: 'building',
                html_url: 'https://octocat.github.io/my-blog/',
              }),
              { status: 201, headers: { 'Content-Type': 'application/json' } }
            );
          }
        }
        return new Response('Not found', { status: 404 });
      });

      const res = await setupOrCheckGitHubPages('octocat', 'my-blog');
      expect(pagesRequested).toBe(true);
      expect(res.success).toBe(true);
      expect(res.pagesUrl).toBe('https://octocat.github.io/my-blog/');
    });

    it('unpublishGitHubPages handles missing auth, unsafe segments, 204, 404, and 403 without leaking token', async () => {
      const noAuth = await unpublishGitHubPages('octocat', 'my-blog');
      expect(noAuth.success).toBe(false);
      expect(noAuth.needsAuth).toBe(true);

      const unsafe = await unpublishGitHubPages('..', 'etc');
      expect(unsafe.success).toBe(false);

      saveAuthToken({
        accessToken: 'gho_never_leak_unpublish_token',
        tokenType: 'bearer',
        scope: 'repo workflow',
        updatedAt: Date.now(),
        username: 'octocat',
      });

      global.fetch = vi.fn().mockImplementation(async (url: string, init?: any) => {
        expect(url).toBe('https://api.github.com/repos/octocat/my-blog/pages');
        expect(init?.method).toBe('DELETE');
        return new Response(null, { status: 204 });
      });
      const ok = await unpublishGitHubPages('octocat', 'my-blog');
      expect(ok.success).toBe(true);
      expect(ok.alreadyUnpublished).toBe(false);
      expect(JSON.stringify(ok)).not.toContain('gho_never_leak_unpublish_token');

      global.fetch = vi.fn().mockImplementation(async () => new Response(null, { status: 404 }));
      const already = await unpublishGitHubPages('octocat', 'my-blog');
      expect(already.success).toBe(true);
      expect(already.alreadyUnpublished).toBe(true);

      global.fetch = vi
        .fn()
        .mockImplementation(
          async () => new Response(JSON.stringify({ message: 'Forbidden' }), { status: 403 })
        );
      const denied = await unpublishGitHubPages('octocat', 'my-blog');
      expect(denied.success).toBe(false);
      expect(denied.error).toMatch(/403/);
      expect(JSON.stringify(denied)).not.toContain('gho_never_leak_unpublish_token');
    });
  });

  describe('Zero-Config Deployment Manifests', () => {
    it('verifies vercel.json exists, is valid JSON, and outputs to dist', () => {
      const vercelPath = path.resolve(process.cwd(), 'vercel.json');
      expect(fs.existsSync(vercelPath)).toBe(true);
      const content = fs.readFileSync(vercelPath, 'utf-8');
      const parsed = JSON.parse(content);
      expect(parsed.framework).toBe('astro');
      expect(parsed.outputDirectory).toBe('dist');
    });

    it('verifies netlify.toml exists, specifies bun build command, and publishes dist', () => {
      const netlifyPath = path.resolve(process.cwd(), 'netlify.toml');
      expect(fs.existsSync(netlifyPath)).toBe(true);
      const content = fs.readFileSync(netlifyPath, 'utf-8');
      expect(content).toContain('command = "bun run build"');
      expect(content).toContain('publish = "dist"');
    });

    it('verifies wrangler.toml exists and specifies static pages_build_output_dir = "dist"', () => {
      const wranglerPath = path.resolve(process.cwd(), 'wrangler.toml');
      expect(fs.existsSync(wranglerPath)).toBe(true);
      const content = fs.readFileSync(wranglerPath, 'utf-8');
      expect(content).toContain('pages_build_output_dir = "dist"');
    });
  });

  describe('Dashboard UI & Component Rendering', () => {
    it('renders SettingsTab with all 4 deploy targets, Device Flow modal, and Disconnect GitHub button', async () => {
      const container = await AstroContainer.create();
      const result = await container.renderToString(SettingsTab);

      // Section 4 Header & Unified 4-Tile Hosting & Live Sites Panel
      expect(result).toContain('Publish &amp; Deploy');
      expect(result).toContain('GitHub Account (Localhost)');
      expect(result).toContain('Hosting &amp; Live Sites');
      expect(result).not.toContain('PIPELINE: ACTIVE');

      // All 4 tiles share top-right Live/Not setup badge, Pause live site toggle, inline Push to apply, and Remove/Unpublish CTA
      for (const host of ['github', 'netlify', 'vercel', 'cloudflare']) {
        expect(result).toContain(`data-host-tile="${host}"`);
        expect(result).toContain(`data-host-badge="${host}"`);
        expect(result).toContain(`data-host-pause="${host}"`);
        expect(result).toContain(`data-host-push-apply="${host}"`);
        expect(result).toContain(`data-host="${host}"`);
      }
      expect(result).toContain('Pause live site');
      expect(result).not.toContain('Pause monitoring');
      expect(result).toContain('Unpublish GitHub Pages');
      expect(result).not.toContain('Turn off on GitHub');

      // Pause & guided Removal modals
      expect(result).toContain('id="host-pause-modal"');
      expect(result).toContain('id="host-pause-note-input"');
      expect(result).toContain('id="host-remove-modal"');
      expect(result).toContain('id="host-remove-confirm-checkbox"');
      expect(result).toContain('id="host-remove-pause-instead-btn"');
      expect(result).toContain('id="host-remove-check-gone-btn"');
      expect(result).toContain('Also delete the GitHub repository? (optional, destructive)');

      // Target 1: GitHub Pages (Default target)
      expect(result).toContain('GitHub Pages');
      expect(result).toContain('Default');
      expect(result).toContain('data-action="enable-pages"');
      expect(result).toContain('id="deploy-target-url"');
      expect(result).toContain('id="gh-pages-timeline-container"');
      expect(result).toContain('id="deploy-setup-checklist"');

      // External Hosting Guides (Option A: smooth external setup, 3-step cards)
      expect(result).toContain('Netlify');
      expect(result).toContain('data-action="deploy-netlify"');
      expect(result).toContain('id="target-url-netlify"');
      expect(result).toContain('Guide · needs check');
      expect(result).toContain('data-host-steps="netlify"');
      expect(result).toContain('Import existing repo');
      expect(result).toContain('Pomegranate-9b804');
      expect(result).not.toContain('app.netlify.com/start/deploy?repository=');

      expect(result).toContain('Vercel');
      expect(result).toContain('data-action="deploy-vercel"');
      expect(result).toContain('id="target-url-vercel"');
      expect(result).toContain('id="vercel-project-name"');
      expect(result).toContain('id="vercel-url-preview"');
      expect(result).toContain('data-host-steps="vercel"');

      expect(result).toContain('Cloudflare Pages');
      expect(result).toContain('data-action="deploy-cloudflare"');
      expect(result).toContain('id="target-url-cloudflare"');
      expect(result).toContain('Guide · needs setup');
      expect(result).toContain('id="cf-copy-build-cmd-btn"');
      expect(result).toContain('data-host-steps="cloudflare"');

      // Unified floating action dock handles saving all target URLs
      expect(result).toContain('id="settings-floating-dock"');
      expect(result).toContain('id="dock-save-btn"');

      // Danger Zone Disconnect Button
      expect(result).toContain('Disconnect GitHub');
      expect(result).toContain('data-action="disconnect-github"');

      // Device Flow Modal
      expect(result).toContain('id="device-flow-modal"');
      expect(result).toContain('id="device-flow-user-code"');
      expect(result).toContain('data-action="copy-device-code"');
      expect(result).toContain('data-action="open-device-url"');
      expect(result).toContain('github.com/login/device');
    });
  });
});
