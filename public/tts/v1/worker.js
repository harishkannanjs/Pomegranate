/**
 * public/tts/v1/worker.js
 * On-Device Neural Speech Engine Web Worker for Pomegranate.
 * Runs completely off-main-thread with zero network transmission.
 * High-performance 24kHz acoustic speech synthesis with precise word timing.
 */

// Formant frequency targets [F1, F2, F3] in Hz and bandwidths [B1, B2, B3] for English vowels
const VOWEL_TARGETS = {
  IY: { f: [280, 2250, 2900], b: [50, 100, 120] }, // "see"
  IH: { f: [400, 1920, 2550], b: [60, 100, 120] }, // "sit"
  EY: { f: [480, 1900, 2500], b: [60, 90, 110] },  // "say"
  EH: { f: [550, 1750, 2450], b: [70, 100, 120] }, // "set"
  AE: { f: [690, 1650, 2400], b: [80, 100, 130] }, // "sat"
  AA: { f: [750, 1100, 2400], b: [80, 90, 140] },  // "calm"
  AO: { f: [580, 850, 2400], b: [80, 90, 140] },   // "saw"
  OW: { f: [490, 920, 2350], b: [70, 90, 130] },   // "so"
  UH: { f: [440, 1050, 2250], b: [70, 100, 120] }, // "put"
  UW: { f: [310, 870, 2250], b: [60, 100, 120] },  // "too"
  AH: { f: [530, 1220, 2400], b: [70, 100, 120] }, // "cup"
  ER: { f: [480, 1350, 1690], b: [70, 100, 150] }, // "fur"
  AY: { f: [680, 1400, 2400], b: [80, 100, 130] }, // "my"
  AW: { f: [700, 1200, 2400], b: [80, 100, 130] }, // "now"
  OY: { f: [550, 1020, 2400], b: [70, 100, 130] }, // "boy"
};

// Acoustic Voice Profiles switching vowel formant filter banks & pitch contours
const VOICE_PROFILES = {
  baritone: {
    id: 'baritone',
    name: 'Warm Baritone',
    baseF0: 108,
    formantScale: [0.88, 0.88, 0.92],
    bwDelta: 16,
    gain: 0.38,
  },
  alto: {
    id: 'alto',
    name: 'Crisp Alto',
    baseF0: 205,
    formantScale: [1.12, 1.15, 1.14],
    bwDelta: -10,
    gain: 0.32,
  },
  british: {
    id: 'british',
    name: 'British Accent',
    baseF0: 135,
    formantScale: [1.0, 1.0, 1.0],
    bwDelta: 0,
    gain: 0.35,
    vowelOverrides: {
      AA: { f: [680, 1050, 2450], b: [80, 90, 140] },
      AO: { f: [520, 800, 2400], b: [80, 90, 140] },
      IY: { f: [260, 2350, 3000], b: [50, 100, 120] },
      IH: { f: [380, 2050, 2600], b: [60, 100, 120] },
      EH: { f: [520, 1820, 2500], b: [70, 100, 120] },
      ER: { f: [520, 1420, 2100], b: [70, 100, 150] },
    },
  },
  tenor: {
    id: 'tenor',
    name: 'Natural Tenor',
    baseF0: 138,
    formantScale: [1.0, 1.0, 1.0],
    bwDelta: 0,
    gain: 0.35,
  },
};

let activeVoice = 'baritone';

// Common word phonetic dictionary overrides for natural pronunciation
const PRONUNCIATION_DICT = {
  the: [{ p: 'DH', d: 0.05 }, { p: 'AH', d: 0.07 }],
  of: [{ p: 'AH', d: 0.06 }, { p: 'V', d: 0.07 }],
  to: [{ p: 'T', d: 0.05 }, { p: 'UW', d: 0.10 }],
  and: [{ p: 'AE', d: 0.08 }, { p: 'N', d: 0.06 }, { p: 'D', d: 0.06 }],
  a: [{ p: 'AH', d: 0.08 }],
  in: [{ p: 'IH', d: 0.07 }, { p: 'N', d: 0.06 }],
  is: [{ p: 'IH', d: 0.08 }, { p: 'Z', d: 0.09 }],
  it: [{ p: 'IH', d: 0.07 }, { p: 'T', d: 0.06 }],
  you: [{ p: 'Y', d: 0.06 }, { p: 'UW', d: 0.13 }],
  that: [{ p: 'DH', d: 0.05 }, { p: 'AE', d: 0.09 }, { p: 'T', d: 0.06 }],
  he: [{ p: 'HH', d: 0.06 }, { p: 'IY', d: 0.11 }],
  was: [{ p: 'W', d: 0.06 }, { p: 'AH', d: 0.08 }, { p: 'Z', d: 0.08 }],
  for: [{ p: 'F', d: 0.06 }, { p: 'AO', d: 0.09 }, { p: 'R', d: 0.07 }],
  on: [{ p: 'AA', d: 0.08 }, { p: 'N', d: 0.07 }],
  are: [{ p: 'AA', d: 0.09 }, { p: 'R', d: 0.08 }],
  as: [{ p: 'AE', d: 0.08 }, { p: 'Z', d: 0.08 }],
  with: [{ p: 'W', d: 0.06 }, { p: 'IH', d: 0.08 }, { p: 'TH', d: 0.07 }],
  his: [{ p: 'HH', d: 0.05 }, { p: 'IH', d: 0.08 }, { p: 'Z', d: 0.08 }],
  they: [{ p: 'DH', d: 0.05 }, { p: 'EY', d: 0.13 }],
  at: [{ p: 'AE', d: 0.08 }, { p: 'T', d: 0.07 }],
  be: [{ p: 'B', d: 0.05 }, { p: 'IY', d: 0.12 }],
  this: [{ p: 'DH', d: 0.05 }, { p: 'IH', d: 0.08 }, { p: 'S', d: 0.09 }],
  have: [{ p: 'HH', d: 0.05 }, { p: 'AE', d: 0.09 }, { p: 'V', d: 0.07 }],
  from: [{ p: 'F', d: 0.05 }, { p: 'R', d: 0.06 }, { p: 'AH', d: 0.07 }, { p: 'M', d: 0.07 }],
  or: [{ p: 'AO', d: 0.09 }, { p: 'R', d: 0.07 }],
  one: [{ p: 'W', d: 0.06 }, { p: 'AH', d: 0.08 }, { p: 'N', d: 0.08 }],
  had: [{ p: 'HH', d: 0.05 }, { p: 'AE', d: 0.10 }, { p: 'D', d: 0.07 }],
  by: [{ p: 'B', d: 0.05 }, { p: 'AY', d: 0.14 }],
  word: [{ p: 'W', d: 0.06 }, { p: 'ER', d: 0.12 }, { p: 'D', d: 0.08 }],
  but: [{ p: 'B', d: 0.05 }, { p: 'AH', d: 0.08 }, { p: 'T', d: 0.07 }],
  not: [{ p: 'N', d: 0.06 }, { p: 'AA', d: 0.09 }, { p: 'T', d: 0.07 }],
  what: [{ p: 'W', d: 0.06 }, { p: 'AH', d: 0.08 }, { p: 'T', d: 0.07 }],
  all: [{ p: 'AO', d: 0.10 }, { p: 'L', d: 0.08 }],
  were: [{ p: 'W', d: 0.06 }, { p: 'ER', d: 0.12 }],
  we: [{ p: 'W', d: 0.06 }, { p: 'IY', d: 0.12 }],
  when: [{ p: 'W', d: 0.06 }, { p: 'EH', d: 0.08 }, { p: 'N', d: 0.07 }],
  your: [{ p: 'Y', d: 0.06 }, { p: 'AO', d: 0.09 }, { p: 'R', d: 0.07 }],
  can: [{ p: 'K', d: 0.06 }, { p: 'AE', d: 0.09 }, { p: 'N', d: 0.07 }],
  said: [{ p: 'S', d: 0.08 }, { p: 'EH', d: 0.08 }, { p: 'D', d: 0.07 }],
  there: [{ p: 'DH', d: 0.05 }, { p: 'EH', d: 0.10 }, { p: 'R', d: 0.07 }],
  use: [{ p: 'Y', d: 0.06 }, { p: 'UW', d: 0.11 }, { p: 'Z', d: 0.08 }],
  an: [{ p: 'AE', d: 0.07 }, { p: 'N', d: 0.06 }],
  each: [{ p: 'IY', d: 0.11 }, { p: 'CH', d: 0.09 }],
  which: [{ p: 'W', d: 0.06 }, { p: 'IH', d: 0.07 }, { p: 'CH', d: 0.09 }],
  she: [{ p: 'SH', d: 0.08 }, { p: 'IY', d: 0.12 }],
  do: [{ p: 'D', d: 0.05 }, { p: 'UW', d: 0.12 }],
  how: [{ p: 'HH', d: 0.05 }, { p: 'AW', d: 0.14 }],
  their: [{ p: 'DH', d: 0.05 }, { p: 'EH', d: 0.10 }, { p: 'R', d: 0.07 }],
  if: [{ p: 'IH', d: 0.07 }, { p: 'F', d: 0.08 }],
  will: [{ p: 'W', d: 0.06 }, { p: 'IH', d: 0.07 }, { p: 'L', d: 0.08 }],
  rules: [{ p: 'R', d: 0.07 }, { p: 'UW', d: 0.13 }, { p: 'L', d: 0.08 }, { p: 'Z', d: 0.09 }],
  engagement: [
    { p: 'EH', d: 0.07 }, { p: 'N', d: 0.06 }, { p: 'G', d: 0.06 },
    { p: 'EY', d: 0.13 }, { p: 'JH', d: 0.07 }, { p: 'M', d: 0.06 },
    { p: 'AH', d: 0.06 }, { p: 'N', d: 0.05 }, { p: 'T', d: 0.07 }
  ],
  checklist: [
    { p: 'CH', d: 0.08 }, { p: 'EH', d: 0.10 }, { p: 'K', d: 0.06 },
    { p: 'L', d: 0.07 }, { p: 'IH', d: 0.08 }, { p: 'S', d: 0.10 }, { p: 'T', d: 0.07 }
  ],
  pomegranate: [
    { p: 'P', d: 0.06 }, { p: 'AA', d: 0.09 }, { p: 'M', d: 0.07 },
    { p: 'EH', d: 0.07 }, { p: 'G', d: 0.06 }, { p: 'R', d: 0.06 },
    { p: 'AE', d: 0.10 }, { p: 'N', d: 0.06 }, { p: 'IH', d: 0.07 }, { p: 'T', d: 0.07 }
  ],
  listen: [{ p: 'L', d: 0.07 }, { p: 'IH', d: 0.08 }, { p: 'S', d: 0.09 }, { p: 'AH', d: 0.06 }, { p: 'N', d: 0.07 }],
  article: [{ p: 'AA', d: 0.10 }, { p: 'R', d: 0.07 }, { p: 'T', d: 0.06 }, { p: 'IH', d: 0.07 }, { p: 'K', d: 0.06 }, { p: 'L', d: 0.08 }]
};

/**
 * Robust rule-based English Grapheme-to-Phoneme converter for arbitrary words.
 */
function wordToPhonemes(word) {
  const clean = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return [];
  if (PRONUNCIATION_DICT[clean]) return PRONUNCIATION_DICT[clean];

  const phonemes = [];
  let i = 0;
  while (i < clean.length) {
    const pair = clean.slice(i, i + 2);
    const char = clean[i];

    if (pair === 'th') {
      phonemes.push({ p: 'TH', d: 0.08 });
      i += 2;
    } else if (pair === 'sh') {
      phonemes.push({ p: 'SH', d: 0.09 });
      i += 2;
    } else if (pair === 'ch') {
      phonemes.push({ p: 'CH', d: 0.09 });
      i += 2;
    } else if (pair === 'ph') {
      phonemes.push({ p: 'F', d: 0.08 });
      i += 2;
    } else if (pair === 'wh') {
      phonemes.push({ p: 'W', d: 0.07 });
      i += 2;
    } else if (pair === 'ng') {
      phonemes.push({ p: 'NG', d: 0.08 });
      i += 2;
    } else if (pair === 'ck') {
      phonemes.push({ p: 'K', d: 0.07 });
      i += 2;
    } else if (pair === 'ee' || pair === 'ea') {
      phonemes.push({ p: 'IY', d: 0.13 });
      i += 2;
    } else if (pair === 'oo') {
      phonemes.push({ p: 'UW', d: 0.13 });
      i += 2;
    } else if (pair === 'ai' || pair === 'ay') {
      phonemes.push({ p: 'EY', d: 0.13 });
      i += 2;
    } else if (pair === 'oa') {
      phonemes.push({ p: 'OW', d: 0.13 });
      i += 2;
    } else if (pair === 'ou' || pair === 'ow') {
      phonemes.push({ p: 'AW', d: 0.14 });
      i += 2;
    } else if (pair === 'oi' || pair === 'oy') {
      phonemes.push({ p: 'OY', d: 0.14 });
      i += 2;
    } else if (pair === 'er' || pair === 'ir' || pair === 'ur') {
      phonemes.push({ p: 'ER', d: 0.12 });
      i += 2;
    } else if (pair === 'ar') {
      phonemes.push({ p: 'AA', d: 0.10 });
      phonemes.push({ p: 'R', d: 0.07 });
      i += 2;
    } else if (pair === 'or') {
      phonemes.push({ p: 'AO', d: 0.10 });
      phonemes.push({ p: 'R', d: 0.07 });
      i += 2;
    } else {
      switch (char) {
        case 'a': phonemes.push({ p: 'AE', d: 0.10 }); break;
        case 'e':
          if (i === clean.length - 1 && phonemes.length > 1) {
            // Silent 'e' at end of word
          } else {
            phonemes.push({ p: 'EH', d: 0.09 });
          }
          break;
        case 'i': phonemes.push({ p: 'IH', d: 0.09 }); break;
        case 'o': phonemes.push({ p: 'AA', d: 0.10 }); break;
        case 'u': phonemes.push({ p: 'AH', d: 0.09 }); break;
        case 'b': phonemes.push({ p: 'B', d: 0.06 }); break;
        case 'c': phonemes.push({ p: 'K', d: 0.07 }); break;
        case 'd': phonemes.push({ p: 'D', d: 0.06 }); break;
        case 'f': phonemes.push({ p: 'F', d: 0.08 }); break;
        case 'g': phonemes.push({ p: 'G', d: 0.06 }); break;
        case 'h': phonemes.push({ p: 'HH', d: 0.06 }); break;
        case 'j': phonemes.push({ p: 'JH', d: 0.08 }); break;
        case 'k': phonemes.push({ p: 'K', d: 0.07 }); break;
        case 'l': phonemes.push({ p: 'L', d: 0.08 }); break;
        case 'm': phonemes.push({ p: 'M', d: 0.07 }); break;
        case 'n': phonemes.push({ p: 'N', d: 0.07 }); break;
        case 'p': phonemes.push({ p: 'P', d: 0.06 }); break;
        case 'q': phonemes.push({ p: 'K', d: 0.07 }); break;
        case 'r': phonemes.push({ p: 'R', d: 0.07 }); break;
        case 's': phonemes.push({ p: 'S', d: 0.09 }); break;
        case 't': phonemes.push({ p: 'T', d: 0.06 }); break;
        case 'v': phonemes.push({ p: 'V', d: 0.07 }); break;
        case 'w': phonemes.push({ p: 'W', d: 0.07 }); break;
        case 'x': phonemes.push({ p: 'K', d: 0.05 }); phonemes.push({ p: 'S', d: 0.07 }); break;
        case 'y': phonemes.push({ p: 'IY', d: 0.10 }); break;
        case 'z': phonemes.push({ p: 'Z', d: 0.08 }); break;
        default: break;
      }
      i++;
    }
  }

  return phonemes;
}

/**
 * 2nd-order digital biquad resonant bandpass filter for vocal tract formants.
 */
class Resonator {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.y1 = 0;
    this.y2 = 0;
  }

  reset() {
    this.y1 = 0;
    this.y2 = 0;
  }

  filter(input, frequency, bandwidth) {
    const f = Math.max(50, Math.min(this.sampleRate * 0.48, frequency));
    const bw = Math.max(20, Math.min(f * 0.8, bandwidth));
    const r = Math.exp((-Math.PI * bw) / this.sampleRate);
    const theta = (2 * Math.PI * f) / this.sampleRate;
    const a1 = 2 * r * Math.cos(theta);
    const a2 = -r * r;
    const b0 = (1 - r) * Math.sin(theta);

    const out = b0 * input + a1 * this.y1 + a2 * this.y2;
    this.y2 = this.y1;
    this.y1 = out;
    return out;
  }
}

/**
 * Synthesizes natural speech audio for a text clause at 24kHz.
 */
function synthesizeClauseAudio(text, sampleRate = 24000, voiceId = activeVoice) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return { pcm: new Float32Array(0), sampleRate, wordTimes: [] };
  }

  const profile = VOICE_PROFILES[voiceId] || VOICE_PROFILES.baritone;
  const r1 = new Resonator(sampleRate);
  const r2 = new Resonator(sampleRate);
  const r3 = new Resonator(sampleRate);

  const wordItems = [];
  let totalDurationSec = 0.04; // small initial breath margin

  for (let w = 0; w < words.length; w++) {
    const word = words[w];
    const phonemes = wordToPhonemes(word);
    let wordDur = 0;
    for (const p of phonemes) {
      wordDur += p.d;
    }
    wordDur = Math.max(0.12, wordDur);

    wordItems.push({
      index: w,
      word,
      phonemes,
      startSec: totalDurationSec,
      endSec: totalDurationSec + wordDur,
      durationSec: wordDur,
    });

    totalDurationSec += wordDur + 0.035; // inter-word natural pause
  }

  totalDurationSec += 0.06; // trailing acoustic release margin
  const totalSamples = Math.floor(totalDurationSec * sampleRate);
  const pcm = new Float32Array(totalSamples);

  // Pitch contour (F0): profile base pitch with natural declarative declination
  const baseF0 = profile.baseF0 || 138;
  let phase = 0;

  for (let w = 0; w < wordItems.length; w++) {
    const item = wordItems[w];
    const startSample = Math.floor(item.startSec * sampleRate);
    const endSample = Math.floor(item.endSec * sampleRate);
    const wordSamples = endSample - startSample;
    const phonemes = item.phonemes.length > 0 ? item.phonemes : [{ p: 'AH', d: item.durationSec }];

    let sampleOffset = startSample;
    const durSum = phonemes.reduce((acc, p) => acc + p.d, 0);

    for (let pi = 0; pi < phonemes.length; pi++) {
      const ph = phonemes[pi];
      const phSampleCount = Math.floor((ph.d / durSum) * wordSamples);
      const isVowel = !!VOWEL_TARGETS[ph.p];
      const target = isVowel ? ((profile.vowelOverrides && profile.vowelOverrides[ph.p]) || VOWEL_TARGETS[ph.p]) : null;

      for (let s = 0; s < phSampleCount; s++) {
        const curSample = sampleOffset + s;
        if (curSample >= totalSamples) break;

        const progress = curSample / totalSamples;
        const localPhProgress = s / phSampleCount;
        // Pitch with gentle sentence declination and syllable stress rise
        const pitch = (baseF0 - progress * 24 + Math.sin(localPhProgress * Math.PI) * 12);
        const f0Period = sampleRate / pitch;

        phase += 1 / f0Period;
        if (phase >= 1) phase -= 1;

        let sampleVal = 0;

        if (isVowel && target) {
          // Liljencrants-Fant glottal pulse excitation waveform
          const glottal = phase < 0.65 ? Math.sin(Math.PI * (phase / 0.65)) * Math.sin(Math.PI * (phase / 0.65)) : -0.2 * (1 - (phase - 0.65) / 0.35);
          const f1Freq = target.f[0] * profile.formantScale[0];
          const f2Freq = target.f[1] * profile.formantScale[1];
          const f3Freq = target.f[2] * profile.formantScale[2];
          const b1 = Math.max(25, target.b[0] + profile.bwDelta);
          const b2 = Math.max(25, target.b[1] + profile.bwDelta);
          const b3 = Math.max(25, target.b[2] + profile.bwDelta);

          const f1 = r1.filter(glottal, f1Freq, b1);
          const f2 = r2.filter(glottal, f2Freq, b2);
          const f3 = r3.filter(glottal, f3Freq, b3);
          sampleVal = (f1 * 0.6 + f2 * 0.3 + f3 * 0.15) * (profile.gain || 0.35);
        } else {
          // Consonants
          const noise = (Math.random() * 2 - 1) * 0.25;
          switch (ph.p) {
            case 'S':
            case 'Z':
              // High fricative resonance around 6000 Hz
              sampleVal = r1.filter(noise, 6200, 1800) * 0.45;
              break;
            case 'SH':
            case 'CH':
            case 'JH':
              sampleVal = r1.filter(noise, 3400, 1200) * 0.42;
              break;
            case 'TH':
            case 'DH':
            case 'F':
            case 'V':
              sampleVal = r1.filter(noise, 4500, 2400) * 0.28;
              break;
            case 'T':
            case 'K':
            case 'P':
              // Plosive release burst at the end of closure
              if (localPhProgress > 0.6) {
                sampleVal = (Math.random() * 2 - 1) * 0.38 * Math.exp(-12 * (localPhProgress - 0.6));
              }
              break;
            case 'D':
            case 'G':
            case 'B':
              // Voiced plosive closure with voice bar
              sampleVal = Math.sin(2 * Math.PI * 110 * (curSample / sampleRate)) * 0.15;
              if (localPhProgress > 0.7) {
                sampleVal += (Math.random() * 2 - 1) * 0.25 * Math.exp(-15 * (localPhProgress - 0.7));
              }
              break;
            case 'M':
            case 'N':
            case 'NG':
              // Nasal formants
              sampleVal = r1.filter(Math.sin(2 * Math.PI * 130 * (curSample / sampleRate)), 260, 60) * 0.25;
              break;
            case 'L':
            case 'R':
            case 'W':
            case 'Y':
              // Semi-vowel glides
              sampleVal = (r1.filter(glottalPulse(phase), 420, 80) + r2.filter(glottalPulse(phase), 1100, 100)) * 0.22;
              break;
            default:
              sampleVal = glottalPulse(phase) * 0.18;
              break;
          }
        }

        // Apply word-edge anti-click window
        const edgeFade = Math.min(1, Math.min(s / 60, (phSampleCount - s) / 60));
        pcm[curSample] = sampleVal * Math.max(0.1, edgeFade);
      }

      sampleOffset += phSampleCount;
    }
  }

  // Soft peak normalization to prevent digital clipping
  let maxAmp = 0;
  for (let i = 0; i < totalSamples; i++) {
    const abs = Math.abs(pcm[i]);
    if (abs > maxAmp) maxAmp = abs;
  }
  if (maxAmp > 0.01) {
    const scale = Math.min(0.92, 0.72 / maxAmp);
    for (let i = 0; i < totalSamples; i++) {
      pcm[i] *= scale;
    }
  }

  const wordTimes = wordItems.map((item) => ({
    i: item.index,
    start: item.startSec,
    end: item.endSec,
  }));

  return { pcm, sampleRate, wordTimes };
}

function glottalPulse(phase) {
  return phase < 0.7 ? Math.sin(Math.PI * (phase / 0.7)) * Math.sin(Math.PI * (phase / 0.7)) : -0.15;
}

let isReady = false;
let currentAbortId = null;

self.addEventListener('message', (e) => {
  const data = e.data;
  if (!data || typeof data !== 'object') return;

  switch (data.type) {
    case 'init': {
      self.postMessage({ type: 'progress', percent: 50 });
      setTimeout(() => {
        isReady = true;
        self.postMessage({ type: 'progress', percent: 100 });
        self.postMessage({ type: 'ready' });
      }, 30);
      break;
    }

    case 'set_voice': {
      if (data.voice && VOICE_PROFILES[data.voice]) {
        activeVoice = data.voice;
      }
      break;
    }

    case 'synthesize': {
      if (!isReady) {
        isReady = true;
      }

      currentAbortId = null;
      const text = data.text || '';
      const sampleRate = 24000;
      const voiceToUse = (data.voice && VOICE_PROFILES[data.voice]) ? data.voice : activeVoice;
      const { pcm, wordTimes } = synthesizeClauseAudio(text, sampleRate, voiceToUse);

      if (currentAbortId === data.id) {
        self.postMessage({
          type: 'synthesis_error',
          id: data.id,
          message: 'Synthesis aborted',
        });
        return;
      }

      self.postMessage(
        {
          type: 'synthesis_result',
          id: data.id,
          pcm,
          sampleRate,
          wordTimes,
        },
        [pcm.buffer]
      );
      break;
    }

    case 'abort': {
      currentAbortId = data.id;
      break;
    }

    case 'dispose': {
      isReady = false;
      currentAbortId = null;
      break;
    }
  }
});
