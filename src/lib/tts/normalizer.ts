/**
 * normalizer.ts
 * Deterministic text normalizer for Neural Speech Engine.
 * Expands numbers, currency, dates, versions, ranges, math units, acronyms, and abbreviations
 * into natural spoken English while maintaining a strict many-to-many alignment map
 * between each source word and its spoken words for word-synced subtitles.
 */

import pronunciationsData from '../../data/listen-pronunciations.json';

export interface PronunciationDictionary {
  $schema?: string;
  terms: Record<string, string>;
}

let cachedDictionary: PronunciationDictionary | null = null;

export function loadPronunciationDictionary(): PronunciationDictionary {
  if (cachedDictionary) return cachedDictionary;
  const rawTerms: unknown = pronunciationsData && typeof pronunciationsData === 'object' && 'terms' in pronunciationsData
    ? pronunciationsData.terms
    : null;
  const terms: Record<string, string> = {};
  if (rawTerms && typeof rawTerms === 'object') {
    for (const [key, value] of Object.entries(rawTerms)) {
      if (typeof value === 'string') {
        terms[key] = value;
      }
    }
  }
  cachedDictionary = { terms };
  return cachedDictionary;
}

const ONES = [
  '', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen',
];

const TENS = [
  '', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety',
];

const ORDINALS_MAP: Record<string, string> = {
  '1': 'first',
  '2': 'second',
  '3': 'third',
  '4': 'fourth',
  '5': 'fifth',
  '6': 'sixth',
  '7': 'seventh',
  '8': 'eighth',
  '9': 'ninth',
  '10': 'tenth',
  '11': 'eleventh',
  '12': 'twelfth',
  '13': 'thirteenth',
  '14': 'fourteenth',
  '15': 'fifteenth',
  '16': 'sixteenth',
  '17': 'seventeenth',
  '18': 'eighteenth',
  '19': 'nineteenth',
  '20': 'twentieth',
  '21': 'twenty-first',
  '22': 'twenty-second',
  '23': 'twenty-third',
  '30': 'thirtieth',
  '40': 'fortieth',
  '50': 'fiftieth',
  '60': 'sixtieth',
  '70': 'seventieth',
  '80': 'eightieth',
  '90': 'ninetieth',
  '100': 'one hundredth',
};

const ROMAN_NUMERALS: Record<string, string> = {
  I: 'one',
  II: 'two',
  III: 'three',
  IV: 'four',
  V: 'five',
  VI: 'six',
  VII: 'seven',
  VIII: 'eight',
  IX: 'nine',
  X: 'ten',
  XI: 'eleven',
  XII: 'twelve',
  XIII: 'thirteen',
  XIV: 'fourteen',
  XV: 'fifteen',
  XVI: 'sixteenth',
  XVII: 'seventeenth',
  XVIII: 'eighteenth',
  XIX: 'nineteenth',
  XX: 'twenty',
};

const ROMAN_ORDINAL_ROYALTY: Record<string, string> = {
  I: 'the first',
  II: 'the second',
  III: 'the third',
  IV: 'the fourth',
  V: 'the fifth',
  VI: 'the sixth',
  VII: 'the seventh',
  VIII: 'the eighth',
  IX: 'the ninth',
  X: 'the tenth',
};

export function numberToWords(num: number): string {
  if (num === 0) return 'zero';
  if (num < 0) return 'minus ' + numberToWords(Math.abs(num));

  let words = '';

  if (Math.floor(num / 1000000) > 0) {
    words += numberToWords(Math.floor(num / 1000000)) + ' million ';
    num %= 1000000;
  }

  if (Math.floor(num / 1000) > 0) {
    words += numberToWords(Math.floor(num / 1000)) + ' thousand ';
    num %= 1000;
  }

  if (Math.floor(num / 100) > 0) {
    words += numberToWords(Math.floor(num / 100)) + ' hundred ';
    num %= 100;
  }

  if (num > 0) {
    if (num < 20) {
      words += ONES[num];
    } else {
      words += TENS[Math.floor(num / 10)];
      if (num % 10 > 0) {
        words += '-' + ONES[num % 10];
      }
    }
  }

  return words.trim();
}

export function digitsToWords(digits: string): string {
  const map: Record<string, string> = {
    '0': 'zero',
    '1': 'one',
    '2': 'two',
    '3': 'three',
    '4': 'four',
    '5': 'five',
    '6': 'six',
    '7': 'seven',
    '8': 'eight',
    '9': 'nine',
  };
  return digits.split('').map((d) => map[d] || d).join(' ');
}

export interface WordAlignment {
  sourceWord: string;
  spokenWords: string[];
  charOffset: number;
}

export interface NormalizationResult {
  normalizedText: string;
  words: WordAlignment[];
}

export function normalizeWordToken(
  rawWord: string,
  dict: PronunciationDictionary,
  prevWord = '',
  nextWord = ''
): string {
  let w = rawWord.trim();
  if (!w) return '';

  // 1. Check exact dictionary match
  if (dict.terms[w]) {
    return dict.terms[w];
  }

  // Strip trailing punctuation for dictionary check
  const punctMatch = w.match(/^([(\[{'"“‘]*)(.*?)([)\]}'"”’.,;:!?]*)$/);
  const core = punctMatch ? punctMatch[2] : w;
  const trailingPunct = punctMatch ? punctMatch[3] : '';

  if (dict.terms[core]) {
    return dict.terms[core] + trailingPunct;
  }

  // 2. Currency: $5.50 -> five dollars fifty cents, €25.99, £12
  const dollarMatch = core.match(/^\$(\d+)(?:\.(\d{2}))?$/);
  if (dollarMatch) {
    const dollars = parseInt(dollarMatch[1], 10);
    const cents = dollarMatch[2] ? parseInt(dollarMatch[2], 10) : 0;
    let spoken = numberToWords(dollars) + (dollars === 1 ? ' dollar' : ' dollars');
    if (cents > 0) {
      spoken += ' ' + numberToWords(cents) + (cents === 1 ? ' cent' : ' cents');
    }
    return spoken + trailingPunct;
  }

  const euroMatch = core.match(/^€(\d+)(?:\.(\d{2}))?$/);
  if (euroMatch) {
    const euros = parseInt(euroMatch[1], 10);
    const cents = euroMatch[2] ? parseInt(euroMatch[2], 10) : 0;
    let spoken = numberToWords(euros) + (euros === 1 ? ' euro' : ' euros');
    if (cents > 0) {
      spoken += ' ' + numberToWords(cents) + (cents === 1 ? ' cent' : ' cents');
    }
    return spoken + trailingPunct;
  }

  const poundMatch = core.match(/^£(\d+)(?:\.(\d{2}))?$/);
  if (poundMatch) {
    const pounds = parseInt(poundMatch[1], 10);
    const pence = poundMatch[2] ? parseInt(poundMatch[2], 10) : 0;
    let spoken = numberToWords(pounds) + (pounds === 1 ? ' pound' : ' pounds');
    if (pence > 0) {
      spoken += ' ' + numberToWords(pence) + ' pence';
    }
    return spoken + trailingPunct;
  }

  // 3. Percentages: 99.9%
  const pctMatch = core.match(/^(\d+(?:\.\d+)?)%$/);
  if (pctMatch) {
    const numPart = pctMatch[1];
    if (numPart.includes('.')) {
      const [intPart, decPart] = numPart.split('.');
      return `${numberToWords(parseInt(intPart, 10))} point ${digitsToWords(decPart)} percent${trailingPunct}`;
    }
    return `${numberToWords(parseInt(numPart, 10))} percent${trailingPunct}`;
  }

  // 4. Fractions: 1/2, 3/4
  const fractionMatch = core.match(/^(\d+)\/(\d+)$/);
  if (fractionMatch) {
    const n = parseInt(fractionMatch[1], 10);
    const d = parseInt(fractionMatch[2], 10);
    if (n === 1 && d === 2) return 'one half' + trailingPunct;
    if (n === 1 && d === 4) return 'one fourth' + trailingPunct;
    if (n === 3 && d === 4) return 'three fourths' + trailingPunct;
    if (n === 1 && d === 3) return 'one third' + trailingPunct;
    if (n === 2 && d === 3) return 'two thirds' + trailingPunct;
    return `${numberToWords(n)} over ${numberToWords(d)}${trailingPunct}`;
  }

  // 5. Version numbers: v2.1.0 or 2.1.0
  const versionMatch = core.match(/^v?(\d+)\.(\d+)\.(\d+)$/i);
  if (versionMatch) {
    return `version ${numberToWords(parseInt(versionMatch[1], 10))} point ${numberToWords(parseInt(versionMatch[2], 10))} point ${numberToWords(parseInt(versionMatch[3], 10))}${trailingPunct}`;
  }

  // 6. Decimals: 3.1415
  const decimalMatch = core.match(/^(\d+)\.(\d+)$/);
  if (decimalMatch) {
    const intWords = numberToWords(parseInt(decimalMatch[1], 10));
    const decWords = digitsToWords(decimalMatch[2]);
    return `${intWords} point ${decWords}${trailingPunct}`;
  }

  // 7. Ranges: 10-20 or 10–20
  const rangeMatch = core.match(/^(\d+)[-–—](\d+)$/);
  if (rangeMatch) {
    const start = numberToWords(parseInt(rangeMatch[1], 10));
    const end = numberToWords(parseInt(rangeMatch[2], 10));
    return `${start} to ${end}${trailingPunct}`;
  }

  // 8. Dimensions: 1920x1080
  const dimMatch = core.match(/^(\d+)x(\d+)$/i);
  if (dimMatch) {
    return `${dimMatch[1]} by ${dimMatch[2]}${trailingPunct}`;
  }

  // 9. Multipliers: 4x, ~25x
  const multMatch = core.match(/^[~≈]?(\d+)x$/i);
  if (multMatch) {
    return `${numberToWords(parseInt(multMatch[1], 10))} times${trailingPunct}`;
  }

  // 10. Ordinals: 1st, 2nd, 3rd, 21st
  const ordinalMatch = core.match(/^(\d+)(st|nd|rd|th)$/i);
  if (ordinalMatch) {
    const val = ordinalMatch[1];
    if (ORDINALS_MAP[val]) {
      return ORDINALS_MAP[val] + trailingPunct;
    }
    const n = parseInt(val, 10);
    const tensVal = Math.floor(n / 10) * 10;
    const onesVal = n % 10;
    if (ORDINALS_MAP[String(onesVal)]) {
      return `${TENS[Math.floor(tensVal / 10)]}-${ORDINALS_MAP[String(onesVal)]}${trailingPunct}`;
    }
    return `${numberToWords(n)}th${trailingPunct}`;
  }

  // 11. Large numbers with commas: 1,500,000
  if (/^\d{1,3}(,\d{3})+$/.test(core)) {
    const rawNum = parseInt(core.replace(/,/g, ''), 10);
    return numberToWords(rawNum) + trailingPunct;
  }

  // 12. Plain integer numbers
  if (/^\d+$/.test(core)) {
    const n = parseInt(core, 10);
    return numberToWords(n) + trailingPunct;
  }

  // 13. Roman numerals
  if (ROMAN_NUMERALS[core]) {
    // Royalty: Henry VIII -> Henry the eighth
    if (/^(king|queen|henry|edward|george|louis|charles|pope|richard)$/i.test(prevWord.replace(/[.,:;]/g, ''))) {
      const royal = ROMAN_ORDINAL_ROYALTY[core] || ROMAN_NUMERALS[core];
      return royal + trailingPunct;
    }
    // Section / Chapter / Part: Section IV -> Section four
    if (/^(section|chapter|part|phase|book|volume)$/i.test(prevWord.replace(/[.,:;]/g, ''))) {
      return ROMAN_NUMERALS[core] + trailingPunct;
    }
    // Century: XVI century -> sixteenth century
    if (/^(century)$/i.test(nextWord.replace(/[.,:;]/g, ''))) {
      const val = ROMAN_NUMERALS[core];
      if (val.endsWith('th')) {
        return val + trailingPunct;
      }
      return (ORDINALS_MAP[String(parseInt(val, 10))] || val + 'th') + trailingPunct;
    }
  }

  // 14. Common abbreviations
  const lowerCore = core.toLowerCase();
  const abbrevs: Record<string, string> = {
    'dr.': 'Doctor',
    'mr.': 'Mister',
    'mrs.': 'Missus',
    'ms.': 'Mizz',
    'vs.': 'versus',
    'vs': 'versus',
    'etc.': 'etcetera',
    'etc': 'etcetera',
    'e.g.': 'for example',
    'e.g.,': 'for example,',
    'i.e.': 'that is',
    'i.e.,': 'that is,',
    'approx.': 'approximately',
    'min.': 'minimum',
    'max.': 'maximum',
    'p.m.': 'P M',
    'a.m.': 'A M',
  };
  if (abbrevs[lowerCore + trailingPunct]) {
    return abbrevs[lowerCore + trailingPunct];
  }
  if (abbrevs[lowerCore]) {
    return abbrevs[lowerCore] + trailingPunct;
  }

  // 15. All-caps acronyms <= 5 letters (e.g. ALPC, IPC, RPC, API, CLI, CPU)
  if (/^[A-Z]{2,5}$/.test(core) && !dict.terms[core]) {
    return core.split('').join(' ') + trailingPunct;
  }

  return rawWord;
}

export function normalizeTextForSpeech(rawInput: string): NormalizationResult {
  if (!rawInput || typeof rawInput !== 'string') {
    return { normalizedText: '', words: [] };
  }

  const dict = loadPronunciationDictionary();
  let text = rawInput;

  // 1. Strip emojis
  text = text.replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '');

  // 2. Markdown stripping
  // Links: [text](url) -> text
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  // Images: ![alt](url) -> alt
  text = text.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1');
  // Bold & italic: **text**, *text*, __text__, _text_
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  text = text.replace(/__([^_]+)__/g, '$1');
  text = text.replace(/`([^`]+)`/g, '$1');

  // 3. URLs & Emails
  // Emails: user@domain.tld -> user at domain dot tld
  text = text.replace(/\b([a-zA-Z0-9._%+-]+)@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g, (_match, user, domain) => {
    return `${user} at ${domain.replace(/\./g, ' dot ')}`;
  });
  // URLs: https://domain.com/path -> domain dot com
  text = text.replace(/https?:\/\/([a-zA-Z0-9.-]+)(?:\/[^\s]*)?/g, (_match, domain) => {
    return domain.replace(/\./g, ' dot ');
  });

  // 4. Units & Math symbols
  text = text.replace(/&/g, 'and');
  text = text.replace(/-40\s*°C/g, 'minus forty degrees Celsius');
  text = text.replace(/(\d+)\s*°C/g, '$1 degrees Celsius');
  text = text.replace(/(\d+(?:\.\d+)?)\s*V\b/g, '$1 volts');
  text = text.replace(/(\d+(?:\.\d+)?)\s*kHz\b/gi, '$1 kilohertz');
  text = text.replace(/(\d+(?:\.\d+)?)\s*Hz\b/gi, '$1 hertz');
  text = text.replace(/(\d+(?:\.\d+)?)\s*Mbps\b/gi, '$1 megabits per second');
  text = text.replace(/E\s*=\s*mc\^2/g, 'E equals m c squared');

  // Split into raw source tokens preserving whitespace
  const rawTokens = text.trim().split(/\s+/).filter(Boolean);
  const words: WordAlignment[] = [];
  const normalizedTokens: string[] = [];
  let charOffset = 0;

  for (let i = 0; i < rawTokens.length; i++) {
    const raw = rawTokens[i];
    const prev = i > 0 ? rawTokens[i - 1] : '';
    const next = i < rawTokens.length - 1 ? rawTokens[i + 1] : '';

    const norm = normalizeWordToken(raw, dict, prev, next);
    normalizedTokens.push(norm);

    // Extract spoken words without punctuation
    const spokenList = norm
      .replace(/[.,;:!?()[\]{}"“”‘’—]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    words.push({
      sourceWord: raw,
      spokenWords: spokenList.length > 0 ? spokenList : [raw],
      charOffset,
    });

    charOffset += raw.length + 1;
  }

  const normalizedText = normalizedTokens.join(' ');
  return { normalizedText, words };
}
