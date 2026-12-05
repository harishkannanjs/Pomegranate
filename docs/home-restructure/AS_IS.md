# Pomegranate Home Restructure: AS-IS System Audit & Architectural Baseline

**Document**: `docs/home-restructure/AS_IS.md`  
**Phase**: Phase 0 — Audit & System Mapping  
**Date**: October 28, 2026  
**Status**: APPROVED & LOCKED FOR PHASE 1  

---

## 1. Routes & Layout Hierarchy

### 1.1 Existing Route Inventory
| Route Path | File Source | Rendering Model | Output Location | Description |
|---|---|---|---|---|
| `/` | `src/pages/index.astro` | SSG (`output: 'static'`) | `dist/index.html` | Current 3-column home page (Catalogue, Profile Hero/Latest Blog, Telemetry stats). |
| `/blog/[...slug]` | `src/pages/blog/[...slug].astro` | SSG (`getStaticPaths()`) | `dist/blog/[slug]/index.html` | Dedicated article route rendering `BlogPostLayout.astro`. |
| `/about` | `src/pages/about.astro` | SSG | `dist/about/index.html` | Public author profile and system capabilities page. |
| `/404` | `src/pages/404.astro` | SSG | `dist/404.html` | Fallback terminal 404 page with buffer diagnostic. |
| `/feed.xml` & `/rss.xml` | `src/pages/feed.xml.ts`, `src/pages/rss.xml.ts` | Static XML endpoint | `dist/feed.xml`, `dist/rss.xml` | RSS 2.0 XML distribution feed. |
| `/og/[...slug].png` | `src/pages/og/[...slug].png.ts` | Build-time Satori image generation | `dist/og/[slug].png` | Dynamic OpenGraph preview images. |
| `/profile/` (dev-only) | `src/dashboard/profile.astro` | Injected via `astro:config:setup` hook | **Excluded from `dist/`** | Dev dashboard (File Upload & Settings tabs). |

### 1.2 Layout Hierarchy & Shell Composition
```
BaseLayout.astro (src/layouts/BaseLayout.astro)
├── <head>
│   ├── Meta (charset, viewport, canonical, description)
│   ├── OpenGraph / Twitter Cards (title, image, type)
│   ├── FOUC Prevention inline script (localStorage theme-pack & mode sync)
│   ├── Cookie-Free Privacy Analytics inline script
│   └── <ClientRouter /> (Astro 5 AstroTransitions API enabled globally)
├── <body>
│   ├── <Header /> (Brand wordmark, Search button, ThemePackSelector, ThemeToggle, Settings/About link)
│   ├── <slot /> (Page content: IndexPage, BlogPostLayout, AboutPage)
│   └── <Footer /> (Author attribution, RSS link, terminal status ticks)
```

### 1.3 View Transitions & ClientRouter Baseline
- `BaseLayout.astro` imports `{ ClientRouter } from 'astro:transitions'` and mounts `<ClientRouter />` directly before `</head>` (line 299).
- Astro 5 client router handles client-side document fetches and DOM swapping (`astro:before-swap`, `astro:after-swap`, `astro:page-load`).
- Transition names currently in use: `transition:name="post-title-${slug}"` on article headings.
- `transition:persist` is currently used on header elements. The new two-pane layout will leverage `transition:persist` on the left column shell and bottom reader toolbar to maintain mount continuity during article swaps.

---

## 2. Post Page Anatomy

When a post is loaded in `src/pages/blog/[...slug].astro` via `src/layouts/BlogPostLayout.astro`, components render in this strict vertical sequence:

1. **Reading Progress Bar** (`src/components/ReadingProgressBar.astro`): Fixed top edge 2px line, gated by `features.readingProgressBar`.
2. **Directory Breadcrumb**: `ROOT / Blogs / <track> / <filename>`.
3. **Article Header** (`<header>`):
   - Title (`h1`) with `data-terminal-heading`.
   - Meta bar: `Published <pubDate>`, `Updated <updatedDate>`, reading time, and `<ChangelogPopover />`.
   - Reader Control Bar (HUD boxed panel):
     - Tags badges (`TagBadge.astro`).
     - Actions: `AudioReader.astro` (Listen), `ReaderModeButton.astro` (Eye Comfort Alt+R), `TextMagnifier.astro` (Magnifier), `Highlighter.astro`, `DestroyBlogButton.astro`, `CopyLinkButton.astro`, `CopyMarkdownButton.astro`.
   - `<SeriesStrip />` (rendered if post is part of a series).
4. **Table of Contents** (`src/components/TableOfContents.astro`):
   - Inline mode rendered on `< xl` screens before article prose.
   - Rail mode rendered on `>= xl` screens floating alongside article prose.
5. **Prose Article Body** (`<section class="prose ...">`): Rendered MDX content via `<slot />` supporting Shiki syntax highlighting, KaTeX math, Mermaid diagrams, Asciinema replays, spoilers, and footnotes.
6. **Previous / Next Navigation** (`src/components/PrevNextNav.astro`).
7. **Related Posts** (`src/components/RelatedPosts.astro`): 3 posts with shared tags.
8. **Comments Section** (`src/components/GiscusComments.astro`): Giscus GitHub discussions iframe.
9. **Global Enhancers**: `CodeBlockEnhancer.astro` (copy buttons & language headers), heading anchors script, live feature toggles applicator.

---

## 3. Comprehensive Feature Inventory Matrix

| Feature | Settings Toggle Key | Default | Where Renders Today | Client Script & Event Hooks | DOM Elements Touched | Scroll / Page Dependency | Keyboard Shortcut | Persistence (`localStorage`) | Target Location in New Layout | Lifecycle Risk on Swap |
|---|---|---|---|---|---|---|---|---|---|---|
| **Listen (AudioReader)** | `audioReader` | `true` | Top article action bar | `AudioReader.astro` (`astro:page-load`, `astro:before-swap`, `astro:after-swap`) | `#audio-reader-container`, `#audio-player-element`, `speech-part-block`, subtitle spans | Auto-scrolls window to active subtitle line | None | None | Bottom Reader Toolbar (Right action cluster) | Must pause and release prior `<audio>` element; clean subtitle spans |
| **Eye Comfort (Reader Mode)** | `readerMode` | `true` | Top article action bar | `ReaderModeButton.astro` (`astro:page-load`, `astro:before-swap`, `astro:after-swap`) | `html.reader-mode-active`, `#reader-mode-btn` | Shifts layout to distraction-free reading width | `Alt+R` | `pomegranate:reader-mode` | Bottom Reader Toolbar | Must preserve active toggle state without unmounting |
| **Text Magnifier** | `textMagnifier` | `true` | Top article action bar | `TextMagnifier.astro` (`astro:page-load`, `astro:before-swap`) | `#magnifier-loupe`, `#magnifier-puck`, `html.magnifier-active` | Tracks mouse / touch on article container | `Alt+M` | None | Bottom Reader Toolbar | Must detach mouse/touch listeners and remove loupe canvas on swap |
| **Highlighter** | `highlighter` | `true` | Top article action bar | `Highlighter.astro` (`astro:page-load`, `astro:before-swap`) | `#hl-floating-toolbar`, `mark.pomegranate-highlight`, `#hl-drawer` | Viewport-anchored floating toolbar near selection | None | `pomegranate:highlights:<postSlug>` | Bottom Reader Toolbar (Highlights drawer trigger) | Must re-anchor highlights against newly rendered post DOM on swap |
| **Copy Link** | `copyLink` | `true` | Top article action bar | `CopyLinkButton.astro` (`astro:page-load`) | `#copy-link-btn`, tooltip span | Copies canonical post URL | None | None | Bottom Reader Toolbar | Must copy active post's real canonical URL, not shell |
| **Copy Markdown** | `copyMarkdown` | `true` | Top article action bar | `CopyMarkdownButton.astro` (`astro:page-load`) | `#copy-md-btn`, tooltip span | Reads raw Markdown content prop | None | None | Bottom Reader Toolbar | Must bind active post's raw content |
| **Table of Contents (TOC)** | `tableOfContents` | `true` | Inline (<1280px) & Fixed Rail (>=1280px) | `TableOfContents.astro` (`scroll`, `astro:page-load`) | `#toc-rail`, `#toc-inline`, TOC anchor links | Tracks scroll position of headings in prose | None | None | Bottom Reader Toolbar (Popover on desktop, sheet on mobile) | Must re-index active headings and re-attach scroll listener |
| **Reading Progress Bar** | `readingProgressBar` | `true` | Fixed top window edge | `ReadingProgressBar.astro` (`scroll`, `resize`, `astro:after-swap`) | `#reading-progress-fill` | Tracks window scroll progress | None | None | Top edge of Main Reader Panel | Must re-calculate scroll bounds on post swap |
| **Series Navigation** | Inherent | `true` | Article header strip & PrevNext | `SeriesStrip.astro`, `PrevNextNav.astro` | `#series-strip`, part badges | Links to other series parts | None | None | Main Panel Header & Post-Article Section | Must accurately reflect series part of current post |
| **Related Posts** | `relatedPosts` | `true` | Post footer | `RelatedPosts.astro` | `#related-posts-grid` | None | None | None | Main Panel Post-Article Section | Refreshed per post metadata |
| **Giscus Comments** | `giscus` (in `siteConfig`) | `true` | Post footer | `GiscusComments.astro` (`astro:page-load`, `theme-change`) | `#giscus-container`, iframe | Dynamic script injection | None | None | Main Panel Post-Article Section | Must re-inject iframe with new post term mapping |
| **Arcade Game (Destroy Blog)** | `destroyBlog` | `true` | Top article action bar | `DestroyBlogButton.astro` | `#destroy-blog-btn`, iframe modal | Reads active article full URL | None | None | Bottom Reader Toolbar | Must update target URL for Sprite Fusion sandbox |
| **Code Block Enhancer** | Inherent | `true` | All `<pre><code>` | `CodeBlockEnhancer.astro` (`astro:after-swap`) | `article pre`, language header, copy button | Wraps code blocks | None | None | Main Panel Article Body | Must run after DOM insertion without double-wrapping |
| **Heading Anchors** | Inherent | `true` | All `article h2, h3` | Inline script in `BlogPostLayout.astro` | `a.heading-anchor` | Copies hash URL & smooth scrolls | None | None | Main Panel Article Headings | Must re-attach to new headings on swap |
| **Search (Pagefind)** | Inherent | `true` | Header button & shortcut | `CommandPalette.astro` (`astro:after-swap`) | `#command-palette-modal`, search input | Global overlay | `Ctrl+K`, `/` | None | Header (Existing location preserved) | Selecting a result navigates to post URL in-place |
| **Theme Switcher** | Inherent | `true` | Header | `ThemePackSelector.astro` (Omarchy 3D carousel clone) | `#theme-pack-selector` | Re-skins document tokens | `T` (outside inputs) | `theme-pack`, `pomegranate_theme` | Header (Existing location preserved) | Preserves theme across swaps |

---

## 4. Global Listeners & Observers Audit

| Module / Component | Events Registered | Cleanup Mechanism | Risk Assessment | Mitigation Plan |
|---|---|---|---|---|
| `AudioReader.astro` | `wheel`, `touchmove`, `click` (delegated on article), `canplay`, `astro:before-swap` | Pauses audio on `astro:before-swap`; removes listener flags | Low | Explicit `destroy()` helper pauses audio, revokes object, clears subtitle intervals |
| `Highlighter.astro` | `selectionchange`, `click`, `keydown` (Esc), `scroll` | `AbortController` signal; `cleanupHighlighter()` on `astro:before-swap` | Low | Already uses `AbortController`; keep signal lifecycle active |
| `TextMagnifier.astro` | `mousemove`, `touchstart`, `touchmove`, `touchend`, `scroll`, `resize`, `keydown` (Esc) | `setMagnifierActive(false)` on `astro:before-swap` & `pagehide` | Medium | Verify that loupe canvas and mobile puck are destroyed on swap |
| `TableOfContents.astro` | `scroll` (throttled heading tracking), `click` | Overwrites `window._tocScrollHighlight` | Medium | Clear scroll listener before attaching new one on swap |
| `ReadingProgressBar.astro`| `scroll`, `resize` | Runs on `astro:after-swap` | Low | Ensure listener references single handler without duplicate bindings |
| `ReaderModeButton.astro` | `keydown` (Alt+R, Esc) | Flag guarded `window.__readerModeKeyHandlerRegistered` | Low | Global shortcut registered once; state reapplies on `astro:after-swap` |
| `GiscusComments.astro` | `theme-change`, `theme-pack-change` | Injects script on `astro:page-load` | Medium | Must wipe `#giscus-container.innerHTML = ''` before swap |

---

## 5. Settings Schema & Config Store

- **Schema Definition**: `src/site.config.ts` (`FeaturesConfig`, `SiteConfig`).
- **Live State Persistence**: `localStorage.getItem('pomegranate_features')` with fallback to legacy `blogly_features`.
- **Runtime Application**: `BlogPostLayout.astro` lines 258–287 (`applyLiveFeatureToggles()`) queries all `[data-feature="<key>"]` DOM nodes and toggles visibility via `display: none !important`.
- **HMR & Dev Sync**: When toggled in Settings Tab (`src/components/dashboard/SettingsTab.astro`), a custom event and `storage` event dispatch, instantly updating reader surfaces.

---

## 6. Theme & Chrome Rules

- **Theme Mode Split**:
  - `data-theme="pomegranate"` activates **TUI Mode** (Consolas monospace stack, 2px borders, sharp `rounded-none`, HUD corner brackets `hud-frame`, flag-bar headers, `[ Y ]` / `[ N ]` toggles).
  - All 6 community themes (Catppuccin, Gruvbox, Solarized, Tokyo Night, Nord, Dracula) activate **Standard Mode** (conventional rounded borders, JetBrains Mono / Cascadia / Fira Code stacks, standard badges).
- **HUD Corner Brackets**: Rendered via `<div class="hud-frame"><span class="hud-corner hud-corner-tl ..."></span>...</div>`. Must be preserved across all boxed containers.
- **Design Diff Constraint**: `design/DESIGN*.md` must remain completely untouched (`git diff -- design/` MUST BE EMPTY).

---

## 7. Tests Inventory

| Test File | Coverage Area | Native Command |
|---|---|---|
| `tests/home.test.ts` | Home page rendering, catalogue controls, profile details, telemetry | `bun run test tests/home.test.ts` |
| `tests/post.test.ts` | `BlogPostLayout.astro` rendering, title, prose, and metadata | `bun run test tests/post.test.ts` |
| `tests/single-source-contract.test.ts` | Single source of truth invariants, zero-duplicate readdir, telemetry parity | `bun run test tests/single-source-contract.test.ts` |
| `tests/posts-model.test.ts` | Canonical `PostRecord`, selectors, tags, series grouping | `bun run test tests/posts-model.test.ts` |
| `tests/theme-switching.test.ts` | 7 themes switching, tokens, mode toggle | `bun run test tests/theme-switching.test.ts` |
| `tests/highlighter.test.ts` | Highlight persistence, anchoring algorithm, DOM marks | `bun run test tests/highlighter.test.ts` |
| `tests/audio-pipeline.test.ts` | Piper TTS synthesis, prose stripping, MP3 encoding, manifest hashing | `bun run test tests/audio-pipeline.test.ts` |
| `tests/trash-and-batch.test.ts` | Soft-delete, preview modal, purge, batch tagging | `bun run test tests/trash-and-batch.test.ts` |
| `tests/dashboard.test.ts` | Dev dashboard tabs, profile editing, security exclusions | `bun run test tests/dashboard.test.ts` |

---

## 8. Top 10 Risks & Mitigation Strategies

1. **Risk: Memory / Listener Leaks Across In-Place Swaps**
   - *Mitigation*: Centralize reader features under an `initReader(root)` and `destroyReader()` lifecycle manager bound to Astro's `astro:before-swap` and `astro:after-swap`.
2. **Risk: Audio Player Ghost Playback**
   - *Mitigation*: Strictly pause, reset `.currentTime = 0`, and unload any active `<audio>` instance in `destroyReader()` before swapping in a new post.
3. **Risk: Table of Contents & Heading Sync Drift**
   - *Mitigation*: Re-query heading nodes and rebuild TOC active tracker on every swap; ensure `getScrollRoot()` resolves correctly.
4. **Risk: Highlighter Offset Misalignment**
   - *Mitigation*: Run `initHighlighter()` only after the new article DOM has mounted and re-anchored.
5. **Risk: Browser History / URL Desynchronization**
   - *Mitigation*: Leverage Astro's native `ClientRouter` so `window.history.pushState` and back/forward navigation (`popstate`) automatically manage URLs, title, and scroll restoration.
6. **Risk: Horizontal Overflow on Mobile / Small Screens**
   - *Mitigation*: Enforce `min-w-0`, `max-w-full`, and horizontal overflow clipping on code blocks, tables, and Asciinema containers. Assert `scrollWidth <= innerWidth`.
7. **Risk: Dashboard Code Leakage in Production**
   - *Mitigation*: The master-detail layout lives strictly in reader-facing routes (`src/pages/index.astro`, `src/pages/blog/[...slug].astro`); verify `test -d dist/profile` returns `EXCLUDED_CLEAN`.
8. **Risk: FOUC / Wrong Theme Flash on In-Place Swap**
   - *Mitigation*: Keep `transition:persist` on shell nodes and retain the inline theme synchronization script in `<head>`.
9. **Risk: Double-Wrapping Code Blocks & Diagrams**
   - *Mitigation*: `CodeBlockEnhancer.astro` checks `data-enhanced="true"` before wrapping.
10. **Risk: Focus Theft & Accessibility Degradation**
    - *Mitigation*: Move focus to the panel heading (`tabindex="-1"`) after swap; announce new article title via an `aria-live="polite"` region.

---

## 9. Architectural Decisions

1. **Scroll Model**: **Window Scroll Model with Sticky Left Column & Bottom Toolbar**.
   - *Reasoning*: The left column is `position: sticky` (desktop) and independently scrollable if post lists exceed viewport height. The main article prose scrolls naturally with the document window. This preserves full compatibility with existing scroll consumers (`ReadingProgressBar`, `TableOfContents` scroll highlighting, `Highlighter` toolbar positioning, Piper TTS subtitle auto-scroll, and browser-native scroll restoration).
2. **Home Default Content (`/`)**: **Featured Latest Post Loaded in Main Panel**.
   - *Reasoning*: When visiting the bare root URL `/`, the panel immediately presents the latest published research writeup with full reader capabilities. The URL remains `/`. Clicking any post in the left list swaps the panel and updates the URL to `/blog/<slug>`. This provides an immediate, engaging reading experience with zero empty space.
3. **Routing Mechanism**: **Astro 5 Native `ClientRouter` with Component Persistence**.
   - *Reasoning*: Astro 5's `ClientRouter` is already mounted in `BaseLayout.astro`. Using it provides standards-compliant HTML swapping, history navigation, title/meta synchronization, and progressive enhancement for non-JS visitors.
4. **Audio Player on Swap**: **Strict Stop & Reset**.
   - *Reasoning*: When switching posts, any ongoing audio playback is immediately halted and cleaned up. Never allow orphaned background playback.

---
*End of AS-IS System Audit & Architectural Baseline.*
