import fs from 'node:fs';
import path from 'node:path';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, it, expect } from 'vitest';
import IndexPage from '../src/pages/index.astro';

describe('Homepage Centered Single-Column Feed', () => {
  it('builds and renders the centered single-column feed structure correctly', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(IndexPage);

    expect(result).toBeDefined();

    // 1. Centered column container
    expect(result).toContain('class="col"');

    // 2. Header inside column with brand and controls
    expect(result).toContain('class="top"');
    expect(result).toContain('pomegranate_');
    expect(result).toContain('id="topright"');
    expect(result).toContain('id="theme-toggle-btn"');
    expect(result).toContain('id="theme-toggle"');
    expect(result).toContain('id="theme-carousel-container"');

    // Verify order: theme-toggle-btn before theme-toggle
    const themeIdx = result.indexOf('id="theme-toggle-btn"');
    const modeIdx = result.indexOf('id="theme-toggle"');
    expect(themeIdx).toBeGreaterThan(-1);
    expect(modeIdx).toBeGreaterThan(-1);
    expect(themeIdx).toBeLessThan(modeIdx);

    // 3. Title row with Articles h1 (no separate stats pill row)
    expect(result).toContain('<h1>Articles</h1>');
    expect(result).not.toContain('id="stats"');

    // 4. Tab and Filter row with inline counts inside tab pills
    expect(result).toContain('id="bar"');
    expect(result).toMatch(/<b>\d+<\/b>\s*Latest/);
    expect(result).toMatch(/<b>\d+<\/b>\s*Standalone/);
    expect(result).toMatch(/<b>\d+<\/b>\s*Series/);
    expect(result).toContain('id="filtbtn"');
    expect(result).toContain('id="panel"');

    // 5. Post feed list
    expect(result).toContain('id="list"');
    const hasPosts = result.includes('class="post"');
    if (hasPosts) {
      expect(result).toMatch(/<li class="post">/);
      expect(result).toMatch(/<article>/);
      expect(result).toContain('class="ex"');
      expect(result).toContain('class="meta"');
      expect(result).toMatch(/<time datetime=/);
      expect(result).toContain('min read');
    } else {
      expect(result).toContain('No articles match these filters.');
    }

    // 6. Progressive enhancement fallback
    expect(result).toContain('<noscript>');
    expect(result).toContain('All Articles');

    // 7. Data islands for offline / client interaction
    expect(result).toContain('id="feed-data"');
  });

  it('verifies two-pane master-detail architecture is completely replaced', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(IndexPage);

    // Assert that the obsolete two-pane elements are removed from home page
    expect(result).not.toContain('id="two-pane-left-column"');
    expect(result).not.toContain('id="main-reader-panel"');
    expect(result).not.toContain('id="bottom-reader-toolbar"');
    expect(result).not.toContain('id="two-pane-mobile-drawer"');
    expect(result).not.toContain('id="two-pane-a11y-live"');
  });

  it('verifies publication cadence is completely absent from user-facing surfaces', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(IndexPage);

    // Assert that publication cadence and heatmap are strictly absent
    expect(result).not.toContain('Publication Cadence');
    expect(result).not.toContain('16 WEEKS');
    expect(result).not.toContain('id="publication-heatmap-grid"');
    expect(result).not.toContain('16-week publication cadence activity matrix');
  });

  it('verifies theme token variables and color-mix derivations', () => {
    const source = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/index.astro'), 'utf-8');

    // Assert CSS variable contracts and mode splits
    expect(source).toContain('max-width: 36rem');
    expect(source).toContain('--bg:');
    expect(source).toContain('--panel:');
    expect(source).toContain('--deep:');
    expect(source).toContain('--fill:');
    expect(source).toContain('--line:');
    expect(source).toContain('--ink:');
    expect(source).toContain('--on-fill:');
    expect(source).toContain('--mute: color-mix(in srgb, var(--ink)');
    expect(source).toContain('--faint: color-mix(in srgb, var(--line)');
    expect(source).toContain('body[data-mode="tui"]');
  });
});
