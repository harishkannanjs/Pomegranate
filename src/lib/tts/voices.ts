/**
 * voices.ts
 * Single unified voice registry for Pomegranate's AudioReader.
 * Consolidates all three tiers into one typed module so UI labels and runtime audio
 * can never drift apart:
 *   1. KittenTTS Nano v0.8 (fast default on-device neural, 8 distinct voices)
 *   2. Kokoro-82M HD (opt-in studio-grade neural, 11 English voices across US & UK)
 *   3. Browser System Voices (instant zero-download fallback, deduplicated by voiceURI)
 */

export type VoiceEngineId = 'kitten-nano' | 'kokoro-hd' | 'system';
export type VoiceTier = 'kitten-nano' | 'kokoro-hd' | 'system-local' | 'system-online';

export interface VoiceOption {
  id: string;
  engineId: VoiceEngineId;
  tier: VoiceTier;
  label: string;
  badge: string;
  description: string;
  lang: string;
  genderHint?: 'female' | 'male' | 'neutral';
  /** Embedding key ('expr-voice-2-f' / 'af_heart') or OS voiceURI */
  voiceKey: string;
  /** Optional model speed prior from KittenTTS config.json */
  speedPrior?: number;
  /** Short personalized preview phrase */
  sampleText: string;
}

export function buildSampleText(label: string): string {
  const safeName = label.trim() || 'your reading voice';
  return `Hi, I'm ${safeName}. This is how I sound.`;
}

/**
 * Tier 1: KittenTTS Nano v0.8 (Apache-2.0, ~27.6 MB int8 ONNX, auto-loaded on idle).
 * Embedding keys & speed priors match KittenML/kitten-tts-nano-0.8-int8 config.json verbatim.
 */
export const KITTEN_NANO_VOICES: ReadonlyArray<VoiceOption> = [
  {
    id: 'kitten:bella',
    engineId: 'kitten-nano',
    tier: 'kitten-nano',
    label: 'Bella',
    badge: 'Neural · F',
    description: 'Warm, clear female reading voice',
    lang: 'en-US',
    genderHint: 'female',
    voiceKey: 'expr-voice-2-f',
    speedPrior: 0.8,
    sampleText: buildSampleText('Bella'),
  },
  {
    id: 'kitten:jasper',
    engineId: 'kitten-nano',
    tier: 'kitten-nano',
    label: 'Jasper',
    badge: 'Neural · M',
    description: 'Composed, resonant male narration',
    lang: 'en-US',
    genderHint: 'male',
    voiceKey: 'expr-voice-2-m',
    speedPrior: 0.8,
    sampleText: buildSampleText('Jasper'),
  },
  {
    id: 'kitten:luna',
    engineId: 'kitten-nano',
    tier: 'kitten-nano',
    label: 'Luna',
    badge: 'Neural · F',
    description: 'Calm, gentle long-form tone',
    lang: 'en-US',
    genderHint: 'female',
    voiceKey: 'expr-voice-3-f',
    speedPrior: 0.8,
    sampleText: buildSampleText('Luna'),
  },
  {
    id: 'kitten:bruno',
    engineId: 'kitten-nano',
    tier: 'kitten-nano',
    label: 'Bruno',
    badge: 'Neural · M',
    description: 'Deep, grounded documentary voice',
    lang: 'en-US',
    genderHint: 'male',
    voiceKey: 'expr-voice-3-m',
    speedPrior: 0.8,
    sampleText: buildSampleText('Bruno'),
  },
  {
    id: 'kitten:rosie',
    engineId: 'kitten-nano',
    tier: 'kitten-nano',
    label: 'Rosie',
    badge: 'Neural · F',
    description: 'Bright, expressive conversational voice',
    lang: 'en-US',
    genderHint: 'female',
    voiceKey: 'expr-voice-4-f',
    speedPrior: 0.8,
    sampleText: buildSampleText('Rosie'),
  },
  {
    id: 'kitten:hugo',
    engineId: 'kitten-nano',
    tier: 'kitten-nano',
    label: 'Hugo',
    badge: 'Neural · M',
    description: 'Measured, crisp technical tone',
    lang: 'en-US',
    genderHint: 'male',
    voiceKey: 'expr-voice-4-m',
    speedPrior: 0.9,
    sampleText: buildSampleText('Hugo'),
  },
  {
    id: 'kitten:kiki',
    engineId: 'kitten-nano',
    tier: 'kitten-nano',
    label: 'Kiki',
    badge: 'Neural · F',
    description: 'Light, energetic modern cadence',
    lang: 'en-US',
    genderHint: 'female',
    voiceKey: 'expr-voice-5-f',
    speedPrior: 0.8,
    sampleText: buildSampleText('Kiki'),
  },
  {
    id: 'kitten:leo',
    engineId: 'kitten-nano',
    tier: 'kitten-nano',
    label: 'Leo',
    badge: 'Neural · M',
    description: 'Balanced, natural everyday speaker',
    lang: 'en-US',
    genderHint: 'male',
    voiceKey: 'expr-voice-5-m',
    speedPrior: 0.8,
    sampleText: buildSampleText('Leo'),
  },
];

/**
 * Tier 2: Kokoro-82M v1.0 HD Studio Pack (Apache-2.0, ~86 MB q8f16 ONNX, opt-in download only).
 * Voice keys match onnx-community/Kokoro-82M-v1.0-ONNX voices/*.bin verbatim.
 */
export const KOKORO_HD_VOICES: ReadonlyArray<VoiceOption> = [
  {
    id: 'kokoro:af_heart',
    engineId: 'kokoro-hd',
    tier: 'kokoro-hd',
    label: 'Heart',
    badge: 'HD · US',
    description: 'Flagship warm studio American female',
    lang: 'en-US',
    genderHint: 'female',
    voiceKey: 'af_heart',
    sampleText: buildSampleText('Heart'),
  },
  {
    id: 'kokoro:af_bella',
    engineId: 'kokoro-hd',
    tier: 'kokoro-hd',
    label: 'Bella (HD)',
    badge: 'HD · US',
    description: 'Expressive, smooth American female',
    lang: 'en-US',
    genderHint: 'female',
    voiceKey: 'af_bella',
    sampleText: buildSampleText('Bella'),
  },
  {
    id: 'kokoro:af_nicole',
    engineId: 'kokoro-hd',
    tier: 'kokoro-hd',
    label: 'Nicole',
    badge: 'HD · US',
    description: 'Soft, intimate podcast-style female',
    lang: 'en-US',
    genderHint: 'female',
    voiceKey: 'af_nicole',
    sampleText: buildSampleText('Nicole'),
  },
  {
    id: 'kokoro:af_sarah',
    engineId: 'kokoro-hd',
    tier: 'kokoro-hd',
    label: 'Sarah',
    badge: 'HD · US',
    description: 'Crisp, neutral American narrator',
    lang: 'en-US',
    genderHint: 'female',
    voiceKey: 'af_sarah',
    sampleText: buildSampleText('Sarah'),
  },
  {
    id: 'kokoro:af_sky',
    engineId: 'kokoro-hd',
    tier: 'kokoro-hd',
    label: 'Sky',
    badge: 'HD · US',
    description: 'Airy, upbeat American female',
    lang: 'en-US',
    genderHint: 'female',
    voiceKey: 'af_sky',
    sampleText: buildSampleText('Sky'),
  },
  {
    id: 'kokoro:am_adam',
    engineId: 'kokoro-hd',
    tier: 'kokoro-hd',
    label: 'Adam',
    badge: 'HD · US',
    description: 'Steady, rich American male',
    lang: 'en-US',
    genderHint: 'male',
    voiceKey: 'am_adam',
    sampleText: buildSampleText('Adam'),
  },
  {
    id: 'kokoro:am_michael',
    engineId: 'kokoro-hd',
    tier: 'kokoro-hd',
    label: 'Michael',
    badge: 'HD · US',
    description: 'Clear, authoritative American male',
    lang: 'en-US',
    genderHint: 'male',
    voiceKey: 'am_michael',
    sampleText: buildSampleText('Michael'),
  },
  {
    id: 'kokoro:bf_emma',
    engineId: 'kokoro-hd',
    tier: 'kokoro-hd',
    label: 'Emma',
    badge: 'HD · UK',
    description: 'Poised, articulate British female',
    lang: 'en-GB',
    genderHint: 'female',
    voiceKey: 'bf_emma',
    sampleText: buildSampleText('Emma'),
  },
  {
    id: 'kokoro:bf_isabella',
    engineId: 'kokoro-hd',
    tier: 'kokoro-hd',
    label: 'Isabella',
    badge: 'HD · UK',
    description: 'Warm, melodic British female',
    lang: 'en-GB',
    genderHint: 'female',
    voiceKey: 'bf_isabella',
    sampleText: buildSampleText('Isabella'),
  },
  {
    id: 'kokoro:bm_george',
    engineId: 'kokoro-hd',
    tier: 'kokoro-hd',
    label: 'George',
    badge: 'HD · UK',
    description: 'Classic, measured British male',
    lang: 'en-GB',
    genderHint: 'male',
    voiceKey: 'bm_george',
    sampleText: buildSampleText('George'),
  },
  {
    id: 'kokoro:bm_lewis',
    engineId: 'kokoro-hd',
    tier: 'kokoro-hd',
    label: 'Lewis',
    badge: 'HD · UK',
    description: 'Smooth, conversational British male',
    lang: 'en-GB',
    genderHint: 'male',
    voiceKey: 'bm_lewis',
    sampleText: buildSampleText('Lewis'),
  },
];

/**
 * Backward-compatible migration hints for legacy localStorage voice IDs.
 */
export const LEGACY_VOICE_MIGRATION: Readonly<
  Record<
    string,
    {
      kittenId: string;
      kokoroId: string;
      systemMatcher: (v: SpeechSynthesisVoice) => boolean;
    }
  >
> = {
  baritone: {
    kittenId: 'kitten:bruno',
    kokoroId: 'kokoro:am_adam',
    systemMatcher: (v) =>
      /\b(male|david|mark|daniel|alex|guy)\b/i.test(v.name) && v.lang.toLowerCase().startsWith('en'),
  },
  alto: {
    kittenId: 'kitten:bella',
    kokoroId: 'kokoro:af_heart',
    systemMatcher: (v) =>
      /\b(female|zira|samantha|victoria|jenny|aria|karen)\b/i.test(v.name) &&
      v.lang.toLowerCase().startsWith('en'),
  },
  british: {
    kittenId: 'kitten:hugo',
    kokoroId: 'kokoro:bm_george',
    systemMatcher: (v) =>
      v.lang.toLowerCase().includes('gb') || /\b(uk|british|sonia|libby|hazel|george|ryan)\b/i.test(v.name),
  },
  tenor: {
    kittenId: 'kitten:leo',
    kokoroId: 'kokoro:am_michael',
    systemMatcher: (v) => v.lang.toLowerCase().startsWith('en') && Boolean(v.default),
  },
};

export function makeSystemVoiceId(voiceURI: string): string {
  return `sys:${voiceURI}`;
}

export function extractSystemVoiceURI(voiceId: string): string | null {
  return voiceId.startsWith('sys:') ? voiceId.slice(4) : null;
}

export function formatLocaleShort(lang: string): string {
  const norm = (lang || '').trim().replace(/_/g, '-');
  if (!norm) return 'EN';
  const parts = norm.split('-');
  if (parts.length >= 2 && parts[1]) {
    const region = parts[1].toUpperCase();
    if (region === 'GB') return 'UK';
    return region;
  }
  return parts[0].toUpperCase();
}

export function cleanSystemVoiceLabel(rawName: string): string {
  let label = (rawName || '').trim();
  if (!label) return 'System Voice';

  // Strip common verbose OS prefixes/suffixes while keeping distinct names intact
  label = label
    .replace(/^Microsoft\s+/i, '')
    .replace(/\s+Online\s*\(Natural\)/i, '')
    .replace(/\s+Desktop/i, '')
    .replace(/\s*-\s*English\s*\([^)]*\)/i, '')
    .replace(/\s*\([^)]*English[^)]*\)/i, '')
    .trim();

  return label || rawName.trim();
}

/**
 * Deduplicates browser voices strictly by voiceURI (and normalized name+lang key)
 * so two cards can never secretly point at the same underlying speaker.
 * Shows both Local and Online voices with truthful badges.
 */
export function listDistinctSystemVoices(
  rawVoices: ReadonlyArray<SpeechSynthesisVoice>,
  options: { englishOnly?: boolean } = {}
): VoiceOption[] {
  const englishOnly = options.englishOnly !== false;
  if (!Array.isArray(rawVoices) || rawVoices.length === 0) return [];

  const filtered = rawVoices.filter((v) => {
    if (!v || typeof v.name !== 'string' || !v.name.trim()) return false;
    const lang = (v.lang || '').toLowerCase();
    if (englishOnly && !lang.startsWith('en')) return false;
    return true;
  });

  const seenURI = new Set<string>();
  const seenNameLang = new Set<string>();
  const uniqueVoices: SpeechSynthesisVoice[] = [];

  // Sort local default first, then local voices, then online voices alphabetically
  const sorted = [...filtered].sort((a, b) => {
    if (Boolean(a.localService) !== Boolean(b.localService)) {
      return a.localService ? -1 : 1;
    }
    if (Boolean(a.default) !== Boolean(b.default)) {
      return a.default ? -1 : 1;
    }
    const labelA = cleanSystemVoiceLabel(a.name).toLowerCase();
    const labelB = cleanSystemVoiceLabel(b.name).toLowerCase();
    if (labelA !== labelB) return labelA.localeCompare(labelB);
    return (a.lang || '').localeCompare(b.lang || '');
  });

  for (const v of sorted) {
    const uriKey = (v.voiceURI || '').trim();
    const normNameLang = `${cleanSystemVoiceLabel(v.name).toLowerCase()}::${(v.lang || '').toLowerCase()}`;

    if (uriKey && seenURI.has(uriKey)) continue;
    if (seenNameLang.has(normNameLang)) continue;

    if (uriKey) seenURI.add(uriKey);
    seenNameLang.add(normNameLang);
    uniqueVoices.push(v);
  }

  return uniqueVoices.map((v) => {
    const isLocal = Boolean(v.localService);
    const label = cleanSystemVoiceLabel(v.name);
    const region = formatLocaleShort(v.lang);
    const tier: VoiceTier = isLocal ? 'system-local' : 'system-online';
    const badge = `${region} · ${isLocal ? 'Local' : 'Online'}`;
    const uri = (v.voiceURI || v.name).trim();

    return {
      id: makeSystemVoiceId(uri),
      engineId: 'system',
      tier,
      label,
      badge,
      description: isLocal
        ? `Built-in on-device voice (${v.lang || 'default'})`
        : `Browser cloud voice (${v.lang || 'default'}) · requires network`,
      lang: v.lang || 'en-US',
      voiceKey: uri,
      sampleText: buildSampleText(label),
    };
  });
}

/**
 * Resolves a stored voice ID (new 'sys:<uri>', neural ID, or legacy ID)
 * to an actual SpeechSynthesisVoice object available in the browser.
 */
export function resolveSystemVoice(
  voiceIdOrLegacy: string,
  rawVoices: ReadonlyArray<SpeechSynthesisVoice>
): SpeechSynthesisVoice | undefined {
  if (!Array.isArray(rawVoices) || rawVoices.length === 0) return undefined;

  const targetURI = extractSystemVoiceURI(voiceIdOrLegacy);
  if (targetURI) {
    const exact = rawVoices.find(
      (v) => v && ((v.voiceURI || '').trim() === targetURI || (v.name || '').trim() === targetURI)
    );
    if (exact) return exact;
  }

  // Direct voiceURI/name match fallback
  const direct = rawVoices.find(
    (v) => v && (v.voiceURI === voiceIdOrLegacy || v.name === voiceIdOrLegacy)
  );
  if (direct) return direct;

  // Legacy ID migration ('baritone', 'alto', 'british', 'tenor')
  const legacy = LEGACY_VOICE_MIGRATION[voiceIdOrLegacy];
  if (legacy) {
    const localPool = rawVoices.filter((v) => v.localService);
    const match = localPool.find(legacy.systemMatcher) || rawVoices.find(legacy.systemMatcher);
    if (match) return match;
  }

  // Safe default: prefer local English default, then any English voice, then first voice
  return (
    rawVoices.find((v) => v.localService && v.default && (v.lang || '').toLowerCase().startsWith('en')) ||
    rawVoices.find((v) => v.localService && (v.lang || '').toLowerCase().startsWith('en')) ||
    rawVoices.find((v) => (v.lang || '').toLowerCase().startsWith('en')) ||
    rawVoices[0]
  );
}

/**
 * Awaits Chromium's asynchronous speechSynthesis voice population with a bounded timeout.
 */
export function waitForSystemVoices(timeoutMs = 1500): Promise<SpeechSynthesisVoice[]> {
  if (typeof window === 'undefined' || typeof window.speechSynthesis === 'undefined') {
    return Promise.resolve([]);
  }

  const getSafeVoices = (): SpeechSynthesisVoice[] => {
    try {
      const list = window.speechSynthesis.getVoices();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  };

  const immediate = getSafeVoices();
  if (immediate.length > 0) {
    return Promise.resolve(immediate);
  }

  return new Promise<SpeechSynthesisVoice[]>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      try {
        window.speechSynthesis.removeEventListener?.('voiceschanged', onVoicesChanged);
      } catch {}
      clearTimeout(timer);
      resolve(getSafeVoices());
    };

    const onVoicesChanged = () => finish();

    const timer = setTimeout(() => finish(), timeoutMs);
    try {
      window.speechSynthesis.addEventListener?.('voiceschanged', onVoicesChanged);
    } catch {
      finish();
    }
  });
}

export function getVoiceById(
  id: string,
  systemVoices: ReadonlyArray<VoiceOption> = []
): VoiceOption | undefined {
  if (id.startsWith('kitten:')) {
    return KITTEN_NANO_VOICES.find((v) => v.id === id);
  }
  if (id.startsWith('kokoro:')) {
    return KOKORO_HD_VOICES.find((v) => v.id === id);
  }
  if (id.startsWith('sys:')) {
    return systemVoices.find((v) => v.id === id);
  }
  return undefined;
}

export function resolvePreferredVoice(
  savedId: string | null | undefined,
  state: {
    nanoReady: boolean;
    kokoroReady: boolean;
    systemVoices: ReadonlyArray<VoiceOption>;
  }
): VoiceOption | undefined {
  const { nanoReady, kokoroReady, systemVoices } = state;

  if (savedId) {
    if (savedId.startsWith('kokoro:') && kokoroReady) {
      const found = KOKORO_HD_VOICES.find((v) => v.id === savedId);
      if (found) return found;
    }
    if (savedId.startsWith('kitten:') && nanoReady) {
      const found = KITTEN_NANO_VOICES.find((v) => v.id === savedId);
      if (found) return found;
    }
    if (savedId.startsWith('sys:')) {
      const found = systemVoices.find((v) => v.id === savedId);
      if (found) return found;
    }
    const legacy = LEGACY_VOICE_MIGRATION[savedId];
    if (legacy) {
      if (nanoReady) {
        const found = KITTEN_NANO_VOICES.find((v) => v.id === legacy.kittenId);
        if (found) return found;
      }
      if (kokoroReady) {
        const found = KOKORO_HD_VOICES.find((v) => v.id === legacy.kokoroId);
        if (found) return found;
      }
    }
  }

  if (nanoReady) return KITTEN_NANO_VOICES[0];
  if (kokoroReady) return KOKORO_HD_VOICES[0];
  return systemVoices[0];
}

export function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Estimates word-level timestamps over a synthesized PCM buffer using
 * character-length + punctuation-pause weighting scaled to exact audio duration.
 * Keeps CSS Custom Highlight API word sync accurate with zero DOM mutation.
 */
export function buildWeightedWordTimes(
  text: string,
  durationSec: number
): Array<{ i: number; start: number; end: number }> {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || durationSec <= 0) return [];

  const weights = words.map((w) => {
    const cleanLen = w.replace(/[^a-zA-Z0-9]/g, '').length;
    const punctBonus = /[,;:]$/.test(w) ? 1.8 : /[.!?—]$/.test(w) ? 2.8 : 0;
    return Math.max(1.2, cleanLen * 0.48 + 1.0 + punctBonus);
  });

  const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
  const wordTimes: Array<{ i: number; start: number; end: number }> = [];
  let cursor = 0;

  for (let i = 0; i < words.length; i++) {
    const seg = (weights[i] / totalWeight) * durationSec;
    wordTimes.push({
      i,
      start: cursor,
      end: i === words.length - 1 ? durationSec : cursor + seg,
    });
    cursor += seg;
  }

  return wordTimes;
}
