import { describe, it, expect } from 'vitest';
import {
  homeConfigSchema,
  deriveHomeConfig,
  validateSocialValue,
  normalizeSocialValue,
  isSectionEnabled,
  isCountEnabled,
  isSocialEnabled,
  formatSocialUrl,
  type HomeConfig,
} from '../src/lib/config';
import { getPublicPosts } from '../src/lib/posts/selectors';
import type { PostRecord } from '../src/lib/posts/types';

describe('Home Visibility Config: Schema, Migration, & Validation', () => {
  describe('Migration & Derivation (deriveHomeConfig)', () => {
    it('derives default home block reproducing existing behavior when profile has no home property', () => {
      const legacyProfile = {
        author: 'Alice Reed',
        githubUrl: 'https://github.com/alicereed',
        twitterUrl: 'https://x.com/alicereed',
        instagramUrl: 'https://instagram.com/alicereed',
        facebookUrl: '',
        linkedinUrl: 'https://linkedin.com/in/alicereed',
        youtubeUrl: '',
        email: 'alice@example.com',
      };

      const derived = deriveHomeConfig(legacyProfile);

      // Non-empty legacy values are enabled with original values
      expect(derived.social.github).toEqual({
        enabled: true,
        value: 'https://github.com/alicereed',
      });
      expect(derived.social.twitter).toEqual({ enabled: true, value: 'https://x.com/alicereed' });
      expect(derived.social.instagram).toEqual({
        enabled: true,
        value: 'https://instagram.com/alicereed',
      });
      expect(derived.social.linkedin).toEqual({
        enabled: true,
        value: 'https://linkedin.com/in/alicereed',
      });
      expect(derived.social.email).toEqual({ enabled: true, value: 'alice@example.com' });

      // Empty legacy values are disabled
      expect(derived.social.facebook).toEqual({ enabled: false, value: '' });
      expect(derived.social.youtube).toEqual({ enabled: false, value: '' });

      // Sections and counts default to enabled
      expect(derived.sections.standalone.enabled).toBe(true);
      expect(derived.sections.series.enabled).toBe(true);
      expect(derived.counts.articles.enabled).toBe(true);
      expect(derived.counts.series.enabled).toBe(true);
    });

    it('is idempotent when run repeatedly on already migrated config', () => {
      const config1 = deriveHomeConfig({});
      const config2 = deriveHomeConfig({ home: config1 });
      expect(config2).toEqual(config1);
    });

    it('preserves existing home configuration and merges missing keys without data loss', () => {
      const partialProfile = {
        home: {
          social: {
            github: { enabled: true, value: 'https://github.com/alice' },
            // twitter missing
          },
          sections: {
            standalone: { enabled: true },
            series: { enabled: false }, // explicitly disabled
          },
          counts: {
            articles: { enabled: false },
          },
        },
      };

      const derived = deriveHomeConfig(partialProfile);
      expect(derived.social.github).toEqual({ enabled: true, value: 'https://github.com/alice' });
      expect(derived.social.twitter.enabled).toBe(false);
      expect(derived.sections.standalone.enabled).toBe(true);
      expect(derived.sections.series.enabled).toBe(false);
      expect(derived.counts.articles.enabled).toBe(false);
      expect(derived.counts.series.enabled).toBe(true); // defaulted
    });
  });

  describe('Validation & Sanitization (validateSocialValue & normalizeSocialValue)', () => {
    it('normalizes bare handles to canonical URLs for URL platforms', () => {
      expect(normalizeSocialValue('github', 'torvalds')).toBe('https://github.com/torvalds');
      expect(normalizeSocialValue('github', '@torvalds')).toBe('https://github.com/torvalds');
      expect(normalizeSocialValue('twitter', '@jack')).toBe('https://x.com/jack');
      expect(normalizeSocialValue('twitter', 'jack')).toBe('https://x.com/jack');
      expect(normalizeSocialValue('instagram', '@natgeo')).toBe('https://instagram.com/natgeo');
      expect(normalizeSocialValue('facebook', 'meta')).toBe('https://facebook.com/meta');
      expect(normalizeSocialValue('linkedin', 'in/satyanadella')).toBe(
        'https://linkedin.com/in/satyanadella'
      );
      expect(normalizeSocialValue('youtube', '@mkbhd')).toBe('https://youtube.com/@mkbhd');
    });

    it('formats URLs including email mailto prefix properly', () => {
      expect(formatSocialUrl('github', 'torvalds')).toBe('https://github.com/torvalds');
      expect(formatSocialUrl('email', 'author@example.com')).toBe('mailto:author@example.com');
      expect(formatSocialUrl('email', 'mailto:author@example.com')).toBe(
        'mailto:author@example.com'
      );
    });

    it('validates and accepts valid https URLs on allowed host domains', () => {
      expect(validateSocialValue('github', 'https://github.com/torvalds').valid).toBe(true);
      expect(validateSocialValue('twitter', 'https://x.com/elonmusk').valid).toBe(true);
      expect(validateSocialValue('twitter', 'https://twitter.com/jack').valid).toBe(true);
      expect(validateSocialValue('instagram', 'https://instagram.com/pomegranate').valid).toBe(
        true
      );
      expect(validateSocialValue('linkedin', 'https://linkedin.com/in/developer').valid).toBe(true);
      expect(validateSocialValue('email', 'author@example.com').valid).toBe(true);
      expect(validateSocialValue('email', 'mailto:author@example.com').valid).toBe(true);
    });

    it('rejects disallowed schemes: javascript:, data:, vbscript:, protocol-relative', () => {
      expect(validateSocialValue('github', 'javascript:alert(1)').valid).toBe(false);
      expect(validateSocialValue('twitter', 'data:text/html,<script>alert(1)</script>').valid).toBe(
        false
      );
      expect(validateSocialValue('instagram', 'vbscript:msgbox(1)').valid).toBe(false);
      expect(validateSocialValue('linkedin', '//evil.com').valid).toBe(false);
      expect(validateSocialValue('github', 'http://github.com/torvalds').valid).toBe(false); // only https
    });

    it('rejects malicious control characters, credentials, and excessive length (>200 chars)', () => {
      expect(validateSocialValue('github', 'https://user:pass@github.com/foo').valid).toBe(false);
      expect(validateSocialValue('github', 'https://github.com/foo\x00bar').valid).toBe(false);
      expect(validateSocialValue('github', 'https://github.com/' + 'a'.repeat(250)).valid).toBe(
        false
      );
    });

    it('rejects invalid email formats', () => {
      expect(validateSocialValue('email', 'not-an-email').valid).toBe(false);
      expect(validateSocialValue('email', '@missing-user.com').valid).toBe(false);
      expect(validateSocialValue('email', 'missing-domain@').valid).toBe(false);
    });
  });

  describe('Zod Schema Constraints (homeConfigSchema)', () => {
    it('accepts valid home configuration', () => {
      const valid: HomeConfig = {
        social: {
          github: { enabled: true, value: 'https://github.com/user' },
          twitter: { enabled: false, value: '' },
          instagram: { enabled: false, value: '' },
          facebook: { enabled: false, value: '' },
          linkedin: { enabled: false, value: '' },
          youtube: { enabled: false, value: '' },
          email: { enabled: true, value: 'user@example.com' },
        },
        sections: {
          standalone: { enabled: true },
          series: { enabled: false },
        },
        counts: {
          articles: { enabled: true },
          series: { enabled: false },
        },
      };

      const result = homeConfigSchema.safeParse(valid);
      expect(result.success).toBe(true);
      expect(isSectionEnabled(valid, 'standalone')).toBe(true);
      expect(isSectionEnabled(valid, 'series')).toBe(false);
      expect(isCountEnabled(valid, 'articles')).toBe(true);
      expect(isCountEnabled(valid, 'series')).toBe(false);
      expect(isSocialEnabled(valid, 'github')).toBe(true);
      expect(isSocialEnabled(valid, 'twitter')).toBe(false);
    });

    it('rejects configuration where both standalone and series sections are disabled', () => {
      const invalid = {
        social: {},
        sections: {
          standalone: { enabled: false },
          series: { enabled: false },
        },
        counts: {
          articles: { enabled: true },
          series: { enabled: true },
        },
      };

      const result = homeConfigSchema.safeParse(invalid);
      expect(result.success).toBe(false);
    });

    it('rejects configuration where an enabled social item has an empty or invalid value', () => {
      const invalid = {
        social: {
          github: { enabled: true, value: '   ' },
        },
        sections: {
          standalone: { enabled: true },
          series: { enabled: true },
        },
        counts: {
          articles: { enabled: true },
          series: { enabled: true },
        },
      };

      const result = homeConfigSchema.safeParse(invalid);
      expect(result.success).toBe(false);
    });

    it('allows disabled social items to retain their stored values', () => {
      const valid = {
        social: {
          github: { enabled: false, value: 'https://github.com/my-profile' },
        },
        sections: {
          standalone: { enabled: true },
          series: { enabled: true },
        },
        counts: {
          articles: { enabled: true },
          series: { enabled: true },
        },
      };

      const result = homeConfigSchema.safeParse(valid);
      expect(result.success).toBe(true);
    });
  });

  describe('Post Visibility Filtering (getPublicPosts)', () => {
    const mockPosts: PostRecord[] = [
      {
        id: 'standalone-1.md',
        slug: 'standalone-1',
        title: 'Standalone 1',
        description: 'Desc 1',
        filePath: 'Blogs/standalone/standalone-1.md',
        body: 'Body 1',
        rawContent: 'Body 1',
        track: 'standalone',
        status: 'ok',
        draft: false,
        pubDate: new Date('2026-01-01'),
        tags: ['test'],
        wordCount: 500,
        readingMinutes: 3,
        hasAudio: false,
        contentHash: 'a'.repeat(64),
      },
      {
        id: 'series-p1.md',
        slug: 'series-p1',
        title: 'Series Part 1',
        description: 'Desc 2',
        filePath: 'Blogs/series/db/01.md',
        body: 'Body 2',
        rawContent: 'Body 2',
        track: 'series',
        series: 'Databases',
        seriesPart: 1,
        seriesTotal: 2,
        status: 'ok',
        draft: false,
        pubDate: new Date('2026-01-02'),
        tags: ['db'],
        wordCount: 800,
        readingMinutes: 4,
        hasAudio: false,
        contentHash: 'b'.repeat(64),
      },
      {
        id: 'draft.md',
        slug: 'draft',
        title: 'Draft Post',
        description: 'Desc 3',
        filePath: 'Blogs/standalone/draft.md',
        body: 'Body 3',
        rawContent: 'Body 3',
        track: 'standalone',
        status: 'ok',
        draft: true, // draft must never be public
        pubDate: new Date('2026-01-03'),
        tags: ['draft'],
        wordCount: 200,
        readingMinutes: 1,
        hasAudio: false,
        contentHash: 'c'.repeat(64),
      },
    ];

    it('returns both standalone and series published posts when both sections are enabled', () => {
      const config: HomeConfig = {
        social: {},
        sections: { standalone: { enabled: true }, series: { enabled: true } },
        counts: { articles: { enabled: true }, series: { enabled: true } },
      };

      const publicPosts = getPublicPosts(mockPosts, config);
      expect(publicPosts.map((p) => p.slug)).toEqual(['series-p1', 'standalone-1']);
    });

    it('excludes series posts when series section is disabled', () => {
      const config: HomeConfig = {
        social: {},
        sections: { standalone: { enabled: true }, series: { enabled: false } },
        counts: { articles: { enabled: true }, series: { enabled: true } },
      };

      const publicPosts = getPublicPosts(mockPosts, config);
      expect(publicPosts.map((p) => p.slug)).toEqual(['standalone-1']);
    });

    it('excludes standalone posts when standalone section is disabled', () => {
      const config: HomeConfig = {
        social: {},
        sections: { standalone: { enabled: false }, series: { enabled: true } },
        counts: { articles: { enabled: true }, series: { enabled: true } },
      };

      const publicPosts = getPublicPosts(mockPosts, config);
      expect(publicPosts.map((p) => p.slug)).toEqual(['series-p1']);
    });
  });
});
