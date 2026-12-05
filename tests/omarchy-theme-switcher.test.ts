import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const domino = require('@mixmark-io/domino');
import {
  THEME_SEQUENCE,
  THEME_META,
  applyTheme,
  cycleTheme,
  isInputFocused,
  warmThemeFont,
  announceTheme,
  createThemeScroller,
} from '../src/lib/themes/switcher';

interface ViewTransitionDocument {
  startViewTransition?: (cb: () => void) => { finished: Promise<void> };
}

interface FontFaceDocument {
  fonts?: { load: (font: string) => Promise<unknown[]> };
}

describe('Omarchy-Style Theme Switcher Unit & Integration Tests', () => {
  let mockStorage: Record<string, string> = {};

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

    const win = domino.createWindow('<!DOCTYPE html><html><head></head><body></body></html>');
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
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      cb();
      return 1;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('Theme Sequence & Metadata', () => {
    it('contains all 7 themes in specified sequence', () => {
      expect(THEME_SEQUENCE).toEqual([
        'pomegranate',
        'catppuccin',
        'gruvbox',
        'solarized',
        'tokyo-night',
        'nord',
        'dracula',
      ]);
    });

    it('defines correct mode and font for Pomegranate (TUI) vs Community themes (Standard)', () => {
      expect(THEME_META.pomegranate.mode).toBe('tui');
      expect(THEME_META.pomegranate.font).toContain('Consolas');

      const communityThemes = [
        'catppuccin',
        'gruvbox',
        'solarized',
        'tokyo-night',
        'nord',
        'dracula',
      ] as const;
      for (const id of communityThemes) {
        expect(THEME_META[id].mode).toBe('standard');
        expect(THEME_META[id].accent).toMatch(/^#[0-9A-Fa-f]{6}$/);
      }
      expect(THEME_META.catppuccin.font).toContain('JetBrains Mono');
      expect(THEME_META.gruvbox.font).toContain('IBM Plex Mono');
      expect(THEME_META.solarized.font).toContain('Source Code Pro');
      expect(THEME_META['tokyo-night'].font).toContain('Cascadia Code');
      expect(THEME_META.nord.font).toContain('JetBrains Mono');
      expect(THEME_META.dracula.font).toContain('Fira Code');
    });
  });

  describe('Theme Application & Storage Persistence', () => {
    it('applies theme synchronously and persists to localStorage keys', async () => {
      const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

      await applyTheme('gruvbox', { announce: false });

      expect(document.documentElement.getAttribute('data-theme')).toBe('gruvbox');
      expect(document.documentElement.dataset.theme).toBe('gruvbox');
      expect(localStorage.getItem('theme-pack')).toBe('gruvbox');
      expect(localStorage.getItem('pomegranate_theme')).toBe('gruvbox');

      // Verify custom events dispatched for synchronized components
      expect(dispatchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'theme-pack-change',
          detail: { theme: 'gruvbox' },
        })
      );
      expect(dispatchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'pomegranate-theme',
          detail: 'gruvbox',
        })
      );
    });

    it('normalizes legacy "blogly" theme identifier to "pomegranate"', async () => {
      await applyTheme('blogly');
      expect(document.documentElement.getAttribute('data-theme')).toBe('pomegranate');
      expect(localStorage.getItem('theme-pack')).toBe('pomegranate');
    });

    it('falls back to "pomegranate" when invalid theme ID passed', async () => {
      await applyTheme('non-existent-theme');
      expect(document.documentElement.getAttribute('data-theme')).toBe('pomegranate');
    });
  });

  describe('Keyboard Cycling (cycleTheme)', () => {
    it('cycles sequentially through all 7 themes forward', async () => {
      await applyTheme('pomegranate');

      const expectedSequence = [
        'catppuccin',
        'gruvbox',
        'solarized',
        'tokyo-night',
        'nord',
        'dracula',
        'pomegranate',
      ];

      for (const expectedTheme of expectedSequence) {
        await cycleTheme(1);
        expect(document.documentElement.getAttribute('data-theme')).toBe(expectedTheme);
      }
    });

    it('cycles sequentially in reverse with direction: -1', async () => {
      await applyTheme('pomegranate');
      await cycleTheme(-1);
      expect(document.documentElement.getAttribute('data-theme')).toBe('dracula');

      await cycleTheme(-1);
      expect(document.documentElement.getAttribute('data-theme')).toBe('nord');
    });
  });

  describe('View Transition API & Progressive Fallbacks', () => {
    it('uses document.startViewTransition when available and motion is enabled', async () => {
      let callbackExecuted = false;
      const startViewTransitionMock = vi.fn().mockImplementation((cb: () => void) => {
        cb();
        callbackExecuted = true;
        return {
          finished: Promise.resolve(),
        };
      });

      (document as unknown as ViewTransitionDocument).startViewTransition = startViewTransitionMock;
      window.matchMedia = vi.fn().mockReturnValue({ matches: false } as unknown as MediaQueryList);

      await applyTheme('nord');

      expect(startViewTransitionMock).toHaveBeenCalledTimes(1);
      expect(callbackExecuted).toBe(true);
      expect(document.documentElement.getAttribute('data-theme')).toBe('nord');

      delete (document as unknown as ViewTransitionDocument).startViewTransition;
    });

    it('falls back to instant swap when document.startViewTransition is undefined', async () => {
      delete (document as unknown as ViewTransitionDocument).startViewTransition;

      await applyTheme('dracula');
      expect(document.documentElement.getAttribute('data-theme')).toBe('dracula');
    });

    it('bypasses startViewTransition when prefers-reduced-motion is active', async () => {
      const startViewTransitionMock = vi.fn();
      (document as unknown as ViewTransitionDocument).startViewTransition = startViewTransitionMock;

      window.matchMedia = vi.fn().mockImplementation((query: string) => {
        return {
          matches: query.includes('prefers-reduced-motion: reduce'),
        } as unknown as MediaQueryList;
      });

      await applyTheme('solarized');

      expect(startViewTransitionMock).not.toHaveBeenCalled();
      expect(document.documentElement.getAttribute('data-theme')).toBe('solarized');

      delete (document as unknown as ViewTransitionDocument).startViewTransition;
    });

    it('recovers gracefully and applies theme even if startViewTransition throws', async () => {
      (document as unknown as ViewTransitionDocument).startViewTransition = vi
        .fn()
        .mockImplementation(() => {
          throw new Error('Transition rejected');
        });

      await applyTheme('tokyo-night');
      expect(document.documentElement.getAttribute('data-theme')).toBe('tokyo-night');

      delete (document as unknown as ViewTransitionDocument).startViewTransition;
    });
  });

  describe('Input Guarding (isInputFocused)', () => {
    it('detects input, textarea, select and contenteditable elements', () => {
      const input = document.createElement('input');
      const textarea = document.createElement('textarea');
      const select = document.createElement('select');
      const contentEditable = document.createElement('div');
      contentEditable.contentEditable = 'true';
      const button = document.createElement('button');

      [input, textarea, select, contentEditable, button].forEach((el: Node) =>
        document.body.appendChild(el)
      );

      expect(isInputFocused(input)).toBe(true);
      expect(isInputFocused(textarea)).toBe(true);
      expect(isInputFocused(select)).toBe(true);
      expect(isInputFocused(contentEditable)).toBe(true);
      expect(isInputFocused(button)).toBe(false);
      expect(isInputFocused(document.body)).toBe(false);
    });

    it('detects active command palette / search dialog', () => {
      const palette = document.createElement('div');
      palette.id = 'command-palette';
      palette.style.display = 'block';
      document.body.appendChild(palette);

      const regularDiv = document.createElement('div');
      document.body.appendChild(regularDiv);

      expect(isInputFocused(regularDiv)).toBe(true);

      palette.style.display = 'none';
      expect(isInputFocused(regularDiv)).toBe(false);
    });
  });

  describe('Accessibility & Live Region', () => {
    it('announces theme switch politely without disrupting screen reader', () => {
      announceTheme('Tokyo Night');
      const announcer = document.getElementById('theme-announcer');
      expect(announcer).not.toBeNull();
      expect(announcer?.getAttribute('aria-live')).toBe('polite');
      expect(announcer?.getAttribute('aria-atomic')).toBe('true');
      expect(announcer?.textContent).toBe('Theme changed to Tokyo Night');
    });
  });

  describe('Font Pre-Warming (warmThemeFont)', () => {
    it('attempts to pre-warm font without throwing', async () => {
      const fontDoc = document as unknown as FontFaceDocument;
      fontDoc.fonts = {
        load: vi.fn().mockResolvedValue([]),
      };

      await warmThemeFont('tokyo-night');
      expect(fontDoc.fonts.load).toHaveBeenCalledWith('1em "Cascadia Code"');

      // Pomegranate is Consolas (system), should skip
      await warmThemeFont('pomegranate');
      expect(fontDoc.fonts.load).not.toHaveBeenCalledWith('1em "Consolas"');
    });
  });

  describe('CSS Split-Wipe Transition Rules in global.css', () => {
    it('contains measured reference keyframes, properties, and mask rules', () => {
      const cssPath = path.resolve(process.cwd(), 'src/styles/global.css');
      const cssContent = fs.readFileSync(cssPath, 'utf-8');

      expect(cssContent).toContain('@property --theme-wipe');
      expect(cssContent).toContain('syntax: "<length-percentage>"');
      expect(cssContent).toContain('@keyframes theme-split-wipe');
      expect(cssContent).toContain('--theme-wipe: 80%');
      expect(cssContent).toContain(
        'animation: 0.2s cubic-bezier(0.7, 0, 1, 1) both theme-split-wipe'
      );
      expect(cssContent).toContain('linear-gradient(');
      expect(cssContent).toContain('100deg');
      expect(cssContent).toContain('calc(50% - var(--theme-wipe) + 1px)');
      expect(cssContent).toContain('calc(50% + var(--theme-wipe) - 1px)');
      expect(cssContent).toContain('prefers-reduced-motion: reduce');
      expect(cssContent).toContain(':root[data-astro-transition]::view-transition-old(root)');
      expect(cssContent).toContain('.no-transitions');
    });
  });

  describe('Theme Scroller Controller (Wheel & Trackpad Navigation)', () => {
    it('ignores wheel events and does not prevent default when overlay is closed', () => {
      const onNavigate = vi.fn();
      let isOpen = false;
      const scroller = createThemeScroller({
        isOpen: () => isOpen,
        onNavigate,
      });

      const preventDefault = vi.fn();
      const stopPropagation = vi.fn();

      const handled = scroller.handleWheel({
        deltaY: 100,
        deltaX: 0,
        preventDefault,
        stopPropagation,
      });

      expect(handled).toBe(false);
      expect(preventDefault).not.toHaveBeenCalled();
      expect(stopPropagation).not.toHaveBeenCalled();
      expect(onNavigate).not.toHaveBeenCalled();
    });

    it('navigates forward (+1) on positive deltaY (scroll down) when overlay is open', () => {
      const onNavigate = vi.fn();
      const scroller = createThemeScroller({
        isOpen: () => true,
        onNavigate,
      });

      const preventDefault = vi.fn();
      const stopPropagation = vi.fn();

      const handled = scroller.handleWheel({
        deltaY: 120,
        deltaX: 0,
        preventDefault,
        stopPropagation,
      });

      expect(handled).toBe(true);
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(stopPropagation).toHaveBeenCalledTimes(1);
      expect(onNavigate).toHaveBeenCalledWith(1);
    });

    it('navigates backward (-1) on negative deltaY (scroll up) when overlay is open', () => {
      const onNavigate = vi.fn();
      const scroller = createThemeScroller({
        isOpen: () => true,
        onNavigate,
      });

      const preventDefault = vi.fn();
      scroller.handleWheel({
        deltaY: -100,
        deltaX: 0,
        preventDefault,
      });

      expect(onNavigate).toHaveBeenCalledWith(-1);
    });

    it('supports horizontal scrolling (deltaX) for trackpads', () => {
      const onNavigate = vi.fn();
      const scroller = createThemeScroller({
        isOpen: () => true,
        onNavigate,
      });

      // Right swipe (forward)
      scroller.handleWheel({
        deltaY: 0,
        deltaX: 50,
      });
      expect(onNavigate).toHaveBeenCalledWith(1);

      // Left swipe (backward)
      const scrollerLeft = createThemeScroller({
        isOpen: () => true,
        onNavigate,
      });
      scrollerLeft.handleWheel({
        deltaY: 0,
        deltaX: -50,
      });
      expect(onNavigate).toHaveBeenCalledWith(-1);
    });

    it('normalizes Firefox deltaMode line units correctly', () => {
      const onNavigate = vi.fn();
      const scroller = createThemeScroller({
        isOpen: () => true,
        onNavigate,
        threshold: 30,
      });

      // deltaMode: 1 (lines), deltaY: 2 => 2 * 20 = 40 >= 30
      scroller.handleWheel({
        deltaY: 2,
        deltaX: 0,
        deltaMode: 1,
      });

      expect(onNavigate).toHaveBeenCalledWith(1);
    });

    it('throttles rapid continuous wheel bursts with cooldown', () => {
      const onNavigate = vi.fn();
      const scroller = createThemeScroller({
        isOpen: () => true,
        onNavigate,
        threshold: 30,
        cooldownMs: 200,
      });

      // First burst
      scroller.handleWheel({ deltaY: 100, deltaX: 0 });
      expect(onNavigate).toHaveBeenCalledTimes(1);

      // Immediate second burst (within cooldown)
      scroller.handleWheel({ deltaY: 100, deltaX: 0 });
      expect(onNavigate).toHaveBeenCalledTimes(1); // Throttled
    });

    it('fires the initial wheel navigation even when performance.now() is smaller than cooldownMs', () => {
      const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(50);
      try {
        const onNavigate = vi.fn();
        const scroller = createThemeScroller({
          isOpen: () => true,
          onNavigate,
          threshold: 30,
          cooldownMs: 200,
        });

        scroller.handleWheel({ deltaY: 100, deltaX: 0 });
        expect(onNavigate).toHaveBeenCalledTimes(1);

        nowSpy.mockReturnValue(120);
        scroller.handleWheel({ deltaY: 100, deltaX: 0 });
        expect(onNavigate).toHaveBeenCalledTimes(1); // Still within 200ms cooldown

        nowSpy.mockReturnValue(260);
        scroller.handleWheel({ deltaY: 100, deltaX: 0 });
        expect(onNavigate).toHaveBeenCalledTimes(2);
      } finally {
        nowSpy.mockRestore();
      }
    });

    it('resets accumulator when scrolling direction abruptly reverses', () => {
      const onNavigate = vi.fn();
      const scroller = createThemeScroller({
        isOpen: () => true,
        onNavigate,
        threshold: 30,
      });

      // Small forward scroll (below threshold 30)
      scroller.handleWheel({ deltaY: 20, deltaX: 0 });
      expect(onNavigate).not.toHaveBeenCalled();
      expect(scroller.getState().scrollDeltaAccumulator).toBe(20);

      // Reverse direction with strong backward scroll
      scroller.handleWheel({ deltaY: -40, deltaX: 0 });
      expect(onNavigate).toHaveBeenCalledWith(-1);
      expect(scroller.getState().scrollDeltaAccumulator).toBe(0);
    });

    it('clears state cleanly on reset()', () => {
      const scroller = createThemeScroller({
        isOpen: () => true,
        onNavigate: vi.fn(),
        threshold: 100,
      });

      scroller.handleWheel({ deltaY: 45, deltaX: 0 });
      expect(scroller.getState().scrollDeltaAccumulator).toBe(45);

      scroller.reset();
      expect(scroller.getState().scrollDeltaAccumulator).toBe(0);
      expect(scroller.getState().lastScrollTime).toBe(0);
    });
  });
});
