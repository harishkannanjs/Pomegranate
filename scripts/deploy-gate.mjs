#!/usr/bin/env node
/**
 * scripts/deploy-gate.mjs
 *
 * Zero-dependency per-platform Pause/Resume build gate for Pomegranate.
 * - When NOT paused (or on local builds without --target, or if profile.json is missing/invalid):
 *   runs the exact normal build pipeline (`astro check` -> `astro build` -> `pagefind --site dist`)
 *   with streamed output, inherited env, and exact child exit codes.
 * - When `profile.json.deployPaused[target] === true` (strict boolean):
 *   skips Astro & Pagefind and replaces `dist/` with a minimal, zero-JS, zero-hex-literal
 *   static maintenance page (`index.html`, `404.html`, `robots.txt`, and `_redirects` on Netlify/CF).
 *
 * CLI modes:
 *   node scripts/deploy-gate.mjs                   # Run gate & build (or emit paused dist/)
 *   node scripts/deploy-gate.mjs --check-only      # Print target=<id> and paused=true|false
 *   node scripts/deploy-gate.mjs --write-paused    # Write paused dist/ directly (used by deploy.yml)
 *   --target=<github|netlify|vercel|cloudflare>    # Explicit host override (useful for tests/CI)
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const VALID_TARGETS = ['github', 'netlify', 'vercel', 'cloudflare'];
export const MAX_NOTE_LENGTH = 140;
export const DEFAULT_PAUSED_MESSAGE = 'This site is temporarily paused. Please check back later.';

export function escapeHtml(input) {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizePausedNote(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NOTE_LENGTH);
}

/**
 * Detects which hosting platform is building from official CI env vars,
 * or from an explicit `--target=<host>` CLI flag.
 * Returns null on local builds without `--target` (so local builds never emit a paused page).
 */
export function detectTarget(env = process.env, argv = process.argv) {
  if (env.DEPLOY_GATE_DISABLE === 'true') {
    return null;
  }

  for (const arg of argv) {
    if (arg.startsWith('--target=')) {
      const value = arg.slice('--target='.length).trim().toLowerCase();
      return VALID_TARGETS.includes(value) ? value : null;
    }
  }

  if (env.NETLIFY === 'true') return 'netlify';
  if (env.VERCEL) return 'vercel';
  if (env.CF_PAGES) return 'cloudflare';
  if (env.GITHUB_ACTIONS === 'true') return 'github';
  return null;
}

/**
 * Reads `profile.json.deployPaused[target]` with strict fail-open semantics:
 * corrupt/missing file, non-object, unknown host, or non-boolean value => NOT paused.
 */
export function readPauseState(cwd, target) {
  if (!target || !VALID_TARGETS.includes(target)) {
    return { paused: false, title: 'This site', note: '' };
  }

  const profilePath = path.join(cwd, 'profile.json');
  if (!fs.existsSync(profilePath)) {
    return { paused: false, title: 'This site', note: '' };
  }

  let parsed;
  try {
    const raw = fs.readFileSync(profilePath, 'utf-8');
    parsed = JSON.parse(raw);
  } catch (err) {
    console.warn(`[deploy-gate] Could not parse profile.json (failing open): ${err.message}`);
    return { paused: false, title: 'This site', note: '' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    console.warn('[deploy-gate] profile.json is not a JSON object (failing open).');
    return { paused: false, title: 'This site', note: '' };
  }

  const pausedMap = parsed.deployPaused;
  const isPaused =
    pausedMap &&
    typeof pausedMap === 'object' &&
    !Array.isArray(pausedMap) &&
    pausedMap[target] === true;

  const rawTitle =
    typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : 'This site';
  const notesMap =
    parsed.deployPausedNotes &&
    typeof parsed.deployPausedNotes === 'object' &&
    !Array.isArray(parsed.deployPausedNotes)
      ? parsed.deployPausedNotes
      : null;
  const note = notesMap ? sanitizePausedNote(notesMap[target]) : '';

  return {
    paused: isPaused,
    title: rawTitle.slice(0, 80),
    note,
  };
}

/**
 * Renders a minimal, zero-JS, zero-hex-literal, zero-external-request maintenance page.
 * Uses CSS system colors (`color-scheme: light dark`, `Canvas`, `CanvasText`, `GrayText`)
 * and the project's monospace font stack. No links, no base-path assumptions.
 */
export function renderPausedHtml({ title = 'This site', note = '' } = {}) {
  const safeTitle = escapeHtml(title.trim() || 'This site');
  const safeNote = escapeHtml(sanitizePausedNote(note));
  const noteParagraph = safeNote ? `\n      <p class="note">${safeNote}</p>` : '';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <meta name="pomegranate-state" content="paused" />
    <meta name="color-scheme" content="light dark" />
    <title>${safeTitle} — Temporarily Paused</title>
    <style>
      :root {
        color-scheme: light dark;
      }
      * {
        box-sizing: border-box;
      }
      html,
      body {
        margin: 0;
        padding: 0;
        min-height: 100%;
        background: Canvas;
        color: CanvasText;
        font-family: ui-monospace, "JetBrains Mono", "Cascadia Code", "Fira Code", Consolas, monospace;
      }
      main {
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1.5rem;
      }
      .card {
        width: 100%;
        max-width: 34rem;
        border: 1px solid GrayText;
        border-radius: 0.5rem;
        padding: 2rem;
      }
      .eyebrow {
        margin: 0 0 0.75rem 0;
        font-size: 0.75rem;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: GrayText;
      }
      h1 {
        margin: 0 0 0.75rem 0;
        font-size: 1.35rem;
        line-height: 1.35;
      }
      p {
        margin: 0;
        font-size: 0.9rem;
        line-height: 1.6;
        color: GrayText;
      }
      .note {
        margin-top: 1rem;
        padding-top: 1rem;
        border-top: 1px solid GrayText;
        color: CanvasText;
      }
    </style>
  </head>
  <body>
    <main>
      <section class="card" aria-live="polite">
        <p class="eyebrow">Temporarily Paused</p>
        <h1>${safeTitle}</h1>
        <p>${escapeHtml(DEFAULT_PAUSED_MESSAGE)}</p>${noteParagraph}
      </section>
    </main>
  </body>
</html>
`;
}

/**
 * Replaces `dist/` with the paused maintenance bundle.
 * Never writes blog/, pagefind/, rss.xml, feed.xml, sitemap-index.xml, or _astro/.
 */
export function writePausedDist(distDir, target, meta = {}) {
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });

  const html = renderPausedHtml(meta);
  fs.writeFileSync(path.join(distDir, 'index.html'), html, 'utf-8');
  fs.writeFileSync(path.join(distDir, '404.html'), html, 'utf-8');
  fs.writeFileSync(path.join(distDir, 'robots.txt'), 'User-agent: *\nDisallow: /\n', 'utf-8');

  if (target === 'netlify' || target === 'cloudflare') {
    fs.writeFileSync(path.join(distDir, '_redirects'), '/* /index.html 200\n', 'utf-8');
  }
}

function resolveNodeCli(cwd, pkgName, fallbackRel) {
  const pkgJsonPath = path.join(cwd, 'node_modules', pkgName, 'package.json');
  if (fs.existsSync(pkgJsonPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
      const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.[pkgName];
      if (typeof bin === 'string') {
        const candidate = path.join(cwd, 'node_modules', pkgName, bin);
        if (fs.existsSync(candidate)) return candidate;
      }
    } catch {}
  }
  const fallback = path.join(cwd, 'node_modules', pkgName, fallbackRel);
  if (fs.existsSync(fallback)) return fallback;
  throw new Error(`Could not resolve CLI entry for "${pkgName}" in ${cwd}/node_modules`);
}

function runNodeCli(entry, args, cwd, env) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    cwd,
    env,
    stdio: 'inherit',
    shell: false,
  });
  if (result.error) {
    console.error(`[deploy-gate] Failed to run ${path.basename(entry)}: ${result.error.message}`);
    return 1;
  }
  return typeof result.status === 'number' ? result.status : 1;
}

export function runNormalBuild(cwd = process.cwd(), env = process.env) {
  const astroEntry = resolveNodeCli(cwd, 'astro', 'astro.js');
  const pagefindEntry = resolveNodeCli(cwd, 'pagefind', 'lib/runner/bin.cjs');

  const checkCode = runNodeCli(astroEntry, ['check'], cwd, env);
  if (checkCode !== 0) return checkCode;

  const buildCode = runNodeCli(astroEntry, ['build'], cwd, env);
  if (buildCode !== 0) return buildCode;

  return runNodeCli(pagefindEntry, ['--site', 'dist'], cwd, env);
}

export function main(argv = process.argv, env = process.env, cwd = process.cwd()) {
  const checkOnly = argv.includes('--check-only');
  const writePausedOnly = argv.includes('--write-paused');
  const target = detectTarget(env, argv);
  const state = readPauseState(cwd, target);

  if (checkOnly) {
    console.log(`target=${target || 'none'}`);
    console.log(`paused=${state.paused ? 'true' : 'false'}`);
    return 0;
  }

  if (writePausedOnly) {
    writePausedDist(path.join(cwd, 'dist'), target || 'github', state);
    console.log(
      `[deploy-gate] Wrote paused maintenance page to dist/ (target=${target || 'none'}).`
    );
    return 0;
  }

  if (state.paused) {
    writePausedDist(path.join(cwd, 'dist'), target, state);
    console.log(
      `[deploy-gate] Target "${target}" is PAUSED — emitted maintenance dist/ (skipped Astro build).`
    );
    return 0;
  }

  return runNormalBuild(cwd, env);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  process.exit(main(process.argv, process.env, process.cwd()));
}
