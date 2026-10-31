import type { PostRecord, SeriesGroup, PostMetrics } from './types';
import { toSlug } from './reader';
import { isSectionEnabled } from '../config';
import type { HomeConfig } from '../config';

/**
 * Returns all post records sorted by pubDate descending.
 */
export function allPosts(records: PostRecord[]): PostRecord[] {
  return [...records].sort((a, b) => {
    const timeA = a.pubDate ? a.pubDate.getTime() : 0;
    const timeB = b.pubDate ? b.pubDate.getTime() : 0;
    return timeB - timeA;
  });
}

/**
 * Returns published posts only (status 'ok' and draft === false).
 * Used exclusively on public reader-facing surfaces (Home, About, Tags, Search, RSS, Sitemap).
 */
export function publishedPosts(records: PostRecord[]): PostRecord[] {
  return allPosts(records).filter((p) => p.status === 'ok' && !p.draft);
}

/**
 * Returns published posts filtered by author-controlled section visibility settings.
 * Used on public reader-facing surfaces to ensure disabled sections are hidden everywhere.
 */
export function getPublicPosts(records: PostRecord[], homeConfig?: HomeConfig | unknown): PostRecord[] {
  const published = publishedPosts(records);
  if (!homeConfig) return published;

  const standaloneOn = isSectionEnabled(homeConfig, 'standalone');
  const seriesOn = isSectionEnabled(homeConfig, 'series');

  if (!standaloneOn && !seriesOn) {
    return [];
  }
  if (!standaloneOn) {
    return published.filter((p) => p.track === 'series' && Boolean(p.series));
  }
  if (!seriesOn) {
    return published.filter((p) => p.track === 'standalone' || !p.series);
  }
  return published;
}

/**
 * Returns draft posts only (draft === true).
 * Strictly for author and dashboard surfaces.
 */
export function draftPosts(records: PostRecord[]): PostRecord[] {
  return allPosts(records).filter((p) => p.draft);
}

/**
 * Returns posts that failed validation or have broken frontmatter.
 * Visible in Post Management with plain-language diagnostic reasons.
 */
export function needsAttentionPosts(records: PostRecord[]): PostRecord[] {
  return allPosts(records).filter((p) => p.status === 'needs-attention');
}

/**
 * Filters posts by track.
 */
export function standalone(records: PostRecord[]): PostRecord[] {
  return records.filter((p) => p.track === 'standalone');
}

/**
 * Aggregates posts into series groups with derived totals and sorted episode parts.
 */
export function seriesList(records: PostRecord[], includeDrafts = false): SeriesGroup[] {
  const targetRecords = includeDrafts ? records : records.filter((p) => p.status === 'ok' && !p.draft);
  const seriesMap = new Map<string, PostRecord[]>();

  for (const post of targetRecords) {
    if (post.track === 'series' && post.series) {
      if (!seriesMap.has(post.series)) {
        seriesMap.set(post.series, []);
      }
      seriesMap.get(post.series)!.push(post);
    }
  }

  const groups: SeriesGroup[] = [];
  for (const [name, posts] of seriesMap.entries()) {
    posts.sort((a, b) => (a.seriesPart || 1) - (b.seriesPart || 1));
    const derivedTotal = posts.reduce((max, p) => Math.max(max, p.seriesTotal || 0, p.seriesPart || 1), posts.length);
    groups.push({
      name,
      slug: toSlug(name),
      total: derivedTotal,
      posts,
    });
  }

  return groups.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Maps tags to their associated published posts.
 */
export function postsByTag(records: PostRecord[], includeDrafts = false): Record<string, PostRecord[]> {
  const target = includeDrafts ? records : publishedPosts(records);
  const map: Record<string, PostRecord[]> = {};

  for (const post of target) {
    for (const tag of post.tags) {
      const cleanTag = tag.toLowerCase().trim();
      if (!map[cleanTag]) map[cleanTag] = [];
      map[cleanTag].push(post);
    }
  }

  return map;
}

/**
 * Finds related posts based on overlapping tag count, excluding the target post itself.
 */
export function relatedTo(post: PostRecord, records: PostRecord[], limit = 3): PostRecord[] {
  const published = publishedPosts(records).filter((p) => p.id !== post.id && p.slug !== post.slug);
  const postTagSet = new Set(post.tags.map((t) => t.toLowerCase()));

  const scored = published.map((candidate) => {
    let score = 0;
    for (const t of candidate.tags) {
      if (postTagSet.has(t.toLowerCase())) score++;
    }
    // Prefer posts in same series
    if (post.series && candidate.series === post.series) {
      score += 2;
    }
    return { candidate, score };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || b.candidate.pubDate.getTime() - a.candidate.pubDate.getTime())
    .slice(0, limit)
    .map((s) => s.candidate);
}

/**
 * Returns the n most recent published posts.
 */
export function latest(records: PostRecord[], n = 5): PostRecord[] {
  return publishedPosts(records).slice(0, n);
}

/**
 * Determines previous and next neighbor posts.
 * If in a series, navigates strictly within that series by episode part.
 * Otherwise, navigates chronologically across published posts.
 */
export function neighbors(
  post: PostRecord,
  records: PostRecord[]
): { prev: PostRecord | null; next: PostRecord | null } {
  if (post.track === 'series' && post.series) {
    const seriesPosts = records
      .filter((p) => p.track === 'series' && p.series === post.series && p.status === 'ok')
      .sort((a, b) => (a.seriesPart || 1) - (b.seriesPart || 1));

    const idx = seriesPosts.findIndex((p) => p.id === post.id || p.slug === post.slug);
    if (idx === -1) return { prev: null, next: null };

    return {
      prev: idx > 0 ? seriesPosts[idx - 1] : null,
      next: idx < seriesPosts.length - 1 ? seriesPosts[idx + 1] : null,
    };
  }

  // Standalone: chronological neighbors
  const published = publishedPosts(records);
  const idx = published.findIndex((p) => p.id === post.id || p.slug === post.slug);
  if (idx === -1) return { prev: null, next: null };

  return {
    // Note: published is sorted descending (newest first).
    // So next chronologically is index - 1 (newer), prev is index + 1 (older).
    prev: idx < published.length - 1 ? published[idx + 1] : null,
    next: idx > 0 ? published[idx - 1] : null,
  };
}

/**
 * Single, pure implementation of repository metrics.
 * Every metric displayed on any surface (Home, About, Dashboard, Settings)
 * is derived strictly from this function.
 */
export function computeMetrics(records: PostRecord[]): PostMetrics {
  const published = publishedPosts(records);
  const drafts = draftPosts(records);
  const attention = needsAttentionPosts(records);

  const total = records.length;
  const publishedCount = published.length;
  const draftsCount = drafts.length;
  const needsAttention = attention.length;

  const standalonePublished = published.filter((p) => p.track === 'standalone');
  const standaloneAll = records.filter((p) => p.track === 'standalone');

  const pubSeries = seriesList(published);
  const allSeries = seriesList(records, true);

  const postsPerSeries: Record<string, number> = {};
  for (const s of pubSeries) {
    postsPerSeries[s.name] = s.posts.length;
  }

  const totalWords = published.reduce((acc, p) => acc + (p.wordCount || 0), 0);
  const formattedWords = totalWords > 999 ? `~${(totalWords / 1000).toFixed(1)}k` : `${totalWords}`;

  const totalReadingMinutes = published.reduce((acc, p) => acc + (p.readingMinutes || 1), 0);
  const avgReadingMinutes = publishedCount > 0 ? Math.round(totalReadingMinutes / publishedCount) : 0;

  // Tag frequency across published posts
  const tagCounts: Record<string, number> = {};
  for (const post of published) {
    for (const tag of post.tags) {
      const clean = tag.toLowerCase().trim();
      tagCounts[clean] = (tagCounts[clean] || 0) + 1;
    }
  }

  const authorTags = Object.entries(tagCounts).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  );
  const topTags = authorTags.slice(0, 16);
  const tagCount = authorTags.length;

  // Chronology
  let newestDate: Date | null = null;
  let oldestDate: Date | null = null;
  const postsPerYear: Record<string, number> = {};
  const postsPerMonth: Record<string, number> = {};

  if (publishedCount > 0) {
    newestDate = published[0].pubDate;
    oldestDate = published[publishedCount - 1].pubDate;

    for (const post of published) {
      if (post.pubDate && !isNaN(post.pubDate.getTime())) {
        const year = String(post.pubDate.getFullYear());
        const month = `${year}-${String(post.pubDate.getMonth() + 1).padStart(2, '0')}`;
        postsPerYear[year] = (postsPerYear[year] || 0) + 1;
        postsPerMonth[month] = (postsPerMonth[month] || 0) + 1;
      }
    }
  }

  return {
    total,
    published: publishedCount,
    drafts: draftsCount,
    needsAttention,
    standaloneCount: standalonePublished.length,
    totalStandalone: standaloneAll.length,
    seriesCount: pubSeries.length,
    totalSeries: allSeries.length,
    postsPerSeries,
    totalWords,
    formattedWords,
    totalReadingMinutes,
    avgReadingMinutes,
    tagCount,
    tagCounts,
    authorTags,
    topTags,
    newestDate,
    oldestDate,
    postsPerYear,
    postsPerMonth,
  };
}
