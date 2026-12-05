import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const domino = require('@mixmark-io/domino');

import {
  capturePageSnapshot,
  generateDynamicThemePreview,
  type PageSnapshot,
} from '../src/components/theme-carousel/dynamicPreview';
import { THEME_SEQUENCE } from '../src/lib/themes/switcher';

describe('Dynamic Page-Specific Theme Previews', () => {
  let win: any;

  beforeEach(() => {
    win = domino.createWindow(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Test Page Title — Pomegranate</title>
          <meta name="description" content="Custom page description for testing dynamic previews" />
        </head>
        <body>
          <main>
            <h1>Test Article Heading</h1>
            <p>This is the first paragraph of test article content.</p>
            <pre><code>const test = "dynamic code preview";</code></pre>
          </main>
        </body>
      </html>
    `);

    vi.stubGlobal('window', win);
    vi.stubGlobal('document', win.document);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('captures page title and content from current document', () => {
    const snapshot = capturePageSnapshot();
    expect(snapshot.title).toBe('Test Article Heading');
    expect(snapshot.description).toContain('Custom page description');
    expect(snapshot.codeSnippet).toContain('dynamic code preview');
  });

  it('generates non-empty preview data for all 7 themes in dark and light modes', () => {
    const snapshot: PageSnapshot = {
      title: 'Active Research Post',
      path: '/blog/active-research/',
      description: 'Dynamic post overview',
      author: 'Harish Kannan J S',
      date: 'Nov 03, 2026',
      tags: ['security', 'testing'],
      codeSnippet: 'const target = "live-preview";',
      isArticle: true,
    };

    for (const themeId of THEME_SEQUENCE) {
      for (const mode of ['dark', 'light'] as const) {
        const previewUrl = generateDynamicThemePreview(themeId, mode, snapshot);
        expect(previewUrl).toBeDefined();
        expect(typeof previewUrl).toBe('string');
        expect(previewUrl.length).toBeGreaterThan(0);
      }
    }
  });
});
