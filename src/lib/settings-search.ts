export type SettingsCategoryId =
  | 'profile'
  | 'appearance'
  | 'reader'
  | 'content'
  | 'deploy'
  | 'system';

export interface SettingsCategoryMeta {
  id: SettingsCategoryId;
  label: string;
  shortLabel: string;
  description: string;
}

export const SETTINGS_CATEGORIES: readonly SettingsCategoryMeta[] = [
  {
    id: 'profile',
    label: 'Profile',
    shortLabel: 'Profile',
    description: 'Author identity, avatar, bio, and social links',
  },
  {
    id: 'appearance',
    label: 'Appearance',
    shortLabel: 'Appearance',
    description: 'Theme packs, fonts, and color mode preference',
  },
  {
    id: 'reader',
    label: 'Reader',
    shortLabel: 'Reader',
    description: 'Article reading tools and interactive features',
  },
  {
    id: 'content',
    label: 'Content',
    shortLabel: 'Content',
    description: 'Home visibility, published posts, and trash recovery',
  },
  {
    id: 'deploy',
    label: 'Deploy',
    shortLabel: 'Deploy',
    description: 'GitHub authentication and hosting targets',
  },
  {
    id: 'system',
    label: 'Privacy & Advanced',
    shortLabel: 'Privacy',
    description: 'Privacy controls, backups, API keys, and raw config',
  },
] as const;

export const SUGGESTED_SEARCH_TERMS = [
  'theme',
  'avatar',
  'reader',
  'deploy',
  'groq',
  'trash',
] as const;

export interface SettingsSearchEntry {
  id: string;
  category: SettingsCategoryId;
  title: string;
  description: string;
  keywords: string[];
}

export interface SettingsMatchResult {
  matched: boolean;
  score: number;
}

const VALID_CATEGORY_IDS = new Set<string>(SETTINGS_CATEGORIES.map((c) => c.id));

const CATEGORY_LABEL_MAP = new Map<SettingsCategoryId, string>(
  SETTINGS_CATEGORIES.map((c) => [c.id, c.label.toLowerCase()])
);

export function isValidSettingsCategory(value: string | null | undefined): value is SettingsCategoryId {
  return typeof value === 'string' && VALID_CATEGORY_IDS.has(value);
}

export function tokenizeQuery(query: string): string[] {
  if (!query) return [];
  const rawTerms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return Array.from(new Set(rawTerms));
}

export function matchSettingEntry(
  entry: SettingsSearchEntry,
  terms: string[]
): SettingsMatchResult {
  if (terms.length === 0) {
    return { matched: true, score: 0 };
  }

  const title = entry.title.toLowerCase();
  const description = entry.description.toLowerCase();
  const keywordsText = entry.keywords.join(' ').toLowerCase();
  const categoryLabel = CATEGORY_LABEL_MAP.get(entry.category) || '';
  const combined = `${title} ${keywordsText} ${description} ${categoryLabel}`;

  let score = 0;

  const fullPhrase = terms.join(' ');
  if (terms.length > 1 && title.includes(fullPhrase)) {
    score += 10;
  }

  for (const term of terms) {
    if (!combined.includes(term)) {
      return { matched: false, score: 0 };
    }
    if (title.includes(term)) score += 5;
    if (keywordsText.includes(term)) score += 3;
    if (categoryLabel.includes(term)) score += 2;
    if (description.includes(term)) score += 1;
  }

  return { matched: true, score };
}

export function computeCategoryCounts(
  entries: SettingsSearchEntry[],
  matchedIds: Set<string>
): Record<SettingsCategoryId, number> {
  const counts: Record<SettingsCategoryId, number> = {
    profile: 0,
    appearance: 0,
    reader: 0,
    content: 0,
    deploy: 0,
    system: 0,
  };

  for (const entry of entries) {
    if (matchedIds.has(entry.id)) {
      counts[entry.category] += 1;
    }
  }

  return counts;
}

export interface SettingsFormSnapshot {
  author: string;
  handle: string;
  role: string;
  email: string;
  description: string;
  social: Record<string, { enabled: boolean; value: string }>;
  features: Record<string, boolean>;
  privacy: Record<string, boolean>;
  homeSections: { standalone: boolean; series: boolean };
  deployTargets: { vercel: string; netlify: string; cloudflare: string };
}

export interface SettingsDirtyField {
  category: SettingsCategoryId;
  fieldLabel: string;
  targetId: string;
}

export interface SettingsDirtyCategorySummary {
  category: SettingsCategoryId;
  label: string;
  fields: SettingsDirtyField[];
}

const SOCIAL_FIELD_LABELS: Record<string, { label: string; inputId: string; toggleId: string }> = {
  email: { label: 'Email', inputId: 'prof-author-email', toggleId: 'toggle-social-email' },
  github: { label: 'GitHub URL', inputId: 'prof-author-github', toggleId: 'toggle-social-github' },
  twitter: {
    label: 'Twitter / X URL',
    inputId: 'prof-author-twitter',
    toggleId: 'toggle-social-twitter',
  },
  instagram: {
    label: 'Instagram URL',
    inputId: 'prof-author-instagram',
    toggleId: 'toggle-social-instagram',
  },
  facebook: {
    label: 'Facebook URL',
    inputId: 'prof-author-facebook',
    toggleId: 'toggle-social-facebook',
  },
  linkedin: {
    label: 'LinkedIn URL',
    inputId: 'prof-author-linkedin',
    toggleId: 'toggle-social-linkedin',
  },
  youtube: {
    label: 'YouTube URL',
    inputId: 'prof-author-youtube',
    toggleId: 'toggle-social-youtube',
  },
};

const FEATURE_FIELD_LABELS: Record<string, string> = {
  audioReader: 'Listen (Audio Reader)',
  readerMode: 'Eye Comfort (Reader Mode)',
  textMagnifier: 'Text Magnifier',
  copyLink: 'Copy Page Link',
  copyMarkdown: 'Copy as Markdown',
  tableOfContents: 'Table of Contents',
  readingProgressBar: 'Reading Progress Bar',
  relatedPosts: 'Related Posts',
  highlighter: 'Highlighter',
  destroyBlog: 'Destroy This Blog',
  destroyPage: 'Destroy This Blog',
};

const PRIVACY_FIELD_LABELS: Record<string, string> = {
  analytics: 'Opt-in Cookie-Free Analytics',
  footerNote: 'Footer Privacy Notice',
};

export function computeDirtyChanges(
  current: SettingsFormSnapshot,
  baseline: SettingsFormSnapshot
): SettingsDirtyCategorySummary[] {
  const byCategory: Record<SettingsCategoryId, SettingsDirtyField[]> = {
    profile: [],
    appearance: [],
    reader: [],
    content: [],
    deploy: [],
    system: [],
  };

  // Profile fields
  if (current.author !== baseline.author) {
    byCategory.profile.push({
      category: 'profile',
      fieldLabel: 'Author Name',
      targetId: 'prof-author-name',
    });
  }
  if (current.handle !== baseline.handle) {
    byCategory.profile.push({
      category: 'profile',
      fieldLabel: 'Handle (@username)',
      targetId: 'prof-author-handle',
    });
  }
  if (current.role !== baseline.role) {
    byCategory.profile.push({
      category: 'profile',
      fieldLabel: 'Role / Tagline',
      targetId: 'prof-author-role',
    });
  }
  const emailTextChanged = current.email !== baseline.email;
  if (emailTextChanged) {
    byCategory.profile.push({
      category: 'profile',
      fieldLabel: 'Email',
      targetId: 'prof-author-email',
    });
  }
  if (current.description !== baseline.description) {
    byCategory.profile.push({
      category: 'profile',
      fieldLabel: 'Bio / Description',
      targetId: 'prof-author-bio',
    });
  }

  for (const [platform, meta] of Object.entries(SOCIAL_FIELD_LABELS)) {
    const curSocial = current.social?.[platform];
    const baseSocial = baseline.social?.[platform];
    if (!curSocial && !baseSocial) continue;

    const enabledChanged = Boolean(curSocial?.enabled) !== Boolean(baseSocial?.enabled);
    const valueChanged = (curSocial?.value ?? '') !== (baseSocial?.value ?? '');

    if (platform === 'email') {
      if (enabledChanged) {
        byCategory.profile.push({
          category: 'profile',
          fieldLabel: 'Email Visibility',
          targetId: meta.toggleId,
        });
      }
      continue;
    }

    if (enabledChanged || valueChanged) {
      byCategory.profile.push({
        category: 'profile',
        fieldLabel: enabledChanged && !valueChanged ? `${meta.label} Visibility` : meta.label,
        targetId: enabledChanged && !valueChanged ? meta.toggleId : meta.inputId,
      });
    }
  }

  // Reader features (deduplicate destroyBlog / destroyPage alias)
  const seenDestroyAlias = new Set<string>();
  const featureKeys = new Set([
    ...Object.keys(current.features || {}),
    ...Object.keys(baseline.features || {}),
  ]);
  for (const key of featureKeys) {
    if (Boolean(current.features?.[key]) === Boolean(baseline.features?.[key])) continue;
    if (key === 'destroyPage' || key === 'destroyBlog') {
      if (seenDestroyAlias.has('destroyBlog')) continue;
      seenDestroyAlias.add('destroyBlog');
      byCategory.reader.push({
        category: 'reader',
        fieldLabel: FEATURE_FIELD_LABELS.destroyBlog,
        targetId: 'feature-destroyBlog',
      });
      continue;
    }
    byCategory.reader.push({
      category: 'reader',
      fieldLabel: FEATURE_FIELD_LABELS[key] || key,
      targetId: `feature-${key}`,
    });
  }

  // Content (Home visibility sections)
  if (Boolean(current.homeSections?.standalone) !== Boolean(baseline.homeSections?.standalone)) {
    byCategory.content.push({
      category: 'content',
      fieldLabel: 'Standalone Essays Visibility',
      targetId: 'toggle-section-standalone',
    });
  }
  if (Boolean(current.homeSections?.series) !== Boolean(baseline.homeSections?.series)) {
    byCategory.content.push({
      category: 'content',
      fieldLabel: 'Multi-Part Series Visibility',
      targetId: 'toggle-section-series',
    });
  }

  // Deploy targets
  if ((current.deployTargets?.vercel ?? '') !== (baseline.deployTargets?.vercel ?? '')) {
    byCategory.deploy.push({
      category: 'deploy',
      fieldLabel: 'Vercel Live URL',
      targetId: 'target-url-vercel',
    });
  }
  if ((current.deployTargets?.netlify ?? '') !== (baseline.deployTargets?.netlify ?? '')) {
    byCategory.deploy.push({
      category: 'deploy',
      fieldLabel: 'Netlify Live URL',
      targetId: 'target-url-netlify',
    });
  }
  if ((current.deployTargets?.cloudflare ?? '') !== (baseline.deployTargets?.cloudflare ?? '')) {
    byCategory.deploy.push({
      category: 'deploy',
      fieldLabel: 'Cloudflare Pages Live URL',
      targetId: 'target-url-cloudflare',
    });
  }

  // Privacy & Advanced
  const privacyKeys = new Set([
    ...Object.keys(current.privacy || {}),
    ...Object.keys(baseline.privacy || {}),
  ]);
  for (const key of privacyKeys) {
    if (Boolean(current.privacy?.[key]) === Boolean(baseline.privacy?.[key])) continue;
    byCategory.system.push({
      category: 'system',
      fieldLabel: PRIVACY_FIELD_LABELS[key] || key,
      targetId: `privacy-${key}`,
    });
  }

  return SETTINGS_CATEGORIES.filter((cat) => byCategory[cat.id].length > 0).map((cat) => ({
    category: cat.id,
    label: cat.label,
    fields: byCategory[cat.id],
  }));
}
