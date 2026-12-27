# Proposal: Redesign Settings → Deploy (`feat/codespaces-launch`)

> **Status:** Phase A — Audit, Research & Proposal ONLY. No product code has been modified.
> **Branch:** `feat/codespaces-launch` (HEAD `7c6479c`)
> **Constraint check:** `design/DESIGN*.md` untouched; no hex literals proposed (all UI reuses `read.*` / `chrome.*` tokens and existing `Panel` / `Button` / `Input` components); dashboard remains strictly dev-only outside `src/pages/`.

---

## Executive Summary

The current **Settings → Deploy** tab suffers from **trust bugs, dead endpoints, duplicated git logic, and fake statuses**:

1. **Two headers stay stuck forever on "Checking...":** `#github-auth-header-badge` (`Checking GitHub auth...`) is never updated by `checkAuthStatus()`, and `#gh-pages-status-badge` (`Status: Checking...`) reads `data.pagesStatus` which `/api/deploy-status` never returns.
2. **Fake active pipeline statuses:** The `PIPELINE: ACTIVE` badge is hardcoded; `enable-pages` prints `Workflow running… → Live at <url>` and `Status: active` even in Codespaces when it actually returned `{ manual: true }` and enabled nothing.
3. **Localhost Device Flow fails with HTTP 500:** `POST /api/device-code` returned **500** on localhost during this audit because `DEFAULT_CLIENT_ID = 'Ov23li7vQ1bPomegranateApp'` (`src/lib/github-device-flow.ts:53`) is not a real GitHub App client ID (unless `GITHUB_CLIENT_ID` is set in env).
4. **Inconsistent repo identity across 3 status endpoints:** `/api/deploy-status` returns placeholder `https://username.github.io/Pomegranate` while `/api/codespaces-status` returns `https://harishkannanjs.github.io/glyph.sh/` and wrongly sets `isFork: true` because `UPSTREAM_REPO` is hardcoded to `harishkannanjs/Pomegranate` while `origin` is `harishkannanjs/glyph.sh.git`. Meanwhile `#deploy-remote-repo` renders `profile.json`'s owner-only `https://github.com/harishkannanjs` on initial SSR, and the Vercel/Netlify buttons fall back to `https://github.com/harishkannanjs/glyph.sh`.
5. **Three divergent push/status flows:** The top unsaved banner (`settings.astro`), File Upload's `Push to github` modal (`FileUploadTab.astro`), and `CodespacesPublishPanel.astro` do not share one state source or push engine. Notably, clicking the top banner on localhost scrolls to `#cs-publish-root`, which is **hidden on localhost**.
6. **`ROOT_BASE=true` dry-run catch:** `ROOT_BASE=true bun run build:astro` builds cleanly to `dist/` with root-relative asset paths (`/_astro/...`), **but** `dist/sitemap-index.xml` and `dist/rss.xml` emit **`https://example.github.io/`** because `astro.config.mjs` skips git-remote `site` inference when `isRootHost` is true and `profile.json` still holds the placeholder `username.github.io` URL.

This proposal replaces the tab with a single, honest, non-coder-friendly **Publish & Deploy** flow built on **one shared git/status engine** and **Option 1 (Deploy-button + continuous deployment, zero tokens stored by us)**.

---

## 1. Inventory of Current Settings → Deploy (A1)

All line references verified by reading `src/components/dashboard/SettingsTab.astro`, `src/components/dashboard/CodespacesPublishPanel.astro`, `src/dashboard/settings.astro`, `src/components/dashboard/FileUploadTab.astro`, `src/lib/github-device-flow.ts`, `src/lib/codespaces-git.ts`, and `astro.config.mjs`.

| Element / Endpoint | Location (`file:line`) | What it does | Works today? (Evidence) | Who needs it | Verdict | Reason |
|---|---|---|---|---|---|---|
| Section header + `#github-auth-header-badge` (`"Checking GitHub auth..."`) | `SettingsTab.astro:894-902` | Shows tab title and supposed GitHub auth state | **NO — stuck forever** (verified by reading `checkAuthStatus()` at `:4054-4086` + live `GET /api/auth-status?verify=true` returned `200 {"success":true,"connected":false}`) | Both | **KEEP (fix)** | Replace with real computed connection/repo pill (`owner/repo` + connected/disconnected/Codespaces). |
| `CornerPanel` `"Deploy Verification & Security"` + badge `"PIPELINE: ACTIVE"` + 6 static tiles + 2 callout bullets | `SettingsTab.astro:905-951` | Hardcoded metadata card claiming `"PIPELINE: ACTIVE"`, `"Auth Protocol: Device Flow (OAuth)"`, `"Encryption: Local Token"`, `"Hosting Tier: Edge CDN"`, `"No intermediary auth proxies or logging"` | **Misleading / static** (verified by reading; `auth.json` is plaintext JSON with `0o600`, NOT encrypted; Device Flow is not used in Codespaces) | Nobody (as static fake badges) | **REMOVE** (move factual security note to **Advanced**) | Violates "no fake statuses" rule; confuses non-coders. Replace real checks with the detected Setup Checklist and Pre-Push Safety Check. |
| `CodespacesPublishPanel` (`#cs-publish-root`) | `SettingsTab.astro:953`, `CodespacesPublishPanel.astro:1-793` | Codespaces one-button push, commit input, 4-step progress list, success/error panel with `Show details`, resume link box, First-Run Checklist, public-fork confirm modal, merge/conflict choice modal | **Partially verified** (read-only; on localhost live `GET /api/codespaces-status` returned `isCodespaces:false`, correctly hiding panel. Wait: wrongly reported `isFork:true` for `harishkannanjs/glyph.sh`) | Codespaces author (most pieces useful for **both**!) | **MERGE** | Promote the best parts (one-button push, plain-language error panel, `Show details`, conflict dialog, checklist) into the unified Deploy card for **both** Codespaces and localhost. Keep fork/resume box Codespaces-only. |
| `GitHub Account Connection (Device Flow)` panel (`#gh-auth-disconnected-view`, `#gh-auth-connected-view`, `Connect GitHub`, `Disconnect GitHub`) | `SettingsTab.astro:955-1010`, modal `:1380-1460`, JS `:3945-4108` | Localhost RFC 8628 GitHub sign-in & disconnect (`POST /api/device-code`, `POST /api/device-poll`, `GET /api/auth-status?verify=true`, `POST /api/disconnect-github`) | **BROKEN on default config** (verified live: `POST /api/device-code` returned **500** because `DEFAULT_CLIENT_ID = 'Ov23li7vQ1bPomegranateApp'` at `github-device-flow.ts:53` is a placeholder). `GET /api/auth-status` returned `200 {connected:false}`. Disconnect wipes `.pomegranate/auth.json`. | Localhost author | **KEEP (fix & scope)** | Hidden in Codespaces (already done). On localhost, show clear setup/fallback guidance if `GITHUB_CLIENT_ID` is not configured instead of a raw 500. Put Disconnect/Switch Account inside the Account row. |
| `Multi-Target Deployment (4 Targets)` wrapper + intro text | `SettingsTab.astro:1012-1018` | Container for GitHub Pages + Vercel/Netlify/Cloudflare | Works structurally | Both | **MERGE** | Split into primary **Your Live Site (GitHub Pages default)** card + compact **Other Hosting Platforms (1-Click Import)** grid. |
| `1. GitHub Pages` card + `Enable / Sync Pages` button | `SettingsTab.astro:1020-1074`, JS `:4110-4152`, `astro.config.mjs:1946-2028` | Calls `POST /api/enable-pages` to enable Pages via REST API (localhost) or return `pagesSettingsUrl` (Codespaces) | **MISLEADING / BUGGY** (verified by reading: client reads `data.pagesStatus` instead of `data.status`, ignores `data.manual` in Codespaces, and prints `"Enabling Pages ✓ → Workflow running… → Live at..."` + `"Status: active"` even when nothing ran) | Both | **KEEP (fix)** | Make truthful: on Codespaces show detected status + direct link to Pages settings; on localhost only call REST API when authenticated with a valid token, and display actual returned state. |
| `#deploy-target-url` (`TARGET SITE URL`) | `SettingsTab.astro:1051-1056` | Shows `siteConfig.siteUrl` on SSR, updated by `/api/deploy-status` | **Shows placeholder** (live `GET /api/deploy-status` returned `"https://username.github.io/Pomegranate"`) | Both | **MERGE** | Promote into **Your Live Site** card; ignore placeholder `username.github.io` / `example.com` / `example.github.io` domains; prefer custom `siteUrl` if non-placeholder, else computed Pages URL from `owner/repo`. |
| `#deploy-remote-repo` (`REMOTE REPOSITORY`) | `SettingsTab.astro:1058-1063` | SSR renders `profile.json`'s `githubUrl` (`https://github.com/harishkannanjs`, owner only); JS overwrites with raw `data.remote` (`.git` suffix) | **Buggy on SSR** (owner-only URL until JS completes; raw `.git` string afterward) | Both | **KEEP (fix)** | Format consistently as `owner/repo` link using `parseGitHubRemote()`, never raw `profile.json` `githubUrl` or `.git` suffix. |
| `#gh-pages-status-badge` (`"Status: Checking..."`) | `SettingsTab.astro:1070-1072` | Intended to show Pages status | **NO — stuck forever** (live `GET /api/deploy-status` does NOT include `pagesStatus`; JS `if (statusBadge && data.pagesStatus)` at `:4211` is always false) | Both | **MERGE** | Replace with real computed GitHub Actions run status for the latest pushed commit (public API for public forks) + live reachability check. |
| `#deploy-workflow-url` (`→ View GitHub Actions Deployment Runs ↗`) | `SettingsTab.astro:1066-1069` | Hidden link revealed by `/api/deploy-status` | Works (live `/api/deploy-status` returned `https://github.com/harishkannanjs/glyph.sh/actions/workflows/deploy.yml`) | Both | **KEEP** | Move into the Deploy Status line inside **Your Live Site** card. |
| `#gh-pages-timeline-container` | `SettingsTab.astro:1045-1048` | Static `"Ready to sync or trigger deployment."` mutated only after clicking `Enable / Sync Pages` | Static / misleading after click (prints fake completion text) | Nobody (as separate box) | **REMOVE** | Replaced by real Change Tracker + Actions run status line. |
| `2. Vercel` card + `Deploy to Vercel ↗` + `#target-url-vercel` (`PASTE LIVE URL`) | `SettingsTab.astro:1078-1111`, JS `:3902-3908` | Opens `vercel.com/new/clone?repository-url=<repo>` (fallback hardcoded `glyph.sh`). Input saves to `profile.json → deployTargets.vercel` via floating Save dock (NOT `/api/save-deploy-target`). Displayed as a clickable link in `#live-url-display-vercel` after client validation (`http:`/`https:`). | Partially works (verified by reading; input persists via `/api/save-settings` + `SettingsTab.astro:1937-1944, 2744`) | Authors wanting Vercel | **KEEP (refine)** | Keep button (pass real fork URL, no hardcoded `glyph.sh` fallback); keep optional "Save your live URL" field so the dashboard can show the live link and optionally check reachability. Note `vercel.json` caveat below. |
| `3. Netlify` card + `Deploy to Netlify ↗` + `#target-url-netlify` (`PASTE LIVE URL`) | `SettingsTab.astro:1114-1147`, JS `:3909-3915` | Opens `app.netlify.com/start/deploy?repository=<repo>` (fallback hardcoded `glyph.sh`). Input saves to `profile.json → deployTargets.netlify`. | Partially works (verified by reading) | Authors wanting Netlify | **KEEP (refine)** | Same as Vercel; **warn/fix `netlify.toml` for `bun.lock` + `BUN_VERSION`**. |
| `4. Cloudflare Pages` card + `Deploy to Cloudflare ↗` + `#target-url-cloudflare` (`PASTE LIVE URL`) | `SettingsTab.astro:1150-1183`, JS `:3916-3919` | Opens `https://dash.cloudflare.com/?to=/:account/pages/new` (no repo prefill!). Input saves to `profile.json → deployTargets.cloudflare`. | Partially works (verified by reading; manual repo selection in Cloudflare UI) | Authors wanting Cloudflare Pages | **KEEP (refine / note manual step)** | Label honestly as `"Set up on Cloudflare ↗"` (or Workers button if migrating — see A2). Add concise 3-line setup helper noting `bun.lock` workaround. |
| `POST /api/save-deploy-target` | `astro.config.mjs:2030-2071` | Writes `profile.json.deployTargets[target]` | **Unused dead endpoint** (no frontend caller; floating dock uses `/api/save-settings` instead). Also lacks URL scheme validation server-side. | Nobody | **REMOVE** | Eliminates dead endpoint and missing server-side validation. |
| `GET /api/deploy-status` | `astro.config.mjs:2073-2129` | Returns `remote`, `pagesUrl`, `workflowUrl`, `owner`, `repoName`, `deployTargets`, `authStatus` | Returns `200`, but missing `pagesStatus`, returns placeholder `pagesUrl`, uses fragile `split(/[\/:]/)` | Replaced | **MERGE into unified status endpoint** | Consolidate with `/api/git-status` and `/api/codespaces-status` (see §5). |
| `GET /api/git-status` | `astro.config.mjs:2131-2199` | Returns `branch`, `branches`, `remote`, `changedFiles` (porcelain), `unpushedCommits`, `lastCommit`, `isClean` | Returns `200` (verified live); artificially injects `'master'`/`'main'` into `branches` even if absent | Both (banner, File Upload, Deploy) | **MERGE / EXTEND** | Extend into single source of truth (human titles, ahead/behind, recent history, parsed `owner/repo`, safety warnings). Keep existing fields for backwards compatibility. |
| `GET /api/codespaces-status` | `astro.config.mjs:2201-2268` | Codespaces status, fork URLs, `state.json` flags, `changedCount`, `unpushedCommits` | Returns `200` (verified live); **bug**: `isFork:true` on `harishkannanjs/glyph.sh` because `UPSTREAM_REPO` is `harishkannanjs/Pomegranate` | Codespaces + shared | **MERGE / KEEP as alias** | Delegate to shared repo-status helper. Fix `UPSTREAM_REPO` check (ask user in Q7). |
| `POST /api/git-revert` | `astro.config.mjs:1750-1781` | Safe `git revert HEAD --no-edit` on clean tree, requires `{ confirm: true }` | Exists; currently surfaced only in Privacy & Advanced tab (`SettingsTab.astro:1290-1300`) | Both | **KEEP (Advanced)** | Add optional shortcut in Deploy → Advanced (keep original button in Privacy & Advanced or link to it so nothing regresses). |
| `GET /api/export-zip` | `astro.config.mjs:1783-1841` | Streams ZIP of `Blogs`, `public`, `profile.json`, `src`, `package.json`, `README.md` | Exists; currently in Privacy & Advanced tab (`SettingsTab.astro:1277-1287`) | Both | **KEEP (shortcut)** | Add a small `"Download backup ZIP"` link in Deploy → Advanced without removing it from Privacy & Advanced. |
| Top banner `#pm-unsaved-git-banner` | `src/dashboard/settings.astro:52-58, 202-263` | Calls `/api/git-status`, shows `"N unsaved changes — Save to GitHub"`, switches to Deploy tab and scrolls to `#cs-publish-root` | **Partially broken on localhost** (scrolls to `#cs-publish-root`, which is `hidden` on localhost!) | Both | **KEEP (fix scroll target)** | Point to new unified `#deploy-publish-card` visible in both modes. Listen to shared `pomegranate:git-status-changed` event. |
| File Upload tab `Push to github` (`Ctrl+G`) | `FileUploadTab.astro:86-87, 781-866, 2754-2850` | Opens `#git-push-modal`, fetches `/api/git-status`, posts `/api/git-push` | **Divergent from Deploy tab**: never dispatches `pomegranate:git-status-changed`; shows localhost modal even inside Codespaces (doesn't handle 409 `needsSync`/`conflict`); blank commit msg runs `--allow-empty-message -m ""` on localhost (`astro.config.mjs:2569`); `git branch -M` silently renames non-`master`/`main` branches (`astro.config.mjs:2550`) | Both | **KEEP (unify backend & events)** | Keep `Ctrl+G` button and modal, wire to shared event + safe commit/branch/error handling. |
| State keys: `.pomegranate/auth.json`, `.pomegranate/state.json`, `localStorage: pomegranate_settings_category`, `pomegranate_active_tab`, `profile.json: deployTargets` | Multiple files | Token (localhost, gitignored), `publicAcked`/`lastPushedAt`/update flags (gitignored), UI tabs, live URLs | Works (`.pomegranate/` verified in `.gitignore:16-17`) | Both | **KEEP** | Do not commit `.pomegranate/*`; keep all tokens strictly server-side in `.pomegranate/auth.json`. |

### Live Localhost Verification Results (2026-12-24)

Ran `bun run dev --port 4399` temporarily (process killed cleanly afterward; no files modified):

| Request | HTTP | Observed Response Summary |
|---|---|---|
| `GET /api/auth-status?verify=true` | `200` | `{"success":true,"connected":false}` |
| `GET /api/deploy-status` | `200` | `remote: "https://github.com/harishkannanjs/glyph.sh.git"`, `pagesUrl: "https://username.github.io/Pomegranate"` (placeholder!), **no `pagesStatus` field** |
| `GET /api/git-status` | `200` | `branch: "feat/codespaces-launch"`, `changedFiles: [3 entries]`, `unpushedCommits: 0`, `lastCommit: "7c6479c ..."` |
| `GET /api/codespaces-status` | `200` | `isCodespaces: false`, `isFork: true` (false positive!), `owner: "harishkannanjs"`, `repo: "glyph.sh"`, `pagesUrl: "https://harishkannanjs.github.io/glyph.sh/"`, `lastPushedAt: null` |
| `POST /api/device-code` | **`500`** | Internal Server Error (placeholder `DEFAULT_CLIENT_ID` in `github-device-flow.ts:53`) |

*(Mutating endpoints `/api/enable-pages`, `/api/git-push`, `/api/git-revert`, `/api/save-deploy-target` were intentionally NOT invoked against the live repo during Phase A.)*

---

## 2. Platform Research Findings (A2)

Verified via web search against official documentation domains (2026-12-24). **No free-tier limits or prices are stated here.**

| Question | GitHub Pages | Netlify | Vercel | Cloudflare Pages |
|---|---|---|---|---|
| **1. Deploy-button URL & prefill params (no backend of ours)** | No external button; native GitHub repo + `.github/workflows/deploy.yml` (`docs.github.com`, **verified from docs**). First-time setup requires enabling Actions + setting Pages Source = GitHub Actions. | **Yes.** `https://app.netlify.com/start/deploy?repository=<repo-url>` (`docs.netlify.com`, **verified from docs**). Optional query params: `branch`, `create_from_path`, `base`, `fullConfiguration=true`. Env vars go in URL `#hash` (`#KEY=val`). Reads `netlify.toml`. | **Yes.** `https://vercel.com/new/clone?repository-url=<repo-url>` (`vercel.com/docs`, **verified from docs**). Optional params: `project-name`, `root-directory`, `build-command`, `install-command`, `env`, `envDefaults` (URI-encoded JSON for non-secrets). Reads `vercel.json`. | **Not a classic Pages URL prefill.** Dashboard link `https://dash.cloudflare.com/?to=/:account/pages/new` requires manual repo pick. A `"Deploy to Cloudflare"` button exists at `https://deploy.workers.cloudflare.com/?url=<repo-url>` (`developers.cloudflare.com`, **verified from docs**), primarily targeting **Workers / Wrangler** template flows (clones repo into user's Git account). Behavior with an **existing user fork** on Pages is **NOT verified**. |
| **2. Continuous deployment on subsequent `git push`?** | **Yes** — `.github/workflows/deploy.yml` triggers on `push` to `main`/`master` (**verified by reading** `.github/workflows/deploy.yml:3-6`). | **Yes** — once linked via the deploy flow, subsequent pushes to the connected branch trigger automatic builds (`docs.netlify.com`, **verified from docs**). | **Yes** — creates a Git-linked project with automatic production/preview deployments on subsequent pushes (`vercel.com/docs`, **verified from docs**). | **Yes** for Git-integrated Pages projects (NOT for Direct Upload) (`developers.cloudflare.com`, **verified from docs**). |
| **3. Toolchain support (Bun 1.4.0, Node 24, `bun.lock`, `bun install --frozen-lockfile`, `build:astro` + `pagefind`)** | `ubuntu-latest` with `oven-sh/setup-bun@v2`. **Drift found:** `.github/workflows/deploy.yml:27` uses `bun-version: latest`, whereas `.devcontainer/setup.sh:5` pins `1.4.0` (**verified by reading**). | Netlify supports Bun via `BUN_VERSION` & `BUN_FLAGS` env vars in UI or `netlify.toml` `[build.environment]` (`docs.netlify.com`, **verified from docs**). **Note:** Netlify docs emphasize `bun.lockb` detection; **this repo uses text `bun.lock`** (verified on disk). Whether current Netlify image auto-detects `bun.lock` + `BUN_VERSION = "1.4.0"` without explicit `bun install --frozen-lockfile` is **NOT verified** until tested on a real Netlify build. | Vercel natively auto-detects **both `bun.lock` and `bun.lockb`** and runs `bun install` (`vercel.com/docs`, **verified from docs**). `bunVersion` in `vercel.json` supports `"1.x"` / `"1.4.x"` for runtime/Functions (`vercel.com/docs`, **verified from docs**). Static Astro builds run `buildCommand`. Exact Bun `1.4.0` availability on build image: **NOT verified**. | Cloudflare supports `BUN_VERSION` env var (`developers.cloudflare.com`, **verified from docs**). **Known `bun.lock` issue:** community/GitHub reports show Cloudflare build system historically expects `bun.lockb` or fails frozen lockfile with text `bun.lock`; documented workaround is `SKIP_DEPENDENCY_INSTALL=true`, `BUN_VERSION`, and build command `bun install && bun run build` (**verified from docs/issues search**). |
| **4. Existing repo manifest audit** | `.github/workflows/deploy.yml` runs `bun install --frozen-lockfile`, `bun run astro check`, `bun run build:astro` (with `BASE_PATH`), `bun run pagefind`, deploys `./dist`. **Improvement:** pin `bun-version: '1.4.0'` to match `.devcontainer/setup.sh`. | `netlify.toml` sets `command = "bun run build"`, `publish = "dist"`, `ROOT_BASE = "true"`, plus security headers. **Missing:** `BUN_VERSION = "1.4.0"` (and `BUN_FLAGS = "--frozen-lockfile"`). Also `bun run build` runs `astro check` — fine but slightly slower. | `vercel.json` sets `framework: "astro"`, `buildCommand: "bun run build"`, `outputDirectory: "dist"`, `env: { ROOT_BASE: "true" }`. **Missing:** optional `"installCommand": "bun install --frozen-lockfile"`. Note: `env` in `vercel.json` applies at runtime/build only if not overridden; **verify `ROOT_BASE` in build**. | `wrangler.toml` sets `name = "pomegranate"`, `compatibility_date = "2025-02-24"`, `pages_build_output_dir = "dist"`, `[vars] ROOT_BASE = "true"`. **Caveats:** `[vars]` applies to Pages Functions runtime, NOT necessarily the build step (`astro build`) — `CF_PAGES=1` is set automatically by Cloudflare Pages builds so `astro.config.mjs:75` already enables `isRootHost`. Missing build command declaration (must be entered in Cloudflare UI since `wrangler.toml` doesn't define build command). |
| **5. Direct upload via API/token (no Git link)?** | No (Git-based Pages or Actions artifact only). | **Yes** — `POST https://api.netlify.com/api/v1/sites/{site_id}/deploys` with `Authorization: Bearer <PAT>` and `Content-Type: application/zip` (`docs.netlify.com`, **verified from docs**). Requires building `dist/` locally/in Codespace, zipping it, storing PAT + `site_id` in `.pomegranate/`. | **Yes** — two-step REST API: `POST /v2/files` (SHA-1 digest per file) + `POST /v13/deployments` (`vercel.com/docs`, **verified from docs**). Complex for static sites with WASM (`ort-wasm-simd-threaded-*.wasm` = **14.8 MB**). | **Yes** — `wrangler pages deploy dist` or `POST /accounts/{id}/pages/projects/{name}/deployments` (`multipart/form-data`, `developers.cloudflare.com`, **verified from docs**). Requires Account ID + API token. |
| **6. Forked repo gotchas** | **Critical:** (a) Actions are **disabled by default** on forks — user must click *"I understand my workflows, enable them"* (`docs.github.com`, **verified from docs**). (b) Pages Source must be set to **GitHub Actions**. (c) REST API workflow dispatch returns `422` until Actions are manually enabled once (`docs.github.com`, **verified from docs**). (d) Public workflow runs can be read unauthenticated via `GET /repos/{owner}/{repo}/actions/runs` (strict rate limits). | Button **clones** the given `repository` URL into a new repo — **important caveat:** if you pass the user's *own fork* URL, Netlify's `/start/deploy` creates a *copy* rather than importing the existing fork directly! To link an existing fork without duplicating it, users should use Netlify's **"Import an existing project"** flow (`app.netlify.com/start`) or note clearly that the button creates a linked copy (`docs.netlify.com`, **verify live**). | Same nuance: `vercel.com/new/clone?repository-url=` is designed to **clone a template** into the user's account; for an **existing** fork, `vercel.com/new/import?s=<repo-url>` may avoid creating a duplicate repo (**NOT verified from docs — test live in Phase B**). | Dashboard flow connects directly to any existing fork the user grants Cloudflare GitHub App access to. |

### `ROOT_BASE=true bun run build:astro` Dry-Run Result (verified by running)

- **Command:** `$env:ROOT_BASE='true'; bun run build:astro`
- **Exit code:** `0` (`13 page(s) built in 212.57s`)
- **Output paths:** `dist/index.html`, `dist/about/index.html`, `dist/blog/...`, `dist/og/...`, `dist/404.html`, `dist/feed.xml`, `dist/rss.xml`, `dist/sitemap-index.xml`.
- **Dashboard absence check:** `dist/settings` = `False`, `dist/profile` = `False`.
- **Base URL behavior:** HTML asset links use root-relative paths (`href="/_astro/..."`, `href="/"`, `src="/_astro/..."`) — NO `/Pomegranate/` prefix. ✅
- **BUG FOUND — canonical / sitemap / RSS URL:** Both `dist/sitemap-index.xml` and `dist/rss.xml` emitted **`https://example.github.io/`**!
  - Cause: `astro.config.mjs:72-160` skips git-remote `site` inference when `isRootHost` is true, and `profile.json` still contains placeholder `https://username.github.io/Pomegranate`.
  - Fix in Phase B (small & high-value): check platform-provided URL env vars (`process.env.URL` on Netlify, `process.env.VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL` on Vercel, `process.env.CF_PAGES_URL` on Cloudflare Pages) or a non-placeholder `deployTargets[platform]` / `profile.json` `siteUrl`.
- **Asset size note:** `dist/_astro/ort-wasm-simd-threaded-qh98TCA_.wasm` is **14,848,852 bytes (14.8 MB)** — worth remembering if direct upload/zip deploys are ever considered (slow upload inside Codespaces; stays under Cloudflare Pages' 25 MiB per-file limit, *limit cited from general knowledge — mark not re-verified in docs for this audit*).

---

## 3. Proposed Information Architecture & Change Tracking (A3, A4, A5.3)

### Sections in Order

1. **Header + Repo Status Line** *(both)*
   - Title: `Publish & Deploy`
   - Right pill (computed, NEVER stuck):
     - Codespaces: `Codespaces · owner/repo` (or `Not connected yet` before first fork)
     - Localhost: `Localhost · @user` (or `Not signed in` / `GitHub login not configured`)
2. **Card 1 — Save & Push to GitHub** *(both — unified from `CodespacesPublishPanel` + localhost push)*
   - Primary status line: `N unsaved changes · last pushed 12m ago · branch master · ahead 0 / behind 0`
   - Repo line: formatted `owner/repo ↗` link (never owner-only, never `.git`)
   - Commit message input (optional; auto-dated default if blank on **both** Codespaces and localhost — no more `--allow-empty-message`)
   - Primary CTA button: **Push to GitHub**
   - Guided step list (appears only while running): Confirm public copy (first time) → Connect & sync → Save changes → Push to GitHub
   - **Pre-push Safety Check** (collapsible banner, appears ONLY when warnings exist):
     - Posts marked `draft: true` (reminds that public repos expose drafts!)
     - Large files (warn ≥ 50 MB, block ≥ 100 MB — GitHub limits)
     - Secret-like files/patterns (`.env`, `*.pem`, `*.key`, `ghp_`/`github_pat_`/`gsk_` tokens)
     - Reminder line: *"Your GitHub repository is public — everything you push can be seen online."*
   - Plain-language **Success** / **Error** panel with optional `Sync fork on GitHub ↗` link and collapsible `Show details` (sanitized output only).
   - **Codespaces-only sub-block** (after fork exists): bookmarkable Resume link + Copy button + fallback `https://github.com/codespaces`.
   - **Localhost-only sub-block**: Compact GitHub Account bar (Connect via Device Flow / Disconnect / Switch account; if `DEFAULT_CLIENT_ID` is placeholder and `GITHUB_CLIENT_ID` is unset, show clear plain-language notice that local push uses your computer's git credentials instead of a raw 500 error).
3. **Card 2 — Latest Changes & Recent History** *(both — answers A3)*
   - **Unsaved Changes List** (with counts: e.g. `2 edited · 1 new · 0 deleted`):
     - Posts shown by **title** (parsed via `src/lib/posts/reader.ts` frontmatter/fallback, not raw `Blogs/standalone/...md`), with small badge (`New` / `Edited` / `Deleted` / `Draft`).
     - Config/settings grouped as plain labels (`Site settings`, `Profile logo`, `Theme / appearance`, etc.); technical files tucked under `"Other files (N)"` expander.
     - Per-change actions:
       - **View diff** (read-only modal/drawer with simple +/- colored lines via theme tokens, capped at e.g. 300 lines so large binaries never freeze the browser).
       - **Discard** (uncommitted changes only; confirmation dialog required). **Safest implementation:**
         - For **deleted/modified tracked posts**: snapshot original file to `.trash/` (or `git stash push -m "pomegranate-discard-..." -- <file>`) so nothing is permanently lost, then restore with `git checkout -- <file>`.
         - For **untracked new files**: move into `.trash/` (already gitignored and recoverable in Content → Trash!).
         - Never run `git clean -fd` or `git reset --hard` on individual discard.
   - **Recent Pushes Timeline** (last 10 commits from `git log -n 10`):
     - Commit message, relative time (`2h ago`), short SHA linked to `https://github.com/<owner>/<repo>/commit/<sha>`.
4. **Card 3 — Your Live Site** *(both)*
   - Primary site URL (non-placeholder `profile.json.siteUrl`, or saved primary target URL, or computed GitHub Pages URL `https://<owner>.github.io/<repo>/` / `https://<owner>.github.io/`), with **Open ↗** and **Copy URL** buttons.
   - **Honest Deploy Status line**:
     - **GitHub Pages:** queries public unauthenticated `GET https://api.github.com/repos/{owner}/{repo}/actions/workflows/deploy.yml/runs?per_page=1` (with 60s server-side cache to respect unauthenticated rate limit, using Device Flow token if present on localhost). Shows actual state for the last pushed commit: `Live (built 4m ago)` / `Building…` / `Queued` / `Failed` / `Not run yet` + link to the Actions run. If rate-limited or offline, says **`Status unavailable right now`** (never guesses `"ACTIVE"`).
     - **External target (Netlify / Vercel / Cloudflare):** explicitly states what IS knowable without a token: `"Saved URL"` + optional manual `"Check site responds"` button (HEAD/GET reachability check). Never claims `"build succeeded"`.
   - **Setup Checklist (detected state, hides once all green or collapses to "Setup complete ✓"):**
     1. Connected to GitHub (`owner/repo` verified via remote/auth)
     2. Own copy (fork) exists (Codespaces only; localhost checks remote is writable)
     3. Workflows enabled on fork (inferred from presence of any Actions run, or `"Check in Actions tab"` link — since GitHub API can't distinguish manually disabled forks reliably without auth)
     4. GitHub Pages publishing source = GitHub Actions (detected via authenticated Pages API on localhost; on Codespaces links to `Settings → Pages` and checks if Pages run succeeded)
     5. First deploy succeeded (verified via latest `deploy.yml` run `conclusion === 'success'`)
     6. Live site reachable (lightweight `fetch` check via dev server with 5s timeout, cached)
   - **Enable / Sync Pages** button:
     - Localhost (with valid token): calls real Pages API, shows actual returned status (`building` / `built` / `error`).
     - Codespaces (or no token): clearly labelled `"Open Pages settings ↗"` — **no fake progress text**.
5. **Card 4 — Other Hosting Platforms (Optional)** *(both)*
   - Compact 3-column grid (stacks to 1 column on mobile): **Netlify**, **Vercel**, **Cloudflare Pages**.
   - Each card has: 1-line description, honest button (**"Deploy to Netlify ↗"**, **"Deploy to Vercel ↗"**, **"Set up on Cloudflare ↗"**), optional `"Live URL"` input (still wired to floating Save dock + `profile.json.deployTargets` — zero regression), and saved link + `"Check responds"` badge once pasted.
   - Short note above grid: *"After you connect once, every Push to GitHub automatically updates your site."*
6. **Card 5 — Advanced** *(collapsed `<details>` fold by default; both)*
   - **Sync & Updates:** Link to Update check status + `"Sync fork on GitHub ↗"` shortcut (complements top `UpdateBanner`).
   - **Undo Last Push (Safe Soft Reset):** Button calling existing `POST /api/git-revert` (runs `git reset --soft HEAD~1` to move the last pushed or local commit back into unsaved changes without touching local edits or untracked files, never force-pushes; saves recovery metadata in `.pomegranate/last-undone-commit.json` and exposes a one-click **Re-apply** button calling `POST /api/git-restore-undone` via `git reset --soft ORIG_HEAD` while `ORIG_HEAD` still matches). **Included in v1** because non-coders appreciate a lossless undo/restore loop.
   - **Backup & Export:** Shortcut button to existing `GET /api/export-zip`.
   - **Custom Domain Guide:** Concise read-only step list for `CNAME` / DNS on GitHub Pages, Netlify, Vercel, and Cloudflare (no DNS automation).
   - **Security Facts (factual, no fake badges):** Plain 3-line summary stating where local state lives (`.pomegranate/`, gitignored), that the dashboard is excluded from `dist/`, and that no hosted backend receives your writing or tokens.

### Ranking of Vital Extras (A4)

| Rank | Item | In v1? | Rationale |
|---|---|---|---|
| 1 | Unified Push + Pre-push public-exposure check (drafts, 50/100 MB, secrets) | **Yes** | Prevents accidental leaks & failed pushes before they happen. |
| 2 | Detected Setup Checklist | **Yes** | Solves the #1 fork failure (Actions disabled / Pages source wrong). |
| 3 | Human-readable Unsaved Changes + Diff + Safe Discard | **Yes** | Non-coders think in post titles, not `git status --porcelain`. |
| 4 | Your Live Site card + honest Actions deploy status | **Yes** | Finishes the user's job: "is it actually live?" |
| 5 | Plain-language Error Panel + `Show details` | **Yes** | Already proven in `CodespacesPublishPanel`; reuse for localhost too. |
| 6 | Recent Pushes Timeline (last 10 commits) | **Yes** | Gives immediate confidence that saves landed on GitHub. |
| 7 | Disconnect / Switch Account (localhost Device Flow) | **Yes** | Required whenever Device Flow is used. |
| 8 | Safe Rollback (`git revert HEAD`) | **Yes (Advanced fold)** | Backend `/api/git-revert` already exists; safe revert commit, never force-push. |
| 9 | Export Backup ZIP shortcut | **Yes (Advanced fold)** | Backend `/api/export-zip` already exists; 1-line link. |
| 10 | Update status & Sync fork shortcut | **Yes (Advanced fold)** | Complements existing `UpdateBanner`. |
| 11 | Custom Domain Help | **Yes (Advanced fold)** | Static help only; prevents accidental DNS mistakes. |
| 12 | Token-based direct upload (Netlify/CF/Vercel) | **No (defer)** | High secret-handling & UX cost for little benefit over Git-linked CD (see §4). |

### ASCII Wireframe — TUI Mode (`pomegranate` theme)

*(Standard mode for the other 6 themes uses the exact same section order and copy, rendered with rounded `Panel` cards, solid/outline buttons, and standard spinner per `design/DESIGN.md §1B`.)*

```text
| Publish & Deploy                        [ Codespaces · alice/my-blog ]

┌─ Save & Push to GitHub ──────────────────────────────────────────────┐
│  2 unsaved changes · last pushed 12m ago · master · up to date       │
│  Repo: alice/my-blog ↗                                               │
│                                                                      │
│  Commit message (optional):                                          │
│  [ Update from Pomegranate (auto-dated if blank)                  ]  │
│                                              [ Push to GitHub ]      │
│                                                                      │
│  ! Heads up before pushing (public repo):                            │
│    • 1 draft post ("My unfinished essay") will be publicly visible   │
│                                                                      │
│  Resume link: https://codespaces.new/alice/my-blog?quickstart=1      │
│                                                      [ Copy link ]   │
└──────────────────────────────────────────────────────────────────────┘
  (On localhost, Resume link is replaced by the GitHub Account row:
   Connected as @alice [ Disconnect ]  OR  [ Connect GitHub ])

┌─ Latest Changes & History ───────────────────────────────────────────┐
│  UNSAVED (1 new · 1 edited · 0 deleted)                              │
│  ● New     "My unfinished essay" (Draft)     [Diff] [Discard]        │
│  ● Edited  "Welcome to Pomegranate"          [Diff] [Discard]        │
│  ▸ Other files (1) — Site settings                                   │
│                                                                      │
│  RECENT PUSHES                                                       │
│  • 12m ago  Update from Pomegranate                       a1b2c3d ↗  │
│  • 2d ago   feat(blog): publish "First post"              9f8e7d6 ↗  │
└──────────────────────────────────────────────────────────────────────┘

┌─ Your Live Site ─────────────────────────────────────────────────────┐
│  https://alice.github.io/my-blog/         [ Open ↗ ]  [ Copy URL ]   │
│  Status: ● Live — last deploy succeeded 10m ago (View run ↗)         │
│                                                                      │
│  Setup Checklist (4/4 complete — collapse ▾)                         │
│  [✓] Connected to GitHub (alice/my-blog)                             │
│  [✓] Workflows enabled on your fork                                  │
│  [✓] GitHub Pages source set to GitHub Actions                       │
│  [✓] Site responds online                        [ Enable / Sync ]   │
└──────────────────────────────────────────────────────────────────────┘

┌─ Other Hosting Platforms (Optional) ─────────────────────────────────┐
│  Connect once; every Push to GitHub updates your site automatically. │
│  ┌─ Netlify ──────────┐ ┌─ Vercel ───────────┐ ┌─ Cloudflare Pages ─┐│
│  │ netlify.toml       │ │ vercel.json        │ │ wrangler.toml      ││
│  │ [ Deploy ↗ ]       │ │ [ Deploy ↗ ]       │ │ [ Open dashboard ↗]││
│  │ Live URL: [      ] │ │ Live URL: [      ] │ │ Live URL: [      ] ││
│  └────────────────────┘ └────────────────────┘ └────────────────────┘│
└──────────────────────────────────────────────────────────────────────┘

▸ Advanced (Sync fork · Undo last push · Backup ZIP · Custom domain)
```

---

## 4. "One-Click Deploy" Options & Recommendation (A5.4)

| Option | How it works | What "one click" really means | Pros | Cons / Risks |
|---|---|---|---|---|
| **Option 1: Deploy-Button + Continuous Deployment (Recommended)** | Button opens Netlify / Vercel / Cloudflare dashboard prefilled where supported; user links repo once. Afterward, `Push to GitHub` auto-deploys every platform. | **First time:** 3–5 clicks (sign in, authorize GitHub, confirm build, click Deploy). **Every time after:** truly **0 extra clicks** beyond `Push to GitHub`. | Zero platform tokens stored; no backend; no secret risk; works identically on localhost and Codespaces; stays free of extra dependencies. | Cloudflare Pages needs manual repo selection; button URLs for Netlify/Vercel may clone instead of linking an existing fork (we should verify live and link to import URLs if needed). |
| **Option 2: Token-based Direct Upload (Optional Advanced)** | User creates a PAT + site/project ID, pastes into dashboard (stored in gitignored `.pomegranate/deploy-tokens.json`), dashboard runs `bun run build` locally and uploads `dist/` zip/files via REST API. | User still creates a PAT once in platform settings, pastes it, then truly 1 click inside Pomegranate. | Works without linking GitHub to Netlify/Vercel/Cloudflare; bypasses fork workflow friction. | Stores long-lived high-privilege platform tokens on disk; builds are slow on low-spec Codespaces (`astro build` took **212s** on this machine); WASM file is **14.8 MB**; bypasses Git deploy history; adds token rotation/sanitization surface. |
| **Option 3: GitHub Actions Multi-Target Workflow** | Ship optional commented workflow templates that push to Netlify/Vercel/Cloudflare using GitHub Repo Secrets. | User must copy secrets into GitHub Settings → Secrets, then edit workflow. | Offloads build from Codespace. | Too technical for non-coders; requires managing GitHub Secrets. |

**Recommendation:** Ship **Option 1** only in v1. It matches Pomegranate's zero-backend, zero-secret, non-coder philosophy, and makes *every post after setup* a genuine one-button publish. Defer Option 2 unless real users explicitly ask to avoid Git-linking.

---

## 5. Single-Engine Plan (A5.5)

### Shared State & Push Architecture

Today:
- `settings.astro` → calls `/api/git-status` (scrolls to hidden `#cs-publish-root` on localhost!)
- `FileUploadTab.astro` → calls `/api/git-status` + `/api/git-push` (no event dispatched, no conflict UX in Codespaces, silent `git branch -M` on localhost)
- `CodespacesPublishPanel.astro` → calls `/api/codespaces-status` + `/api/ensure-fork` + `/api/git-push` + `/api/acknowledge-public`
- `SettingsTab.astro` → calls `/api/deploy-status` + `/api/auth-status` + `/api/enable-pages`

After redesign:
1. **New shared backend helper** `src/lib/deploy-status.ts` (dev-only, imported only by `astro.config.mjs`):
   - `getUnifiedDeployStatus(cwd, env)`: returns one canonical JSON object with:
     - `isCodespaces`, `isFork`, `owner`, `repo`, `branch`, `branches` (real local branches only), `remote`
     - `repoUrl`, `actionsUrl`, `pagesSettingsUrl`, `pagesUrl` (ignores placeholder `username.github.io`), `syncForkUrl`, `resumeUrl`
     - `changedFiles` (raw porcelain kept for compatibility) + `changes` (human-friendly items: `{ path, title, category, status, isDraft, sizeBytes, isTracked }`)
     - `aheadCount`, `behindCount`, `unpushedCommits`, `lastCommit`, `recentCommits` (last 10)
     - `warnings` (pre-push public exposure checks: drafts, ≥50 MB, ≥100 MB, secret patterns)
     - `publicAcked`, `lastPushedAt`, `mergeInProgress`
     - `deployTargets`, `authStatus` (safe metadata only, never token)
   - `getGitDiffForFile(cwd, filePath)`: read-only `git diff` (or head preview for untracked text files), sanitized and capped at 300 lines; path-traversal guarded against `cwd`.
   - `discardUncommittedFile(cwd, filePath)`: safe discard — untracked files moved via `moveToTrash()`, tracked files backed up to `.trash/` first then `git checkout -- <file>`.
   - `checkLiveDeployStatus(owner, repo, customUrl)`: unauthenticated cached (60s) Actions latest run check for `deploy.yml` + optional HEAD/GET reachability probe (5s timeout). Never throws; returns `{ state: 'unknown', reason }` when offline/rate-limited.
2. **One shared push engine:**
   - Extend `pushChangesInCodespaces()` (or rename/wrap into `pushChanges()`) so **both** Codespaces and localhost get: shared mutex, `mergeInProgress` refusal, safe commit message default (auto-dated instead of `--allow-empty-message`), no silent `git branch -M`, `sanitizeGitOutput()`, `lastPushedAt` written to `.pomegranate/state.json`, and plain-language errors. Localhost simply passes the in-memory `GIT_CONFIG_*` extraHeader when a Device Flow token exists.
3. **One shared browser event & scroll target:**
   - All three UI entry points (`#pm-unsaved-git-banner`, `FileUploadTab` `Ctrl+G` modal, Deploy tab) listen to and emit `pomegranate:git-status-changed`.
   - Banner scrolls to `#deploy-publish-card` (visible on **both** Codespaces and localhost).
   - `FileUploadTab` keeps its `Ctrl+G` button & modal, emits `pomegranate:git-status-changed` on success, and displays plain-language `message` + `action` (plus a `"Resolve in Deploy tab"` link if 409 `needsSync`/`conflict`).

### API Endpoints Plan

| Action | Endpoint | Notes |
|---|---|---|
| **ADD** | `GET /api/git-diff?path=...` | Read-only sanitized diff for one uncommitted file (path-jailed to repo root, capped). |
| **ADD** | `POST /api/git-discard` | Requires `{ path, confirm: true }`; backs up to `.trash/` then restores tracked file or moves untracked file to `.trash/`. |
| **ADD** | `GET /api/check-site?target=...` | Cached 5s-timeout reachability check for GitHub Pages URL or saved external URL (strict `http:`/`https:` + public-host SSRF guard). |
| **EXTEND** | `GET /api/git-status` | Returns unified status payload from `src/lib/deploy-status.ts` (keeps all existing fields so nothing breaks). |
| **EXTEND** | `GET /api/codespaces-status` | Thin wrapper over `getUnifiedDeployStatus()` (keeps exact existing keys). |
| **EXTEND** | `GET /api/deploy-status` | Thin wrapper over `getUnifiedDeployStatus()` + cached `checkLiveDeployStatus()` (`pagesStatus` now actually populated!). |
| **FIX** | `POST /api/enable-pages` | Returns `pagesStatus` accurately on localhost; returns `{ manual: true, pagesSettingsUrl }` on Codespaces without frontend faking completion. |
| **FIX** | `POST /api/git-push` | Localhost path uses mutex, auto-dated commit message, stops silent `git branch -M`, updates `lastPushedAt`, uses `sanitizeGitOutput`. |
| **REMOVE** | `POST /api/save-deploy-target` | Dead unused endpoint (floating Save dock uses `/api/save-settings`). |
| **KEEP** | `/api/auth-status`, `/api/device-code`, `/api/device-poll`, `/api/disconnect-github`, `/api/ensure-fork`, `/api/acknowledge-public`, `/api/git-revert`, `/api/export-zip`, `/api/update-*` | All preserved (with clearer error when `DEFAULT_CLIENT_ID` is placeholder). |

### Files to Touch (Phase B — all dev-only or manifest/config)

- **New:** `src/lib/deploy-status.ts`, `tests/deploy-status.test.ts`
- **Modify:**
  - `astro.config.mjs` (wire unified helpers, add 3 endpoints, fix `enable-pages` & localhost `git-push`, remove dead `save-deploy-target`, fix `site` URL fallback on `isRootHost`)
  - `src/components/dashboard/SettingsTab.astro` (replace Deploy tab HTML + JS; fix `#github-auth-header-badge`, `#gh-pages-status-badge`, `#deploy-remote-repo`, remove hardcoded `glyph.sh` fallbacks, remove fake `PIPELINE: ACTIVE`)
  - `src/components/dashboard/CodespacesPublishPanel.astro` (either merge cleanly into a shared `DeployTab.astro` component or slim down to shared publish card + Codespaces sub-blocks)
  - `src/dashboard/settings.astro` (fix banner scroll target `#deploy-publish-card`)
  - `src/components/dashboard/FileUploadTab.astro` (emit `pomegranate:git-status-changed`, surface plain-language error / conflict link)
  - `src/lib/codespaces-git.ts` (fix `isForkRemote` / `UPSTREAM_REPO` handling per Q7, share `sanitizeGitOutput`)
  - `src/lib/github-device-flow.ts` (detect placeholder `DEFAULT_CLIENT_ID`, return clean `needsClientId` error instead of opaque 500)
  - `.github/workflows/deploy.yml` (pin `bun-version: '1.4.0'`)
  - `netlify.toml`, `vercel.json` (add `BUN_VERSION` / `installCommand` per Q3)
- **No changes to:** `design/DESIGN*.md`, `src/pages/**`, `Blogs/**`, `profile.json`, unrelated Settings tabs.

### Existing Failing Tests & Stale Theme Previews (verified by running `bun run test`)

Exact 5 pre-existing failures observed in `bun run test` on 2026-12-24:

1. `tests/settings-category-tabs-search.test.ts` — `consolidates Disconnect GitHub to a single button inside the Deploy tab`: fails because `<Button>` renders **both** `-tui` and `-std` sub-templates, so `data-action="disconnect-github"` appears twice. **Fix in Phase B:** assert 1 pair (1 `-tui` + 1 `-std`) or count unique button IDs/wrappers.
2. `tests/dashboard.test.ts` — `renders SettingsTab with all 6 required sections and all 8 active feature toggles`: asserts old string `'Connect GitHub (Device Flow)'`. **Fix in Phase B:** update assertions to match the approved new Deploy tab markup.
3. `tests/dashboard.test.ts` — `renders terminal query delete modal with [y] confirm and [n] decline options...`: **unrelated to Deploy** (modernized delete modal). Recommend fixing in its own small commit if approved (see Q8).
4. `tests/dock-and-sections-visibility.test.ts` — `renders TOC button and popover when tableOfContents is enabled, even with empty headings`: **unrelated to Deploy**. Recommend fixing separately or only if approved (see Q8).
5. `tests/theme-previews-stale.test.ts` — `token hashes in manifest match current theme-tokens.css (stale guard)`: **stale previews** (`bun run theme-previews`). Easy to regenerate in a dedicated chore commit in Phase B (see Q8).
6. *(Bonus observation)* `tests/codespaces-git.test.ts` — `(i) clean returning user with empty connect commit resets cleanly to origin/master` timed out at 63s on Windows during this run (likely git spawn overhead on Windows). Flag for inspection in Phase B test run.

Also update `tests/device-flow-deploy.test.ts:303` (which asserts `'Multi-Target Deployment (4 Targets)'`).

---

## 6. Risks, Unverified Items & Questions for the User (A5.6)

### Risks & Unverified Items
- **Unverified live in a real Codespace:** PTY fork creation, Actions run polling on a brand-new fork, Resume link flow.
- **Unverified live on Netlify / Vercel / Cloudflare:** Exact behavior of `bun.lock` (text format) on Netlify and Cloudflare build images, and whether `app.netlify.com/start/deploy` / `vercel.com/new/clone` clone a copy vs import an existing fork.
- **GitHub unauthenticated API rate limit:** Actions status polling is cached (60s) and fails gracefully to `"Status unavailable right now"`.
- **SSRF guard on `/api/check-site`:** Must strictly allow `http:`/`https:` and reject loopback/private/link-local IPs so it can never be abused as a local port probe.
- **Large build artifact:** `ort-wasm-simd-threaded-*.wasm` (14.8 MB) is copied into `dist/_astro/` — harmless on Git-linked builds, slow if direct upload were ever added.

### Questions for the User (please reply with answers or "accept defaults")

1. **Which hosting platforms should we show?**
   - *Recommended:* **GitHub Pages** as the primary default, plus **Netlify**, **Vercel**, and **Cloudflare Pages** as compact optional cards.
2. **Should we include token-based direct upload (Option 2) in v1?**
   - *Recommended:* **No.** Stick to Option 1 (deploy button + automatic updates on every `Push to GitHub`). Zero tokens stored for hosting platforms.
3. **Should we pin Bun `1.4.0` in `.github/workflows/deploy.yml`, `netlify.toml`, and add `installCommand` to `vercel.json`?**
   - *Recommended:* **Yes.** Keeps local, Codespaces, GitHub Actions, Netlify, and Vercel consistent.
4. **Should "Undo last push" (safe `git revert HEAD` commit) be inside Deploy → Advanced in v1?**
   - *Recommended:* **Yes.** The backend endpoint already exists; keep it tucked inside the collapsed Advanced fold so it doesn't clutter the main flow.
5. **Should we add a real "Discard this change" button for individual uncommitted files (backing up to `.trash/` first)?**
   - *Recommended:* **Yes**, with a confirmation dialog and automatic backup to `.trash/` so nothing is lost.
6. **Localhost GitHub Device Flow (`POST /api/device-code` returns 500 because `DEFAULT_CLIENT_ID` is a placeholder):** Do you have a real GitHub App Client ID you want to use, or should localhost clearly say `"Local push uses your computer's Git login"` when no `GITHUB_CLIENT_ID` env var is set?
   - *Recommended:* **Clear fallback message** when `GITHUB_CLIENT_ID` is unset (and keep Device Flow working whenever a real `GITHUB_CLIENT_ID` is provided).
7. **Repo name mismatch:** `UPSTREAM_REPO` in `codespaces-git.ts` is `'harishkannanjs/Pomegranate'`, while this repo's git remote is `'harishkannanjs/glyph.sh.git'`, causing `isFork: true` on the maintainer's own repo. Should we treat **both** `harishkannanjs/Pomegranate` and `harishkannanjs/glyph.sh` as upstream (maintainer repo)?
   - *Recommended:* **Yes** (or confirm whether you plan to rename the GitHub repo later).
8. **Scope of the 5 existing failing tests + stale theme previews:** Should Phase B fix (a) only the Deploy/Button tests (`settings-category-tabs-search`, Deploy assertions in `dashboard` & `device-flow-deploy`) + regenerate stale theme previews, OR also fix the 2 unrelated failures (delete modal & TOC test)?
   - *Recommended:* **(a)** Keep unrelated tests untouched in Phase B so the diff stays strictly scoped, and regenerate theme previews via `bun run theme-previews` only if desired.
9. **Wording preference:** Prefer **"Save & Push to GitHub"** / **"Your Live Site"** (plain friendly wording) over technical labels like `"Multi-Target Deployment"` / `"Pipeline"`?
   - *Recommended:* **Yes** — friendly plain language in both TUI and Standard modes.

---

## 7. Test Plan for Phase B (A5.7)

### Automated Tests (Vitest, temp git repo fixtures + mocked `fetch`)
- `tests/deploy-status.test.ts` (**new**):
  - Temp git repo with new/edited/deleted/draft posts, settings changes, and untracked files → verifies human titles, counts, `ahead`/`behind`, and last-10 commit history.
  - Pre-push safety check: flags `draft: true`, synthetic 50 MB / 100 MB warning check (mocked stat), `.env` / fake token patterns without echoing secrets.
  - `getGitDiffForFile`: blocks path traversal (`../`), caps output at 300 lines, redacts token patterns.
  - `discardUncommittedFile`: moves untracked file to `.trash/`, backs up tracked file to `.trash/` before `git checkout --`, never runs `git clean`.
  - `checkLiveDeployStatus`: mocked GitHub Actions API (queued / in_progress / success / failure / 403 rate-limit / network error) + cache TTL + SSRF rejection on `127.0.0.1`/`169.254.169.254` for `/api/check-site`.
  - `astro.config.mjs` `isRootHost` `site` resolution (ignores placeholder `username.github.io`, uses platform env URL when present).
- Updated existing tests:
  - `tests/settings-category-tabs-search.test.ts` (Button renders `-tui` + `-std` sub-templates)
  - `tests/dashboard.test.ts` (Deploy section assertions)
  - `tests/device-flow-deploy.test.ts` (updated strings + placeholder `DEFAULT_CLIENT_ID` graceful handling)
  - `tests/dashboard-security-boundary.test.ts` (add new Deploy strings/IDs to the `dist/` absence audit — 17+ patterns)
- Verification suite from a **clean worktree** of the committed branch:
  - `bun run test`, `bun run astro check`, `bun run lint`, `bun run format:check`, `bun run build:astro`, `bun run pagefind`, dist-absence audit, `design/DESIGN*.md` empty diff check, no hex literals check.
  - Visually verify TUI (`pomegranate`) + at least 2 Standard themes (e.g. `catppuccin`, `nord`) + keyboard navigation + mobile width.

### Manual Verification (User — after Phase B)
1. **Localhost:** Open `/settings` → Deploy; confirm no stuck `"Checking..."` badges; confirm unsaved post titles appear; inspect Diff and Discard (confirm backup in `.trash/`); click top banner `"Save to GitHub →"` and confirm it scrolls to the visible Publish card; test `File Upload → Ctrl+G` push updates Deploy tab live.
2. **Real GitHub Codespace:** Launch fresh Codespace → create/edit a post → click `Push to GitHub` → verify fork/align/push, Resume link, Setup Checklist links, and real Actions run status transitioning `Queued → Building → Live`.
3. **Platform imports (optional):** Click Netlify / Vercel / Cloudflare cards from a forked repo and confirm whether Netlify/Vercel clone vs import the existing fork, and whether `bun.lock` installs cleanly on each.

---

## Follow-up (Post-Phase B)

### Problem 1 — Wrong Repository Name After Repo Rename (`glyph.sh` → `Pomegranate`)

#### Live Verification (2026-12-24)
- `GET https://api.github.com/repos/harishkannanjs/glyph.sh` (unauthenticated, follows GitHub redirect) returned:
  - `full_name`: **`harishkannanjs/Pomegranate`**
  - `default_branch`: **`master`**
  - `has_pages`: **`true`**
  - `html_url`: **`https://github.com/harishkannanjs/Pomegranate`**
  - `is_template`: **`false`**, `private`: **`false`**
- Local `git remote -v` in this workspace currently reads `https://github.com/harishkannanjs/Pomegranate.git`, though older clones/forks can still point to `harishkannanjs/glyph.sh.git`.

#### Where Repository Names & URLs Were Derived
- `src/lib/codespaces-git.ts`: `UPSTREAM_REPO = 'harishkannanjs/Pomegranate'`, plus the hard-coded `UPSTREAM_REPOS` alias containing `'harishkannanjs/glyph.sh'`, `parseGitHubRemote()`, `isForkRemote()`, `buildGitHubRepoUrls()`.
- `src/lib/deploy-status.ts`: `getUnifiedDeployStatus()` parsed `remotes.origin` directly and built `owner`, `repo`, `repoUrl`, `actionsUrl`, `workflowUrl`, `pagesSettingsUrl`, `pagesUrl`, `syncForkUrl`, `resumeUrl`, `recentCommits[].url`, and `checkLiveDeployStatus()` from that raw remote without following GitHub renames.
- `astro.config.mjs`: `/api/enable-pages` and localhost `/api/git-push` parsed `origin` directly without canonical lookup.

#### Decision & Plan
1. **Add `resolveCanonicalGitHubRepo(owner, repo, options)`** in `src/lib/deploy-status.ts`:
   - Calls fixed-host `GET https://api.github.com/repos/{owner}/{repo}` (unauthenticated, 5s timeout, SSRF-safe: validates input segments and re-validates returned `full_name` through `parseGitHubRemote()`).
   - Caches on disk at gitignored `.pomegranate/repo-cache.json` with a **6-hour TTL**, keyed by the local `owner/repo`.
   - Falls back silently to the parsed local remote on offline, timeout, rate limit (403/429), 404, invalid JSON, or non-GitHub remotes.
   - Uses canonical `owner/repo` for **every** display label and derived URL (`repoUrl`, `actionsUrl`, `workflowUrl`, `pagesSettingsUrl`, `pagesUrl`, `syncForkUrl`, `resumeUrl`, `recentCommits[].url`, Actions polling, `/api/enable-pages`).
2. **Non-destructive rename hint:** When canonical `full_name` differs from local remote `owner/repo`, expose `repoRenamed`, `localRemoteSlug`, `canonicalRemoteUrl`, and `renameCommand` (`git remote set-url origin <canonical-url>`). Display a small plain-language hint + **Copy command** button under `Repository:` in `CodespacesPublishPanel.astro`. Never modify git config automatically.
3. **Remove the hard-coded `glyph.sh` alias (`UPSTREAM_REPOS`):** Once `resolveCanonicalGitHubRepo()` resolves renames dynamically for *any* repository (including forks whose upstream was renamed), hard-coding `'harishkannanjs/glyph.sh'` is redundant and leaves stale legacy branding. Passing the canonical slug into `isForkRemote()` handles all renames generically.

---

### Problem 2 — Duplicate "Advanced" Section (`Privacy & Advanced` vs Deploy's `Advanced` fold)

#### Decision Table (One Home Per Item)

| Item | Old place | New place | Reason |
|---|---|---|---|
| Visitor Data Explainer (`localStorage`, zero telemetry, `profile.json`) | Privacy & Advanced | **Privacy & Advanced** (stay) | Pure visitor privacy explanation. |
| Opt-in Cookie-Free Analytics toggle | Privacy & Advanced | **Privacy & Advanced** (stay) | Visitor privacy setting. |
| Footer Privacy Notice toggle | Privacy & Advanced | **Privacy & Advanced** (stay) | Visitor privacy notice. |
| Where data lives (`dist/` exclusion, `.pomegranate/`, no hosted backend) | Deploy → `Advanced` fold | **Privacy & Advanced** (merged into `Visitor Data Explainer`) | Author/local data storage belongs with privacy & data handling, not buried in Deploy. |
| **Undo last push** (`git reset --soft HEAD~1`, lossless + `ORIG_HEAD` restore) | **Both** Deploy → `Advanced` **and** Privacy & Advanced → `Data Tools & Recovery` | **Deploy → `More publishing tools` fold** (single home; searchable) | Undoes a pushed/local commit back to unsaved changes with zero data loss and one-click re-apply; eliminates the duplicate button. |
| **Export Site Archive (ZIP)** | **Both** Deploy → `Advanced` **and** Privacy & Advanced → `Data Tools & Recovery` | **Privacy & Advanced → `Data & Config Tools`** (single home; searchable) | Full-site backup/archive is a data tool, not hosting/deploy. |
| **Sync fork on GitHub ↗** | Deploy → `Advanced` fold | **Deploy → `More publishing tools` fold** (stay; searchable) | Fork syncing belongs with publishing. |
| **Custom domain help** (`CNAME` · DNS) | Deploy → `Advanced` fold | **Deploy → `More publishing tools` fold** (stay; searchable) | Domain/DNS configuration belongs with hosting/deploy. |
| BYOK API Integrations (Groq Whisper) | Privacy & Advanced | **Privacy & Advanced** (stay) | Audio transcription key, unrelated to Deploy. |
| Raw Configuration (`profile.json`) | Privacy & Advanced | **Privacy & Advanced** (stay) | Raw JSON editor, unrelated to Deploy. |
| Deploy fold title | `"Advanced"` | **`"More publishing tools"`** | Removes duplicate `"Advanced"` heading across tabs. |

