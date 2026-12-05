import dns from 'node:dns/promises';
import net from 'node:net';

export const IMPORTER_USER_AGENT = 'PomegranateImporter/1.0 (+local)';
/**
 * Used only for the single article URL the author explicitly typed, after the
 * rights checkbox is confirmed. Feeds, sitemaps, robots.txt and multi-page
 * discovery always use IMPORTER_USER_AGENT.
 */
export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export const BROWSER_PAGE_HEADERS: Record<string, string> = {
  'Accept-Language': 'en-US,en;q=0.9',
  'Cache-Control': 'no-cache',
  Pragma: 'no-cache',
  'Upgrade-Insecure-Requests': '1',
};

export const DEFAULT_PAGE_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_SAVED_HTML_BYTES = 10 * 1024 * 1024; // 10 MB
export const DEFAULT_IMAGE_MAX_BYTES = 15 * 1024 * 1024; // 15 MB
export const DEFAULT_TIMEOUT_MS = 8000;
export const MAX_REDIRECTS = 5;
export const HOST_SPACING_MS = 150;

export class SsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfError';
  }
}

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  const results = await dns.lookup(hostname, { all: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

/**
 * Normalizes @handles and bare domains into https:// URLs.
 * Rejects non-http(s) schemes.
 */
export function normalizeImportUrl(raw: string): string {
  let trimmed = String(raw || '').trim();
  if (!trimmed) {
    throw new SsrfError('URL is required');
  }
  if (/^@[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    return `https://medium.com/${trimmed}`;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    if (!/^https?:/i.test(trimmed)) {
      throw new SsrfError('Only http and https URLs are allowed');
    }
    return trimmed;
  }
  // Bare domain or host/path
  trimmed = `https://${trimmed.replace(/^\/+/, '')}`;
  return trimmed;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    num = (num << 8) | n;
  }
  return num >>> 0;
}

function isPrivateIpv4Int(n: number): boolean {
  const first = (n >>> 24) & 0xff;
  const second = (n >>> 16) & 0xff;

  // 0.0.0.0/8 (this network)
  if (first === 0) return true;
  // 10.0.0.0/8 (private)
  if (first === 10) return true;
  // 100.64.0.0/10 (CGNAT)
  if (first === 100 && second >= 64 && second <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (first === 127) return true;
  // 169.254.0.0/16 (link-local & cloud metadata 169.254.169.254)
  if (first === 169 && second === 254) return true;
  // 172.16.0.0/12 (private)
  if (first === 172 && second >= 16 && second <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments)
  if (first === 192 && second === 0 && ((n >>> 8) & 0xff) === 0) return true;
  // 192.0.2.0/24 (TEST-NET-1)
  if (first === 192 && second === 0 && ((n >>> 8) & 0xff) === 2) return true;
  // 192.168.0.0/16 (private)
  if (first === 192 && second === 168) return true;
  // 198.18.0.0/15 (benchmarking)
  if (first === 198 && (second === 18 || second === 19)) return true;
  // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved/broadcast)
  if (first >= 224) return true;
  return false;
}

function expandIpv6(ip: string): number[] | null {
  let addr = ip.toLowerCase();
  const zoneIdx = addr.indexOf('%');
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx);
  if (addr.startsWith('[') && addr.endsWith(']')) {
    addr = addr.slice(1, -1);
  }

  // Handle embedded IPv4 in last group (e.g. ::ffff:127.0.0.1)
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const v4 = ipv4ToInt(addr.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];

  const totalGroups = left.length + right.length;
  if (halves.length === 1 && totalGroups !== 8) return null;
  if (halves.length === 2 && totalGroups >= 8) return null;

  const missing = halves.length === 2 ? 8 - totalGroups : 0;
  const groups = [...left, ...Array(missing).fill('0'), ...right];
  if (groups.length !== 8) return null;

  const nums: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    nums.push(parseInt(g, 16));
  }
  return nums;
}

/**
 * Returns true if an IP address (v4 or v6) is loopback, private, link-local,
 * metadata, multicast, unspecified, or reserved.
 */
export function isPrivateIp(ip: string): boolean {
  const clean = ip.trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(clean);
  if (version === 4) {
    const intVal = ipv4ToInt(clean);
    return intVal === null || isPrivateIpv4Int(intVal);
  }
  if (version === 6) {
    const groups = expandIpv6(clean);
    if (!groups) return true;
    // :: (unspecified)
    if (groups.every((g) => g === 0)) return true;
    // ::1 (loopback)
    if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return true;
    // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96
    const isV4Mapped =
      groups.slice(0, 5).every((g) => g === 0) && (groups[5] === 0xffff || groups[5] === 0);
    if (isV4Mapped) {
      const v4 = ((groups[6] << 16) | groups[7]) >>> 0;
      return isPrivateIpv4Int(v4);
    }
    // 6to4 2002::/16 embedding a private IPv4
    if (groups[0] === 0x2002) {
      const v4 = ((groups[1] << 16) | groups[2]) >>> 0;
      if (isPrivateIpv4Int(v4)) return true;
    }
    // Teredo 2001:0000::/32
    if (groups[0] === 0x2001 && groups[1] === 0) return true;
    // fc00::/7 (Unique Local Address)
    if ((groups[0] & 0xfe00) === 0xfc00) return true;
    // fe80::/10 (Link-local)
    if ((groups[0] & 0xffc0) === 0xfe80) return true;
    // fec0::/10 (Site-local deprecated)
    if ((groups[0] & 0xffc0) === 0xfec0) return true;
    // ff00::/8 (Multicast)
    if ((groups[0] & 0xff00) === 0xff00) return true;
    return false;
  }
  return true;
}

function isDisallowedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.+$/, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.home.arpa') ||
    lower === 'metadata.google.internal'
  ) {
    return true;
  }
  // Reject numeric-only decimal/octal/hex IPv4 forms that might bypass naive checks
  if (/^\d+$/.test(lower)) return true;
  if (/^0x[0-9a-f]+$/i.test(lower)) return true;
  if (/^0[0-7]+(\.[0-7]+)*$/.test(lower)) return true;
  return false;
}

/**
 * Validates that a URL uses http/https, has no embedded credentials,
 * is not a disallowed hostname/private IP, and resolves via DNS to public IPs only.
 */
export async function assertSafeUrl(
  rawUrl: string,
  resolveDns: DnsLookupFn = defaultDnsLookup
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfError('Invalid URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfError('Only http and https URLs are allowed');
  }
  if (parsed.username || parsed.password) {
    throw new SsrfError('URLs with embedded credentials are not allowed');
  }

  // Also check raw authority before URL normalization (catches octal/decimal/hex IP tricks)
  const rawMatch = rawUrl.match(/^https?:\/\/([^/?#]+)/i);
  if (rawMatch) {
    const rawHost = rawMatch[1].replace(/:\d+$/, '');
    if (/^\d+$/.test(rawHost) || /^0x[0-9a-f.]+$/i.test(rawHost) || /^0[0-7.]+$/.test(rawHost)) {
      throw new SsrfError('Numeric or non-canonical IP addresses are not allowed');
    }
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isDisallowedHostname(host)) {
    throw new SsrfError(`Address "${host}" is not allowed`);
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new SsrfError(`Private or loopback IP "${host}" is not allowed`);
    }
    return parsed;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await resolveDns(host);
  } catch (err: any) {
    throw new SsrfError(`Could not resolve host "${host}": ${err?.message || 'DNS error'}`);
  }

  if (!records || records.length === 0) {
    throw new SsrfError(`No DNS records found for "${host}"`);
  }

  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      throw new SsrfError(`Host "${host}" resolved to disallowed private/loopback IP (${rec.address})`);
    }
  }

  return parsed;
}

const hostLastRequest = new Map<string, number>();

async function paceHost(hostname: string, spacingMs: number, signal?: AbortSignal): Promise<void> {
  if (spacingMs <= 0) return;
  const key = hostname.toLowerCase();
  const now = Date.now();
  const prev = hostLastRequest.get(key) || 0;
  const wait = prev + spacingMs - now;
  hostLastRequest.set(key, Math.max(now, prev + spacingMs));
  if (wait > 0) {
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, wait);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}

export type RawFetchFn = typeof fetch;

export interface SafeFetchOptions {
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  spacingMs?: number;
  accept?: string;
  /** Override the default honest importer User-Agent for one request. */
  userAgent?: string;
  /** Additional request headers. Never used to set cookies. */
  headers?: Record<string, string>;
  signal?: AbortSignal;
  resolveDns?: DnsLookupFn;
  fetchFn?: RawFetchFn;
  allowPrivateForTest?: boolean;
}

export interface SafeFetchResult {
  url: string;
  status: number;
  headers: Headers;
  body: Buffer;
}

export interface BlockedResponseInfo {
  status: number;
  reason: string;
}

const BLOCK_BODY_MARKERS = [
  /Just a moment\.\.\./i,
  /cf_chl_opt/i,
  /Enable JavaScript and cookies to continue/i,
  /Attention Required!\s*\|?\s*Cloudflare/i,
  /Checking your browser before accessing/i,
  /cf-browser-verification/i,
];

/**
 * Classifies HTTP/bot-protection blocks. Callers must stop and offer manual
 * fallbacks; they must not retry the same resource to evade a challenge.
 */
export function detectBlockedResponse(
  status: number,
  body: string | Buffer,
  headers?: Headers
): BlockedResponseInfo | null {
  const text = typeof body === 'string' ? body : body.toString('utf-8');
  const preview = text.slice(0, 120_000);
  const contentType = (headers?.get('content-type') || '').toLowerCase();
  const looksHtml =
    !contentType || contentType.includes('html') || contentType.includes('text/plain');
  const challenged = looksHtml && BLOCK_BODY_MARKERS.some((rx) => rx.test(preview));
  const retryAfter = headers?.get('retry-after') || '';

  if (challenged) {
    return { status, reason: `bot-protection challenge (HTTP ${status})` };
  }
  if (status === 401 || status === 403) {
    return { status, reason: `HTTP ${status}` };
  }
  if (status === 429) {
    return {
      status,
      reason: retryAfter ? `HTTP 429 rate limit (retry after ${retryAfter})` : 'HTTP 429 rate limit',
    };
  }
  return null;
}

export class FetchBlockedError extends Error {
  readonly status: number;
  readonly reason: string;
  readonly url: string;

  constructor(url: string, status: number, reason: string) {
    super(`Request blocked for ${url}: ${reason}`);
    this.name = 'FetchBlockedError';
    this.url = url;
    this.status = status;
    this.reason = reason;
  }
}

/**
 * Reads a response body incrementally while enforcing a hard byte limit.
 */
async function readResponseWithLimit(res: Response, maxBytes: number): Promise<Buffer> {
  const lenHeader = res.headers.get('content-length');
  if (lenHeader) {
    const declared = parseInt(lenHeader, 10);
    if (!isNaN(declared) && declared > maxBytes) {
      throw new Error(`Response exceeds ${maxBytes} byte limit`);
    }
  }

  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error(`Response exceeds ${maxBytes} byte limit`);
    }
    return Buffer.from(ab);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Response exceeds ${maxBytes} byte limit`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

/**
 * Fetches an external http(s) resource with SSRF validation on every hop,
 * no cookies, fixed User-Agent, timeout, body size cap, and per-host pacing.
 */
export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {}
): Promise<SafeFetchResult> {
  const {
    maxBytes = DEFAULT_PAGE_MAX_BYTES,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRedirects = MAX_REDIRECTS,
    spacingMs = HOST_SPACING_MS,
    accept = 'text/html,application/xhtml+xml,application/xml,application/rss+xml,application/atom+xml;q=0.9,*/*;q=0.8',
    userAgent = IMPORTER_USER_AGENT,
    headers: extraHeaders,
    signal,
    resolveDns = defaultDnsLookup,
    fetchFn = fetch,
    allowPrivateForTest = false,
  } = options;

  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = allowPrivateForTest
      ? new URL(currentUrl)
      : await assertSafeUrl(currentUrl, resolveDns);

    await paceHost(parsed.hostname, spacingMs, signal);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeoutMs}ms`)), timeoutMs);
    const onParentAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', onParentAbort, { once: true });

    let res: Response;
    try {
      const requestHeaders: Record<string, string> = {
        'User-Agent': userAgent,
        Accept: accept,
        ...Object.fromEntries(
          Object.entries(extraHeaders || {}).filter(
            ([key, value]) =>
              value !== undefined &&
              value !== null &&
              key.toLowerCase() !== 'cookie' &&
              key.toLowerCase() !== 'host' &&
              key.toLowerCase() !== 'content-length'
          )
        ),
      };
      res = await fetchFn(parsed.toString(), {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        headers: requestHeaders,
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) {
          throw new Error(`Redirect (${res.status}) missing Location header`);
        }
        if (hop === maxRedirects) {
          throw new SsrfError(`Exceeded maximum redirects (${maxRedirects})`);
        }
        // Drain/cancel body before following
        try {
          await res.body?.cancel();
        } catch {}
        currentUrl = new URL(loc, parsed).toString();
        continue;
      }

      const body = await readResponseWithLimit(res, maxBytes);
      return {
        url: parsed.toString(),
        status: res.status,
        headers: res.headers,
        body,
      };
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

  throw new SsrfError(`Exceeded maximum redirects (${maxRedirects})`);
}

interface RobotsPolicy {
  disallows: string[];
  allows: string[];
  sitemaps: string[];
  fetchedAt: number;
}

const robotsCache = new Map<string, RobotsPolicy>();

export function parseRobotsTxt(text: string, origin: string): RobotsPolicy {
  const lines = text.split(/\r?\n/);
  const sitemaps: string[] = [];
  const rulesByAgent = new Map<string, { disallows: string[]; allows: string[] }>();
  let currentAgents: string[] = [];
  let inUserAgentBlock = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) {
      currentAgents = [];
      inUserAgentBlock = false;
      continue;
    }
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();

    if (key === 'user-agent') {
      // Consecutive User-Agent lines form one group. A User-Agent after a rule
      // starts a new group; previously this leaked later groups' Disallow rules
      // into the wildcard group (e.g. Medium's bot-only "Disallow: /").
      if (!inUserAgentBlock) currentAgents = [];
      const agent = val.toLowerCase();
      if (agent) {
        currentAgents.push(agent);
        if (!rulesByAgent.has(agent)) {
          rulesByAgent.set(agent, { disallows: [], allows: [] });
        }
        inUserAgentBlock = true;
      }
      continue;
    }

    if (key === 'sitemap' && val) {
      try {
        sitemaps.push(new URL(val, origin).toString());
      } catch {}
      continue;
    }

    if (currentAgents.length === 0) continue;
    inUserAgentBlock = false;
    for (const agent of currentAgents) {
      const entry = rulesByAgent.get(agent)!;
      if (key === 'disallow' && val) {
        entry.disallows.push(val);
      } else if (key === 'allow' && val) {
        entry.allows.push(val);
      }
    }
  }

  const specific = Array.from(rulesByAgent.entries()).find(([agent]) => {
    const productToken = agent.split(/[/\s]/, 1)[0];
    return productToken === 'pomegranateimporter';
  })?.[1];
  const wildcard = rulesByAgent.get('*');
  const chosen = specific || wildcard || { disallows: [], allows: [] };

  return {
    disallows: chosen.disallows,
    allows: chosen.allows,
    sitemaps: Array.from(new Set(sitemaps)),
    fetchedAt: Date.now(),
  };
}

function matchRobotsRule(pathnameAndSearch: string, pattern: string): boolean {
  if (!pattern) return false;
  if (pattern === '/') return true;
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  const anchored = pattern.endsWith('$') ? `^${escaped.slice(0, -2)}$` : `^${escaped}`;
  try {
    return new RegExp(anchored).test(pathnameAndSearch);
  } catch {
    return pathnameAndSearch.startsWith(pattern);
  }
}

export async function fetchRobotsPolicy(
  origin: string,
  options: SafeFetchOptions = {}
): Promise<RobotsPolicy> {
  const cached = robotsCache.get(origin);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
    return cached;
  }

  let policy: RobotsPolicy = { disallows: [], allows: [], sitemaps: [], fetchedAt: Date.now() };
  try {
    const res = await safeFetch(`${origin}/robots.txt`, {
      ...options,
      maxBytes: 512 * 1024,
      accept: 'text/plain,*/*',
    });
    if (res.status >= 200 && res.status < 300) {
      policy = parseRobotsTxt(res.body.toString('utf-8'), origin);
    }
  } catch {
    // Fail open if robots.txt is missing or unreachable, while SSRF errors still propagate if origin itself was unsafe
  }
  robotsCache.set(origin, policy);
  return policy;
}

export async function isAllowedByRobots(
  urlStr: string,
  options: SafeFetchOptions = {}
): Promise<boolean> {
  const parsed = new URL(urlStr);
  const policy = await fetchRobotsPolicy(parsed.origin, options);
  const target = `${parsed.pathname}${parsed.search}`;

  let bestLen = -1;
  let allowed = true;

  for (const d of policy.disallows) {
    if (matchRobotsRule(target, d) && d.length > bestLen) {
      bestLen = d.length;
      allowed = false;
    }
  }
  for (const a of policy.allows) {
    if (matchRobotsRule(target, a) && a.length >= bestLen) {
      bestLen = a.length;
      allowed = true;
    }
  }
  return allowed;
}

export function clearRobotsCache(): void {
  robotsCache.clear();
  hostLastRequest.clear();
}
