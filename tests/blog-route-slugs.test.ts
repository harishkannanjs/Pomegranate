import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { slug as githubSlug } from 'github-slugger';
import { toSlug } from '../src/lib/posts/reader';
import { getStaticPaths } from '../src/pages/blog/[...slug].astro';

describe('Blog Route Resolution & Slug Aliasing Suite', () => {
  it('guarantees getStaticPaths registers githubSlug, toSlug, raw, and leaf aliases for uploaded files', async () => {
    const rawFilename = 'xibhi.is-not.cool_.2026-10-17T05_07_21.924Z.md';
    const filePath = path.resolve(process.cwd(), 'Blogs', 'standalone', rawFilename);
    const fileExistedInitially = fs.existsSync(filePath);

    if (!fileExistedInitially) {
      fs.writeFileSync(
        filePath,
        `---\ntitle: "Xibhi Not Cool Test"\npubDate: 2026-10-17\ntags: ["test"]\ndraft: false\n---\n\n# Test Blog\n\nContent for slug verification.`,
        'utf-8'
      );
    }

    try {
      const paths = await getStaticPaths();
      const slugs = new Set(paths.map((p) => p.params.slug));

      const rawBase = rawFilename.replace(/\.(md|mdx)$/i, '');
      const expectedGithubSlug = githubSlug(rawBase); // xibhiis-notcool_2026-10-17t05_07_21924z
      const expectedToSlug = toSlug(rawBase); // xibhi-is-not-cool-2026-10-17t05-07-21-924z

      // 1. Matches exact success banner URL from /api/upload-blog
      expect(slugs.has(`standalone/${expectedGithubSlug}`)).toBe(true);

      // 2. Matches leaf githubSlug
      expect(slugs.has(expectedGithubSlug)).toBe(true);

      // 3. Matches hyphenated toSlug variants
      expect(slugs.has(`standalone/${expectedToSlug}`)).toBe(true);
      expect(slugs.has(expectedToSlug)).toBe(true);

      // 4. Matches raw filename variant (lowercased)
      expect(slugs.has(`standalone/${rawBase.toLowerCase()}`)).toBe(true);
      expect(slugs.has(rawBase.toLowerCase())).toBe(true);

      // 5. Verify post props are attached correctly
      const matchedRoute = paths.find((p) => p.params.slug === `standalone/${expectedGithubSlug}`);
      expect(matchedRoute).toBeDefined();
      expect(matchedRoute?.props.post).toBeDefined();
      expect(matchedRoute?.props.post.data.title).toContain('Xibhi');
    } finally {
      if (!fileExistedInitially && fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch {}
      }
    }
  });

  it('verifies astro.config.mjs invokes globalContentLayer.sync on blog invalidation without utimesSync', () => {
    const astroConfigSource = fs.readFileSync(
      path.resolve(process.cwd(), 'astro.config.mjs'),
      'utf-8'
    );

    expect(astroConfigSource).not.toContain('utimesSync');
    expect(astroConfigSource).toContain('globalContentLayer?.get()');
    expect(astroConfigSource).toContain('clInstance.sync()');
    expect(astroConfigSource).toContain('pomegranate:posts-changed');
  });
});
