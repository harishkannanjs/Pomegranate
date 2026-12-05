import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { normalizeTextForSpeech, highlighterTTS } from '../src/lib/highlighter/tts';

describe('Highlighter Live Text-to-Speech (tts.ts)', () => {
  describe('Mathematical & Scientific Text Normalization', () => {
    it('normalizes derivatives and temperature ramp rates', () => {
      const input = 'Harmonized Thermal Ramp-Rate Limit: dT/dt \\le 2.0^\\circ\\text{C/min}';
      const output = normalizeTextForSpeech(input);
      expect(output).toContain('d T by d t');
      expect(output).toContain('is less than or equal to 2.0 degrees Celsius per minute');
    });

    it('normalizes density-equivalent formulas with fractions and subscripts', () => {
      const input = 'p_{\\text{eff}} = p \\cdot (T_0 / T)';
      const output = normalizeTextForSpeech(input);
      expect(output).toContain('p sub eff');
      expect(output).toContain('equals');
      expect(output).toContain('times');
      expect(output).toContain('T sub 0');
    });

    it('normalizes Paschen breakdown limits with approximations and physical units', () => {
      const input = 'pd_{\\text{min}} \\approx 0.76\\text{ Pa}\\cdot\\text{m}';
      const output = normalizeTextForSpeech(input);
      expect(output).toContain('pd sub min');
      expect(output).toContain('is approximately 0.76 Pascal meters');
    });

    it('normalizes Greek letters, comparisons, and negative temperatures', () => {
      const input = '\\varepsilon \\le 0.05 alodine barrier foil at -55^\\circ\\text{C}';
      const output = normalizeTextForSpeech(input);
      expect(output).toContain('epsilon is less than or equal to 0.05');
      expect(output).toContain('minus 55 degrees Celsius');
    });

    it('normalizes powers, roots, and complex fractions', () => {
      const input = 'V_B = \\frac{B \\cdot d}{\\sqrt{x^2 + y^2}}';
      const output = normalizeTextForSpeech(input);
      expect(output).toContain(
        'V sub B equals fraction B times d over square root of x squared + y squared'
      );
    });

    it('normalizes radio frequency and display telemetry units and multipliers', () => {
      const input = '1–5 µW in direct snow glare (>100,000 lux) and <0.2\\text{ dB} insertion loss';
      const output = normalizeTextForSpeech(input);
      expect(output).toContain('1 to 5 microwatts in direct snow glare');
      expect(output).toContain('greater than 100,000 lux');
      expect(output).toContain('less than 0.2 decibels insertion loss');
    });

    it('normalizes dimensions and battery cell configurations', () => {
      const input = '400×240 px display with 2×2 lithium cells and ~25× conductive path choke';
      const output = normalizeTextForSpeech(input);
      expect(output).toContain('400 by 240 pixels display');
      expect(output).toContain('2 by 2 lithium cells');
      expect(output).toContain('approximately 25 times conductive path choke');
    });

    it('cleans markdown formatting such as links, code, and bolding', () => {
      const input =
        'A production-ready telemetry application built with **React 18** and [Vite](https://vitejs.dev)';
      const output = normalizeTextForSpeech(input);
      expect(output).toBe('A production-ready telemetry application built with React 18 and Vite');
    });

    it('handles empty or whitespace-only inputs cleanly', () => {
      expect(normalizeTextForSpeech('')).toBe('');
      expect(normalizeTextForSpeech('   ')).toBe('');
    });
  });

  describe('LiveHighlighterTTS Controller', () => {
    let mockSpeechSynthesis: any;

    beforeEach(() => {
      mockSpeechSynthesis = {
        speaking: false,
        paused: false,
        cancel: vi.fn(() => {
          mockSpeechSynthesis.speaking = false;
        }),
        speak: vi.fn((utterance: any) => {
          mockSpeechSynthesis.speaking = true;
          if (utterance.onstart) utterance.onstart();
        }),
        getVoices: vi.fn(() => [
          { name: 'Google US English', lang: 'en-US', default: true },
          { name: 'Microsoft David', lang: 'en-US', default: false },
        ]),
        pause: vi.fn(),
        resume: vi.fn(),
      };

      vi.stubGlobal('speechSynthesis', mockSpeechSynthesis);
      vi.stubGlobal(
        'SpeechSynthesisUtterance',
        class MockUtterance {
          text: string;
          lang: string = '';
          voice: any = null;
          rate: number = 1;
          pitch: number = 1;
          onstart: any = null;
          onend: any = null;
          onerror: any = null;
          constructor(text: string) {
            this.text = text;
          }
        }
      );
    });

    afterEach(() => {
      highlighterTTS.stop();
      vi.unstubAllGlobals();
    });

    it('reports supported when speechSynthesis is available on window', () => {
      expect(highlighterTTS.isSupported()).toBe(true);
    });

    it('speaks normalized text and updates playback state', () => {
      const stateListener = vi.fn();
      const unsub = highlighterTTS.subscribe(stateListener);

      const ok = highlighterTTS.speak('dT/dt \\le 2.0^\\circ\\text{C/min}', 'hl-sample');
      expect(ok).toBe(true);
      expect(mockSpeechSynthesis.speak).toHaveBeenCalled();
      expect(highlighterTTS.getState().isSpeaking).toBe(true);
      expect(highlighterTTS.getState().activeId).toBe('hl-sample');

      unsub();
    });

    it('acts as a toggle: stops speech when invoked with the same active ID', () => {
      highlighterTTS.speak('First passage', 'hl-same');
      expect(highlighterTTS.getState().isSpeaking).toBe(true);

      const okAgain = highlighterTTS.speak('First passage', 'hl-same');
      expect(okAgain).toBe(false);
      expect(highlighterTTS.getState().isSpeaking).toBe(false);
      expect(mockSpeechSynthesis.cancel).toHaveBeenCalled();
    });

    it('switches to new passage cleanly when invoked with different ID', () => {
      highlighterTTS.speak('First passage', 'hl-1');
      expect(highlighterTTS.getState().activeId).toBe('hl-1');

      highlighterTTS.speak('Second passage', 'hl-2');
      expect(highlighterTTS.getState().activeId).toBe('hl-2');
      expect(highlighterTTS.getState().isSpeaking).toBe(true);
    });

    it('pauses article player element if playing', () => {
      const mockAudio = {
        paused: false,
        pause: vi.fn(),
      };
      vi.stubGlobal('document', {
        getElementById: vi.fn((id: string) => (id === 'audio-player-element' ? mockAudio : null)),
      });

      highlighterTTS.speak('Testing audio pause', 'hl-audio-pause');
      expect(mockAudio.pause).toHaveBeenCalled();
    });
  });
});
