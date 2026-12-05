export type ImportSourceKind =
  | 'medium-feed'
  | 'zip'
  | 'feed'
  | 'sitemap'
  | 'direct-feed'
  | 'direct-sitemap'
  | 'page'
  | 'saved-html';

export interface DiscoveredPost {
  id: string;
  title: string;
  pubDate: string; // YYYY-MM-DD
  canonicalUrl: string;
  importedFrom: string;
  excerpt: string;
  tags: string[];
  wordCount: number;
  imageCount: number;
  seriesHint?: {
    name: string;
    part?: number;
    reason?: string;
  } | null;
  /** Pre-extracted HTML (e.g. from feed content:encoded or ZIP) */
  cachedHtml?: string;
  /** Pre-converted Markdown body (if already extracted) */
  cachedMarkdown?: string;
  /** Reference to ZIP entry when sourced from Medium export ZIP */
  zipSessionId?: string;
  zipEntry?: string;
  /** Optional raw image URLs found during discovery */
  images?: string[];
  /** Suggested filename (before collision suffixing) */
  suggestedFilename?: string;
}

export interface SeriesSuggestion {
  id: string;
  name: string;
  seriesSlug: string;
  reason: string;
  posts: Array<{ id: string; part: number; title: string }>;
}

export type DiscoverEvent =
  | { type: 'source'; source: ImportSourceKind; label: string; url?: string; zipSessionId?: string }
  | { type: 'warning'; message: string }
  | { type: 'post'; post: DiscoveredPost }
  | { type: 'progress'; discovered: number; total?: number; message?: string }
  | { type: 'done'; total: number; suggestions: SeriesSuggestion[] }
  | { type: 'error'; message: string };

export interface CommitItemInput {
  id: string;
  title: string;
  pubDate?: string;
  description?: string;
  tags?: string[];
  canonicalUrl?: string;
  importedFrom?: string;
  track: 'standalone' | 'series';
  seriesName?: string;
  seriesPart?: number;
  seriesTotal?: number;
  filename?: string;
  markdown?: string;
  cachedHtml?: string;
  zipSessionId?: string;
  zipEntry?: string;
}

export interface CommitOptions {
  downloadImages: boolean;
  draft: boolean;
  source?: string;
  rightsConfirmed: boolean;
}

export type CommitEvent =
  | { type: 'item-start'; id: string; index: number; total: number }
  | { type: 'item-stage'; id: string; stage: 'converted' | 'images' | 'saved' }
  | {
      type: 'item-done';
      id: string;
      success: true;
      filePath: string;
      postSlug: string;
      url: string;
      imagesSaved: string[];
      imageWarnings: string[];
      renamedFrom?: string;
    }
  | { type: 'item-error'; id: string; success: false; error: string }
  | {
      type: 'done';
      importId: string;
      total: number;
      succeeded: number;
      failed: number;
      imagesSaved: number;
      manifestPath: string;
    };

export interface ImportManifest {
  id: string;
  createdAt: string;
  source: string;
  files: string[];
  images: string[];
  undoneAt?: string;
  items: Array<{
    id: string;
    title: string;
    filePath: string;
    postSlug: string;
    canonicalUrl?: string;
    images: string[];
  }>;
}
