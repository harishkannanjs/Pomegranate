# Findings & Design: Pause Live Site Gate + Guided Hosting Removal

> **Date:** 2026-12-24 (updated 2026-12-25) · **Branch:** `feat/codespaces-launch`
> **Status:** The **Pause live site** gate (Section 2) was **removed on 2026-12-25** (`e74b62e`, `8176f81`). The Netlify copy-repo fix and guided removal/unpublish popups (Section 3) remain **active**.
> **Scope:** Historical record of the removed build-gate pause/resume design; active Netlify copy-repo fix; active guided removal/unpublish popups backed by official docs.

---

## Verified Live Fact: Netlify Copy Repository

- **Observed live:** Clicking Netlify's `https://app.netlify.com/start/deploy?repository=...` URL created a **COPY** repository (`harishkannanjs/Pomegranate-9b804`) and linked the Netlify site to that copy — NOT to `harishkannanjs/Pomegranate`.
- **Consequence:** Pushing to the real repo does not update that Netlify site (and pausing in the real repo's `profile.json` would never reach it).
- **Fix:**
  1. Make **Netlify's default CTA** link to **`https://app.netlify.com/start`** ("Import an existing project") so users connect their **real existing repository/fork**.
  2. Warn clearly on the Netlify tile that Netlify's template button (`start/deploy`) creates a duplicate copy repo (e.g. `Pomegranate-9b804`).
  3. Surface the real detected repo name (`owner/repo`) and branch in the branch/repo mismatch hint whenever a pause or resume stays pending after a push.

---

## Section 2 — Pause Gate Analysis (Archived — Removed 2026-12-25)

> **Archived:** The `Pause live site` toggles, confirmation modal, `scripts/deploy-gate.mjs`, `tests/deploy-gate.test.ts`, `deployPaused` / `deployPausedNotes` config keys, pause-meta detection in `/api/check-site`, and workflow gate steps were removed in commits `e74b62e` and `8176f81`.
> **Current code behavior:**
> - `package.json` `"build"` runs `astro check && astro build && pagefind --site dist` directly.
> - `.github/workflows/deploy.yml` runs `astro check`, `build:astro`, and `pagefind` directly; `.github/workflows/ci.yml` has no `DEPLOY_GATE_DISABLE` env var.
> - `/api/check-site` keeps `GET` + `_pm_check` cache-busting, manual redirect cap (3 hops) with per-hop SSRF checks, `Cache-Control: no-cache, no-store`, `Pragma: no-cache`, 15s cache TTL, and CDN cache metadata (`cacheAgeSeconds`, `cacheStatus`).
> - Historical analysis below is retained for context only.

### 2A. Zero Behavior Change When NOT Paused
- **Finding:** Previously `package.json` `"build"` ran `astro check && astro build && pagefind --site dist`.
- **Decision:** `scripts/deploy-gate.mjs` resolves real local binaries from `node_modules/.bin/` (handles Windows `.cmd`/direct JS entry via `process.execPath` when running JS CLIs, or `node_modules/.bin/<tool>.cmd` with `shell: false` where supported; actually `spawnSync` on Windows requires `shell: false` with `.exe`/`.cmd` or invoking `node <script>` directly — resolving `astro/astro.js` and `pagefind` cleanly via `node` avoids shell string concatenation completely!). Streams stdio (`stdio: 'inherit'`), preserves `process.env`, runs exact same order (`astro check` → `astro build` → `pagefind --site dist`), and exits with the exact child exit code.
- **Proof required:** Run old command vs gate (not paused) in a clean worktree and diff sorted `dist/` file lists (ignoring content hashes/timestamps) + exit codes.

### 2B. Build Entrypoint Audit (Every Platform Routed Through Gate?)

| File / Platform | Current build command | Routes through `scripts/deploy-gate.mjs`? | Action |
|---|---|---|---|
| `package.json` `"build"` | `astro check && astro build && pagefind --site dist` | **Will be** `node scripts/deploy-gate.mjs` | Update |
| `netlify.toml` | `command = "bun run build"` | **Yes** (calls `package.json` `"build"`) | No change needed |
| `vercel.json` | `"buildCommand": "bun run build"` | **Yes** (calls `package.json` `"build"`) | No change needed |
| `wrangler.toml` | No build command field (uses Cloudflare Pages UI setting) | **Yes**, provided UI uses `bun install && bun run build` | Document clearly on Cloudflare tile |
| `.github/workflows/deploy.yml` | Calls `bun run astro check`, `bun run build:astro`, `bun run pagefind` **separately** | **NO — bypassed gate!** | Update to call `node scripts/deploy-gate.mjs --check-only --target=github` first; if `paused=true`, run `--write-paused --target=github` and skip `astro check`/`build:astro`/`pagefind`, then still run `upload-pages-artifact` + `deploy-pages` |
| `.github/workflows/ci.yml` | Calls `bun run build` (no `GITHUB_ACTIONS` pause intended during PR CI checks!) | **Note:** `ci.yml` runs on `GITHUB_ACTIONS=true`! If `github` is paused in `profile.json`, `ci.yml`'s `bun run build` would emit the paused `dist/` (which still passes `dist` absence audit since dashboard is absent, though it skips Astro build check). | Pass `DEPLOY_GATE_DISABLE=true` on `ci.yml`'s build step (or use explicit `--target` / env check) so PR CI **always** tests the real Astro build! **Great catch!** |
| Cloudflare tile copy command | `bun install && bun run build` | **Yes** | Keep |

### 2C. Branch & Repository Mismatch Detection
- Canonical `defaultBranch` is already returned by `resolveCanonicalGitHubRepo()` from the public GitHub API! Expose it in `UnifiedDeployStatus`.
- If current `branch` differs from `defaultBranch` (or `main`/`master`): show plain-language hint *"You are on branch `<branch>`; `<host>` deploys from `<defaultBranch>`. Pause applies after this reaches `<defaultBranch>`."*
- After a successful push while a host is `Pause pending` or `Resume pending`: poll `/api/check-site?url=...&refresh=true` every **20s** for up to **5 minutes** (15 tries), then stop and show: *"The live site did not change. Your `<host>` site may be connected to a different repository or branch (this repo is `<owner/repo>`, branch `<branch>`). Open `<host>` → Site settings → Build & deploy and check the connected repository and branch."* with a direct link.

### 2D. `/api/check-site` Pause Detection & SSRF Safety
- Switch `checkSiteReachable()` to `GET` with cache-busting query param (`?_pm_check=<timestamp>`), manual redirect following (max **3 hops**), **re-running `isSafePublicHttpUrl()` on every redirect `Location`**, 5s timeout, response body **capped at 64 KB** (reads stream incrementally and cancels).
- Detect `<meta name="pomegranate-state" content="paused">` (case-insensitive safe regex) → returns `{ reachable: true, paused: true, status, checkedAt, reason }`.
- Cache TTL reduced to 15s (or bypassed on `refresh=true`) so polling sees CDN flips cleanly; UI copy mentions *"can take a few minutes (CDN cache)"*.

### 2E. Paused Maintenance Page
- Zero JS, zero hex literals, zero external requests, zero links, zero base-path assumptions.
- Uses CSS system colors (`color-scheme: light dark`, `Canvas`, `CanvasText`, `GrayText`) and project monospace font stack.
- `<meta name="robots" content="noindex, nofollow">` and `<meta name="pomegranate-state" content="paused">`.
- Writes identical `dist/index.html` and `dist/404.html`, plus `dist/robots.txt` (`User-agent: *\nDisallow: /`), plus `dist/_redirects` (`/* /index.html 200`) for Netlify & Cloudflare Pages.
- Optional per-host plain-text note (max 140 chars, newlines stripped, strictly HTML-escaped).

### 2F–2H. Fail-Open, Consent Dialog & GitHub Pages
- Corrupt/missing `profile.json`, non-boolean values, or unknown host keys → log warning and run the **normal build**.
- Local builds without CI env vars and without `--target=<host>` → **always normal build**.
- Pause confirmation dialog explains: takes effect after Push, sitemap/RSS removed while paused (search engines may drop pages if paused long), domain stays up returning HTTP 200 with a paused screen, and how to resume.
- Toggling Pause writes `profile.json` only (never auto-commits/pushes); shows inline **`Push to apply`** button wired to the shared push engine (`#cs-push-btn`).
- GitHub Pages: `deploy.yml` still runs `upload-pages-artifact` + `deploy-pages` on paused `dist/`. When `liveDeploy.state === 'not_run'`, UI warns that Actions may be disabled on the fork.

---

## Section 3 — Official Removal / Unpublish Docs Research (Verified 2026-12-24)

| Platform | Official Doc Domain / URL (verified 2026-12-24) | Exact Menu Path & Button Names | Limits / Gotchas | Reliable Deep Link | What Is NOT Deleted |
|---|---|---|---|---|---|
| **GitHub Pages** | `https://docs.github.com/en/pages/getting-started-with-github-pages/unpublishing-a-github-pages-site` | **Unpublish (temporary):** Repo → **Settings** → **Pages** → next to *"Your site is live at..."*, click **`...`** → **Unpublish site**. **Disable source:** **Build and deployment** → **Source** → **Deploy from a branch** → branch **None** → **Save**. *(Also note: disable `.github/workflows/deploy.yml` in **Actions** so future pushes don't republish.)* | `Unpublish site` can be re-enabled by the next workflow run/push. | `https://github.com/<owner>/<repo>/settings/pages` (canonical owner/repo) | Your GitHub repository, code, and writing stay intact. |
| **Netlify** | `https://docs.netlify.com/manage/projects/manage-project-overview/` *(search verified: Project/Site configuration → Danger zone)* | Log in at `app.netlify.com` → select site → **Project configuration** *(or **Site configuration** / **Site settings** in older UI)* → **Danger zone** → **Delete this site** (or **Disable project** to pause without deleting) → type site name to confirm. | Copy-repo trap: Netlify's `start/deploy` creates a copy repo (e.g. `Pomegranate-9b804`). Custom domains/DNS records stay until cleaned up. | If saved URL is `https://<name>.netlify.app`: `https://app.netlify.com/sites/<name>`; otherwise `https://app.netlify.com/sites` *(never guess team slug)*. | Your real GitHub repository stays intact. Optional copy repo created by `start/deploy` stays in GitHub unless deleted separately. |
| **Vercel** | `https://vercel.com/docs/projects/manage-projects` *(deleting a project: Settings → General → Delete Project)* | Log in at `vercel.com/dashboard` → select project → **Settings** → **General** → **Delete Project** → confirm by typing project name. | **No undo.** Custom domain DNS records must be cleaned up separately. | `https://vercel.com/dashboard` *(never guess team slug)*. | Your GitHub repository and writing stay intact. Any copy repo from `new/clone` remains unless deleted separately. |
| **Cloudflare Pages** | `https://developers.cloudflare.com/pages/configuration/project-settings/` *(Delete project under Workers & Pages → Settings → General)* | Log in at `dash.cloudflare.com` → **Workers & Pages** → select project → **Settings** → **General** → **Delete project** → confirm. | **100-deployment limit (error `8000076`):** Projects with >100 deployments may refuse deletion until older deployments are pruned under **Deployments** (or via API / `wrangler pages project delete`). | `https://dash.cloudflare.com/` *(never guess account ID)*. | Your GitHub repository and writing stay intact. |

> **Allowlist enforced in code:** `https://` only, host strictly in `['github.com', 'app.netlify.com', 'vercel.com', 'dash.cloudflare.com']`.
> **No invented steps:** Older/newer Netlify UI naming ("Project configuration" vs "Site settings") is noted transparently from official docs search.
