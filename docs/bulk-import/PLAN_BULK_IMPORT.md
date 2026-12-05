# PLAN — Bulk Import from Link (Medium / blogs / feeds) in the Upload Tab

Decisions (confirmed by the author): sources = single articles + feeds + sitemaps + Medium export ZIP + saved-page HTML; images downloaded into the repo; series = suggest then author decides; football tie-in = left "IMPORT" goal plus a link field under the pitch (the field works without the game).

Implementation status (Dec 2026): Phase 1 (single-article fetch + Medium adapter) and Phase 2 (saved-page HTML fallback) are implemented. Phase 3 (headless browser) is deliberately excluded.

## 1. What the author experiences
1. In the upload tab, below the football pitch: **Import from link** field, `[ Find posts ]`, `[ Medium export ZIP ]`, an entry rights checkbox, and a collapsible **Site blocked? Import a saved page** panel (drop or pick a saved `.html`, or paste its HTML). Inside the pitch, two goals stand at either end: **IMPORT** on the left, **UPLOAD** on the right (both remain visible at narrow widths).
2. Scoring in the left IMPORT goal dispatches `football:import-goal` and focuses the link field (pulse for 1.6 s; submits immediately if it already holds a valid URL). Pasting a URL and pressing Enter starts discovery. Progress is shown via the progress bar, counts, and per-post status only. The game is garnish; every step also works with keyboard only.
3. **Discover**: progress bar and live count. Medium profiles show a plain warning: only the latest 10 are public; use the export ZIP for the whole archive. A single article the author explicitly typed may be fetched with a browser-style UA only after the entry rights checkbox is ticked; otherwise discovery stops and points at the ZIP/saved-page fallbacks. A bot challenge is reported once and never retried. Member-only Medium posts are refused without extracting locked text.
4. **Review**: list of every found post with checkbox, editable title, date, words, image count, Track (Standalone default / Series entry), series name (datalist of existing series) and part number, filename-collision notice, Preview (rendered with the active theme) and "open in full editor". Series *suggestions* ("Part 1/2/3" patterns, shared collection) appear as a banner with `[ Group as series ]`; nothing is grouped without a click.
5. Footer: rights confirmation (required), "download images" (default on), "import as drafts" (default on), target path note, `[ Import N posts ]`.
6. **Import**: per-post status, then a summary with `[ Open Post Management ]`, `[ Undo this import ]`, `[ Import more ]`.

## 2. Architecture (fits the existing dashboard)
Dev-only like everything in `/settings`; registered only under `command === 'dev'`. No new dependency in production.

| Piece | Where | Notes |
|---|---|---|
| UI | new `ImportTab`-style section inside `FileUploadTab.astro` (collapsible panel under the dropzone) + new `src/components/dashboard/import-wizard.ts` | Reuse `Button.astro`, banner, toast, theme tokens. Do not touch the Phase 5 file pipeline. |
| Football | `football-game.ts` | Left goal (`IMPORT`) dispatches `football:import-goal`; right goal (`UPLOAD`) opens file picker. |
| Discovery + fetch | new dev middleware routes in `astro.config.mjs`, logic in `src/lib/import/` | Server-side fetch (no CORS). |
| Conversion | reuse `turndown` (already a dependency) and existing HTML-to-Markdown rules; add `src/lib/import/extract.ts` using a readability-style main-content extraction (`@mozilla/readability` + `linkedom`/`jsdom`, dev dependencies only) | Falls back to feed `content:encoded` when present. |
| Writing | reuse `/api/upload-blog` per post (same validation, atomic write, series uniqueness, seriesTotal sync, cache invalidation) | Import never writes files itself. Guarantees one write path. |
| Undo | `.pomegranate/imports/<id>.json` manifest | Lists created files/images; undo moves them to the existing trash. |

### New endpoints (dev only)
- `POST /api/import/discover` `{url, rightsConfirmed}` or `{html, savedHtmlFilename, url, rightsConfirmed}` or multipart ZIP → streams NDJSON events: `source`, `post` (title, date, canonical url, excerpt, tags, wordCount, imageCount, cachedMarkdown, seriesHint), `warning`, `done`. Saved HTML is capped at 10 MB server-side; the request body is capped at 16 MB.
- `POST /api/import/fetch-post` `{url | zipEntry, cachedHtml, cachedMarkdown, rightsConfirmed}` → `{markdown, frontmatter, images[]}` (converted, sanitized). The browser-style UA and Medium adapter are only used when `rightsConfirmed` is true and the URL is a single article.
- `POST /api/import/commit` `{items[], options}` → NDJSON progress per item; calls the upload-blog logic; downloads images; writes manifest.
- `POST /api/import/undo` `{id}`.

## 3. Discovery strategy (in order)
1. **Single article URL** the author explicitly typed and confirmed they have the right to republish: fetch only that page. For Medium, try the publication/author RSS match first, then the page's embedded `window.__APOLLO_STATE__`, then legacy `?format=json` only for non-locked posts, then Readability. Saved HTML from the browser is also accepted here. A challenge stops the flow; it is never retried with another UA.
2. **Medium profile/publication URL** (`medium.com/@x`, `x.medium.com`, `medium.com/publication`): fetch `https://medium.com/feed/@x`. Latest ~10 with full `content:encoded`. Warn about the 10 limit. Profile discovery does not use the browser UA.
3. **Medium export ZIP**: parse client-side or server-side, read `posts/*.html` (drafts skipped; `posts/draft_*` ignored), title/date/canonical from the HTML, images via the export's referenced URLs.
4. **Any URL**: fetch HTML; look for `<link rel="alternate" type="application/rss+xml|atom+xml">`; if found, use the feed (paginate if `?paged`/`rel=next`).
5. **Sitemap**: `/sitemap.xml`, `/sitemap_index.xml`, `robots.txt` `Sitemap:` lines; follow indexes; keep URLs that look like posts (date in path, `/blog|/posts|/p/|/articles`, or JSON-LD `Article`/`BlogPosting`), then fetch each page.
6. Direct feed or sitemap URL is used as given.
No best-effort crawler in v1 (decision). Platforms such as WordPress, Ghost, Substack, dev.to, Hashnode, Blogger, Jekyll/Hugo/Astro sites normally expose a feed or sitemap.

Each post is classified: title, date (feed `pubDate`, JSON-LD `datePublished`, `<time>`), canonical URL, tags/categories, reading stats, series hint.

## 4. Series suggestion (never automatic)
Signals: `(Part N)`, `Part N:`, `#N`, "N/M" in the title; common prefix across 2+ posts; same Medium collection/tag; sequential dates. Output suggestion groups with name and part numbers; defaults all to standalone. Part numbers/total fed into the existing `seriesPart`/`seriesTotal` rules; conflicts with existing series episodes are flagged (the existing uniqueness check decides).

## 5. Safety, legality, robustness
- **SSRF guard** (dev server still fetches arbitrary URLs): http/https only; resolve DNS and block private, loopback, link-local, metadata ranges (including after redirects, max 5); max body 10 MB per page, 50 MB ZIP, 8 s timeout per request, concurrency 4, polite 150 ms spacing per host; never send cookies or the author's tokens.
- **User-Agent policy**: normal discovery (feeds, sitemaps, `robots.txt`, multi-page fetching) uses `PomegranateImporter/1.0 (+local)`. A browser-style UA is used only for one article URL the author explicitly typed, only after the rights checkbox is ticked, and only for that page (plus its non-locked Medium format/JSON fallback). A blocked response is surfaced once; Pomegranate never retries to evade it.
- **Rights gate**: the entry checkbox unlocks single-article/saved-page fetching. The final Import button remains disabled until "I wrote these posts or have the right to republish them" is ticked again in review. Canonical URL of each post is stored in frontmatter (`canonicalUrl`, `importedFrom`) so SEO points at the original until the author removes it.
- **Robots**: every feed, sitemap, page fetch, and direct feed/sitemap URL is checked against the origin's `robots.txt`. Parsing keeps separate User-Agent groups, so bot-only `Disallow: /` rules do not leak into the wildcard group.
- **Paywall safety**: Medium `isLocked`/`isLockedPreviewOnly`/`isMarkedPaywallOnly`/non-`NONE` `lockedSource`/`visibility: LOCKED` flags are checked before reading body text. Locked posts return no Markdown; legacy JSON is never used to retrieve locked text.
- **Sanitization**: strip scripts, iframes (except an allowlist converted to plain links), tracking pixels, claps/follow/newsletter widgets, inline styles; rewrite relative URLs; Markdown only (no raw HTML unless unavoidable code embeds, escaped). Saved HTML uses the same sanitizer and rights gate as remote HTML.
- **Images**: download to `public/imported/<post-slug>/NN.<ext>`; allow png/jpg/webp/gif/svg(sanitized)/avif; max 15 MB each; dedupe by hash; rewrite links; failures keep the remote URL and are reported.
- **Collisions**: never overwrite; existing filename gets `-imported`, `-2`, ... suffix; shown in review.
- **Drafts default on** (`draft: true`) so nothing goes public unreviewed. Push to GitHub remains the author's separate, existing step.
- Cancel anywhere (AbortController); partial import is recorded in the manifest and undoable.
- Offline/free: no paid services, no accounts, no telemetry.

## 6. Frontmatter mapping
`title`, `pubDate` (original date), `description` (feed summary or first 160 chars), `tags` (feed categories), `draft`, plus new optional `canonicalUrl`, `importedFrom`, `importId`. Add them to the Zod schema in `src/content.config.ts` as optional and to `validatePostFrontmatter`; the reader ignores unknown fields otherwise.

## 7. Phases
1. Discovery core + SSRF guard + unit tests (fixtures for Medium RSS, WordPress RSS, Atom, sitemap index, JSON-LD).
2. Extraction/conversion + sanitizer + image fetcher + tests.
3. Commit pipeline reusing `/api/upload-blog`, manifest, undo.
4. UI wizard in the upload tab.
5. Football IMPORT goal integration.
6. Hardening: a11y, mobile, themes, reduced motion, perf, docs.
Each phase ends with tests green and the existing gates: `bun run test tests/file-upload-restructure.test.ts`, `tests/conversion.test.ts`, `tests/football-game.test.ts`, `bun run astro check`, and a production build with no dashboard code.

## 8. Risks and answers
- Medium blocks scraping / limits feed → try the single article (rights-confirmed, no evasion), publication feed, or export ZIP; if still blocked, point at saved-page HTML. No headless-browser bypass.
- JS-rendered blogs → feed/sitemap first; pages needing JS are reported "could not read" rather than guessed. Saved HTML lets the author supply the already-rendered page.
- Rate limits/ToS → polite pacing, robots, rights gate, local-only use.
- Huge imports (500+ posts) → paginated review list, virtualized rows, chunked commit, resumable by manifest.
- Football regressions → left/right goals both stay visible across viewports; `football-game.test.ts` covers physics, goals, kicks, and bounds; picker rules unchanged.
