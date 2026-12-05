import { describe, it, expect } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import HomeSettingsGroup from '../src/components/dashboard/HomeSettingsGroup.astro';
import SettingsTab from '../src/components/dashboard/SettingsTab.astro';
import { SOCIAL_PLATFORMS } from '../src/lib/config';
import type { PostRecord } from '../src/lib/posts/types';

describe('Home Settings UI Component Tests', () => {
  const mockPosts: PostRecord[] = [
    {
      id: 'essay-1.md',
      slug: 'essay-1',
      title: 'First Essay',
      description: 'Desc',
      filePath: 'Blogs/standalone/essay-1.md',
      body: 'Body',
      rawContent: 'Body',
      track: 'standalone',
      status: 'ok',
      draft: false,
      pubDate: new Date('2026-01-01'),
      tags: ['standalone'],
      wordCount: 100,
      readingMinutes: 1,
      hasAudio: false,
      contentHash: 'a'.repeat(64),
    },
    {
      id: 'series-part-1.md',
      slug: 'series-part-1',
      title: 'Distributed Systems 1',
      description: 'Desc',
      filePath: 'Blogs/series/dist/01.md',
      body: 'Body',
      rawContent: 'Body',
      track: 'series',
      series: 'Distributed Systems',
      seriesPart: 1,
      seriesTotal: 2,
      status: 'ok',
      draft: false,
      pubDate: new Date('2026-01-02'),
      tags: ['dist'],
      wordCount: 200,
      readingMinutes: 2,
      hasAudio: false,
      contentHash: 'b'.repeat(64),
    },
  ];

  it('renders section visibility toggles with post counts', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(HomeSettingsGroup, {
      props: { posts: mockPosts },
    });

    // Standalone and Series section controls
    expect(html).toContain('id="toggle-section-standalone"');
    expect(html).toContain('id="toggle-section-series"');
    expect(html).toContain('Standalone Essays');
    expect(html).toContain('Multi-Part Series');

    // Counts badge
    expect(html).toContain('1 posts');
    expect(html).toContain('1 posts (1 series)');

    // Guard warning
    expect(html).toContain('id="sections-guard-warning"');
    expect(html).toContain('Cannot disable both sections');
  });

  it('does not render redundant separate author box metrics panel, unifying controls in Sections Visibility', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(HomeSettingsGroup, {
      props: { posts: mockPosts },
    });

    expect(html).not.toContain('Author Box Metrics (Public Counters)');
    expect(html).not.toContain('id="toggle-count-articles"');
    expect(html).not.toContain('id="toggle-count-series"');
    expect(html).toContain('Sections Visibility (Standalone');
  });

  it('does not render redundant social channels panel in HomeSettingsGroup', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(HomeSettingsGroup, {
      props: { posts: mockPosts },
    });

    expect(html).not.toContain('Social Channels &amp; Network Links');
    expect(html).not.toContain('id="social-links-list"');
  });

  it('renders all 7 supported social channels with toggles, inputs, and error containers in Author Bio & Coordinates', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SettingsTab);

    for (const platform of SOCIAL_PLATFORMS) {
      expect(html).toContain(`data-social-toggle="${platform}"`);
      expect(html).toContain(`data-social-input="${platform}"`);
      expect(html).toContain(`data-social-error="${platform}"`);
      expect(html).toContain(`id="toggle-social-${platform}"`);
    }
  });

  it('renders the confirmation dialog for disabling sections with posts', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(HomeSettingsGroup, {
      props: { posts: mockPosts },
    });

    expect(html).toContain('id="section-disable-confirm-modal"');
    expect(html).toContain('id="btn-confirm-disable-section"');
    expect(html).toContain('id="btn-cancel-disable-section"');
  });

  it('ensures section-level save and reset buttons are removed in favor of unified floating dock', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(HomeSettingsGroup, {
      props: { posts: mockPosts },
    });

    expect(html).not.toContain('data-action="save-home-settings"');
    expect(html).not.toContain('data-action="reset-home-settings"');
  });

  it('mounts HomeSettingsGroup inside SettingsTab', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SettingsTab);

    expect(html).toContain('id="home-visibility-settings-group"');
    expect(html).toContain('Home Page &amp; Visibility Controls');
    expect(html).toContain('id="toggle-section-standalone"');
    expect(html).toContain('id="toggle-section-series"');
  });
});
