# AS-IS Architecture Audit: FlexCarousel Theme Switcher Replacement

> Documented in Phase 0 per `PROMPT_THEME_SWITCHER_FLEX_CAROUSEL.md`.
> Factual map of the existing theme switching system, dependencies, DOM attributes, event contracts, and baselines.

---

## 1. Current Switcher Inventory

The current theme switching surface consists of two primary UI components in the navbar, a theme pack registry, an inline FOUC-prevention script, and associated assets:

1. **`src/components/ThemeToggle.astro`**:
   - **Markup & Role**: Pill button `#theme-toggle` in the navbar with adaptive Sun (`#theme-toggle-sun`) and Moon (`#theme-toggle-moon`) SVGs and screen-reader label `#theme-toggle-text`.
   - **Styling**: `header-nav-btn group flex items-center justify-center w-7 h-7 rounded-[2px] border border-outline-variant hover:border-primary text-on-surface-variant hover:text-primary bg-surface-container-low`.
   - **Behavior**: Toggles color mode between `dark` and `light`. Reads/writes `localStorage` keys `'theme'` and `'mode'` (supports `'system'`).
   - **Events**: Dispatches `window.dispatchEvent(new CustomEvent('theme-change', { detail: { theme: nextTheme, mode: nextTheme, preference: nextTheme } }))`.

2. **`src/components/ThemePackSelector.astro`**:
   - **Markup & Role**: Omarchy-style 3D coverflow carousel modal `#theme-picker-modal` triggered by `#theme-pack-button` in the navbar.
   - **Trigger**: Palette icon button with tooltip `"Change Theme Pack [Press T]"`.
   - **Modal Structure**:
     - Backdrop `#theme-picker-backdrop` (`fixed inset-0 bg-black/75 backdrop-blur-md`).
     - Ambient glow layer `#theme-picker-ambient-glow`.
     - Close button `#theme-picker-close-btn` with `Dismiss <kbd>Esc</kbd>`.
     - Track `#theme-carousel-track` with 3D perspective (`perspective: 1200px; transform-style: preserve-3d`).
     - Cards `.theme-picker-card.theme-pack-option` with `.theme-card-img` rendering preview images.
     - Clip-path angled card frames (`polygon(2.5% 0%, 100% 0%, 97.5% 100%, 0% 100%)`).
     - Bottom detail HUD with active theme name, mode badge, and status.
   - **Scripts**: 889 lines of inline client JavaScript managing 3D trigonometry transforms, pointer dragging, wheel scrolling, arrow key navigation, and theme application.

3. **Theme Registry & Logic**:
   - `src/lib/themes/packs.ts`: Defines theme packs (`pomegranateTheme`, `catppuccinTheme`, `gruvboxTheme`, `solarizedTheme`, `tokyoNightTheme`, `nordTheme`, `draculaTheme`).
   - `src/lib/themes/switcher.ts`: Exports `THEME_SEQUENCE`, `THEME_META`, `warmThemeFont`, `isInputFocused`, `announceTheme`, `applyTheme`, `cycleTheme`, `createThemeScroller`.
   - `src/lib/themes/types.ts`: Type definitions for `ThemePack`, `ThemeId`, `ColorMode`, `ReadTokens`, `ChromeTokens`.
   - `src/lib/themes/schema.ts`: Zod schema validating theme tokens.
   - `src/lib/themes/index.ts`: Public API re-exports.

4. **Styles & Tokens**:
   - `src/styles/theme-tokens.css`: Core definitions for 7 themes across both dark and light modes, including `--font-theme` stacks, `--read-*` tokens, and `--chrome-*` tokens.
   - `src/styles/global.css`: Tailwind `@theme` mappings, base styles, CSS variables, and utility classes.

5. **Inline FOUC Prevention Script**:
   - `src/layouts/BaseLayout.astro` (lines 69-130): Synchronous inline script in `<head>` reading `localStorage` keys `'theme-pack'`, `'pomegranate_theme'`, `'mode'`, `'theme'` and setting `data-theme`, `data-mode`, `data-mode-preference`, and `dark`/`light` classes on `document.documentElement` before first paint.

6. **Static Preview Assets**:
   - `public/theme-previews/*.svg`: 7 SVGs (`pomegranate.svg`, `catppuccin.svg`, `gruvbox.svg`, `solarized.svg`, `tokyo-night.svg`, `nord.svg`, `dracula.svg`).
   - `public/theme-previews/*.png`: 7 PNG fallback images.

7. **Tests**:
   - `tests/theme-switching.test.ts`: 14-state theme switching matrix and component rendering tests.
   - `tests/omarchy-theme-switcher.test.ts`: Coverflow 3D mechanics and font prewarming tests.
   - `tests/system-preference-mode.test.ts`: Three-state mode sync tests.
   - `tests/themes.test.ts`: Theme schema and token structure verification.

---

## 2. Theme Registry & Metadata

The system contains 7 themes in strict canonical sequence (`src/lib/themes/switcher.ts`):

| Index | ID | Display Name | UI Mode | Primary Font Stack | Default Accent | Light/Dark Variants? |
|---|---|---|---|---|---|---|
| 0 | `pomegranate` | Pomegranate | `tui` | `Consolas, "Courier New", Courier, monospace` | `#E63956` | Yes (Dark default, Light) |
| 1 | `catppuccin` | Catppuccin | `standard` | `'JetBrains Mono', monospace` | `#F5C2E7` | Yes (Mocha Dark, Latte Light) |
| 2 | `gruvbox` | Gruvbox | `standard` | `'IBM Plex Mono', monospace` | `#FE8019` | Yes (Dark, Light) |
| 3 | `solarized` | Solarized | `standard` | `'Source Code Pro', monospace` | `#B58900` | Yes (Dark, Light) |
| 4 | `tokyo-night` | Tokyo Night | `standard` | `'Cascadia Code', monospace` | `#BB9AF7` | Yes (Dark, Light) |
| 5 | `nord` | Nord | `standard` | `'JetBrains Mono', monospace` | `#88C0D0` | Yes (Dark, Light) |
| 6 | `dracula` | Dracula | `standard` | `'Fira Code', monospace` | `#FF79C6` | Yes (Dark, Light) |

- **Default Theme**: `pomegranate` (`data-theme="pomegranate"`, `data-theme-mode="tui"`).
- **Light/Dark Coverage**: All 7 themes have both dark and light palette definitions in `src/styles/theme-tokens.css`.

---

## 3. Apply Path & Contract Analysis

Currently, theme application occurs in two places:
1. `src/lib/themes/switcher.ts:applyTheme(rawThemeId, options)`:
   - Sets `data-theme` attribute and `dataset.theme`.
   - Persists to `localStorage`: `'theme-pack'`, `'pomegranate_theme'`.
   - Dispatches `theme-pack-change` (`detail: { theme }`) and `pomegranate-theme` (`detail: theme`).
   - Uses `document.startViewTransition` with a 100° split wipe if supported and not reduced-motion.
2. `src/components/ThemeToggle.astro`:
   - Handles dark/light mode toggle.
   - Sets `data-mode` attribute (`'dark'` | `'light'`) and toggles `.dark` / `.light` CSS classes.
   - Persists to `localStorage`: `'theme'`, `'mode'`.
   - Dispatches `theme-change` (`detail: { theme: mode, mode, preference }`).

**Target Single Contract for Phase 4+**:
Extract a consolidated `applyTheme(themeId: ThemeId, variant?: 'dark' | 'light', options?: ApplyThemeOptions)`:
- Sets `<html>` attributes:
  - `data-theme="{themeId}"`
  - `data-theme-mode="tui" | "standard"`
  - `data-theme-accent="{meta.accent}"`
  - `data-mode="dark" | "light"`
  - `class="dark" | "light"`
- Storage persistence:
  - `localStorage.setItem('pomegranate:theme', themeId)`
  - Legacy backward-compatibility keys: `localStorage.setItem('theme-pack', themeId)`, `localStorage.setItem('pomegranate_theme', themeId)`.
  - Color mode persistence: `localStorage.setItem('mode', variant)`, `localStorage.setItem('theme', variant)`.
- Event dispatching:
  - `window.dispatchEvent(new CustomEvent('theme-change', { detail: { mode: variant, theme: themeId } }))`
  - Legacy event compatibility: `theme-pack-change` (`detail: { theme: themeId }`), `pomegranate-theme` (`detail: themeId`).
- Toolbar re-sync triggers on `astro:page-load`, `astro:after-swap`, `pomegranate:post-swapped`.

---

## 4. Consumers of `theme-change` and Theme Attributes

1. **Giscus Comments (`src/components/GiscusComments.astro`)**:
   - Listens to `theme-change` and `theme-pack-change`.
   - Computes whether dark mode is active and posts `set-theme` message to Giscus iframe.
2. **Mermaid Diagrams (`src/components/Mermaid.astro`)**:
   - Listens to `theme-change` and `theme-pack-change`.
   - Re-runs `renderMermaid()` after a 50ms layout tick.
3. **Highlighter (`src/components/Highlighter.astro`, `src/lib/highlighter/`)**:
   - Inherits colors dynamically from CSS variables (`--read-accent`, `--read-border`).
   - Zero DOM mutation needed; reactive to token recalculation.
4. **Listen On-Device TTS (`src/components/AudioReader.astro`, `src/lib/tts/`)**:
   - Subtitle word highlighting uses `::highlight(pomegranate-listen-active)`.
   - Inherits `--read-accent` and `--on-primary` directly from theme tokens.
5. **Football Upload Arcade Game (`src/components/dashboard/football-game.ts`)**:
   - Listens to `theme-change` and `pomegranate:theme-change`.
   - Re-reads canvas colors via `getComputedStyle(document.documentElement)`: `--read-bg-surface`, `--read-text-primary`, `--read-accent`.
6. **Destroy Page Arcade Game (`src/components/DestroyPageButton.astro`)**:
   - Listens to `theme-pack-change` and updates badge colors.
7. **Settings Tab (`src/components/dashboard/SettingsTab.astro`)**:
   - Listens to `theme-change` and `theme-pack-change` to update active radio badges and card highlights.

---

## 5. Keyboard Shortcuts Inventory

| Shortcut | Scope | Component | Function | Collision Risk |
|---|---|---|---|---|
| `t` / `T` (no modifiers) | Global (when not typing in inputs) | `ThemePackSelector.astro` | Opens theme picker modal | Reused as shortcut to open FlexCarousel modal |
| `Ctrl+K`, `Cmd+K`, `/` | Global (when not in inputs) | `CommandPalette.astro` | Opens search palette | None (distinct) |
| `Alt+R` | Global | `ReaderModeButton.astro` | Toggles Eye Comfort / Reader Mode | None (distinct) |
| `Ctrl+O` | Local dev | `BlogUploader.astro` | Opens file picker | None (distinct) |
| `e` (no modifiers) | Global | `ProfileEditor.astro` | Quick profile editor | None (distinct) |
| `Escape` | Modal/Drawer scopes | All modals | Closes active modal/drawer/zoom | Preserved; carousel zoom consumes first, modal consumes second |
| `ArrowLeft` / `ArrowRight` | Modal scope | Carousel modal | Navigates cards | Owned by FlexCarousel |
| `Enter` / `Space` | Modal scope | Carousel modal | Focuses/zooms active card | Owned by FlexCarousel |

---

## 6. Light / Dark Behavior

- In dark mode: `html.dark` and `html[data-mode="dark"]` are active; the toggle button displays the Sun icon (`#theme-toggle-sun`), indicating clicking will switch to Light.
- In light mode: `html.light` and `html[data-mode="light"]` are active; the toggle button displays the Moon icon (`#theme-toggle-moon`), indicating clicking will switch to Dark.
- System mode preference: If `localStorage.getItem('mode') === 'system'`, `window.matchMedia('(prefers-color-scheme: dark)')` determines the initial state and updates dynamically on OS theme change.

---

## 7. Navbar Placement

- **Desktop Header (`src/components/Header.astro`)**:
  - Located in the right-hand action cluster (`flex items-center gap-1.5 pl-2 border-l border-outline-variant/50`).
  - Order: `<ThemePackSelector />` (palette icon), then `<ThemeToggle />` (sun/moon icon), then settings link (in dev).
- **Mobile Drawer (`src/components/two-pane/MobileDrawer.astro`)**:
  - Contains drawer controls and mirrors navigation links.
- **Dev Dashboard / Settings (`src/components/dashboard/SettingsTab.astro`)**:
  - Dedicated theme grid and 3-state color mode selector (`System`, `Dark`, `Light`).

---

## 8. Toolchain & Environment Specifications

- **Astro**: `astro@5.18.2` (locked), static output (`output: 'static'`).
- **Tailwind**: `@tailwindcss/vite@4.3.3` with Tailwind v4 `@source` directives scanning `src/**/*.{astro,html,js,jsx,md,mdx,svelte,ts,tsx,vue}`.
- **TypeScript**: `typescript@5.9.3` with `astro/tsconfigs/strict`. `docs/` excluded in `tsconfig.json`.
- **ESLint**: `eslint@10.11.0`, `eslint-plugin-astro@3.2.1`, `typescript-eslint@8.70.1`. `docs/**` added to ignores.
- **Prettier**: `prettier@3.9.9`, `prettier-plugin-astro@1.1.0`. `docs/` added to `.prettierignore`.
- **Vitest**: `vitest@5.0.2` (37 test suites, 326 tests currently green).
- **Pagefind**: `pagefind@1.5.2` post-build indexer.
- **Fonts**: Self-hosted via `@fontsource/*` (JetBrains Mono, IBM Plex Mono, Source Code Pro, Cascadia Code, Fira Code); Pomegranate uses system Consolas stack (`Consolas, "Courier New", Courier, monospace`).
- **React**: Not yet installed (to be installed in Phase 1 as `@astrojs/react`, `react`, `react-dom`, `ogl`).

---

## 9. Baselines

- **Production Build Status**: Clean (`bun run build` succeeds in ~120s including checks, builds, and Pagefind search indexing).
- **Bundle Sizes (Pre-React Baseline)**:
  - Total `dist/` size: ~12 MB (includes pre-rendered pages, KaTeX fonts, OG images, search indexes).
  - Main client script bundles in `dist/_astro/`:
    - `ClientRouter...js`: 15.36 KB (uncompressed)
    - `AudioReader...js`: 32.23 KB (uncompressed)
    - `Highlighter...js`: 37.37 KB (uncompressed)
    - `Mermaid...js`: 1.65 KB (uncompressed)
    - `Asciinema...js`: 0.83 KB (uncompressed)
    - `preload-helper...js`: 1.12 KB (uncompressed)
- **Initial Page JS**: ~16.5 KB initial JS (ClientRouter + preload helper) for standard post/home views. React and WebGL are absent from initial page load.

---

## 10. Design Tokens for Modal Chrome

The modal chrome will strictly use existing project design tokens:

| Token Category | Token Variable | Role / Value |
|---|---|---|
| **Surface (Base)** | `var(--read-bg-base)` | Scrim backdrop backing, dialog base canvas |
| **Surface (Container)** | `var(--read-bg-surface)` | Modal container card background (`#17060A` in Pomegranate Dark) |
| **Surface (Raised)** | `var(--read-bg-surface-raised)` | Header flag-bar, card inner well (`#260B14` in Pomegranate Dark) |
| **Outline (Border)** | `var(--read-border)` | Modal outer frame border (`#541928` in Pomegranate Dark) |
| **Outline (Strong)** | `var(--read-border-strong)` | Active border, focus outlines (`#8A263E` in Pomegranate Dark) |
| **Text (Primary)** | `var(--read-text-primary)` | Dialog titles, active card caption, button text (`#F5E6E8`) |
| **Text (Secondary)** | `var(--read-text-secondary)` | Counter digits, subtitles, key hints (`#D4B4BC`) |
| **Text (Tertiary)** | `var(--read-text-tertiary)` | Inactive indicators, separator slashes (`#A87A84`) |
| **Accent** | `var(--read-accent)` | Active theme indicator, focus ring (`#E63956`) |
| **Accent Fill** | `var(--read-accent-fill)` | Primary Apply button background (`#A3162C`) |
| **Scrim / Overlay** | `rgba(0, 0, 0, 0.75)` | Darkened backdrop with backdrop blur |
| **Focus Ring** | `var(--read-accent)` | Outline ring for focused elements (`focus-visible:ring-2`) |
| **Corner Radius (TUI)** | `0px` (`rounded-none`) | Rigid terminal geometry for Pomegranate mode |
| **Corner Radius (Std)** | `8px`–`12px` (`rounded-lg`) | Rounded container and cards for Standard mode |
| **Font (All Text)** | `Consolas, "Courier New", Courier, monospace` | **Default Pomegranate font token** across all 7 themes |

---

## 11. WebGL2 Reality Check

- **Local Workstation**: Evaluated in headless browser environment (`browser.evaluate`).
  - `webgl2`: `true`
  - `renderer`: `"WebKit WebGL"` / Angle SwiftShader on headless Chromium.
- **CI / Headless Environments**: Headless Chromium provides WebGL2 via SwiftShader software rendering (`--use-angle=swiftshader` or ANGLE backend). Headless WebKit in CI environments may lack WebGL2 context without display emulation.
- **Graceful Fallback**: When `canvas.getContext('webgl2')` returns `null` or context is lost, the component will seamlessly render the accessible **List View** fallback.

---

## 12. Top 10 Risks & Mitigations

1. **Initial Page JS Bloat**: React, ReactDOM, and OGL must not load on initial page load.
   - *Mitigation*: Dynamic `import()` only when `#theme-toggle-btn` is activated or hovered; verify with bundle report.
2. **WebGL Context Leaks on Re-open**: Opening and closing modal repeatedly could exhaust WebGL contexts (browsers limit to ~8-16 contexts).
   - *Mitigation*: Fully dispose renderer, destroy geometry/programs/textures, and unmount React root on modal close. Add 50× open/close lifecycle test.
3. **View Transition & Astro Lifecycle Glitches**: ClientRouter swaps could leave orphaned modals or broken bindings.
   - *Mitigation*: Unmount and clean up container on `astro:before-swap`; re-bind launcher on `astro:page-load`.
4. **Font Rendering Inconsistencies**: Consolas is a system font absent on Linux CI.
   - *Mitigation*: Preview generator detects resolved fonts; test verifies Consolas on host; generator provides fallback flag with manifest recording.
5. **Theme Flash on Page Load (FOUC)**: Changing themes could cause white/dark flash on reload.
   - *Mitigation*: Retain inline blocking `<script>` in `BaseLayout.astro` `<head>` unchanged; verify zero layout shift.
6. **Cross-Origin Texture Taint**: Remote or data-URL images can taint WebGL canvases and break `getImageData`.
   - *Mitigation*: All theme preview cards are same-origin WebP assets generated into `public/theme-previews/`.
7. **Accidental Theme Changes During Drag/Zoom**: Browsing through cards could inadvertently trigger theme application.
   - *Mitigation*: Decision D1 enforced: browsing only updates active preview in modal; theme only applies when explicit "Apply Theme" button is clicked.
8. **Keyboard Focus Trap Trapping Escape Key**: Component's internal Escape handling for zoom might conflict with modal dismiss.
   - *Mitigation*: Hierarchical Escape routing: if zoom is open, component closes zoom; if zoom is closed, modal dismisses and returns focus to trigger.
9. **Mobile Bottom Sheet Layout Clipping**: Notches, virtual keyboards, and home indicators on phones.
   - *Mitigation*: Full-width bottom sheet layout below 640px using `dvh`/`svh` units, `safe-area-inset-bottom` padding, and 44px touch targets.
10. **Old Switcher Residue**: Lingering references to `ThemePackSelector` or old `.svg` files after Phase 6.
    - *Mitigation*: Exhaustive grep and removal dry-run verification in Phase 6 ensuring 0 references.

---

## 13. Architectural Decisions (D1 – D5)

- **D1 (Selection Model)**: **Explicit Apply Button**. Browsing through the carousel (`onChange`) updates the centered preview card and displays an `"Apply <Theme>"` button (`[ APPLY POMEGRANATE ]` in TUI). Browsing/zooming never changes the site theme. The modal closes with a brief transition after Apply is confirmed.
- **D2 (Card Radius per Mode)**: **Mode-Adaptive Radius**. `radius = 0` in TUI mode (Pomegranate), matching authentic terminal box structure. In Standard mode (Catppuccin, Gruvbox, etc.), radius is dynamically set to the mode's card radius token (`10px`).
- **D3 (Light/Dark Handling)**: **Integrated Mode Switch**. The modal includes a token-styled switch for themes with light/dark variants. Toggling swaps card textures live and applies the corresponding color variant. The navbar Sun/Moon toggle also remains available for quick switching.
- **D4 (Open/Close Mounting Strategy)**: **Lazy Island Mount-on-Open**. Trigger launcher in vanilla JS (< 2.5 KB). React root and `FlexCarousel` mount on modal open and unmount completely on modal close, ensuring WebGL resources are freed and intro animations replay cleanly.
- **D5 (Preview Generation Environment)**: **Headless Browser Generator**. Automated script `scripts/generate-theme-previews.mjs` renders the real home page at 1024×640 (16:10 aspect ratio), checks font resolution, and outputs optimized same-origin `.webp` files plus `manifest.json`.
