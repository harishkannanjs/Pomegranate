#!/usr/bin/env node
/**
 * scripts/emit-cloudflare-paused.mjs
 *
 * Zero-dependency generator invoked ONLY on Cloudflare Pages when
 * `.hosting/cloudflare-paused` exists on the deployed branch.
 * Omits both `404.html` and `_redirects` so Cloudflare Pages serves `robots.txt`
 * directly and uses native SPA fallback to serve `index.html` (HTTP 200) for all
 * sub-routes without triggering `_redirects` infinite-loop validation warnings.
 * Does NOT affect GitHub Pages, Netlify, Vercel, or local builds.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writePausedDist } from './lib/paused-html.mjs';

export const CLOUDFLARE_PAUSE_MARKER = '.hosting/cloudflare-paused';

export function writeCloudflarePausedDist(cwd = process.cwd()) {
  return writePausedDist(cwd, {
    markerRelPath: CLOUDFLARE_PAUSE_MARKER,
    write404: false,
  });
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  writeCloudflarePausedDist(process.cwd());
  console.log('[cloudflare-pause] Wrote zero-JS maintenance bundle to dist/.');
}
