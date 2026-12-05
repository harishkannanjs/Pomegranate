import {
  SOCIAL_PLATFORMS,
  PLATFORM_LABELS,
  formatSocialUrl,
  type SocialPlatform,
} from './validation';
import type { HomeConfig } from './schema';

interface ConfigWithHome {
  home?: HomeConfig;
  sections?: HomeConfig['sections'];
  counts?: HomeConfig['counts'];
  social?: HomeConfig['social'];
}

function resolveHomeConfig(config: unknown): HomeConfig | null {
  if (!config || typeof config !== 'object') return null;
  const candidate = config as ConfigWithHome;
  if (candidate.home && typeof candidate.home === 'object') {
    return candidate.home;
  }
  if (candidate.sections && candidate.counts && candidate.social) {
    return config as HomeConfig;
  }
  return null;
}

/**
 * Checks if a specific content section (standalone or series) is enabled.
 */
export function isSectionEnabled(config: unknown, section: 'standalone' | 'series'): boolean {
  const home = resolveHomeConfig(config);
  if (!home?.sections) return true; // Default fallback: enabled
  return Boolean(home.sections[section]?.enabled);
}

/**
 * Checks if a specific author box count metric is enabled.
 */
export function isCountEnabled(config: unknown, count: 'articles' | 'series'): boolean {
  const home = resolveHomeConfig(config);
  if (!home?.counts) return true; // Default fallback: enabled
  return Boolean(home.counts[count]?.enabled);
}

/**
 * Checks if a specific social network icon is enabled.
 */
export function isSocialEnabled(config: unknown, platform: SocialPlatform): boolean {
  const home = resolveHomeConfig(config);
  if (!home?.social) return false;
  const item = home.social[platform];
  return Boolean(item?.enabled && item.value && item.value.trim().length > 0);
}

export interface PublicSocialLink {
  platform: SocialPlatform;
  url: string;
  label: string;
}

/**
 * Returns all enabled, non-empty social links formatted for public presentation.
 */
export function getPublicSocialLinks(config: unknown): PublicSocialLink[] {
  const home = resolveHomeConfig(config);
  if (!home?.social) return [];

  const links: PublicSocialLink[] = [];
  for (const platform of SOCIAL_PLATFORMS) {
    const item = home.social[platform];
    if (item?.enabled && item.value && item.value.trim().length > 0) {
      const formatted = formatSocialUrl(platform, item.value);
      if (formatted) {
        links.push({
          platform,
          url: formatted,
          label: PLATFORM_LABELS[platform] || platform,
        });
      }
    }
  }
  return links;
}

/**
 * Indicates whether at least one public social link is enabled and active.
 */
export function hasAnyPublicSocial(config: unknown): boolean {
  return getPublicSocialLinks(config).length > 0;
}
