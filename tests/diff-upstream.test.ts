import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';

describe('FlexCarousel Upstream Diff Guard', () => {
  const upstreamPath = path.resolve(process.cwd(), 'docs/theme-carousel/FlexCarousel.upstream.tsx');
  const adaptedPath = path.resolve(process.cwd(), 'src/components/theme-carousel/FlexCarousel.tsx');

  it('pristine upstream file exists and matches delivered SHA-256 hash', () => {
    expect(fs.existsSync(upstreamPath)).toBe(true);
    const content = fs.readFileSync(upstreamPath, 'utf-8').replace(/\r\n/g, '\n');
    const hash = crypto.createHash('sha256').update(content).digest('hex');
    expect(hash).toBe('8cbd6e6b16e9911d023f651ad21f4f79210ca07e673a47e5d6838edff5820294');
  });

  it('adapted component differs from upstream only by documented allowed hunks', () => {
    expect(fs.existsSync(adaptedPath)).toBe(true);

    let diffOutput = '';
    try {
      execSync(`git diff --no-index --ignore-cr-at-eol "${upstreamPath}" "${adaptedPath}"`, {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'ignore'],
      });
    } catch (e: any) {
      diffOutput = e.stdout || '';
    }

    const hunks = diffOutput.split(/(?=^@@ )/m).filter((hunk) => hunk.startsWith('@@'));

    // There must be exactly the 9 documented hunks
    expect(hunks.length).toBe(9);

    const allowedSignatures = [
      // Hunk 0: Props interface items/initialIndex/ariaLabel
      (h: string) =>
        h.includes('+  items: FlexCarouselItem[];') && h.includes('+  initialIndex?: number;'),
      // Hunk 1: Removal of photo() and DEFAULT_ITEMS
      (h: string) =>
        h.includes('-const photo =') && h.includes('-const DEFAULT_ITEMS: FlexCarouselItem[] = ['),
      // Hunk 2: Parameters defaults
      (h: string) => h.includes('+  items = [],') && h.includes('+  initialIndex = 0,'),
      // Hunk 3: Initial active state
      (h: string) => h.includes('+  const [active, setActive] = useState(initialIndex);'),
      // Hunk 4: Empty items fallback
      (h: string) => h.includes('+  const list = items && items.length ? items : [];'),
      // Hunk 5: resnap startTarget with initialIndex
      (h: string) =>
        h.includes(
          '+        const startTarget = m.centers[Math.max(0, Math.min(n - 1, initialIndex))] ?? 0;'
        ),
      // Hunk 6: intro startTarget with initialIndex
      (h: string) =>
        h.includes(
          '+          const startTarget = m.centers[Math.max(0, Math.min(n - 1, initialIndex))] ?? 0;'
        ),
      // Hunk 7: Empty state guard, focus ring, font token, and ariaLabel
      (h: string) =>
        h.includes('+  if (!list.length) return null;') &&
        h.includes('focus-visible:shadow-[inset_0_0_0_2px_var(--read-accent)]') &&
        h.includes("fontFamily: 'var(--font-theme)'") &&
        h.includes('aria-label={ariaLabel}'),
      // Hunk 8: Type scale token mapping
      (h: string) => h.includes('text-sm font-medium') && h.includes('text-xs leading-none'),
    ];

    for (let i = 0; i < hunks.length; i++) {
      const hunk = hunks[i];
      const matchesAllowed = allowedSignatures.some((matcher) => matcher(hunk));
      if (!matchesAllowed) {
        throw new Error(`Unauthorized hunk #${i} found in FlexCarousel.tsx:\n${hunk}`);
      }
      expect(matchesAllowed).toBe(true);
    }
  });

  it('adapted component contains no external/Unsplash URLs', () => {
    const adaptedContent = fs.readFileSync(adaptedPath, 'utf-8');
    expect(adaptedContent).not.toContain('unsplash.com');
    expect(adaptedContent).not.toContain('https://images.');
  });
});
