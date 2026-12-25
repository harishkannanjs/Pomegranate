import { describe, it, expect } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import AudioReader from '../src/components/AudioReader.astro';

describe('AudioReader Component Rendering & UI', () => {
  it('renders narration player, timings scripts, and controls with zero SYNC or subtitle download buttons', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(AudioReader, {
      props: {
        postSlug: 'standalone/STDA',
      },
    });

    // 1. Root container and native audio
    expect(result).toContain('id="audio-reader-container"');
    expect(result).toContain('id="audio-player-element"');

    // 2. Serialized timing data scripts
    expect(result).toContain('id="audio-timing-data"');
    expect(result).toContain('id="audio-timings-units"');

    // 3. Verifies complete removal of SYNC follow button and subtitle download link
    expect(result).not.toContain('id="audio-reader-follow-btn"');
    expect(result).not.toContain('SYNC');
    expect(result).not.toContain('Auto-scroll follow');
    expect(result).not.toContain('id="audio-reader-vtt-download"');
    expect(result).not.toContain('Download subtitles');

    // 4. Speed, scrub bar, and stop buttons
    expect(result).toContain('id="audio-reader-speed-btn"');
    expect(result).toContain('id="audio-reader-seek-bar"');
    expect(result).toContain('id="audio-reader-stop-btn"');
  });

  it('renders nothing when post is a ghost test fixture (graceful absence)', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(AudioReader, {
      props: {
        postSlug: 'nonexistent/ghost-post-9999',
      },
    });

    expect(result.trim()).toBe('');
  });

  it('contains zero speechSynthesis calls in component bundle', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(AudioReader, {
      props: {
        postSlug: 'standalone/welcome-to-pomegranate',
      },
    });

    expect(result).not.toContain('speechSynthesis');
    expect(result).not.toContain('.speak(');
  });

  it('embeds exact word-span targeting in handlePartButtonClick without block index drift', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(AudioReader, {
      props: {
        postSlug: 'standalone/STDA',
      },
    });

    // Verifies that handlePartButtonClick inspects .speech-word[data-u] directly inside the clicked block
    expect(result).toContain('.speech-word[data-u]');

    // Verifies that getReadableBlocks queries prose directly without rogue titleEl unshift
    expect(result).not.toContain('blocks.unshift(titleEl)');
  });

  it('renders compact mobile audio dock with play/pause, scrub bar, progress fill, speed, and stop controls', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(AudioReader, {
      props: {
        postSlug: 'standalone/STDA',
      },
    });

    // 1. Mobile dock container with fixed bottom positioning and md:hidden
    expect(result).toContain('id="mobile-audio-dock"');
    expect(result).toContain('fixed bottom-0 inset-x-0');
    expect(result).toContain('md:hidden');

    // 2. Mobile playback controls
    expect(result).toContain('id="mobile-audio-dock-play-btn"');
    expect(result).toContain('id="mobile-audio-dock-seek-bar"');
    expect(result).toContain('id="mobile-audio-dock-progress-fill"');
    expect(result).toContain('id="mobile-audio-dock-speed-btn"');
    expect(result).toContain('id="mobile-audio-dock-stop-btn"');
  });
});
