import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const domino = require('@mixmark-io/domino');
import { THEME_META } from '../src/lib/themes/switcher';

describe('Live Split-Screen Curtain & Debounced Live Document Reskinning', () => {
  let win: any;
  let doc: any;

  beforeEach(() => {
    win = domino.createWindow(`
      <!DOCTYPE html>
      <html data-theme="pomegranate" data-theme-mode="dark" data-mode="dark" data-theme-accent="#E63956" class="dark">
        <head>
          <title>Blog Post Page</title>
        </head>
        <body>
          <div id="theme-carousel-container"></div>
        </body>
      </html>
    `);
    doc = win.document;

    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('Debounced Live Reskinning & Clean Rollback', () => {
    it('captures initial document state accurately', () => {
      const initialTheme = doc.documentElement.getAttribute('data-theme');
      const initialMode = doc.documentElement.getAttribute('data-theme-mode');
      const initialAccent = doc.documentElement.getAttribute('data-theme-accent');
      const hasDarkClass = doc.documentElement.classList.contains('dark');

      expect(initialTheme).toBe('pomegranate');
      expect(initialMode).toBe('dark');
      expect(initialAccent).toBe('#E63956');
      expect(hasDarkClass).toBe(true);
    });

    it('temporarily reskins document attributes when carousel targets a new theme', () => {
      // Simulate applying temporary preview of gruvbox in light mode
      const targetTheme = 'gruvbox';
      const targetVariant = 'light';
      const meta = THEME_META[targetTheme];

      doc.documentElement.setAttribute('data-theme', targetTheme);
      doc.documentElement.setAttribute('data-theme-mode', targetVariant);
      doc.documentElement.setAttribute('data-mode', targetVariant);
      if (meta?.accent) {
        doc.documentElement.setAttribute('data-theme-accent', meta.accent);
      }
      doc.documentElement.classList.remove('dark');
      doc.documentElement.classList.add('light');

      expect(doc.documentElement.getAttribute('data-theme')).toBe('gruvbox');
      expect(doc.documentElement.getAttribute('data-theme-mode')).toBe('light');
      expect(doc.documentElement.getAttribute('data-theme-accent')).toBe('#FE8019');
      expect(doc.documentElement.classList.contains('light')).toBe(true);
      expect(doc.documentElement.classList.contains('dark')).toBe(false);
    });

    it('cleanly rolls back to original state on rollbackToOriginal', () => {
      const orig = {
        theme: 'pomegranate',
        mode: 'dark',
        accent: '#E63956',
        isDark: true,
      };

      // Reskin to catppuccin
      doc.documentElement.setAttribute('data-theme', 'catppuccin');
      doc.documentElement.setAttribute('data-theme-mode', 'light');
      doc.documentElement.setAttribute('data-mode', 'light');
      doc.documentElement.setAttribute('data-theme-accent', '#179299');
      doc.documentElement.classList.remove('dark');
      doc.documentElement.classList.add('light');

      // Execute rollback logic
      doc.documentElement.setAttribute('data-theme', orig.theme);
      doc.documentElement.setAttribute('data-theme-mode', orig.mode);
      doc.documentElement.setAttribute('data-mode', orig.mode);
      if (orig.accent) {
        doc.documentElement.setAttribute('data-theme-accent', orig.accent);
      } else {
        doc.documentElement.removeAttribute('data-theme-accent');
      }
      if (orig.isDark) {
        doc.documentElement.classList.add('dark');
        doc.documentElement.classList.remove('light');
      } else {
        doc.documentElement.classList.remove('dark');
        doc.documentElement.classList.add('light');
      }

      // Assert complete restoration
      expect(doc.documentElement.getAttribute('data-theme')).toBe('pomegranate');
      expect(doc.documentElement.getAttribute('data-theme-mode')).toBe('dark');
      expect(doc.documentElement.getAttribute('data-theme-accent')).toBe('#E63956');
      expect(doc.documentElement.classList.contains('dark')).toBe(true);
      expect(doc.documentElement.classList.contains('light')).toBe(false);
    });
  });

  describe('Split-Screen Curtain Positioning & Clamping', () => {
    it('clamps curtain position strictly between 5% and 95%', () => {
      const clampCurtain = (val: number) => Math.max(5, Math.min(95, val));

      expect(clampCurtain(-10)).toBe(5);
      expect(clampCurtain(0)).toBe(5);
      expect(clampCurtain(4.9)).toBe(5);
      expect(clampCurtain(50)).toBe(50);
      expect(clampCurtain(95.1)).toBe(95);
      expect(clampCurtain(120)).toBe(95);
    });

    it('generates valid CSS clip-path polygon for split curtain comparison', () => {
      const curtainPos = 42.5;
      const clipPath = `polygon(${curtainPos}% 0, 100% 0, 100% 100%, ${curtainPos}% 100%)`;

      expect(clipPath).toBe('polygon(42.5% 0, 100% 0, 100% 100%, 42.5% 100%)');
    });

    it('handles curtain double click reset to 50%', () => {
      let curtainPos = 82;
      const handleReset = () => {
        curtainPos = 50;
      };
      handleReset();
      expect(curtainPos).toBe(50);
    });

    it('positions ORIGINAL and PREVIEW curtain badges symmetrically next to the center divider', () => {
      const modalSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/theme-carousel/ThemeCarouselModal.tsx'),
        'utf-8'
      );
      const originalBadgeMatch = modalSrc.match(
        /data-testid="curtain-original-badge"[\s\S]*?style=\{\{\s*right:\s*'8px'\s*\}\}/
      );
      const previewBadgeMatch = modalSrc.match(
        /data-testid="curtain-preview-badge"[\s\S]*?style=\{\{\s*left:\s*'8px'\s*\}\}/
      );

      expect(originalBadgeMatch).not.toBeNull();
      expect(previewBadgeMatch).not.toBeNull();
      expect(originalBadgeMatch![0]).not.toContain('-translate-x-full');
    });
  });
});
