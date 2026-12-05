# MASTER PROMPT — Pomegranate Home Page: Centered Single-Column Feed (lafda.fun style)

You are restructuring ONLY the **home page** (`/`) of Pomegranate (Astro 5 static blog template, 7 themes, TUI + Standard modes, Consolas default font) to match the layout of the reference screenshot `reference-lafda-home.png` (from https://lafda.fun/). A working, tested prototype `index.html` shows the exact structure, spacing and behavior in all themes. Match it, adapted to the codebase and tokens. Do NOT edit any other page.

## 0. Non-negotiables
- Only the home route and the components used exclusively by it may change. Post pages, series pages, tags, about, settings, 404, RSS, layouts shared with other pages: untouched. If a shared component must change, stop and create a home-only variant instead.
- Preserve colors, fonts, tokens, branding. `design/DESIGN*.md` diff must be empty. No hex literals: use existing `read.*` / `chrome.*` tokens (prototype roles: bg, panel, deep, fill, line, ink, on-fill). Muted/faint text is derived with `color-mix()` from those tokens only.
- Keep the TUI vs Standard split (see §4).
- Local-only dashboard/settings stays structurally absent from the production build; the settings gear still appears only on localhost.
- Static output, no new dependencies, no network calls, works offline. Progressive enhancement: with JS disabled every post is still listed and linked.
- No regressions: theme switching and the existing light/dark mechanism, social-icon / series / standalone toggles from settings, listen/TTS entry points, RSS, SEO tags, existing post link behavior.
- Report honestly what you verified by running and what you could not.

## 1. Step 0 — Audit before editing
List: the home route file, components it renders, the current layout (two-pane/author pane/in-place reader if present), where posts, authors, tags, series and settings toggles are read from, how a post click works today (navigation or in-place reader), the header and theme control. **Keep the post-click behavior exactly as it is today**; only the list presentation changes. Tell me what you found before coding.

## 2. Target layout (from the reference)
One centered column; everything lives in it, including the header.
- Column: `width:100%; max-width:36rem (576px); margin-inline:auto; padding-inline:16px` (+ safe-area insets). At 1366px the reference column spans x≈390–966.
- **Empty side gutters.** The reference has "Your brand here" ad boxes in both side margins. Do NOT build them, no placeholders, no rail elements. Just leave the space empty so the column is truly centered.
- **Header (inside the column):** brand/wordmark on the left (existing Pomegranate branding). **Top right of the centered column, in this exact order and nothing else: (1) Theme switcher, (2) Light/Dark toggle, (3) Settings gear (localhost only).** The right edge of the gear (or the toggle, in production where the gear is absent) is flush with the column's right content edge, vertically centered with the brand. This is where the reference puts its moon icon and "Sign in"; "Sign in" is NOT included (no accounts).
  - **Theme switcher:** an icon button (palette) that opens the product's EXISTING theme-switching UI (the FlexCarousel or whatever currently exists; do not rebuild it or change its behavior). Prototype shows a simple menu only as a stand-in. Anchor any popover to the right edge, `aria-haspopup`, `aria-expanded`, Esc closes and returns focus to the button, outside click closes.
  - **Light/Dark toggle:** reference's moon/sun icon button. It switches the CURRENT theme between its dark and light variant using the existing mechanism (storage key, `data-*` attributes and FOUT inline script stay as they are). Shows a moon when dark (action: go light) and a sun when light. If the active theme has no light variant (e.g. Pomegranate TUI), the button is `disabled` with an explanatory `aria-label` and 40% opacity. Do not create new palettes: if the product has no light variants for a theme, the toggle is disabled for it. Note: SVG elements have no `.hidden` property; toggle with the `hidden` attribute.
  - **Settings gear:** localhost only, structurally absent from the production build.
  - On mobile (320px) the header may wrap but the three controls stay together on the right.
- **Social icons:** not in the header. Only the enabled ones (with a value) appear as a small centered row in the footer, above the footer text. Same toggle rules as before.
- **Title row (40px below header):** `h1` "Articles" (use the blog's existing term for posts if different) left; right-aligned stat pills: "N articles" and "N series". Reference shows "0 online" and "48K views"; those do not exist here, so do not fake them. Counts come from real data and obey the settings toggles (series off → no series pill; standalone off → standalone posts not counted).
- **Tab row (22px below):** pills `Latest` (default, newest first) · `Standalone` · `Series`, then a thin vertical separator, then an outlined `Filters` pill with a sliders icon. Reference tabs are Latest/Top/Hot/Discussed, which depend on votes/comments that Pomegranate lacks, so they are replaced as above. Standalone/Series tabs are hidden when the matching setting is off, and posts of a disabled type are not shown anywhere on the page.
- **Filters:** disclosure panel (button has `aria-expanded` + `aria-controls`) listing every tag as a toggle chip (`aria-pressed`), multi-select with AND semantics, a count badge on the Filters pill, and a "Clear" action. Empty result → "No articles match these filters."
- **Post list (36px below):** plain `<ul>`; no card borders in Standard mode. Each `<li><article>`:
  1. Title `h2` (15px, bold, strongest text token), the whole item is clickable via a stretched link (`a::after{inset:0}`), a real `<a href>`.
  2. Excerpt: ONE line, ellipsis (`white-space:nowrap;overflow:hidden;text-overflow:ellipsis`), muted.
  3. Meta row: 20px author avatar (existing author image, else initial), author name bold, `<time datetime>` formatted `MMM D, YY` (e.g. Nov 21, 26) using `Intl` with fixed `en-US` and `timeZone:'UTC'` so build and client agree, reading time ("N min read", use the existing field, else compute at build from word count at 200 wpm). The reference's upvote/comment/view counts and verified badge do not exist here; omit them.
  4. Tag chips (11px). If the post belongs to a series, a first outlined chip "Series: <name>".
  - Row pitch is ≈110px; keep generous vertical rhythm.
- **Pagination:** show 8, then a centered "Load more" button revealing 8 more (client-side, no network). All posts remain in the HTML.
- **Footer:** one quiet centered line (existing footer text if any) inside the column.

## 3. What happens to old home features
The previous author pane (avatar, bio, social icons, article/series counts) is removed from the home page layout. Nothing is lost: social icons move to the footer row (toggle rules unchanged), counts become the title-row pills (toggle rules unchanged), the author avatar and name appear on every post row. If bio text exists, do not show it on home. If any of these were not implemented before, do not add them now beyond this spec.

## 4. Themes and modes
- Same structure in every theme; only tokens and shape language differ.
- **Standard mode (Catppuccin, Gruvbox, Solarized, Tokyo Night, Nord, Dracula):** pill radius (999px) on tabs/stat pills/Filters/Load more, 6px chips, 10px panel radius, rounded hover background on a post row. Active tab = `fill` background with `on-fill` text.
- **TUI mode (Pomegranate):** square corners, 1px `line` borders on icons, `[ Tab ]` bracketed tab labels, dashed row dividers, hover turns the title to `fill`. Same layout, same sizes.
- Font is the existing default (Consolas stack) everywhere, unchanged. No new font loading.
- Contrast (checked in `test_home_feed.py`, every theme in dark AND light): title ≥ 7:1, excerpt and meta text ≥ 4.5:1, active tab text on fill ≥ 4.5:1. If a real theme fails, adjust the derived mix percentage (not the tokens) and report it. The prototype's theme values are approximations; the product's tokens win.

## 5. Responsive (no broken layouts)
Verify at 320, 390, 768, 1024, 1366: no horizontal page scroll; column centered (equal left/right gutters); header wraps rather than overflows (320px); stat pills wrap under the title; tab row scrolls horizontally with hidden scrollbar and keeps Filters reachable; excerpts stay one line; long titles wrap (`overflow-wrap:anywhere`); tap targets ≥ 36px (pills) and rows are fully tappable. Respect `env(safe-area-inset-*)`. Use the Google Artemis tool, when available, for mobile verification, and fall back to Playwright screenshots otherwise.

## 6. Accessibility and SEO
One `h1`; posts in `ul > li > article`; `time[datetime]`; filter controls are real `button`s with state attributes; visible focus ring on every control and on the post row (`:focus-within`); skip link to `#content`; keyboard-only operable; respects `prefers-reduced-motion` (only color transitions exist anyway). Keep existing meta/OG tags, canonical and RSS autodiscovery.

## 7. Tests / Definition of Done
Run `test_home_feed.py` against the prototype to see the expected behaviors, then port its assertions to the real page (route URL instead of file URL, real post counts): no console errors; no overflow at 5 widths; column centered; ≤576px; 8 posts + Load more; tabs; tag filter + clear; series/standalone/social/gear toggles; header controls order and right alignment; theme menu open/close/Esc; light/dark toggle incl. disabled state and sun/moon icon; one-line excerpts; contrast per theme; TUI = square, Standard = rounded. Plus: existing project tests, typecheck, lint, build; grep the production build to confirm no dashboard/settings code or gear; `design/DESIGN*.md` diff empty; other routes' rendered HTML identical before/after (diff the built `dist/` for every route except `/`). Screenshot all 7 themes (dark and light where available) at 1366×768 and 390×844 and compare against the reference screenshot and prototype; tell me any deviation and why.

## 8. Deliverable
Code changes limited to the home route and its home-only components/styles, plus a short report: audit findings, files changed (all under home scope), test output, screenshots, anything unverified.
