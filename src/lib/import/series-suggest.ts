import type { DiscoveredPost, SeriesSuggestion } from './types';
import { slugifyTitle } from './slug';

interface SeriesSignal {
  seriesName: string;
  part: number;
  reason: string;
}

const PART_PATTERNS: Array<{ re: RegExp; extract: (m: RegExpMatchArray) => { name: string; part: number } | null }> = [
  // "Title (Part 1): Subtitle" or "Title (Part 1)"
  {
    re: /^(.*?)\s*\(\s*Part\s+(\d+)\s*\)(?:\s*[:\-–—].*)?$/i,
    extract: (m) => ({ name: m[1].trim().replace(/[:\-–—]\s*$/, '').trim(), part: parseInt(m[2], 10) }),
  },
  // "Title - Part 2" or "Title: Part 2"
  {
    re: /^(.*?)\s*[:\-–—]\s*Part\s+(\d+)(?:\s*[:\-–—].*)?$/i,
    extract: (m) => ({ name: m[1].trim(), part: parseInt(m[2], 10) }),
  },
  // "Part 1: Title" or "Part 1 - Title"
  {
    re: /^Part\s+(\d+)\s*[:\-–—]\s*(.+)$/i,
    extract: (m) => ({ name: m[2].trim(), part: parseInt(m[1], 10) }),
  },
  // "Title #1" or "Title #2: Subtitle"
  {
    re: /^(.*?)\s+#(\d+)(?:\s*[:\-–—].*)?$/,
    extract: (m) => ({ name: m[1].trim().replace(/[:\-–—]\s*$/, '').trim(), part: parseInt(m[2], 10) }),
  },
  // "Title 1/3" or "Title (1/3)"
  {
    re: /^(.*?)\s*\(?\s*(\d+)\s*\/\s*(\d+)\s*\)?(?:\s*[:\-–—].*)?$/,
    extract: (m) => {
      const part = parseInt(m[2], 10);
      const total = parseInt(m[3], 10);
      if (total >= 2 && part >= 1 && part <= total) {
        return { name: m[1].trim().replace(/[:\-–—]\s*$/, '').trim(), part };
      }
      return null;
    },
  },
];

export function detectTitleSeriesSignal(title: string): SeriesSignal | null {
  const clean = String(title || '').trim();
  for (const p of PART_PATTERNS) {
    const m = clean.match(p.re);
    if (m) {
      const extracted = p.extract(m);
      if (extracted && extracted.name.length >= 2 && extracted.part >= 1) {
        return {
          seriesName: extracted.name,
          part: extracted.part,
          reason: 'Part numbering in title',
        };
      }
    }
  }
  return null;
}

/**
 * Analyzes discovered posts and returns conservative, non-automatic series suggestions.
 * Posts are NEVER mutated or auto-grouped; the UI displays suggestions for author confirmation.
 */
export function suggestSeries(posts: DiscoveredPost[]): SeriesSuggestion[] {
  const groups = new Map<
    string,
    {
      name: string;
      reason: string;
      entries: Map<string, { id: string; part: number; title: string; date: string }>;
    }
  >();

  const claimedPostIds = new Set<string>();

  // 1. Explicit part numbering in title (strongest signal)
  const explicitByKey = new Map<string, Array<{ post: DiscoveredPost; signal: SeriesSignal }>>();
  for (const post of posts) {
    const sig = detectTitleSeriesSignal(post.title);
    if (sig) {
      const key = slugifyTitle(sig.seriesName);
      const arr = explicitByKey.get(key) || [];
      arr.push({ post, signal: sig });
      explicitByKey.set(key, arr);
    }
  }

  for (const [key, items] of explicitByKey.entries()) {
    if (items.length < 2) continue;
    const entries = new Map<string, { id: string; part: number; title: string; date: string }>();
    for (const item of items) {
      entries.set(item.post.id, {
        id: item.post.id,
        part: item.signal.part,
        title: item.post.title,
        date: item.post.pubDate,
      });
      claimedPostIds.add(item.post.id);
    }
    groups.set(key, {
      name: items[0].signal.seriesName,
      reason: 'Matching part numbers in titles',
      entries,
    });
  }

  // 2. Common title prefix before ":" or "—" across 2+ unclaimed posts
  const prefixByKey = new Map<string, Array<{ post: DiscoveredPost; prefix: string }>>();
  for (const post of posts) {
    if (claimedPostIds.has(post.id)) continue;
    const m = post.title.match(/^([^:—–-]{4,50}?)\s*[:—–]\s+.+$/);
    if (m) {
      const prefix = m[1].trim();
      const key = slugifyTitle(prefix);
      if (key && key !== 'untitled') {
        const arr = prefixByKey.get(key) || [];
        arr.push({ post, prefix });
        prefixByKey.set(key, arr);
      }
    }
  }

  for (const [key, items] of prefixByKey.entries()) {
    if (items.length < 2 || groups.has(key)) continue;
    const sorted = [...items].sort((a, b) => (a.post.pubDate || '').localeCompare(b.post.pubDate || ''));
    const entries = new Map<string, { id: string; part: number; title: string; date: string }>();
    sorted.forEach((item, idx) => {
      entries.set(item.post.id, {
        id: item.post.id,
        part: idx + 1,
        title: item.post.title,
        date: item.post.pubDate,
      });
      claimedPostIds.add(item.post.id);
    });
    groups.set(key, {
      name: items[0].prefix,
      reason: 'Shared title prefix & sequential dates',
      entries,
    });
  }

  // 3. Explicit seriesHint from feed/collection when 2+ unclaimed posts share it
  const hintByKey = new Map<string, Array<{ post: DiscoveredPost; name: string; part?: number }>>();
  for (const post of posts) {
    if (claimedPostIds.has(post.id)) continue;
    if (post.seriesHint?.name) {
      const key = slugifyTitle(post.seriesHint.name);
      const arr = hintByKey.get(key) || [];
      arr.push({ post, name: post.seriesHint.name, part: post.seriesHint.part });
      hintByKey.set(key, arr);
    }
  }

  for (const [key, items] of hintByKey.entries()) {
    if (items.length < 2 || groups.has(key)) continue;
    const sorted = [...items].sort((a, b) => {
      if (a.part && b.part) return a.part - b.part;
      return (a.post.pubDate || '').localeCompare(b.post.pubDate || '');
    });
    const entries = new Map<string, { id: string; part: number; title: string; date: string }>();
    sorted.forEach((item, idx) => {
      entries.set(item.post.id, {
        id: item.post.id,
        part: item.part || idx + 1,
        title: item.post.title,
        date: item.post.pubDate,
      });
    });
    groups.set(key, {
      name: items[0].name,
      reason: 'Shared collection / series tag',
      entries,
    });
  }

  const suggestions: SeriesSuggestion[] = [];
  for (const [key, g] of groups.entries()) {
    const ordered = Array.from(g.entries.values()).sort((a, b) => a.part - b.part);
    suggestions.push({
      id: `sug-${key}`,
      name: g.name,
      seriesSlug: key,
      reason: g.reason,
      posts: ordered.map(({ id, part, title }) => ({ id, part, title })),
    });
  }

  return suggestions;
}
