#!/usr/bin/env node
/**
 * scripts/emit-gh-pages-paused.mjs
 *
 * Zero-dependency generator invoked ONLY by `.github/workflows/deploy.yml`
 * when `.github/pages-paused` exists on the default branch.
 * Does NOT affect `package.json`, Netlify, Vercel, Cloudflare Pages, or local builds.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_PAUSED_MESSAGE =
  'This site is temporarily paused by the author. Please check back later.';
export const MAX_NOTE_LENGTH = 140;

export function escapeHtml(input) {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeNote(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NOTE_LENGTH);
}

export function readPausedMetadata(cwd = process.cwd()) {
  let title = 'This site';
  let note = '';

  const profilePath = path.join(cwd, 'profile.json');
  if (fs.existsSync(profilePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(profilePath, 'utf-8'));
      if (parsed && typeof parsed.title === 'string' && parsed.title.trim()) {
        title = parsed.title.trim().slice(0, 80);
      }
    } catch {}
  }

  const markerPath = path.join(cwd, '.github', 'pages-paused');
  if (fs.existsSync(markerPath)) {
    try {
      const raw = fs.readFileSync(markerPath, 'utf-8').trim();
      if (raw.startsWith('{')) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.note === 'string') {
          note = sanitizeNote(parsed.note);
        }
      }
    } catch {}
  }

  return { title, note };
}

export function renderPausedHtml({ title = 'This site', note = '' } = {}) {
  const safeTitle = escapeHtml(String(title || 'This site').trim() || 'This site');
  const safeNote = escapeHtml(sanitizeNote(note));
  const noteBlock = safeNote ? `\n      <p class="note">${safeNote}</p>` : '';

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
        <p>${escapeHtml(DEFAULT_PAUSED_MESSAGE)}</p>${noteBlock}
      </section>
    </main>
  </body>
</html>
`;
}

export function writePausedDist(cwd = process.cwd()) {
  const distDir = path.join(cwd, 'dist');
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });

  const meta = readPausedMetadata(cwd);
  const html = renderPausedHtml(meta);
  fs.writeFileSync(path.join(distDir, 'index.html'), html, 'utf-8');
  fs.writeFileSync(path.join(distDir, '404.html'), html, 'utf-8');
  fs.writeFileSync(path.join(distDir, 'robots.txt'), 'User-agent: *\nDisallow: /\n', 'utf-8');
  return meta;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  writePausedDist(process.cwd());
  console.log('[gh-pages-pause] Wrote zero-JS maintenance bundle to dist/.');
}
