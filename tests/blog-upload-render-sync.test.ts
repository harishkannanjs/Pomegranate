import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { getStaticPaths } from '../src/pages/blog/[...slug].astro';
import { patchAstroImmutableDataStore, patchAstroRouteCacheHook } from '../scripts/patch-astro.js';

describe('Blog Upload Immediate Render & Sync Regression Suite', () => {
  it('deduplicates underscore filenames by normalized filePath instead of diverging githubSlug/toSlug IDs', async () => {
    const paths = await getStaticPaths();
    const matchingPosts = new Set<string>();

    for (const entry of paths) {
      const fp = String(entry.props?.post?.filePath || '')
        .replace(/\\/g, '/')
        .toLowerCase();
      if (fp.endsWith('/agri_equipment_rental_management_system.md')) {
        matchingPosts.add(entry.props.post.id);
      }
    }

    // Must resolve to exactly one canonical entry (never both underscore and hyphen IDs)
    expect(matchingPosts.size).toBeLessThanOrEqual(1);

    if (matchingPosts.size === 1) {
      const sample = paths.find((p) =>
        String(p.props?.post?.filePath || '')
          .replace(/\\/g, '/')
          .toLowerCase()
          .endsWith('/agri_equipment_rental_management_system.md')
      );
      const renderedHtml = (sample?.props?.post as any)?.rendered?.html;
      // When the data-store has rendered HTML, deduplication must keep the rendered entry
      if (fs.existsSync(path.resolve(process.cwd(), '.astro', 'data-store.json'))) {
        expect(typeof renderedHtml).toBe('string');
        expect(renderedHtml.length).toBeGreaterThan(0);
      }
    }
  });

  it('guards blog route rendering against Astro 5 silent unescapeHTML(undefined) on synthetic entries', () => {
    const slugPageSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'pages', 'blog', '[...slug].astro'),
      'utf-8'
    );

    expect(slugPageSource).toContain('normalizeFileKey');
    expect(slugPageSource).toContain('hasRenderedHtml');
    expect(slugPageSource).toContain('canUseAstroRender');
    expect(slugPageSource).toContain("import('@/lib/markdown-config')");
    expect(slugPageSource).toContain('createMarkdownProcessor(markdownConfig');
    expect(slugPageSource).toContain('<pre><code>${escaped}</code></pre>');
    // Must not inject raw unescaped post.body directly into HTML
    expect(slugPageSource).not.toContain("fallbackHtml = post.body || '';");
  });

  it('deduplicates home page entries by normalized filePath', () => {
    const indexSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'pages', 'index.astro'),
      'utf-8'
    );

    expect(indexSource).toContain('normalizeFileKey');
    expect(indexSource).toContain('postMap');
  });

  it('syncs Content Layer BEFORE clearing routeCache, invalidating modules, and broadcasting WS event', () => {
    const configSource = fs.readFileSync(path.resolve(process.cwd(), 'astro.config.mjs'), 'utf-8');

    const syncIdx = configSource.indexOf('await clInstance.sync()');
    const routeCacheIdx = configSource.indexOf('__pomegranateClearRouteCache()');
    const invalidateIdx = configSource.indexOf('server.moduleGraph.invalidateModule(mod)');
    const wsSendIdx = configSource.indexOf("event: 'pomegranate:posts-changed'");

    expect(syncIdx).toBeGreaterThan(-1);
    expect(routeCacheIdx).toBeGreaterThan(syncIdx);
    expect(invalidateIdx).toBeGreaterThan(routeCacheIdx);
    expect(wsSendIdx).toBeGreaterThan(invalidateIdx);
    // Uses normalized POSIX forward-slash paths for Vite moduleGraph lookups on Windows
    expect(configSource).toContain("const posixPath = rPath.replace(/\\\\/g, '/');");
    expect(configSource).toContain('getModulesByFile?.(posixPath)');
    // Shares markdownConfig
    expect(configSource).toContain('./src/lib/markdown-config.ts');
  });

  it('shares changeListeners across native Node ESM and Vite SSR via globalThis Symbol', () => {
    const mutationsSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'lib', 'posts', 'mutations.ts'),
      'utf-8'
    );
    expect(mutationsSource).toContain("Symbol.for('pomegranate.posts.changeListeners')");

    const uploadSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'lib', 'posts', 'upload-blog.ts'),
      'utf-8'
    );
    const onAfterSaveIdx = uploadSource.indexOf('await options.onAfterSave();');
    const notifyIdx = uploadSource.indexOf('notifyPostsChange(');
    expect(onAfterSaveIdx).toBeGreaterThan(-1);
    expect(notifyIdx).toBeGreaterThan(onAfterSaveIdx);
  });

  it('applies Astro dev data-store v2 freshness patch and routeCache hook idempotently', () => {
    expect(() => patchAstroImmutableDataStore()).not.toThrow();
    expect(() => patchAstroRouteCacheHook()).not.toThrow();

    const dataStoreJs = fs.readFileSync(
      path.resolve(process.cwd(), 'node_modules', 'astro', 'dist', 'content', 'data-store.js'),
      'utf-8'
    );
    expect(dataStoreJs).toContain('pomegranate-data-store-patch-v3');
    expect(dataStoreJs).toContain('cachedMtimeMs');

    const pluginJs = fs.readFileSync(
      path.resolve(
        process.cwd(),
        'node_modules',
        'astro',
        'dist',
        'vite-plugin-astro-server',
        'plugin.js'
      ),
      'utf-8'
    );
    expect(pluginJs).toContain('pomegranate-route-cache-hook');
    expect(pluginJs).toContain('globalThis.__pomegranateClearRouteCache');
  });
});
