# Phase 6 Removal Dry-Run: Complete Elimination of Old Switcher

> Prepared per `PROMPT_THEME_SWITCHER_FLEX_CAROUSEL.md` §14 before executing removals.

---

## 1. Inventory of Files & Assets to Delete

### A. Obsolete Components & Spikes
1. **`src/components/ThemePackSelector.astro`** (889 lines):
   - Omarchy-style 3D coverflow carousel modal `#theme-picker-modal`
   - `.theme-card-img` styling and 3D perspective transforms
   - Old drag, wheel, and keyboard navigation routines
   - Superseded completely by `src/components/theme-carousel/ThemeCarouselModal.tsx` and `ThemeCarouselLauncher.astro`.
2. **`src/dashboard/CarouselSpike.astro`** and **`src/dashboard/CarouselSpikeReact.tsx`**:
   - Dev spike files created in Phase 1 to prove WebGL2 and React island bundle isolation. Cleaned up per §2.H (Repository Anti-Clutter & Clean-As-You-Go Discipline).

### B. Obsolete Preview SVG Assets
Replaced by optimized, same-origin 16:10 WebP previews in `public/theme-previews/*.webp` and `manifest.json`:
1. `public/theme-previews/pomegranate.svg`
2. `public/theme-previews/catppuccin.svg`
3. `public/theme-previews/gruvbox.svg`
4. `public/theme-previews/solarized.svg`
5. `public/theme-previews/tokyo-night.svg`
6. `public/theme-previews/nord.svg`
7. `public/theme-previews/dracula.svg`

---

## 2. Callsite Updates & Modernization

### A. `src/components/Header.astro`
- **Before**: Imported and rendered `<ThemePackSelector />`.
- **After**: Directly renders the clean, token-styled theme launcher trigger `#theme-toggle-btn` (palette icon with `aria-haspopup="dialog"` and `aria-label="Change Theme (Press T)"`), followed by `<ThemeToggle />` for quick light/dark switching.

### B. `tests/theme-switching.test.ts`
- **Before**: Referenced `ThemePackSelector` in test description and assertions.
- **After**: Updated to assert that the real homepage renders the header theme switcher button `#theme-toggle-btn` and `#theme-carousel-container`.

### C. `astro.config.mjs`
- Remove dev spike route `/dev/carousel-spike` injection from `devDashboardIntegration()`.

---

## 3. Post-Removal Zero-Reference Audit Plan

Run:
```bash
git grep -n -E "ThemePackSelector|theme-pack-modal|theme-card-img|theme-previews/.*\.svg"
```
The output must be **strictly empty** (0 matches outside this dry-run document).
