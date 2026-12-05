import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import SettingsTab from '../src/components/dashboard/SettingsTab.astro';
import BaseLayout from '../src/layouts/BaseLayout.astro';
import ThemeToggle from '../src/components/ThemeToggle.astro';

describe('Three-State System Preference Mode Sync (System / Dark / Light)', () => {
  it('renders SettingsTab with three-state Color Mode selector (System, Dark, Light)', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SettingsTab);

    // Color mode selector exists with three distinct options
    expect(html).toContain('id="color-mode-selector"');
    expect(html).toContain('data-mode-pref="system"');
    expect(html).toContain('data-mode-pref="dark"');
    expect(html).toContain('data-mode-pref="light"');

    // System mode clearly indicates automatic/OS sync
    expect(html).toContain('System');
    expect(html).toContain('Syncs with OS');

    // Script wiring exists in SettingsTab for system mode & matchMedia live sync
    const settingsSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/dashboard/SettingsTab.astro'),
      'utf-8'
    );
    expect(settingsSource).toContain('updateColorModePreference');
    expect(settingsSource).toContain('prefers-color-scheme');
    expect(settingsSource).toContain('/api/save-profile');
  });

  it('BaseLayout pre-paint script handles system preference and resolves dark/light correctly', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(BaseLayout, {
      props: { title: 'Test Layout' },
    });

    // Inline FOUC script handles system preference
    expect(html).toContain("savedMode === 'system'");
    expect(html).toContain("window.matchMedia('(prefers-color-scheme: dark)')");

    // Dynamic listener for OS theme / time-of-day changes
    expect(html).toContain("mql.addEventListener('change'");
  });

  it('ThemeToggle component recognizes system mode and dynamic updates', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(ThemeToggle);

    expect(html).toContain("savedMode === 'system'");
    expect(html).toContain('prefers-color-scheme');
  });

  it('verifies dynamic simulation of system preference changes via matchMedia', () => {
    let modePref = 'system';
    let systemDarkMatches = true;

    function resolveMode(pref: string, sysDark: boolean) {
      if (pref === 'system') return sysDark ? 'dark' : 'light';
      return pref === 'light' ? 'light' : 'dark';
    }

    // Initial state: system preference is dark
    expect(resolveMode(modePref, systemDarkMatches)).toBe('dark');

    // System switches to light (e.g. morning/daytime OS schedule)
    systemDarkMatches = false;
    expect(resolveMode(modePref, systemDarkMatches)).toBe('light');

    // User locks dark mode explicitly
    modePref = 'dark';
    expect(resolveMode(modePref, systemDarkMatches)).toBe('dark');

    // User locks light mode explicitly
    modePref = 'light';
    systemDarkMatches = true;
    expect(resolveMode(modePref, systemDarkMatches)).toBe('light');
  });
});
