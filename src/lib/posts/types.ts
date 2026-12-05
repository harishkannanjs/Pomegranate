export type PostTrack = 'standalone' | 'series';
export type PostStatus = 'ok' | 'needs-attention';

export interface ChangelogItem {
  date: Date;
  summary: string;
  diff?: string;
}

export interface PostRecord {
  /** Stable unique ID derived from path, e.g. "standalone/my-post" or "series/my-series/01-intro" */
  id: string;
  /** Public URL slug, e.g. "standalone/my-post" or "series/my-series/01-intro" */
  slug: string;
  /** Publishing track */
  track: PostTrack;
  /** Series name if in a series track */
  series?: string;
  /** Series part / episode number (1-based integer) */
  seriesPart?: number;
  /** Total count of parts in this series */
  seriesTotal?: number;
  /** Article title */
  title: string;
  /** Short description / excerpt */
  description: string;
  /** Initial publication date */
  pubDate: Date;
  /** Last updated date if modified */
  updatedDate?: Date;
  /** Draft buffer state: true for local-only, false for published */
  draft: boolean;
  /** Categorization tags */
  tags: string[];
  /** Optional hero image URL or asset path */
  heroImage?: string;
  /** Exact body word count */
  wordCount: number;
  /** Estimated reading time in minutes */
  readingMinutes: number;
  /** Whether Piper neural audio exists for this post */
  hasAudio: boolean;
  /** Relative repository file path, e.g. "Blogs/standalone/my-post.md" */
  filePath: string;
  /** SHA-256 hash of content */
  contentHash: string;
  /** Markdown body without frontmatter header */
  body: string;
  /** Raw file content including frontmatter header */
  rawContent: string;
  /** Operational status: ok or needs-attention */
  status: PostStatus;
  /** Human-readable explanation if status === 'needs-attention' */
  statusReason?: string;
  /** Optional changelog entries */
  changelog?: ChangelogItem[];
  /** Optional canonical URL when imported from an external source */
  canonicalUrl?: string;
  /** Optional original source URL/identifier for imported posts */
  importedFrom?: string;
  /** Optional import batch manifest ID */
  importId?: string;
}

export interface SeriesGroup {
  name: string;
  slug: string;
  total: number;
  posts: PostRecord[];
}

export interface PostMetrics {
  /** Total count of all posts in the repository (published, drafts, needs-attention) */
  total: number;
  /** Total count of publicly published posts (status ok, not draft) */
  published: number;
  /** Total count of staged draft posts */
  drafts: number;
  /** Total count of broken or malformed posts requiring author attention */
  needsAttention: number;
  /** Count of published standalone posts */
  standaloneCount: number;
  /** Count of all standalone posts (including drafts) */
  totalStandalone: number;
  /** Count of distinct published series */
  seriesCount: number;
  /** Count of all distinct series */
  totalSeries: number;
  /** Mapping of series name to published post count */
  postsPerSeries: Record<string, number>;
  /** Exact total words across all published posts */
  totalWords: number;
  /** Formatted word count string (e.g. "~2.5k" or "164") */
  formattedWords: string;
  /** Total estimated reading time in minutes across published posts */
  totalReadingMinutes: number;
  /** Average estimated reading time in minutes across published posts */
  avgReadingMinutes: number;
  /** Count of unique tags across published posts */
  tagCount: number;
  /** Frequency map of tag to post count across published posts */
  tagCounts: Record<string, number>;
  /** Array of [tag, count] tuples sorted by frequency descending */
  authorTags: [string, number][];
  /** Top 16 topics for preview shelves */
  topTags: [string, number][];
  /** Publication date of the newest published post */
  newestDate: Date | null;
  /** Publication date of the oldest published post */
  oldestDate: Date | null;
  /** Year to post count across published posts */
  postsPerYear: Record<string, number>;
  /** Month (YYYY-MM) to post count across published posts */
  postsPerMonth: Record<string, number>;
}
