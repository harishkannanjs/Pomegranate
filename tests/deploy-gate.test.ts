import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_PAUSED_MESSAGE,
  MAX_NOTE_LENGTH,
  VALID_TARGETS,
  detectTarget,
  escapeHtml,
  readPauseState,
  renderPausedHtml,
  sanitizePausedNote,
  writePausedDist,
} from '../scripts/deploy-gate.mjs';

const tempDirs: string[] = [];

function makeTempDir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-gate-test-'));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

describe('scripts/deploy-gate.mjs', () => {
  it('detects all 4 CI platforms, honors DEPLOY_GATE_DISABLE, and stays null locally', () => {
    expect(detectTarget({}, ['node', 'deploy-gate.mjs'])).toBeNull();
    expect(detectTarget({ NETLIFY: 'true' }, ['node', 'deploy-gate.mjs'])).toBe('netlify');
    expect(detectTarget({ VERCEL: '1' }, ['node', 'deploy-gate.mjs'])).toBe('vercel');
    expect(detectTarget({ CF_PAGES: '1' }, ['node', 'deploy-gate.mjs'])).toBe('cloudflare');
    expect(detectTarget({ GITHUB_ACTIONS: 'true' }, ['node', 'deploy-gate.mjs'])).toBe('github');
    expect(detectTarget({}, ['node', 'deploy-gate.mjs', '--target=netlify'])).toBe('netlify');
    expect(detectTarget({}, ['node', 'deploy-gate.mjs', '--target=unknown'])).toBeNull();
    expect(
      detectTarget({ GITHUB_ACTIONS: 'true', DEPLOY_GATE_DISABLE: 'true' }, [
        'node',
        'deploy-gate.mjs',
      ])
    ).toBeNull();
  });

  it('fails open on missing, corrupt, non-object profile.json, or non-boolean flags', () => {
    const dir = makeTempDir();
    expect(readPauseState(dir, 'netlify').paused).toBe(false);

    fs.writeFileSync(path.join(dir, 'profile.json'), '{not-json', 'utf-8');
    expect(readPauseState(dir, 'netlify').paused).toBe(false);

    fs.writeFileSync(path.join(dir, 'profile.json'), '[]', 'utf-8');
    expect(readPauseState(dir, 'netlify').paused).toBe(false);

    fs.writeFileSync(
      path.join(dir, 'profile.json'),
      JSON.stringify({ deployPaused: { netlify: 'true', vercel: 1, github: null } }),
      'utf-8'
    );
    expect(readPauseState(dir, 'netlify').paused).toBe(false);
    expect(readPauseState(dir, 'vercel').paused).toBe(false);
    expect(readPauseState(dir, 'github').paused).toBe(false);
  });

  it('isolates pause flags strictly per host across all 4 targets', () => {
    for (const pausedHost of VALID_TARGETS) {
      const dir = makeTempDir();
      fs.writeFileSync(
        path.join(dir, 'profile.json'),
        JSON.stringify({
          title: 'My Blog',
          deployPaused: { [pausedHost]: true },
          deployPausedNotes: { [pausedHost]: `Note for ${pausedHost}` },
        }),
        'utf-8'
      );

      for (const host of VALID_TARGETS) {
        const state = readPauseState(dir, host);
        expect(state.paused).toBe(host === pausedHost);
        if (host === pausedHost) {
          expect(state.note).toBe(`Note for ${pausedHost}`);
        }
      }
    }
  });

  it('renders zero-JS, zero-hex, zero-external-request paused HTML and escapes XSS + strips newlines', () => {
    const xss = '<script>alert("xss")</script>\nline2\r\n<b>bold</b>';
    const note = sanitizePausedNote(xss);
    expect(note).not.toMatch(/[\r\n]/);
    expect(note.length).toBeLessThanOrEqual(MAX_NOTE_LENGTH);

    const longNote = sanitizePausedNote('a'.repeat(300));
    expect(longNote.length).toBe(MAX_NOTE_LENGTH);

    const html = renderPausedHtml({ title: '<img src=x onerror=alert(1)>', note: xss });
    expect(html).toContain('content="noindex, nofollow"');
    expect(html).toContain('content="paused"');
    expect(html).toContain(escapeHtml(DEFAULT_PAUSED_MESSAGE));
    expect(html).toContain('color-scheme: light dark');
    expect(html).toContain('Canvas');
    expect(html).toContain('CanvasText');
    expect(html).toContain('GrayText');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<a ');
    expect(html).not.toMatch(/https?:\/\//i);
    // No hex color literals in CSS or markup
    const styleBlock = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    expect(styleBlock).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('writePausedDist replaces stale blog artifacts with maintenance bundle', () => {
    const dir = makeTempDir();
    const dist = path.join(dir, 'dist');
    fs.mkdirSync(path.join(dist, 'blog'), { recursive: true });
    fs.mkdirSync(path.join(dist, 'pagefind'), { recursive: true });
    fs.writeFileSync(path.join(dist, 'blog', 'secret.html'), 'old post', 'utf-8');
    fs.writeFileSync(path.join(dist, 'rss.xml'), '<rss/>', 'utf-8');

    writePausedDist(dist, 'netlify', { title: 'Test Blog', note: 'Back Monday' });
    expect(fs.existsSync(path.join(dist, 'blog'))).toBe(false);
    expect(fs.existsSync(path.join(dist, 'pagefind'))).toBe(false);
    expect(fs.existsSync(path.join(dist, 'rss.xml'))).toBe(false);
    expect(fs.existsSync(path.join(dist, 'index.html'))).toBe(true);
    expect(fs.existsSync(path.join(dist, '404.html'))).toBe(true);
    expect(fs.readFileSync(path.join(dist, 'index.html'), 'utf-8')).toBe(
      fs.readFileSync(path.join(dist, '404.html'), 'utf-8')
    );
    expect(fs.readFileSync(path.join(dist, 'robots.txt'), 'utf-8')).toContain('Disallow: /');
    expect(fs.readFileSync(path.join(dist, '_redirects'), 'utf-8')).toContain('/* /index.html 200');

    // GitHub Pages does not emit _redirects
    const ghDist = path.join(dir, 'dist-gh');
    writePausedDist(ghDist, 'github', { title: 'Test Blog' });
    expect(fs.existsSync(path.join(ghDist, '_redirects'))).toBe(false);
    expect(fs.existsSync(path.join(ghDist, '404.html'))).toBe(true);
  });
});
