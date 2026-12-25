/**
 * Shared Host & Origin guard for ALL dev-only /api/* endpoints.
 * Strictly dev-only: imported only by astro.config.mjs dev middleware.
 */

const DEFAULT_PORT = 4321;
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const SAFE_HOST_CHARS = /^[a-z0-9.-]+$/i;

export interface HostGuardCheckInput {
  method?: string;
  host?: string | string[] | undefined;
  origin?: string | string[] | undefined;
}

export interface HostGuardResult {
  allowed: boolean;
  code?: 'FORBIDDEN_HOST' | 'FORBIDDEN_ORIGIN';
  reason?: string;
}

function firstHeaderValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return (value[0] || '').trim();
  return (value || '').trim();
}

/**
 * Returns the exact Codespaces forwarded host for the given port when running
 * inside GitHub Codespaces, or null otherwise.
 * No wildcards, no suffix matching.
 */
export function getCodespacesAllowedHost(
  env: Record<string, string | undefined> = process.env,
  port: number = DEFAULT_PORT
): string | null {
  if (env.CODESPACES !== 'true') return null;
  const name = (env.CODESPACE_NAME || '').trim().toLowerCase();
  const domain = (env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || '').trim().toLowerCase();
  if (!name || !domain) return null;
  if (!SAFE_HOST_CHARS.test(name) || !SAFE_HOST_CHARS.test(domain)) return null;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  if (name.includes('..') || domain.includes('..')) return null;
  return `${name}-${port}.${domain}`;
}

function isLoopbackHostHeader(normalizedHost: string): boolean {
  if (!normalizedHost) return false;

  // Bracketed IPv6 loopback: [::1] or [::1]:4321
  if (normalizedHost.startsWith('[')) {
    const match = normalizedHost.match(/^(\[::1\])(?::(\d{1,5}))?$/);
    if (!match) return false;
    if (match[2]) {
      const p = Number(match[2]);
      return p >= 1 && p <= 65535;
    }
    return true;
  }

  // Hostname/IPv4 with optional port: localhost, localhost:4321, 127.0.0.1, 127.0.0.1:4321
  const match = normalizedHost.match(/^(localhost|127\.0\.0\.1)(?::(\d{1,5}))?$/);
  if (!match) return false;
  if (match[2]) {
    const p = Number(match[2]);
    return p >= 1 && p <= 65535;
  }
  return true;
}

/**
 * Returns true ONLY for:
 * - localhost, 127.0.0.1, [::1] (with any valid port)
 * - when CODESPACES === 'true': exact match to
 *   `${CODESPACE_NAME}-${port}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}`
 */
export function isAllowedHost(
  hostHeader: string | string[] | undefined,
  env: Record<string, string | undefined> = process.env,
  port: number = DEFAULT_PORT
): boolean {
  const raw = firstHeaderValue(hostHeader).toLowerCase();
  if (!raw) return false;
  if (isLoopbackHostHeader(raw)) return true;

  const codespaceHost = getCodespacesAllowedHost(env, port);
  if (codespaceHost && raw === codespaceHost) {
    return true;
  }

  return false;
}

/**
 * Validates the Origin header against the same loopback / exact-Codespaces rule.
 * When Origin is empty/missing, returns true here; callers enforcing mutating
 * requests should use `checkDevApiRequest` which also requires an allowed Host.
 */
export function isAllowedOrigin(
  originHeader: string | string[] | undefined,
  env: Record<string, string | undefined> = process.env,
  port: number = DEFAULT_PORT
): boolean {
  const raw = firstHeaderValue(originHeader);
  if (!raw) return true;
  if (raw.toLowerCase() === 'null') return false;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (LOOPBACK_HOSTNAMES.has(hostname)) {
    return true;
  }

  const codespaceHost = getCodespacesAllowedHost(env, port);
  if (codespaceHost && parsed.host.toLowerCase() === codespaceHost) {
    return true;
  }

  return false;
}

/**
 * Unified request guard for every /api/* dev route.
 * - Rejects any request with a missing or disallowed Host header.
 * - Rejects any request with a disallowed/malformed Origin header.
 * - Rejects mutating methods (POST/PUT/PATCH/DELETE) when Origin is missing
 *   and Host is not allowed.
 */
export function checkDevApiRequest(
  input: HostGuardCheckInput,
  env: Record<string, string | undefined> = process.env,
  port: number = DEFAULT_PORT
): HostGuardResult {
  const method = (input.method || 'GET').toUpperCase();
  const host = firstHeaderValue(input.host);
  const origin = firstHeaderValue(input.origin);

  if (!isAllowedHost(host, env, port)) {
    return {
      allowed: false,
      code: 'FORBIDDEN_HOST',
      reason: 'Forbidden: host is not allowed for dev API',
    };
  }

  if (origin) {
    if (!isAllowedOrigin(origin, env, port)) {
      return {
        allowed: false,
        code: 'FORBIDDEN_ORIGIN',
        reason: 'Forbidden: origin is not allowed for dev API',
      };
    }
  } else if (MUTATING_METHODS.has(method) && !isAllowedHost(host, env, port)) {
    return {
      allowed: false,
      code: 'FORBIDDEN_ORIGIN',
      reason: 'Forbidden: missing origin on mutating request from disallowed host',
    };
  }

  return { allowed: true };
}
