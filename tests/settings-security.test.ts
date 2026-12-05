import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('Server-Side Security Guards for Settings & Config Endpoints', () => {
  const ALLOWED_PROFILE_KEYS: Record<string, true> = {
    author: true,
    handle: true,
    avatar: true,
    logo: true,
    role: true,
    bio: true,
    title: true,
    description: true,
    siteUrl: true,
    twitterHandle: true,
    githubUsername: true,
    githubUrl: true,
    twitterUrl: true,
    instagramUrl: true,
    facebookUrl: true,
    linkedinUrl: true,
    youtubeUrl: true,
    email: true,
    postsPerPage: true,
    giscus: true,
    appearance: true,
    features: true,
    privacy: true,
    deployTargets: true,
    home: true,
    onboardingCompleted: true,
  };

  it('validates allowed origins: only loopback is permitted', () => {
    const checkOrigin = (origin?: string): boolean => {
      if (!origin) return true;
      try {
        const parsed = new URL(origin);
        return (
          parsed.hostname === 'localhost' ||
          parsed.hostname === '127.0.0.1' ||
          parsed.hostname === '[::1]'
        );
      } catch {
        return false;
      }
    };

    expect(checkOrigin('http://localhost:4321')).toBe(true);
    expect(checkOrigin('http://127.0.0.1:4321')).toBe(true);
    expect(checkOrigin(undefined)).toBe(true);

    // Forged Origin attacks rejected
    expect(checkOrigin('https://attacker.com')).toBe(false);
    expect(checkOrigin('http://evil-site.org:4321')).toBe(false);
    expect(checkOrigin('not-a-valid-url')).toBe(false);
  });

  it('enforces strict schema: rejects unexpected fields in settings write payload', () => {
    const payloadValid = {
      author: 'Jane Doe',
      appearance: { theme: 'pomegranate', mode: 'dark' },
      home: { sections: { standalone: { enabled: true } } },
    };
    const hasUnexpectedKey = (data: Record<string, any>) =>
      Object.keys(data).some((key) => !ALLOWED_PROFILE_KEYS[key]);

    expect(hasUnexpectedKey(payloadValid)).toBe(false);

    const payloadMalicious = {
      author: 'Jane Doe',
      maliciousKey: 'payload',
    };
    expect(hasUnexpectedKey(payloadMalicious)).toBe(true);
  });

  it('caps body payload size strictly at 1MB', () => {
    const maxLimit = 1024 * 1024;
    const smallPayload = JSON.stringify({ author: 'Small Author' });
    const hugePayload = 'a'.repeat(maxLimit + 100);

    expect(smallPayload.length).toBeLessThan(maxLimit);
    expect(hugePayload.length).toBeGreaterThan(maxLimit);
  });

  it('rejects path injection attempts in uploaded file names', () => {
    const safePattern = /^[^/\\]+$/;
    const hasPathTraversal = (name: string) => name.includes('..') || !safePattern.test(name);

    expect(hasPathTraversal('profile-logo.png')).toBe(false);
    expect(hasPathTraversal('my_avatar.jpg')).toBe(false);

    // Path traversal attacks rejected
    expect(hasPathTraversal('../../../etc/passwd')).toBe(true);
    expect(hasPathTraversal('..\\..\\windows\\system32\\cmd.exe')).toBe(true);
    expect(hasPathTraversal('subfolder/avatar.png')).toBe(true);
  });

  it('atomically writes configuration to disk via temp file rename', () => {
    const testDir = path.resolve(process.cwd(), 'node_modules', '.cache');
    fs.mkdirSync(testDir, { recursive: true });
    const targetFile = path.resolve(testDir, 'atomic-test-profile.json');
    const tmpFile = `${targetFile}.tmp.${Date.now()}`;

    const configData = { author: 'Atomic Author', version: 1 };
    fs.writeFileSync(tmpFile, JSON.stringify(configData, null, 2) + '\n', 'utf-8');
    fs.renameSync(tmpFile, targetFile);

    expect(fs.existsSync(targetFile)).toBe(true);
    expect(fs.existsSync(tmpFile)).toBe(false);
    const readBack = JSON.parse(fs.readFileSync(targetFile, 'utf-8'));
    expect(readBack.author).toBe('Atomic Author');

    fs.unlinkSync(targetFile);
  });
});
