# MASTER PROMPT — Pomegranate: Replace the Theme Switcher With the React Bits `FlexCarousel` (WebGL), Adapted to All 7 Themes, Old Switcher Removed Completely

> **Where these files live:** create the folder `docs/theme-carousel/` at the repository root and put all three delivered files there, unchanged (`PROMPT_THEME_SWITCHER_FLEX_CAROUSEL.md`, `FlexCarousel.upstream.tsx`, `FlexCarousel.upstream-integration-notes.md`). Then tell the agent: "Read `docs/theme-carousel/PROMPT_THEME_SWITCHER_FLEX_CAROUSEL.md` completely and execute it." The agent must **not** copy the upstream `.tsx` into `src/` until Phase 2, and must make sure `docs/` is excluded from TypeScript checking, ESLint, Prettier and Tailwind source scanning (so the pristine file neither breaks `astro check` before React is installed nor generates CSS).
>
> Paste everything below into the coding agent, together with the two files delivered with this prompt:
> - `FlexCarousel.upstream.tsx` — the exact upstream component source (1411 lines, SHA-256 `b4e9f2897012580063e192b00a25ceb100cb6e342d1a7ff8de196957797a2887`).
> - `FlexCarousel.upstream-integration-notes.md` — the upstream props table and integration notes (SHA-256 `4c1140616cd1320c389b7c0ef574eabbe906343e10a02c4d6573dc5fefd205ee`).
>
> First verify both hashes (`sha256sum`). If a hash differs, stop and report; do not "fix" the source. Follow the phases in order. **Do not remove the old switcher until the new one passes the Phase 5 parity gate.** Overriding rule: **no other feature may be affected, and the theme, colors, fonts and branding stay exactly as they are.**

---

## 0. ROLE

You are a senior front-end/graphics engineer and release owner on **Pomegranate** (forkable Astro 5 static blog template with a local-only dev dashboard; Tailwind v4; 7 themes; TUI mode vs Standard mode). You work audit-first, port third-party code with a provable minimal diff, measure before deciding, prove nothing else broke, and report honestly. You never guess about code you have not read and never claim a check passed unless you ran it.

---

## 1. WHAT WE ARE BUILDING (owner's intent)

Replace the current theme-switching UI with **exactly** the React Bits `FlexCarousel` (https://reactbits.dev/components/flex-carousel): the WebGL2 row of cards that bends through an invisible lens, with its intro animation, spring physics, drag/wheel/keyboard behavior, focus-zoom, dispersion, captions and counter. Its cards are **previews of our 7 themes**. It must **blend with our product** (our tokens, fonts, TUI vs Standard chrome) while keeping the component's own animation and look intact. The old switcher is removed **completely**.

The reference usage (use these as the baseline prop values):
```tsx
<div style={{ width: '100%', height: '560px', position: 'relative' }}>
  <FlexCarousel
    items={items} preset="liquid" intro="rise" cardHeight={0.5} gap={12} squeeze={0.2}
    focusOnClick captions fit="natural" radius={0} lensWidth={0.74} lensHeight={1.18}
    tilt={62} roundness={1} bend={0.34} reach={0.38} curl="twist" dispersion={0.45}
    liquid={0} followCursor={false} autoplay={false} interval={4} captureWheel
  />
</div>
```
Install command from upstream: `npm install ogl` (the project also needs React; see Phase 1).

### Current system you are replacing (from the owner's architecture summary; verify in Phase 0)
- 7 themes, 2 structural modes: **TUI** (`pomegranate`: `data-theme="pomegranate"`, `data-theme-mode="tui"`, monospaced, rigid boxes, `rounded-none`, scanlines, ASCII accents) and **Standard** (`catppuccin` [Mocha dark / Latte light], `nord`, `tokyo-night`, `gruvbox`, `solarized`, `dracula`; `data-theme-mode="standard"`, rounded).
- `src/components/ThemeToggle.astro`: pill button `#theme-toggle-btn` in the header; cycles themes or toggles light/dark depending on context; dispatches `theme-change` on `window` with `{ mode, theme }` in `e.detail`.
- `src/components/ThemePackSelector.astro`: a 3D carousel modal (`#theme-pack-modal`) with `.theme-card-img` cards using `public/theme-previews/<theme>.svg`; keyboard: ArrowLeft/ArrowRight/Enter/Escape.
- `<html>` carries `data-theme`, `data-theme-mode`, `data-theme-accent`, and `class="dark|light"`. Persistence in `localStorage` key `pomegranate:theme` (legacy fallbacks `blogly:theme`, `glyph:theme`). A blocking inline script in `src/layouts/BaseLayout.astro` `<head>` stamps the attributes before paint. Re-sync on `astro:page-load`, `astro:after-swap`, `pomegranate:post-swapped` for `transition:persist` toolbars.
- Tokens in `src/styles/global.css` (`--primary`, `--on-primary`, `--surface`, `--surface-container`, `--outline`, `--outline-variant`, `--read-accent`, …); everything inherits via CSS variables, including `::highlight(pomegranate-listen-active)`.

**Keep** all of the contracts above (attributes, storage keys, event names, inline FOUT script, view-transition re-sync). **Replace only the selection UI.**

---

## 2. READ FIRST

Read completely, in order, and quote the rules you rely on in the Phase 0 report:
1. `AGENTS.md`, `SPEC.md`, `ROADMAP.md`, `TASKS.md`.
2. `design/DESIGN*.md` (all). **They must end with an empty `git diff`.**
3. Theme code: `ThemeToggle.astro`, `ThemePackSelector.astro`, `BaseLayout.astro` inline script, the theme registry/definitions, `global.css` token blocks, every listener of `theme-change`, `public/theme-previews/`.
4. Prior prompts that touched the same surface (if implemented): `PROMPT_THEME_SWITCHER_OMARCHY_CLONE.md`, `PROMPT_UI_STRUCTURE_RESTYLE.md` (corner brackets, flag-bars, status bars), `PROMPT_HOME_RESTRUCTURE_INPLACE_READER.md` (navbar/drawer/mobile layout, lifecycle events), `PROMPT_LISTEN_NEURAL_ONDEVICE_REPLACES_PIPER.md`, `PROMPT_HOME_TOGGLES_AND_SETTINGS_LOCALONLY.md` (settings rules), `PROMPT_LOCAL_ONLY_SECURITY_FIX.md`.
5. `astro.config.*`, `tsconfig.json`, `package.json`, lint/format config, CSP/headers config, hosting config, CI.
6. The upstream files delivered with this prompt, expected at `docs/theme-carousel/FlexCarousel.upstream.tsx` and `docs/theme-carousel/FlexCarousel.upstream-integration-notes.md` (verify their SHA-256 hashes first; if they are elsewhere, `git mv` them there).

---

## 3. NON-NEGOTIABLES

1. **Strictly preserve theme, color, font and branding.** No new colors, fonts, font sizes outside the existing scale, shadows or gradients that are not existing tokens. Every UI color you write resolves to an existing token. **Font rule (owner instruction):** all of the switcher's own text — dialog title, key-hint line, carousel captions and counter, Apply button, light/dark switch, "List view", list-view cards, notices — uses **the default Pomegranate font**, i.e. the project's default Consolas system font stack, through the **existing font token/variable** (find its exact name in Phase 0), in **every** theme, so the switcher looks the same in character everywhere. Never hard-code a `font-family` string, never add `@font-face`, never import a font. The rest of the site keeps each theme's own font exactly as today. No hard-coded hex/rgb/hsl in new code (the single exception: shader-internal math inside the upstream component that operates on the images themselves, e.g. dispersion and placeholder color averaged from the image; those stay untouched and are not UI colors).
2. **All 7 themes keep working** exactly as now, with both TUI and Standard structure rules.
3. **Use the upstream component as it is.** The upstream logic, GLSL shaders, physics, intro effects, interaction code and default prop values must remain **verbatim**. Only the small, enumerated, documented diffs in section 6.2 are allowed, and a test enforces that no other hunk exists.
4. **Contracts preserved:** `<html>` attributes, `pomegranate:theme` storage key (+ legacy fallbacks), `theme-change` event shape `{ mode, theme }`, inline FOUT script (unchanged, still blocking, still prevents flash), re-sync on `astro:page-load` / `astro:after-swap` / `pomegranate:post-swapped`. Every existing consumer (Highlighter, Listen highlight, charts, Eye Comfort, etc.) must keep reacting correctly.
5. **Static site, no backend, no third-party origins at runtime.** The upstream default Unsplash images must **not** ship (they are third-party URLs). All images are self-hosted theme previews.
6. **Performance:** React, `react-dom` and `ogl` are **not** part of the initial page JS. They load only when the switcher is first opened (or via polite idle/hover prefetch). Prove with a bundle report. No Lighthouse mobile regression versus the Phase 0 baseline.
7. **No regressions** to: Highlighter, Magnifier, Listen/subtitles, Eye Comfort (Alt+R), search (Pagefind, Ctrl+K, `/`), in-place reader and home layout, upload (incl. the Archer game), Post Management, metrics, settings/local-only boundary, RSS/sitemap, deploy flow, existing tests.
8. **Local-only boundary unchanged:** nothing here adds dashboard code to `dist/`; the switcher itself is a public feature and ships in production.
9. **Security:** no `eval`/`new Function`/`innerHTML` with dynamic data; no new origins; if a CSP exists, any change must be minimal, justified and reported.
10. **Licenses:** record in `THIRD_PARTY_NOTICES` (or the project's equivalent) the exact license text for React Bits' FlexCarousel, `ogl`, `react`, `react-dom`. **Flag to the owner:** upstream React Bits is published as **MIT + Commons Clause** (confirm from the repository's `LICENSE.md`). The Commons Clause restricts *selling* software whose value derives substantially from the licensed component. A freely distributed template is generally fine, but if the owner ever sells the template or a product built on it, they must review this; surface it in the final report as an owner decision. Do not give legal conclusions.
11. **Dev must not break:** `astro dev`, `astro build`, `astro preview`, `astro check`, lint, typecheck, unit/e2e pass at every phase gate. Commit per phase.
12. **Be honest** about anything not verified (iOS real device, real-GPU frame rates, Artemis without a model key).

---

## 4. PHASE 0 — AUDIT (write `docs/theme-carousel/AS_IS.md`; no source changes)

Factual map with file paths and line references:

1. **Current switcher inventory:** every file, style block, script, asset, test, doc and i18n string belonging to `ThemeToggle.astro`, `ThemePackSelector.astro`, `#theme-pack-modal`, `.theme-card-img`, `public/theme-previews/*`, and any Omarchy-style switcher or key-cycling code if it was implemented. This list drives the removal in Phase 6.
2. **Theme registry:** ids, display names, mode (tui/standard), accent, which themes have **light and dark variants** (e.g. Catppuccin Mocha/Latte; check others), default theme, ordering.
3. **Apply path:** the single function(s) that set attributes/class/storage and dispatch `theme-change`; if the logic is duplicated across the toggle/selector/inline script, document it. All new code will call **one** `applyTheme(themeId, variant?)` (extract it from existing code **without behavior change** if it does not exist as a function).
4. **Consumers of `theme-change`** and of `data-theme*`/`class` (charts, Highlighter, Listen highlight, Eye Comfort, Magnifier, comments widget theme, any canvas/Mermaid/KaTeX re-render, the upload game's token reads).
5. **Shortcuts:** every keyboard shortcut touching themes (e.g. cycling key) and every global shortcut (Ctrl+K, `/`, Alt+R, Ctrl+O) to avoid collisions.
6. **Light/dark behavior:** exactly what the pill does today in each context.
7. **Navbar placement:** desktop and mobile (including drawer/condensed bar if the home restructure exists), and any other place the switcher appears (settings page, dashboard).
8. **Toolchain:** Astro version, integrations present, whether React is already installed, TS `jsx` settings, Tailwind v4 content scanning for `.tsx`, ESLint/Prettier rules, CSP and headers, hosting limits, Vite config.
9. **Baselines:** production bundle sizes (per chunk), Lighthouse mobile (home + a post), test results, `dist/` size, screenshots of the current switcher and of every theme (home page) for later comparison.
10. **Tokens to use** for the modal chrome: surface, scrim/overlay, border/outline, text, muted text, accent, focus ring, radius per mode, spacing scale; list exact token names found.
11. **WebGL2 reality check:** whether the CI browsers (headless Chromium/Firefox/WebKit) provide WebGL2 and with which flags (e.g. `--use-angle=swiftshader`); record limits.
12. **Risks:** top 10 things most likely to break and the mitigation for each.
13. **Decisions** to record (defaults given in later sections): D1 selection model, D2 card radius per mode, D3 light/dark handling, D4 open/close mounting strategy, D5 preview generation environment.

Gate: tree clean except the new doc; commit `docs: as-is map for flex carousel theme switcher`. Items not found are recorded "not found".

---

## 5. PHASE 1 — DEPENDENCIES AND LAZY ISLAND (prove it works before porting details)

1. **Approved new dependencies (exactly these, pinned to exact versions, latest stable at the time, compatible with Astro 5):** `react`, `react-dom`, `@types/react`, `@types/react-dom` (dev), `@astrojs/react` (Astro's official integration), `ogl`. Nothing else. Record versions and licenses. Use the project's package manager; commit the lockfile.
2. Configure `@astrojs/react` per Astro 5 docs; set TS `jsx` options accordingly; make sure `astro check` passes and **existing non-React pages are unaffected** (no React runtime on pages that do not open the switcher).
3. **Loading strategy (D4 default):** a tiny vanilla launcher module (the new navbar trigger, < 3 KB gz) handles click/keyboard on the existing `#theme-toggle-btn` and, on first use, does `import('…/ThemeCarouselModal.tsx')` and mounts a React root into a dedicated container; polite prefetch of the chunk on hover/focus/touchstart of the trigger and, when the connection is good (not Save-Data, not slow), on idle after page load. The WebGL carousel is **mounted on open and fully unmounted on close** (this also replays the component's `intro` animation on every open and frees the GL context). Alternative (`client:only="react"` or `client:visible` islands) is allowed only if the bundle report proves no React/`ogl` bytes load before first open.
4. **Spike (dev-only page, not shipped):** render the **unmodified** `FlexCarousel.upstream.tsx` with 7 placeholder images inside a container with an explicit height. Confirm: it runs under Astro with the integration; Tailwind v4 picks up its arbitrary classes from `.tsx`; `astro build` splits it into its own chunk; no console errors; WebGL2 context created and disposed on unmount; works with Astro view transitions (root unmounts on `astro:before-swap`).
5. **Bundle report** (record per-chunk sizes): initial page JS must be unchanged within ±2 KB versus baseline; the carousel chunk (React + react-dom + ogl + component) is loaded only after open/prefetch. Record its gzip size.

Gate: spike works, bundle isolation proven, all existing tests green. Commit.

---

## 6. PHASE 2 — PORT THE COMPONENT (verbatim + enumerated diffs only)

### 6.1 Placement
- Put the adapted file at `src/components/theme-carousel/FlexCarousel.tsx`.
- Keep the **pristine upstream** where the owner placed it: `docs/theme-carousel/FlexCarousel.upstream.tsx` (not imported, not shipped), plus `docs/theme-carousel/FlexCarousel.upstream-integration-notes.md`, so diffs can be audited and future upstream updates are easy. Confirm `docs/` is excluded from `astro check`/`tsc`, ESLint, Prettier and Tailwind source scanning.
- Exclude the vendored file from Prettier/ESLint auto-fixes (ignore entries) so its formatting and diff to upstream stay minimal. If a lint rule must be disabled, do it at file level with a comment explaining it.

### 6.2 The only allowed differences from upstream (each documented in `docs/theme-carousel/DIFF.md` with reason)
1. **Remove `DEFAULT_ITEMS`/`photo()` Unsplash defaults** (third-party origin). `items` becomes required (or defaults to `[]`; the component's existing fallback to defaults is replaced by an empty-state that renders nothing). No remote URLs remain in the file.
2. **Add an optional `initialIndex?: number` prop (default 0)** that sets the starting `pos/goal` to that card's center (the upstream component always starts at card 0, but the switcher must open on the **currently active theme**). Additive and backward-compatible. If you cannot implement it cleanly without touching physics, fall back to rotating the `items` array so the active theme is first and map indices back in the wrapper; record which you chose.
3. **Add optional `ariaLabel?: string` (and keep `aria-roledescription="carousel"`)** so the region is named "Theme carousel" instead of the hard-coded "Image carousel"; the live-region text keeps its format.
4. **Focus ring color:** replace the hard-coded `rgba(128,128,140,0.55)` in `focus-visible:shadow-[inset_0_0_0_2px_…]` with the existing focus-ring token (`var(--…)`).
5. **Caption/counter font sizes (`text-[15px]`, `text-[12px]`):** map to the nearest existing type-scale tokens/classes; the font family is set to the **default Pomegranate font token** (the Consolas system stack) on the carousel container so the captions, counter and `Digits` use it in every theme (font rule, section 3). Document the mapping and the token name.
6. **Keyframes (`STYLE` block):** if the project's CSP forbids inline `<style>`, move the two keyframes (`flex-carousel-title`, `flex-carousel-reveal`) to the global stylesheet with identical definitions; otherwise leave as is.
7. **`'use client'` directive:** keep (harmless) or remove if it triggers a lint/build warning; record.

Everything else — types, presets, shader strings, `TAPS`, `PIXEL_BUDGET`, intro durations, easing, physics constants, event handlers, cleanup — is **verbatim**.

### 6.3 Enforcement
Add a unit/CI test `diff-upstream.test` that diffs the adapted file against the pristine upstream and **fails if any hunk falls outside the documented list** (match by hunk signature, not line numbers). Include its output in the final report.

---

## 7. PHASE 3 — THEME PREVIEW IMAGES (the card content)

The cards must be **faithful pictures of the real themes**, never hand-colored mockups.

1. **Generator (dev-only, not shipped):** `scripts/generate-theme-previews.mjs` (Playwright) loads the real home page (post-restructure layout if it exists; otherwise the current home) with each theme forced via the same `applyTheme` path/attributes, at a fixed viewport (e.g. 1280×800), waits for fonts/layout, and captures a **16:10** crop (target 1024×640 at 1x; keep an @2x only if size budget allows) as **WebP** (≤ ~90 KB each; total ≤ ~700 KB for all previews). Include the light/dark variant previews for every theme that has both (from the Phase 0 registry). Output to `public/theme-previews/<theme>[-<variant>].webp` plus `public/theme-previews/manifest.json` (id, mode, variant, accent, width, height, sha256, and a **hash of that theme's token block** at generation time).
2. **Same-origin, `crossOrigin='anonymous'`-safe** (the component calls `getImageData` on a probe canvas; same-origin avoids taint). Do not use SVG as textures (Safari/Chrome inconsistencies with intrinsic sizes); do not use remote images.
3. **Stale-preview guard:** a test recomputes each theme's token-block hash and fails with a clear message ("run `npm run theme-previews`") if a theme changed but its preview did not. Add the npm script.
4. **Font fidelity (D5):** Consolas is a *system* font (present on Windows and with Microsoft Office; absent on most Linux/Android), so screenshots taken on a machine without it would show a different monospace font than the real Pomegranate look. The generator must therefore: (a) detect whether each theme's primary font actually resolved (e.g. compare canvas `measureText` widths of a test string between the theme's stack and a known fallback, since `document.fonts.check` is unreliable for system fonts) and print the resolved family per theme; (b) **fail by default** when a theme's primary font did not resolve, unless run with an explicit `--allow-fallback` flag, in which case the manifest records `fontFallback: true` for that preview; (c) never embed, bundle or add fonts to "fix" this. Tell the owner to run `npm run theme-previews` on their own machine (where Consolas exists), commit the images, and in the final report state which machine/OS generated the committed previews and whether any preview used a fallback font. A test fails if the manifest contains `fontFallback: true` for the committed previews unless the owner explicitly approved it.
5. **Image decode budget:** all cards share one aspect ratio so `fit="natural"` yields uniform cards; total GPU texture memory (with mipmaps) is reported (e.g. ~7 × 5 MB) and must be acceptable on the throttled phone profile.

---

## 8. PHASE 4 — THE SWITCHER UI (behind a flag; old switcher still default)

### 8.1 Trigger
Keep the existing header pill `#theme-toggle-btn` look and position (same tokens, same TUI/Standard styling). It now **opens** the carousel (it no longer cycles). It keeps showing the active theme name/glyph. Keep `aria-haspopup="dialog"`, `aria-expanded`, and any existing shortcut (route it to open the modal; if a "cycle theme" shortcut existed, keep it working by calling `applyTheme` with the next theme directly, no UI).

### 8.2 Modal container (blends with the product)
- A dialog (`role="dialog"`, `aria-modal="true"`, labelled) over a scrim using the existing overlay token. Focus trap, `Escape` closes (after the component's own Escape handling, which only consumes Escape when its focus-zoom is open), backdrop click closes, focus returns to the trigger, background `inert`, body scroll locked, no layout shift (scrollbar compensation).
- **TUI mode (Pomegranate):** reuse the existing TUI chrome from the restyle work: rigid box, corner-bracket frame, flag-bar header (e.g. `THEME`), a status-bar line with key hints (`← →  browse · ENTER  zoom · ESC  close`), monospaced text, `rounded-none`. **Standard mode:** the same structure with the existing rounded panel/border tokens and a normal title. The chrome follows the **currently active** theme's mode and updates live when the theme is applied.
- The carousel sits in a child box with an explicit height (the component is `h-full w-full`): desktop `clamp(360px, 62vh, 560px)` (560px max, matching the reference); the container has `position: relative`. Canvas is transparent, so the modal surface token shows through.
- Container sets `color` to the existing reading-text token so the component's captions inherit correct contrast in every theme, and sets `font-family` to the **default Pomegranate font token** (font rule, section 3) for the whole dialog, including the carousel captions and counter.
- Baseline props exactly as in section 1, with these adaptations: `items` from the registry/manifest; `initialIndex` = active theme's index (D: section 6.2); `radius` = **0 in TUI mode** (matches reference), and in Standard mode the **existing card-radius token's pixel value** read via `getComputedStyle` and refreshed on `theme-change` (D2; one-line flip to 0 if the owner prefers sharp cards everywhere); `cardHeight` responsive (section 9); `captions` on; `autoplay` off; `followCursor` off.

### 8.3 Item mapping
Each item: `{ src: preview.webp, alt: "<Theme name> theme preview (<mode>)", title: "<Theme name>", subtitle: "<Mode> · <Active|Dark|Light>" }`. Order from the registry (Pomegranate first). The component's counter (`01 / 07`) reflects the carousel order; with `initialIndex` it opens on the active theme.

### 8.3.1 Light/dark (D3)
Do not drop light/dark. For themes with both variants, a small token-styled switch inside the modal (labelled "Dark / Light"; `role="switch"`) toggles the variant; the card images swap to that variant (the component refreshes textures via its own `itemsKey` mechanism, which fades them in). It calls the same `applyTheme(theme, variant)` path the pill used for light/dark. If the audit shows the pill had a separate quick light/dark action in the navbar, keep that action in the navbar too.

### 8.4 Selection model (D1 — default and rationale)
Upstream behavior with `focusOnClick`: clicking a side card centers it and opens the zoom (no `onSelect`); clicking the centered card fires `onSelect` and opens the zoom; any click closes the zoom. Therefore **`onSelect` is not a reliable "apply" gesture** and would cause accidental theme switches. Default:
- Browsing (`onChange`) tracks the centered theme in React state and updates a visible, token-styled primary control: **"Apply <Theme name>"** (TUI: `[ APPLY POMEGRANATE ]`), disabled/relabelled "Active" when the centered theme is already applied.
- Browsing and zoom **never** change the site theme; only **Apply** (button, or `Enter` while the Apply button is focused) does.
- After Apply: call `applyTheme`, show the component's own zoom on that card is **not** required; close the modal after a short, reduced-motion-aware delay (≤ 450 ms) so the user sees the new theme take effect behind the closing sheet; announce "Theme applied: <name>" via `aria-live`.
- Owner can flip D1 to "click centered card applies" by setting `focusOnClick={false}` and applying on `onSelect`; keep the code structured so that is a small change, but ship the default above.

### 8.5 Apply logic
Call the single `applyTheme`: stamp `data-theme`, `data-theme-mode`, `data-theme-accent`, `dark|light` class; write `pomegranate:theme`; dispatch `theme-change` with `{ mode, theme }`; re-sync persisted toolbars (the existing re-sync events fire as today). Verify **no flash** on reload (inline script unchanged) and that the mode change TUI↔Standard re-renders structure/chrome correctly with no layout break (the hard case: fonts, radii, scanlines, corner brackets). During the switch the modal chrome itself must not glitch (transition handled by tokens only; honor `prefers-reduced-motion`).

### 8.6 Keyboard and shortcuts
Carousel keyboard is upstream's: Arrow keys, Home/End, Enter/Space (zoom), Escape (closes zoom, else bubbles to the modal). Add only: Tab order = carousel → light/dark switch (if present) → Apply → Close (→ "List view" link). No new global shortcuts unless Phase 0 shows they are free. Ignore shortcuts while typing in inputs.

---

## 9. RESPONSIVE AND TOUCH (mobile, tablet, desktop, every size)

| Viewport | Behavior |
|---|---|
| ≥ 1024px | Centered dialog, max width per tokens, carousel height `clamp(360px, 62vh, 560px)`, `cardHeight={0.5}` |
| 640–1023px | Wider dialog (≈ 92vw), carousel height `clamp(340px, 58vh, 520px)`, `cardHeight={0.46}` |
| < 640px | Full-width **bottom sheet** (rounded top corners only in Standard; rigid in TUI), carousel height `clamp(300px, 52dvh, 440px)`, `cardHeight={0.42}`; Apply button full width; safe-area padding for notches/home indicator |
| Phone landscape (height < 500px) | Sheet takes full height minus safe areas; `cardHeight={0.55}`; the Apply bar becomes a compact row |

Rules: 44×44 px minimum touch targets on touch devices; no horizontal page scroll at any width ≥ 320px (`scrollWidth ≤ innerWidth` in every state); `dvh`/`svh` with fallbacks; body scroll locked while open and restored exactly after; `touch-pan-y` (already in the component) so vertical gestures scroll/dismiss-friendly and horizontal drags move the carousel; **no swipe-to-dismiss gesture** (conflicts with iOS edge-swipe and the carousel's own drag) — use the close button, Escape and backdrop tap; honor reduced motion; works at 200% text zoom without clipped controls; respects the existing mobile navbar/drawer from the home restructure (open the switcher from wherever the trigger lives and close any open drawer first).
Wheel: upstream `captureWheel` hijacks vertical wheel only while the pointer is over the carousel; the rest of the modal and page remain unaffected. Verify trackpad horizontal swipes work.

---

## 10. FALLBACKS AND FAILURE MODES (never leave the user without a working switcher)

1. **No WebGL2** (upstream silently renders nothing if `!renderer.isWebgl2`): detect before mounting (`canvas.getContext('webgl2')`) and show the **List view** instead: an accessible radio-group of cards (preview image, name, mode, "Active" badge) using the same tokens, same Apply logic, same chrome. Also reachable by a visible "List view" text button inside the modal for anyone who prefers a simple list (reduced data/GPU, assistive tech), remembered in `localStorage` (try/catch).
2. **WebGL context lost** (`webglcontextlost`) or image load failures: show the list view with a one-line notice; never a blank panel. (Upstream marks failed images and keeps going; handle the "all images failed" case.)
3. **Reduced motion:** upstream already degrades (fade intro, no deformation); verify it and ensure the modal's own transitions follow.
4. **Low-end/slow GPU:** measure frame times during the first 1.5 s; if sustained < ~20 fps, offer the List view via a non-blocking notice ("Switch to simple list?"); do **not** alter the component's look automatically.
5. **No JS:** the site renders in its default theme as today; the switcher requires JS (same as now). The trigger must not appear broken without JS (hide or label accordingly, as the current pill does).
6. **Storage blocked:** theme still applies for the session; persistence failure is silent.
7. **Rapid open/close/Apply spamming:** idempotent; no duplicate roots/canvases; unmount cancels rAF and observers (upstream cleanup) and removes the canvas; verify DOM has zero canvases after close.

---

## 11. LIFECYCLE, PERFORMANCE, MEMORY

- One React root, created lazily, reused across opens (render/unmount the carousel subtree), destroyed on `astro:before-swap` if the page is being replaced while open; no leaked listeners (the component removes its own on cleanup; your wrapper uses `AbortController`).
- At most one WebGL context alive; verify via a test hook that open×50 / close×50 leaves **zero** canvases and no growth in JS heap or listener counts.
- Open latency: after the chunk is cached, open→first frame ≤ 300 ms on desktop; first-ever open shows a light skeleton (token-styled) while the chunk and images load, with progress-free, layout-stable placeholders (no CLS).
- Frame rate: ≥ 50 fps on desktop and ≥ 30 fps on the throttled mid-range phone profile during drag and intro, measured with a rAF sampler; software-GL emulators (SwiftShader) are **not** representative, say so.
- CLS ~0, no main-thread long tasks > 50 ms attributable to the switcher after the chunk is loaded.
- Respect `prefers-reduced-motion` and pause rendering when the modal is hidden (upstream's IntersectionObserver handles visibility; additionally unmount on close).

---

## 12. ACCESSIBILITY

WCAG 2.2 AA target using existing token contrast (do not alter colors to pass; report failures). Dialog semantics, labelled; focus moves into the carousel on open (it is `tabIndex=0`), returns to the trigger on close; arrow-key control and live-region announcements come from upstream (`aria-live="polite"` "Name, N of M"); Apply and list view are real buttons/radios with labels; selection/active state is conveyed with text ("Active"), not color alone; the WebGL canvas is `aria-hidden` (upstream) and every theme remains operable through the List view with a screen reader; no focus theft on page load; `Escape` semantics as in 8.6.

---

## 13. SECURITY CHECKS

No new origins (assert no third-party requests when opening the switcher); no Unsplash URLs in source or `dist/` (grep); no unsafe DOM writes; preview image paths come from the manifest generated at build/dev time, not user input; same-origin images only; CSP unchanged or minimally changed and reported; dependency audit (`npm audit`/the project's tool) for the 5 new packages with results recorded; lockfile committed; production `dist/` contains no dashboard code (re-run the existing scan).

---

## 14. PHASE 5 — SWITCH DEFAULT, THEN PHASE 6 — REMOVE THE OLD SWITCHER COMPLETELY

**Phase 5 gate (parity):** flip the flag so the new switcher is the default only after: every theme (and variant) can be applied; persistence, FOUT-free reload, view-transition re-sync, `theme-change` consumers, TUI↔Standard switching, light/dark, keyboard shortcuts and mobile layouts all match or exceed the old behavior; all existing tests green.

**Phase 6 removal (dry-run list first in `docs/theme-carousel/REMOVAL_DRYRUN.md`, then delete):**
- `ThemePackSelector.astro`, `#theme-pack-modal`, `.theme-card-img` and the 3D-perspective CSS/JS, its keyboard handlers, any helper only it used.
- The cycling logic inside `ThemeToggle.astro` that the modal replaces (keep the pill markup/styling and light/dark semantics per D3; keep `applyTheme`).
- `public/theme-previews/*.svg` (replaced by WebP previews) — only after confirming no references remain.
- Any Omarchy-style switcher/animation code from `PROMPT_THEME_SWITCHER_OMARCHY_CLONE.md` if it was implemented and is now superseded; keep nothing that duplicates `applyTheme`.
- Tests, docs, i18n strings, comments referencing the old switcher; update `AGENTS.md`/`SPEC.md`/`TASKS.md`/README to describe the new switcher, the preview generation script, and how to add a new theme (registry entry + preview generation + token block).
- Verify: `git grep -n -E "ThemePackSelector|theme-pack-modal|theme-card-img|theme-previews/.*\.svg"` returns **zero** results outside the removal dry-run doc; typecheck/unused-export tooling shows no orphans; `dist/` has no leftovers; bundle size reported before/after.

---

## 15. TEST MATRIX (add to existing suites; Chromium, Firefox, WebKit where WebGL2 is available)

**Unit:** registry→items mapping (order, titles, subtitles, alt text); `initialIndex` behavior; radius token reader per mode; manifest/token-hash staleness check; **upstream-diff guard** (section 6.3); `applyTheme` contract (attributes, storage key + legacy fallbacks, event payload).

**E2E (viewports 360×640, 390×844, 768×1024, 1024×768, 1280×800, 1920×1080, phone landscape 844×390; 7 themes as the *starting* theme):**
1. Open via click, Enter and the existing shortcut; focus lands in the carousel; focus trap; Escape closes (zoom first, then modal); focus returns.
2. Browse by drag (mouse and touch emulation), wheel, arrow keys, Home/End, side-card click; centered theme label and counter update; **no** site theme change while browsing/zooming.
3. Apply for **each** of the 7 themes (and each light/dark variant): `<html>` attributes/class correct, `pomegranate:theme` stored, `theme-change` fired once with the right payload, page structure switches correctly TUI↔Standard (fonts, radii, scanlines, corner brackets), Highlighter/Listen highlight colors update via tokens, reload shows the theme with no flash (assert attributes before first paint).
4. In-place reader/view transitions: switch theme, navigate between posts, state persists; persisted toolbars re-sync.
5. WebGL2 unavailable (stub `getContext('webgl2')` → null) → List view works and applies themes; context-lost path; all-images-failed path.
6. Reduced motion (emulate media): intro fades, no deformation, modal transitions minimal, still fully usable.
7. Lifecycle: 50× open/close → zero canvases when closed, flat listeners/heap; rapid Apply spam; unmount on navigation while open.
8. Network: first open fetches the carousel chunk and previews only then (or via the polite prefetch); **no** third-party requests; Save-Data disables idle prefetch; chunk cached on second open.
9. Responsive: no horizontal overflow in any state; 44 px targets; safe-area padding; sheet/dialog layouts per section 9; 200% zoom; landscape.
10. A11y: axe zero new violations; keyboard-only flow end to end; screen-reader labels/live region; List view parity.
11. Visual: screenshots of the modal in all 7 themes × (mobile, tablet, desktop), reviewed manually for broken layout and token-only colors; automated token-only color check on all new DOM elements (computed colors ⊆ token set).
12. Perf: bundle-isolation assertion (initial JS unchanged ±2 KB; carousel chunk absent from initial requests); Lighthouse mobile not worse than baseline; open latency and fps sampler (report numbers, with the software-GL caveat).
13. Removal: scans from section 14 pass; no references to deleted assets; production build succeeds; `dist/` dashboard scan passes.
14. `git diff -- design/` empty.

**Note on CI WebGL:** headless browsers need software GL flags (e.g. Chromium `--use-angle=swiftshader`); record what you used. If WebKit/Firefox in CI cannot create WebGL2, mark those cases "not verified in CI" instead of skipping silently, and rely on the Artemis/real-device pass for Android Chrome.

---

## 16. ANDROID REAL-BROWSER PASS WITH GOOGLE ARTEMIS (use whenever needed)

Artemis (https://github.com/google/artemis, Apache-2.0) drives a real Android device/emulator from natural-language tasks and captures screenshots/Logcat. Use it as a **dev-only** extra after Phase 4 and at the end for: WebGL2 availability and rendering on Android Chrome, touch drag/fling, the bottom-sheet layout with safe areas, rotation, scroll lock, back-button behavior with the modal open, and low-end device smoothness.
- Install outside the repo per its README (`./start.sh`; `uv run artemis run "<task>" --profile flash|pro`; optional MCP). Reach the dev/preview server via `adb reverse`; never expose it to the network; never open the dashboard.
- Needs an emulator/device, ADB and a model API key configured in Artemis's own settings. If any is missing, **say exactly what is missing and mark those checks "emulated, not real-device verified"**; never claim a run that did not happen; never ask for secrets in chat.
- Emulators usually use software rendering, so **their frame rates are not representative**; prefer a physical device for the performance verdict, and say which you used.
- Tasks go in `docs/theme-carousel/ARTEMIS_TASKS.md` (open the switcher, drag through all 7 cards, apply each theme, rotate, press Back, open the list view). Keep screenshots/Logcat in a git-ignored folder; uninstall the Artemis Accessibility Helper afterward. Artemis covers Android only; iOS Safari is not verified by it. Do not add Artemis to dependencies, lockfiles or CI.

---

## 17. PHASED DELIVERY AND GATES

Phase 0 audit → Phase 1 dependencies + lazy island spike → Phase 2 verbatim port + diff guard → Phase 3 preview generation → Phase 4 switcher UI behind a flag → Phase 5 switch default (parity gate) → Phase 6 complete removal of the old switcher → Phase 7 hardening (cross-browser, throttled phone, a11y, perf, security, Artemis, final review).
Commit per phase; run the full suite (`astro check`, lint, typecheck, unit, e2e, build, `dist/` scans) at each gate; do not advance while red. Fix pre-existing bugs found on the way in separate commits and list them.

---

## 18. FORBIDDEN (stop and report if you believe you need any)

- Changing colors, fonts, tokens, theme definitions, `design/DESIGN*.md`, or the inline FOUT script's behavior.
- Using any font for the switcher's own text other than the default Pomegranate font token; hard-coding a `font-family`; adding `@font-face` or font files.
- Modifying the upstream component beyond the enumerated diffs; "improving" its shaders, physics, easing or defaults; replacing it with a lookalike.
- Shipping Unsplash/third-party images or any remote URL; using SVG textures; hand-coloring preview images.
- Loading React/`react-dom`/`ogl` on the initial page load; keeping a WebGL context alive while the modal is closed.
- Changing the theme while the user is merely browsing or zooming (unless the owner flips D1).
- Dropping light/dark support, the persisted-theme contracts, the `theme-change` event, or view-transition re-sync.
- Removing the old switcher before the parity gate; leaving dead code, orphaned assets or stale docs after Phase 6.
- Adding dependencies beyond the five approved packages; adding a Service Worker; adding new global shortcuts that collide.
- Claiming a check or device test passed without running it.

---

## 19. DEFINITION OF DONE

1. The header trigger opens the **unmodified-in-behavior** FlexCarousel showing all 7 themes (and variants), starting on the active theme, with the upstream intro, bend/lens, spring physics, drag/wheel/keyboard, zoom, captions and counter; Apply switches the site theme correctly in every direction (including TUI↔Standard) with persistence, no flash, and all consumers updated.
2. The modal blends with the product: existing tokens only, TUI chrome in Pomegranate and Standard chrome elsewhere, all switcher text in the default Pomegranate font (verified in every theme with a computed-style test), radii per mode; `git diff -- design/` empty; token-only color check passes.
3. Works on desktop, tablet and phone (sheet layout, safe areas, touch drag), no horizontal overflow, 44 px targets; accessible; reduced-motion honored; List view fallback works when WebGL2 is unavailable or unwanted.
4. React/`react-dom`/`ogl` load only after first open (or polite prefetch); initial page JS and Lighthouse mobile not worse than baseline; zero canvases after close; no third-party requests.
5. The vendored component differs from upstream only by the documented hunks, enforced by a test; licenses recorded; the Commons Clause note is in the report.
6. The old switcher is completely removed (scans clean), docs updated, previews generated by a documented script with a stale-guard test.
7. No regressions across the cross-feature list; all tests green on the available browsers; Artemis Android pass executed with evidence, or precisely why not.
8. `docs/theme-carousel/` (AS_IS, DIFF, REMOVAL_DRYRUN, ARTEMIS_TASKS, upstream copy) committed.

---

## 20. FINAL REPORT FORMAT

1. Summary (5 lines max).
2. Decisions D1–D5 with reasons and the one-line flips.
3. Dependency table (package, exact version, license, size contribution) and the bundle before/after report.
4. Upstream-diff report (every hunk, why) and the diff-guard test output.
5. Preview pipeline: files, sizes, fonts actually used, stale-guard result.
6. Theme application matrix: 7 themes × variants × (apply, persist, reload-no-flash, TUI↔Standard, consumers updated) with test names.
7. Responsive/browsers matrix with pass/fail and screenshot paths; fps/open-latency numbers with the software-GL caveat.
8. Fallback tests (no WebGL2, context loss, image failure, reduced motion).
9. Removal proof: dry-run list, scan commands and outputs.
10. Artemis results or why not run; items "not verified" (iOS real device, CI WebKit/Firefox WebGL2 if applicable).
11. Security checks, license notices, and the **Commons Clause owner note**.
12. Commit list.

Do not pad. If something is ambiguous and the answer would change behavior, state your assumption and choose the least risky option.
