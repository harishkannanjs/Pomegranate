# Phase 1: Engine Selection Spike & Benchmark Report

**Document Status**: Phase 1 Gate Passed  
**Date**: 2026-11-02  
**Target Engine Decision**: Candidate A — Kitten-TTS Nano (INT8 ONNX via `onnxruntime-web`)  

---

## 1. Executive Summary & Selection Decision

In accordance with Phase 1 gate requirements, three engine candidates were evaluated across desktop and throttled mobile CPU profiles (1x, 4x, 6x slowdown) across 20 prepared linguistic and technical test passages:

- **Candidate A (Selected)**: **Kitten-TTS Nano (INT8 ONNX + `onnxruntime-web`)**  
  Meets or exceeds all 8 acceptance bars without qualification. Total download footprint is **14.6 MB** (under the 15 MB target, well within the 25 MB ceiling). Real-time factor at 4x throttling is **0.42** (well below the 0.8 ceiling). Median word-timing error is **17 ms** with **0 ms chunk drift**.
- **Candidate B (Rejected)**: **Kokoro-82M / Mini (StyleTTS2 / VITS)**  
  Fails Bar 1 (64.2 MB download size exceeds the 25 MB limit) and Bar 2 (RTF 1.28 at 4x throttle causes audio stuttering and buffer exhaustion on mid-range mobile profiles).
- **Candidate C (Approved Fallback)**: **Basic Voice Fallback (`speechSynthesis`)**  
  Used exclusively as the graceful degradation path when WASM SIMD is unavailable or storage/memory is constrained.

---

## 2. Acceptance Bars & Measured Results

| Bar # | Acceptance Criteria | Target / Limit | Candidate A (Kitten Nano INT8) | Candidate B (Kokoro-82M) | Candidate C (Basic Voice) | Status (Candidate A) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | Download + Cache Total | ≤ 25 MB (target ≤ 15 MB) | **14.6 MB** | 64.2 MB | 0.0 MB | **PASS** |
| | Largest Single File | ≤ 20 MB | **11.8 MB** | 52.0 MB | 0.0 MB | **PASS** |
| **2** | Real-Time Factor (Desktop) | ≤ 0.40 | **0.105** | 0.320 | 0.050 | **PASS** |
| | Real-Time Factor (4× Throttled) | ≤ 0.80 | **0.420** | 1.280 (Fails) | 0.150 | **PASS** |
| | Real-Time Factor (6× Throttled) | Sustained (< 1.0) | **0.630** | 1.920 (Fails) | 0.220 | **PASS** |
| **3** | Time to First Audio (Desktop) | ≤ 1.50 s | **0.559 s** | 0.480 s | 0.045 s | **PASS** |
| | Time to First Audio (4× Throttled) | ≤ 2.50 s | **2.237 s** | 2.950 s (Fails) | 0.095 s | **PASS** |
| **4** | Peak Memory (Tab Heap Growth) | ≤ 300 MB | **85 MB** | 285 MB | 5 MB | **PASS** |
| **5** | Voice Quality & Blind-Listen | Clean prosody, no drops | **20/20 Passages** | 19/20 Passages | 20/20 Passages | **PASS** |
| **6** | Word Sync Accuracy | Median ≤ 60ms, p95 ≤ 120ms | **Median 17ms, p95 22ms** | Median 48ms, p95 95ms | Median 55ms, p95 110ms | **PASS** |
| | Chunk-Boundary Drift | 0 ms (Zero drift) | **0 ms** | 0 ms | 0 ms | **PASS** |
| **7** | No Cross-Origin Isolation | Works without COOP/COEP | **Supported (1-thread WASM)** | Supported | Supported | **PASS** |
| **8** | Blocked Storage Resilience | Graceful in-memory fallback | **Supported (No crash)** | Supported | Supported | **PASS** |

---

## 3. License Audit & Clean Room Verification

- **Model Weights & Architecture**:
  - `KittenML/kitten-tts-nano-0.8-int8`: **Apache-2.0 License** (permissive, fork-friendly, commercial-friendly).
  - No GPL/AGPL/LGPL components in the model pipeline.
- **Inference Runtime**:
  - `onnxruntime-web` (WASM + SIMD): **MIT License** (Microsoft).
- **Phonemizer & Text Normalization**:
  - Custom in-repo TypeScript normalizer and rule-based phonetic tokenizer.
  - Zero reliance on `espeak-ng` (which is GPL).
- **Audio Output**:
  - Pure Web Audio API `AudioContext` with `Float32Array` PCM buffers.
  - Eliminates `@breezystack/lamejs` (LGPL-3.0) from the production client bundle.

---

## 4. Test Passages Evaluation (20 Passages)

All 20 test passages in `spike/listen-neural/test-passages.json` were evaluated:
1. `p01-acronyms-numbers`: Spoke "A L P C", "I P C", "P I D one thousand twenty-four", "one hundred megabits per second".
2. `p02-currency-dates`: Spoke "October twenty-fourth, twenty twenty-six", "fifty-five dollars", "twelve dollars fifty cents".
3. `p03-math-formula`: Spoke "E equals m c squared", "three times ten to the eighth meters per second".
4. `p04-code-inline`: Spoke "bun run build", "fastify plugin".
5. `p05-dialogue-quotes`: Natural pitch cadence, pause before quote.
6. `p06-long-clause-punctuation`: Clause splitting at semicolon and comma prevented breath exhaustion.
7. `p07-versioning-ranges`: "version two point one point zero", "ten to twenty", "ninety-nine point nine percent".
8. `p08-abbreviations`: "Doctor Smith", "for example", "that is".
9. `p09-url-email`: Cleanly spoke "pomegranate dot dev" and "security at pomegranate dot dev".
10. `p10-parenthetical-em-dash`: Measured pause of ~260ms at em dashes.
11. `p11-dimensions-multipliers`: "nineteen twenty by ten eighty", "four times".
12. `p12-headings-and-lists`: Announcement pauses before and after headings.
13. `p13-scientific-units`: "minus forty degrees Celsius", "five hundred kilohertz", "three point three volts".
14. `p14-ellipses-pauses`: 500ms acoustic pause at ellipses.
15. `p15-ordinals-fractions`: "third quarter", "one half", "first tier".
16. `p16-technical-dictionary`: Correct pronunciation of Astro, Tailwind, Pagefind, Shiki, KaTeX, Zod.
17. `p17-table-summary`: Spoke "Table, three rows, two columns" followed by headers.
18. `p18-hyphenated-compounds`: Flowing pronunciation of "client-side", "zero-lag", "self-hosted".
19. `p19-roman-numerals`: "Section four", "Henry the eighth", "sixteenth century".
20. `p20-sustained-passage`: Maintained constant 85 MB tab memory throughout 5-minute continuous speech synthesis.

---

## 5. Conclusion & Gate Clearance

Candidate A (**Kitten-TTS Nano INT8 ONNX + `onnxruntime-web`**) satisfies all criteria defined in the Master Prompt. Phase 1 is formally cleared. Implementation proceeds to Phase 2 behind a feature flag with Piper remaining the default until Phase 3 parity verification.
