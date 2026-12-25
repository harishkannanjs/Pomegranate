# Pomegranate Home Toggles & Settings: AS-IS System Audit & Architectural Baseline

**Document**: `docs/home-toggles-settings/AS_IS.md`  
**Phase**: Phase 0 — Audit & System Mapping  
**Date**: October 31, 2026  
**Status**: APPROVED & LOCKED FOR PHASE 1  

---

## 1. Routes & References to `/profile`

### 1.1 Existing Route Registration
| Route Path | File Source | Registration Mechanism | Scope | Production Status |
|---|---|---|---|---|
| `/profile` & `/profile/` | `src/dashboard/profile.astro` | `injectRoute` in `astro.config.mjs` line 2083 (`astro:config:setup` hook) | `command === 'dev'` | Strictly excluded from `dist/` |
| `/about` | `src/pages/about.astro` | Static file route in `src/pages/` | All environments | Built to `dist/about/index.html` |
| `/api/get-profile` | `astro.config.mjs` line 266 | `profileDevMiddleware` (`astro:server:setup` hook) | Dev server only | Absent in production |
| `/api/save-profile` | `astro.config.mjs` line 286 | `profileDevMiddleware` (`astro:server:setup` hook) | Dev server only | Absent in production |

### 1.2 Dev Server Middleware & Redirects
- **Base redirects** (`astro.config.mjs` lines 167–175): When requests arrive for `/profile` or `/profile/`, they are redirected to `${currentBase}/profile/`.
- **Onboarding redirect** (`astro.config.mjs` line 198): If onboarding is not completed, dev server redirects to `/profile/?onboarding=true`.
- **Vite module collision guard** (`astro.config.mjs` lines 211–215): Prevents Vite dev server from resolving `/profile` to the root `profile.json` ES module by issuing a 302 redirect to `/profile/`.

### 1.3 Inventory of All References to `/profile`
1. **Source Code**:
   - `src/components/Header.astro`:
     - Line 14: `const targetProfileUrl = isDev ? getRelativePath('/profile/') : getRelativePath('/about/');`
     - Line 16: `const isProfileActive = isDev ? activePath === '/profile' || activePath === '/profile/' ...`
     - Line 73: `<a href={targetProfileUrl} id="header-settings-link" ...>`
   - `src/dashboard/profile.astro`:
     - Line 43: `<BaseLayout title="Pomegranate Dashboard" activePath="/profile" ...>`
   - `src/components/dashboard/SettingsTab.astro`:
     - Line 2931: `window.location.href = '/profile/?onboarding=true';`
2. **Configuration & Manifests**:
   - `astro.config.mjs`: Lines 167, 172, 198, 211, 2084 (`pattern: '/profile'`).
   - `package.json` / `profile.json`: Contains `"avatar": "/profile-logo.jpg"` (asset name, distinct from route).
3. **Tests**:
   - `tests/dashboard-security-boundary.test.ts`:
     - Lines 15–21: Asserts `src/pages/profile.astro` does not exist and `src/dashboard/profile.astro` exists.
     - Line 56: Asserts `dist/profile` and `dist/profile/index.html` do not exist.
     - Lines 125–135: Asserts production `Header` links to `/about/` while dev `Header` links to `/profile/`.
   - `tests/dashboard.test.ts`: Line 5: Imports `../src/dashboard/profile.astro`.
   - `tests/draft-staging-and-starter.test.ts`: Line 5: Imports `../src/dashboard/profile.astro`.
   - `tests/trash-and-batch.test.ts`: Line 5: Imports `../src/dashboard/profile.astro`.
4. **CI & Documentation**:
   - `.github/workflows/ci.yml`: Lines 46–47 (`test ! -d dist/profile`, `test ! -f dist/profile/index.html`).
   - `README.md`: Lines 33, 102, 247, 296 (`http://localhost:4321/profile`).
   - `Blogs/standalone/welcome-to-pomegranate.md`: (renamed from old starter post).
   - `public/audio/manifest.json` and timing files: Transcribed text referencing the dashboard URL.

---

## 2. Profile Page Anatomy & Components

### 2.1 File Structure & Imports
- **File**: `src/dashboard/profile.astro` (1,033 lines).
- **Core Tabs** (lines 34–38):
  ```ts
  const dashboardTabs = [
    { id: 'file-upload', label: 'File Upload', active: true },
    { id: 'settings', label: 'Settings', active: false },
    { id: 'public-profile', label: 'Public Profile View', active: false },
  ];
  ```
- **Child Components**:
  - `FileUploadTab.astro` (`src/components/dashboard/FileUploadTab.astro`): Drag-and-drop blog uploader, track selector (standalone vs series), post management table, batch actions, trash panel.
  - `SettingsTab.astro` (`src/components/dashboard/SettingsTab.astro`): Author bio/coordinates, social handles, appearance (theme, mode, font), Giscus settings, privacy, deploy targets, raw JSON editor.
  - `TabBar.astro` (`src/components/chrome/TabBar.astro`): Tab navigation bar.
  - `OnboardingWizard.astro` (`src/components/dashboard/OnboardingWizard.astro`): First-run onboarding wizard.
  - `StatusBar.astro` & `MetricRow.astro`: Persistent status indicators.

### 2.2 Storage & Retrieval of Social Icon Fields
- **Data Source**: Root `profile.json`.
- **Current Social Fields**:
  - `githubUrl`, `twitterUrl`, `instagramUrl`, `facebookUrl`, `linkedinUrl`, `youtubeUrl`, `email`.
- **Read Path**:
  - `src/site.config.ts`: Statically imports `profile.json` and exports `siteConfig.githubUrl`, `twitterUrl`, etc.
  - `src/components/two-pane/AuthorBox.astro`: Reads `siteConfig.<platform>Url` and renders icons if present.
  - `src/pages/about.astro`: Reads `siteConfig.<platform>Url` and renders profile links.
  - `src/components/Footer.astro`: Reads `siteConfig.<platform>Url` and renders footer links.
- **Write Path**:
  - In `SettingsTab.astro`:
    - Inputs: `#prof-author-github`, `#prof-author-twitter`, `#prof-author-instagram`, `#prof-author-facebook`, `#prof-author-linkedin`, `#prof-author-youtube`, `#prof-author-email` (lines 114–142).
    - Client script saves draft to `localStorage.getItem('pomegranate_profile')` (lines 1241–1267).
    - Save action POSTs to `/api/save-profile` (lines 2541–2545).
  - In `astro.config.mjs`: `/api/save-profile` handler merges incoming fields into `profile.json` and writes atomically.

### 2.3 "Public Profile View" Tab Audit
- **Location**: Rendered inline in `src/dashboard/profile.astro` lines 94–250 inside `<div id="tab-content-public-profile" class="hidden w-full space-y-8">`.
- **Function**: Replicates the public author card (`whoami --profile`, avatar, author, role, bio, social links, and published articles feed).
- **Client Script**: `syncPublicProfileFeed()` in `profile.astro` lines 740–800.
- **Shared Dependencies**:
  - **Zero external components import from this tab.** The tab is entirely contained within `src/dashboard/profile.astro`.
  - The public `/about` page (`src/pages/about.astro`) has its own independent template and does NOT import or depend on the dashboard's "Public Profile View".
- **Conclusion**: Removing this tab from `src/dashboard/profile.astro` involves removing lines 37, 94–250, and 740–800 with zero risk of breaking any public page or shared utility.

---

## 3. Navbar Gear Icon & Settings Entry Points

### 3.1 Current Implementation in `src/components/Header.astro`
- **Markup** (lines 72–101):
  ```astro
  <a
    href={targetProfileUrl}
    id="header-settings-link"
    class={`header-settings-btn header-nav-btn group flex items-center justify-center w-7 h-7 rounded-[2px] transition-all border cursor-pointer select-none active:scale-90 ${
      isProfileActive
        ? 'border-primary text-primary bg-surface-container shadow-xs'
        : 'border-outline-variant hover:border-primary text-on-surface-variant hover:text-primary bg-surface-container-low'
    }`}
    title={isDev ? 'Dashboard' : 'About'}
    aria-label={isDev ? 'Dashboard & Settings' : 'Settings & About Author'}
  >
    <!-- Settings Gear SVG -->
  </a>
  ```
- **Conditional Logic Today**:
  - The gear icon button is **always** rendered in the DOM, even in production (`astro build`).
  - In production, it points to `/about/` as "About".
  - In dev, it points to `/profile/` as "Dashboard".
- **Target Architecture (Requirement 3 & 8.3)**:
  - In production (`!isDev`), the gear icon must be **completely eliminated at compile time**:
    `{isDev && <a href={settingsUrl} id="header-settings-link" ...>...</a>}`.
  - The navbar layout must look visually balanced without the gear (tested across all 7 themes and screen widths from 320px to 1920px).
- **Other Settings Entry Points**:
  - Footer: Does not have a settings link (contains brand, copyright, social icons, RSS).
  - Mobile Drawer (`src/components/two-pane/MobileDrawer.astro`): Contains Catalogue and Author Box; does not contain a gear icon.
  - Command Palette (`src/components/CommandPalette.astro`): Contains article search and tag search; does not contain settings route entries.

---

## 4. Home Author Section & Content Surfaces

### 4.1 Author Box Anatomy (`src/components/two-pane/AuthorBox.astro`)
- **Container**: `<aside class="relative p-2.5 sm:p-3 bg-surface-container-low border border-outline-variant rounded-none font-mono text-[12px] space-y-2 shrink-0">`.
- **Identity Block** (lines 26–54): Avatar/logo, author name (`siteConfig.author`), author badge (`author`), and handle (`siteConfig.handle`).
- **External Channels (Social Row)** (lines 57–180):
  - GitHub (`siteConfig.githubUrl`)
  - Twitter/X (`siteConfig.twitterUrl`)
  - Instagram (`siteConfig.instagramUrl`)
  - Facebook (`siteConfig.facebookUrl`)
  - LinkedIn (`siteConfig.linkedinUrl`)
  - YouTube (`siteConfig.youtubeUrl`)
  - Email (`siteConfig.email`)
  - RSS Feed (`/feed.xml`)
- **Metrics Summary** (lines 182–185):
  `<span class="text-primary font-bold">{allPosts.length}</span> articles · <span class="text-primary font-bold">{seriesCount}</span> series`

### 4.2 Tab Control & Catalogue (`src/components/two-pane/PostListTabs.astro`)
- **Tab Header** (lines 46–69):
  - `[ Standalone ({standalonePosts.length}) ]` (`#tab-btn-standalone`)
  - `[ Series ({seriesMap.size}) ]` (`#tab-btn-series`)
- **Panels**:
  - `#panel-standalone`: Standalone articles list.
  - `#panel-series`: Grouped multi-part series list.
- **Single-Section Behavior Needed**:
  - If Series is disabled: Omit tab header entirely; show Standalone list directly with its heading.
  - If Standalone is disabled: Omit tab header entirely; show Series list directly with its heading.

### 4.3 Series Surfaces Inventory Across the System
1. **Home / Catalogue**:
   - `AuthorBox.astro`: Series count (`{seriesCount} series`).
   - `PostListTabs.astro`: `[ Series (N) ]` tab button and `#panel-series`.
   - `MobileDrawer.astro`: Embeds `AuthorBox` and `PostListTabs`.
2. **Reader / Post View**:
   - `src/components/SeriesStrip.astro`: Rendered inside `BlogPostLayout.astro` when `post.data.series` is present.
   - `src/lib/series.ts`: `getSeriesInfo()` derives current part, total parts, and series posts.
3. **Syndication & Feeds**:
   - `src/pages/feed.xml.ts` & `src/pages/rss.xml.ts`: Emits `<category>` and series metadata if present.
4. **Local Dashboard**:
   - `FileUploadTab.astro`:
     - Series destination selector in upload wizard.
     - Filter tabs: `All`, `Published`, `Drafts`, `Series`, `Trash`.
     - Series reordering drag-and-drop tool (`/api/reorder-series`).
5. **Post Module (`src/lib/posts/`)**:
   - `selectors.ts`: `seriesList()`, `standalone()`, `neighbors()`.

### 4.4 Standalone Surfaces Inventory Across the System
1. **Home / Catalogue**:
   - `AuthorBox.astro`: Articles count (`{allPosts.length} articles`).
   - `PostListTabs.astro`: `[ Standalone (N) ]` tab button and `#panel-standalone`.
2. **Local Dashboard**:
   - `FileUploadTab.astro`: Standalone track selection in uploader.
3. **Post Module (`src/lib/posts/`)**:
   - `selectors.ts`: `standalone()`.

---

## 5. Config Store, Schema, & Mutation Service

### 5.1 Current Settings File
- **Location**: `profile.json` (repo root).
- **Current Keys**: `author`, `handle`, `avatar`, `logo`, `role`, `twitterHandle`, `title`, `description`, `siteUrl`, `githubUrl`, `twitterUrl`, `instagramUrl`, `facebookUrl`, `linkedinUrl`, `youtubeUrl`, `email`, `postsPerPage`, `giscus`, `onboardingCompleted`, `appearance`, `features`, `name`, `githubUsername`, `privacy`, `deployTargets`.

### 5.2 Build vs Dev Loading
- **Build Time**: `src/site.config.ts` statically imports `profile.json`. Evaluated at compile time.
- **Dev Time**: Loaded dynamically by dev middleware and imported into server components. Changes saved via `/api/save-profile`.

### 5.3 Target `home` Config Block (Phase 1)
```ts
home: {
  social: {
    github: { enabled: boolean, value: string },
    twitter: { enabled: boolean, value: string },
    instagram: { enabled: boolean, value: string },
    facebook: { enabled: boolean, value: string },
    linkedin: { enabled: boolean, value: string },
    youtube: { enabled: boolean, value: string },
    email: { enabled: boolean, value: string },
  },
  sections: {
    standalone: { enabled: boolean },
    series: { enabled: boolean },
  },
  counts: {
    articles: { enabled: boolean },
    series: { enabled: boolean },
  },
}
```

---

## 6. Existing Local-Only Enforcement & Production Boundaries

### 6.1 Route Injection
In `astro.config.mjs`:
```js
function devDashboardIntegration() {
  return {
    name: 'pomegranate-dev-dashboard',
    hooks: {
      'astro:config:setup'({ command, injectRoute }) {
        if (command === 'dev') {
          injectRoute({
            pattern: '/profile', // To be updated to /settings
            entrypoint: './src/dashboard/profile.astro', // Renamed or pointed to settings.astro
          });
        }
      },
    },
  };
}
```

### 6.2 Production Absence Verification
- `astro build` executes in static mode (`output: 'static'`).
- `tests/dashboard-security-boundary.test.ts` scans `dist/` for:
  - Exclusion of `dist/profile/` (to be extended with `dist/settings/`).
  - Exclusion of dashboard chunks (`FileUploadTab`, `SettingsTab`).
  - Forbidden string markers:
    `'Pomegranate Dashboard'`, `'DEV // LOCALHOST'`, `'file-dropzone'`, `'git-push-modal'`, `'raw-markdown-input'`, `'rendered-markdown-output'`, `'disconnect-github'`, `'data-privacy-key="analytics"'`.

---

## 7. Top 10 Risks & Architectural Mitigations

1. **Risk: Leakage of `/settings` or `/profile` into `dist/`**  
   *Mitigation*: Keep dashboard entrypoint outside `src/pages/` in `src/dashboard/`. Only inject route when `command === 'dev'`. Enforce with vitest assertions scanning `dist/`.
2. **Risk: Visual regression on Home page under default configuration**  
   *Mitigation*: Capture HTML baseline before code modifications. Schema defaults must reproduce today's exact output (all existing non-empty socials `enabled: true`, standalone `enabled: true`, series `enabled: true`, counts `enabled: true`). Verify `dist/index.html` diff is completely clean.
3. **Risk: Settings gear icon leaks into production navbar**  
   *Mitigation*: Use compile-time gating in `Header.astro` (`{isDev && ...}`). Never emit the gear link in static production HTML.
4. **Risk: Both Standalone and Series toggled off producing an empty, broken site**  
   *Mitigation*: Enforce validation in Zod schema and UI preventing save if `!standalone.enabled && !series.enabled`.
5. **Risk: Broken links or 404s when a section is toggled off**  
   *Mitigation*: Gated post selector (`getPublicPosts()`) filters out posts in disabled sections. `getStaticPaths()` in `blog/[...slug].astro` returns only public posts.
6. **Risk: Toggling off a section deletes author source files**  
   *Mitigation*: Files in `Blogs/` are NEVER touched, renamed, or deleted when visibility toggles change. Filtering occurs purely at the read/selector layer.
7. **Risk: Orphan separators or empty rows when all socials are disabled**  
   *Mitigation*: In `AuthorBox.astro`, conditionally render the social row container only if at least one social icon is enabled.
8. **Risk: Unsanitized or malicious social values (XSS / protocol injection)**  
   *Mitigation*: Validate social inputs against strict schemes (`https:` and `mailto:` only). Disallow `javascript:`, `data:`, control characters, and protocol-relative URLs.
9. **Risk: Single-section mode renders redundant tab bar**  
   *Mitigation*: If only one section is enabled, completely omit the `role="tablist"` tab bar in `PostListTabs.astro` and render the single active list directly.
10. **Risk: Out-of-sync count calculations across components**  
    *Mitigation*: Derive all counts and listings from the single posts module (`src/lib/posts/selectors.ts`) using the centralized visibility filter.

---

## 8. Architectural Decisions

1. **Behavior for posts in disabled sections**:
   - Posts in disabled sections are **excluded from the public build** (no static pages generated, excluded from feeds, sitemap, search, and home catalogue).
   - Author files in `Blogs/` remain untouched.
   - Post Management on localhost `/settings` retains visibility of these posts with a badge indicating `Hidden (section off)`.
   - Settings UI displays a warning showing the number of affected posts before confirming section disablement.
2. **Redirect policy for `/profile`**:
   - **Dev only**: 302 redirect from `/profile` (and `/profile/`) to `/settings/` so bookmarks continue to work for local authoring.
   - **Production**: Neither `/profile` nor `/settings` exists. No redirects, no stubs.
3. **Single-section tab rendering**:
   - When both Standalone and Series are enabled, render the tab bar as today.
   - When only one is enabled, omit the tab buttons and show that section directly.

---
*End of AS-IS System Audit & Architectural Baseline.*
