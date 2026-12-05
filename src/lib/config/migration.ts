import { SOCIAL_PLATFORMS, type SocialPlatform } from './validation';
import type { HomeConfig } from './schema';

const LEGACY_FIELD_MAP: Record<SocialPlatform, string> = {
  github: 'githubUrl',
  twitter: 'twitterUrl',
  instagram: 'instagramUrl',
  facebook: 'facebookUrl',
  linkedin: 'linkedinUrl',
  youtube: 'youtubeUrl',
  email: 'email',
};

interface RawItemShape {
  enabled?: unknown;
  value?: unknown;
}

interface RawHomeShape {
  social?: Record<string, RawItemShape>;
  sections?: {
    standalone?: { enabled?: unknown };
    series?: { enabled?: unknown };
  };
  counts?: {
    articles?: { enabled?: unknown };
    series?: { enabled?: unknown };
  };
}

/**
 * Idempotently derives or migrates a complete HomeConfig from raw profile data.
 * Guarantees zero visual regression when migrating from legacy profile.json without a home block.
 */
export function deriveHomeConfig(rawProfile: Record<string, unknown> = {}): HomeConfig {
  const existingHome: RawHomeShape | null =
    rawProfile && typeof rawProfile.home === 'object' && rawProfile.home !== null
      ? (rawProfile.home as RawHomeShape)
      : null;

  const social: Record<string, { enabled: boolean; value: string }> = {};

  for (const platform of SOCIAL_PLATFORMS) {
    if (existingHome?.social && typeof existingHome.social[platform] === 'object' && existingHome.social[platform] !== null) {
      const existingItem = existingHome.social[platform];
      social[platform] = {
        enabled:
          existingItem.enabled !== undefined
            ? Boolean(existingItem.enabled)
            : Boolean(
                typeof existingItem.value === 'string' && existingItem.value.trim().length > 0
              ),
        value: typeof existingItem.value === 'string' ? existingItem.value : '',
      };
    } else {
      // Legacy fallback
      const legacyKey = LEGACY_FIELD_MAP[platform];
      const legacyVal = rawProfile ? rawProfile[legacyKey] : undefined;
      const hasLegacy = typeof legacyVal === 'string' && legacyVal.trim().length > 0;
      social[platform] = {
        enabled: hasLegacy,
        value: hasLegacy ? (legacyVal as string).trim() : '',
      };
    }
  }

  // Preserve any extra custom social platforms present in existingHome
  if (existingHome?.social) {
    for (const [key, item] of Object.entries(existingHome.social)) {
      if (!social[key] && item && typeof item === 'object') {
        social[key] = {
          enabled: Boolean(item.enabled),
          value: typeof item.value === 'string' ? item.value : '',
        };
      }
    }
  }

  const sections = {
    standalone: {
      enabled: existingHome?.sections?.standalone?.enabled !== undefined
        ? Boolean(existingHome.sections.standalone.enabled)
        : true,
    },
    series: {
      enabled: existingHome?.sections?.series?.enabled !== undefined
        ? Boolean(existingHome.sections.series.enabled)
        : true,
    },
  };

  const counts = {
    articles: {
      enabled: existingHome?.counts?.articles?.enabled !== undefined
        ? Boolean(existingHome.counts.articles.enabled)
        : true,
    },
    series: {
      enabled: existingHome?.counts?.series?.enabled !== undefined
        ? Boolean(existingHome.counts.series.enabled)
        : true,
    },
  };

  return { social, sections, counts };
}
