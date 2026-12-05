import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DEFAULT_IMAGE_MAX_BYTES, safeFetch, type SafeFetchOptions } from './ssrf';
import { sanitizeSvg } from './sanitize';

export interface DetectedImageType {
  ext: string;
  mime: string;
}

/**
 * Detects image type strictly from magic bytes (never trusting URL extensions or Content-Type).
 */
export function detectImageTypeByMagic(buf: Buffer): DetectedImageType | null {
  if (!buf || buf.length < 4) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }

  // GIF: GIF87a / GIF89a
  if (
    buf.length >= 6 &&
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return { ext: 'gif', mime: 'image/gif' };
  }

  // WebP: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }

  // AVIF: ....ftypavif or ....ftypavis
  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12);
    if (brand === 'avif' || brand === 'avis') {
      return { ext: 'avif', mime: 'image/avif' };
    }
  }

  // SVG (text-based XML)
  const head = buf.subarray(0, Math.min(buf.length, 512)).toString('utf-8').trimStart();
  if (/^(<\?xml[\s\S]*?)?<svg[\s>]/i.test(head)) {
    return { ext: 'svg', mime: 'image/svg+xml' };
  }

  return null;
}

export interface DownloadImagesResult {
  markdown: string;
  savedImages: string[]; // relative to cwd, e.g. public/imported/<post-slug>/01.png
  warnings: string[];
}

export interface DownloadImagesOptions {
  cwd?: string;
  concurrency?: number;
  fetchOptions?: SafeFetchOptions;
}

/**
 * Downloads external Markdown images for a post into `public/imported/<post-slug>/NN.<ext>`,
 * validates magic bytes, sanitizes SVGs, dedupes by SHA-256 hash, and rewrites links.
 * Failed downloads keep the remote URL and emit warnings.
 */
export async function downloadPostImages(
  markdown: string,
  postSlug: string,
  options: DownloadImagesOptions = {}
): Promise<DownloadImagesResult> {
  const cwd = options.cwd ? path.resolve(options.cwd) : process.cwd();
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, 4));
  const cleanSlug = postSlug.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'post';

  const imgRegex = /!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/g;
  const urls: string[] = [];
  const seenUrls = new Set<string>();

  let m: RegExpExecArray | null;
  while ((m = imgRegex.exec(markdown)) !== null) {
    const url = m[2];
    if (!seenUrls.has(url)) {
      seenUrls.add(url);
      urls.push(url);
    }
  }

  if (urls.length === 0) {
    return { markdown, savedImages: [], warnings: [] };
  }

  const targetDir = path.resolve(cwd, 'public', 'imported', cleanSlug);
  const hashToPublicPath = new Map<string, string>();
  const urlToPublicPath = new Map<string, string>();
  const savedImages: string[] = [];
  const warnings: string[] = [];
  let counter = 0;

  let cursor = 0;
  async function worker() {
    while (cursor < urls.length) {
      if (options.fetchOptions?.signal?.aborted) break;
      const idx = cursor++;
      const url = urls[idx];

      try {
        const res = await safeFetch(url, {
          ...options.fetchOptions,
          maxBytes: DEFAULT_IMAGE_MAX_BYTES,
          accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,image/svg+xml,*/*;q=0.5',
        });

        if (res.status < 200 || res.status >= 300) {
          warnings.push(`Image ${url} returned HTTP ${res.status}; kept remote URL.`);
          continue;
        }

        const detected = detectImageTypeByMagic(res.body);
        if (!detected) {
          warnings.push(`Image ${url} has unsupported or unrecognized magic bytes; kept remote URL.`);
          continue;
        }

        let finalBytes = res.body;
        if (detected.ext === 'svg') {
          const cleanSvg = sanitizeSvg(res.body);
          if (!cleanSvg) {
            warnings.push(`Image ${url} failed SVG sanitization and was skipped; kept remote URL.`);
            continue;
          }
          finalBytes = cleanSvg;
        }

        const hash = crypto.createHash('sha256').update(finalBytes).digest('hex');
        const existingLocal = hashToPublicPath.get(hash);
        if (existingLocal) {
          urlToPublicPath.set(url, existingLocal);
          continue;
        }

        counter++;
        const num = String(counter).padStart(2, '0');
        const fileName = `${num}.${detected.ext}`;
        const absFile = path.join(targetDir, fileName);
        fs.mkdirSync(targetDir, { recursive: true });
        fs.writeFileSync(absFile, finalBytes);

        const relRepoPath = `public/imported/${cleanSlug}/${fileName}`;
        const publicUrl = `/imported/${cleanSlug}/${fileName}`;
        hashToPublicPath.set(hash, publicUrl);
        urlToPublicPath.set(url, publicUrl);
        savedImages.push(relRepoPath);
      } catch (err: any) {
        if (err?.name === 'AbortError') throw err;
        warnings.push(`Failed to download ${url} (${err?.message || 'error'}); kept remote URL.`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, () => worker()));

  const rewritten = markdown.replace(imgRegex, (full, alt, url) => {
    const local = urlToPublicPath.get(url);
    return local ? `![${alt}](${local})` : full;
  });

  return {
    markdown: rewritten,
    savedImages,
    warnings,
  };
}
