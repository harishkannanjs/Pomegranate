import fs from 'node:fs';
import path from 'node:path';

const REDIRECTS_FILE = path.resolve(process.cwd(), 'src', 'data', 'redirects.json');

/**
 * Loads the committed redirects map.
 * Format: { "/blog/old-slug": "/blog/new-slug" }
 */
export function getRedirects(): Record<string, string> {
  if (!fs.existsSync(REDIRECTS_FILE)) {
    return {};
  }
  try {
    return JSON.parse(fs.readFileSync(REDIRECTS_FILE, 'utf-8'));
  } catch {
    return {};
  }
}

/**
 * Adds an oldSlug -> newSlug redirect to the committed redirects map.
 */
export function recordRedirect(oldSlug: string, newSlug: string): void {
  if (!oldSlug || !newSlug || oldSlug === newSlug) return;

  const redirects = getRedirects();
  const cleanFrom = `/blog/${oldSlug.replace(/^\/+|\/+$/g, '')}`;
  const cleanTo = `/blog/${newSlug.replace(/^\/+|\/+$/g, '')}`;

  redirects[cleanFrom] = cleanTo;

  fs.mkdirSync(path.dirname(REDIRECTS_FILE), { recursive: true });
  fs.writeFileSync(REDIRECTS_FILE, JSON.stringify(redirects, null, 2) + '\n', 'utf-8');
}
