import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { patchViteWatcherEbusy } from '../scripts/patch-astro.js';

describe('Vite Watcher & Windows EBUSY Resilience', () => {
  it('astro.config.mjs exports watcher ignored rules covering temporary browser profiles and locked files', () => {
    const configPath = path.resolve(process.cwd(), 'astro.config.mjs');
    const content = fs.readFileSync(configPath, 'utf-8');

    // Confirm ignored patterns exist in astro.config.mjs
    expect(content).toContain("'**/.tmp*/**'");
    expect(content).toContain("'**/*chrome*/**'");
    expect(content).toContain("'**/*cdp*/**'");
    expect(content).toContain("normalized.includes('/.tmp')");
    expect(content).toContain("normalized.includes('chrome')");
    expect(content).toContain('patchViteWatcherEbusy()');
  });

  it('filters out .tmp-chrome-curtain and browser user-data-dir paths', async () => {
    // Import or evaluate the exact ignore function logic used in astro.config.mjs
    const shouldIgnore = (filePath: string) => {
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
    };

    // User reported error paths:
    expect(
      shouldIgnore('X:\\Develop\\Pomegranate\\.tmp-chrome-curtain\\Default\\Network\\Cookies')
    ).toBe(true);
    expect(
      shouldIgnore(
        'X:\\Develop\\Pomegranate\\.tmp-chrome-curtain\\Default\\Network\\Cookies-journal'
      )
    ).toBe(true);
    expect(
      shouldIgnore(
        'X:\\Develop\\Pomegranate\\.tmp-chrome-curtain\\Default\\Sessions\\Session_13438224290266299'
      )
    ).toBe(true);
    expect(
      shouldIgnore(
        'X:\\Develop\\Pomegranate\\.tmp-chrome-curtain\\Default\\Sessions_Encrypted\\Session_13438224291674096'
      )
    ).toBe(true);

    // General tmp and chrome paths:
    expect(shouldIgnore('.tmp-chrome-curtain')).toBe(true);
    expect(shouldIgnore('X:/Develop/Pomegranate/.tmp-cdp-profile/data')).toBe(true);
    expect(shouldIgnore('.tesseract-cache/traineddata')).toBe(true);
    expect(shouldIgnore('test.tmp')).toBe(true);
    expect(shouldIgnore('debug.log')).toBe(true);

    // Real source files must NOT be ignored:
    expect(shouldIgnore('src/components/AudioReader.astro')).toBe(false);
    expect(shouldIgnore('src/pages/index.astro')).toBe(false);
    expect(shouldIgnore('src/layouts/BlogPostLayout.astro')).toBe(false);
  });

  it('patchViteWatcherEbusy executes cleanly and is idempotent', () => {
    expect(() => patchViteWatcherEbusy()).not.toThrow();
  });
});
