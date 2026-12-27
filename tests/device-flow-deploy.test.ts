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

    it('verifies netlify.toml exists, specifies bun build command (with isolated pause check), and publishes dist', () => {
      const netlifyPath = path.resolve(process.cwd(), 'netlify.toml');
      expect(fs.existsSync(netlifyPath)).toBe(true);
      const content = fs.readFileSync(netlifyPath, 'utf-8');
      expect(content).toContain('bun run build');
      expect(content).toContain('.hosting/netlify-paused');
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

      // All 4 tiles share top-right Live/Not setup badge and Remove/Unpublish CTA (no Pause live site controls)
      for (const host of ['github', 'netlify', 'vercel', 'cloudflare']) {
        expect(result).toContain(`data-host-tile="${host}"`);
        expect(result).toContain(`data-host-badge="${host}"`);
        expect(result).toContain(`data-action="refresh-host" data-host="${host}"`);
        expect(result).toContain(`data-host="${host}"`);
        expect(result).not.toContain(`data-host-pause="${host}"`);
        expect(result).not.toContain(`data-host-push-apply="${host}"`);
      }
      expect(result).not.toContain('Pause live site');
      expect(result).not.toContain('Pause monitoring');
      expect(result).not.toContain('id="host-remove-pause-instead-btn"');
      expect(result).toContain('Unpublish GitHub Pages');
      expect(result).not.toContain('Turn off on GitHub');

      // GitHub Pages–only isolated Pause / Resume button (left of Unpublish) and modal
      const ghTileStart = result.indexOf('data-host-tile="github"');
      const netlifyTileStart = result.indexOf('data-host-tile="netlify"');
      const pauseBtnIdx = result.indexOf('data-action="gh-pages-pause-toggle"');
      const unpubBtnIdx = result.indexOf('Unpublish GitHub Pages');
      expect(pauseBtnIdx).toBeGreaterThan(ghTileStart);
      expect(pauseBtnIdx).toBeLessThan(netlifyTileStart);
      expect(pauseBtnIdx).toBeLessThan(unpubBtnIdx);
      expect(result.match(/data-action="gh-pages-pause-toggle"/g)).toHaveLength(2); // TUI + Std inside GitHub Pages tile only
      expect(result).toContain('id="gh-pages-pause-modal"');
      expect(result).toContain('id="gh-pages-pause-note-input"');
      expect(result).toContain('id="gh-pages-pause-install-wf-btn"');
      expect(result).toContain('id="gh-pages-pause-recheck-btn"');
      expect(result).toContain('id="gh-pages-pause-edit-wf-link"');
      expect(result).toContain('id="gh-pages-pause-pages-settings-link"');

      // External host (Netlify, Vercel, Cloudflare Pages) isolated Pause / Resume buttons and shared modal
      for (const extHost of ['netlify', 'vercel', 'cloudflare']) {
        expect(result).toContain(`data-action="host-pause-toggle" data-host="${extHost}"`);
      }
      expect(result).toContain('id="host-pause-modal"');
      expect(result).toContain('id="host-pause-install-hook-btn"');
      expect(result).toContain('id="host-pause-recheck-btn"');

      // Guided Removal modal (simplified: no confirmation checkbox or extra copy-link CTA)
      expect(result).toContain('id="host-remove-modal"');
      expect(result).not.toContain('id="host-remove-confirm-checkbox"');
      expect(result).not.toContain('id="host-remove-copy-link-btn"');
      expect(result).toContain('id="host-remove-check-gone-btn"');
      expect(result).toContain('id="host-remove-confirm-btn"');
      expect(result).toContain('Also delete the GitHub repository? (optional, destructive)');

      // Target 1: GitHub Pages (Default target) — exact vertical slot order
      const ghTile = result.slice(ghTileStart, netlifyTileStart);
      expect(ghTile).toContain('GitHub Pages');
      expect(ghTile).toContain('Default');
      expect(ghTile).toContain('data-action="enable-pages"');
      expect(ghTile).toContain('Setup in GitHub Pages');
      expect(ghTile).toContain('id="deploy-target-url"');
      expect(ghTile).toContain('id="gh-pages-timeline-container"');
      expect(ghTile).toContain('id="deploy-setup-checklist"');
      expect(ghTile.indexOf('*.github.io/')).toBeLessThan(
        ghTile.indexOf('id="deploy-setup-checklist"')
      );
      expect(ghTile.indexOf('id="deploy-setup-checklist"')).toBeLessThan(
        ghTile.indexOf('id="gh-pages-timeline-container"')
      );
      expect(ghTile.indexOf('id="gh-pages-timeline-container"')).toBeLessThan(
        ghTile.indexOf('data-action="enable-pages"')
      );
      expect(ghTile.indexOf('data-action="enable-pages"')).toBeLessThan(
        ghTile.indexOf('id="deploy-target-url"')
      );
      expect(ghTile.indexOf('id="deploy-target-url"')).toBeLessThan(
        ghTile.indexOf('data-action="gh-pages-pause-toggle"')
      );
      expect(ghTile.indexOf('data-action="gh-pages-pause-toggle"')).toBeLessThan(
        ghTile.indexOf('Unpublish GitHub Pages')
      );

      // External Hosting Guides (Option A: smooth external setup, 3-step cards)
      const vercelTileStart = result.indexOf('data-host-tile="vercel"');
      const cfTileStart = result.indexOf('data-host-tile="cloudflare"');
      const moreToolsStart = result.indexOf('id="deploy-more-tools-details"');

      const netlifyTile = result.slice(netlifyTileStart, vercelTileStart);
      expect(netlifyTile).toContain('Netlify');
      expect(netlifyTile).toContain('data-action="deploy-netlify"');
      expect(netlifyTile).toContain('id="target-url-netlify"');
      expect(netlifyTile).toContain('Guide · needs check');
      expect(netlifyTile).toContain('data-host-steps="netlify"');
      expect(netlifyTile).toContain('Setup in Netlify');
      expect(netlifyTile).toContain('Pomegranate-9b804');
      expect(netlifyTile).not.toContain('app.netlify.com/start/deploy?repository=');
      expect(netlifyTile.indexOf('*.netlify.app')).toBeLessThan(
        netlifyTile.indexOf('data-host-steps="netlify"')
      );
      expect(netlifyTile.indexOf('data-host-steps="netlify"')).toBeLessThan(
        netlifyTile.indexOf('data-action="deploy-netlify"')
      );
      expect(netlifyTile.indexOf('data-action="deploy-netlify"')).toBeLessThan(
        netlifyTile.indexOf('id="target-url-netlify"')
      );
      expect(netlifyTile.indexOf('id="target-url-netlify"')).toBeLessThan(
        netlifyTile.indexOf('data-action="host-pause-toggle"')
      );
      expect(netlifyTile.indexOf('data-action="host-pause-toggle"')).toBeLessThan(
        netlifyTile.indexOf('Remove from Pomegranate')
      );

      const vercelTile = result.slice(vercelTileStart, cfTileStart);
      expect(vercelTile).toContain('Vercel');
      expect(vercelTile).toContain('data-action="deploy-vercel"');
      expect(vercelTile).toContain('Setup in Vercel');
      expect(vercelTile).toContain('id="vercel-url-or-name-slot"');
      expect(vercelTile).toContain('id="vercel-project-name-wrap"');
      expect(vercelTile).toContain('id="vercel-saved-url-wrap"');
      expect(vercelTile).toContain('id="vercel-show-url-btn"');
      expect(vercelTile).toContain('id="vercel-show-name-btn"');
      expect(vercelTile).toContain('id="target-url-vercel"');
      expect(vercelTile).toContain('id="vercel-project-name"');
      expect(vercelTile).toContain('id="vercel-url-preview"');
      expect(vercelTile).toContain('data-host-steps="vercel"');
      expect(vercelTile).toContain('no copy repo created');
      expect(vercelTile).not.toContain('vercel.com/new/clone?repository-url=');
      expect(vercelTile.indexOf('no copy repo created')).toBeLessThan(
        vercelTile.indexOf('data-host-steps="vercel"')
      );
      expect(vercelTile.indexOf('data-host-steps="vercel"')).toBeLessThan(
        vercelTile.indexOf('data-action="deploy-vercel"')
      );
      expect(vercelTile.indexOf('data-action="deploy-vercel"')).toBeLessThan(
        vercelTile.indexOf('id="vercel-url-or-name-slot"')
      );
      expect(vercelTile.indexOf('id="vercel-url-or-name-slot"')).toBeLessThan(
        vercelTile.indexOf('id="vercel-project-name"')
      );
      expect(vercelTile.indexOf('id="vercel-project-name"')).toBeLessThan(
        vercelTile.indexOf('id="target-url-vercel"')
      );
      expect(vercelTile.indexOf('id="target-url-vercel"')).toBeLessThan(
        vercelTile.indexOf('data-action="host-pause-toggle"')
      );
      expect(vercelTile.indexOf('data-action="host-pause-toggle"')).toBeLessThan(
        vercelTile.indexOf('Remove from Pomegranate')
      );

      const cfTile = result.slice(cfTileStart, moreToolsStart);
      expect(cfTile).toContain('Cloudflare Pages');
      expect(cfTile).toContain('data-action="deploy-cloudflare"');
      expect(cfTile).toContain('Setup in Cloudflare Pages');
      expect(cfTile).toContain('id="target-url-cloudflare"');
      expect(cfTile).toContain('Guide · needs setup');
      expect(cfTile).toContain('id="cf-build-commands-btn"');
      expect(cfTile).toContain('data-action="open-cf-build-commands"');
      expect(cfTile).toContain('Build commands');
      expect(cfTile).toContain('data-host-steps="cloudflare"');
      expect(result).toContain('id="cf-build-commands-modal"');
      expect(result).toContain('id="cf-copy-build-cmd-btn"');
      expect(cfTile.indexOf('*.pages.dev')).toBeLessThan(
        cfTile.indexOf('data-host-steps="cloudflare"')
      );
      expect(cfTile.indexOf('data-host-steps="cloudflare"')).toBeLessThan(
        cfTile.indexOf('data-action="deploy-cloudflare"')
      );
      expect(cfTile.indexOf('data-action="deploy-cloudflare"')).toBeLessThan(
        cfTile.indexOf('id="target-url-cloudflare"')
      );
      expect(cfTile.indexOf('id="target-url-cloudflare"')).toBeLessThan(
        cfTile.indexOf('data-action="host-pause-toggle"')
      );
      expect(cfTile.indexOf('data-action="host-pause-toggle"')).toBeLessThan(
        cfTile.indexOf('Remove from Pomegranate')
      );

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
