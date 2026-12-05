import type { CollectionEntry } from 'astro:content';
import { getReadingTime } from './reading-time';

export interface SeriesData {
  total: number;
  posts: CollectionEntry<'blog'>[];
}

export interface BlogTelemetry {
  /** Count of publicly published articles (excluding drafts) */
  totalPosts: number;
  /** Array of publicly published posts sorted by pubDate descending */
  publishedPosts: CollectionEntry<'blog'>[];
  /** Array of staged drafts sorted by pubDate descending */
  draftPosts: CollectionEntry<'blog'>[];
  /** Exact word count across all published posts */
  totalWords: number;
  /** Formatted word count string (e.g. "164" or "~2.5k") */
  formattedWords: string;
  /** Map of series name to series metadata and episodes */
  seriesMap: Map<string, SeriesData>;
  /** Total count of distinct series in published articles */
  seriesCount: number;
  /** Frequency map of tag name to occurrence count */
  tagCounts: Record<string, number>;
  /** Array of [tag, count] tuples sorted by frequency descending, then name ascending */
  authorTags: [string, number][];
  /** Top 16 topics for preview shelves */
  topTags: [string, number][];
  /** Total count of unique topics in published articles */
  totalTopics: number;
}

/**
 * Computes consolidated repository telemetry across all posts.
 * Guarantees 100% metric consistency between Home, Dashboard, and About pages.
 */
export function getBlogTelemetry(posts: CollectionEntry<'blog'>[] = []): BlogTelemetry {
  const sorted = [...posts].sort((a, b) => {
    const timeA = a.data.pubDate ? new Date(a.data.pubDate).getTime() : 0;
    const timeB = b.data.pubDate ? new Date(b.data.pubDate).getTime() : 0;
    return timeB - timeA;
  });

  const publishedPosts = sorted.filter((p) => !p.data.draft);
  const draftPosts = sorted.filter((p) => p.data.draft);

  const totalPosts = publishedPosts.length;

  const totalWords = publishedPosts.reduce(
    (acc, post) => acc + (post.data.words || getReadingTime(post.body || '').words),
    0
  );

  const formattedWords =
    totalWords > 999 ? `~${(totalWords / 1000).toFixed(1)}k` : `${totalWords}`;

  const seriesMap = new Map<string, SeriesData>();
  publishedPosts.forEach((post) => {
    if (post.data.series) {
      if (!seriesMap.has(post.data.series)) {
        seriesMap.set(post.data.series, {
          total: post.data.seriesTotal || 0,
          posts: [],
        });
      }
      const current = seriesMap.get(post.data.series)!;
      if (post.data.seriesTotal && post.data.seriesTotal > current.total) {
        current.total = post.data.seriesTotal;
      }
      current.posts.push(post);
    }
  });

  // Sort episodes within each series in ascending order
  for (const [_, data] of seriesMap) {
    data.posts.sort((a, b) => (a.data.seriesPart || 1) - (b.data.seriesPart || 1));
  }

  const seriesCount = seriesMap.size;

  const tagCounts: Record<string, number> = {};
  publishedPosts.forEach((post) => {
    (post.data.tags || []).forEach((tag) => {
      tagCounts[tag] = (tagCounts[tag] || 0) + 1;
    });
  });

  const authorTags = Object.entries(tagCounts).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  );

  const topTags = authorTags.slice(0, 16);
  const totalTopics = authorTags.length;

  return {
    totalPosts,
    publishedPosts,
    draftPosts,
    totalWords,
    formattedWords,
    seriesMap,
    seriesCount,
    tagCounts,
    authorTags,
    topTags,
    totalTopics,
  };
}
