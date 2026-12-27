#!/usr/bin/env node
/**
 * scripts/emit-vercel-paused.mjs
 *
 * Zero-dependency generator invoked ONLY by `vercel.json` when
 * `.hosting/vercel-paused` exists on the deployed branch.
 * Does NOT affect GitHub Pages, Netlify, Cloudflare Pages, or local builds.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writePausedDist } from './lib/paused-html.mjs';

export const VERCEL_PAUSE_MARKER = '.hosting/vercel-paused';

export function writeVercelPausedDist(cwd = process.cwd()) {
  return writePausedDist(cwd, {
    markerRelPath: VERCEL_PAUSE_MARKER,
  });
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  writeVercelPausedDist(process.cwd());
  console.log('[vercel-pause] Wrote zero-JS maintenance bundle to dist/.');
}
