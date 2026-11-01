import { describe, it, expect } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import AuthorBox from '../src/components/two-pane/AuthorBox.astro';
import PostListTabs from '../src/components/two-pane/PostListTabs.astro';
import BlogPostLayout from '../src/layouts/BlogPostLayout.astro';
import { siteConfig } from '../src/site.config';
import type { CollectionEntry } from 'astro:content';

const mockPosts: CollectionEntry<'blog'>[] = [
  {
    id: 'standalone/test-post.md',
    body: 'Sample body text for test post.',
    collection: 'blog',
    data: {
      title: 'A Test Article',
      pubDate: new Date('2026-01-01'),
      draft: false,
      tags: ['guide'],
    },
  } as unknown as CollectionEntry<'blog'>,
  {
    id: 'series/database-internals/01-storage-engine.md',
    body: 'Storage engine internals.',
    collection: 'blog',
    data: {
      title: 'Storage Engine',
      pubDate: new Date('2026-01-02'),
      draft: false,
      series: 'database-internals',
      seriesPart: 1,
      tags: ['db'],
    },
  } as unknown as CollectionEntry<'blog'>,
];

describe('Public Site Section & Feature Gating Integration Tests', () => {
  it('renders default home AuthorBox with enabled socials and counts', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(AuthorBox, {
      props: { allPosts: mockPosts, seriesCount: 1 },
    });

    expect(html).toContain('data-profile-github');
    expect(html).toContain('articles');
    expect(html).toContain('series');
    expect(html).toContain('2</span> articles · <span class="text-primary font-bold">1</span> series');
  });

  it('renders PostListTabs with both tabs in default configuration', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(PostListTabs, {
      props: { allPosts: mockPosts },
    });

    expect(html).toContain('id="tab-btn-standalone"');
    expect(html).toContain('id="tab-btn-series"');
    expect(html).toContain('id="panel-standalone"');
    expect(html).toContain('id="panel-series"');
    expect(html).toContain('[ Standalone (1) ]');
    expect(html).toContain('[ Series (1) ]');
  });

  it('renders single-section heading and no tablist buttons when Series is disabled', async () => {
    // Temporarily mutate siteConfig.home to simulate Series OFF
    const originalHome = JSON.parse(JSON.stringify(siteConfig.home));
    siteConfig.home.sections.series.enabled = false;

    try {
      const container = await AstroContainer.create();
      const html = await container.renderToString(PostListTabs, {
        props: { allPosts: mockPosts },
      });

      expect(html).not.toContain('id="tab-btn-series"');
      expect(html).not.toContain('id="tab-btn-standalone"');
      expect(html).not.toContain('role="tablist"');
      expect(html).toContain('[ Standalone (1) ]');
      expect(html).toContain('id="panel-standalone"');
      expect(html).not.toContain('id="panel-series"');
    } finally {
      siteConfig.home = originalHome;
    }
  });

  it('renders single-section heading and no tablist buttons when Standalone is disabled', async () => {
    // Temporarily mutate siteConfig.home to simulate Standalone OFF
    const originalHome = JSON.parse(JSON.stringify(siteConfig.home));
    siteConfig.home.sections.standalone.enabled = false;

    try {
      const container = await AstroContainer.create();
      const html = await container.renderToString(PostListTabs, {
        props: { allPosts: mockPosts },
      });

      expect(html).not.toContain('id="tab-btn-series"');
      expect(html).not.toContain('id="tab-btn-standalone"');
      expect(html).not.toContain('role="tablist"');
      expect(html).toContain('[ Series (1) ]');
      expect(html).not.toContain('id="panel-standalone"');
      expect(html).toContain('id="panel-series"');
      expect(html).not.toContain('hidden space-y-3'); // Series panel is visible by default
    } finally {
      siteConfig.home = originalHome;
    }
  });

  it('suppresses series count in AuthorBox when series section is disabled', async () => {
    const originalHome = JSON.parse(JSON.stringify(siteConfig.home));
    siteConfig.home.sections.series.enabled = false;

    try {
      const container = await AstroContainer.create();
      const html = await container.renderToString(AuthorBox, {
        props: { allPosts: mockPosts, seriesCount: 1 },
      });

      expect(html).toContain('articles');
      expect(html).not.toContain('series');
      expect(html).not.toContain('·');
    } finally {
      siteConfig.home = originalHome;
    }
  });

  it('suppresses articles count in AuthorBox when articles count is disabled', async () => {
    const originalHome = JSON.parse(JSON.stringify(siteConfig.home));
    siteConfig.home.counts.articles.enabled = false;

    try {
      const container = await AstroContainer.create();
      const html = await container.renderToString(AuthorBox, {
        props: { allPosts: mockPosts, seriesCount: 1 },
      });

      expect(html).not.toContain('articles');
      expect(html).toContain('series');
      expect(html).not.toContain('·');
    } finally {
      siteConfig.home = originalHome;
    }
  });

  it('collapses entire bottom section in AuthorBox when all socials and counts are disabled', async () => {
    const originalHome = JSON.parse(JSON.stringify(siteConfig.home));
    siteConfig.home.counts.articles.enabled = false;
    siteConfig.home.counts.series.enabled = false;
    for (const key of Object.keys(siteConfig.home.social)) {
      siteConfig.home.social[key].enabled = false;
    }

    try {
      const container = await AstroContainer.create();
      const html = await container.renderToString(AuthorBox, {
        props: { allPosts: mockPosts, seriesCount: 1 },
      });

      expect(html).not.toContain('data-profile-github');
      expect(html).not.toContain('articles');
      expect(html).not.toContain('series');
      expect(html).not.toContain('External Channels &amp; Metrics Summary');
      expect(html).not.toContain('pt-1.5 border-t border-outline-variant/50');
    } finally {
      siteConfig.home = originalHome;
    }
  });
});
