# Pomegranate Dashboard: File Upload Tab Architecture & Implementation Report

> **Target Audience:** Engineering & Feature Teams  
> **Scope:** `src/components/dashboard/FileUploadTab.astro` and its surrounding infrastructure  
> **Route Boundary:** Dev-Only Local Dashboard (`/settings` injected strictly in development mode)  
> **Status:** Production-Ready & Tested

---

## 1. Executive Summary & Architectural Position

The **File Upload Tab** is one of the two core control planes hosted inside Pomegranate's authoring dashboard at `http://localhost:4321/settings` (the other being the **Settings Tab**). It provides an author-first, distraction-free environment for creating, editing, converting, previewing, saving, and deploying technical blog writeups.

### Key Architectural Characteristics
1. **Dev-Only Route Boundary**: In accordance with the single-source repository architecture, the dashboard is **never** built into production assets (`dist/`). It is registered dynamically via Astro's `astro:config:setup` hook in `astro.config.mjs` (`devDashboardIntegration()`) exclusively when `command === 'dev'`.
2. **Two-Tier Ingestion & Conversion Pipeline (Phase 5)**:
   - **Tier 1 (Local On-Device)**: Real-time client & local server multi-format conversion for `.md`, `.mdx`, `.txt`, `.docx`, `.pdf` (digital layout + on-device OCR), `.csv`, `.json`, and raster images (`.png`, `.jpg`, `.webp`, `.bmp`, `.tiff`, `.gif`).
   - **Tier 2 (Client-Side Neural Audio Transcription)**: Direct browser-to-Groq API streaming (`whisper-large-v3`) for audio files (`.mp3`, `.wav`, `.m4a`, `.ogg`, `.flac`, `.aac`) with zero server-side credential leakage and explicit user consent prompts.
3. **Dual-Pane Split Editor & Live Site Preview Modal**:
   - Monospace writing pane equipped with line-number gutter, soft-wrap calculation, live YAML frontmatter validation, word count, read time, and formatting helpers.
   - Synchronized live HTML preview rendering with active theme CSS custom properties (`--read-accent`, `--read-border`, `--read-bg-base`, etc.).
   - Persistent split-ratio divider (`localStorage['pomegranate:editor-split-ratio']`) with drag-to-resize and keyboard adjustment.
4. **Interactive Football Pitch Dropzone**:
   - An HTML5 Canvas mini-game (`football-game.ts`) featuring a side-view stadium pitch (stands, crowd, floodlights, ad boards, mown turf stripes, penalty areas, corner flags, and two goals: left `IMPORT`, right `UPLOAD`), stick-figure player kinematics (run, jump, slide, tap ground pass, hold lofted kick, and six skill moves), and realistic ball physics where scoring in the right `UPLOAD` goal opens the OS file picker and scoring in the left `IMPORT` goal dispatches `football:import-goal`, alongside full drag-and-drop and keyboard navigation support.
5. **Git Synchronization Engine**:
   - In-dashboard Git client supporting branch inspection, automatic commit messaging, terminal preview, and pushing with in-memory GitHub Device Flow OAuth token authentication.

---

## 2. Component Hierarchy & Composition

```
src/dashboard/settings.astro (Container & Router)
 ├── TabBar.astro (id="settings" | id="file-upload")
 ├── #tab-content-settings (SettingsTab.astro)
 └── #tab-content-file-upload
      └── FileUploadTab.astro (2,582 lines)
           ├── Top Command Toolbar ($ pomegranate upload)
           ├── Notification & Progress Banner (#upload-alert-banner)
           ├── Football Pitch File Dropzone (#file-dropzone)
           │    └── Canvas Pitch (#pitch) -> football-game.ts
           ├── Live Blog Site Preview & Editor Modal (#live-preview-modal)
           │    ├── Modal Header Bar (Mode switchers & step actions)
           │    ├── Step 1: Workspace (#modal-workspace)
           │    │    ├── Editor Pane (#modal-editor-pane)
           │    │    │    ├── Formatting Bar ([data-fmt])
           │    │    │    ├── Line-Number Gutter (#editor-line-gutter)
           │    │    │    └── Raw Textarea (#raw-markdown-input)
           │    │    ├── Draggable Splitter Divider (#modal-split-divider)
           │    │    └── Preview Pane (#modal-preview-pane)
           │    │         └── Simulated Article Layout (#preview-scroll-container)
           │    └── Step 2: Article Metadata Screen (#modal-metadata-screen)
           │         ├── Track Selector (Standalone vs. Series)
           │         ├── Series Settings Box (#series-metadata-box)
           │         ├── Core Metadata Inputs (Title, Filename, Tags, Date, Desc, Draft)
           │         └── Dynamic Target Path Pill (#target-path-display)
           ├── Git Push Modal (#git-push-modal)
           └── Floating Toast Notification (#upload-toast-notification)
```

---

## 3. Detailed UI Sections & DOM Inventory

### 3.1 Top Command Toolbar
Located at lines 66–90 of `FileUploadTab.astro`:
- **Shell Wordmark**: `$ pomegranate upload` with a dynamic `[modified]` indicator pill (`#editor-dirty-indicator-bar`) that triggers when uncommitted text changes exist in the editor.
- **Action Buttons** (Styled via `src/components/chrome/Button.astro`):
  | Action Identifier | Label | Shortcut | Behavior |
  |---|---|---|---|
  | `data-action="new-draft"` | `New Draft` | `Ctrl+N` | Replaces current editor contents with a fresh boilerplate article and resets tracking attributes (`data-editing-relpath`, `data-editing-mtime`). |
  | `data-action="open-file"` | `Open file` | `Ctrl+O` | Triggers the native OS file picker (`#file-picker-input`). |
  | `data-action="preview-blog-site"` | `Preview blog site` | `Alt+P` | Opens `#live-preview-modal` in Step 1 (Preview mode). Has a glowing pulse animation (`preview-btn-glow`) when new files are loaded. |
  | `data-action="save-post"` | `Save post` | `Ctrl+S` | Validates, serializes frontmatter + body, and dispatches a POST to `/api/upload-blog`. |
  | `data-action="open-git-push-modal"` | `Push to github` | `Ctrl+G` | Opens `#git-push-modal` to stage, commit, and push changes to remote git origin. |

### 3.2 Notification / Progress & Status Banner
Located at lines 93–167:
- **Element ID**: `#upload-alert-banner`
- **Features**:
  - Multi-state alert container supporting informative (`text-read-accent`), warning (`text-amber-400`), error (`text-red-400`), and active progress modes.
  - **Live Progress Bar**: Shimmering track (`#upload-progress-bar`) active during multi-phase operations (saving, converting, OCR).
  - **Status & Timer**: Displays live elapsed ticker (`#upload-progress-elapsed`) and step phase messages (`#upload-progress-step`).
  - **Auto-Dismiss Published Link Box**: `#upload-success-link-box` renders on save completion with direct hyperlink to `/blog/<slug>`, relative file path, and a 15-second countdown timer (`#upload-success-countdown`).

### 3.3 Football Pitch File Dropzone (`#file-dropzone` & `football-game.ts`)
Located at lines 170–225:
- **Canvas Pitch**: `#pitch` rendered via `src/components/dashboard/football-game.ts`.
- **Environment & Goals**: Stands with crowd band and floodlight pylons, ad-board strip, mown-stripe turf with markings, corner flags, and two netted goals: **left goal = `IMPORT`** (dispatches `football:import-goal`), **right goal = `UPLOAD`** (opens `#file-picker-input`).
- **Controls** (only while `#file-dropzone` has focus; Alt/Ctrl/Meta combos never swallowed):
  | Input | Action |
  |---|---|
  | Left / Right | Run (turns player to face that direction immediately) |
  | Up | Jump (tap = hop, hold = full jump; apex clamped inside box) |
  | Down | Slide tackle along the grass (~1.9 body heights, ease-out) |
  | Space **tap** (< 0.18 s) | Ground pass: flat along the grass in facing direction |
  | Space **hold** | Wind-up with power bar; release kicks lofted ball (14° → 57°, speed 0.92W → 1.22W; auto-release at 1.3 s) |
  | **Shift + Up** | Aerial skill: rainbow flick (ball at feet), bicycle kick (ball in air ahead), otherwise trick flip |
  | **Shift + Right** | Step-over and burst to the right |
  | **Shift + Left** | Roulette (Marseille 360° turn) to the left |
  | **Shift + Down** | Cruyff turn (180° drag-back turn, not a slide) |
  | Enter | Open the file picker directly |
- **Touch Controls**: On `(pointer: coarse)` devices, `#football-pad` renders `>= 48px` on-screen Left, Right, Slide, Jump, and Kick (hold-to-loft) buttons under the pitch.
- **Native Drag-and-Drop**: Dragging OS files over `#file-dropzone` triggers standard `drop` and `dragover` listeners.
- **Theme Derivation**: All pitch, net, crowd, ball, and kit colors are derived dynamically by mixing active CSS tokens (`--read-text-secondary`, `--read-border-strong`, `--read-accent-fill`, `--read-bg-base`, `--read-bg-surface`) via a 1×1 canvas parser, re-derived on `theme-change` / `pomegranate:theme-change` / `theme-pack-change`.
- **Accessibility**: Includes live polite announcer (`#football-live-announcer`), readout (`#football-readout` with `[ Choose file ]` fallback button `#football-cont-btn`), and hidden screen-reader description (`#file-dropzone-description`). Respects `prefers-reduced-motion` (no confetti, net ripple, crowd bounce, ball fade, or idle bob).

### 3.4 Live Blog Site Preview & Editor Modal (`#live-preview-modal`)
Full-screen viewport modal overlay (`z-50`, `92vh`, `max-w-7xl`):

#### Step 1: Preview & Edit Workspace (`#modal-workspace`)
Contains `#modal-panes-container` housing two view panes and a resizable splitter:
1. **Editor Pane (`#modal-editor-pane`)**:
   - **Formatting Bar**: 8 quick markdown insertion buttons (`H1`, `H2`, `**B**`, `*I*`, `code`, `> quote`, `- list`, `[link]`).
   - **Frontmatter Validation Warning Badge (`#editor-fm-warning-badge`)**: Real-time syntax parser warning if frontmatter is missing, unclosed, or missing required keys (`title`, `pubDate`).
   - **Line-Number Gutter (`#editor-line-gutter`)**: Monospace line counter synced with `#raw-markdown-input`.
   - **Soft-Wrap Measurer (`#editor-line-measurer`)**: Hidden offscreen container calculating line wrapping heights to ensure gutter numbers align with wrapped textarea text.
   - **Scroll Lock Synchronizer**: Proportional scroll synchronization between raw input and preview scroll container.
2. **Draggable Splitter Divider (`#modal-split-divider`)**:
   - Draggable vertical separator bar with cursor `col-resize`.
   - Bounds: Clamped between 20% and 80% width.
   - Double-click resets to 50/50.
   - Keyboard accessible: Left/Right arrows resize by 5%; Enter/Home resets to 50/50.
   - Persists state in `localStorage['pomegranate:editor-split-ratio']`.
3. **Preview Pane (`#modal-preview-pane`)**:
   - Simulated authentic reader view using Pomegranate's typography and active theme.
   - Header with dynamic Breadcrumbs (`ROOT / Blogs / standalone` or `series/...`), Article Title (`#preview-modal-title-text`), Draft Badge (`#preview-modal-draft-badge`), Published Date, and Word Count.
   - Interactive Tools Bar Mockup: Audio status badge (`[Audio: Synthesizes on Save]`), `[Eye Comfort]`, and `[Magnifier]`.
   - Article prose container (`#preview-modal-body`) rendered via `renderMarkdownToHtml()`.

#### Step 2: Article Metadata Screen (`#modal-metadata-screen`)
Full-screen form replacing the workspace when clicking **Next >** (`data-action="modal-go-metadata"`):
- **Publishing Track Toggle**:
  - `Standalone` (`#track-standalone-btn`): Saves to `Blogs/standalone/<filename>`.
  - `Series Entry` (`#track-series-btn`): Saves to `Blogs/series/<seriesName>/<filename>`.
- **Series Configuration Box (`#series-metadata-box`)**:
  - Series Name (`#meta-series-name`) with HTML5 `<datalist>` auto-completion populated from existing folders on disk.
  - Episode Number (`#meta-series-part`, `seriesPart`).
  - Total Episodes in Series (`#meta-series-total`, `seriesTotal`).
- **Core Metadata Fields**:
  - Article Title (`#meta-title`).
  - Filename (`#meta-filename`, enforces `.md` or `.mdx`).
  - Tags (`#meta-tags`, comma-separated).
  - Publish Date (`#meta-date`, HTML5 date picker).
  - Brief Description (`#meta-desc`).
  - Draft Staging Checkbox (`#meta-draft`, sets `draft: true`).
- **Dynamic Path Display (`#target-path-display`)**: Live preview of the absolute repository path where the file will land.

### 3.5 Git Push Modal (`#git-push-modal`)
Located at lines 622–670:
- Allows the author to deploy changes to GitHub without leaving the browser.
- **Target Branch Selector (`#git-target-branch-select`)**: Populated dynamically from `/api/git-status` (defaults to active branch, `master`, or `main`).
- **Commit Message Input (`#git-commit-msg-inp`)**: Auto-generates `feat(blog): publish "<title>"`.
- **Command Preview (`#git-cmd-preview-box`)**: Visual terminal preview of `git add -A && git commit -m "..." && git push origin <branch>`.
- **Status Log Output (`#git-push-status-log`)**: Streams output from the dev server git executor.

---

## 4. Multi-Format Ingestion & Conversion Pipeline (Phase 5)

When a file is dropped or selected, it routes through `convertToMarkdown(file: File)` (lines 720–852):

```mermaid
flowchart TD
    A["File Dropped / Selected"] --> B{"Extension Check"}
    B -->|".md / .mdx / .txt"| C["Fast-Path: Local Text Passthrough"]
    B -->|".mp3 / .wav / .m4a / .ogg / .flac / .aac"| D["Tier 2: Cloud Neural Audio (Groq Whisper)"]
    B -->|".docx / .pdf / .png / .jpg / .html / .csv / .json"| E["Tier 1: On-Device Server (/api/convert-file)"]
    
    D --> D1["Check localStorage Groq Key"]
    D1 --> D2["Explicit User Consent Prompt"]
    D2 --> D3["Direct Client Fetch to api.groq.com"]
    D3 --> D4["Format Transcription into Markdown"]
    
    E --> E1["Convert Buffer to Base64"]
    E1 --> E2["POST /api/convert-file"]
    E2 --> E3["src/lib/conversion/converter.ts"]
    
    C --> F["Populate raw-markdown-input & Update Live Preview"]
    D4 --> F
    E3 --> F
```

### 4.1 Fast-Path Passthrough
Files ending in `.md`, `.mdx`, `.markdown`, or `.txt` bypass any conversion processing and are ingested immediately using native `file.text()`.

### 4.2 Tier 1: On-Device Server Conversion (`/api/convert-file`)
Binary files are read into base64 and dispatched to `/api/convert-file` (handled by `src/lib/conversion/converter.ts`):
- **DOCX**: Converted to HTML via `mammoth`, then converted to Markdown via `turndown`.
- **PDF**:
  - Digital PDFs: Formatted using `pdf-parse` with layout preservation (`formatDigitalPdfText`).
  - Scanned / Image-Only PDFs: If extractable digital characters < 50, automatically invokes `tesseract.js` on embedded page images to reconstruct layout.
- **Images (OCR & DLA)**: `.png`, `.jpg`, `.jpeg`, `.webp`, `.bmp`, `.tiff`, `.gif` are processed by `tesseract.js` using `.tesseract-cache`. Document Layout Analysis TSV output reconstructs headings, paragraphs, and lists (`reconstructMarkdownFromTsv`).
- **CSV**: Converted into GitHub-Flavored Markdown (GFM) tables using `papaparse`, with pipe (`\|`) and newline (`<br/>`) escaping.
- **JSON**: If an array of uniform objects, converts to a GFM table; otherwise formats into a syntax-highlighted ````json`` fenced code block.
- **HTML**: Cleaned and converted using `turndown`.

### 4.3 Tier 2: Cloud Neural Audio Transcription (Groq Whisper)
- **Zero Server Key Leakage**: The audio file and API key **never** touch the local server process. The browser streams directly to `https://api.groq.com/openai/v1/audio/transcriptions`.
- **Model**: `whisper-large-v3` with `response_format: verbose_json`.
- **Consent Gate**: Displays explicit browser confirmation dialog before any audio leaves the machine.
- **Key Resolution**: Looks up `localStorage['pomegranate_groq_api_key']` (migrates legacy `blogly_groq_api_key` if present). If missing, prompts the author with an automatic navigation trigger directly to the Settings Tab.

---

## 5. Backend Server APIs (`astro.config.mjs`)

All endpoints are registered within the `profileDevMiddleware()` Vite plugin in `astro.config.mjs`:

| Endpoint | Method | Purpose & Implementation Details |
|---|---|---|
| `/api/upload-blog` | `POST` | Core blog writer. Validates filename and extension (`.md`/`.mdx`), prevents path traversal outside `Blogs/`, checks series episode uniqueness, parses/updates YAML frontmatter, synchronizes `seriesTotal` across sibling episodes, performs atomic file write via `atomicWriteFile`, invalidates Vite module graph and Astro Content Layer cache, and emits `pomegranate:posts-changed` WebSocket event. |
| `/api/convert-file` | `POST` | Receives base64-encoded files up to 50MB. Loads `src/lib/conversion/converter.ts` via Vite's `ssrLoadModule` to perform DOCX/PDF/OCR/CSV/JSON transformation. |
| `/api/get-blog` | `GET` | Fetches raw markdown content, YAML frontmatter, and file `mtime` for any post in `Blogs/` to populate the editor for post revisions. |
| `/api/series-info` | `GET` | Aggregates all series folders in `Blogs/series/`, returning existing episodes, max part count, and total counts. |
| `/api/git-status` | `GET` | Returns active branch, list of local/remote branches, modified files, unpushed commit count, and working tree cleanliness. |
| `/api/git-push` | `POST` | Executes `git add -A`, commits with specified message, and pushes to origin. Authenticates transparently using stored GitHub Device Flow OAuth tokens via Git environment variable `http.extraHeader` (never writing tokens to disk or process tables). |
| `/api/auth-status` | `GET` | Checks GitHub Device Flow authentication state. |
| `/api/device-code` | `POST` | Initiates GitHub OAuth Device Authorization Flow. |
| `/api/device-poll` | `POST` | Polls GitHub for token completion. |

---

## 6. Cross-Component & Tab Linkages

### 6.1 Linkage with Settings Tab (`SettingsTab.astro`)
1. **Post Management Editing**:
   - In `SettingsTab.astro`, each article rendered in the **Post Management** list includes an **Edit** button (`[data-edit-post="Blogs/..."]`).
   - Clicking Edit fetches `/api/get-blog`, switches active tabs via `window.switchDashboardTab('file-upload')`, populates `#raw-markdown-input`, sets optimistic concurrency attributes (`data-editing-relpath`, `data-editing-mtime`), updates all metadata inputs, and applies the pulsing accent glow (`preview-btn-glow`) to **Preview blog site**.
2. **Post List Synchronization**:
   - When a post is saved in `FileUploadTab.astro`, it dispatches:
     ```javascript
     window.dispatchEvent(new CustomEvent('pomegranate:blog-updated', { detail: { filePath: result.filePath } }));
     ```
   - `SettingsTab.astro` listens for `pomegranate:blog-updated` to automatically refresh its post inventories, metrics, and trash lists.
3. **Groq API Key Sharing**:
   - `SettingsTab.astro` hosts the user-facing Groq API Key input field (`localStorage['pomegranate_groq_api_key']`), which `FileUploadTab.astro` reads for Tier 2 audio transcription.

### 6.2 Linkage with Astro Content Engine & Reader Routes
- Files saved by the upload tab land in `Blogs/standalone/` or `Blogs/series/<series>/`.
- The custom loader `src/lib/blog-loader.ts` monitors these directories.
- Route cache invalidation in `/api/upload-blog` triggers Astro's Content Layer sync, allowing newly saved articles to immediately resolve at `/blog/<slug>` without requiring a dev server restart.

---

## 7. Client-Side State & Storage Contracts

| Storage / State Key | Type | Responsibility |
|---|---|---|
| `pomegranate_active_tab` | `localStorage` | Remembers whether the user was viewing `settings` or `file-upload` across reloads. |
| `pomegranate:editor-split-ratio` | `localStorage` | Stores the fractional width percentage (20%–80%) of the split editor pane. |
| `pomegranate_groq_api_key` | `localStorage` | User-provided Groq API token for Whisper audio transcription. |
| `data-editing-relpath` | DOM Attribute | Placed on `#raw-markdown-input` when editing an existing post; used to handle renames and remove former files. |
| `data-editing-mtime` | DOM Attribute | Stores timestamp of post when loaded to prevent overwriting external concurrent edits (HTTP 409 Conflict). |
| `pomegranate:posts-changed` | WebSocket Event | Sent by dev server to hot-reload routes and update post indexes. |

---

## 8. Extensibility Analysis: Adding New Features to File Upload

When extending the File Upload Tab, consider the following structural insertion points:

### 8.1 Adding New Toolbar Controls or Action Buttons
- Add buttons to the Top Command Toolbar (`lines 73–89`) using `<Button variant="secondary" data-action="your-action" shortcut="Ctrl+Y">`.
- Wire corresponding handlers into the delegated click listener at `lines 2234–2470`.

### 8.2 Adding Features to the Workspace / Split Editor (Step 1)
- **Formatting Tools**: Add buttons with `data-fmt="custom"` in the editor subheader (`lines 314–322`) and handle string manipulation in the `[data-fmt]` listener (`lines 2107–2133`).
- **Panels & Overlays**: The `#modal-workspace` container uses flexbox. New secondary panes (e.g., diff viewer, outline inspector, AI assistant) can be mounted adjacent to `#modal-editor-pane` or `#modal-preview-pane`.

### 8.3 Extending Article Metadata (Step 2)
- Form fields in `#modal-metadata-screen` (`lines 461–618`) are mirrored to frontmatter via `syncMetadataInputsToEditor()` (`lines 2007–2031`) and `syncEditorToMetadataInputs()` (`lines 2033–2057`).
- When adding a new metadata property (e.g., `canonicalUrl`, `coverImage`, `readingLevel`):
  1. Add the input markup to `#modal-metadata-screen`.
  2. Include it in `syncMetadataInputsToEditor()` and `syncEditorToMetadataInputs()`.
  3. Include it in the `/api/upload-blog` request payload in `lines 2321–2334`.
  4. Ensure `validatePostFrontmatter` in `src/lib/posts/` and the Zod schema in `src/content.config.ts` accept the field.

### 8.4 Adding New Conversion Formats
- Extend `convertToMarkdown` in `FileUploadTab.astro` (`lines 720–852`).
- Add format handlers in `src/lib/conversion/converter.ts` and dispatch accordingly from `/api/convert-file`.

### 8.5 Testing & Validation Gates
- Existing tests to run when modifying this component:
  - `bun run test tests/file-upload-restructure.test.ts`
  - `bun run test tests/conversion.test.ts`
  - `bun run test tests/football-game.test.ts`
  - `bun run astro check`
