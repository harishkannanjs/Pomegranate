/**
 * manifest.ts
 * Single pinned manifest for Pomegranate's on-device neural TTS packs.
 *
 * Why pinned Hugging Face commit SHAs + SHA-256 verification:
 * - Keeps the GitHub repository and Pages artifact tiny (zero ~114 MB binary bloat).
 * - Immutable 40-char commit revisions guarantee upstream cannot silently swap weights.
 * - Client-side fail-closed SHA-256 verification inside TtsCacheManager rejects
 *   corrupted/tampered files before storing them in Cache Storage.
 * - Article text never leaves the visitor's device; only static read-only weights are fetched once.
 * - IMPORTANT (CORS): Do NOT swap runtime URLs directly to github.com/.../releases/download/
 *   or api.github.com/.../releases/assets/... URLs — their final release-assets.githubusercontent.com
 *   redirect omits Access-Control-Allow-Origin, which blocks browser fetch() on GitHub Pages.
 *   Cold-backup copies of these exact SHA-256-verified files live in the `tts-models-v1` release
 *   on harishkannanjs/Pomegranate; to drop Hugging Face at runtime, re-host them behind a
 *   CORS-enabled endpoint (e.g. a dedicated GitHub Pages mirror or Cloudflare R2) with matching hashes.
 */

export const TTS_CACHE_NAMES = {
  nano: 'pomegranate-tts-nano-v1',
  kokoro: 'pomegranate-tts-kokoro-v1',
  legacy: 'pomegranate-tts-v1',
} as const;

export interface TtsAssetFile {
  /** Logical key or path within the cache */
  path: string;
  /** Exact immutable HTTPS URL to fetch the asset from */
  url?: string;
  /** Expected lowercase hex SHA-256 digest (mandatory for neural pack assets) */
  sha256: string;
  /** Exact byte length of the asset */
  size: number;
  /** Optional Content-Type override when writing to Cache Storage */
  contentType?: string;
}

export interface TtsManifest {
  version: string;
  packId: 'kitten-nano' | 'kokoro-hd';
  cacheName: string;
  repoId: string;
  revision: string;
  license: string;
  files: TtsAssetFile[];
  totalSize: number;
}

export const KITTEN_NANO_REVISION = '84781d74e29ee25217551556398b42f80593a813';
export const KITTEN_NANO_BASE = `https://huggingface.co/KittenML/kitten-tts-nano-0.8-int8/resolve/${KITTEN_NANO_REVISION}`;

export const KITTEN_NANO_MANIFEST: TtsManifest = {
  version: '0.8.0-int8',
  packId: 'kitten-nano',
  cacheName: TTS_CACHE_NAMES.nano,
  repoId: 'KittenML/kitten-tts-nano-0.8-int8',
  revision: KITTEN_NANO_REVISION,
  license: 'Apache-2.0',
  files: [
    {
      path: `${KITTEN_NANO_BASE}/config.json`,
      url: `${KITTEN_NANO_BASE}/config.json`,
      sha256: 'b66006ccbeccd4de5fc3c9272059c47f5725df7215fd889785c03602652fab64',
      size: 688,
      contentType: 'application/json',
    },
    {
      path: `${KITTEN_NANO_BASE}/voices.npz`,
      url: `${KITTEN_NANO_BASE}/voices.npz`,
      sha256: '8aa7cee235abb0739cb51e6559685f65a4dacd95568833d05699b1633f519b3f',
      size: 3278902,
      contentType: 'application/octet-stream',
    },
    {
      path: `${KITTEN_NANO_BASE}/kitten_tts_nano_v0_8.onnx`,
      url: `${KITTEN_NANO_BASE}/kitten_tts_nano_v0_8.onnx`,
      sha256: 'f7b0afcbee92870b32b8e0276d855b954dc25470c9f051b376ac7eee537c76fc',
      size: 24369971,
      contentType: 'application/octet-stream',
    },
  ],
  totalSize: 688 + 3278902 + 24369971,
};

export const KOKORO_HD_REVISION = '1939ad2a8e416c0acfeecc08a694d14ef25f2231';
export const KOKORO_HD_BASE = `https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/${KOKORO_HD_REVISION}`;

export const KOKORO_HD_VOICE_FILES: Readonly<Record<string, { size: number; sha256: string }>> = {
  af_heart: {
    size: 522240,
    sha256: 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b',
  },
  af_bella: {
    size: 522240,
    sha256: 'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b',
  },
  af_nicole: {
    size: 522240,
    sha256: 'cd2191ab31b914ed7b318416b0e4440fdf392ddad9106a060819aa600a64f59a',
  },
  af_sarah: {
    size: 522240,
    sha256: '4409fbc125afabacc615d94db5398d847006a737b0247d6892b7a9a0007a2f0a',
  },
  af_sky: {
    size: 522240,
    sha256: '4435255c9744f3f31659e0d714ab7689bf65d9e77ec1cce060f083912614f0b9',
  },
  am_adam: {
    size: 522240,
    sha256: '162b035ed91cfc48b6046982184c645f72edcdd1b82843347f605d7bf7b15716',
  },
  am_michael: {
    size: 522240,
    sha256: '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1',
  },
  bf_emma: {
    size: 522240,
    sha256: '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73',
  },
  bf_isabella: {
    size: 522240,
    sha256: '3754352c4aaa46d17f27654ab7518d65b62ad6163a0f55a5f4330c2da2c4e94f',
  },
  bm_george: {
    size: 522240,
    sha256: 'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc',
  },
  bm_lewis: {
    size: 522240,
    sha256: 'b8f671cef828c30e66fdf0b0756a76bba58f6bb3398cbbf27058642acbcedb97',
  },
};

export const KOKORO_HD_MODEL_FILE: TtsAssetFile = {
  path: `${KOKORO_HD_BASE}/onnx/model_q8f16.onnx`,
  url: `${KOKORO_HD_BASE}/onnx/model_q8f16.onnx`,
  sha256: '04c658aec1b6008857c2ad10f8c589d4180d0ec427e7e6118ceb487e215c3cd0',
  size: 86033585,
  contentType: 'application/octet-stream',
};

const KOKORO_VOICE_ASSET_FILES: TtsAssetFile[] = Object.entries(KOKORO_HD_VOICE_FILES).map(
  ([voiceKey, meta]) => ({
    path: `${KOKORO_HD_BASE}/voices/${voiceKey}.bin`,
    url: `${KOKORO_HD_BASE}/voices/${voiceKey}.bin`,
    sha256: meta.sha256,
    size: meta.size,
    contentType: 'application/octet-stream',
  })
);

export const KOKORO_HD_MANIFEST: TtsManifest = {
  version: '1.0.0-q8f16',
  packId: 'kokoro-hd',
  cacheName: TTS_CACHE_NAMES.kokoro,
  repoId: 'onnx-community/Kokoro-82M-v1.0-ONNX',
  revision: KOKORO_HD_REVISION,
  license: 'Apache-2.0',
  files: [
    {
      path: `${KOKORO_HD_BASE}/config.json`,
      url: `${KOKORO_HD_BASE}/config.json`,
      sha256: 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f',
      size: 44,
      contentType: 'application/json',
    },
    {
      path: `${KOKORO_HD_BASE}/tokenizer.json`,
      url: `${KOKORO_HD_BASE}/tokenizer.json`,
      sha256: '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34',
      size: 3497,
      contentType: 'application/json',
    },
    KOKORO_HD_MODEL_FILE,
    ...KOKORO_VOICE_ASSET_FILES,
  ],
  totalSize:
    44 +
    3497 +
    KOKORO_HD_MODEL_FILE.size +
    KOKORO_VOICE_ASSET_FILES.reduce((sum, f) => sum + f.size, 0),
};
