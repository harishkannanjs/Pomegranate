import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  KITTEN_NANO_VOICES,
  KOKORO_HD_VOICES,
  listDistinctSystemVoices,
  resolvePreferredVoice,
  resolveSystemVoice,
  buildWeightedWordTimes,
  cleanSystemVoiceLabel,
  formatBytesCompact,
  buildSampleText,
} from '../src/lib/tts/voices';

function makeVoice(
  partial: Partial<SpeechSynthesisVoice> & { name: string; lang: string }
): SpeechSynthesisVoice {
  return {
    voiceURI: partial.voiceURI ?? partial.name,
    default: partial.default ?? false,
    localService: partial.localService ?? true,
    ...partial,
  } as SpeechSynthesisVoice;
}

describe('Unified Voice Registry (src/lib/tts/voices.ts)', () => {
  it('defines 8 distinct KittenTTS Nano voices and 11 distinct Kokoro-82M HD voices with personalized samples', () => {
    expect(KITTEN_NANO_VOICES).toHaveLength(8);
    expect(new Set(KITTEN_NANO_VOICES.map((v) => v.id)).size).toBe(8);
    expect(new Set(KITTEN_NANO_VOICES.map((v) => v.voiceKey)).size).toBe(8);
    for (const v of KITTEN_NANO_VOICES) {
      expect(v.sampleText).toBe(buildSampleText(v.label));
    }

    expect(KOKORO_HD_VOICES).toHaveLength(11);
    expect(new Set(KOKORO_HD_VOICES.map((v) => v.id)).size).toBe(11);
    expect(new Set(KOKORO_HD_VOICES.map((v) => v.voiceKey)).size).toBe(11);
  });

  it('deduplicates offline Windows SAPI voices to strictly 2 distinct entries (never fake clones)', () => {
    const windowsVoices = [
      makeVoice({
        name: 'Microsoft David Desktop - English (United States)',
        lang: 'en-US',
        localService: true,
        default: true,
      }),
      makeVoice({
        name: 'Microsoft Zira Desktop - English (United States)',
        lang: 'en-US',
        localService: true,
      }),
      // Duplicate entry sharing voiceURI
      makeVoice({
        name: 'Microsoft David Desktop - English (United States)',
        voiceURI: 'Microsoft David Desktop - English (United States)',
        lang: 'en-US',
        localService: true,
      }),
    ];

    const list = listDistinctSystemVoices(windowsVoices, { englishOnly: true });
    expect(list).toHaveLength(2);
    expect(list.map((v) => v.label)).toEqual(['David', 'Zira']);
    expect(list.every((v) => v.badge === 'US · Local')).toBe(true);
  });

  it('exposes both Local and Online browser voices with accurate Local/Online badges and sorts local first', () => {
    const voices = [
      makeVoice({
        name: 'Microsoft Sonia Online (Natural) - English (United Kingdom)',
        lang: 'en-GB',
        localService: false,
      }),
      makeVoice({
        name: 'Microsoft Ryan Online (Natural) - English (United Kingdom)',
        lang: 'en-GB',
        localService: false,
      }),
      makeVoice({
        name: 'Microsoft Zira Desktop - English (United States)',
        lang: 'en-US',
        localService: true,
      }),
      makeVoice({
        name: 'Microsoft David Desktop - English (United States)',
        lang: 'en-US',
        localService: true,
        default: true,
      }),
      makeVoice({ name: 'Google Deutsch', lang: 'de-DE', localService: false }),
    ];

    const list = listDistinctSystemVoices(voices, { englishOnly: true });
    expect(list).toHaveLength(4);
    expect(list[0]).toMatchObject({ label: 'David', badge: 'US · Local', tier: 'system-local' });
    expect(list[1]).toMatchObject({ label: 'Zira', badge: 'US · Local', tier: 'system-local' });
    expect(list[2]).toMatchObject({ label: 'Ryan', badge: 'UK · Online', tier: 'system-online' });
    expect(list[3]).toMatchObject({ label: 'Sonia', badge: 'UK · Online', tier: 'system-online' });
  });

  it('migrates legacy saved voice IDs (baritone, alto, british, tenor) cleanly', () => {
    const voices = [
      makeVoice({
        name: 'Microsoft David Desktop',
        lang: 'en-US',
        localService: true,
        default: true,
      }),
      makeVoice({ name: 'Microsoft Zira Desktop', lang: 'en-US', localService: true }),
      makeVoice({ name: 'Microsoft Sonia Online (Natural)', lang: 'en-GB', localService: false }),
    ];

    expect(resolveSystemVoice('baritone', voices)?.name).toBe('Microsoft David Desktop');
    expect(resolveSystemVoice('alto', voices)?.name).toBe('Microsoft Zira Desktop');
    expect(resolveSystemVoice('british', voices)?.name).toBe('Microsoft Sonia Online (Natural)');
    expect(resolveSystemVoice('tenor', voices)?.name).toBe('Microsoft David Desktop');

    // When neural packs are ready, legacy IDs upgrade to distinct neural voices
    expect(
      resolvePreferredVoice('baritone', { nanoReady: true, kokoroReady: false, systemVoices: [] })
        ?.id
    ).toBe('kitten:bruno');
    expect(
      resolvePreferredVoice('alto', { nanoReady: true, kokoroReady: false, systemVoices: [] })?.id
    ).toBe('kitten:bella');
    expect(
      resolvePreferredVoice('british', { nanoReady: false, kokoroReady: true, systemVoices: [] })
        ?.id
    ).toBe('kokoro:bm_george');
  });

  it('sanitizes verbose OS labels and formats byte sizes compactly', () => {
    expect(cleanSystemVoiceLabel('Microsoft Aria Online (Natural) - English (United States)')).toBe(
      'Aria'
    );
    expect(formatBytesCompact(0)).toBe('0 B');
    expect(formatBytesCompact(512)).toBe('512 B');
    expect(formatBytesCompact(2048)).toBe('2.0 KB');
    expect(formatBytesCompact(27649561)).toBe('26.4 MB');
  });

  it('computes monotonic weighted wordTimes spanning exact audio duration', () => {
    const wt = buildWeightedWordTimes('Hello world, testing audio.', 4.0);
    expect(wt).toHaveLength(4);
    expect(wt[0].start).toBe(0);
    expect(wt[wt.length - 1].end).toBeCloseTo(4.0, 5);
    for (let i = 1; i < wt.length; i++) {
      expect(wt[i].start).toBeCloseTo(wt[i - 1].end, 5);
      expect(wt[i].end).toBeGreaterThan(wt[i].start);
    }
  });

  it('keeps dead stubs removed and zero hardcoded legacy voice cards in AudioReader.astro', () => {
    expect(fs.existsSync(path.resolve(process.cwd(), 'src/lib/tts/worker.ts'))).toBe(false);
    expect(fs.existsSync(path.resolve(process.cwd(), 'public/tts/v1/worker.js'))).toBe(false);

    const astroSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AudioReader.astro'),
      'utf-8'
    );
    expect(astroSrc).not.toContain('data-voice-id="baritone"');
    expect(astroSrc).not.toContain('data-voice-id="tenor"');
    expect(astroSrc).not.toContain('Warm Baritone');
    expect(astroSrc).not.toContain('Natural Tenor');
  });
});
