import { describe, it, expect } from 'vitest';
import { normalizeTextForSpeech, loadPronunciationDictionary } from '../src/lib/tts/normalizer';

describe('TextNormalizer (Speech Text Processing & Alignment)', () => {
  it('loads and validates pronunciation dictionary with Zod', () => {
    const dict = loadPronunciationDictionary();
    expect(dict).toBeDefined();
    expect(dict.terms['Pomegranate']).toBe('Pom-eh-gran-it');
    expect(dict.terms['KaTeX']).toBe('Kah-tech');
    expect(dict.terms['Zod']).toBe('Zod');
    expect(dict.terms['Astro']).toBe('As-tro');
  });

  describe('Currency & Numbers', () => {
    it('normalizes dollar amounts with cents', () => {
      const res = normalizeTextForSpeech('The subscription costs $5.50 per month.');
      expect(res.normalizedText).toContain('five dollars fifty cents');
    });

    it('normalizes whole dollar amounts', () => {
      const res = normalizeTextForSpeech('Total balance is $100.');
      expect(res.normalizedText).toContain('one hundred dollars');
    });

    it('normalizes euros and pounds', () => {
      const resEur = normalizeTextForSpeech('Price is €25.99.');
      expect(resEur.normalizedText).toContain('twenty-five euros ninety-nine cents');

      const resGbp = normalizeTextForSpeech('Fee is £12.');
      expect(resGbp.normalizedText).toContain('twelve pounds');
    });

    it('normalizes thousands with commas', () => {
      const res = normalizeTextForSpeech('Over 1,500,000 visitors arrived.');
      expect(res.normalizedText).toContain('one million five hundred thousand');
    });

    it('normalizes decimals', () => {
      const res = normalizeTextForSpeech('Pi is approximately 3.1415.');
      expect(res.normalizedText).toContain('three point one four one five');
    });
  });

  describe('Ordinals & Fractions', () => {
    it('normalizes simple ordinals', () => {
      const res = normalizeTextForSpeech('1st, 2nd, 3rd, and 4th place.');
      expect(res.normalizedText).toContain('first, second, third, and fourth place');
    });

    it('normalizes multi-digit ordinals', () => {
      const res = normalizeTextForSpeech('Celebrating our 21st anniversary.');
      expect(res.normalizedText).toContain('twenty-first anniversary');
    });

    it('normalizes fractions', () => {
      const res = normalizeTextForSpeech('About 1/2 of all users and 3/4 of nodes.');
      expect(res.normalizedText).toContain('one half');
      expect(res.normalizedText).toContain('three fourths');
    });
  });

  describe('Percentages, Ranges & Versions', () => {
    it('normalizes percentages', () => {
      const res = normalizeTextForSpeech('System achieved 99.9% uptime.');
      expect(res.normalizedText).toContain('ninety-nine point nine percent');
    });

    it('normalizes ranges with hyphens and em dashes', () => {
      const res1 = normalizeTextForSpeech('Serving 10-20 requests per second.');
      expect(res1.normalizedText).toContain('ten to twenty requests per second');

      const res2 = normalizeTextForSpeech('Latency was 5–15 ms.');
      expect(res2.normalizedText).toContain('five to fifteen');
    });

    it('normalizes version numbers', () => {
      const res = normalizeTextForSpeech('Upgrading to Pomegranate v2.1.0 today.');
      expect(res.normalizedText).toContain('version two point one point zero');
    });
  });

  describe('Abbreviations & Punctuation', () => {
    it('normalizes common abbreviations in prose', () => {
      const res = normalizeTextForSpeech('Dr. Smith arrived at 10 a.m. vs. 11 a.m. etc.');
      expect(res.normalizedText).toContain('Doctor Smith');
      expect(res.normalizedText).toContain('versus');
      expect(res.normalizedText).toContain('etcetera');
    });

    it('normalizes Latin abbreviations e.g. and i.e.', () => {
      const res = normalizeTextForSpeech('Use SSGs (e.g. Astro, i.e. static generation).');
      expect(res.normalizedText).toContain('for example');
      expect(res.normalizedText).toContain('that is');
    });

    it('does not split sentences on middle abbreviations', () => {
      const res = normalizeTextForSpeech('Dr. Who saved the world.');
      expect(res.normalizedText).toContain('Doctor Who saved the world');
    });
  });

  describe('Acronyms & Pronunciation Dictionary', () => {
    it('spells out short all-caps acronyms', () => {
      const res = normalizeTextForSpeech('Testing the ALPC IPC RPC channel.');
      expect(res.normalizedText).toContain('A L P C');
      expect(res.normalizedText).toContain('I P C');
      expect(res.normalizedText).toContain('R P C');
    });

    it('applies pronunciation dictionary entries', () => {
      const res = normalizeTextForSpeech('Querying SQL database with NASA telemetry.');
      expect(res.normalizedText).toContain('Sequel');
      expect(res.normalizedText).toContain('Na-sah');
    });

    it('pronounces project-specific terms cleanly', () => {
      const res = normalizeTextForSpeech('Pomegranate blog with Astro and KaTeX math.');
      expect(res.normalizedText).toContain('Pom-eh-gran-it');
      expect(res.normalizedText).toContain('As-tro');
      expect(res.normalizedText).toContain('Kah-tech');
    });
  });

  describe('URLs, Emails & Clean Speech', () => {
    it('simplifies URLs to domain representation', () => {
      const res = normalizeTextForSpeech('Visit https://pomegranate.dev/blog?id=42 for info.');
      expect(res.normalizedText).toContain('pomegranate dot dev');
      expect(res.normalizedText).not.toContain('?id=42');
    });

    it('normalizes email addresses', () => {
      const res = normalizeTextForSpeech('Contact security@pomegranate.dev for reports.');
      expect(res.normalizedText).toContain('security at pomegranate dot dev');
    });

    it('strips markdown formatting and emojis', () => {
      const res = normalizeTextForSpeech(
        'Hello **world**! 🚀 Check [this link](https://example.com).'
      );
      expect(res.normalizedText).toContain('Hello world! Check this link.');
      expect(res.normalizedText).not.toContain('**');
      expect(res.normalizedText).not.toContain('🚀');
    });

    it('normalizes ampersands', () => {
      const res = normalizeTextForSpeech('Research & Development');
      expect(res.normalizedText).toContain('Research and Development');
    });
  });

  describe('Roman Numerals in Context', () => {
    it('normalizes Roman numerals after Section or Chapter', () => {
      const res = normalizeTextForSpeech('Section IV: King Henry VIII in XVI century.');
      expect(res.normalizedText).toContain('Section four');
      expect(res.normalizedText).toContain('Henry the eighth');
      expect(res.normalizedText).toContain('sixteenth century');
    });
  });

  describe('Mathematical & Physical Units', () => {
    it('normalizes temperature and electrical units', () => {
      const res = normalizeTextForSpeech('Cooled to -40 °C with 3.3V power at 500 kHz.');
      expect(res.normalizedText).toContain('minus forty degrees Celsius');
      expect(res.normalizedText).toContain('three point three volts');
      expect(res.normalizedText).toContain('five hundred kilohertz');
    });

    it('normalizes dimensions and frequencies', () => {
      const res = normalizeTextForSpeech('A 1920x1080 display running at 60 Hz.');
      expect(res.normalizedText).toContain('1920 by 1080');
      expect(res.normalizedText).toContain('sixty hertz');
    });
  });

  describe('Source Word to Spoken Words Mapping Integrity', () => {
    it('preserves a complete many-to-many alignment map for highlighting', () => {
      const text = 'The price was $5.50 on 2026-11-02.';
      const res = normalizeTextForSpeech(text);

      expect(res.words.length).toBeGreaterThan(0);
      // Every source word must be accounted for
      const sourceWords = text.trim().split(/\s+/);
      expect(res.words.length).toBe(sourceWords.length);

      // '$5.50' expands to multiple spoken words
      const dollarEntry = res.words.find((w) => w.sourceWord === '$5.50');
      expect(dollarEntry).toBeDefined();
      expect(dollarEntry!.spokenWords).toEqual(['five', 'dollars', 'fifty', 'cents']);
    });
  });
});
