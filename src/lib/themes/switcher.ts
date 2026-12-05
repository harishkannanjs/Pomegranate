import type { ThemeId } from './types';

export const THEME_SEQUENCE: ThemeId[] = [
  'pomegranate',
  'catppuccin',
  'gruvbox',
  'solarized',
  'tokyo-night',
  'nord',
  'dracula',
];

export interface ThemeMetaItem {
  id: ThemeId;
  name: string;
  mode: 'tui' | 'standard';
  font: string;
  accent: string;
}

export const THEME_META: Record<ThemeId, ThemeMetaItem> = {
  pomegranate: {
    id: 'pomegranate',
    name: 'Pomegranate',
    mode: 'tui',
    font: 'Consolas, "Courier New", Courier, monospace',
    accent: '#E63956',
  },
  catppuccin: {
    id: 'catppuccin',
    name: 'Catppuccin',
    mode: 'standard',
    font: "'JetBrains Mono', monospace",
    accent: '#F5C2E7',
  },
  gruvbox: {
    id: 'gruvbox',
    name: 'Gruvbox',
    mode: 'standard',
    font: "'IBM Plex Mono', monospace",
    accent: '#FE8019',
  },
  solarized: {
    id: 'solarized',
    name: 'Solarized',
    mode: 'standard',
    font: "'Source Code Pro', monospace",
    accent: '#B58900',
  },
  'tokyo-night': {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    mode: 'standard',
    font: "'Cascadia Code', monospace",
    accent: '#BB9AF7',
  },
  nord: {
    id: 'nord',
    name: 'Nord',
    mode: 'standard',
    font: "'JetBrains Mono', monospace",
    accent: '#88C0D0',
  },
  dracula: {
    id: 'dracula',
    name: 'Dracula',
    mode: 'standard',
    font: "'Fira Code', monospace",
    accent: '#FF79C6',
  },
};

/**
 * Pre-warms the primary font family for the target theme before the transition begins.
 * Bounded by a 100ms timeout so the animation never stalls on network/disk.
 */
export async function warmThemeFont(themeId: string): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  const meta = THEME_META[themeId as ThemeId];
  if (!meta || themeId === 'pomegranate') return; // Consolas is a system font stack
  const primaryFont = meta.font.split(',')[0].replace(/['"]/g, '').trim();
  try {
    const { promise: timeoutPromise, resolve: resolveTimeout } = Promise.withResolvers<void>();
    setTimeout(resolveTimeout, 80);
    await Promise.race([
      document.fonts.load(`1em "${primaryFont}"`),
      timeoutPromise,
    ]);
  } catch {
    // Graceful fallback if font metrics API rejects
  }
}

/**
 * Checks whether user focus is currently inside an input, textarea, select, contenteditable,
 * or active modal dialog (e.g. search palette).
 */
export function isInputFocused(
  target: EventTarget | null = typeof document !== 'undefined' ? document.activeElement : null
): boolean {
  if (!target || !(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  const targetEl = target as HTMLElement;
  if (targetEl.isContentEditable || targetEl.contentEditable === 'true' || targetEl.getAttribute?.('contenteditable') === 'true') return true;
  if (target.closest?.('input, textarea, select, [contenteditable="true"]')) return true;

  // Search dialog / command palette active check
  const cmdPalette = document.getElementById('command-palette');
  if (cmdPalette && !cmdPalette.classList.contains('hidden') && cmdPalette.style.display !== 'none') {
    return true;
  }
  return false;
}

/**
 * Announce theme change through a polite live region for accessibility.
 */
export function announceTheme(themeName: string): void {
  if (typeof document === 'undefined') return;
  let announcer = document.getElementById('theme-announcer');
  if (!announcer) {
    announcer = document.createElement('div');
    announcer.id = 'theme-announcer';
    announcer.className = 'sr-only';
    announcer.setAttribute('aria-live', 'polite');
    announcer.setAttribute('aria-atomic', 'true');
    document.body.appendChild(announcer);
  }
  announcer.textContent = `Theme changed to ${themeName}`;
}

export interface ApplyThemeOptions {
  announce?: boolean;
  frosted?: boolean;
  variant?: 'dark' | 'light';
  mode?: 'dark' | 'light';
  onComplete?: () => void;
}

/**
 * Applies a theme with an Omarchy-style View Transition 100deg split-wipe animation.
 * Falls back to an instant synchronous swap if View Transitions are unsupported or
 * prefers-reduced-motion is active.
 */
export async function applyTheme(
  rawThemeId: string,
  options: ApplyThemeOptions = {}
): Promise<void> {
  if (typeof document === 'undefined') return;

  const themeId: ThemeId =
    rawThemeId === 'blogly'
      ? 'pomegranate'
      : (rawThemeId in THEME_META ? (rawThemeId as ThemeId) : 'pomegranate');

  const meta = THEME_META[themeId];
  if (!meta) return;

  // Preload font before transition snapshot
  await warmThemeFont(themeId);

  const docEl = document.documentElement;
  const currentTheme = docEl.getAttribute('data-theme') || 'pomegranate';

  // Even if already active, allow re-application if forced
  const executeThemeSwap = () => {
    docEl.classList.add('no-transitions');
    docEl.setAttribute('data-theme', themeId);
    docEl.setAttribute('data-theme-mode', meta.mode);
    docEl.setAttribute('data-theme-accent', meta.accent);
    if (docEl.dataset) {
      docEl.dataset.theme = themeId;
      docEl.dataset.themeMode = meta.mode;
      docEl.dataset.themeAccent = meta.accent;
    }

    const targetVariant = options.variant || options.mode;
    if (targetVariant) {
      docEl.setAttribute('data-mode', targetVariant);
      if (targetVariant === 'dark') {
        docEl.classList.add('dark');
      } else {
        docEl.classList.remove('dark');
      }
      try {
        localStorage.setItem('theme', targetVariant);
      } catch {}
    }

    const currentMode = docEl.getAttribute('data-mode') || (docEl.classList.contains('dark') ? 'dark' : 'light');

    try {
      localStorage.setItem('pomegranate:theme', themeId);
      localStorage.setItem('pomegranate_theme', themeId);
      localStorage.setItem('theme-pack', themeId);
      localStorage.removeItem('blogly_theme');
    } catch {}

    try {
      window.dispatchEvent(
        new CustomEvent('theme-change', {
          detail: { theme: themeId, mode: currentMode, preference: 'system' },
        })
      );
      window.dispatchEvent(
        new CustomEvent('theme-pack-change', { detail: { theme: themeId } })
      );
      window.dispatchEvent(
        new CustomEvent('pomegranate-theme', { detail: themeId })
      );
    } catch {}

    if (options.announce && currentTheme !== themeId) {
      announceTheme(meta.name);
    }

    // Double requestAnimationFrame ensures all style recalculations finish
    // before re-enabling standard transitions
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        docEl.classList.remove('no-transitions');
      });
    });
  };

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const supportsViewTransitions =
    typeof document.startViewTransition === 'function' && !prefersReducedMotion;

  if (!supportsViewTransitions) {
    executeThemeSwap();
    options.onComplete?.();
    return;
  }

  if (options.frosted) {
    docEl.classList.add('theme-wipe-frosted');
  }

  try {
    const transition = document.startViewTransition(() => {
      executeThemeSwap();
      options.onComplete?.();
    });

    const cleanup = () => {
      if (options.frosted) {
        docEl.classList.remove('theme-wipe-frosted');
      }
    };

    transition.finished.then(cleanup, cleanup);
  } catch {
    // If startViewTransition throws (e.g. invalid document state or aborted),
    // ensure theme swap still executes cleanly
    executeThemeSwap();
    if (options.frosted) {
      docEl.classList.remove('theme-wipe-frosted');
    }
    options.onComplete?.();
  }
}

/**
 * Cycles to the next or previous theme in the defined 7-theme sequence.
 */
export async function cycleTheme(
  direction: 1 | -1 = 1,
  options: ApplyThemeOptions = {}
): Promise<void> {
  if (typeof document === 'undefined') return;
  const currentTheme =
    document.documentElement.getAttribute('data-theme') ||
    localStorage.getItem('theme-pack') ||
    localStorage.getItem('pomegranate_theme') ||
    'pomegranate';

  const normalized = currentTheme === 'blogly' ? 'pomegranate' : currentTheme;
  const currentIndex = THEME_SEQUENCE.indexOf(normalized as ThemeId);
  const nextIndex =
    currentIndex >= 0
      ? (currentIndex + direction + THEME_SEQUENCE.length) % THEME_SEQUENCE.length
      : 0;

  const nextThemeId = THEME_SEQUENCE[nextIndex];
  await applyTheme(nextThemeId, { announce: true, ...options });
}

export interface ThemeScrollerOptions {
  threshold?: number;
  cooldownMs?: number;
  onNavigate: (direction: 1 | -1) => void;
  isOpen: () => boolean;
}

export interface ThemeScrollerWheelEvent {
  deltaY: number;
  deltaX: number;
  deltaMode?: number;
  preventDefault?: () => void;
  stopPropagation?: () => void;
}

/**
 * Creates an event controller for wheel/trackpad scrolling inside the theme switcher overlay.
 * Handles rate-limiting, momentum debouncing, line-mode normalization, and direction reversal.
 */
export function createThemeScroller(options: ThemeScrollerOptions) {
  let lastScrollTime = 0;
  let scrollDeltaAccumulator = 0;
  let scrollResetTimer: ReturnType<typeof setTimeout> | null = null;
  const threshold = options.threshold ?? 30;
  const cooldownMs = options.cooldownMs ?? 180;

  return {
    handleWheel: (e: ThemeScrollerWheelEvent): boolean => {
      if (!options.isOpen()) return false;
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();

      let deltaY = e.deltaY || 0;
      let deltaX = e.deltaX || 0;
      if (e.deltaMode === 1) {
        deltaY *= 20;
        deltaX *= 20;
      } else if (e.deltaMode === 2) {
        deltaY *= 600;
        deltaX *= 600;
      }

      const dominantDelta = Math.abs(deltaY) >= Math.abs(deltaX) ? deltaY : deltaX;
      if (Math.abs(dominantDelta) < 1) return true;

      if (
        scrollDeltaAccumulator !== 0 &&
        Math.sign(dominantDelta) !== Math.sign(scrollDeltaAccumulator)
      ) {
        scrollDeltaAccumulator = 0;
      }

      scrollDeltaAccumulator += dominantDelta;

      if (scrollResetTimer) clearTimeout(scrollResetTimer);
      scrollResetTimer = setTimeout(() => {
        scrollDeltaAccumulator = 0;
      }, 150);

      const now =
        typeof performance !== 'undefined' && performance.now
          ? performance.now()
          : Date.now();

      if (
        Math.abs(scrollDeltaAccumulator) >= threshold &&
        (lastScrollTime === 0 || now - lastScrollTime >= cooldownMs)
      ) {
        const direction = scrollDeltaAccumulator > 0 ? 1 : -1;
        options.onNavigate(direction);
        lastScrollTime = now;
        scrollDeltaAccumulator = 0;
      }
      return true;
    },
    reset: () => {
      lastScrollTime = 0;
      scrollDeltaAccumulator = 0;
      if (scrollResetTimer) {
        clearTimeout(scrollResetTimer);
        scrollResetTimer = null;
      }
    },
    getState: () => ({
      scrollDeltaAccumulator,
      lastScrollTime,
    }),
  };
}
