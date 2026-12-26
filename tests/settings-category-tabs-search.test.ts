import fs from 'node:fs';
import path from 'node:path';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, it, expect } from 'vitest';
import SettingsTab from '../src/components/dashboard/SettingsTab.astro';
import {
  SETTINGS_CATEGORIES,
  computeCategoryCounts,
  computeDirtyChanges,
  isValidSettingsCategory,
  matchSettingEntry,
  tokenizeQuery,
  type SettingsFormSnapshot,
  type SettingsSearchEntry,
} from '../src/lib/settings-search';

describe('Settings Search Utility (src/lib/settings-search.ts)', () => {
  const sampleEntries: SettingsSearchEntry[] = [
    {
      id: 'feature-audioReader',
      category: 'reader',
      title: 'Listen (Audio Reader)',
      description: 'Narrates blog article content live with on-device neural speech.',
      keywords: ['listen', 'audio', 'reader', 'tts', 'speech', 'voice'],
    },
    {
      id: 'advanced-groq-key',
      category: 'system',
      title: 'BYOK API Integrations (Groq Whisper)',
      description: 'Provide your own Groq API key to transcribe speech from audio files.',
      keywords: ['byok', 'api', 'groq', 'whisper', 'gsk', 'transcribe', 'mp3'],
    },
    {
      id: 'appearance-color-mode',
      category: 'appearance',
      title: 'Color Mode & System Preference',
      description: 'Choose dark, light, or automatic OS synchronization.',
      keywords: ['dark', 'light', 'system', 'auto', 'os', 'night', 'day'],
    },
    {
      id: 'deploy-cloudflare',
      category: 'deploy',
      title: 'Cloudflare Pages Deployment',
      description: 'Zero cold-start edge distribution.',
      keywords: ['cloudflare', 'pages', 'deploy', 'wrangler'],
    },
  ];

  it('tokenizes queries by trimming, lowercasing, splitting, and deduplicating', () => {
    expect(tokenizeQuery('')).toEqual([]);
    expect(tokenizeQuery('   ')).toEqual([]);
    expect(tokenizeQuery('Groq   API  groq')).toEqual(['groq', 'api']);
  });

  it('validates known category IDs strictly', () => {
    for (const cat of SETTINGS_CATEGORIES) {
      expect(isValidSettingsCategory(cat.id)).toBe(true);
    }
    expect(isValidSettingsCategory('unknown')).toBe(false);
    expect(isValidSettingsCategory(null)).toBe(false);
    expect(isValidSettingsCategory(undefined)).toBe(false);
  });

  it('supports single-word, synonym, and multi-term AND matching with relevance scoring', () => {
    // Synonym match via keywords
    expect(matchSettingEntry(sampleEntries[0], tokenizeQuery('tts')).matched).toBe(true);
    expect(matchSettingEntry(sampleEntries[1], tokenizeQuery('gsk')).matched).toBe(true);
    expect(matchSettingEntry(sampleEntries[2], tokenizeQuery('night')).matched).toBe(true);

    // Multi-term AND match
    expect(matchSettingEntry(sampleEntries[1], tokenizeQuery('groq audio')).matched).toBe(true);
    expect(matchSettingEntry(sampleEntries[0], tokenizeQuery('groq audio')).matched).toBe(false);

    // Special characters match literally without regex errors
    expect(matchSettingEntry(sampleEntries[0], tokenizeQuery('a[b]')).matched).toBe(false);
    expect(matchSettingEntry(sampleEntries[0], tokenizeQuery('<script>')).matched).toBe(false);

    // Title match scores higher than description-only match
    const titleMatch = matchSettingEntry(sampleEntries[0], tokenizeQuery('audio'));
    const descOnlyMatch = matchSettingEntry(
      { ...sampleEntries[0], title: 'Narration Tool', keywords: [] },
      tokenizeQuery('audio')
    );
    expect(titleMatch.score).toBeGreaterThan(descOnlyMatch.score);
  });

  it('computes accurate per-category match counts', () => {
    const matched = new Set(['feature-audioReader', 'advanced-groq-key']);
    const counts = computeCategoryCounts(sampleEntries, matched);
    expect(counts).toEqual({
      profile: 0,
      appearance: 0,
      reader: 1,
      content: 0,
      deploy: 0,
      system: 1,
    });
  });

  it('computes ordered dirty category and field summaries without duplicates', () => {
    const base: SettingsFormSnapshot = {
      author: 'Harish',
      handle: '@harish',
      role: 'Engineer',
      email: 'a@example.com',
      description: 'Bio',
      social: {
        email: { enabled: true, value: 'a@example.com' },
        github: { enabled: true, value: 'https://github.com/harish' },
      },
      features: {
        audioReader: true,
        destroyBlog: true,
        destroyPage: true,
      },
      privacy: { footerNote: true },
      homeSections: { standalone: true, series: true },
      deployTargets: { vercel: '', netlify: '', cloudflare: '' },
    };

    const dirty: SettingsFormSnapshot = {
      ...base,
      author: 'Harish K',
      email: 'b@example.com',
      social: {
        email: { enabled: true, value: 'b@example.com' },
        github: { enabled: false, value: 'https://github.com/harish' },
      },
      features: {
        audioReader: false,
        destroyBlog: false,
        destroyPage: false,
      },
      deployTargets: { ...base.deployTargets, cloudflare: 'https://blog.pages.dev' },
    };

    expect(computeDirtyChanges(base, base)).toEqual([]);

    const summary = computeDirtyChanges(dirty, base);
    expect(summary.map((s) => s.category)).toEqual(['profile', 'reader', 'deploy']);
    expect(summary[0].fields.map((f) => f.targetId)).toEqual([
      'prof-author-name',
      'prof-author-email',
      'toggle-social-github',
    ]);
    // destroyBlog and destroyPage alias must produce only one row
    expect(summary[1].fields.map((f) => f.targetId)).toEqual([
      'feature-audioReader',
      'feature-destroyBlog',
    ]);
    expect(summary[2].fields[0]).toEqual({
      category: 'deploy',
      fieldLabel: 'Cloudflare Pages Live URL',
      targetId: 'target-url-cloudflare',
    });
  });
});

describe('Settings Browser-Tab Categories & Dedicated Search UI', () => {
  it('renders all 6 browser-style tabs with matching ARIA tabpanels', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SettingsTab, { props: { posts: [] } });

    expect(SETTINGS_CATEGORIES).toHaveLength(6);
    expect(html).toContain('id="settings-category-bar"');
    expect(html).toContain('id="settings-cat-pill-indicator"');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-label="Settings categories"');

    for (const cat of SETTINGS_CATEGORIES) {
      expect(html).toContain(`id="settings-cat-tab-${cat.id}"`);
      expect(html).toContain(`aria-controls="settings-cat-panel-${cat.id}"`);
      expect(html).toContain(`id="settings-cat-panel-${cat.id}"`);
      expect(html).toContain(`data-settings-tab-panel="${cat.id}"`);
      expect(html).toContain(`data-tab-dirty-dot="${cat.id}"`);
      expect(html).toContain(`data-tab-match-count="${cat.id}"`);
    }
  });

  it('renders right-end dedicated search trigger, expandable input, status bar, and empty state', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SettingsTab, { props: { posts: [] } });

    expect(html).toContain('id="settings-search-trigger"');
    expect(html).toContain('id="settings-search-wrap"');
    expect(html).toContain('id="settings-search-input"');
    expect(html).toContain('id="settings-search-clear"');
    expect(html).toContain('id="settings-search-close"');
    expect(html).toContain('id="settings-search-status"');
    expect(html).toContain('id="settings-search-empty"');
    expect(html).toContain('data-search-suggestion="groq"');
  });

  it('places Home Page & Visibility Controls inside the Content tab panel', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SettingsTab, { props: { posts: [] } });

    const contentStart = html.indexOf('id="settings-cat-panel-content"');
    const deployStart = html.indexOf('id="settings-cat-panel-deploy"');
    const homeIdx = html.indexOf('id="home-visibility-settings-group"');

    expect(contentStart).toBeGreaterThan(-1);
    expect(deployStart).toBeGreaterThan(contentStart);
    expect(homeIdx).toBeGreaterThan(contentStart);
    expect(homeIdx).toBeLessThan(deployStart);
  });

  it('consolidates Disconnect GitHub to a single Button pair inside the Deploy tab', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SettingsTab, { props: { posts: [] } });

    // <Button> renders one TUI sub-template and one Standard sub-template per control
    const matches = html.match(/data-action="disconnect-github"/g) || [];
    expect(matches).toHaveLength(2);

    const deployStart = html.indexOf('id="settings-cat-panel-deploy"');
    const systemStart = html.indexOf('id="settings-cat-panel-system"');
    const firstIdx = html.indexOf('data-action="disconnect-github"');
    const lastIdx = html.lastIndexOf('data-action="disconnect-github"');

    expect(firstIdx).toBeGreaterThan(deployStart);
    expect(lastIdx).toBeLessThan(systemStart);
    expect(html).toContain('Disconnect GitHub');
    expect(html).toContain('https://github.com/settings/connections/applications');
  });

  it('keeps the floating action dock outside all category tab panels', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SettingsTab, { props: { posts: [] } });

    const systemPanelStart = html.indexOf('id="settings-cat-panel-system"');
    const dockIdx = html.indexOf('id="settings-floating-dock"');
    const modalIdx = html.indexOf('id="device-flow-modal"');

    expect(dockIdx).toBeGreaterThan(systemPanelStart);
    expect(dockIdx).toBeGreaterThan(modalIdx);
  });

  it('wires Alt+F shortcut and localStorage persistence without hijacking bare /', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/dashboard/SettingsTab.astro'),
      'utf-8'
    );

    expect(source).toContain('pomegranate_settings_category');
    expect(source).toContain("e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'f'");
    expect(source).toContain('updateCategoryDirtyDots');
    expect(source).toContain('syncTabPillIndicator');
    expect(source).not.toContain("e.key === '/'");
  });

  it('renders click-to-jump unsaved summary trigger and popover inside the floating dock', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SettingsTab, { props: { posts: [] } });

    expect(html).toContain('id="dock-status-wrapper"');
    expect(html).toContain('id="dock-unsaved-trigger"');
    expect(html).toContain('aria-controls="dock-unsaved-popover"');
    expect(html).toContain('id="dock-unsaved-popover"');
    expect(html).toContain('id="dock-unsaved-list"');
    expect(html).toContain('id="dock-unsaved-popover-count"');
    expect(html).toContain('id="dock-unsaved-meta"');
    expect(html).toContain('id="dock-unsaved-chevron"');
  });

  it('keeps SettingsCategoryBar tab switching self-contained with zero imports', () => {
    const barSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/dashboard/SettingsCategoryBar.astro'),
      'utf-8'
    );
    const scriptMatch = barSource.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).not.toBeNull();
    const scriptBody = scriptMatch![1];
    expect(scriptBody).not.toMatch(/^\s*import\s+/m);
    expect(scriptBody).toContain('initSettingsCategoryBarTabs');
    expect(scriptBody).toContain('pomegranate:settings-category-changed');
    expect(scriptBody).toContain('__pomegranateSettingsSearchActive');
  });
});
