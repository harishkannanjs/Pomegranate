import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import FlexCarousel, { type FlexCarouselItem } from './FlexCarousel';
import { THEME_SEQUENCE, THEME_META, applyTheme } from '../../lib/themes/switcher';
import { capturePageSnapshot, generateDynamicThemePreview, type PageSnapshot } from './dynamicPreview';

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
    mode: 'dark',
    accent: '',
    isDark: true,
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
    document.documentElement.setAttribute('data-theme-mode', orig.mode);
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
  }, []);

  // Safe close handler that always rolls back unless explicitly committed
  const handleClose = useCallback(() => {
    rollbackToOriginal();
    onClose();
  }, [rollbackToOriginal, onClose]);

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
        setCardHeight(0.6); // Phone landscape
      } else if (w < 640) {
        setCardHeight(0.48); // Mobile portrait
      } else if (w < 1024) {
        setCardHeight(0.52); // Tablet
      } else {
        setCardHeight(0.56); // Desktop
      }
    };

    updateDimensions();
    window.addEventListener('resize', updateDimensions);
    return () => window.removeEventListener('resize', updateDimensions);
  }, []);

  // Sync state and capture live page snapshot when modal opens
  useEffect(() => {
    if (!isOpen) return;

    // Record original state for clean rollback
    const docTheme = document.documentElement.getAttribute('data-theme') || 'pomegranate';
    const docMode = document.documentElement.getAttribute('data-mode') || 'dark';
    const docAccent = document.documentElement.getAttribute('data-theme-accent') || '';
    const docIsDark = document.documentElement.classList.contains('dark');
    originalStateRef.current = {
      theme: docTheme,
      mode: docMode,
      accent: docAccent,
      isDark: docIsDark,
    };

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

  // Debounced live document reskinning on centered carousel change
  useEffect(() => {
    if (!isOpen || curtainActive) return;

    clearTimeout(reskinTimerRef.current);

    reskinTimerRef.current = window.setTimeout(() => {
      const targetTheme = centeredThemeId;
      const targetVariant = previewVariant;
      const meta = THEME_META[targetTheme as keyof typeof THEME_META];

      document.documentElement.setAttribute('data-theme', targetTheme);
      document.documentElement.setAttribute('data-theme-mode', targetVariant);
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
      iframeDoc.documentElement.setAttribute('data-theme-mode', previewVariant);
      iframeDoc.documentElement.setAttribute('data-mode', previewVariant);
      iframeDoc.documentElement.classList.toggle('dark', previewVariant === 'dark');
      iframeDoc.documentElement.classList.toggle('light', previewVariant === 'light');
      if (centeredMeta?.accent) {
        iframeDoc.documentElement.setAttribute('data-theme-accent', centeredMeta.accent);
      }
    } catch {}
  }, [curtainActive, centeredThemeId, previewVariant, centeredMeta]);

  // Focus trap & Escape listener with clean rollback
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        handleClose();
        return;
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
  }, [isOpen, handleClose]);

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

  // Dynamically generate preview images for each theme based on the current page
  const carouselItems: FlexCarouselItem[] = useMemo(() => {
    const snapshot = pageSnapshot || capturePageSnapshot();
    return THEME_SEQUENCE.map((themeId) => {
      const meta = THEME_META[themeId];
      const isCurrentActive = themeId === activeThemeId && previewVariant === activeVariant;
      const subtitle = `${meta.mode.toUpperCase()} · ${isCurrentActive ? 'Active' : previewVariant === 'light' ? 'Light' : 'Dark'}`;

      // Dynamically generated preview of the current page for this theme & mode
      const dynamicSrc = generateDynamicThemePreview(themeId, previewVariant, snapshot);

      return {
        src: dynamicSrc,
        title: meta.name,
        subtitle,
        alt: `${meta.name} theme live preview (${meta.mode})`,
      };
    });
  }, [previewVariant, activeThemeId, activeVariant, pageSnapshot]);

  // Mode-adaptive card radius: 0 for TUI mode, token radius for Standard mode
  const cardRadius = isTui ? 0 : 10;

  // Handle Apply button click
  const handleApply = async () => {
    if (isApplying) return;
    setIsApplying(true);

    clearTimeout(reskinTimerRef.current);
    reskinTimerRef.current = undefined;

    const targetTheme = centeredThemeId;
    const targetVariant = previewVariant;

    // Apply via canonical applyTheme
    await applyTheme(targetTheme, {
      variant: targetVariant,
      announce: true,
    });

    setActiveThemeId(targetTheme);
    setActiveVariant(targetVariant);
    setAnnouncement(`Theme applied: ${centeredMeta.name} (${targetVariant})`);

    // Update original state ref to new applied theme so rollback is no-op
    originalStateRef.current = {
      theme: targetTheme,
      mode: targetVariant,
      accent: centeredMeta?.accent || '',
      isDark: targetVariant === 'dark',
    };

    if (onApplied) {
      onApplied(targetTheme, targetVariant);
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Close modal after brief delay (0ms for reduced motion)
    setTimeout(() => {
      setIsApplying(false);
      onClose();
    }, prefersReducedMotion ? 0 : 350);
  };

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
      className={`fixed inset-0 z-50 flex flex-col justify-between p-4 sm:p-6 overflow-hidden select-none animate-[fadeIn_150ms_ease-out] ${
        curtainActive ? 'bg-black/25' : 'bg-black/60 backdrop-blur-sm'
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
                iframeDoc.documentElement.setAttribute('data-theme-mode', previewVariant);
                iframeDoc.documentElement.setAttribute('data-mode', previewVariant);
                iframeDoc.documentElement.classList.toggle('dark', previewVariant === 'dark');
                iframeDoc.documentElement.classList.toggle('light', previewVariant === 'light');
                if (centeredMeta?.accent) {
                  iframeDoc.documentElement.setAttribute('data-theme-accent', centeredMeta.accent);
                }
                (e.target as HTMLIFrameElement).contentWindow?.scrollTo(window.scrollX, window.scrollY);
                const iframeLauncher = iframeDoc.getElementById('theme-carousel-container');
                if (iframeLauncher) iframeLauncher.style.display = 'none';
              } catch {}
            }}
          />

          {/* Draggable vertical curtain splitter bar */}
          <div
            className="fixed inset-0 z-20 pointer-events-none"
            style={{ cursor: isDraggingCurtain ? 'col-resize' : 'default' }}
          >
            <div
              data-testid="curtain-handle"
              className="absolute top-0 bottom-0 w-1 bg-[var(--read-accent)] shadow-[0_0_16px_rgba(0,0,0,0.85)] pointer-events-auto cursor-col-resize transition-all"
              style={{
                left: `${curtainX}%`,
                transform: 'translateX(-50%)',
              }}
              onPointerDown={(e) => {
                e.preventDefault();
                setIsDraggingCurtain(true);
                try {
                  (e.target as HTMLElement).setPointerCapture(e.pointerId);
                } catch {}
              }}
            >
              {/* Draggable Handle Pill */}
              <button
                type="button"
                className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 left-1/2 flex items-center justify-center min-w-[54px] h-11 px-2.5 bg-[var(--read-accent)] text-white font-mono text-xs font-bold shadow-2xl border border-white/30 cursor-col-resize transition-transform hover:scale-110 active:scale-95 ${
                  isTui ? 'rounded-none' : 'rounded-full'
                }`}
                title="Drag left/right to compare themes (Double-click to reset 50%)"
                aria-label="Theme comparison curtain slider"
                onDoubleClick={() => setCurtainX(50)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    setCurtainX((x) => Math.max(5, x - 5));
                  } else if (e.key === 'ArrowRight') {
                    setCurtainX((x) => Math.min(95, x + 5));
                  }
                }}
              >
                <span>◀ ❙ ▶</span>
              </button>

              {/* Curtain Comparison Badges */}
              <div
                className="absolute top-20 -translate-x-full pr-3 font-mono text-[11px] font-bold tracking-wider text-[var(--read-text-primary)] bg-[var(--read-bg-surface-raised,#260B14)]/95 px-3 py-1.5 border border-[var(--read-border,#541928)] shadow-lg select-none whitespace-nowrap"
                style={{ right: '8px' }}
              >
                ORIGINAL: {originalStateRef.current.theme.toUpperCase()}
              </div>

              <div
                className="absolute top-20 pl-3 font-mono text-[11px] font-bold tracking-wider text-[var(--read-text-primary)] bg-[var(--read-bg-surface-raised,#260B14)]/95 px-3 py-1.5 border border-[var(--read-border,#541928)] shadow-lg select-none whitespace-nowrap"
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
        className={`flex items-center justify-between w-full max-w-7xl mx-auto py-2 z-30 pointer-events-auto select-none ${
          isTui ? 'font-mono text-xs uppercase' : 'text-sm font-medium'
        }`}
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
            className={`inline-flex items-center justify-center min-h-[40px] px-3 py-1.5 text-xs font-bold border transition-all cursor-pointer ${
              curtainActive
                ? 'border-[var(--read-accent)] bg-[var(--read-accent)] text-white shadow-md'
                : 'border-[var(--read-border,#541928)] text-[var(--read-text-secondary,#C9A0A8)] hover:text-[var(--read-text-primary,#F5E6E8)] bg-[var(--read-bg-surface-raised,#260B14)]/80 hover:bg-[var(--read-bg-surface-raised,#260B14)]'
            } ${isTui ? 'rounded-none' : 'rounded-md'}`}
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
              className={`inline-flex items-center justify-center min-h-[40px] px-3 py-1.5 text-xs text-[var(--read-text-secondary,#C9A0A8)] hover:text-[var(--read-text-primary,#F5E6E8)] bg-[var(--read-bg-surface-raised,#260B14)]/80 hover:bg-[var(--read-bg-surface-raised,#260B14)] border border-[var(--read-border,#541928)] focus-visible:outline-2 focus-visible:outline-[var(--read-accent)] transition-all cursor-pointer ${
                isTui ? 'rounded-none' : 'rounded-md'
              }`}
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
            className={`inline-flex items-center justify-center min-h-[40px] min-w-[40px] px-3 py-1.5 text-xs font-bold text-[var(--read-text-secondary,#C9A0A8)] hover:text-[var(--read-text-primary,#F5E6E8)] bg-[var(--read-bg-surface-raised,#260B14)]/80 hover:bg-[var(--read-bg-surface-raised,#260B14)] border border-[var(--read-border,#541928)] focus-visible:outline-2 focus-visible:outline-[var(--read-accent)] transition-all cursor-pointer ${
              isTui ? 'rounded-none' : 'rounded-md'
            }`}
            aria-label="Close theme selector"
          >
            {isTui ? '[ESC]' : '✕'}
          </button>
        </div>
      </header>

      {/* Main Full-Screen Display: FlexCarousel in Center or List View */}
      <main className="relative flex-1 w-full max-w-7xl mx-auto flex items-center justify-center overflow-hidden my-auto pointer-events-auto z-20">
        {viewMode === 'carousel' && hasWebGL2 ? (
          <div className="relative w-full h-[65vh] min-h-[380px] max-h-[640px] overflow-hidden">
            <FlexCarousel
              items={carouselItems}
              initialIndex={initialIndex}
              ariaLabel="Theme carousel"
              preset="liquid"
              intro="rise"
              cardHeight={cardHeight}
              radius={cardRadius}
              gap={20}
              captions={true}
              autoplay={false}
              followCursor={false}
              onChange={(idx) => setCenteredIndex(idx)}
            />
          </div>
        ) : (
          /* Accessible List View Fallback with dynamic page previews */
          <div
            className="w-full p-6 overflow-y-auto max-h-[65vh] grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 bg-[var(--read-bg-surface,#17060A)]/90 border border-[var(--read-border,#541928)] backdrop-blur-md"
            role="radiogroup"
            aria-label="Themes list"
          >
            {THEME_SEQUENCE.map((themeId, idx) => {
              const meta = THEME_META[themeId];
              const dynamicSrc = generateDynamicThemePreview(themeId, previewVariant, pageSnapshot);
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
                  className={`flex flex-col p-2.5 border cursor-pointer transition-all outline-none min-h-[44px] ${
                    isSelected
                      ? 'border-[var(--read-accent)] bg-[var(--read-bg-surface-raised)] shadow-[0_0_0_1px_var(--read-accent)]'
                      : 'border-[var(--read-border)] hover:border-[var(--read-text-secondary)] bg-[var(--read-bg-surface)]'
                  } ${isTui ? 'rounded-none' : 'rounded-lg'}`}
                >
                  <div className="relative aspect-[16/10] w-full overflow-hidden mb-2 bg-black/40">
                    <img
                      src={dynamicSrc}
                      alt={meta.name}
                      className="w-full h-full object-cover"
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
        )}
      </main>

      {/* Floating Bottom Controls: Zero Container Box */}
      <footer
        className={`flex flex-wrap items-center justify-between gap-4 w-full max-w-7xl mx-auto py-3 z-30 pointer-events-auto select-none ${
          isTui ? 'font-mono text-xs' : 'text-sm'
        } max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]`}
      >
        {/* Left: Mode Toggle & Theme details */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-checked={previewVariant === 'dark'}
            onClick={handleToggleVariant}
            className={`inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-1.5 text-xs font-medium border border-[var(--read-border,#541928)] bg-[var(--read-bg-surface-raised,#260B14)]/90 text-[var(--read-text-primary,#F5E6E8)] hover:border-[var(--read-accent)] focus-visible:outline-2 focus-visible:outline-[var(--read-accent)] transition-all cursor-pointer ${
              isTui ? 'rounded-none' : 'rounded-md'
            }`}
          >
            <span>{previewVariant === 'dark' ? '🌙 Dark' : '☀️ Light'}</span>
            <span className="text-[10px] opacity-60">({previewVariant})</span>
          </button>

          <div className="text-xs text-[var(--read-text-secondary,#C9A0A8)] hidden sm:block">
            Selected: <strong className="text-[var(--read-text-primary,#F5E6E8)]">{centeredMeta.name}</strong>
            <span className="ml-1 opacity-75">({centeredMeta.mode.toUpperCase()})</span>
          </div>
        </div>

        {/* Right: Actions */}
        <div className="flex items-center gap-3 max-sm:w-full max-sm:justify-between">
          <button
            type="button"
            onClick={handleClose}
            className={`inline-flex items-center justify-center min-h-[42px] px-4 py-2 text-xs font-bold uppercase transition-all cursor-pointer border border-[var(--read-border,#541928)] bg-[var(--read-bg-surface-raised,#260B14)]/90 text-[var(--read-text-secondary,#C9A0A8)] hover:text-[var(--read-text-primary,#F5E6E8)] hover:border-[var(--read-text-secondary,#C9A0A8)] ${
              isTui ? 'rounded-none' : 'rounded-md'
            }`}
          >
            {isTui ? '[ CANCEL ]' : 'Cancel'}
          </button>

          <button
            type="button"
            onClick={handleApply}
            disabled={isCenteredThemeActive || isApplying}
            className={`inline-flex items-center justify-center min-h-[42px] px-6 py-2 text-xs font-bold tracking-wider uppercase transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--read-accent)] max-sm:w-full ${
              isCenteredThemeActive
                ? 'opacity-50 cursor-not-allowed bg-[var(--read-bg-surface)] text-[var(--read-text-secondary)] border border-[var(--read-border)]'
                : 'bg-[var(--read-accent)] text-white hover:opacity-90 active:scale-95 shadow-md'
            } ${isTui ? 'rounded-none border-2 border-[var(--read-accent)]' : 'rounded-lg'}`}
          >
            {isApplying
              ? isTui
                ? '[ APPLYING... ]'
                : 'Applying...'
              : isCenteredThemeActive
              ? isTui
                ? '[ ACTIVE ]'
                : 'Active'
              : isTui
              ? `[ APPLY ${centeredMeta.name.toUpperCase()} ]`
              : `Apply ${centeredMeta.name}`}
          </button>
        </div>
      </footer>
    </div>
  );
};

export default ThemeCarouselModal;
