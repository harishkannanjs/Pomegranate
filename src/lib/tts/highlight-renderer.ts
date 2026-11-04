/**
 * highlight-renderer.ts
 * Manages word-by-word visual highlighting in the article DOM.
 * Primary method: CSS Custom Highlight API (zero DOM mutation).
 * Fallback: runtime span wrapping for legacy browsers.
 */

export interface HighlightWordTarget {
  wordIndex?: number;
  range: Range | null;
  element?: HTMLElement | null;
}

export class HighlightRenderer {
  public static readonly HIGHLIGHT_NAME = 'pomegranate-listen-active';
  private hasCustomHighlightSupport: boolean;
  private currentRange: Range | null = null;
  private fallbackSpan: HTMLElement | null = null;
  private userScrolled = false;
  private autoFollowEnabled = true;

  constructor() {
    this.hasCustomHighlightSupport =
      typeof CSS !== 'undefined' &&
      typeof (CSS as unknown as { highlights?: unknown }).highlights !== 'undefined';
  }

  public isCustomHighlightSupported(): boolean {
    return this.hasCustomHighlightSupport;
  }

  public getCurrentRange(): Range | null {
    return this.currentRange;
  }

  public highlightWord(target: HighlightWordTarget): void {
    if (this.hasCustomHighlightSupport && target.range) {
      this.highlightViaCustomApi(target.range);
    } else if (target.element) {
      this.highlightViaFallback(target.element);
    }

    if (this.autoFollowEnabled && !this.userScrolled) {
      this.scrollToWord(target);
    }
  }

  private highlightViaCustomApi(range: Range): void {
    try {
      const cssHighlights = (
        CSS as unknown as {
          highlights: {
            set: (name: string, highlight: unknown) => void;
            delete: (name: string) => void;
          };
        }
      ).highlights;

      // Global Highlight constructor
      const HighlightCtor = (
        globalThis as unknown as {
          Highlight: new (...ranges: Range[]) => unknown;
        }
      ).Highlight;

      if (HighlightCtor) {
        this.currentRange = range;
        const hl = new HighlightCtor(range);
        cssHighlights.set(HighlightRenderer.HIGHLIGHT_NAME, hl);
      }
    } catch {
      // Gracefully continue if browser throws on custom highlight
    }
  }

  private highlightViaFallback(element: HTMLElement): void {
    this.clearFallback();
    // In fallback mode, add active class to target element or active word span
    element.classList.add('speech-word-active');
    this.fallbackSpan = element;
  }

  private clearFallback(): void {
    if (this.fallbackSpan) {
      this.fallbackSpan.classList.remove('speech-word-active');
      this.fallbackSpan = null;
    }
  }

  public scrollToWord(target: HighlightWordTarget): void {
    const el = target.element || (target.range?.commonAncestorContainer.parentElement as HTMLElement | null);
    if (!el || typeof el.getBoundingClientRect !== 'function') return;

    const rect = el.getBoundingClientRect();
    const viewportHeight = window.innerHeight || 800;

    // Only scroll if outside vertical comfort band (25% - 75% of screen height)
    if (rect.top < viewportHeight * 0.25 || rect.bottom > viewportHeight * 0.75) {
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

      el.scrollIntoView({
        behavior: prefersReducedMotion ? 'instant' : 'smooth',
        block: 'center',
      });
    }
  }

  public markUserScrolled(): void {
    this.userScrolled = true;
  }

  public resumeAutoFollow(): void {
    this.userScrolled = false;
  }

  public clear(): void {
    if (this.hasCustomHighlightSupport) {
      try {
        const cssHighlights = (
          CSS as unknown as {
            highlights: { delete: (name: string) => void };
          }
        ).highlights;
        cssHighlights.delete(HighlightRenderer.HIGHLIGHT_NAME);
      } catch {}
    }
    this.clearFallback();
    this.currentRange = null;
    this.userScrolled = false;
  }
}
