import { describe, it, expect } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import Header from '../src/components/Header.astro';
import IndexPage from '../src/pages/index.astro';

describe('Navbar / Header Icon Arrangement Across Pages', () => {
  it('Header.astro: renders [Settings gear | Search icon - Theme switch - light/dark switch] in dev mode', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(Header, { props: { isDev: true } });

    // 1. Elements must be present
    expect(result).toContain('id="header-settings-link"');
    expect(result).toContain('header-settings-cluster');
    expect(result).toContain('id="header-search-btn"');
    expect(result).toContain('id="theme-toggle-btn"');
    expect(result).toContain('id="theme-toggle"');

    // 2. Exact arrangement order:
    // Settings gear < Search icon < Theme switch < light/dark switch
    const settingsIdx = result.indexOf('id="header-settings-link"');
    const searchIdx = result.indexOf('id="header-search-btn"');
    const themeIdx = result.indexOf('id="theme-toggle-btn"');
    const modeIdx = result.indexOf('id="theme-toggle"');

    expect(settingsIdx).toBeGreaterThan(-1);
    expect(searchIdx).toBeGreaterThan(-1);
    expect(themeIdx).toBeGreaterThan(-1);
    expect(modeIdx).toBeGreaterThan(-1);

    expect(settingsIdx).toBeLessThan(searchIdx);
    expect(searchIdx).toBeLessThan(themeIdx);
    expect(themeIdx).toBeLessThan(modeIdx);
  });

  it('Header.astro: renders [Search icon - Theme switch - light/dark switch] alone without settings gear in deployed mode', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(Header, { props: { isDev: false } });

    // 1. Settings gear and its admin links/clusters must be omitted
    expect(result).not.toContain('id="header-settings-link"');
    expect(result).not.toContain('header-settings-cluster');
    expect(result).not.toContain('/settings/');

    // 2. The three reader icons must be present
    expect(result).toContain('id="header-search-btn"');
    expect(result).toContain('id="theme-toggle-btn"');
    expect(result).toContain('id="theme-toggle"');

    // 3. Exact arrangement order:
    // Search icon < Theme switch < light/dark switch
    const searchIdx = result.indexOf('id="header-search-btn"');
    const themeIdx = result.indexOf('id="theme-toggle-btn"');
    const modeIdx = result.indexOf('id="theme-toggle"');

    expect(searchIdx).toBeGreaterThan(-1);
    expect(themeIdx).toBeGreaterThan(-1);
    expect(modeIdx).toBeGreaterThan(-1);

    expect(searchIdx).toBeLessThan(themeIdx);
    expect(themeIdx).toBeLessThan(modeIdx);
  });

  it('IndexPage: arranges controls in [Settings gear | Search icon - Theme switch - light/dark switch] order', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(IndexPage);

    // Elements inside header control cluster
    expect(result).toContain('id="topright"');
    expect(result).toContain('id="gear"');
    expect(result).toContain('id="header-search-btn"');
    expect(result).toContain('id="theme-toggle-btn"');
    expect(result).toContain('id="theme-toggle"');

    const gearIdx = result.indexOf('id="gear"');
    const searchIdx = result.indexOf('id="header-search-btn"');
    const themeIdx = result.indexOf('id="theme-toggle-btn"');
    const modeIdx = result.indexOf('id="theme-toggle"');

    expect(gearIdx).toBeGreaterThan(-1);
    expect(searchIdx).toBeGreaterThan(-1);
    expect(themeIdx).toBeGreaterThan(-1);
    expect(modeIdx).toBeGreaterThan(-1);

    // Order verification
    expect(gearIdx).toBeLessThan(searchIdx);
    expect(searchIdx).toBeLessThan(themeIdx);
    expect(themeIdx).toBeLessThan(modeIdx);
  });

  it('Header and Footer: do not render outer borders or hud-frame corner boxes', async () => {
    const container = await AstroContainer.create();
    const headerResult = await container.renderToString(Header, {
      props: { maxWidth: 'max-w-3xl' },
    });
    const FooterModule = (await import('../src/components/Footer.astro')).default;
    const footerResult = await container.renderToString(FooterModule, {
      props: { maxWidth: 'max-w-3xl' },
    });

    // No hud-frame corner ticks or framing boxes
    expect(headerResult).not.toContain('hud-frame');
    expect(headerResult).not.toContain('hud-corner');
    expect(footerResult).not.toContain('hud-frame');
    expect(footerResult).not.toContain('hud-corner');

    // Both should accept and apply maxWidth
    expect(headerResult).toContain('max-w-3xl');
    expect(footerResult).toContain('max-w-3xl');
  });

  it('BlogPostLayout: renders single body without duplicate content or stray ) : ( syntax', async () => {
    const container = await AstroContainer.create();
    const BlogPostLayout = (await import('../src/layouts/BlogPostLayout.astro')).default;
    const mockPost = {
      id: 'test-post.md',
      body: 'Test post body content',
      data: {
        title: 'Test Post Title',
        description: 'Test post description',
        pubDate: new Date('2026-01-01'),
        tags: ['test'],
      },
    } as any;

    const result = await container.renderToString(BlogPostLayout, {
      props: {
        post: mockPost,
        allPosts: [mockPost],
      },
    });

    // 1. Must not contain rogue string from broken ternary
    expect(result).not.toContain(') : (');

    // 2. Must only contain a single <body> tag
    const bodyMatches = result.match(/<body/g);
    expect(bodyMatches?.length).toBe(1);

    // 3. Header, article and footer are aligned with max-w-3xl
    expect(result).toContain('max-w-3xl');
  });

  it('Settings page: renders single body without duplicate content or stray ) : ( syntax', async () => {
    const container = await AstroContainer.create();
    const SettingsPage = (await import('../src/dashboard/settings.astro')).default;

    const result = await container.renderToString(SettingsPage);

    // 1. Must not contain rogue string from broken ternary
    expect(result).not.toContain(') : (');

    // 2. Must only contain a single <body> tag
    const bodyMatches = result.match(/<body/g);
    expect(bodyMatches?.length).toBe(1);

    // 3. Max width applied is wide (max-w-[1440px])
    expect(result).toContain('max-w-[1440px]');
  });

  it('Footer: renders only centered social icons and Built with Pomegranate when onlySocials is true', async () => {
    const container = await AstroContainer.create();
    const FooterModule = (await import('../src/components/Footer.astro')).default;
    const footerResult = await container.renderToString(FooterModule, {
      props: { onlySocials: true, maxWidth: 'max-w-3xl' },
    });

    // 1. Social icons are rendered
    expect(footerResult).toContain('data-footer-github');
    expect(footerResult).toContain('Built with Pomegranate');

    // 2. Author brand logo, copyright block and privacy note are excluded
    expect(footerResult).not.toContain('data-author-brand');
    expect(footerResult).not.toContain('data-footer-brand');
    expect(footerResult).not.toContain('data-footer-privacy-note');
    expect(footerResult).not.toContain('Copyright ©');

    // 3. Centered alignment classes applied
    expect(footerResult).toContain('justify-center');
  });

  it('BlogPostLayout: footer has only centered social icons without brand or copyright blocks', async () => {
    const container = await AstroContainer.create();
    const BlogPostLayout = (await import('../src/layouts/BlogPostLayout.astro')).default;
    const mockPost = {
      id: 'test-post-footer.md',
      body: 'Test post body content',
      data: {
        title: 'Test Post Footer',
        description: 'Test post footer description',
        pubDate: new Date('2026-01-01'),
        tags: ['test'],
      },
    } as any;

    const result = await container.renderToString(BlogPostLayout, {
      props: {
        post: mockPost,
        allPosts: [mockPost],
      },
    });

    // 1. Social icons are present in the blog post footer
    expect(result).toContain('data-footer-github');
    expect(result).toContain('Built with Pomegranate');

    // 2. Footer author brand and copyright are omitted from blog post footer
    expect(result).not.toContain('data-footer-brand');
    expect(result).not.toContain('Copyright ©');
  });

  it('Boxes across the app have round corners and no corner decorator brackets', async () => {
    const container = await AstroContainer.create();
    const CornerPanelModule = (await import('../src/components/patterns/CornerPanel.astro'))
      .default;
    const MetricRowModule = (await import('../src/components/patterns/MetricRow.astro')).default;

    const cornerPanelResult = await container.renderToString(CornerPanelModule, {
      props: { title: 'DEPLOY VERIFICATION & SECURITY' },
    });
    const metricRowResult = await container.renderToString(MetricRowModule, {
      props: {
        title: 'METRICS',
        metrics: [{ label: 'TARGET PROVIDER', value: 'GitHub Pages' }],
      },
    });

    // 1. Neither component renders hud-frame or hud-corner decorators
    expect(cornerPanelResult).not.toContain('hud-frame');
    expect(cornerPanelResult).not.toContain('hud-corner');
    expect(metricRowResult).not.toContain('hud-frame');
    expect(metricRowResult).not.toContain('hud-corner');

    // 2. Both components use rounded-xl instead of rounded-none
    expect(cornerPanelResult).toContain('rounded-xl');
    expect(cornerPanelResult).not.toContain('rounded-none');
    expect(metricRowResult).toContain('rounded-xl');
    expect(metricRowResult).not.toContain('rounded-none');
  });
});
