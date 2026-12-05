# TASKS.md — Current phase only: Phase 3 Addendum (Rebrand Blogly → Pomegranate)

> Per `ROADMAP.md` Phase 3 Addendum and master prompt instructions. Each item is scoped to be one reviewable unit of work.

- [x] Task 1: Create feature branch `feat/rebrand-pomegranate`.
- [x] Task 2: Implement Pomegranate palette tokens in `src/lib/themes/packs.ts` and `src/styles/theme-tokens.css` per `design/DESIGN.md` §2.3 (dark) and §2.4 (light).
- [x] Task 3: Add `read.accent-fill` to `ReadTokens` type, Zod schema (`src/lib/themes/schema.ts`), and all 7 theme packs in `src/lib/themes/packs.ts` (defaulting to `accent` for the 6 community themes).
- [x] Task 4: Configure signature font stack as system monospace `Consolas, "Courier New", Courier, monospace` with zero font binary downloads.
- [x] Task 5: Rename product from Blogly to Pomegranate across configuration files (`package.json`, `wrangler.toml`, `profile.json`, `src/site.config.ts`, `.gitignore`, `astro.config.mjs`).
- [x] Task 6: Rename UI wordmarks to `pomegranate_` and update all localStorage keys from `blogly_*` to `pomegranate_*` in components and layouts.
- [x] Task 7: Update Highlighter storage prefix to `pomegranate:highlights:` and mark class to `pomegranate-highlight` (`src/lib/highlighter/`, `src/components/Highlighter.astro`, `tests/highlighter.test.ts`).
- [x] Task 8: Update all test assertions across `tests/themes.test.ts`, `tests/dashboard.test.ts`, `tests/conversion.test.ts`, `tests/device-flow-deploy.test.ts`, `tests/highlighter.test.ts`, and `tests/home.test.ts`.
- [x] Task 9: Update all documentation: `AGENTS.md`, `guardrails/SPEC.md`, `guardrails/ROADMAP.md`, `guardrails/TASKS.md`, the six community design specs in `design/mode/Standard mode split/`, and `README.md`.
- [x] Task 10: Run repository grep to verify zero occurrences of `blogly`/`Blogly` outside explicit historical records.
- [x] Task 11: Run full verification suite (`bun run astro check`, `bun run lint`, `bun run test`, `bun run format`, `bun run build`).

## Phase 9: Build-Time Audio Pipeline (Piper Neural TTS)

> Per Master Prompt: Replace live browser TTS "Listen" button with offline build-time Piper pipeline.

- [x] Task 1: Audit licensing for Piper TTS engine, voice models, and MP3 encoder; document MIT, Public Domain (`en_US-ljspeech-medium`), and LGPL-3.0 in `THIRD_PARTY_LICENSES.md`.
- [x] Task 2: Create audio pipeline core library in `src/lib/audio/`: types (`types.ts`), prose extraction and SHA-256 content hashing (`prose.ts`), pure-JS WAV-to-MP3 encoder (`encoder.ts`), Piper runner and voice model resolution (`piper.ts`), and pipeline orchestrator (`pipeline.ts`).
- [x] Task 3: Implement batch CLI tool `src/lib/audio/cli.ts` and add `"build:audio"` script to `package.json` prepended to `build` and `build:astro`.
- [x] Task 4: Hook post audio generation into local dashboard blog upload flow in `astro.config.mjs` (`/api/upload-blog`).
- [x] Task 5: Re-engineer `src/components/AudioReader.astro` as a reader-side `<audio>`-backed HUD player (play/pause, scrub bar, time, speed rate cycling, stop) using theme tokens with graceful absence for ungenerated posts, removing all `speechSynthesis` runtime calls.
- [x] Task 6: Pass `postSlug={slug}` to `<AudioReader />` in `src/layouts/BlogPostLayout.astro`.
- [x] Task 7: Update `src/components/dashboard/SettingsTab.astro` description for the Listen feature toggle.
- [x] Task 8: Update ignore files (`.gitignore`, `.prettierignore`, `eslint.config.mjs`) to exclude local engine binaries (`tools/`) and weights (`src/lib/audio/models/*.onnx`).
- [x] Task 9: Add unit tests in `tests/audio-pipeline.test.ts` covering prose extraction, content hashing, audio metadata retrieval, and audio reader component markup.
- [x] Task 10: Run verification suite (`bun run astro check`, `bun run lint`, `bun run format:check`, `bun run test`, `bun run build`) and grep-verify zero `speechSynthesis` in reader bundles.

## Phase 10: FlexCarousel WebGL Theme Switcher

> Per Master Prompt: Replace the legacy 3D coverflow switcher with React Bits FlexCarousel (WebGL2) adapted across all 7 themes.

- [x] Phase 0: Audit upstream source hashes, tokens, contracts, and deliver `docs/theme-carousel/AS_IS.md`.
- [x] Phase 1: Install approved dependencies (`react`, `react-dom`, `@astrojs/react`, `ogl`) and verify lazy island bundle isolation via dev spike.
- [x] Phase 2: Verbatim port to `src/components/theme-carousel/FlexCarousel.tsx`, document exact hunks in `docs/theme-carousel/DIFF.md`, and add `tests/diff-upstream.test.ts`.
- [x] Phase 3: Build automated preview generator `scripts/generate-theme-previews.mjs`, generate 16:10 WebP previews and manifest, and add `tests/theme-previews-stale.test.ts`.
- [x] Phase 4: Implement `ThemeCarouselModal.tsx` with TUI/Standard mode chrome, light/dark switch, accessible List view fallback, and `ThemeCarouselLauncher.astro`.
- [x] Phase 5: Complete parity test matrix (`tests/theme-carousel-parity.test.ts`) across all 7 themes/modes and flip default switcher flag.
- [x] Phase 6: Document removal dry-run in `docs/theme-carousel/REMOVAL_DRYRUN.md`, remove `ThemePackSelector.astro`, dev spikes, and obsolete SVG preview files with zero orphaned references.
- [ ] Phase 7: Final hardening, licenses documentation, Artemis task definition, and senior dev debrief.
