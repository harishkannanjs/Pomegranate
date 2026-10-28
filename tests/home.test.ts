import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, it, expect } from 'vitest';
import IndexPage from '../src/pages/index.astro';

describe('Homepage Smoke Test', () => {
  it('builds and renders the homepage buffer correctly', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(IndexPage);

    expect(result).toBeDefined();
    // Verify that the latest blog section is present
    expect(result).toContain('Latest Blog');
    // Supports clean empty state ("No posts published in this buffer yet") or populated articles
    const hasPosts = result.includes('<article');
    if (hasPosts) {
      expect(result).toMatch(/<article\s+/);
    } else {
      expect(result).toContain('No posts published in this buffer yet.');
    }
    expect(result).toContain('pomegranate_');
  });

  it('renders two-pane master-detail architecture matching the specification', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(IndexPage);

    // 1. Left Column: Persisted Shell with Author Box and Catalogue Tabs
    expect(result).toContain('id="two-pane-left-column"');
    expect(result).toMatch(
      /data-astro-transition-persist="two-pane-left-column"|transition:persist="two-pane-left-column"/
    );
    expect(result).toContain('Articles');
    expect(result).toContain('Series');
    expect(result).toContain('Words');
    expect(result).toContain('id="tab-btn-standalone"');
    expect(result).toContain('id="tab-btn-series"');

    // 2. Main Reader Panel: In-Place Full Post Reader
    expect(result).toContain('id="main-reader-panel"');
    expect(result).toMatch(
      /data-astro-transition-persist="two-pane-bottom-bar"|transition:persist="two-pane-bottom-bar"/
    );
    expect(result).toContain('Latest Blog');

    // 3. Bottom Reader Toolbar
    expect(result).toContain('id="bottom-reader-toolbar"');
    expect(result).toMatch(
      /data-astro-transition-persist="two-pane-drawer"|transition:persist="two-pane-drawer"/
    );
    expect(result).toContain('id="bottom-bar-pager-label"');

    // 4. Responsive Mobile Drawer (<1200px)
    expect(result).toContain('id="two-pane-mobile-drawer"');
    expect(result).toMatch(
      /data-astro-transition-persist="two-pane-drawer"|transition:persist="two-pane-drawer"/
    );
  });

  it('renders 16-week publication cadence heatmap in the author box', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(IndexPage);

    // Check heatmap section header and grid
    expect(result).toContain('Publication Cadence');
    expect(result).toContain('16 WEEKS');
    expect(result).toContain('id="publication-heatmap-grid"');

    // Check that daily heatmap cells are rendered with date attributes
    expect(result).toContain('data-date="');
    expect(result).toContain('data-count="');
    expect(result).toContain('16-week publication cadence activity matrix');

    // Check legend elements
    expect(result).toContain('active day');
    expect(result).toContain('Less');
    expect(result).toContain('More');
  });

  it('configures roving keyboard navigation and in-place router synchronization', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(IndexPage);

    // Check synchronization controller and accessibility live region
    expect(result).toContain('id="two-pane-a11y-live"');
    expect(result).toContain('handleKeyboardNav');
    expect(result).toContain('syncTwoPaneUI');
    expect(result).toContain('cleanupPriorAudio');
  });
});
