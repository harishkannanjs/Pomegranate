import { describe, it, expect } from 'vitest';
import type { CollectionEntry } from 'astro:content';
import { getBlogTelemetry } from '../src/lib/telemetry';

describe('getBlogTelemetry utility', () => {
  const mockPosts: CollectionEntry<'blog'>[] = [
    {
      id: 'standalone/post-1',
      collection: 'blog',
      body: 'This is a test post with eight words here.',
      data: {
        title: 'First Post',
        description: 'First test description',
        pubDate: new Date('2026-10-01'),
        tags: ['rust', 'systems'],
        draft: false,
      },
    },
    {
      id: 'series/internals/01-storage',
      collection: 'blog',
      body: 'Storage engine internals with ten words in this test post.',
      data: {
        title: 'Storage Engine',
        description: 'Series episode 1',
        pubDate: new Date('2026-10-05'),
        tags: ['database', 'systems'],
        series: 'Database Internals',
        seriesPart: 1,
        seriesTotal: 2,
        draft: false,
      },
    },
    {
      id: 'series/internals/02-indexing',
      collection: 'blog',
      body: 'Indexing with B-Trees has nine words in this post.',
      data: {
        title: 'B-Tree Indexing',
        description: 'Series episode 2',
        pubDate: new Date('2026-10-08'),
        tags: ['database'],
        series: 'Database Internals',
        seriesPart: 2,
        seriesTotal: 2,
        draft: false,
      },
    },
    {
      id: 'standalone/draft-notes',
      collection: 'blog',
      body: 'This is an unreleased draft with many words that should not count toward public telemetry.',
      data: {
        title: 'Draft Notes',
        description: 'Internal notes only',
        pubDate: new Date('2026-10-12'),
        tags: ['internal', 'wip'],
        series: 'Unreleased Series',
        seriesPart: 1,
        seriesTotal: 1,
        draft: true,
      },
    },
  ];

  it('separates published posts from draft posts correctly', () => {
    const telemetry = getBlogTelemetry(mockPosts);

    expect(telemetry.totalPosts).toBe(3);
    expect(telemetry.publishedPosts).toHaveLength(3);
    expect(telemetry.draftPosts).toHaveLength(1);
    expect(telemetry.draftPosts[0].data.title).toBe('Draft Notes');
  });

  it('calculates total words only across published posts, excluding drafts', () => {
    const telemetry = getBlogTelemetry(mockPosts);

    // post-1: 9 words, 01-storage: 10 words, 02-indexing: 9 words = 28 words
    // draft post is excluded!
    expect(telemetry.totalWords).toBe(28);
    expect(telemetry.formattedWords).toBe('28');
  });

  it('formats large word counts with k suffix and tilde approximation', () => {
    const largePosts: CollectionEntry<'blog'>[] = [
      {
        id: 'standalone/large-post',
        collection: 'blog',
        body: 'Short body',
        data: {
          title: 'Large Post',
          description: 'Desc',
          pubDate: new Date('2026-10-01'),
          tags: ['tech'],
          words: 2450,
          draft: false,
        },
      },
    ];

    const telemetry = getBlogTelemetry(largePosts);
    expect(telemetry.totalWords).toBe(2450);
    expect(telemetry.formattedWords).toBe('~2.5k');
  });

  it('aggregates seriesMap and seriesCount from published posts only', () => {
    const telemetry = getBlogTelemetry(mockPosts);

    // Draft series 'Unreleased Series' is excluded
    expect(telemetry.seriesCount).toBe(1);
    expect(telemetry.seriesMap.has('Database Internals')).toBe(true);
    expect(telemetry.seriesMap.has('Unreleased Series')).toBe(false);

    const internalsSeries = telemetry.seriesMap.get('Database Internals');
    expect(internalsSeries?.total).toBe(2);
    expect(internalsSeries?.posts).toHaveLength(2);
    // Ensure series parts are sorted ascending
    expect(internalsSeries?.posts[0].data.seriesPart).toBe(1);
    expect(internalsSeries?.posts[1].data.seriesPart).toBe(2);
  });

  it('aggregates tags, topTags, and totalTopics from published posts only', () => {
    const telemetry = getBlogTelemetry(mockPosts);

    // Published tags: rust (1), systems (2), database (2) = 3 unique tags
    // Draft tags: internal, wip are excluded from public telemetry!
    expect(telemetry.totalTopics).toBe(3);
    expect(telemetry.tagCounts['systems']).toBe(2);
    expect(telemetry.tagCounts['database']).toBe(2);
    expect(telemetry.tagCounts['rust']).toBe(1);
    expect(telemetry.tagCounts['internal']).toBeUndefined();

    // authorTags sorted by count desc, then name asc
    expect(telemetry.authorTags[0][1]).toBe(2);
    expect(telemetry.authorTags[1][1]).toBe(2);
    expect(telemetry.authorTags[2]).toEqual(['rust', 1]);
  });

  it('handles empty collection gracefully without errors', () => {
    const telemetry = getBlogTelemetry([]);

    expect(telemetry.totalPosts).toBe(0);
    expect(telemetry.publishedPosts).toHaveLength(0);
    expect(telemetry.draftPosts).toHaveLength(0);
    expect(telemetry.totalWords).toBe(0);
    expect(telemetry.formattedWords).toBe('0');
    expect(telemetry.seriesCount).toBe(0);
    expect(telemetry.totalTopics).toBe(0);
    expect(telemetry.authorTags).toHaveLength(0);
  });
});
