import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import { markdownConfig } from './src/lib/markdown-config.ts';

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { exec as execCb, execSync } from 'node:child_process';
import yaml from 'js-yaml';

import { moveToTrash, purgeExpiredTrash, listTrash, deletePermanently, emptyAllTrash, readTrashContent } from './src/lib/trash.ts';
import { applyTagsToMarkdown } from './src/lib/batch.ts';
import { checkDevApiRequest, getCodespacesAllowedHost } from './src/lib/dev-host-guard.ts';
import { streamSiteExportZip } from './src/lib/export-zip.ts';
import {
  UPSTREAM_REPO,
  FALLBACK_RESUME_URL,
  buildGitHubRepoUrls,
  ensureForkAndAlign,
  getCurrentBranch,
  getGitRemotes,
  isForkRemote,
  isMergeInProgress,
  parseGitHubRemote,
  pushChangesInCodespaces,
  readPomegranateState,
  sanitizeGitOutput,
  sharedGitMutex,
  writePomegranateState,
} from './src/lib/codespaces-git.ts';
import {
  applyUpstreamUpdate,
  checkForUpdates,
  readLocalVersion,
} from './src/lib/update-check.ts';
import {
  checkExternalDeploySignals,
  checkLiveDeployStatus,
  checkNetlifySiteLink,
  checkSiteReachable,
  discardUncommittedFile,
  discoverExternalDeploymentUrls,
  getGitDiffForFile,
  getLastUndoneCommit,
  getLastUndoneCommitPath,
  getRevertEligibility,
  getUnifiedDeployStatus,
  resolveCanonicalGitHubRepo,
  resolveRootHostSiteUrl,
} from './src/lib/deploy-status.ts';
import {
  getGitHubPagesPauseStatus,
  installGitHubPagesPauseWorkflow,
  toggleGitHubPagesPause,
} from './src/lib/github-pages-pause.ts';
import {
  getAllHostPauseStatuses,
  installHostPauseHook,
  isPauseHost,
  toggleHostPause,
} from './src/lib/hosting-pause.ts';
import {
  patchAstroDataStore,
  patchAstroImmutableDataStore,
  patchAstroRouteCacheHook,
  patchViteModuleRunnerTimeout,
  patchViteServerTransport,
  patchViteWatcherEbusy,
} from './scripts/patch-astro.js';
import {
  readAllPosts,
  parsePostFile,
  computeMetrics,
  seriesList,
  deletePost,
  restorePost,
  reorderSeries,
  onPostsChange,
} from './src/lib/posts/index.ts';
// Ensure Astro 5 data-store has Windows EPERM resilience and Vite has robust transport timeout
patchAstroDataStore();
patchAstroImmutableDataStore();
patchAstroRouteCacheHook();
patchViteModuleRunnerTimeout();
patchViteServerTransport();
patchViteWatcherEbusy();

const exec = promisify(execCb);
let site = 'https://example.github.io';
let productionBase = undefined;

// Critical distinction for seamless developer and user experience:
// 1. In development ('astro dev' / 'bun run dev'), base must be root (undefined / '/') so localhost serves natively
//    without asset 404s, Vite HMR failures, or Tailwind stylesheet loading issues.
// 2. In production ('astro build' / 'astro preview'), base uses the repository subpath (e.g. '/Pomegranate') for GitHub Pages.
// 3. For external static deployment targets (Vercel, Netlify, Cloudflare Pages), root base ('/') is enforced.
const isRootHost = Boolean(
  process.env.VERCEL ||
    process.env.NETLIFY ||
    process.env.CF_PAGES ||
    process.env.ROOT_BASE === 'true' ||
    process.env.BASE_PATH === '/' ||
    process.env.BASE_PATH === ''
);

// 1. Highest priority for base path: process.env.BASE_PATH (set by GitHub Actions configure-pages step or user)
if (process.env.BASE_PATH !== undefined) {
  const trimmed = process.env.BASE_PATH.trim();
  if (trimmed === '/' || trimmed === '') {
    productionBase = undefined;
  } else {
    productionBase = '/' + trimmed.replace(/^\/+|\/+$/g, '');
  }
}

// 2. Next: inspect GitHub Actions repository environment
if (productionBase === undefined && !isRootHost && process.env.GITHUB_REPOSITORY) {
  const [ghOwner, ghRepo] = process.env.GITHUB_REPOSITORY.split('/');
  if (ghRepo && ghOwner) {
    if (ghRepo.toLowerCase() === `${ghOwner.toLowerCase()}.github.io`) {
      productionBase = undefined;
    } else {
      productionBase = `/${ghRepo}`;
    }
    site = `https://${ghOwner}.github.io`;
  }
}

// 3. Next: profile.json custom URL
try {
  const profileRaw = fs.readFileSync(path.resolve(process.cwd(), 'profile.json'), 'utf-8');
  const profileData = JSON.parse(profileRaw);
  if (profileData.siteUrl && profileData.siteUrl.trim()) {
    let raw = profileData.siteUrl.trim();
    if (!/^https?:\/\//i.test(raw)) {
      raw = `https://${raw}`;
    }
    const parsed = new URL(raw);
    const isPlaceholder =
      parsed.hostname.includes('username.github.io') ||
      parsed.hostname.includes('example.com') ||
      parsed.hostname.includes('example.github.io');

    if (!isPlaceholder) {
      site = parsed.origin;
      if (productionBase === undefined && !isRootHost) {
        if (parsed.pathname && parsed.pathname !== '/') {
          productionBase = parsed.pathname.replace(/\/+$/, '');
        } else {
          productionBase = undefined;
        }
      }
    } else if (productionBase === undefined && !isRootHost) {
      if (parsed.pathname && parsed.pathname !== '/') {
        productionBase = parsed.pathname.replace(/\/+$/, '');
      }
    }
  }
} catch {}

// 4. Next: check git remote origin if still undefined and not root host
if (productionBase === undefined && !isRootHost) {
  try {
    const remote = execSync('git remote get-url origin', { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (remote) {
      const clean = remote.replace(/\.git$/i, '').replace(/\/+$/, '');
      const parts = clean.split(/[\/:]/);
      if (parts.length >= 2) {
        const repoName = parts[parts.length - 1];
        const owner = parts[parts.length - 2];
        if (repoName.toLowerCase() === `${owner.toLowerCase()}.github.io`) {
          productionBase = undefined;
        } else {
          productionBase = `/${repoName}`;
        }
        if (site === 'https://example.github.io') {
          site = `https://${owner}.github.io`;
        }
      }
    }
  } catch {}
}

// 5. Default fallback
if (productionBase === undefined && !isRootHost) {
  productionBase = '/Pomegranate';
}
if (isRootHost) {
  productionBase = undefined;
  let profileSiteUrl = '';
  try {
    const pRaw = fs.readFileSync(path.resolve(process.cwd(), 'profile.json'), 'utf-8');
    const pData = JSON.parse(pRaw);
    profileSiteUrl = typeof pData.siteUrl === 'string' ? pData.siteUrl : '';
  } catch {}
  site = resolveRootHostSiteUrl(process.env, profileSiteUrl);
}

const isDev =
  (process.env.NODE_ENV === 'development' || process.argv.includes('dev') || process.env.npm_lifecycle_event === 'dev') &&
  !process.argv.includes('build');
const base = isDev ? undefined : productionBase;
const currentBase = (base || '').replace(/\/+$/, '');

function profileDevMiddleware() {
  return {
    name: 'profile-dev-middleware',
    configureServer(server) {
      if (server.watcher) {
        server.watcher.on('error', (err) => {
          if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
            return;
          }
          console.warn('[vite watcher error]', err);
        });
      }
      server.middlewares.use((req, res, next) => {
        const url = req.url || '';
        const pathname = url.split('?')[0];
        const query = url.includes('?') ? url.slice(url.indexOf('?')) : '';

        // If base is configured (e.g. preview)
        if (currentBase) {
          if (pathname === '/' || pathname === '') {
            res.writeHead(302, { Location: `${currentBase}/${query}` });
            res.end();
            return;
          }
          if (pathname === '/profile' || pathname === '/profile/' || pathname === '/settings' || pathname === '/settings/') {
            res.writeHead(302, { Location: `${currentBase}/settings/${query}` });
            res.end();
            return;
          }
          if (pathname === `${currentBase}/profile` || pathname === `${currentBase}/profile/` || pathname === `${currentBase}/settings`) {
            res.writeHead(302, { Location: `${currentBase}/settings/${query}` });
            res.end();
            return;
          }
          if (pathname.startsWith('/blog') || pathname.startsWith('/about')) {
            res.writeHead(302, { Location: `${currentBase}${pathname}${query}` });
            res.end();
            return;
          }
        } else {
          // Dev mode on localhost (base is root):
          // Check if author has completed first-run onboarding workflow
          if (pathname === '/' || pathname === '') {
            let needsOnboarding = false;
            try {
              const pPath = path.resolve(process.cwd(), 'profile.json');
              if (fs.existsSync(pPath)) {
                const pData = JSON.parse(fs.readFileSync(pPath, 'utf-8'));
                if (pData.onboardingCompleted !== true) {
                  needsOnboarding = true;
                }
              }
            } catch {}

            if (needsOnboarding && !query.includes('preview=true')) {
              res.writeHead(302, { Location: `/settings/?onboarding=true` });
              res.end();
              return;
            }
          }

          // If developer enters subpath on localhost, forward to root route
          if (productionBase && (pathname === productionBase || pathname.startsWith(`${productionBase}/`))) {
            const forwardPath = pathname.slice(productionBase.length) || '/';
            res.writeHead(302, { Location: `${forwardPath}${query}` });
            res.end();
            return;
          }
          // Forward /profile and /settings to /settings/
          if (pathname === '/profile' || pathname === '/profile/') {
            res.writeHead(302, { Location: `/settings/${query}` });
            res.end();
            return;
          }
          if (pathname === '/settings') {
            res.writeHead(302, { Location: `/settings/${query}` });
            res.end();
            return;
          }
        }
        next();
      });

      const invalidateBlogRoutes = async (eventData) => {
        try {
          // 1. In dev mode, trigger Content Layer sync FIRST so .astro/data-store.json,
          //    content-modules.mjs, and content-assets.mjs are completely flushed with
          //    rendered HTML before any module or cache invalidation runs.
          try {
            const { pathToFileURL } = await import('node:url');
            const clPath = path.resolve(process.cwd(), 'node_modules/astro/dist/content/content-layer.js');
            if (fs.existsSync(clPath)) {
              const clModule = await import(/* @vite-ignore */ pathToFileURL(clPath).href);
              const clInstance = clModule?.globalContentLayer?.get();
              if (clInstance && typeof clInstance.sync === 'function') {
                await clInstance.sync();
              }
            }
          } catch {}

          // 2. Clear Astro's dev routeCache so getStaticPaths() re-runs against the synced store
          if (typeof globalThis.__pomegranateClearRouteCache === 'function') {
            globalThis.__pomegranateClearRouteCache();
          }

          // 3. Invalidate Vite module graph using normalized POSIX forward-slash paths
          if (server.moduleGraph) {
            const routesToInvalidate = [
              path.resolve(process.cwd(), 'src', 'pages', 'blog', '[...slug].astro'),
              path.resolve(process.cwd(), 'src', 'pages', 'index.astro'),
              path.resolve(process.cwd(), 'src', 'pages', 'about.astro'),
              path.resolve(process.cwd(), 'src', 'dashboard', 'settings.astro'),
              path.resolve(process.cwd(), 'src', 'site.config.ts'),
              path.resolve(process.cwd(), 'profile.json'),
              path.resolve(process.cwd(), 'node_modules', 'astro', 'dist', 'content', 'data-store.js'),
            ];

            for (const rPath of routesToInvalidate) {
              const posixPath = rPath.replace(/\\/g, '/');
              const mods = server.moduleGraph.getModulesByFile?.(posixPath);
              if (mods) {
                for (const mod of mods) {
                  server.moduleGraph.invalidateModule(mod);
                }
              }
              const modById = server.moduleGraph.getModuleById(posixPath);
              if (modById) {
                server.moduleGraph.invalidateModule(modById);
              }
            }

            const virtualIds = [
              '\0astro:data-layer-content',
              '\0astro:content',
              '\0astro:content-module-imports',
              '\0astro:asset-imports',
            ];
            for (const vId of virtualIds) {
              const vMod = server.moduleGraph.getModuleById(vId);
              if (vMod) {
                server.moduleGraph.invalidateModule(vMod);
              }
            }
          }

          // 4. Notify connected dev clients ONLY AFTER sync + routeCache + module invalidation finish
          if (server.ws) {
            server.ws.send({
              type: 'custom',
              event: 'pomegranate:posts-changed',
              data: eventData || { timestamp: Date.now() },
            });
          }
        } catch {}
      };

      onPostsChange((event) => {
        invalidateBlogRoutes(event).catch(() => {});
      });

      const registerApi = (endpoint, handler) => {
        server.middlewares.use(endpoint, handler);
        if (productionBase) {
          server.middlewares.use(`${productionBase}${endpoint}`, handler);
        }
      };

      // Shared Host & Origin guard for ALL dev-only /api/* endpoints
      server.middlewares.use((req, res, next) => {
        const url = req.url || '';
        const pathname = url.split('?')[0];
        const isApiPath =
          pathname === '/api' ||
          pathname.startsWith('/api/') ||
          (productionBase &&
            (pathname === `${productionBase}/api` ||
              pathname.startsWith(`${productionBase}/api/`)));
        if (isApiPath) {
          const guard = checkDevApiRequest(
            {
              method: req.method,
              host: req.headers['host'],
              origin: req.headers['origin'],
            },
            process.env,
            4321
          );
          if (!guard.allowed) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                error: guard.reason,
                code: guard.code,
              })
            );
            return;
          }
        }
        next();
      });

      const ALLOWED_PROFILE_KEYS = {
        author: true,
        handle: true,
        avatar: true,
        logo: true,
        role: true,
        bio: true,
        title: true,
        description: true,
        siteUrl: true,
        twitterHandle: true,
        githubUsername: true,
        githubUrl: true,
        twitterUrl: true,
        instagramUrl: true,
        facebookUrl: true,
        linkedinUrl: true,
        youtubeUrl: true,
        email: true,
        postsPerPage: true,
        giscus: true,
        appearance: true,
        features: true,
        privacy: true,
        deployTargets: true,
        deployHidden: true,
        home: true,
        onboardingCompleted: true,
      };

      const handleGetSettings = (req, res) => {
        if (req.method === 'GET') {
          try {
            const profilePath = path.resolve(process.cwd(), 'profile.json');
            let profileData = {};
            if (fs.existsSync(profilePath)) {
              profileData = JSON.parse(fs.readFileSync(profilePath, 'utf-8'));
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, profile: profileData }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      };

      const handleSaveSettings = (req, res) => {
        if (req.method !== 'POST' && req.method !== 'PUT') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }

        // Loopback / Codespaces exact-host & Origin security check
        const guard = checkDevApiRequest(
          {
            method: req.method,
            host: req.headers['host'],
            origin: req.headers['origin'],
          },
          process.env,
          4321
        );
        if (!guard.allowed) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: guard.reason,
              code: guard.code,
            })
          );
          return;
        }

        let body = '';
        let rejected = false;
        req.on('data', (chunk) => {
          if (rejected) return;
          body += chunk;
          if (body.length > 1024 * 1024) {
            rejected = true;
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                error: 'Payload exceeds 1MB limit',
                code: 'PAYLOAD_TOO_LARGE',
              })
            );
            req.destroy();
          }
        });

        req.on('end', async () => {
          if (rejected) return;
          try {
            const data = JSON.parse(body);
            if (typeof data !== 'object' || data === null || Array.isArray(data)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Invalid JSON payload: expected object' }));
              return;
            }

            // Strict mode: check for unexpected fields
            for (const key of Object.keys(data)) {
              if (!ALLOWED_PROFILE_KEYS[key]) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(
                  JSON.stringify({
                    error: `Unexpected field in payload: ${key}`,
                    code: 'UNEXPECTED_FIELD',
                  })
                );
                return;
              }
            }

            const profilePath = path.resolve(process.cwd(), 'profile.json');
            let existing = {};
            if (fs.existsSync(profilePath)) {
              try {
                existing = JSON.parse(fs.readFileSync(profilePath, 'utf-8'));
              } catch {}
            }
            const merged = { ...existing, ...data };

            // Security & Schema validation for data.home
            if (data.home && typeof data.home === 'object') {
              if (
                data.home.sections &&
                data.home.sections.standalone?.enabled === false &&
                data.home.sections.series?.enabled === false
              ) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(
                  JSON.stringify({
                    success: false,
                    error: 'At least one section (Standalone or Series) must remain enabled',
                  })
                );
                return;
              }

              if (data.home.social && typeof data.home.social === 'object') {
                for (const [platform, item] of Object.entries(data.home.social)) {
                  if (item && item.enabled) {
                    const val = typeof item.value === 'string' ? item.value.trim() : '';
                    if (!val) {
                      res.writeHead(400, { 'Content-Type': 'application/json' });
                      res.end(
                        JSON.stringify({
                          success: false,
                          error: `Value cannot be empty when ${platform} is enabled`,
                        })
                      );
                      return;
                    }
                    const lower = val.toLowerCase();
                    if (
                      lower.startsWith('javascript:') ||
                      lower.startsWith('data:') ||
                      lower.startsWith('vbscript:') ||
                      lower.startsWith('//')
                    ) {
                      res.writeHead(400, { 'Content-Type': 'application/json' });
                      res.end(
                        JSON.stringify({
                          success: false,
                          error: `Disallowed URL scheme for ${platform}`,
                        })
                      );
                      return;
                    }
                  }
                }
              }

              merged.home =
                typeof existing.home === 'object'
                  ? {
                      ...existing.home,
                      ...data.home,
                      ...(data.home.social
                        ? {
                            social: {
                              ...(existing.home?.social || {}),
                              ...data.home.social,
                            },
                          }
                        : {}),
                    }
                  : data.home;

              // Synchronize legacy social URLs for external compatibility
              if (data.home.social) {
                if (data.home.social.github?.value !== undefined) merged.githubUrl = data.home.social.github.value;
                if (data.home.social.twitter?.value !== undefined) merged.twitterUrl = data.home.social.twitter.value;
                if (data.home.social.instagram?.value !== undefined)
                  merged.instagramUrl = data.home.social.instagram.value;
                if (data.home.social.facebook?.value !== undefined)
                  merged.facebookUrl = data.home.social.facebook.value;
                if (data.home.social.linkedin?.value !== undefined)
                  merged.linkedinUrl = data.home.social.linkedin.value;
                if (data.home.social.youtube?.value !== undefined)
                  merged.youtubeUrl = data.home.social.youtube.value;
                if (data.home.social.email?.value !== undefined) merged.email = data.home.social.email.value;
              }
            }

            if (data.githubUrl) {
              const match = String(data.githubUrl).match(/github\.com\/([a-zA-Z0-9_-]+)/);
              if (match && match[1]) {
                merged.githubUsername = match[1];
              }
            } else if (data.handle) {
              merged.githubUsername = String(data.handle).replace(/^@/, '');
            }
            if (data.handle && !data.twitterHandle) {
              merged.twitterHandle = String(data.handle);
            }
            if (data.giscus && typeof existing.giscus === 'object') {
              merged.giscus = { ...existing.giscus, ...data.giscus };
            }
            if (data.appearance && typeof existing.appearance === 'object') {
              merged.appearance = { ...existing.appearance, ...data.appearance };
            }
            if (data.features && typeof existing.features === 'object') {
              merged.features = { ...existing.features, ...data.features };
            }
            if (data.privacy && typeof existing.privacy === 'object') {
              merged.privacy = { ...existing.privacy, ...data.privacy };
            }
            if (data.deployTargets && typeof existing.deployTargets === 'object') {
              merged.deployTargets = { ...existing.deployTargets, ...data.deployTargets };
            } else if (data.deployTargets) {
              merged.deployTargets = data.deployTargets;
            }
            if (data.deployHidden !== undefined) {
              if (!data.deployHidden || typeof data.deployHidden !== 'object' || Array.isArray(data.deployHidden)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: false, error: 'deployHidden must be an object of booleans.' }));
                return;
              }
              const nextHidden = {
                ...(existing.deployHidden && typeof existing.deployHidden === 'object' ? existing.deployHidden : {}),
              };
              for (const [k, v] of Object.entries(data.deployHidden)) {
                if (k !== 'github') {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  res.end(JSON.stringify({ success: false, error: `Unknown hosting target in deployHidden: ${k}` }));
                  return;
                }
                if (v === null || v === false) {
                  delete nextHidden[k];
                } else if (v === true) {
                  nextHidden[k] = true;
                } else {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  res.end(JSON.stringify({ success: false, error: `deployHidden.${k} must be a boolean.` }));
                  return;
                }
              }
              merged.deployHidden = nextHidden;
            }

            // Atomic file write with retry and copy fallback on Windows
            const tmpPath = `${profilePath}.tmp.${Date.now()}`;
            fs.writeFileSync(tmpPath, JSON.stringify(merged, null, 2) + '\n', 'utf-8');
            let written = false;
            for (let attempt = 0; attempt < 5; attempt++) {
              try {
                fs.renameSync(tmpPath, profilePath);
                written = true;
                break;
              } catch {
                if (attempt < 4) {
                  const delay = 25 * (attempt + 1);
                  const end = Date.now() + delay;
                  while (Date.now() < end) {}
                }
              }
            }
            if (!written) {
              try {
                fs.copyFileSync(tmpPath, profilePath);
                fs.unlinkSync(tmpPath);
                written = true;
              } catch (copyErr) {
                throw new Error(`Failed to write profile.json: ${copyErr.message}`);
              }
            }

            // Invalidate Astro & Vite module caches so reloads and subsequent page loads
            // immediately reflect the updated configuration at the core
            try {
              if (server && server.moduleGraph) {
                const filesToInvalidate = [
                  profilePath,
                  path.resolve(process.cwd(), 'src', 'site.config.ts'),
                  path.resolve(process.cwd(), 'src', 'dashboard', 'settings.astro'),
                ];
                for (const f of filesToInvalidate) {
                  const mod = server.moduleGraph.getModuleById(f);
                  if (mod) {
                    server.moduleGraph.invalidateModule(mod);
                  }
                }
              }
              await invalidateBlogRoutes();
            } catch (_) {}

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                success: true,
                message: 'Saved to profile.json in repository!',
                profile: merged,
              })
            );
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
        });
      };

      registerApi('/api/get-settings', handleGetSettings);
      registerApi('/api/get-profile', handleGetSettings);
      registerApi('/api/save-settings', handleSaveSettings);
      registerApi('/api/save-profile', handleSaveSettings);
      registerApi('/api/upload-logo', (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
            if (body.length > 10 * 1024 * 1024) {
              res.writeHead(413, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Payload exceeds 10MB limit' }));
              req.destroy();
            }
          });
          req.on('end', async () => {
            try {
              const { image, filename } = JSON.parse(body);
              if (!image || typeof image !== 'string' || !image.includes(',')) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Valid image base64 data URL is required' }));
                return;
              }

              // Determine file extension
              let ext = '.png';
              if (filename && path.extname(filename)) {
                const parsedExt = path.extname(filename).toLowerCase();
                if (['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif'].includes(parsedExt)) {
                  ext = parsedExt === '.jpeg' ? '.jpg' : parsedExt;
                }
              } else {
                const mimeMatch = image.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,/);
                if (mimeMatch) {
                  const mime = mimeMatch[1].toLowerCase();
                  if (mime.includes('jpeg') || mime.includes('jpg')) ext = '.jpg';
                  else if (mime.includes('svg')) ext = '.svg';
                  else if (mime.includes('webp')) ext = '.webp';
                  else if (mime.includes('gif')) ext = '.gif';
                }
              }

              const publicDir = path.resolve(process.cwd(), 'public');
              if (!fs.existsSync(publicDir)) {
                fs.mkdirSync(publicDir, { recursive: true });
              }

              // Remove any existing profile-logo.* files with different extensions
              const existingFiles = fs.readdirSync(publicDir);
              for (const f of existingFiles) {
                if (/^profile-logo\.(png|jpe?g|webp|svg|gif)$/i.test(f)) {
                  try {
                    fs.unlinkSync(path.join(publicDir, f));
                  } catch {}
                }
              }

              const logoFilename = `profile-logo${ext}`;
              const targetPath = path.join(publicDir, logoFilename);
              const base64Content = image.replace(/^data:[^;]+;base64,/, '');
              fs.writeFileSync(targetPath, Buffer.from(base64Content, 'base64'));

              // Update profile.json
              const profilePath = path.resolve(process.cwd(), 'profile.json');
              let profileData = {};
              if (fs.existsSync(profilePath)) {
                try {
                  profileData = JSON.parse(fs.readFileSync(profilePath, 'utf-8'));
                } catch {}
              }
              const logoUrl = `/${logoFilename}`;
              profileData.avatar = logoUrl;
              profileData.logo = logoUrl;
              fs.writeFileSync(profilePath, JSON.stringify(profileData, null, 2) + '\n', 'utf-8');
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                success: true,
                url: logoUrl,
                profile: profileData,
                message: `Logo saved to repository at public/${logoFilename} and updated in profile.json!`
              }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err.message }));
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/series-info', (req, res) => {
        if (req.method === 'GET') {
          try {
            const allRecords = readAllPosts();
            const groups = seriesList(allRecords, true);
            const result = {};

            for (const group of groups) {
              const episodes = {};
              let maxEp = 0;
              for (const post of group.posts) {
                const epNum = post.seriesPart || 1;
                if (epNum > maxEp) maxEp = epNum;
                episodes[epNum] = {
                  episode: epNum,
                  filename: path.basename(post.filePath),
                  title: post.title,
                };
              }

              result[group.slug] = {
                name: group.slug,
                displayName: group.name,
                totalEpisodes: Math.max(group.total, maxEp, Object.keys(episodes).length),
                nextEpisode: maxEp + 1,
                episodes,
              };
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/upload-blog', (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          let rejected = false;
          req.on('data', (chunk) => {
            if (rejected) return;
            body += chunk;
            if (body.length > 25 * 1024 * 1024) {
              rejected = true;
              res.writeHead(413, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'File exceeds 25MB limit' }));
              req.destroy();
            }
          });
          req.on('end', async () => {
            if (rejected) return;
            try {
              const input = JSON.parse(body);
              const uploadModPath = path.resolve(process.cwd(), 'src', 'lib', 'posts', 'upload-blog.ts');
              const { saveUploadedBlogPost } = await server.ssrLoadModule(uploadModPath);
              const result = await saveUploadedBlogPost(input, {
                cwd: process.cwd(),
                currentBase,
                onAfterSave: invalidateBlogRoutes,
              });

              if (!res.headersSent) {
                res.writeHead(result.status, { 'Content-Type': 'application/json' });
              }
              res.end(JSON.stringify(result.payload));
            } catch (err) {
              if (!res.headersSent) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
              }
              res.end(JSON.stringify({ error: err.message }));
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      // Dev-only Bulk Import endpoints (discover, fetch-post, commit, undo)
      registerApi('/api/import/discover', (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        const contentType = String(req.headers['content-type'] || '');
        const isMultipart = contentType.toLowerCase().includes('multipart/form-data');
        const maxReqBytes = isMultipart ? 52 * 1024 * 1024 : 16 * 1024 * 1024;
        const chunks = [];
        let totalBytes = 0;
        let rejected = false;

        req.on('data', (chunk) => {
          if (rejected) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buf.length;
          if (totalBytes > maxReqBytes) {
            rejected = true;
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                error: isMultipart ? 'Upload exceeds 50MB limit' : 'Saved HTML exceeds 10MB limit',
              })
            );
            req.destroy();
            return;
          }
          chunks.push(buf);
        });

        req.on('end', async () => {
          if (rejected) return;
          const abortController = new AbortController();
          const onClose = () => {
            if (!res.writableEnded) {
              abortController.abort();
            }
          };
          res.on('close', onClose);

          try {
            const importModPath = path.resolve(process.cwd(), 'src', 'lib', 'import', 'index.ts');
            const { discoverImportSource, extractMultipartFile } = await server.ssrLoadModule(importModPath);

            let urlStr = '';
            let zipBuffer;
            let zipFilename = '';
            let savedHtml = '';
            let savedHtmlFilename = '';
            let rightsConfirmed = false;

            if (isMultipart) {
              const rawBody = Buffer.concat(chunks);
              const extracted = extractMultipartFile(rawBody, contentType);
              if (!extracted) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Missing ZIP file in multipart upload' }));
                return;
              }
              zipBuffer = extracted.buffer;
              zipFilename = extracted.filename;
            } else {
              const parsed = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}');
              urlStr = typeof parsed.url === 'string' ? parsed.url.trim() : '';
              savedHtml = typeof parsed.html === 'string' ? parsed.html : '';
              savedHtmlFilename =
                typeof parsed.savedHtmlFilename === 'string' ? parsed.savedHtmlFilename.trim() : '';
              rightsConfirmed = parsed.rightsConfirmed === true;
              if (!urlStr && !savedHtml) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Missing url or saved HTML parameter' }));
                return;
              }
            }

            res.writeHead(200, {
              'Content-Type': 'application/x-ndjson; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              'X-Accel-Buffering': 'no',
            });

            const emit = (ev) => {
              if (!res.writableEnded && !abortController.signal.aborted) {
                res.write(JSON.stringify(ev) + '\n');
              }
            };

            try {
              await discoverImportSource({
                url: urlStr || undefined,
                zipBuffer,
                zipFilename: zipFilename || undefined,
                html: savedHtml || undefined,
                savedHtmlFilename: savedHtmlFilename || undefined,
                rightsConfirmed,
                emit,
                signal: abortController.signal,
              });
            } catch (err) {
              if (!abortController.signal.aborted) {
                emit({ type: 'error', message: err?.message || 'Discovery failed' });
              }
            }

            if (!res.writableEnded) {
              res.end();
            }
          } catch (err) {
            if (!res.headersSent) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err?.message || 'Invalid discover request' }));
            } else if (!res.writableEnded) {
              res.write(JSON.stringify({ type: 'error', message: err?.message || 'Discovery error' }) + '\n');
              res.end();
            }
          } finally {
            res.off('close', onClose);
          }
        });
      });

      registerApi('/api/import/fetch-post', (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        let body = '';
        let rejected = false;
        req.on('data', (chunk) => {
          if (rejected) return;
          body += chunk;
          if (body.length > 15 * 1024 * 1024) {
            rejected = true;
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Payload too large' }));
            req.destroy();
          }
        });
        req.on('end', async () => {
          if (rejected) return;
          try {
            const payload = JSON.parse(body || '{}');
            const importModPath = path.resolve(process.cwd(), 'src', 'lib', 'import', 'index.ts');
            const { fetchAndConvertPost } = await server.ssrLoadModule(importModPath);
            const result = await fetchAndConvertPost(payload);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, ...result }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: err?.message || 'Failed to fetch post' }));
          }
        });
      });

      registerApi('/api/import/commit', (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        let body = '';
        let rejected = false;
        req.on('data', (chunk) => {
          if (rejected) return;
          body += chunk;
          if (body.length > 50 * 1024 * 1024) {
            rejected = true;
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Commit payload too large' }));
            req.destroy();
          }
        });
        req.on('end', async () => {
          if (rejected) return;
          const abortController = new AbortController();
          const onClose = () => {
            if (!res.writableEnded) {
              abortController.abort();
            }
          };
          res.on('close', onClose);

          try {
            const { items, options } = JSON.parse(body || '{}');
            if (!Array.isArray(items) || items.length === 0) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'No items selected to import' }));
              return;
            }
            if (!options?.rightsConfirmed) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Rights confirmation is required before importing' }));
              return;
            }

            res.writeHead(200, {
              'Content-Type': 'application/x-ndjson; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              'X-Accel-Buffering': 'no',
            });

            const importModPath = path.resolve(process.cwd(), 'src', 'lib', 'import', 'index.ts');
            const { commitImport } = await server.ssrLoadModule(importModPath);

            const emit = (ev) => {
              if (!res.writableEnded && !abortController.signal.aborted) {
                res.write(JSON.stringify(ev) + '\n');
              }
            };

            await commitImport({
              items,
              options,
              emit,
              cwd: process.cwd(),
              currentBase,
              onAfterSave: invalidateBlogRoutes,
              signal: abortController.signal,
            });

            if (!res.writableEnded) {
              res.end();
            }
          } catch (err) {
            if (!res.headersSent) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err?.message || 'Commit failed' }));
            } else if (!res.writableEnded) {
              res.write(JSON.stringify({ type: 'item-error', id: 'batch', success: false, error: err?.message || 'Commit error' }) + '\n');
              res.end();
            }
          } finally {
            res.off('close', onClose);
          }
        });
      });

      registerApi('/api/import/undo', (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', async () => {
          try {
            const { id } = JSON.parse(body || '{}');
            if (!id || typeof id !== 'string') {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Missing import id' }));
              return;
            }
            const importModPath = path.resolve(process.cwd(), 'src', 'lib', 'import', 'index.ts');
            const { undoImport } = await server.ssrLoadModule(importModPath);
            const result = await undoImport(id, {
              cwd: process.cwd(),
              onAfterUndo: invalidateBlogRoutes,
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: err?.message || 'Undo failed' }));
          }
        });
      });
      registerApi('/api/bootstrap-starter-post', async (req, res) => {
        if (req.method === 'POST') {
          try {
            const blogsRoot = path.resolve(process.cwd(), 'Blogs');
            const standaloneDir = path.join(blogsRoot, 'standalone');
            if (!fs.existsSync(standaloneDir)) {
              fs.mkdirSync(standaloneDir, { recursive: true });
            }

            const starterFilename = 'first-article.md';
            const starterPath = path.join(standaloneDir, starterFilename);
            const todayStr = new Date().toISOString().split('T')[0];

            const starterContent = `---
title: "Welcome to Pomegranate"
description: "A starter research article demonstrating interactive markdown, KaTeX math, code blocks, and neural audio narration."
pubDate: ${todayStr}
tags: ["getting-started", "research"]
draft: true
---

# Welcome to Pomegranate

Welcome to your first writeup in **Pomegranate** â€” an authentic terminal-grade publishing platform designed for engineers, researchers, and systems developers.

## Features at a Glance

- **Draft Staging**: Posts with \`draft: true\` are staged in your local dashboard for preview and editing, but excluded from public feeds until you publish.
- **Interactive Diagrams**: Embed \`<Mermaid />\` diagrams and terminal replays via \`<Asciinema />\`.
- **Mathematical Typography**: Write inline math like $E = mc^2$ or block formulas seamlessly with KaTeX.
- **Neural Narration**: Live on-device neural text-to-speech with synced subtitle highlighting.

## Next Steps

1. Edit this file directly in \`Blogs/standalone/first-article.md\` or in the local dashboard split editor.
2. Change \`draft: false\` when you are ready to publish to your public blog feed!
`;

            fs.writeFileSync(starterPath, starterContent, 'utf-8');

            await invalidateBlogRoutes();

            const starterPayload = JSON.stringify({
              success: true,
              message: 'Starter draft created successfully at Blogs/standalone/first-article.md!',
              relPath: 'Blogs/standalone/first-article.md',
              slug: 'standalone/first-article',
              title: 'Welcome to Pomegranate',
            });

            if (!res.headersSent) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
            }
            res.end(starterPayload);
          } catch (err) {
            if (!res.headersSent) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
            }
            res.end(JSON.stringify({ error: err.message || 'Failed to create starter article' }));
          }
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });


      registerApi('/api/convert-file', async (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
            // Allow up to 75MB payload to support 50MB binary files encoded in base64
            if (body.length > 75 * 1024 * 1024) {
              res.writeHead(413, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Request payload exceeds 75MB limit' }));
              req.destroy();
            }
          });
          req.on('end', async () => {
            try {
              const { filename, fileBase64, mimeType } = JSON.parse(body);
              if (!filename || typeof filename !== 'string') {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Missing or invalid filename' }));
                return;
              }
              if (!fileBase64 || typeof fileBase64 !== 'string') {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Missing file content' }));
                return;
              }

              const base64Data = fileBase64.replace(/^data:[^;]+;base64,/, '');
              const buffer = Buffer.from(base64Data, 'base64');
              if (buffer.length > 50 * 1024 * 1024) {
                res.writeHead(413, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Decoded file exceeds 50MB limit' }));
                return;
              }

              // Dynamically load converter module using Vite's ssrLoadModule
              const converterPath = path.resolve(process.cwd(), 'src', 'lib', 'conversion', 'converter.ts');
              const { convertFileToMarkdown } = await server.ssrLoadModule(converterPath);

              const result = await convertFileToMarkdown({
                buffer,
                filename,
                mimeType,
              });

              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                success: true,
                markdown: result.markdown,
                title: result.title,
                description: result.description,
                filename: result.filename,
                tier: result.tier,
                format: result.format,
                warning: result.warning,
              }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                success: false,
                error: err.message || 'Failed to convert file',
              }));
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/posts-index', (req, res) => {
        if (req.method === 'GET') {
          try {
            const allRecords = readAllPosts();
            const metrics = computeMetrics(allRecords);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, posts: allRecords, metrics }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/list-blogs', (req, res) => {
        if (req.method === 'GET') {
          try {
            const allRecords = readAllPosts();
            const metrics = computeMetrics(allRecords);
            const blogs = allRecords.map((post) => {
              const filename = path.basename(post.filePath);
              const dir = path.dirname(post.filePath).replace(/\\/g, '/');
              return {
                type: post.track,
                seriesName: post.series || (post.track === 'series' ? dir.split('/').pop() : undefined),
                relPath: post.filePath,
                directory: dir,
                filename,
                episode: post.seriesPart,
                totalEpisodes: post.seriesTotal,
                title: post.title,
                date: post.pubDate ? post.pubDate.toISOString().split('T')[0] : '',
                slug: post.slug,
                url: currentBase ? `${currentBase}/blog/${post.slug}` : `/blog/${post.slug}`,
                draft: post.draft,
                status: post.status,
                statusReason: post.statusReason,
              };
            });

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, blogs, metrics }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      // Auto-purge any trash expired past 7 days on development start
      purgeExpiredTrash().catch(() => {});

      registerApi('/api/delete-blog', (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', async () => {
            try {
              const { relPath } = JSON.parse(body);
              if (!relPath || typeof relPath !== 'string') {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Missing or invalid file path' }));
                return;
              }

              const normalized = path.normalize(relPath).replace(/\\/g, '/');
              if (
                (!normalized.startsWith('Blogs/standalone/') && !normalized.startsWith('Blogs/series/')) ||
                normalized.includes('..') ||
                !/\.(md|mdx)$/i.test(normalized)
              ) {
                res.writeHead(403, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Access denied: Path must be a .md or .mdx file inside Blogs/standalone or Blogs/series' }));
                return;
              }

              const delResult = await deletePost(normalized);
              if (!delResult.success) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: delResult.error }));
                return;
              }

              await invalidateBlogRoutes();

              const postTitle = path.basename(normalized).replace(/\.(md|mdx)$/i, '');
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                success: true,
                message: `Moved "${postTitle}" to Trash (retained for 7 days).`,
                deletedPath: normalized,
                trashId: delResult.trashId,
                title: postTitle,
              }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err.message }));
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/restore-blog', (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; });
          req.on('end', async () => {
            try {
              const { trashId } = JSON.parse(body);
              if (!trashId || typeof trashId !== 'string') {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Missing or invalid trashId' }));
                return;
              }

              const restoreResult = await restorePost(trashId);
              if (!restoreResult.success) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: restoreResult.error }));
                return;
              }

              await invalidateBlogRoutes();

              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                success: true,
                message: `Restored post from Trash.`,
                restoredPath: restoreResult.restoredPath,
              }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err.message }));
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });
      registerApi('/api/list-trash', async (req, res) => {
        if (req.method === 'GET') {
          try {
            const entries = await listTrash();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              success: true,
              count: entries.length,
              entries: entries.map((e) => ({
                id: e.id,
                originalRelPath: e.originalRelPath,
                storedFileName: e.storedFileName,
                title: e.title,
                trashedAt: e.trashedAt,
                expiresAt: e.expiresAt,
                hasAudio: Array.isArray(e.audioFiles) && e.audioFiles.length > 0,
                postSlug: e.postSlug || '',
              })),
            }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/get-trash-content', async (req, res) => {
        if (req.method === 'GET') {
          try {
            const urlObj = new URL(req.url, 'http://localhost');
            const trashId = urlObj.searchParams.get('trashId');
            if (!trashId || typeof trashId !== 'string') {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Missing or invalid trashId parameter' }));
              return;
            }

            const result = await readTrashContent(trashId);
            if (!result) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Trash entry not found or file missing' }));
              return;
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                success: true,
                id: result.id,
                title: result.entry.title,
                originalRelPath: result.entry.originalRelPath,
                trashedAt: result.entry.trashedAt,
                expiresAt: result.entry.expiresAt,
                hasAudio: Array.isArray(result.entry.audioFiles) && result.entry.audioFiles.length > 0,
                postSlug: result.entry.postSlug || '',
                content: result.content,
              })
            );
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/delete-trash-entry', (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; });
          req.on('end', async () => {
            try {
              const { trashId } = JSON.parse(body);
              if (!trashId || typeof trashId !== 'string') {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Missing or invalid trashId' }));
                return;
              }

              const success = await deletePermanently(trashId);
              if (!success) {
                res.writeHead(404, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Trash entry not found or already deleted' }));
                return;
              }

              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                success: true,
                message: 'Article permanently deleted from trash.',
              }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err.message }));
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/empty-trash', (req, res) => {
        if (req.method === 'POST') {
          (async () => {
            try {
              const purgedCount = await emptyAllTrash();
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                success: true,
                count: purgedCount,
                message: `Emptied ${purgedCount} article(s) from trash.`,
              }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err.message }));
            }
          })();
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });


      registerApi('/api/bulk-delete-blogs', (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; });
          req.on('end', async () => {
            try {
              const { relPaths } = JSON.parse(body);
              if (!Array.isArray(relPaths) || relPaths.length === 0) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Missing or empty relPaths array' }));
                return;
              }

              const trashed = [];
              const trashIds = [];

              for (const relPath of relPaths) {
                const normalized = path.normalize(relPath).replace(/\\/g, '/');
                const absPath = path.resolve(process.cwd(), normalized);
                if (fs.existsSync(absPath)) {
                  let title = path.basename(normalized).replace(/\.(md|mdx)$/i, '');
                  try {
                    const raw = fs.readFileSync(absPath, 'utf-8');
                    const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
                    if (fm) {
                      const parsed = yaml.load(fm[1]);
                      if (parsed?.title) title = parsed.title;
                    }
                  } catch {}

                  const entry = await moveToTrash(normalized, { title });
                  trashed.push({ relPath: normalized, title, trashId: entry.id });
                  trashIds.push(entry.id);
                }
              }

              await invalidateBlogRoutes();

              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                success: true,
                count: trashed.length,
                trashed,
                trashIds,
                message: `Moved ${trashed.length} article(s) to Trash.`,
              }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err.message }));
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/bulk-tag-blogs', (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; });
          req.on('end', async () => {
            try {
              const { relPaths, tags, tag } = JSON.parse(body);
              if (!Array.isArray(relPaths) || relPaths.length === 0) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Missing or empty relPaths array' }));
                return;
              }

              const tagsToAdd = Array.isArray(tags) ? tags : (tag ? [tag] : []);
              if (tagsToAdd.length === 0) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'No tags provided' }));
                return;
              }

              const updated = [];
              for (const relPath of relPaths) {
                const normalized = path.normalize(relPath).replace(/\\/g, '/');
                const absPath = path.resolve(process.cwd(), normalized);
                if (fs.existsSync(absPath)) {
                  const content = fs.readFileSync(absPath, 'utf-8');
                  const modified = applyTagsToMarkdown(content, tagsToAdd);
                  fs.writeFileSync(absPath, modified, 'utf-8');
                  updated.push(normalized);
                }
              }

              await invalidateBlogRoutes();

              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                success: true,
                count: updated.length,
                updated,
                tagsAdded: tagsToAdd,
                message: `Successfully tagged ${updated.length} article(s).`,
              }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err.message }));
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/get-blog', (req, res) => {
        const urlObj = new URL(req.url, 'http://localhost');
        const relPath = urlObj.searchParams.get('relPath');
        if (!relPath || typeof relPath !== 'string') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing relPath query parameter' }));
          return;
        }
        const normalized = path.normalize(relPath).replace(/\\/g, '/');
        if (
          (!normalized.startsWith('Blogs/standalone/') && !normalized.startsWith('Blogs/series/')) ||
          normalized.includes('..') ||
          !/\.(md|mdx)$/i.test(normalized)
        ) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Access denied: Must be inside Blogs/standalone or Blogs/series' }));
          return;
        }
        const absPath = path.resolve(process.cwd(), normalized);
        if (!fs.existsSync(absPath)) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'File not found' }));
          return;
        }
        try {
          const content = fs.readFileSync(absPath, 'utf-8');
          const st = fs.statSync(absPath);
          const record = parsePostFile(absPath);

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            success: true,
            relPath: normalized,
            filename: path.basename(normalized),
            content,
            isSeries: record.track === 'series',
            seriesName: record.series || '',
            seriesPart: record.seriesPart || 1,
            seriesTotal: record.seriesTotal || 1,
            title: record.title,
            description: record.description,
            tags: record.tags,
            pubDate: record.pubDate ? record.pubDate.toISOString().split('T')[0] : '',
            draft: Boolean(record.draft),
            mtime: st.mtimeMs,
          }));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err.message }));
        }
      });

      registerApi('/api/reorder-series', async (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (c) => { body += c; });
          req.on('end', async () => {
            try {
              const { seriesName, episodeOrder } = JSON.parse(body || '{}');
              if (!seriesName || !Array.isArray(episodeOrder) || episodeOrder.length === 0) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'seriesName and episodeOrder array are required' }));
                return;
              }
              const filenames = episodeOrder.map((item) => typeof item === 'string' ? item : item.filename);
              const result = await reorderSeries(seriesName, filenames);
              if (!result.success) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: result.error }));
                return;
              }
              await invalidateBlogRoutes();
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                success: true,
                message: `Successfully reordered ${filenames.length} episodes in series "${seriesName}".`,
                seriesName,
                count: filenames.length,
              }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err.message }));
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/git-revert', async (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (c) => { body += c; });
          req.on('end', async () => {
            let payload;
            try {
              payload = JSON.parse(body || '{}');
            } catch {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Invalid JSON request body.' }));
              return;
            }
            if (!payload || payload.confirm !== true) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Confirmation required: body must include { confirm: true }' }));
              return;
            }
            const cwd = process.cwd();
            try {
              await sharedGitMutex(async () => {
                const { stdout: statusOut } = await exec('git status --porcelain', { cwd });
                const changedCount = statusOut.trim() ? statusOut.trim().split(/\r?\n/).filter(Boolean).length : 0;
                const branch = await getCurrentBranch(cwd);
                const eligibility = await getRevertEligibility(cwd, branch, changedCount);
                if (!eligibility.allowed) {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  res.end(JSON.stringify({ success: false, code: 'REVERT_NOT_ALLOWED', error: eligibility.reason }));
                  return;
                }
                const undoneSha = eligibility.headSha || '';
                const undoneShortSha = undoneSha ? undoneSha.slice(0, 7) : '';
                const undoneMessage = eligibility.headMessage || '';
                const wasPushed = Boolean(eligibility.isPushed);

                // Lossless undo: moves HEAD back 1 commit while leaving 100% of
                // the index, working tree, local edits, and untracked files intact.
                // Never force-pushes and never deletes data.
                const { stdout, stderr } = await exec('git reset --soft HEAD~1', { cwd });
                let newHeadSha = '';
                try {
                  const { stdout: shaOut } = await exec('git rev-parse --short HEAD', { cwd });
                  newHeadSha = shaOut.trim();
                } catch {}

                // Save a local gitignored recovery record (commit also stays in ORIG_HEAD / reflog).
                try {
                  const metaDir = path.resolve(cwd, '.pomegranate');
                  fs.mkdirSync(metaDir, { recursive: true });
                  fs.writeFileSync(
                    path.join(metaDir, 'last-undone-commit.json'),
                    JSON.stringify(
                      {
                        sha: undoneSha,
                        shortSha: undoneShortSha,
                        message: undoneMessage,
                        branch,
                        wasPushed,
                        newHeadSha,
                        restoreCommand: 'git reset --soft ORIG_HEAD',
                        undoneAt: new Date().toISOString(),
                      },
                      null,
                      2
                    ),
                    'utf-8'
                  );
                } catch {}

                const summaryLabel = undoneShortSha ? `commit ${undoneShortSha}` : 'your last commit';
                const remoteNote = wasPushed
                  ? ` GitHub still has ${undoneShortSha || 'that commit'} (no force-push was run).`
                  : '';
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                  success: true,
                  mode: 'soft-reset',
                  revertedSha: undoneSha || null,
                  undoneSha: undoneSha || null,
                  undoneShortSha: undoneShortSha || null,
                  undoneMessage: undoneMessage || null,
                  newHeadSha: newHeadSha || null,
                  wasPushed,
                  restoreRef: 'ORIG_HEAD',
                  message: `Moved ${summaryLabel} back to unsaved changes (no files or edits were lost).${remoteNote}`,
                  output: sanitizeGitOutput((stdout || stderr || '').toString().trim()),
                }));
              });
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: sanitizeGitOutput((err.stderr || err.message || '').toString().trim()) }));
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/git-restore-undone', async (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (c) => { body += c; });
          req.on('end', async () => {
            let payload;
            try {
              payload = JSON.parse(body || '{}');
            } catch {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Invalid JSON request body.' }));
              return;
            }
            if (!payload || payload.confirm !== true) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Confirmation required: body must include { confirm: true }' }));
              return;
            }
            const cwd = process.cwd();
            try {
              await sharedGitMutex(async () => {
                const branch = await getCurrentBranch(cwd);
                const lastUndone = await getLastUndoneCommit(cwd, branch);
                if (!lastUndone) {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  res.end(JSON.stringify({
                    success: false,
                    code: 'RESTORE_NOT_AVAILABLE',
                    error: 'The previously undone commit can no longer be auto-restored because ORIG_HEAD or the current branch moved.',
                  }));
                  return;
                }

                // Lossless restore: moves HEAD back to ORIG_HEAD while keeping
                // 100% of working tree files, edits, and untracked files intact.
                const { stdout, stderr } = await exec('git reset --soft ORIG_HEAD', { cwd });

                // Mark record restored (no file deletion) so the button hides cleanly.
                try {
                  const metaPath = getLastUndoneCommitPath(cwd);
                  const existing = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
                  fs.writeFileSync(
                    metaPath,
                    JSON.stringify({ ...existing, restoredAt: new Date().toISOString() }, null, 2),
                    'utf-8'
                  );
                } catch {}

                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                  success: true,
                  restoredSha: lastUndone.sha,
                  restoredShortSha: lastUndone.shortSha,
                  restoredMessage: lastUndone.message || null,
                  message: `Re-applied commit ${lastUndone.shortSha} (all local edits and untracked files stayed untouched).`,
                  output: sanitizeGitOutput((stdout || stderr || '').toString().trim()),
                }));
              });
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: sanitizeGitOutput((err.stderr || err.message || '').toString().trim()) }));
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/git-diff', async (req, res) => {
        if (req.method !== 'GET') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const urlObj = new URL(req.url, 'http://localhost');
          const filePath = urlObj.searchParams.get('path') || '';
          const result = await getGitDiffForFile(process.cwd(), filePath);
          res.writeHead(result.success ? 200 : 400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: sanitizeGitOutput(err.message) }));
        }
      });

      registerApi('/api/git-discard', (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', async () => {
          try {
            const payload = JSON.parse(body || '{}');
            if (payload.confirm !== true || typeof payload.path !== 'string') {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Confirmation and file path are required.' }));
              return;
            }
            const result = await sharedGitMutex(() => discardUncommittedFile(process.cwd(), payload.path));
            res.writeHead(result.success ? 200 : 400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: sanitizeGitOutput(err.message) }));
          }
        });
      });

      registerApi('/api/check-site', async (req, res) => {
        if (req.method !== 'GET') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const urlObj = new URL(req.url, 'http://localhost');
          const target = urlObj.searchParams.get('url') || '';
          const force = urlObj.searchParams.get('refresh') === 'true';
          const result = await checkSiteReachable(target, { forceRefresh: force });
          let netlifyMeta = null;
          try {
            const parsedTarget = new URL(target);
            if (parsedTarget.hostname.toLowerCase().endsWith('.netlify.app')) {
              const status = await getUnifiedDeployStatus({ cwd: process.cwd(), env: process.env });
              netlifyMeta = await checkNetlifySiteLink(target, status.owner, status.repo, {
                forceRefresh: force,
              });
            }
          } catch {}
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, ...result, ...(netlifyMeta ? { netlifyMeta } : {}) }));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, reachable: false, reason: err.message }));
        }
      });

      registerApi('/api/export-zip', async (req, res) => {
        if (req.method === 'GET') {
          try {
            await streamSiteExportZip(process.cwd(), res, 'pomegranate-site-export.zip');
          } catch (err) {
            if (!res.headersSent) {
              res.writeHead(500, {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store',
              });
              res.end(
                JSON.stringify({
                  success: false,
                  error: err instanceof Error ? err.message : 'Failed to generate site archive',
                })
              );
            } else if (!res.destroyed && !res.writableEnded) {
              res.destroy(err instanceof Error ? err : new Error(String(err)));
            }
          }
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/auth-status', async (req, res) => {
        if (req.method === 'GET') {
          try {
            const deviceFlowPath = path.resolve(process.cwd(), 'src', 'lib', 'github-device-flow.ts');
            const { getAuthStatus } = await server.ssrLoadModule(deviceFlowPath);
            const url = new URL(req.url, 'http://localhost');
            const verify = url.searchParams.get('verify') === 'true';
            const status = await getAuthStatus(verify);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, ...status }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/device-code', async (req, res) => {
        if (req.method === 'POST') {
          try {
            const deviceFlowPath = path.resolve(process.cwd(), 'src', 'lib', 'github-device-flow.ts');
            const { initiateDeviceFlow } = await server.ssrLoadModule(deviceFlowPath);
            const codeData = await initiateDeviceFlow();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                success: true,
                ...codeData,
                device_code: codeData.deviceCode,
                user_code: codeData.userCode,
                verification_uri: codeData.verificationUri,
                expires_in: codeData.expiresIn,
                interval: codeData.interval,
              })
            );
          } catch (err) {
            const needsClientId = err && err.code === 'CLIENT_ID_NOT_CONFIGURED';
            res.writeHead(needsClientId ? 400 : 500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, needsClientId, error: err.message }));
          }
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/device-poll', (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', async () => {
            try {
              const parsed = JSON.parse(body || '{}');
              const resolvedCode = parsed.deviceCode || parsed.device_code;
              if (!resolvedCode) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: false, error: 'deviceCode is required' }));
                return;
              }
              const deviceFlowPath = path.resolve(process.cwd(), 'src', 'lib', 'github-device-flow.ts');
              const { pollDeviceToken } = await server.ssrLoadModule(deviceFlowPath);
              const pollResult = await pollDeviceToken(resolvedCode);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  success: pollResult.status !== 'error',
                  ...pollResult,
                  user: pollResult.authStatus ? { login: pollResult.authStatus.username } : undefined,
                })
              );
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: err.message }));
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/disconnect-github', async (req, res) => {
        if (req.method === 'POST') {
          try {
            const deviceFlowPath = path.resolve(process.cwd(), 'src', 'lib', 'github-device-flow.ts');
            const { clearAuthToken } = await server.ssrLoadModule(deviceFlowPath);
            clearAuthToken();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, connected: false, message: 'Disconnected GitHub authentication.' }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/enable-pages', (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; });
          req.on('end', async () => {
            try {
              let payload = {};
              try { payload = JSON.parse(body || '{}'); } catch {}
              const cwd = process.cwd();
              let remote = '';
              try {
                const { stdout } = await exec('git remote get-url origin', { cwd });
                remote = stdout.trim();
              } catch {}
              let owner = payload.owner || '';
              let repo = payload.repo || '';
              if ((!owner || !repo) && remote) {
                const parsed = parseGitHubRemote(remote);
                if (parsed) {
                  const canonical = await resolveCanonicalGitHubRepo(parsed.owner, parsed.repo, { cwd });
                  owner = canonical.owner;
                  repo = canonical.repo;
                }
              }
              if (!owner || !repo) {
                if (process.env.CODESPACES === 'true') {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  res.end(
                    JSON.stringify({
                      success: false,
                      manual: true,
                      needsConnect: true,
                      error: 'Connect to GitHub and push your copy first.',
                    })
                  );
                  return;
                }
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: false, error: 'Could not determine repository owner and name.' }));
                return;
              }
              const deviceFlowPath = path.resolve(process.cwd(), 'src', 'lib', 'github-device-flow.ts');
              const { setupOrCheckGitHubPages, getStoredToken } = await server.ssrLoadModule(deviceFlowPath);
              // Zero-OAuth / no-token default: always open GitHub Pages settings cleanly in the browser
              if (process.env.CODESPACES === 'true' || !getStoredToken()) {
                const parsedOrigin = remote ? parseGitHubRemote(remote) : null;
                if (!parsedOrigin) {
                  res.writeHead(400, { 'Content-Type': 'application/json' });
                  res.end(
                    JSON.stringify({
                      success: false,
                      manual: true,
                      error: 'Could not parse a valid github.com origin URL.',
                    })
                  );
                  return;
                }
                const canonical = await resolveCanonicalGitHubRepo(parsedOrigin.owner, parsedOrigin.repo, { cwd });
                const urls = buildGitHubRepoUrls(canonical.owner, canonical.repo);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(
                  JSON.stringify({
                    success: true,
                    manual: true,
                    url: urls.pagesSettingsUrl,
                    pagesUrl: urls.pagesUrl,
                    owner: canonical.owner,
                    repo: canonical.repo,
                  })
                );
                return;
              }
              const result = await setupOrCheckGitHubPages(owner, repo);
              res.writeHead(result.success ? 200 : result.needsAuth ? 401 : 500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ...result, pagesStatus: result.status || null }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: err.message }));
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/deploy-status', async (req, res) => {
        if (req.method === 'GET') {
          try {
            const urlObj = new URL(req.url, 'http://localhost');
            const forceRefresh = urlObj.searchParams.get('refresh') === 'true';
            const cwd = process.cwd();
            const codespaceHost = getCodespacesAllowedHost(process.env, 4321);
            const status = await getUnifiedDeployStatus({ cwd, env: process.env, codespaceHost });

            let authStatus = { connected: false, clientIdConfigured: false };
            let token = null;
            try {
              const deviceFlowPath = path.resolve(cwd, 'src', 'lib', 'github-device-flow.ts');
              const { getAuthStatus, getStoredToken } = await server.ssrLoadModule(deviceFlowPath);
              authStatus = await getAuthStatus(false);
              token = getStoredToken();
            } catch {}

            const [liveDeploy, externalDeploys, discoveredUrls] = await Promise.all([
              checkLiveDeployStatus({
                owner: status.owner,
                repo: status.repo,
                token,
                forceRefresh,
              }),
              checkExternalDeploySignals({
                owner: status.owner,
                repo: status.repo,
                ref: status.defaultBranch || status.branch,
                token,
                forceRefresh,
              }),
              discoverExternalDeploymentUrls({
                owner: status.owner,
                repo: status.repo,
                token,
                forceRefresh,
              }),
            ]);

            // Enrich missing live URLs (notably Vercel, whose commit status only links vercel.com)
            // and probe discovered URLs server-side when no custom live URL is saved so deleted
            // projects (HTTP 404/410) cannot masquerade behind stale GitHub commit statuses.
            await Promise.allSettled(
              ['vercel', 'netlify', 'cloudflare'].map(async (host) => {
                const sig = externalDeploys[host];
                if (!sig) return;
                if (!sig.detectedLiveUrl && discoveredUrls[host]) {
                  sig.detectedLiveUrl = discoveredUrls[host];
                }
                const savedUrl = (status.deployTargets?.[host] || '').trim();
                if (!savedUrl && sig.detectedLiveUrl) {
                  const probe = await checkSiteReachable(sig.detectedLiveUrl, { forceRefresh });
                  sig.liveProbe = {
                    reachable: Boolean(probe.reachable),
                    paused: Boolean(probe.paused),
                    status: probe.status,
                    reason: probe.reason,
                    cacheAgeSeconds: probe.cacheAgeSeconds,
                    cacheStatus: probe.cacheStatus,
                  };
                }
              })
            );

            const hostingPause = forceRefresh
              ? await sharedGitMutex(() =>
                  getAllHostPauseStatuses(cwd, status.defaultBranch || null, undefined, {
                    fetchRemote: true,
                  })
                )
              : await getAllHostPauseStatuses(cwd, status.defaultBranch || null);
            const ghPauseStatus = hostingPause.github;

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              ...status,
              authStatus,
              liveDeploy,
              externalDeploys,
              pagesStatus: liveDeploy.pagesStatus || null,
              ghPagesPaused: ghPauseStatus.paused,
              ghPagesPauseNote: ghPauseStatus.note,
              ghPagesPausedAt: ghPauseStatus.pausedAt,
              ghPagesPauseWorkflowReady: ghPauseStatus.hookReady,
              ghPagesPauseWorkflowState: ghPauseStatus.hookState,
              ghPagesPauseTargetBranch: ghPauseStatus.targetBranch,
              ghPagesPauseFetchFailed: Boolean(ghPauseStatus.fetchFailed),
              ghPagesPauseFetchError: ghPauseStatus.fetchError || null,
              hostingPause,
            }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: sanitizeGitOutput(err.message) }));
          }
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/hosting-pause/install', (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Method not allowed' }));
          return;
        }
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', async () => {
          try {
            let payload = null;
            try { payload = JSON.parse(body || '{}'); } catch {}
            if (!payload || typeof payload !== 'object' || payload.confirm !== true) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Explicit confirmation is required.' }));
              return;
            }
            const host = payload.host;
            if (!isPauseHost(host)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Invalid hosting platform.' }));
              return;
            }
            const cwd = process.cwd();
            const status = await getUnifiedDeployStatus({ cwd, env: process.env });
            const result = await sharedGitMutex(() =>
              installHostPauseHook({
                host,
                cwd,
                defaultBranch: status.defaultBranch || null,
              })
            );
            const httpCode = result.success
              ? 200
              : result.code === 'WORKFLOW_PERMISSION' || result.code === 'BRANCH_PROTECTED'
                ? 403
                : result.code === 'NEEDS_SYNC'
                  ? 409
                  : 500;
            res.writeHead(httpCode, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ...result, workflowUrl: status.workflowUrl || null }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: sanitizeGitOutput(err.message) }));
          }
        });
      });

      registerApi('/api/hosting-pause', (req, res, next) => {
        const subPath = (req.url || '').split('?')[0];
        if (subPath !== '' && subPath !== '/') {
          next();
          return;
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Method not allowed' }));
          return;
        }
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', async () => {
          try {
            let payload = null;
            try { payload = JSON.parse(body || '{}'); } catch {}
            if (!payload || typeof payload !== 'object' || payload.confirm !== true) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Explicit confirmation is required.' }));
              return;
            }
            const host = payload.host;
            if (!isPauseHost(host)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Invalid hosting platform.' }));
              return;
            }
            const action = payload.action;
            if (action !== 'pause' && action !== 'resume') {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Action must be "pause" or "resume".' }));
              return;
            }
            const cwd = process.cwd();
            const status = await getUnifiedDeployStatus({ cwd, env: process.env });
            const result = await sharedGitMutex(() =>
              toggleHostPause({
                host,
                action,
                cwd,
                defaultBranch: status.defaultBranch || null,
                note: typeof payload.note === 'string' ? payload.note : '',
              })
            );
            const code = result.success
              ? 200
              : (!result.hookReady && action === 'pause') || result.code === 'NEEDS_SYNC'
                ? 409
                : result.code === 'BRANCH_PROTECTED'
                  ? 403
                  : 500;
            res.writeHead(code, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ...result, workflowUrl: status.workflowUrl || null }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: sanitizeGitOutput(err.message) }));
          }
        });
      });

      registerApi('/api/gh-pages-pause/install-workflow', (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Method not allowed' }));
          return;
        }
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', async () => {
          try {
            let payload = null;
            try { payload = JSON.parse(body || '{}'); } catch {}
            if (!payload || typeof payload !== 'object' || payload.confirm !== true) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Explicit confirmation is required.' }));
              return;
            }
            const cwd = process.cwd();
            const status = await getUnifiedDeployStatus({ cwd, env: process.env });
            const result = await sharedGitMutex(() =>
              installGitHubPagesPauseWorkflow({
                cwd,
                defaultBranch: status.defaultBranch || null,
              })
            );
            const httpCode = result.success
              ? 200
              : result.code === 'WORKFLOW_PERMISSION' || result.code === 'BRANCH_PROTECTED'
                ? 403
                : result.code === 'NEEDS_SYNC'
                  ? 409
                  : 500;
            res.writeHead(httpCode, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ...result, workflowUrl: status.workflowUrl || null }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: sanitizeGitOutput(err.message) }));
          }
        });
      });

      registerApi('/api/gh-pages-pause', (req, res, next) => {
        const subPath = (req.url || '').split('?')[0];
        if (subPath !== '' && subPath !== '/') {
          next();
          return;
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Method not allowed' }));
          return;
        }
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', async () => {
          try {
            let payload = null;
            try { payload = JSON.parse(body || '{}'); } catch {}
            if (!payload || typeof payload !== 'object' || payload.confirm !== true) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Explicit confirmation is required.' }));
              return;
            }
            const action = payload.action;
            if (action !== 'pause' && action !== 'resume') {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Action must be "pause" or "resume".' }));
              return;
            }
            const cwd = process.cwd();
            const status = await getUnifiedDeployStatus({ cwd, env: process.env });
            const result = await sharedGitMutex(() =>
              toggleGitHubPagesPause({
                cwd,
                action,
                defaultBranch: status.defaultBranch || null,
                note: typeof payload.note === 'string' ? payload.note : '',
              })
            );
            const code = result.success ? 200 : !result.workflowReady && action === 'pause' ? 409 : 500;
            res.writeHead(code, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ...result, workflowUrl: status.workflowUrl || null }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: sanitizeGitOutput(err.message) }));
          }
        });
      });

      registerApi('/api/git-status', async (req, res) => {
        if (req.method === 'GET') {
          try {
            const codespaceHost = getCodespacesAllowedHost(process.env, 4321);
            const status = await getUnifiedDeployStatus({
              cwd: process.cwd(),
              env: process.env,
              codespaceHost,
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(status));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: sanitizeGitOutput(err.message) }));
          }
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

      registerApi('/api/codespaces-status', async (req, res) => {
        if (req.method !== 'GET') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const codespaceHost = getCodespacesAllowedHost(process.env, 4321);
          const status = await getUnifiedDeployStatus({
            cwd: process.cwd(),
            env: process.env,
            codespaceHost,
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(status));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: sanitizeGitOutput(err.message) }));
        }
      });

      registerApi('/api/acknowledge-public', (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        if (process.env.CODESPACES !== 'true') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: false,
              code: 'NOT_CODESPACES',
              error: 'Available only inside GitHub Codespaces.',
            })
          );
          return;
        }
        try {
          const next = writePomegranateState(process.cwd(), {
            publicAcked: true,
            publicAckedAt: new Date().toISOString(),
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, state: next }));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: err.message }));
        }
      });

      registerApi('/api/ensure-fork', (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        if (process.env.CODESPACES !== 'true') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: false,
              connected: false,
              code: 'NOT_CODESPACES',
              error: 'Available only inside GitHub Codespaces.',
            })
          );
          return;
        }
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', async () => {
          try {
            let payload = {};
            try {
              payload = JSON.parse(body || '{}');
            } catch {}
            const cwd = process.cwd();
            if (payload.acknowledgePublic === true) {
              writePomegranateState(cwd, {
                publicAcked: true,
                publicAckedAt: new Date().toISOString(),
              });
            }
            const alignAction =
              payload.alignAction === 'merge' ||
              payload.alignAction === 'theirs' ||
              payload.alignAction === 'ours'
                ? payload.alignAction
                : undefined;

            const result = await sharedGitMutex(() =>
              ensureForkAndAlign({
                cwd,
                alignAction,
              })
            );
            const statusCode = result.success ? 200 : result.needsSync || result.conflict ? 409 : 500;
            res.writeHead(statusCode, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                success: false,
                connected: false,
                error: sanitizeGitOutput(err.message),
              })
            );
          }
        });
      });

      registerApi('/api/update-check', async (req, res) => {
        if (req.method !== 'GET') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const result = await checkForUpdates({ cwd: process.cwd() });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, ...result }));
        } catch {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, hasUpdate: false, currentVersion: readLocalVersion(process.cwd()) }));
        }
      });

      registerApi('/api/update-action', (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => {
          try {
            const payload = JSON.parse(body || '{}');
            const cwd = process.cwd();
            if (payload.action === 'skip' && typeof payload.version === 'string' && payload.version.trim()) {
              writePomegranateState(cwd, { skippedUpdateVersion: payload.version.trim() });
            } else if (payload.action === 'remind') {
              writePomegranateState(cwd, { remindLaterAt: Date.now() + 24 * 60 * 60 * 1000 });
            } else {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, error: 'Invalid update action' }));
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true }));
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
      });

      registerApi('/api/update-apply', (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', async () => {
          try {
            let payload = {};
            try {
              payload = JSON.parse(body || '{}');
            } catch {}
            const cwd = process.cwd();
            const result = await sharedGitMutex(async () => {
              const applied = await applyUpstreamUpdate({ cwd, skipMutex: true });
              if (!applied.success || payload.push !== true) {
                return applied;
              }
              const pushed = await pushChangesInCodespaces({
                cwd,
                message: 'Update Pomegranate from upstream',
                skipMutex: true,
              });
              if (!pushed.success) {
                return {
                  ...applied,
                  success: false,
                  workflowPermissionError: pushed.workflowPermissionError,
                  syncForkUrl: pushed.syncForkUrl || applied.syncForkUrl,
                  message: pushed.message,
                  action: pushed.action,
                  details: pushed.details || applied.details,
                };
              }
              return {
                ...applied,
                pushed: true,
                lastCommit: pushed.lastCommit,
                lastPushedAt: pushed.lastPushedAt,
              };
            });

            const statusCode = result.success ? 200 : result.dirty || result.conflict ? 409 : 500;
            res.writeHead(statusCode, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: sanitizeGitOutput(err.message) }));
          }
        });
      });

      registerApi('/api/git-push', (req, res) => {
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', async () => {
            try {
              let payload = {};
              try {
                payload = JSON.parse(body || '{}');
              } catch {}
              const cwd = process.cwd();

              // Codespaces path: mutex-locked, merge-safe, never force-push, needsSync retry-once
              if (process.env.CODESPACES === 'true') {
                const alignAction =
                  payload.alignAction === 'merge' ||
                  payload.alignAction === 'theirs' ||
                  payload.alignAction === 'ours'
                    ? payload.alignAction
                    : undefined;
                const result = await pushChangesInCodespaces({
                  cwd,
                  branch: typeof payload.branch === 'string' ? payload.branch : undefined,
                  message: typeof payload.message === 'string' ? payload.message : undefined,
                  alignAction,
                  checkRemoteFirst: payload.checkRemoteFirst === true,
                });
                const statusCode = result.success
                  ? 200
                  : result.needsSync || result.conflict || result.code === 'MERGE_IN_PROGRESS'
                    ? 409
                    : 500;
                res.writeHead(statusCode, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(result));
                return;
              }

              // Localhost path (preserved Device Flow/system-git push, mutex-locked, no branch rename, no empty commit message)
              await sharedGitMutex(async () => {
                if (await isMergeInProgress(cwd)) {
                  res.writeHead(409, { 'Content-Type': 'application/json' });
                  res.end(
                    JSON.stringify({
                      success: false,
                      code: 'MERGE_IN_PROGRESS',
                      message: 'A merge is currently in progress. Resolve or abort it before pushing.',
                      error: 'Merge in progress (.git/MERGE_HEAD exists)',
                    })
                  );
                  return;
                }

                const customMsg = typeof payload.message === 'string' ? payload.message.trim() : '';
                const currentBranch = await getCurrentBranch(cwd);
                const requestedBranch =
                  typeof payload.branch === 'string' && /^[a-zA-Z0-9_\-\.\/]+$/.test(payload.branch.trim())
                    ? payload.branch.trim()
                    : currentBranch;
                const targetBranch = requestedBranch || currentBranch;
                const targetRepo = typeof payload.repoUrl === 'string' ? payload.repoUrl.trim() : '';

                // Reject pushing a non-existent local branch instead of silently renaming via git branch -M
                if (targetBranch !== currentBranch) {
                  let branchExists = false;
                  try {
                    await exec(`git rev-parse --verify --quiet refs/heads/${targetBranch}`, { cwd });
                    branchExists = true;
                  } catch {}
                  if (!branchExists) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(
                      JSON.stringify({
                        success: false,
                        code: 'BRANCH_NOT_FOUND',
                        message: `Branch "${targetBranch}" does not exist locally. Staying on "${currentBranch}".`,
                        error: `Local branch "${targetBranch}" not found (silent branch rename disabled).`,
                      })
                    );
                    return;
                  }
                }

                // 1. If targetRepo is specified, ensure remote origin is set to it
                if (targetRepo && (/^https?:\/\//i.test(targetRepo) || targetRepo.startsWith('git@'))) {
                  try {
                    const { stdout: currentRemote } = await exec('git remote get-url origin', { cwd });
                    if (currentRemote.trim() !== targetRepo) {
                      await exec(`git remote set-url origin ${JSON.stringify(targetRepo)}`, { cwd });
                    }
                  } catch {
                    try {
                      await exec(`git remote add origin ${JSON.stringify(targetRepo)}`, { cwd });
                    } catch {}
                  }
                }

                // 2. Check working tree status before staging; block empty commit messages on localhost
                const { stdout: preStatusOut } = await exec('git status --porcelain', {
                  cwd,
                  maxBuffer: 20 * 1024 * 1024,
                });
                let commitOutput = 'Working tree was clean, no new commit needed.';
                let hasNewCommit = false;

                if (preStatusOut.trim()) {
                  if (!customMsg) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(
                      JSON.stringify({
                        success: false,
                        code: 'EMPTY_COMMIT_MESSAGE',
                        message: 'Please enter a short commit message describing your changes.',
                        error: 'Empty commit message blocked on localhost.',
                      })
                    );
                    return;
                  }
                  await exec('git add -A', { cwd, maxBuffer: 20 * 1024 * 1024 });
                  const { stdout } = await exec(`git commit -m ${JSON.stringify(customMsg)}`, {
                    cwd,
                    maxBuffer: 20 * 1024 * 1024,
                  });
                  commitOutput = sanitizeGitOutput(stdout.trim());
                  hasNewCommit = true;
                }

              // 5. Push to origin with selected branch & upstream tracking
              let pushStdout = '';
              let pushStderr = '';

              let resolvedRemote = targetRepo;
              if (!resolvedRemote) {
                try {
                  const { stdout } = await exec('git remote get-url origin', { cwd });
                  resolvedRemote = stdout.trim();
                } catch {}
              }

              let token = null;
              try {
                const deviceFlowPath = path.resolve(process.cwd(), 'src', 'lib', 'github-device-flow.ts');
                const { getStoredToken } = await server.ssrLoadModule(deviceFlowPath);
                token = getStoredToken();
              } catch {}

              function isVerifiedGitHubRemote(urlStr) {
                if (!urlStr) return false;
                const clean = urlStr.trim();
                if (clean.startsWith('git@github.com:') || clean.startsWith('ssh://git@github.com/')) return true;
                try {
                  const parsed = new URL(clean);
                  return (
                    (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
                    (parsed.hostname === 'github.com' || parsed.hostname === 'api.github.com')
                  );
                } catch {
                  return /^https?:\/\/github\.com\//i.test(clean);
                }
              }

              function sanitizeGitError(text) {
                if (!text) return '';
                return text
                  .replace(/gh[opsu]_[a-zA-Z0-9]{36,}/gi, '[REDACTED_TOKEN]')
                  .replace(/AUTHORIZATION:\s*basic\s+[a-zA-Z0-9+/=]+/gi, 'AUTHORIZATION: [REDACTED]')
                  .replace(/x-access-token:[a-zA-Z0-9_.-]+/gi, 'x-access-token:[REDACTED]');
              }

              const isGitHub = isVerifiedGitHubRemote(resolvedRemote);
              if (token && isGitHub && /^https?:\/\//i.test(resolvedRemote)) {
                // In-memory HTTP extraHeader authentication via Git config env variables (token is never in argv or process table, never on disk)
                const basicAuth = Buffer.from(`x-access-token:${token}`).toString('base64');
                const pushResult = await exec(`git push -u origin ${targetBranch}`, {
                  cwd,
                  env: {
                    ...process.env,
                    GIT_CONFIG_COUNT: '1',
                    GIT_CONFIG_KEY_0: 'http.extraHeader',
                    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basicAuth}`,
                  },
                  timeout: 90000,
                  maxBuffer: 20 * 1024 * 1024,
                });
                pushStdout = pushResult.stdout;
                pushStderr = pushResult.stderr;
              } else {
                // Machine / Codespaces credential fallback
                const pushResult = await exec(`git push -u origin ${targetBranch}`, {
                  cwd,
                  timeout: 90000,
                  maxBuffer: 20 * 1024 * 1024,
                });
                pushStdout = pushResult.stdout;
                pushStderr = pushResult.stderr;
              }

              // 6. Get last commit & persist lastPushedAt
              let lastCommit = '';
              try {
                const { stdout } = await exec('git log -1 --oneline', { cwd });
                lastCommit = stdout.trim();
              } catch {}
              const lastPushedAt = new Date().toISOString();
              try {
                writePomegranateState(cwd, { lastPushedAt });
              } catch {}
              const parsedPushOrigin = resolvedRemote ? parseGitHubRemote(resolvedRemote) : null;
              const pushRepoUrl = parsedPushOrigin
                ? buildGitHubRepoUrls(parsedPushOrigin.owner, parsedPushOrigin.repo).repoUrl
                : undefined;

              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  success: true,
                  branch: targetBranch,
                  remote: resolvedRemote,
                  repoUrl: pushRepoUrl,
                  hasNewCommit,
                  commitOutput,
                  pushOutput: sanitizeGitOutput((pushStdout + '\n' + pushStderr).trim()),
                  lastCommit,
                  lastPushedAt,
                  message: `Saved and pushed to origin/${targetBranch}!`,
                })
              );
              });
            } catch (err) {
              const rawErr = (err.stderr || err.stdout || err.message || '').toString().trim();
              const errText = sanitizeGitOutput(rawErr);
              const isAuthError =
                /authentication failed|could not read Username|Permission to .* denied|HTTP 401|HTTP 403|terminal prompts disabled/i.test(
                  errText
                );
              res.writeHead(isAuthError ? 401 : 500, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  success: false,
                  error: errText,
                  needsAuth: isAuthError,
                  needsSync: /fetch first|non-fast-forward/i.test(errText),
                  message: isAuthError
                    ? 'GitHub authentication required to push. Please connect GitHub in Settings via Device Flow.'
                    : /fetch first|non-fast-forward/i.test(errText)
                      ? 'Your remote branch has newer commits. Sync before pushing.'
                      : 'Git push encountered an issue. You can run the terminal command shown below.',
                })
              );
            }
          });
        } else {
          res.writeHead(405, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Method not allowed' }));
        }
      });

    },
  };
}

function devDashboardIntegration() {
  return {
    name: 'pomegranate-dev-dashboard',
    hooks: {
      'astro:config:setup'({ command, injectRoute }) {
        if (command === 'dev') {
          injectRoute({
            pattern: '/settings',
            entrypoint: './src/dashboard/settings.astro',
          });
        }
      },
    },
  };
}

const codespacesAllowedHost = getCodespacesAllowedHost(process.env, 4321);

// https://astro.build/config
export default defineConfig({
  site: site,
  base: base,
  output: 'static',
  server: {
    host: true,
    port: 4321,
  },
  devToolbar: {
    enabled: false,
  },
  integrations: [
    devDashboardIntegration(),
    mdx({
      ...markdownConfig,
    }),
    sitemap(),
    react(),
  ],
  vite: {
    // Pre-bundle dynamically discovered client deps upfront so Vite dev-server
    // re-optimization never drops them and causes 504 Outdated Optimize Dep
    // failures in dev-injected routes (/settings) or lazy islands.
    optimizeDeps: {
      include: [
        'dynaura/vanilla',
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'ogl',
      ],
    },
    server: {
      ...(codespacesAllowedHost
        ? {
            allowedHosts: [codespacesAllowedHost],
            hmr: {
              host: codespacesAllowedHost,
              clientPort: 443,
              protocol: 'wss',
            },
          }
        : {}),
      watch: {
        ignored: [
          '**/profile.json',
          '**/public/**',
          '**/.astro/**',
          '**/Blogs/**',
          '**/blogs/**',
          '**/.trash/**',
          '**/.git/**',
          '**/.tmp*/**',
          '**/.tmp*',
          '**/tmp/**',
          '**/.chrome*/**',
          '**/*chrome*/**',
          '**/.cdp*/**',
          '**/*cdp*/**',
          '**/.tesseract-cache/**',
          '**/.pomegranate/**',
          '**/.blogly/**',
          '**/test-results/**',
          '**/playwright-report/**',
          '**/*.tmp',
          '**/*.log',
          (filePath) => {
            const normalized = String(filePath || '').replace(/\\/g, '/');
            return (
              normalized.includes('/.trash/') ||
              normalized.includes('/.git/') ||
              normalized.includes('/Blogs/') ||
              normalized.includes('/blogs/') ||
              normalized.includes('/public/') ||
              normalized.startsWith('public/') ||
              normalized.endsWith('/profile.json') ||
              normalized === 'profile.json' ||
              normalized.includes('/.astro/') ||
              normalized.startsWith('.astro/') ||
              normalized.includes('/.tmp') ||
              normalized.startsWith('.tmp') ||
              normalized.includes('/tmp/') ||
              normalized.includes('chrome') ||
              normalized.includes('cdp') ||
              normalized.includes('.tesseract-cache') ||
              normalized.includes('.pomegranate') ||
              normalized.includes('.blogly') ||
              normalized.includes('test-results') ||
              normalized.includes('playwright-report') ||
              normalized.endsWith('.tmp') ||
              normalized.endsWith('.log')
            );
          },
        ],
      },
    },
    plugins: [tailwindcss(), profileDevMiddleware()],
  },
  markdown: {
    ...markdownConfig,
  },
});
