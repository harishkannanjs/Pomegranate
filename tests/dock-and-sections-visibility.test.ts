import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { CollectionEntry } from 'astro:content';
import { siteConfig } from '../src/site.config';
import BottomReaderToolbar from '../src/components/two-pane/BottomReaderToolbar.astro';
import AuthorBox from '../src/components/two-pane/AuthorBox.astro';
import PostListTabs from '../src/components/two-pane/PostListTabs.astro';
import HomeSettingsGroup from '../src/components/dashboard/HomeSettingsGroup.astro';

const mockPosts: CollectionEntry<'blog'>[] = [
  {
    id: 'standalone/post-1.md',
    slug: 'post-1',
    body: '# Post One\nParagraph text.',
    collection: 'blog',
    data: {
      title: 'Post One',
      pubDate: new Date('2026-01-01'),
      description: 'First post',
      tags: ['intro'],
    },
  } as unknown as CollectionEntry<'blog'>,
  {
    id: 'series/guide/part-1.md',
    slug: 'part-1',
    body: '## Part 1\nSeries intro.',
    collection: 'blog',
    data: {
      title: 'Guide Part 1',
      pubDate: new Date('2026-01-02'),
      description: 'Series guide',
      series: 'guide',
      seriesPart: 1,
      tags: ['guide'],
    },
  } as unknown as CollectionEntry<'blog'>,
];

describe('Dock Features and Sections Visibility Unification Tests', () => {
  let originalHome: typeof siteConfig.home;
  let originalFeatures: typeof siteConfig.features;

  beforeEach(() => {
    originalHome = JSON.parse(JSON.stringify(siteConfig.home));
    originalFeatures = JSON.parse(JSON.stringify(siteConfig.features));
  });

  afterEach(() => {
    siteConfig.home = originalHome;
    siteConfig.features = originalFeatures;
  });

  describe('Dock Items and TOC Visibility', () => {
    it('renders TOC button and popover when tableOfContents is enabled, even with empty headings', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(BottomReaderToolbar, {
        props: {
          allPosts: mockPosts,
          activeSlug: 'post-1',
          activeTitle: 'Post One',
          rawContent: 'Sample content',
          headings: [],
          features: { ...siteConfig.features, tableOfContents: true },
          currentIndex: 0,
          totalCount: 2,
        },
      });

      expect(html).toContain('id="toolbar-toc-toggle-btn"');
      expect(html).toContain('id="toolbar-toc-popover"');
      expect(html).toContain('id="toolbar-table-of-contents"');
      expect(html).toContain('[No subheadings in this article]');
    });

    it('renders TOC headings properly when headings are present (depths 1 to 4)', async () => {
      const container = await AstroContainer.create();
      const sampleHeadings = [
        { depth: 1, slug: 'intro-title', text: 'Intro Title' },
        { depth: 2, slug: 'getting-started', text: 'Getting Started' },
        { depth: 3, slug: 'installation', text: 'Installation' },
      ];
      const html = await container.renderToString(BottomReaderToolbar, {
        props: {
          allPosts: mockPosts,
          activeSlug: 'post-1',
          activeTitle: 'Post One',
          rawContent: 'Sample content',
          headings: sampleHeadings,
          features: { ...siteConfig.features, tableOfContents: true },
          currentIndex: 0,
          totalCount: 2,
        },
      });

      expect(html).toContain('id="toolbar-toc-toggle-btn"');
      expect(html).toContain('(3)');
      expect(html).toContain('href="#getting-started"');
      expect(html).toContain('href="#installation"');
      expect(html).not.toContain('[No subheadings in this article]');
    });

    it('renders all enabled toolbar dock items correctly', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(BottomReaderToolbar, {
        props: {
          allPosts: mockPosts,
          activeSlug: 'post-1',
          activeTitle: 'Post One',
          rawContent: 'Sample content',
          headings: [{ depth: 2, slug: 'h2', text: 'Heading 2' }],
          features: {
            audioReader: true,
            readerMode: true,
            textMagnifier: true,
            highlighter: true,
            copyLink: true,
            copyMarkdown: true,
            destroyBlog: true,
            tableOfContents: true,
          },
          currentIndex: 0,
          totalCount: 2,
        },
      });

      expect(html).toContain('data-feature="audioReader"');
      expect(html).toContain('data-feature="readerMode"');
      expect(html).toContain('data-feature="textMagnifier"');
      expect(html).toContain('data-feature="highlighter"');
      expect(html).toContain('data-feature="copyLink"');
      expect(html).toContain('data-feature="copyMarkdown"');
      expect(html).toContain('data-feature="destroyBlog"');
      expect(html).toContain('data-feature="tableOfContents"');
    });

    it('does not render toolbar dock items when they are toggled off', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(BottomReaderToolbar, {
        props: {
          allPosts: mockPosts,
          activeSlug: 'post-1',
          activeTitle: 'Post One',
          rawContent: 'Sample content',
          headings: [{ depth: 2, slug: 'h2', text: 'Heading 2' }],
          features: {
            audioReader: false,
            readerMode: false,
            textMagnifier: false,
            highlighter: false,
            copyLink: false,
            copyMarkdown: false,
            destroyBlog: false,
            tableOfContents: false,
          },
          currentIndex: 0,
          totalCount: 2,
        },
      });

      expect(html).not.toContain('data-feature="audioReader"');
      expect(html).not.toContain('data-feature="readerMode"');
      expect(html).not.toContain('data-feature="textMagnifier"');
      expect(html).not.toContain('data-feature="highlighter"');
      expect(html).not.toContain('data-feature="copyLink"');
      expect(html).not.toContain('data-feature="copyMarkdown"');
      expect(html).not.toContain('data-feature="destroyBlog"');
      expect(html).not.toContain('data-feature="tableOfContents"');
    });
  });

  describe('Sections Visibility and Metric Count Unification', () => {
    it('disabling series section hides series tab/panel and completely suppresses series count in AuthorBox', async () => {
      siteConfig.home.sections.series.enabled = false;

      const container = await AstroContainer.create();

      // PostListTabs
      const tabsHtml = await container.renderToString(PostListTabs, {
        props: { allPosts: mockPosts },
      });
      expect(tabsHtml).not.toContain('id="tab-btn-series"');
      expect(tabsHtml).not.toContain('id="panel-series"');
      expect(tabsHtml).toContain('id="panel-standalone"');

      // AuthorBox
      const authorHtml = await container.renderToString(AuthorBox, {
        props: { allPosts: mockPosts, seriesCount: 1 },
      });
      expect(authorHtml).toContain('articles');
      expect(authorHtml).not.toContain('series');
      expect(authorHtml).not.toContain('·');
    });

    it('disabling standalone section hides standalone tab/panel and completely suppresses articles count in AuthorBox', async () => {
      siteConfig.home.sections.standalone.enabled = false;

      const container = await AstroContainer.create();

      // PostListTabs
      const tabsHtml = await container.renderToString(PostListTabs, {
        props: { allPosts: mockPosts },
      });
      expect(tabsHtml).not.toContain('id="tab-btn-standalone"');
      expect(tabsHtml).not.toContain('id="panel-standalone"');
      expect(tabsHtml).toContain('id="panel-series"');

      // AuthorBox
      const authorHtml = await container.renderToString(AuthorBox, {
        props: { allPosts: mockPosts, seriesCount: 1 },
      });
      expect(authorHtml).toContain('series');
      expect(authorHtml).not.toContain('articles');
      expect(authorHtml).not.toContain('·');
    });

    it('HomeSettingsGroup contains only Sections Visibility and no redundant Author Box Metrics panel', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(HomeSettingsGroup, {
        props: { posts: mockPosts },
      });

      expect(html).toContain('Sections Visibility (Standalone');
      expect(html).not.toContain('Author Box Metrics (Public Counters)');
      expect(html).not.toContain('id="toggle-count-articles"');
      expect(html).not.toContain('id="toggle-count-series"');
    });
  });
});
