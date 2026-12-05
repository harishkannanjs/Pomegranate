import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const domino = require('@mixmark-io/domino');

import { THEME_SEQUENCE, THEME_META, applyTheme, announceTheme } from '../src/lib/themes/switcher';
import { THEME_PREVIEWS } from '../src/components/theme-carousel/manifest';

describe('Theme Switcher Parity Gate Matrix', () => {
  let mockStorage: Record<string, string> = {};
  let win: any;

  beforeEach(() => {
    mockStorage = {};
    const fakeLocalStorage = {
      getItem: vi.fn((key: string) => mockStorage[key] ?? null),
      setItem: vi.fn((key: string, value: string) => {
        mockStorage[key] = String(value);
      }),
      removeItem: vi.fn((key: string) => {
        delete mockStorage[key];
      }),
      clear: vi.fn(() => {
        mockStorage = {};
      }),
    };

    win = domino.createWindow('<!DOCTYPE html><html><head></head><body></body></html>');
    win.localStorage = fakeLocalStorage;
    win.document.documentElement.dataset = {};
    win.matchMedia = vi.fn().mockReturnValue({ matches: false });
    win.dispatchEvent = vi.fn().mockReturnValue(true);
    win.addEventListener = vi.fn();
    win.removeEventListener = vi.fn();
    win.requestAnimationFrame = (cb: () => void) => {
      cb();
      return 1;
    };

    vi.stubGlobal('window', win);
    vi.stubGlobal('document', win.document);
    vi.stubGlobal('localStorage', fakeLocalStorage);
    vi.stubGlobal('Element', win.Element);
    vi.stubGlobal('HTMLElement', win.HTMLElement);
    vi.stubGlobal(
      'CustomEvent',
      win.CustomEvent ||
        class CustomEvent {
          type: string;
          detail: any;
          constructor(type: string, params: any = {}) {
            this.type = type;
            this.detail = params.detail;
          }
        }
    );
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      cb();
      return 1;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('all 7 themes exist in THEME_SEQUENCE with correct mode and metadata', () => {
    expect(THEME_SEQUENCE).toEqual([
      'pomegranate',
      'catppuccin',
      'gruvbox',
      'solarized',
      'tokyo-night',
      'nord',
      'dracula',
    ]);

    expect(THEME_META.pomegranate.mode).toBe('tui');
    expect(THEME_META.pomegranate.accent).toBe('#E63956');

    const standardThemes = [
      'catppuccin',
      'gruvbox',
      'solarized',
      'tokyo-night',
      'nord',
      'dracula',
    ] as const;
    for (const id of standardThemes) {
      expect(THEME_META[id].mode).toBe('standard');
      expect(THEME_META[id].accent).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  it('every theme applies correctly with data attributes, storage keys, and events', async () => {
    for (const themeId of THEME_SEQUENCE) {
      const meta = THEME_META[themeId];
      win.dispatchEvent = vi.fn();

      await applyTheme(themeId, { mode: 'dark' });

      // Document attributes
      const docEl = win.document.documentElement;
      expect(docEl.getAttribute('data-theme')).toBe(themeId);
      expect(docEl.getAttribute('data-theme-mode')).toBe(meta.mode);
      expect(docEl.getAttribute('data-theme-accent')).toBe(meta.accent);
      expect(docEl.classList.contains('dark')).toBe(true);

      // Storage persistence
      expect(mockStorage['pomegranate:theme']).toBe(themeId);
      expect(mockStorage['pomegranate_theme']).toBe(themeId);
      expect(mockStorage['theme-pack']).toBe(themeId);

      // Events dispatched
      expect(win.dispatchEvent).toHaveBeenCalled();
    }
  });

  it('correctly toggles light and dark modes across TUI and Standard themes', async () => {
    // 1. TUI (Pomegranate) in Light mode
    await applyTheme('pomegranate', { variant: 'light' });
    expect(win.document.documentElement.getAttribute('data-theme')).toBe('pomegranate');
    expect(win.document.documentElement.getAttribute('data-theme-mode')).toBe('tui');
    expect(win.document.documentElement.getAttribute('data-mode')).toBe('light');
    expect(win.document.documentElement.classList.contains('dark')).toBe(false);

    // 2. Standard (Catppuccin) in Light mode
    await applyTheme('catppuccin', { variant: 'light' });
    expect(win.document.documentElement.getAttribute('data-theme')).toBe('catppuccin');
    expect(win.document.documentElement.getAttribute('data-theme-mode')).toBe('standard');
    expect(win.document.documentElement.getAttribute('data-mode')).toBe('light');
    expect(win.document.documentElement.classList.contains('dark')).toBe(false);

    // 3. Switch back to Dark mode
    await applyTheme('catppuccin', { variant: 'dark' });
    expect(win.document.documentElement.getAttribute('data-mode')).toBe('dark');
    expect(win.document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('legacy theme aliases (blogly) resolve to pomegranate', async () => {
    await applyTheme('blogly');
    expect(win.document.documentElement.getAttribute('data-theme')).toBe('pomegranate');
    expect(win.document.documentElement.getAttribute('data-theme-mode')).toBe('tui');
    expect(mockStorage['pomegranate:theme']).toBe('pomegranate');
  });

  it('theme announcer politely updates live region', () => {
    announceTheme('Pomegranate');
    const announcer = win.document.getElementById('theme-announcer');
    expect(announcer).toBeDefined();
    expect(announcer?.textContent).toContain('Pomegranate');
    expect(announcer?.getAttribute('aria-live')).toBe('polite');
  });

  it('all 14 preview items are mapped in manifest with valid dimensions and hashes', () => {
    expect(THEME_PREVIEWS.length).toBe(14);
    for (const preview of THEME_PREVIEWS) {
      expect(preview.width).toBe(1024);
      expect(preview.height).toBe(640);
      expect(preview.src).toMatch(/^\/theme-previews\/.*\.webp$/);
      expect(preview.sha256).toHaveLength(64);
      expect(preview.tokenHash).toHaveLength(64);
      expect(preview.fontFallback).toBe(false);
    }
  });
});
