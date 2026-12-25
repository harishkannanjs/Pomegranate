import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import FlexCarousel, { type FlexCarouselItem } from './FlexCarousel';
import { THEME_SEQUENCE, THEME_META, applyTheme } from '../../lib/themes/switcher';
import {
  captureLivePagePreviews,
  capturePageSnapshot,
  generateDynamicThemePreview,
  getSyncCachedLivePagePreviews,
  type PageSnapshot,
} from './dynamicPreview';

export interface ThemeCarouselModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTheme?: string;
  initialVariant?: 'dark' | 'light';
  onApplied?: (theme: string, variant: 'dark' | 'light') => void;
}

export const ThemeCarouselModal: React.FC<ThemeCarouselModalProps> = ({
  isOpen,
  onClose,
  initialTheme,
  initialVariant,
  onApplied,
}) => {
  const modalRef = useRef<HTMLDivElement>(null);
  const triggerElementRef = useRef<HTMLElement | null>(null);

  // Original document state reference for clean rollback on Escape/Cancel
  const originalStateRef = useRef({
    theme: 'pomegranate',
    themeMode: 'tui' as string | null,
    mode: 'dark',
    accent: '',
    isDark: true,
    bodyMode: null as string | null,
    bodyScheme: null as string | null,
  });

  // Debounce timer for live document reskinning
  const reskinTimerRef = useRef<number | undefined>(undefined);

  // Active theme and mode from document or props
  const [activeThemeId, setActiveThemeId] = useState<string>(() => {
    if (initialTheme) return initialTheme;
    if (typeof document !== 'undefined') {
      return document.documentElement.getAttribute('data-theme') || 'pomegranate';
    }
    return 'pomegranate';
  });

  const [activeVariant, setActiveVariant] = useState<'dark' | 'light'>(() => {
    if (initialVariant) return initialVariant;
    if (typeof document !== 'undefined') {
      return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    }
    return 'dark';
  });

  // Current view variant for previews
  const [previewVariant, setPreviewVariant] = useState<'dark' | 'light'>(activeVariant);

  // Dynamic snapshot of the current page where user initiated switcher
  const [pageSnapshot, setPageSnapshot] = useState<PageSnapshot>(() => capturePageSnapshot());

  // Live rendered DOM-to-Canvas captures keyed by variant ('dark' | 'light'), seeded synchronously from memory cache
  const [livePreviewsByVariant, setLivePreviewsByVariant] = useState<
    Partial<Record<'dark' | 'light', Record<string, string>>>
  >(() => {
    const seeded: Partial<Record<'dark' | 'light', Record<string, string>>> = {};
    const darkHit = getSyncCachedLivePagePreviews('dark');
    const lightHit = getSyncCachedLivePagePreviews('light');
    if (darkHit) seeded.dark = darkHit;
    if (lightHit) seeded.light = lightHit;
    return seeded;
  });

  // Initial index in sequence
  const initialIndex = useMemo(() => {
    const idx = THEME_SEQUENCE.indexOf(activeThemeId as any);
    return idx >= 0 ? idx : 0;
  }, [activeThemeId]);

  // Centered carousel index
  const [centeredIndex, setCenteredIndex] = useState<number>(initialIndex);

  // WebGL2 support detection
  const [hasWebGL2, setHasWebGL2] = useState<boolean>(true);

  // View mode: 3D carousel vs accessible list view
  const [viewMode, setViewMode] = useState<'carousel' | 'list'>('carousel');

  // Split-screen curtain drag state
  const [curtainActive, setCurtainActive] = useState<boolean>(false);
  const [curtainX, setCurtainX] = useState<number>(50); // percentage 5 - 95
  const [isDraggingCurtain, setIsDraggingCurtain] = useState<boolean>(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const carouselContainerRef = useRef<HTMLDivElement | null>(null);

  // Zoom & Morphing selection states
  const [isZoomedIn, setIsZoomedIn] = useState<boolean>(false);
  const [isMorphing, setIsMorphing] = useState<boolean>(false);
  const [morphStage, setMorphStage] = useState<number>(0);
  const lastStepTimeRef = useRef<number>(0);

  // Applying transition state
  const [isApplying, setIsApplying] = useState<boolean>(false);
  const [announcement, setAnnouncement] = useState<string>('');

  // Responsive card height
  const [cardHeight, setCardHeight] = useState<number>(0.55);

  // Active site mode for chrome styling
  const currentMode = THEME_META[activeThemeId as keyof typeof THEME_META]?.mode || 'tui';
  const isTui = currentMode === 'tui';

  // Centered theme details
  const centeredThemeId = THEME_SEQUENCE[centeredIndex] || 'pomegranate';
  const centeredMeta = THEME_META[centeredThemeId as keyof typeof THEME_META] || THEME_META.pomegranate;
  const isCenteredThemeActive = centeredThemeId === activeThemeId && previewVariant === activeVariant;

  // Clean rollback to original theme and mode
  const rollbackToOriginal = useCallback(() => {
    clearTimeout(reskinTimerRef.current);
    reskinTimerRef.current = undefined;
    if (typeof document === 'undefined') return;

    const orig = originalStateRef.current;
    document.documentElement.setAttribute('data-theme', orig.theme);
    if (orig.themeMode !== null) {
      document.documentElement.setAttribute('data-theme-mode', orig.themeMode);
    } else {
      document.documentElement.removeAttribute('data-theme-mode');
    }
    document.documentElement.setAttribute('data-mode', orig.mode);
    if (orig.accent) {
      document.documentElement.setAttribute('data-theme-accent', orig.accent);
    } else {
      document.documentElement.removeAttribute('data-theme-accent');
    }
    if (orig.isDark) {
      document.documentElement.classList.add('dark');
      document.documentElement.classList.remove('light');
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.classList.add('light');
    }
    if (document.body) {
      if (orig.bodyMode !== null) {
        document.body.setAttribute('data-mode', orig.bodyMode);
      } else {
        document.body.removeAttribute('data-mode');
      }
      if (orig.bodyScheme !== null) {
        document.body.setAttribute('data-scheme', orig.bodyScheme);
      } else {
        document.body.removeAttribute('data-scheme');
      }
    }
  }, []);

  // Safe close handler that always rolls back unless explicitly committed
  const handleClose = useCallback(() => {
    rollbackToOriginal();
    onClose();
  }, [rollbackToOriginal, onClose]);

  // Step carousel or list index left/right strictly to immediate neighbour
  const stepCarousel = useCallback(
    (direction: 'left' | 'right') => {
      const now = performance.now();
      // Enforce clean discrete stepping to immediate neighbour without fast/random skipping
      if (now - lastStepTimeRef.current < 260) {
        return;
      }
      lastStepTimeRef.current = now;

      // Close zoom if navigating
      setIsZoomedIn(false);

      if (viewMode === 'carousel' && hasWebGL2) {
        const carouselEl =
          carouselContainerRef.current?.querySelector<HTMLElement>('[aria-roledescription="carousel"]') ||
          modalRef.current?.querySelector<HTMLElement>('[aria-roledescription="carousel"]');
        if (carouselEl) {
          const evt = new KeyboardEvent('keydown', {
            key: direction === 'left' ? 'ArrowLeft' : 'ArrowRight',
            bubbles: true,
            cancelable: true,
          });
          Object.defineProperty(evt, '__carouselStep', { value: true });
          carouselEl.dispatchEvent(evt);
          return;
        }
      }
      // Fallback for list view or unmounted carousel
      if (direction === 'left') {
        setCenteredIndex((prev) => (prev - 1 + THEME_SEQUENCE.length) % THEME_SEQUENCE.length);
      } else {
        setCenteredIndex((prev) => (prev + 1) % THEME_SEQUENCE.length);
      }
    },
    [viewMode, hasWebGL2]
  );

  // Morphing zoom-in selection transition & theme apply
  const triggerMorphAndApply = useCallback(async () => {
    if (isApplying || isMorphing) return;
    setIsApplying(true);
    setIsMorphing(true);
    setMorphStage(0);

    clearTimeout(reskinTimerRef.current);
    reskinTimerRef.current = undefined;

    const targetTheme = centeredThemeId;
    const targetVariant = previewVariant;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      await applyTheme(targetTheme, {
        variant: targetVariant,
        announce: true,
      });
      setActiveThemeId(targetTheme);
      setActiveVariant(targetVariant);
      setAnnouncement(`Theme applied: ${centeredMeta.name} (${targetVariant})`);
      originalStateRef.current = {
        theme: targetTheme,
        themeMode: centeredMeta.mode,
        mode: targetVariant,
        accent: centeredMeta?.accent || '',
        isDark: targetVariant === 'dark',
        bodyMode: document.body?.hasAttribute('data-mode') ? centeredMeta.mode : null,
        bodyScheme: document.body?.hasAttribute('data-scheme') ? targetVariant : null,
      };
      if (onApplied) onApplied(targetTheme, targetVariant);
      setIsApplying(false);
      setIsMorphing(false);
      onClose();
      return;
    }

    // Step 1: Expand preview to full screen with blooming zoom
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setMorphStage(1);
      });
    });

    // Apply the theme to underlying document so it's live when the preview blends out
    await applyTheme(targetTheme, {
      variant: targetVariant,
      announce: true,
    });
    setActiveThemeId(targetTheme);
    setActiveVariant(targetVariant);
    setAnnouncement(`Theme applied: ${centeredMeta.name} (${targetVariant})`);
    originalStateRef.current = {
      theme: targetTheme,
      themeMode: centeredMeta.mode,
      mode: targetVariant,
      accent: centeredMeta?.accent || '',
      isDark: targetVariant === 'dark',
      bodyMode: document.body?.hasAttribute('data-mode') ? centeredMeta.mode : null,
      bodyScheme: document.body?.hasAttribute('data-scheme') ? targetVariant : null,
    };
    if (onApplied) onApplied(targetTheme, targetVariant);

    // Step 2: Dissolve the preview so the newly themed live page blends in
    setTimeout(() => {
      setMorphStage(2);
    }, 400);

    // Step 3: Unmount and close cleanly
    setTimeout(() => {
      setIsApplying(false);
      setIsMorphing(false);
      setIsZoomedIn(false);
      onClose();
    }, 620);
  }, [
    isApplying,
    isMorphing,
    centeredThemeId,
    previewVariant,
    centeredMeta,
    onApplied,
    onClose,
  ]);

  const handleApply = triggerMorphAndApply;

  // Check WebGL2 and view preference on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;

    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2');
      if (!gl) {
        setHasWebGL2(false);
        setViewMode('list');
      }
    } catch {
      setHasWebGL2(false);
      setViewMode('list');
    }

    try {
      const savedView = localStorage.getItem('pomegranate:theme_view_mode');
      if (savedView === 'list') {
        setViewMode('list');
      }
    } catch {}

    // Responsive viewport detection
    const updateDimensions = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (h < 500 && w > h) {
        setCardHeight(0.62); // Phone landscape
      } else if (w < 640) {
        setCardHeight(0.54); // Mobile portrait
      } else if (w < 1024) {
        setCardHeight(0.58); // Tablet
      } else {
        setCardHeight(0.58); // Desktop
      }
    };

    updateDimensions();
    window.addEventListener('resize', updateDimensions);
    return () => window.removeEventListener('resize', updateDimensions);
  }, []);

  // Sync state and capture live page snapshot when modal opens
  useEffect(() => {
    if (!isOpen) {
      setLivePreviewsByVariant({});
      return;
    }

    // Record original state for clean rollback
    const docTheme = document.documentElement.getAttribute('data-theme') || 'pomegranate';
    const docThemeMode = document.documentElement.getAttribute('data-theme-mode');
    const docMode =
      document.documentElement.getAttribute('data-mode') ||
      (document.documentElement.classList.contains('dark') ? 'dark' : 'light');
    const docAccent = document.documentElement.getAttribute('data-theme-accent') || '';
    const docIsDark = document.documentElement.classList.contains('dark');
    const bodyMode = document.body?.getAttribute('data-mode') ?? null;
    const bodyScheme = document.body?.getAttribute('data-scheme') ?? null;
    originalStateRef.current = {
      theme: docTheme,
      themeMode: docThemeMode,
      mode: docMode,
      accent: docAccent,
      isDark: docIsDark,
      bodyMode,
      bodyScheme,
    };

    // Seed synchronously from in-memory cache if page state already pre-warmed; otherwise fetch from IndexedDB/capture
    const seeded: Partial<Record<'dark' | 'light', Record<string, string>>> = {};
    const darkHit = getSyncCachedLivePagePreviews('dark');
    const lightHit = getSyncCachedLivePagePreviews('light');
    if (darkHit) seeded.dark = darkHit;
    if (lightHit) seeded.light = lightHit;
    setLivePreviewsByVariant(seeded);

    // Capture the exact page state where user opened the theme switcher
    setPageSnapshot(capturePageSnapshot());

    // Save previously focused element to return focus on close
    triggerElementRef.current = document.activeElement as HTMLElement | null;

    setActiveThemeId(docTheme);
    setActiveVariant(docIsDark ? 'dark' : 'light');
    setPreviewVariant(docIsDark ? 'dark' : 'light');

    const idx = THEME_SEQUENCE.indexOf(docTheme as any);
    const resolvedIdx = idx >= 0 ? idx : 0;
    setCenteredIndex(resolvedIdx);

    // Body scroll lock
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = originalOverflow;
      // Return focus to trigger
      if (triggerElementRef.current && typeof triggerElementRef.current.focus === 'function') {
        triggerElementRef.current.focus();
      }
    };
  }, [isOpen]);

  // Capture authentic live-rendered previews of the currently visited page for each variant
  useEffect(() => {
    if (!isOpen) return;
    if (livePreviewsByVariant[previewVariant]) return;

    let cancelled = false;
    captureLivePagePreviews(previewVariant)
      .then((captured) => {
        if (cancelled) return;
        setLivePreviewsByVariant((prev) => ({
          ...prev,
          [previewVariant]: captured,
        }));
      })
      .catch(() => {
        if (cancelled) return;
        const snapshot = pageSnapshot || capturePageSnapshot();
        const fallback: Record<string, string> = {};
        for (const id of THEME_SEQUENCE) {
          fallback[id] = generateDynamicThemePreview(id, previewVariant, snapshot);
        }
        setLivePreviewsByVariant((prev) => ({
          ...prev,
          [previewVariant]: fallback,
        }));
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, previewVariant, livePreviewsByVariant, pageSnapshot]);

  // Debounced live document reskinning on centered carousel change
  useEffect(() => {
    if (!isOpen || curtainActive) return;

    clearTimeout(reskinTimerRef.current);

    reskinTimerRef.current = window.setTimeout(() => {
      const targetTheme = centeredThemeId;
      const targetVariant = previewVariant;
      const meta = THEME_META[targetTheme as keyof typeof THEME_META];

      document.documentElement.setAttribute('data-theme', targetTheme);
      document.documentElement.setAttribute('data-theme-mode', meta?.mode || 'standard');
      document.documentElement.setAttribute('data-mode', targetVariant);
      if (meta?.accent) {
        document.documentElement.setAttribute('data-theme-accent', meta.accent);
      }
      if (targetVariant === 'dark') {
        document.documentElement.classList.add('dark');
        document.documentElement.classList.remove('light');
      } else {
        document.documentElement.classList.remove('dark');
        document.documentElement.classList.add('light');
      }
      if (
        document.body &&
        (document.body.hasAttribute('data-mode') || document.body.hasAttribute('data-scheme'))
      ) {
        document.body.setAttribute('data-mode', meta?.mode || 'standard');
        document.body.setAttribute('data-scheme', targetVariant);
      }
    }, 120);

    return () => {
      clearTimeout(reskinTimerRef.current);
    };
  }, [isOpen, centeredThemeId, previewVariant, curtainActive]);

  // Synchronize split-screen curtain iframe when active
  useEffect(() => {
    if (!curtainActive || !iframeRef.current) return;
    try {
      const iframeDoc = iframeRef.current.contentDocument;
      if (!iframeDoc) return;
      iframeDoc.documentElement.setAttribute('data-theme', centeredThemeId);
      iframeDoc.documentElement.setAttribute('data-theme-mode', centeredMeta.mode);
      iframeDoc.documentElement.setAttribute('data-mode', previewVariant);
      iframeDoc.documentElement.classList.toggle('dark', previewVariant === 'dark');
      iframeDoc.documentElement.classList.toggle('light', previewVariant === 'light');
      if (centeredMeta?.accent) {
        iframeDoc.documentElement.setAttribute('data-theme-accent', centeredMeta.accent);
      }
      if (
        iframeDoc.body &&
        (iframeDoc.body.hasAttribute('data-mode') || iframeDoc.body.hasAttribute('data-scheme'))
      ) {
        iframeDoc.body.setAttribute('data-mode', centeredMeta.mode);
        iframeDoc.body.setAttribute('data-scheme', previewVariant);
      }
    } catch {}
  }, [curtainActive, centeredThemeId, previewVariant, centeredMeta]);

  // Focus trap, Escape listener, Enter morphing & Arrow navigation
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e as any).__carouselStep) return;

      if (e.key === 'Escape') {
        e.stopPropagation();
        if (isZoomedIn) {
          setIsZoomedIn(false);
          const carouselEl =
            carouselContainerRef.current?.querySelector<HTMLElement>('[aria-roledescription="carousel"]') ||
            modalRef.current?.querySelector<HTMLElement>('[aria-roledescription="carousel"]');
          if (carouselEl) {
            const evt = new KeyboardEvent('keydown', {
              key: 'Escape',
              bubbles: true,
              cancelable: true,
            });
            Object.defineProperty(evt, '__carouselStep', { value: true });
            carouselEl.dispatchEvent(evt);
          }
          return;
        }
        handleClose();
        return;
      }

      if (e.key === 'Enter') {
        // If focusing on an explicit UI button (like close or mode toggle), let normal button activation happen
        if (
          document.activeElement instanceof HTMLButtonElement &&
          !document.activeElement.closest('[aria-roledescription="carousel"]')
        ) {
          return;
        }

        e.preventDefault();
        e.stopPropagation();

        if (curtainActive) {
          triggerMorphAndApply();
          return;
        }

        const carouselEl =
          carouselContainerRef.current?.querySelector<HTMLElement>('[aria-roledescription="carousel"]') ||
          modalRef.current?.querySelector<HTMLElement>('[aria-roledescription="carousel"]');
        const liftVal = carouselEl
          ? parseFloat(carouselEl.style.getPropertyValue('--flex-carousel-lift') || '1')
          : 1;
        const currentlyZoomed = isZoomedIn || liftVal > 1.05;

        if (!currentlyZoomed) {
          // 1st Enter: Zoom in the center theme
          setIsZoomedIn(true);
          if (viewMode === 'carousel' && hasWebGL2 && carouselEl) {
            const evt = new KeyboardEvent('keydown', {
              key: 'Enter',
              bubbles: true,
              cancelable: true,
            });
            Object.defineProperty(evt, '__carouselStep', { value: true });
            carouselEl.dispatchEvent(evt);
          }
        } else {
          // 2nd Enter: Morphing zoom-in selection transition & apply theme
          triggerMorphAndApply();
        }
        return;
      }

      if (
        (e.key === 't' || e.key === 'T' || e.code === 'KeyT') &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        return;
      }

      if (curtainActive) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setCurtainX((x) => Math.max(5, x - 5));
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setCurtainX((x) => Math.min(95, x + 5));
          return;
        }
      } else {
        if (
          !(e.target instanceof HTMLInputElement) &&
          !(e.target instanceof HTMLTextAreaElement)
        ) {
          if (e.repeat) {
            e.preventDefault();
            return;
          }
          if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            stepCarousel('left');
            return;
          }
          if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            e.preventDefault();
            e.stopPropagation();
            stepCarousel('right');
            return;
          }
        }
      }

      if (e.key === 'Tab' && modalRef.current) {
        const focusables = modalRef.current.querySelectorAll<HTMLElement>(
          'button, [tabindex="0"], input, select, textarea, [role="button"]'
        );
        const visibleFocusables = Array.from(focusables).filter(
          (el) => el.offsetParent !== null && !el.hasAttribute('disabled')
        );

        if (visibleFocusables.length === 0) return;

        const first = visibleFocusables[0];
        const last = visibleFocusables[visibleFocusables.length - 1];

        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, handleClose, curtainActive, stepCarousel, isZoomedIn, triggerMorphAndApply, viewMode, hasWebGL2]);

  // Global pointer tracking for curtain slider drag
  useEffect(() => {
    if (!isDraggingCurtain) return;

    const handlePointerMove = (e: PointerEvent) => {
      const pct = (e.clientX / window.innerWidth) * 100;
      setCurtainX(Math.max(5, Math.min(95, pct)));
    };

    const handlePointerUp = () => {
      setIsDraggingCurtain(false);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [isDraggingCurtain]);

  // Active live-rendered previews for the current variant (falls back to other variant briefly while toggling)
  const activePreviewMap =
    livePreviewsByVariant[previewVariant] ||
    livePreviewsByVariant[previewVariant === 'dark' ? 'light' : 'dark'] ||
    null;

  // Build carousel items from live-rendered captures of the current page
  const carouselItems: FlexCarouselItem[] = useMemo(() => {
    if (!activePreviewMap) return [];
    const snapshot = pageSnapshot || capturePageSnapshot();
    return THEME_SEQUENCE.map((themeId) => {
      const meta = THEME_META[themeId];
      const isCurrentActive = themeId === activeThemeId && previewVariant === activeVariant;
      const subtitle = `${meta.mode.toUpperCase()} · ${isCurrentActive ? 'Active' : previewVariant === 'light' ? 'Light' : 'Dark'}`;
      const dynamicSrc =
        activePreviewMap[themeId] ||
        generateDynamicThemePreview(themeId, previewVariant, snapshot);

      return {
        src: dynamicSrc,
        title: meta.name,
        subtitle,
        alt: `${meta.name} theme live preview (${meta.mode})`,
      };
    });
  }, [activePreviewMap, previewVariant, activeThemeId, activeVariant, pageSnapshot]);

  // Mode-adaptive card radius: 0 for TUI mode, token radius for Standard mode
  const cardRadius = isTui ? 0 : 10;

  // Toggle variant (dark/light)
  const handleToggleVariant = () => {
    setPreviewVariant((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  // Toggle view mode (carousel vs list)
  const handleToggleViewMode = () => {
    const nextMode = viewMode === 'carousel' ? 'list' : 'carousel';
    setViewMode(nextMode);
    try {
      localStorage.setItem('pomegranate:theme_view_mode', nextMode);
    } catch {}
  };

  // Toggle split curtain mode
  const handleToggleCurtain = () => {
    if (!curtainActive) {
      // Revert main document to original so split comparison is authentic
      rollbackToOriginal();
    }
    setCurtainActive((prev) => !prev);
  };

  if (!isOpen) return null;

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col justify-between py-4 sm:py-6 overflow-hidden select-none animate-[fadeIn_150ms_ease-out] ${
        curtainActive ? 'bg-transparent' : 'bg-black/60 backdrop-blur-sm'
      }`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="theme-modal-title"
      ref={modalRef}
      style={{ fontFamily: 'var(--font-theme, Consolas, monospace)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isDraggingCurtain) handleClose();
      }}
    >
      {/* Polite Accessibility Live Region */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {/* Live Split-Screen Curtain Drag Layer (Feature 1) */}
      {curtainActive && (
        <>
          <iframe
            ref={iframeRef}
            src={typeof window !== 'undefined' ? window.location.href : '/'}
            className="fixed inset-0 w-screen h-screen border-none pointer-events-none z-10"
            style={{
              clipPath: `polygon(${curtainX}% 0, 100% 0, 100% 100%, ${curtainX}% 100%)`,
            }}
            onLoad={(e) => {
              try {
                const iframeDoc = (e.target as HTMLIFrameElement).contentDocument;
                if (!iframeDoc) return;
                iframeDoc.documentElement.setAttribute('data-theme', centeredThemeId);
                iframeDoc.documentElement.setAttribute('data-theme-mode', centeredMeta.mode);
                iframeDoc.documentElement.setAttribute('data-mode', previewVariant);
                iframeDoc.documentElement.classList.toggle('dark', previewVariant === 'dark');
                iframeDoc.documentElement.classList.toggle('light', previewVariant === 'light');
                if (centeredMeta?.accent) {
                  iframeDoc.documentElement.setAttribute('data-theme-accent', centeredMeta.accent);
                }
                if (
                  iframeDoc.body &&
                  (iframeDoc.body.hasAttribute('data-mode') || iframeDoc.body.hasAttribute('data-scheme'))
                ) {
                  iframeDoc.body.setAttribute('data-mode', centeredMeta.mode);
                  iframeDoc.body.setAttribute('data-scheme', previewVariant);
                }
                (e.target as HTMLIFrameElement).contentWindow?.scrollTo(window.scrollX, window.scrollY);
                const iframeLauncher = iframeDoc.getElementById('theme-carousel-container');
                if (iframeLauncher) iframeLauncher.style.display = 'none';
              } catch {}
            }}
          />

          {/* Full-screen drag capture overlay when dragging */}
          {isDraggingCurtain && (
            <div
              className="fixed inset-0 z-50 cursor-col-resize select-none"
              onPointerMove={(e) => {
                const pct = (e.clientX / window.innerWidth) * 100;
                setCurtainX(Math.max(5, Math.min(95, pct)));
              }}
              onPointerUp={() => setIsDraggingCurtain(false)}
              onPointerCancel={() => setIsDraggingCurtain(false)}
            />
          )}

          {/* Draggable vertical curtain splitter bar */}
          <div
            className={`fixed inset-0 z-40 select-none ${
              isDraggingCurtain ? 'cursor-col-resize pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <div
              data-testid="curtain-handle"
              className="absolute top-0 bottom-0 w-1 bg-[var(--read-accent)] shadow-[0_0_16px_rgba(0,0,0,0.85)] pointer-events-auto cursor-col-resize touch-none"
              style={{
                left: `${curtainX}%`,
                transform: 'translateX(-50%)',
              }}
              onPointerDown={(e) => {
                e.preventDefault();
                setIsDraggingCurtain(true);
                try {
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                } catch {}
              }}
            >
              {/* Expanded grab zone for smooth dragging */}
              <div className="absolute inset-y-0 -left-4 -right-4 cursor-col-resize" />

              {/* Draggable Handle in the center with modern icons */}
              <button
                type="button"
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 left-1/2 flex items-center justify-center w-10 h-10 bg-[var(--read-accent)] text-white shadow-2xl border-2 border-white/80 cursor-col-resize select-none hover:scale-110 active:scale-95 touch-none transition-transform rounded-full"
                title="Drag left/right to compare themes (Double-click to reset 50%)"
                aria-label="Theme comparison curtain slider"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDraggingCurtain(true);
                  try {
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  } catch {}
                }}
                onDoubleClick={() => setCurtainX(50)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    setCurtainX((x) => Math.max(5, x - 5));
                  } else if (e.key === 'ArrowRight') {
                    setCurtainX((x) => Math.min(95, x + 5));
                  }
                }}
              >
                <div className="flex items-center justify-center gap-0.5 pointer-events-none text-white">
                  <svg
                    className="w-3.5 h-3.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                  <div className="w-[1.5px] h-3 bg-white/50 rounded-full" />
                  <svg
                    className="w-3.5 h-3.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </div>
              </button>

              {/* Curtain Comparison Badges */}
              <div
                data-testid="curtain-original-badge"
                className="absolute top-20 font-mono text-[11px] font-bold tracking-wider text-[var(--read-text-primary)] bg-[var(--read-bg-surface-raised,#260B14)]/95 px-3 py-1.5 border border-[var(--read-border,#541928)] shadow-lg select-none whitespace-nowrap"
                style={{ right: '8px' }}
              >
                ORIGINAL: {originalStateRef.current.theme.toUpperCase()}
              </div>

              <div
                data-testid="curtain-preview-badge"
                className="absolute top-20 font-mono text-[11px] font-bold tracking-wider text-[var(--read-text-primary)] bg-[var(--read-bg-surface-raised,#260B14)]/95 px-3 py-1.5 border border-[var(--read-border,#541928)] shadow-lg select-none whitespace-nowrap"
                style={{ left: '8px' }}
              >
                PREVIEW: {centeredMeta.name.toUpperCase()} ({previewVariant})
              </div>
            </div>
          </div>
        </>
      )}

      {/* Floating Top Header: Zero Container Box */}
      <header
        className={`flex items-center justify-between w-full max-w-7xl mx-auto px-4 sm:px-6 py-2 z-30 pointer-events-auto select-none ${
          isTui ? 'font-mono text-xs uppercase' : 'text-sm font-medium'
        }`}
        style={{ opacity: isMorphing ? 0 : 1, transition: 'opacity 200ms ease-out' }}
      >
        <div className="flex items-center gap-2 text-[var(--read-text-primary,#F5E6E8)]">
          {isTui && <span className="text-[var(--read-accent)] font-bold">┌─[</span>}
          <span id="theme-modal-title" className="font-bold tracking-wide text-base">
            {isTui ? 'THEME SELECTOR' : 'Theme Selector'}
          </span>
          {isTui && <span className="text-[var(--read-accent)] font-bold">]─</span>}
          <span className="text-[var(--read-text-tertiary,#8C5A65)] text-xs ml-3 hidden sm:inline">
            {pageSnapshot.title ? `Previewing: "${pageSnapshot.title.slice(0, 36)}"` : ''}
          </span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {/* Split-Screen Curtain Compare Toggle Button */}
          <button
            type="button"
            onClick={handleToggleCurtain}
            className={`inline-flex items-center justify-center min-h-[40px] px-3 py-1.5 text-xs font-bold border transition-all cursor-pointer rounded-md ${
              curtainActive
                ? 'border-[var(--read-accent)] bg-[var(--read-accent)] text-white shadow-md'
                : 'border-[var(--read-border,#541928)] text-[var(--read-text-secondary,#C9A0A8)] hover:text-[var(--read-text-primary,#F5E6E8)] bg-[var(--read-bg-surface-raised,#260B14)]/80 hover:bg-[var(--read-bg-surface-raised,#260B14)]'
            }`}
            title="Split-screen curtain drag to compare current theme against preview theme"
            aria-pressed={curtainActive}
          >
            {isTui ? (curtainActive ? '[CURTAIN: ON]' : '[SPLIT CURTAIN]') : curtainActive ? 'Curtain: ON' : 'Split Curtain'}
          </button>

          {/* View Mode Toggle Button */}
          {hasWebGL2 && (
            <button
              type="button"
              onClick={handleToggleViewMode}
              className="inline-flex items-center justify-center min-h-[40px] px-3 py-1.5 text-xs text-[var(--read-text-secondary,#C9A0A8)] hover:text-[var(--read-text-primary,#F5E6E8)] bg-[var(--read-bg-surface-raised,#260B14)]/80 hover:bg-[var(--read-bg-surface-raised,#260B14)] border border-[var(--read-border,#541928)] focus-visible:outline-2 focus-visible:outline-[var(--read-accent)] transition-all cursor-pointer rounded-md"
              title={viewMode === 'carousel' ? 'Switch to accessible list view' : 'Switch to 3D carousel view'}
              aria-label={viewMode === 'carousel' ? 'Switch to list view' : 'Switch to 3D carousel view'}
            >
              {viewMode === 'carousel' ? (isTui ? '[LIST VIEW]' : 'List view') : isTui ? '[3D VIEW]' : '3D view'}
            </button>
          )}

          {/* Close Button with clean rollback */}
          <button
            type="button"
            onClick={handleClose}
            className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] px-3 py-1.5 text-xs font-bold text-[var(--read-text-secondary,#C9A0A8)] hover:text-[var(--read-text-primary,#F5E6E8)] bg-[var(--read-bg-surface-raised,#260B14)]/80 hover:bg-[var(--read-bg-surface-raised,#260B14)] border border-[var(--read-border,#541928)] focus-visible:outline-2 focus-visible:outline-[var(--read-accent)] transition-all cursor-pointer rounded-md"
            aria-label="Close theme selector"
          >
            {isTui ? '[ESC]' : '✕'}
          </button>
        </div>
      </header>

      {/* Main Full-Screen Display: FlexCarousel spanning full screen width, or List View centered in max-w-7xl */}
      <main
        className={`relative flex-1 w-full flex items-center justify-center overflow-hidden my-auto ${
          curtainActive ? 'hidden pointer-events-none' : 'pointer-events-auto z-20'
        }`}
        style={{ opacity: isMorphing ? 0 : 1, transition: 'opacity 200ms ease-out' }}
      >
        {!curtainActive &&
          (carouselItems.length === 0 ? (
            <div className="flex items-center justify-center w-full h-[70vh] min-h-[420px] max-h-[700px]">
              <span className="font-mono text-xs tracking-wider uppercase text-[var(--read-text-secondary,#C9A0A8)] animate-pulse">
                {isTui ? '[ RENDERING LIVE PAGE PREVIEWS... ]' : 'Rendering live page previews...'}
              </span>
            </div>
          ) : viewMode === 'carousel' && hasWebGL2 ? (
            <div
              ref={carouselContainerRef}
              className="relative w-full h-[72vh] min-h-[440px] max-h-[740px] overflow-hidden"
            >
              <FlexCarousel
                key={`carousel-${previewVariant}`}
                items={carouselItems}
                initialIndex={centeredIndex}
                ariaLabel="Theme carousel"
                preset="liquid"
                intro="rise"
                bend={0.24}
                cardHeight={cardHeight}
                radius={cardRadius}
                gap={20}
                captions={true}
                autoplay={false}
                followCursor={false}
                onChange={(idx) => {
                  setCenteredIndex(idx);
                  setIsZoomedIn(false);
                }}
                onSelect={() => {
                  if (isZoomedIn) {
                    triggerMorphAndApply();
                  } else {
                    setIsZoomedIn(true);
                  }
                }}
              />

              {/* Left Arrow Navigation Button */}
              <button
                type="button"
                onClick={() => stepCarousel('left')}
                className={`absolute left-3 sm:left-6 md:left-8 top-1/2 -translate-y-1/2 z-30 flex items-center justify-center w-11 h-11 border transition-all cursor-pointer backdrop-blur-md shadow-xl select-none group rounded-full ${
                  isTui
                    ? 'bg-[var(--read-bg-surface,#17060A)]/90 border-[var(--read-border,#541928)] text-[var(--read-text-primary,#F5E6E8)] hover:border-[var(--read-accent)] hover:text-[var(--read-accent)]'
                    : 'bg-black/50 hover:bg-black/75 border-white/20 hover:border-white/40 text-white hover:scale-105 active:scale-95'
                }`}
                aria-label="Previous theme"
                title="Previous theme (Left Arrow)"
              >
                {isTui ? (
                  <span className="font-mono text-sm font-bold">[&lt;]</span>
                ) : (
                  <svg
                    className="w-5 h-5 transition-transform group-hover:-translate-x-0.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                )}
              </button>

              {/* Right Arrow Navigation Button */}
              <button
                type="button"
                onClick={() => stepCarousel('right')}
                className={`absolute right-3 sm:right-6 md:right-8 top-1/2 -translate-y-1/2 z-30 flex items-center justify-center w-11 h-11 border transition-all cursor-pointer backdrop-blur-md shadow-xl select-none group rounded-full ${
                  isTui
                    ? 'bg-[var(--read-bg-surface,#17060A)]/90 border-[var(--read-border,#541928)] text-[var(--read-text-primary,#F5E6E8)] hover:border-[var(--read-accent)] hover:text-[var(--read-accent)]'
                    : 'bg-black/50 hover:bg-black/75 border-white/20 hover:border-white/40 text-white hover:scale-105 active:scale-95'
                }`}
                aria-label="Next theme"
                title="Next theme (Right Arrow)"
              >
                {isTui ? (
                  <span className="font-mono text-sm font-bold">[&gt;]</span>
                ) : (
                  <svg
                    className="w-5 h-5 transition-transform group-hover:translate-x-0.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                )}
              </button>
            </div>
          ) : (
            /* Accessible List View Fallback with dynamic page previews */
            <div className="w-full max-w-7xl mx-auto px-4 sm:px-6">
              <div
                className="w-full p-6 overflow-y-auto max-h-[65vh] grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 bg-[var(--read-bg-surface,#17060A)]/90 border border-[var(--read-border,#541928)] backdrop-blur-md"
                role="radiogroup"
                aria-label="Themes list"
              >
                {THEME_SEQUENCE.map((themeId, idx) => {
                  const meta = THEME_META[themeId];
                  const dynamicSrc =
                    activePreviewMap?.[themeId] ||
                    generateDynamicThemePreview(themeId, previewVariant, pageSnapshot);
                  const isSelected = idx === centeredIndex;
                  const isCurrentActive = themeId === activeThemeId && previewVariant === activeVariant;

                  return (
                    <div
                      key={themeId}
                      role="radio"
                      aria-checked={isSelected}
                      tabIndex={0}
                      onClick={() => setCenteredIndex(idx)}
                      onKeyDown={(e) => {
                        if (e.key === ' ' || e.key === 'Enter') {
                          e.preventDefault();
                          setCenteredIndex(idx);
                        }
                      }}
                      className={`flex flex-col p-2.5 border cursor-pointer transition-all outline-none min-h-[44px] rounded-lg ${
                        isSelected
                          ? 'border-[var(--read-accent)] bg-[var(--read-bg-surface-raised)] shadow-[0_0_0_1px_var(--read-accent)]'
                          : 'border-[var(--read-border)] hover:border-[var(--read-text-secondary)] bg-[var(--read-bg-surface)]'
                      }`}
                    >
                      <div className="relative aspect-[16/10] w-full overflow-hidden mb-2 bg-black/40">
                        <img
                          src={dynamicSrc}
                          alt={meta.name}
                          className="w-full h-full object-contain"
                          style={{ transform: 'scale(1.08)' }}
                          loading="lazy"
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span>{meta.name}</span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] uppercase opacity-75 font-normal">
                            {meta.mode}
                          </span>
                          {isCurrentActive && (
                            <span className="text-[10px] px-1.5 py-0.5 bg-[var(--read-accent)] text-white font-bold rounded-xs">
                              Active
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
      </main>

      {/* Floating Bottom Controls: Zero Container Box */}
      <footer
        className={`flex flex-wrap items-center justify-between gap-4 w-full max-w-7xl mx-auto px-4 sm:px-6 py-3 z-30 pointer-events-auto select-none ${
          isTui ? 'font-mono text-xs' : 'text-sm'
        } max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]`}
        style={{ opacity: isMorphing ? 0 : 1, transition: 'opacity 200ms ease-out' }}
      >
        {/* Left: Mode Toggle & Theme details */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-checked={previewVariant === 'dark'}
            onClick={handleToggleVariant}
            className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-1.5 text-xs font-medium border border-[var(--read-border,#541928)] bg-[var(--read-bg-surface-raised,#260B14)]/90 text-[var(--read-text-primary,#F5E6E8)] hover:border-[var(--read-accent)] focus-visible:outline-2 focus-visible:outline-[var(--read-accent)] transition-all cursor-pointer rounded-md"
          >
            <span>{previewVariant === 'dark' ? '🌙 Dark' : '☀️ Light'}</span>
            <span className="text-[10px] opacity-60">({previewVariant})</span>
          </button>

          <div className="text-xs text-[var(--read-text-secondary,#C9A0A8)] hidden sm:block">
            Selected: <strong className="text-[var(--read-text-primary,#F5E6E8)]">{centeredMeta.name}</strong>
            <span className="ml-1 opacity-75">({centeredMeta.mode.toUpperCase()})</span>
            {isZoomedIn && (
              <span className="ml-2 px-2 py-0.5 text-[10px] font-bold bg-[var(--read-accent)] text-white font-mono rounded-xs animate-pulse">
                [PRESS ENTER TO APPLY]
              </span>
            )}
          </div>
        </div>

        {/* Right: Actions */}
        <div className="flex items-center gap-3 max-sm:w-full max-sm:justify-between">
          <button
            type="button"
            onClick={handleClose}
            className="inline-flex items-center justify-center min-h-[42px] px-4 py-2 text-xs font-bold uppercase transition-all cursor-pointer border border-[var(--read-border,#541928)] bg-[var(--read-bg-surface-raised,#260B14)]/90 text-[var(--read-text-secondary,#C9A0A8)] hover:text-[var(--read-text-primary,#F5E6E8)] hover:border-[var(--read-text-secondary,#C9A0A8)] rounded-md"
          >
            {isTui ? '[ CANCEL ]' : 'Cancel'}
          </button>

          <button
            type="button"
            onClick={handleApply}
            disabled={isCenteredThemeActive || isApplying || isMorphing}
            className={`inline-flex items-center justify-center min-h-[42px] px-6 py-2 text-xs font-bold tracking-wider uppercase transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--read-accent)] max-sm:w-full rounded-lg ${
              isCenteredThemeActive
                ? 'opacity-50 cursor-not-allowed bg-[var(--read-bg-surface)] text-[var(--read-text-secondary)] border border-[var(--read-border)]'
                : 'bg-[var(--read-accent)] text-white hover:opacity-90 active:scale-95 shadow-md'
            } ${isTui ? 'border-2 border-[var(--read-accent)]' : ''}`}
          >
            {isApplying || isMorphing
              ? isTui
                ? '[ APPLYING... ]'
                : 'Applying...'
              : isCenteredThemeActive
              ? isTui
                ? '[ ACTIVE ]'
                : 'Active'
              : isZoomedIn
              ? isTui
                ? `[ CONFIRM ${centeredMeta.name.toUpperCase()} (ENTER) ]`
                : `Apply ${centeredMeta.name} (Enter)`
              : isTui
              ? `[ APPLY ${centeredMeta.name.toUpperCase()} ]`
              : `Apply ${centeredMeta.name}`}
          </button>
        </div>
      </footer>

      {/* Morphing Zoom-In Selection Layer */}
      {isMorphing && (
        <div
          className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center overflow-hidden"
          aria-hidden="true"
        >
          {/* Backdrop blending to target theme bg */}
          <div
            className="absolute inset-0 transition-opacity duration-500 ease-out"
            style={{
              backgroundColor: 'var(--read-bg, #100407)',
              opacity: morphStage >= 1 ? 0.95 : 0.6,
            }}
          />

          {/* Morphing Zoom-In Card */}
          <div
            className="relative overflow-hidden transition-all ease-[cubic-bezier(0.16,1,0.3,1)] shadow-2xl"
            style={{
              width: morphStage >= 1 ? '100vw' : 'min(90vw, 860px)',
              height: morphStage >= 1 ? '100vh' : 'min(68vh, 560px)',
              borderRadius: morphStage >= 1 ? '0px' : isTui ? '0px' : '16px',
              transform: morphStage >= 1 ? 'scale(1.02)' : 'scale(1)',
              opacity: morphStage === 2 ? 0 : 1,
              transitionDuration: morphStage === 2 ? '220ms' : '450ms',
            }}
          >
            <img
              src={carouselItems[centeredIndex]?.src}
              alt={centeredMeta.name}
              className="w-full h-full object-cover transition-transform duration-500 ease-out"
              style={{
                transform: morphStage >= 1 ? 'scale(1.08)' : 'scale(1.04)',
              }}
            />
            {/* Theme accent bloom border */}
            <div
              className="absolute inset-0 pointer-events-none transition-opacity duration-300"
              style={{
                boxShadow: `inset 0 0 0 ${morphStage >= 1 ? '0px' : '3px'} ${centeredMeta.accent || 'var(--read-accent)'}`,
                opacity: morphStage >= 1 ? 0 : 1,
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default ThemeCarouselModal;
