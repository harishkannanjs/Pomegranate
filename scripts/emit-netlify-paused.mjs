#!/usr/bin/env node
/**
 * scripts/emit-netlify-paused.mjs
 *
 * Zero-dependency generator invoked ONLY by `netlify.toml` when
 * `.hosting/netlify-paused` exists on the deployed branch.
 * Does NOT affect GitHub Pages, Vercel, Cloudflare Pages, or local builds.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writePausedDist } from './lib/paused-html.mjs';

export const NETLIFY_PAUSE_MARKER = '.hosting/netlify-paused';
export const NETLIFY_REDIRECTS =
  '/robots.txt /robots.txt 200\n/index.html /index.html 200\n/* /index.html 200!\n';

export function writeNetlifyPausedDist(cwd = process.cwd()) {
  return writePausedDist(cwd, {
    markerRelPath: NETLIFY_PAUSE_MARKER,
    redirectsContent: NETLIFY_REDIRECTS,
  });
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  writeNetlifyPausedDist(process.cwd());
  console.log('[netlify-pause] Wrote zero-JS maintenance bundle to dist/.');
}
