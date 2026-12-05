import fs from 'node:fs';
import path from 'node:path';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { siteConfig, getLiveProfileData, buildSiteConfig } from '../src/site.config';
import { isSocialEnabled } from '../src/lib/config';
import SettingsTab from '../src/components/dashboard/SettingsTab.astro';
import HomeSettingsGroup from '../src/components/dashboard/HomeSettingsGroup.astro';

describe('Settings Dock and Core Persistence Tests', () => {
  const profilePath = path.resolve(process.cwd(), 'profile.json');
  let originalProfileRaw: string;

  beforeEach(() => {
    originalProfileRaw = fs.readFileSync(profilePath, 'utf-8');
  });

  afterEach(() => {
    fs.writeFileSync(profilePath, originalProfileRaw, 'utf-8');
  });

  describe('UI Layout & Component Boundaries', () => {
    it('renders the floating action dock with theme-adapting glassmorphism and controls in SettingsTab', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(SettingsTab, {
        props: { posts: [] },
      });

      // 1. Floating dock container exists
      expect(html).toContain('id="settings-floating-dock"');
      expect(html).toContain('role="toolbar"');
      expect(html).toContain('aria-label="Settings Action Dock"');

      // 2. Glassmorphic, theme-adapting styling
      expect(html).toContain('bg-read-bg-surface/85');
      expect(html).toContain('backdrop-blur-md');
      expect(html).toContain('border-read-border');

      // 3. Status indicator & action buttons
      expect(html).toContain('id="dock-status-dot"');
      expect(html).toContain('id="dock-status-text"');
      expect(html).toContain('Settings Synced');
      expect(html).toContain('id="dock-discard-btn"');
      expect(html).toContain('Discard Changes');
      expect(html).toContain('id="dock-save-btn"');
      expect(html).toContain('Save Changes');
    });

    it('ensures individual section save buttons are completely removed', async () => {
      const container = await AstroContainer.create();
      const settingsHtml = await container.renderToString(SettingsTab, {
        props: { posts: [] },
      });
      const homeHtml = await container.renderToString(HomeSettingsGroup, {
        props: { posts: [] },
      });

      // Old Author Profile save button
      expect(settingsHtml).not.toContain('data-action="save-author-profile"');
      expect(settingsHtml).not.toContain('Save Author Profile');

      // Old Home Settings save and reset buttons
      expect(homeHtml).not.toContain('id="btn-save-home-settings"');
      expect(homeHtml).not.toContain('id="btn-reset-home-settings"');
      expect(homeHtml).not.toContain('Save Home Settings');
      expect(homeHtml).not.toContain('Reset to Saved');

      // Old individual deploy target save buttons
      expect(settingsHtml).not.toContain('data-action="save-target-vercel"');
      expect(settingsHtml).not.toContain('data-action="save-target-netlify"');
      expect(settingsHtml).not.toContain('data-action="save-target-cloudflare"');
    });

    it('dock is placed within settings tab container and responds to tab-switched events', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(SettingsTab, {
        props: { posts: [] },
      });

      // Dock is contained within the settings tab container in the DOM
      expect(html).toContain('settings-tab-container');
      expect(html).toContain('id="settings-floating-dock"');

      // Client script handles tab-switched events and visibility toggling
      const source = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/dashboard/SettingsTab.astro'),
        'utf-8'
      );
      expect(source).toContain('pomegranate:tab-switched');
      expect(source).toContain('updateDockTabVisibility');
    });

    it('renders all social toggles with data-social-toggle and binds social toggle inputs correctly', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(SettingsTab, {
        props: { posts: [] },
      });

      const platforms = [
        'github',
        'twitter',
        'instagram',
        'facebook',
        'linkedin',
        'youtube',
        'email',
      ];
      for (const p of platforms) {
        expect(html).toContain(`id="toggle-social-${p}"`);
        expect(html).toContain(`data-social-toggle="${p}"`);
        expect(html).toContain(`data-social-input="${p}"`);
      }

      const source = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/dashboard/SettingsTab.astro'),
        'utf-8'
      );
      expect(source).toContain('getSocialToggleInput');
      expect(source).toContain("toggle.addEventListener('change'");
      expect(source).toContain("input.addEventListener('input'");
    });
  });

  describe('Core Persistence & Dynamic SiteConfig Truth', () => {
    it('dynamically reads live profile data from disk without stale in-memory module cache', () => {
      const liveData = getLiveProfileData();
      expect(liveData).toBeDefined();
      expect(liveData.name).toBe('Pomegranate');
    });

    it('reacts dynamically to profile.json modifications via siteConfig proxy', () => {
      const parsed = JSON.parse(originalProfileRaw);

      // Mutate a feature flag on disk
      const currentAudio = parsed.features?.audioReader ?? true;
      parsed.features = { ...parsed.features, audioReader: !currentAudio };
      fs.writeFileSync(profilePath, JSON.stringify(parsed, null, 2), 'utf-8');

      // Verify buildSiteConfig reflects the disk change
      const freshConfig = buildSiteConfig();
      expect(freshConfig.features?.audioReader).toBe(!currentAudio);

      // Verify siteConfig proxy dynamic lookup evaluates to the new value
      expect(siteConfig.features?.audioReader).toBe(!currentAudio);
    });

    it('reacts dynamically to home sections visibility modifications on disk', () => {
      const parsed = JSON.parse(originalProfileRaw);

      // Toggle series section
      const currentSeries = parsed.home?.sections?.series?.enabled ?? true;
      parsed.home = parsed.home || {};
      parsed.home.sections = parsed.home.sections || {};
      parsed.home.sections.series = { enabled: !currentSeries };
      fs.writeFileSync(profilePath, JSON.stringify(parsed, null, 2), 'utf-8');

      const freshConfig = buildSiteConfig();
      expect(freshConfig.home.sections.series.enabled).toBe(!currentSeries);
      expect(siteConfig.home.sections.series.enabled).toBe(!currentSeries);
    });

    it('reacts dynamically to social toggle modifications on disk', () => {
      const parsed = JSON.parse(originalProfileRaw);

      // Toggle github social channel
      const currentGithub = parsed.home?.social?.github?.enabled ?? false;
      parsed.home = parsed.home || {};
      parsed.home.social = parsed.home.social || {};
      parsed.home.social.github = {
        enabled: !currentGithub,
        value: parsed.home.social.github?.value || 'https://github.com/testuser',
      };
      fs.writeFileSync(profilePath, JSON.stringify(parsed, null, 2), 'utf-8');

      const freshConfig = buildSiteConfig();
      expect(freshConfig.home.social.github.enabled).toBe(!currentGithub);
      expect(siteConfig.home.social.github.enabled).toBe(!currentGithub);
      expect(isSocialEnabled(siteConfig, 'github')).toBe(!currentGithub);
    });

    it('preserves test-suite override mutations when explicitly set on siteConfig', () => {
      const originalAuthor = siteConfig.author;
      siteConfig.author = 'Temporary Test Author';
      expect(siteConfig.author).toBe('Temporary Test Author');

      // Clean up override
      delete (siteConfig as any).author;
      expect(siteConfig.author).toBe(originalAuthor);
    });
  });
});
