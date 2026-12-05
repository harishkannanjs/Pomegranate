export const SOCIAL_PLATFORMS = [
  'github',
  'twitter',
  'instagram',
  'facebook',
  'linkedin',
  'youtube',
  'email',
] as const;

export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  github: 'GitHub',
  twitter: 'X / Twitter',
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
  email: 'Email',
};

export const PLATFORM_PLACEHOLDERS: Record<SocialPlatform, string> = {
  github: 'https://github.com/username or @username',
  twitter: 'https://x.com/handle or @handle',
  instagram: 'https://instagram.com/username or @username',
  facebook: 'https://facebook.com/username or username',
  linkedin: 'https://linkedin.com/in/username or in/username',
  youtube: 'https://youtube.com/@channel or @channel',
  email: 'author@example.com',
};

const ALLOWED_HOSTS: Record<Exclude<SocialPlatform, 'email'>, string[]> = {
  github: ['github.com', 'www.github.com'],
  twitter: ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'],
  instagram: ['instagram.com', 'www.instagram.com'],
  facebook: ['facebook.com', 'www.facebook.com'],
  linkedin: ['linkedin.com', 'www.linkedin.com'],
  youtube: ['youtube.com', 'www.youtube.com'],
};

/**
 * Strips dangerous control characters and trims leading/trailing whitespace.
 */
export function sanitizeString(val: unknown): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\x00-\x1F\x7F]/g, '').trim();
}

/**
 * Normalizes a raw social value (e.g. handle -> canonical URL).
 */
export function normalizeSocialValue(platform: SocialPlatform, rawValue: string): string {
  const sanitized = sanitizeString(rawValue);
  if (!sanitized) return '';

  if (platform === 'email') {
    return sanitized.replace(/^mailto:/i, '').trim();
  }

  // If already an absolute URL
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//i.test(sanitized)) {
    return sanitized;
  }

  // Bare handle normalization
  const cleanHandle = sanitized.replace(/^@/, '').trim();
  switch (platform) {
    case 'github':
      return `https://github.com/${cleanHandle}`;
    case 'twitter':
      return `https://x.com/${cleanHandle}`;
    case 'instagram':
      return `https://instagram.com/${cleanHandle}`;
    case 'facebook':
      return `https://facebook.com/${cleanHandle}`;
    case 'linkedin': {
      const pathPart = cleanHandle.startsWith('in/') ? cleanHandle : `in/${cleanHandle}`;
      return `https://linkedin.com/${pathPart}`;
    }
    case 'youtube': {
      const channelPart = sanitized.startsWith('@') ? sanitized : `@${sanitized}`;
      return `https://youtube.com/${channelPart}`;
    }
    default:
      return sanitized;
  }
}

/**
 * Formats a valid social value for public rendering (e.g. mailto: for email).
 */
export function formatSocialUrl(platform: SocialPlatform, value: string): string {
  const normalized = normalizeSocialValue(platform, value);
  if (!normalized) return '';
  if (platform === 'email') {
    return `mailto:${normalized.replace(/^mailto:/i, '')}`;
  }
  return normalized;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  normalized?: string;
}

/**
 * Validates a social value against protocol, domain, length, and security rules.
 */
export function validateSocialValue(platform: SocialPlatform, rawValue: string): ValidationResult {
  if (typeof rawValue !== 'string') {
    return { valid: false, error: 'Value must be a string' };
  }

  if (/[\x00-\x1F\x7F]/.test(rawValue)) {
    return { valid: false, error: 'Control characters are forbidden' };
  }

  const sanitized = sanitizeString(rawValue);

  if (!sanitized) {
    return { valid: false, error: 'Value cannot be empty' };
  }

  if (sanitized.length > 200) {
    return { valid: false, error: 'Value exceeds maximum length of 200 characters' };
  }

  // Disallow dangerous schemes and patterns
  const lower = sanitized.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('//')
  ) {
    return { valid: false, error: 'Disallowed scheme or protocol-relative URL' };
  }

  if (sanitized.includes('@') && platform !== 'email') {
    // Check for credential embedded in URL: https://user:pass@host
    if (/:\/\/[^/]+@/.test(sanitized)) {
      return { valid: false, error: 'Credentials embedded in URL are forbidden' };
    }
  }

  if (platform === 'email') {
    const emailCandidate = sanitized.replace(/^mailto:/i, '').trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (!emailRegex.test(emailCandidate)) {
      return { valid: false, error: 'Invalid email address format' };
    }
    return { valid: true, normalized: emailCandidate };
  }

  // URL Platforms
  const normalizedUrl = normalizeSocialValue(platform, sanitized);
  try {
    const parsed = new URL(normalizedUrl);
    if (parsed.protocol !== 'https:') {
      return { valid: false, error: 'Only secure https:// URLs are allowed' };
    }

    const allowed = ALLOWED_HOSTS[platform];
    const host = parsed.hostname.toLowerCase();
    if (!allowed.includes(host)) {
      return {
        valid: false,
        error: `Expected domain for ${PLATFORM_LABELS[platform]} (${allowed.join(' or ')}), got: ${host}`,
      };
    }

    // Path must not be root-only unless allowed
    if (parsed.pathname === '/' || parsed.pathname === '') {
      return { valid: false, error: 'URL must include a valid profile path or handle' };
    }

    return { valid: true, normalized: normalizedUrl };
  } catch {
    return { valid: false, error: 'Invalid URL format' };
  }
}
