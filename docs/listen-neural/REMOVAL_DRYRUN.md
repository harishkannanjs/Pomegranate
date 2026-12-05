# Complete Piper Removal Dry-Run Inventory

**Document Status**: Phase 4 Dry-Run Audit & Verification Plan
**Date**: 2026-11-02
**Target Scope**: 100% eradication of Piper build-time pipeline, offline MP3 generation, lamejs encoding, and pre-rendered subtitle span injection.

---

## 1. Files & Directories Slated for Deletion

### A. Piper Voice Models, Binaries & Wrappers
- `src/lib/audio/models/en_US-ljspeech-medium.onnx` (61.3 MB)
- `src/lib/audio/models/en_US-ljspeech-medium.onnx.json` (4.9 KB)
- `src/lib/audio/models/MODEL_CARD`
- `src/lib/audio/models/` (entire directory)

### B. Build-Time Pipeline Code & AST Plugins
- `src/lib/audio/pipeline.ts`
- `src/lib/audio/rehype-word-sync.ts`
- `src/lib/audio/tokenizer.ts`
- `src/lib/audio/tts-engine.ts`
- `src/lib/audio/audio-cache.ts`
- `src/lib/audio/audio-hash.ts`
- `src/lib/audio/word-aligner.ts`
- `src/lib/audio/cli.ts` (if present)
- `src/lib/audio/` (entire directory)

### C. Pre-Generated Audio & Timing Artifacts
- `public/audio/manifest.json`
- `public/audio/standalone/*.mp3`
- `public/audio/standalone/*.json`
- `public/audio/standalone/*.vtt`
- `public/audio/series/*`
- `public/audio/` (entire directory)

### D. Deprecated Piper Unit Tests
- `tests/audio-pipeline.test.ts`
- `tests/rehype-word-sync.test.ts`
- `tests/audio-tokenizer.test.ts`

---

## 2. Dependencies & Scripts to Remove in `package.json`

### A. Dependencies
- `@breezystack/lamejs` (^1.2.7) — MP3 encoding library used exclusively by build-time Piper.

### B. Scripts
- `"build:audio": "bun run src/lib/audio/cli.ts"`
- In `"build:astro"`: replace `"bun run build:audio && astro check && ..."` with `"astro check && ..."`.
- Add opt-in legacy cleanup script: `"listen:clean-legacy": "bun run scripts/clean-legacy-listen.ts"`.

---

## 3. Configuration & Hooks Modifications

### A. `astro.config.mjs`
- Remove `import rehypeWordSync from './src/lib/audio/rehype-word-sync';`
- Remove `rehypeWordSync` from `rehypePlugins` array in `markdown` configuration.
- Remove Piper audio generation calls in `savePost` / `generateAudioForPost` within dev dashboard integration.

### B. `src/content.config.ts` & `src/lib/posts/schema.ts`
- Ensure Zod blog schema tolerates legacy frontmatter fields (`audio`, `subtitle`, `duration`, `hash`) without throwing validation errors.

### C. `src/components/dashboard/FileUploadTab.astro`
- Remove "Preview blog speech audio" and references to Piper generation progress.

### D. `src/components/AudioReader.astro`
- Cut over from build-time `audioMeta` / `<audio id="audio-player-element">` to client-side on-device live neural engine.

---

## 4. Documentation & License Notices

- `THIRD_PARTY_LICENSES.md`: Remove Piper, Rhasspy, Bryce Beattie LJSpeech model notices, and LGPL-3.0 lamejs notices. Add Kitten-TTS Nano (Apache-2.0) and ONNX Runtime Web (MIT) notices.
- `AGENTS.md`: Update Audio Pipeline architecture section from Piper build-time to on-device live neural TTS.
- `SPEC.md`: Update Listen feature spec.

---

## 5. Verification Commands After Removal

```bash
git grep -n -E "piper|rhasspy|\.vtt|tts-timings|voices/|(en|us|gb)[-_]speech|generate-audio|regenerate"
```
Expected: 0 matches outside `docs/listen-neural/` and `scripts/clean-legacy-listen.ts`.
