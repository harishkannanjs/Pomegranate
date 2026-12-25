import { describe, it, expect } from 'vitest';
import {
  getCodespacesAllowedHost,
  isAllowedHost,
  isAllowedOrigin,
  checkDevApiRequest,
} from '../src/lib/dev-host-guard';

const CS_ENV = {
  CODESPACES: 'true',
  CODESPACE_NAME: 'friendly-pancake-abc123',
  GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'app.github.dev',
};

const EXACT_CS_HOST = 'friendly-pancake-abc123-4321.app.github.dev';

describe('dev-host-guard', () => {
  describe('getCodespacesAllowedHost', () => {
    it('returns null outside Codespaces', () => {
      expect(getCodespacesAllowedHost({}, 4321)).toBeNull();
      expect(getCodespacesAllowedHost({ ...CS_ENV, CODESPACES: 'false' }, 4321)).toBeNull();
    });

    it('returns null when env vars are missing or contain invalid characters', () => {
      expect(
        getCodespacesAllowedHost({ CODESPACES: 'true', CODESPACE_NAME: 'abc' }, 4321)
      ).toBeNull();
      expect(getCodespacesAllowedHost({ ...CS_ENV, CODESPACE_NAME: '*.evil' }, 4321)).toBeNull();
      expect(
        getCodespacesAllowedHost(
          { ...CS_ENV, GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'app.github.dev/evil' },
          4321
        )
      ).toBeNull();
    });

    it('returns exact lowercased host when running in Codespaces', () => {
      expect(
        getCodespacesAllowedHost(
          {
            CODESPACES: 'true',
            CODESPACE_NAME: 'Friendly-Pancake-ABC123',
            GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'App.GitHub.Dev',
          },
          4321
        )
      ).toBe(EXACT_CS_HOST);
    });
  });

  describe('isAllowedHost', () => {
    it('allows loopback hosts with or without valid ports', () => {
      expect(isAllowedHost('localhost', {}, 4321)).toBe(true);
      expect(isAllowedHost('localhost:4321', {}, 4321)).toBe(true);
      expect(isAllowedHost('LOCALHOST:3000', {}, 4321)).toBe(true);
      expect(isAllowedHost('127.0.0.1:4321', {}, 4321)).toBe(true);
      expect(isAllowedHost('[::1]:4321', {}, 4321)).toBe(true);
      expect(isAllowedHost('[::1]', {}, 4321)).toBe(true);
    });

    it('allows ONLY exact Codespaces host when CODESPACES=true', () => {
      expect(isAllowedHost(EXACT_CS_HOST, CS_ENV, 4321)).toBe(true);
      expect(isAllowedHost(EXACT_CS_HOST.toUpperCase(), CS_ENV, 4321)).toBe(true);
      // Outside Codespaces, even that exact host must be rejected
      expect(isAllowedHost(EXACT_CS_HOST, {}, 4321)).toBe(false);
    });

    it('rejects wildcards, wrong ports, wrong names, and suffix spoofing', () => {
      expect(isAllowedHost('other-space-4321.app.github.dev', CS_ENV, 4321)).toBe(false);
      expect(isAllowedHost('friendly-pancake-abc123-3000.app.github.dev', CS_ENV, 4321)).toBe(
        false
      );
      expect(isAllowedHost(`evil-${EXACT_CS_HOST}`, CS_ENV, 4321)).toBe(false);
      expect(isAllowedHost(`${EXACT_CS_HOST}.evil.com`, CS_ENV, 4321)).toBe(false);
      expect(isAllowedHost('*.app.github.dev', CS_ENV, 4321)).toBe(false);
      expect(isAllowedHost('evil.com', CS_ENV, 4321)).toBe(false);
      expect(isAllowedHost('', CS_ENV, 4321)).toBe(false);
      expect(isAllowedHost('localhost:99999', {}, 4321)).toBe(false);
    });
  });

  describe('isAllowedOrigin', () => {
    it('accepts loopback and exact Codespaces origins', () => {
      expect(isAllowedOrigin('http://localhost:4321', {}, 4321)).toBe(true);
      expect(isAllowedOrigin('http://127.0.0.1:4321', {}, 4321)).toBe(true);
      expect(isAllowedOrigin('http://[::1]:4321', {}, 4321)).toBe(true);
      expect(isAllowedOrigin(`https://${EXACT_CS_HOST}`, CS_ENV, 4321)).toBe(true);
    });

    it('rejects forged, null, malformed, or wrong-host origins', () => {
      expect(isAllowedOrigin(`https://${EXACT_CS_HOST}`, {}, 4321)).toBe(false);
      expect(isAllowedOrigin('https://other-space-4321.app.github.dev', CS_ENV, 4321)).toBe(false);
      expect(isAllowedOrigin('https://attacker.com', CS_ENV, 4321)).toBe(false);
      expect(isAllowedOrigin('null', CS_ENV, 4321)).toBe(false);
      expect(isAllowedOrigin('not-a-url', CS_ENV, 4321)).toBe(false);
      expect(isAllowedOrigin('javascript:alert(1)', CS_ENV, 4321)).toBe(false);
    });
  });

  describe('checkDevApiRequest', () => {
    it('allows legitimate localhost and Codespaces requests', () => {
      expect(
        checkDevApiRequest(
          { method: 'POST', host: 'localhost:4321', origin: 'http://localhost:4321' },
          {},
          4321
        )
      ).toEqual({ allowed: true });
      expect(checkDevApiRequest({ method: 'GET', host: 'localhost:4321' }, {}, 4321)).toEqual({
        allowed: true,
      });
      expect(
        checkDevApiRequest(
          { method: 'POST', host: EXACT_CS_HOST, origin: `https://${EXACT_CS_HOST}` },
          CS_ENV,
          4321
        )
      ).toEqual({ allowed: true });
    });

    it('rejects mutating requests with missing origin and non-allowed host', () => {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const res = checkDevApiRequest({ method, host: 'evil.com' }, CS_ENV, 4321);
        expect(res.allowed).toBe(false);
        expect(res.code).toBe('FORBIDDEN_HOST');
      }
    });

    it('rejects requests with allowed host but forged origin', () => {
      const res = checkDevApiRequest(
        { method: 'POST', host: EXACT_CS_HOST, origin: 'https://evil.com' },
        CS_ENV,
        4321
      );
      expect(res.allowed).toBe(false);
      expect(res.code).toBe('FORBIDDEN_ORIGIN');
    });
  });
});
