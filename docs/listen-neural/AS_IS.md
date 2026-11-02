# AS_IS Audit: Pomegranate "Listen" Feature & Audio Pipeline

**Document Status**: Phase 0 Audit Complete  
**Date**: 2026-11-02  
**Target Milestone**: Replace Piper Build-Time Pipeline with On-Device Neural TTS Engine  

---

## 1. Piper Footprint (Complete Inventory for Section 12 Removal)

### A. Dependencies & Binaries
- **Local Tools**:
  - `tools/piper/` (38 MB total on disk):
    - `tools/piper/piper.exe` (Windows executable)
    - `tools/piper/piper` (Linux/macOS executable fallback)
    - `tools/piper/espeak-ng-data/` (phonemization tables, voice definitions — GPL-licensed component)
- **Node Dependencies** (`package.json`):
  - `@breezystack/lamejs`: `^1.2.7` (used in `src/lib/audio/encoder.ts` for pure-JS WAV-to-MP3 encoding, LGPL-3.0 license)
- **Runtime Discovery**:
  - `src/lib/audio/piper.ts`: `findPiperCommand()` discovers `tools/piper/piper.exe`, system `piper` on PATH, or `python -m piper`.

### B. Voice Model Files & Download Logic
- **Model Directory**: `src/lib/audio/models/` (61 MB total on disk):
  - `en_US-ljspeech-medium.onnx` (61 MB neural voice weights)
  - `en_US-ljspeech-medium.onnx.json` (model architecture, sample rate 22050Hz, quality medium)
  - `MODEL_CARD` (documentation of LJ Speech public domain dataset and medium voice training)
- **Download Automation**:
  - `src/lib/audio/piper.ts`: `downloadVoiceModelIfNeeded()` fetches from `https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ljspeech/medium/`.

### C. Scripts in `package.json`
- Line 8: `"build": "bun run build:audio && astro check && astro build && pagefind --site dist"`
- Line 9: `"build:audio": "bun run src/lib/audio/cli.ts"`
- Line 10: `"build:astro": "bun run build:audio && astro build"`

### D. Audio Pipeline Modules (`src/lib/audio/`)
- `src/lib/audio/cli.ts`: Batch CLI invocation script (`bun run build:audio`) iterating over posts.
- `src/lib/audio/pipeline.ts`: Pipeline coordinator, metadata manager (`getAudioMetadata`, `getAudioTimings`), content hash gatekeeper (`generateAudioForPost`).
- `src/lib/audio/piper.ts`: Piper process launcher (`synthesizeSpeechWithPiper`, `synthesizeBlocksWithPiper`).
- `src/lib/audio/encoder.ts`: WAV header parser, MP3 encoder (`encodeWavToMp3`), silence combiner (`combineWavsAndEncodeMp3`), energy analyzer (`analyzeWavSpeechTiming`).
- `src/lib/audio/prose.ts`: Markdown prose stripper, KaTeX/code remover, SHA-256 prose hasher.
- `src/lib/audio/tokenizer.ts`: Spoken text normalizer and contiguous word unit tokenizer.
- `src/lib/audio/types.ts`: Pipeline type interfaces (`AudioManifest`, `AudioMetadata`, `AudioTimingData`, `WordTimingUnit`).
- `src/lib/audio/rehype-word-sync.ts`: Build-time Rehype plugin wrapping prose words into `<span data-u="N" class="speech-word">`.

### E. Astro Integrations & Server Hooks (`astro.config.mjs`)
- Line 7: `import { rehypeWordSync } from './src/lib/audio/rehype-word-sync.ts';`
- Line 16: `import { generateAudioForPost, getAudioManifest, saveAudioManifest } from './src/lib/audio/pipeline.ts';`
- Lines 942–958: Old audio file cleanup on post rename.
- Lines 996–1013: Post upload handler calling `generateAudioForPost(postSlug, finalContent)`.
- Lines 1029–1030: Upload response payload returning `audioGenerated` and `hasSubtitles`.
- Lines 1349, 1390: Trash management payload tracking `hasAudio`.
- Line 2303: Rehype plugin registration in Astro MDX config: `rehypePlugins: [rehypeKatex, rehypeWordSync]`.
- Line 2348: Rehype plugin registration in Astro Markdown config: `rehypePlugins: [rehypeKatex, rehypeWordSync]`.

### F. Dashboard UI & Hooks
- `src/components/dashboard/FileUploadTab.astro`:
  - Lines 50, 137, 851, 899, 903, 1324, 1375, 1508: Progress banner text ("Synthesizing Piper neural audio...", "Saving post locally and generating Piper neural audio...").
- `src/components/dashboard/SettingsTab.astro`:
  - Lines 322–326: Feature toggle "Listen (Audio Reader)" with description "Narrates blog article content with pre-generated Piper neural audio."
  - Lines 462, 1005, 1117, 2021, 2263, 2456: Trash buffer notices regarding `.mp3`, `.json` timing file removal.
- `src/components/dashboard/OnboardingWizard.astro`:
  - Lines 243, 512: `feature_audioReader` toggle during initial onboarding wizard.

### G. Content Schema & Post Management
- `src/lib/posts/types.ts`: Line 41: `hasAudio: boolean;`.
- `src/lib/posts/schema.ts`: `postFrontmatterSchema` currently does not enforce audio fields. It must tolerate legacy frontmatter fields (`audio`, `audioUrl`, `duration`, `hash`, `subtitles`).

### H. Generated Artifacts & Storage
- `public/audio/` (5.6 MB total on disk):
  - `manifest.json`: JSON dictionary mapping slug to audio metadata.
  - Subdirectories: `standalone/` and `series/` containing `.mp3`, `.vtt`, `.timings.json`, and `.json`.
- `dist/audio/` (5.6 MB total in build output): Copied into production build output.

### I. Git & CI Footprint
- `.gitignore`:
  - Line 35: `tools/`
  - Line 36: `src/lib/audio/models/*.onnx`
- `.github/workflows/ci.yml`:
  - Line 41: `run: bun run build` (invokes `build:audio`).
- `.github/workflows/deploy.yml`:
  - Line 44: `run: bun run build:astro` (invokes `build:audio`).

### J. Documentation & License Notices
- `README.md`, `guardrails/SPEC.md`, `guardrails/ROADMAP.md`, `guardrails/TASKS.md`, `AGENTS.md`: Multiple references to "Piper neural audio", build-time MP3 narration, and Piper voice models.
- `THIRD_PARTY_LICENSES.md`:
  - Section 1: Piper Text-to-Speech Engine (MIT)
  - Section 2: LJ Speech (`en_US-ljspeech-medium`) (Public Domain)
  - Section 3: MP3 Audio Encoder (`@breezystack/lamejs`) (LGPL-3.0)
- Reference Prompts (recorded per prompt specification):
  - `PROMPT_LISTEN_TTS_PIPER_REWRITE.md`: *not found in repository*
  - `PROMPT_LISTEN_SYNCED_SUBTITLES.md`: *not found in repository*
  - `PROMPT_HOME_RESTRUCTURE_INPLACE_READER.md`: *not found in repository*
  - `PROMPT_SINGLE_SOURCE_OF_TRUTH_POSTS.md`: *not found in repository*
  - `PROMPT_LOCAL_ONLY_SECURITY_FIX.md`: *not found in repository*
  - `PROMPT_HOME_TOGGLES_AND_SETTINGS_LOCALONLY.md`: *not found in repository*

### K. Existing Audio Tests
- `tests/audio-pipeline.test.ts` (14 tests covering pipeline, hashing, WAV parsing, MP3 encoding, Piper discovery).
- `tests/audio-reader-component.test.ts` (12 tests covering AudioReader rendering, timing scripts, HUD controls).
- `tests/audio-tokenizer.test.ts` (10 tests covering contiguous tokenization and normalizer).
- `tests/rehype-word-sync.test.ts` (8 tests covering `<span data-u>` wrapping and exclusions).
- `tests/dashboard.test.ts` (checks save post flow toast mentioning audio generation).

---

## 2. Listen UI & Player Architecture

### A. Components
- `src/components/AudioReader.astro`:
  - 1994 lines containing template HUD player and inline client script (`data-astro-rerun`).
  - Controls: Main Play/Pause button, seek slider (`#audio-reader-seek-bar`), time display (`#audio-reader-time-display`), speed button cycling [1.0x, 1.25x, 1.5x, 2.0x, 0.75x], stop button, mobile bottom dock (`#mobile-audio-dock`).
  - Relies on pre-generated `<audio id="audio-player-element" src="...">` and serialized JSON scripts (`#audio-timing-data`, `#audio-timings-units`, `#audio-timings-lines`).
- `src/components/two-pane/BottomReaderToolbar.astro`:
  - Mounts `<AudioReader postSlug={...} />` inside `#toolbar-audio-reader`.
- `src/components/two-pane/TwoPaneController.astro`:
  - `preloadAudio(slug)`: Preloads MP3 and `.timings.json` over HTTP on card hover.
  - `cleanupPriorAudio()`: Pauses and resets `#audio-player-element` during in-place routing.

### B. Settings Toggles & Storage Keys
- Feature flag: `siteConfig.features.audioReader` (`profile.json` -> `src/site.config.ts`).
- Dashboard setting: Toggle `#feature-audioReader` in `SettingsTab.astro`.
- Highlighter storage key: `pomegranate:highlights:<postSlug>` in `localStorage`.
- MediaSession API: Not implemented in current AudioReader.

---

## 3. Subtitle & Highlight Engine

### A. Current Implementation
1. **Build Time**: `rehypeWordSync` wraps readable text in `<span data-u="N" class="speech-word">`.
2. **Runtime Data**: Injected JSON arrays (`timingsUnits` with `startMs`, `endMs`, `text`).
3. **Synchronization Loop**:
   - `requestAnimationFrame` loop in `AudioReader.astro` polls `audio.currentTime`.
   - `findActiveUnitIndex(curMs, unitsList)` executes binary search over `startMs`/`endMs`.
   - Hold mechanism keeps active highlight for up to +800ms during speech pauses.
   - Active classes applied: `.speech-word-active` on the word span, `.speech-active-block` on the containing block element.
   - Auto-follow calls `scrollIntoView()` unless manual user scrolling is detected.

### B. Visual Appearance & Token Mappings (Must Be Preserved)
- Word highlight token: `background-color: var(--read-accent-fill, var(--read-accent, #a3162c)) !important;` with `color: var(--read-text-inverse, #ffffff) !important;`.
- Block highlight token: `border-left-color: var(--read-accent, #e63956) !important;` with `background-color: var(--chrome-hover-bg, rgba(255, 255, 255, 0.05)) !important;`.
- Visual theme compatibility: Contrast-verified across all 7 themes (`pomegranate`, `catppuccin`, `gruvbox`, `solarized`, `tokyo-night`, `nord`, `dracula`).
- Target requirement: Preserve 100% of these visual tokens and behaviors using CSS Custom Highlight API (`::highlight(speech-word-active)`), avoiding permanent or build-time DOM mutations.

---

## 4. Article DOM Structure

### A. Post Container Hierarchy
```html
<article id="blog-post-article" data-slug="..." data-pagefind-body>
  <header class="mb-8 font-mono space-y-3 pb-5 border-b border-outline-variant/60">
    <h1 data-pagefind-meta="title">Post Title</h1>
    <div class="meta-row">Date, tags, reading time</div>
    <SeriesStrip />
  </header>
  <section class="prose prose-invert max-w-none text-on-surface leading-relaxed text-[14px]">
    <!-- Rendered Markdown Body -->
    <p>...</p>
    <h2>...</h2>
    <blockquote>...</blockquote>
    <ul><li>...</li></ul>
    <table>...</table>
    <div class="katex">...</div>
    <div class="expressive-code"><pre><code>...</code></pre></div>
    <div class="mermaid">...</div>
    <div class="asciinema-player">...</div>
  </section>
  <div class="reader-mode-hide"><PrevNextNav /></div>
  <div class="reader-mode-hide"><RelatedPosts /></div>
  <div class="reader-mode-hide"><GiscusComments /></div>
</article>
```

### B. Speech Traversal Scope
- **Spoken Sequence**:
  1. Post Title (`h1[data-pagefind-meta="title"]`).
  2. Sequential prose elements inside `section.prose` (headings, paragraphs, blockquotes, lists, table text, math translations).
  3. Halts cleanly at the end of `section.prose`.
- **Ignored / Excluded from Speech**:
  - Top navigation, sidebar, Table of Contents (`#table-of-contents`).
  - Code blocks (`pre`, `.expressive-code`), Mermaid diagrams, Asciinema players (spoken as brief announcements: "Code block, skipped").
  - Hidden elements (`hidden`, `aria-hidden="true"`, `display: none`).
  - Share buttons, footer, PrevNextNav, RelatedPosts, GiscusComments.

---

## 5. Reader Lifecycle & In-Place Navigation

- In-place navigation is managed by `TwoPaneController.astro`:
  - `pomegranate:post-swapped`: Custom event fired when catalogue item is clicked.
  - `astro:before-swap` / `astro:after-swap`: Astro view transition lifecycle events.
- Target lifecycle requirements:
  - Speech controller must expose `init(root)` and `destroy()`.
  - On post swap: abort active synthesis, stop playback, clear CSS highlights, flush audio scheduling buffers.
  - Maintain a single shared `SpeechEngine` and `AudioContext` instance across swaps to avoid re-initializing models or memory leaks.

---

## 6. Hosting & Content Security Policy (CSP)

- **Hosting**: Primary target is GitHub Pages (static site hosting, subpath deployment). Compatible with Vercel, Netlify, and Cloudflare Pages.
- **File Size Limits**:
  - GitHub Pages: max 100 MB per file, max 1 GB repository size recommendation.
  - Cloudflare Pages: max 25 MB per asset.
  - The neural TTS engine, runtime, and weights must fit well under 25 MB (target <= 15 MB).
- **Headers & Isolation**:
  - GitHub Pages does not support custom response headers (`Cross-Origin-Opener-Policy`, `Cross-Origin-Embedder-Policy`).
  - `SharedArrayBuffer` and multithreaded WASM are unavailable. The engine MUST execute single-threaded WASM + SIMD.
- **CSP**:
  - No CSP meta tag or `_headers` file is currently present in the repository.
  - If a CSP is configured, only `'wasm-unsafe-eval'` for `script-src` and `worker-src 'self'` shall be required.

---

## 7. Current Baselines

- **Production Build Output Size (`dist/`)**: 21 MB total.
  - Audio files (`dist/audio/`): 5.6 MB.
- **Local Assets**:
  - `tools/piper/`: 38 MB.
  - `src/lib/audio/models/`: 61 MB.
  - Total local Piper footprint to be eliminated: >100 MB.
- **Test Suite**:
  - Total test files: 33 files.
  - Audio-specific test files: 4 files (`audio-pipeline.test.ts`, `audio-reader-component.test.ts`, `audio-tokenizer.test.ts`, `rehype-word-sync.test.ts`), all passing.
  - Highlighter TTS tests: `highlighter-tts.test.ts` (14 passing tests).

---

## 8. Top 10 Risks & Mitigations

| # | Risk | Impact | Mitigation Strategy |
|---|------|--------|---------------------|
| 1 | Browser lacks WASM SIMD support or device memory is constrained | TTS fails to initialize | Feature-detect WASM SIMD; gracefully fall back to isolated `BasicVoiceFallback` (`speechSynthesis`) with clear UI notice. |
| 2 | Initial model download feels slow or lags first interaction | Poor first-click UX | Quiet idle prefetch during `requestIdleCallback` on unmetered connections; visible "Preparing voice... N%" progress status. |
| 3 | Mobile browser autoplay restrictions block Web Audio | Audio silent or throws | Strictly gate `audioCtx.resume()` and synthesis initiation to user's Listen click/tap event. |
| 4 | Mobile interruptions (incoming phone calls, tab backgrounding) | Audio glitches or desyncs | Listen for `AudioContext.onstatechange` (`interrupted`, `suspended`); reflect paused state cleanly without auto-restarting. |
| 5 | Cumulative word timing drift across audio chunks | Subtitles lag behind sound | Chunk at clause/sentence boundaries; schedule Web Audio buffer nodes with sample accuracy; allocate intra-chunk word offsets by phonetic weight. |
| 6 | Memory leaks during rapid post navigation (in-place swaps) | Browser tab crashes | Maintain a single long-lived Web Worker and `AudioContext`; implement clean `destroy()` that aborts synthesis and frees audio buffers. |
| 7 | Private browsing or quota exhaustion blocks Cache Storage | Crash on caching | Wrap Cache Storage and IndexedDB in try/catch; gracefully fall back to in-memory session fetch if storage is unavailable. |
| 8 | Subtitle highlighting mutates DOM, breaking Highlighter or Magnifier | Visual artifacts, DOM corruption | Use CSS Custom Highlight API (`CSS.highlights`); never wrap words in permanent DOM spans. Fall back to minimal ephemeral spans only on unsupported browsers. |
| 9 | License contamination with GPL/LGPL dependencies | Fork/commercial restriction | Reject GPL/AGPL/LGPL components (e.g. espeak-ng, lamejs). Use exclusively MIT/Apache-2.0 permissively licensed ONNX models and G2P. |
| 10 | Neural model too heavy (>25 MB) for mobile downloads | Breaches host limits, slow load | Benchmark candidate models in Phase 1; enforce <=15 MB download bar for INT8 ONNX models. |

---

## 9. Architectural Decisions

1. **Inference Runtime**: `onnxruntime-web` (WASM + SIMD) executing inside a dedicated Web Worker (`src/lib/tts/worker.ts`), keeping the browser main thread 100% free of CPU blocking.
2. **Audio Playback Engine**: Web Audio API (`AudioContext`) with scheduled `AudioBufferSourceNode`s, offering gapless clause transitions and sample-accurate clock synchronization via `audioCtx.currentTime`.
3. **Synchronized Subtitle Mechanism**: CSS Custom Highlight API (`CSS.highlights` with `::highlight(speech-word-active)`), providing zero DOM mutation, zero layout reflows, and zero interference with Highlighter or search indexing.
4. **Fallback Strategy**: Dedicated `BasicVoiceFallback` wrapping browser `window.speechSynthesis` as the single allowed occurrence of `speechSynthesis` in the codebase.
5. **Asset Distribution & Offline Caching**: Model weights and WASM binaries hosted under `public/tts/v1/`, downloaded with SHA-256 hash validation, cached in browser Cache Storage, and operable completely offline.
