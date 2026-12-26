#!/usr/bin/env node
/**
 * scripts/cf-pages-gate.mjs
 *
 * Cloudflare Pages-only build gate for `package.json` `"build"`.
 * Strictly checks `CF_PAGES === '1' || CF_PAGES === 'true'` AND `.hosting/cloudflare-paused`.
 * On local dev, GitHub Actions, Netlify, and Vercel (or when not paused), runs the exact
 * normal build: `astro check` -> `astro build` -> `pagefind --site dist`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isMarkerActivelyPaused } from './lib/paused-html.mjs';
import { CLOUDFLARE_PAUSE_MARKER, writeCloudflarePausedDist } from './emit-cloudflare-paused.mjs';

export function shouldPauseCloudflareBuild(
  env = process.env,
  cwd = process.cwd()
) {
  const isCfPages = env.CF_PAGES === '1' || env.CF_PAGES === 'true';
  if (!isCfPages) return false;
  return isMarkerActivelyPaused(cwd, CLOUDFLARE_PAUSE_MARKER);
}

function runNodeTool(entryRelPath, args, cwd, env) {
  const entryAbs = path.join(cwd, entryRelPath);
  if (!fs.existsSync(entryAbs)) {
    console.error(`[cf-pages-gate] Required build tool not found: ${entryRelPath}`);
    return 1;
  }
  const result = spawnSync(process.execPath, [entryAbs, ...args], {
    cwd,
    env,
    stdio: 'inherit',
    shell: false,
  });
  if (result.error) {
    console.error(`[cf-pages-gate] Failed to run ${entryRelPath}: ${result.error.message}`);
    return 1;
  }
  return typeof result.status === 'number' ? result.status : 1;
}

export function runCloudflareGatedBuild(cwd = process.cwd(), env = process.env) {
  if (shouldPauseCloudflareBuild(env, cwd)) {
    writeCloudflarePausedDist(cwd);
    console.log('[cf-pages-gate] Cloudflare Pages is paused — emitted maintenance bundle to dist/.');
    return 0;
  }

  const steps = [
    ['node_modules/astro/astro.js', ['check']],
    ['node_modules/astro/astro.js', ['build']],
    ['node_modules/pagefind/lib/runner/bin.cjs', ['--site', 'dist']],
  ];

  for (const [entry, args] of steps) {
    const code = runNodeTool(entry, args, cwd, env);
    if (code !== 0) return code;
  }
  return 0;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  process.exit(runCloudflareGatedBuild(process.cwd(), process.env));
}
