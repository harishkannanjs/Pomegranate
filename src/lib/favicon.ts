import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { getRelativePath, siteConfig } from '@/site.config';
import { getTheme } from '@/lib/themes';

export const FAVICON_ROUTE = '/favicon-avatar.png';
export const FAVICON_DEFAULT_PNG = '/favicon.png';
export const FAVICON_DEFAULT_ICO = '/favicon.ico';
export const WEB_MANIFEST_ROUTE = '/site.webmanifest';
export const FAVICON_SIZE = 192;
export const FAVICON_RADIUS_RATIO = 0.22;
export const FAVICON_RADIUS = Math.round(FAVICON_SIZE * FAVICON_RADIUS_RATIO);

export const FAVICON_SIZES = {
  16: '/favicon-16x16.png',
  32: '/favicon-32x32.png',
  180: '/apple-touch-icon.png',
  192: FAVICON_ROUTE,
  512: '/icon-512.png',
} as const;

export type FaviconSize = keyof typeof FAVICON_SIZES;

const ALLOWED_EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
};

export interface ResolvedAvatarFile {
  absPath: string;
  relPath: string;
  ext: string;
  mime: string;
}

export interface RenderedFavicon {
  png: Buffer;
  version: string;
  mime: 'image/png';
  size: number;
}

export interface DynamicFaviconInfo {
  hasCustom: boolean;
  href: string;
  type: string;
  version: string;
}

export interface DynamicFaviconSet {
  hasCustom: boolean;
  version: string;
  icon16: string;
  icon32: string;
  appleTouchIcon180: string;
  icon192: string;
  icon512: string;
  manifestHref: string;
  themeColor: string;
}

export interface WebManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose: 'any';
}

export interface WebManifest {
  name: string;
  short_name: string;
  description: string;
  start_url: string;
  scope: string;
  display: 'standalone';
  background_color: string;
  theme_color: string;
  icons: WebManifestIcon[];
}

const renderCache = new Map<string, RenderedFavicon | null>();
let lastSourcePrefix = '';

function stripQueryAndHash(rawPath: string): string {
  return rawPath.split(/[?#]/, 1)[0] || '';
}

function isDisallowedScheme(rawPath: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(rawPath);
}

function getThemeColors(): { backgroundColor: string; themeColor: string } {
  const modePref = siteConfig.appearance?.mode;
  const colorMode = modePref === 'light' ? 'light' : 'dark';
  const activeTheme = getTheme(siteConfig.appearance?.theme);
  const bgBase = activeTheme.tokens[colorMode].read['bg-base'];
  return {
    backgroundColor: bgBase,
    themeColor: bgBase,
  };
}

function getManifestVersion(avatarVersion: string): string {
  const { backgroundColor, themeColor } = getThemeColors();
  const payload = JSON.stringify({
    avatarVersion,
    name: siteConfig.title || siteConfig.name || 'Pomegranate',
    description: siteConfig.description || '',
    backgroundColor,
    themeColor,
    startUrl: getRelativePath('/'),
  });
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 10);
}

/**
 * Safely resolves an uploaded profile avatar path to a real file inside `<cwd>/public`.
 * Rejects external URLs, data URIs, unsupported extensions, and path traversal attempts.
 */
export function resolveProfileAvatarFile(
  avatarPath: string = siteConfig.avatar || siteConfig.logo || '',
  cwd: string = process.cwd()
): ResolvedAvatarFile | null {
  const raw = typeof avatarPath === 'string' ? avatarPath.trim() : '';
  if (!raw || isDisallowedScheme(raw)) return null;

  const clean = stripQueryAndHash(raw);
  if (!clean || clean.includes('\0')) return null;

  const relative = clean.replace(/^[/\\]+/, '');
  if (!relative) return null;

  const ext = path.extname(relative).toLowerCase();
  const mime = ALLOWED_EXT_TO_MIME[ext];
  if (!mime) return null;

  const publicDir = path.resolve(cwd, 'public');
  const absPath = path.resolve(publicDir, relative);
  if (absPath === publicDir || !absPath.startsWith(publicDir + path.sep)) {
    return null;
  }

  try {
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size === 0) return null;
  } catch {
    return null;
  }

  const normalizedRel = '/' + path.relative(publicDir, absPath).split(path.sep).join('/');
  return { absPath, relPath: normalizedRel, ext, mime };
}

/**
 * Builds an SVG wrapper that center-crops the embedded image to a square and clips it
 * with transparent rounded corners matching `FAVICON_RADIUS_RATIO`.
 */
export function buildRoundedFaviconSvg(
  dataUri: string,
  size: number = FAVICON_SIZE,
  radius: number = Math.round(size * FAVICON_RADIUS_RATIO)
): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    '<defs>',
    '<clipPath id="favicon-rounded-clip">',
    `<rect x="0" y="0" width="${size}" height="${size}" rx="${radius}" ry="${radius}" />`,
    '</clipPath>',
    '</defs>',
    '<g clip-path="url(#favicon-rounded-clip)">',
    `<image href="${dataUri}" xlink:href="${dataUri}" x="0" y="0" width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice" />`,
    '</g>',
    '</svg>',
  ].join('');
}

function hasVisiblePixels(rgba: Buffer): boolean {
  const totalPixels = Math.floor(rgba.length / 4);
  const stride = Math.max(1, Math.min(16, Math.floor(totalPixels / 16) || 1));
  for (let p = 0; p < totalPixels; p += stride) {
    if (rgba[p * 4 + 3] > 0) return true;
  }
  return false;
}

/**
 * Renders the user's uploaded profile image into a transparent rounded-corner PNG favicon
 * at the requested native square size. Returns null if no custom avatar exists, the file
 * cannot be read, or rendering fails.
 */
export function renderRoundedFaviconPng(
  avatarPath: string = siteConfig.avatar || siteConfig.logo || '',
  cwd: string = process.cwd(),
  targetSize: number = FAVICON_SIZE
): RenderedFavicon | null {
  const resolved = resolveProfileAvatarFile(avatarPath, cwd);
  if (!resolved) return null;

  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved.absPath);
  } catch {
    return null;
  }

  const sourcePrefix = `${resolved.absPath}:${stat.mtimeMs}:${stat.size}`;
  if (lastSourcePrefix && lastSourcePrefix !== sourcePrefix) {
    renderCache.clear();
  }
  lastSourcePrefix = sourcePrefix;

  const size = Math.max(1, Math.round(targetSize));
  const cacheKey = `${sourcePrefix}:${size}`;
  if (renderCache.has(cacheKey)) {
    return renderCache.get(cacheKey) ?? null;
  }

  try {
    const fileBuf = fs.readFileSync(resolved.absPath);
    const version = crypto.createHash('sha256').update(fileBuf).digest('hex').slice(0, 10);
    const dataUri = `data:${resolved.mime};base64,${fileBuf.toString('base64')}`;
    const radius = Math.round(size * FAVICON_RADIUS_RATIO);
    const svg = buildRoundedFaviconSvg(dataUri, size, radius);

    const resvg = new Resvg(svg, {
      font: { loadSystemFonts: false },
      shapeRendering: 2,
      imageRendering: 0,
      fitTo: { mode: 'width', value: size },
    });

    const rendered = resvg.render();
    if (!hasVisiblePixels(rendered.pixels)) {
      renderCache.set(cacheKey, null);
      return null;
    }

    const result: RenderedFavicon = {
      png: rendered.asPng(),
      version,
      mime: 'image/png',
      size,
    };
    renderCache.set(cacheKey, result);
    return result;
  } catch {
    renderCache.set(cacheKey, null);
    return null;
  }
}

/**
 * Shared HTTP response builder for all native-size rounded PNG favicon routes.
 */
export function createFaviconPngResponse(
  size: FaviconSize,
  isDev: boolean,
  avatarPath: string = siteConfig.avatar || siteConfig.logo || '',
  cwd: string = process.cwd()
): Response {
  const rendered = renderRoundedFaviconPng(avatarPath, cwd, size);

  if (rendered) {
    return new Response(new Uint8Array(rendered.png), {
      status: 200,
      headers: {
        'Content-Type': rendered.mime,
        'Cache-Control': isDev ? 'no-store' : 'public, max-age=31536000, immutable',
      },
    });
  }

  const fallbackPath = path.resolve(cwd, 'public', FAVICON_DEFAULT_PNG.replace(/^\/+/, ''));
  if (fs.existsSync(fallbackPath)) {
    const fallbackBuf = fs.readFileSync(fallbackPath);
    return new Response(new Uint8Array(fallbackBuf), {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'no-store',
      },
    });
  }

  return new Response(null, { status: 404 });
}

/**
 * Returns the active favicon metadata for `<head>` tags.
 * Falls back to the default static favicon when no renderable profile image is present.
 */
export function getDynamicFaviconInfo(
  avatarPath: string = siteConfig.avatar || siteConfig.logo || '',
  cwd: string = process.cwd()
): DynamicFaviconInfo {
  const rendered = renderRoundedFaviconPng(avatarPath, cwd, FAVICON_SIZE);
  if (!rendered) {
    return {
      hasCustom: false,
      href: FAVICON_DEFAULT_PNG,
      type: 'image/png',
      version: '',
    };
  }

  return {
    hasCustom: true,
    href: `${FAVICON_ROUTE}?v=${rendered.version}`,
    type: rendered.mime,
    version: rendered.version,
  };
}

/**
 * Returns the complete set of versioned native-resolution icon URLs, web app manifest URL,
 * and active theme color for `<head>`.
 */
export function getDynamicFaviconSet(
  avatarPath: string = siteConfig.avatar || siteConfig.logo || '',
  cwd: string = process.cwd()
): DynamicFaviconSet {
  const rendered = renderRoundedFaviconPng(avatarPath, cwd, FAVICON_SIZE);
  const { themeColor } = getThemeColors();

  if (!rendered) {
    const manifestVersion = getManifestVersion('');
    return {
      hasCustom: false,
      version: '',
      icon16: FAVICON_DEFAULT_PNG,
      icon32: FAVICON_DEFAULT_PNG,
      appleTouchIcon180: FAVICON_DEFAULT_PNG,
      icon192: FAVICON_DEFAULT_PNG,
      icon512: FAVICON_DEFAULT_PNG,
      manifestHref: `${WEB_MANIFEST_ROUTE}?v=${manifestVersion}`,
      themeColor,
    };
  }

  const v = rendered.version;
  const manifestVersion = getManifestVersion(v);
  return {
    hasCustom: true,
    version: v,
    icon16: `${FAVICON_SIZES[16]}?v=${v}`,
    icon32: `${FAVICON_SIZES[32]}?v=${v}`,
    appleTouchIcon180: `${FAVICON_SIZES[180]}?v=${v}`,
    icon192: `${FAVICON_SIZES[192]}?v=${v}`,
    icon512: `${FAVICON_SIZES[512]}?v=${v}`,
    manifestHref: `${WEB_MANIFEST_ROUTE}?v=${manifestVersion}`,
    themeColor,
  };
}

/**
 * Builds the dynamic Web App Manifest matching the active author profile, theme colors,
 * and rounded profile icon sizes (or default fallback icon when no avatar is uploaded).
 */
export function buildWebManifest(
  avatarPath: string = siteConfig.avatar || siteConfig.logo || '',
  cwd: string = process.cwd()
): WebManifest {
  const set = getDynamicFaviconSet(avatarPath, cwd);
  const { backgroundColor, themeColor } = getThemeColors();
  const siteName = siteConfig.title || siteConfig.name || 'Pomegranate';
  const startUrl = getRelativePath('/');

  const icons: WebManifestIcon[] = set.hasCustom
    ? [
        { src: getRelativePath(set.icon16), sizes: '16x16', type: 'image/png', purpose: 'any' },
        { src: getRelativePath(set.icon32), sizes: '32x32', type: 'image/png', purpose: 'any' },
        { src: getRelativePath(set.appleTouchIcon180), sizes: '180x180', type: 'image/png', purpose: 'any' },
        { src: getRelativePath(set.icon192), sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: getRelativePath(set.icon512), sizes: '512x512', type: 'image/png', purpose: 'any' },
      ]
    : [{ src: getRelativePath(FAVICON_DEFAULT_PNG), sizes: 'any', type: 'image/png', purpose: 'any' }];

  return {
    name: siteName,
    short_name: siteName,
    description: siteConfig.description || '',
    start_url: startUrl,
    scope: startUrl,
    display: 'standalone',
    background_color: backgroundColor,
    theme_color: themeColor,
    icons,
  };
}
