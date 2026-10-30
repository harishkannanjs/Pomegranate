import fs from 'node:fs';
import path from 'node:path';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, it, expect } from 'vitest';
import { getCollection, render } from 'astro:content';
import IndexPage from '../src/pages/index.astro';
import BaseLayout from '../src/layouts/BaseLayout.astro';
import BlogPostLayout from '../src/layouts/BlogPostLayout.astro';
import { getAllThemes, type ColorMode } from '../src/lib/themes';
import Button from '../src/components/chrome/Button.astro';
import Toggle from '../src/components/chrome/Toggle.astro';
import Checkbox from '../src/components/chrome/Checkbox.astro';
import Panel from '../src/components/chrome/Panel.astro';
import TabBar from '../src/components/chrome/TabBar.astro';
import Input from '../src/components/chrome/Input.astro';
import LoadingIndicator from '../src/components/chrome/LoadingIndicator.astro';
import FileUploadTab from '../src/components/dashboard/FileUploadTab.astro';
import ThemeToggle from '../src/components/ThemeToggle.astro';
describe('Theme Switching Regression Tests (14 States)', () => {
  const themes = getAllThemes();
  const modes: ColorMode[] = ['dark', 'light'];

  for (const theme of themes) {
    for (const mode of modes) {
      it(`renders BaseLayout for theme "${theme.id}" in "${mode}" mode without error`, async () => {
        const container = await AstroContainer.create();
        const html = await container.renderToString(BaseLayout, {
          props: {
            title: `Testing ${theme.name} - ${mode}`,
            theme: theme.id,
            mode: mode,
          },
          slots: {
            default: '<div id="content">Theme Content</div>',
          },
        });

        expect(html).toBeDefined();
        expect(html).toContain(`data-theme="${theme.id}"`);
        expect(html).toContain(`data-mode="${mode}"`);
        expect(html).toContain(mode === 'light' ? 'class="light"' : 'class="dark"');
        expect(html).toContain('Theme Content');
      });
    }
  }

  it('renders real homepage with ThemePackSelector containing all 7 themes', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(IndexPage);
    expect(html).toBeDefined();
    expect(html).toContain('theme-pack-dropdown-container');
    for (const theme of themes) {
      expect(html).toContain(`data-theme-id="${theme.id}"`);
    }
    expect(html).toContain("window.addEventListener('theme-pack-change'");
    expect(html).toContain('updateThemePackUI');
    expect(html).toContain("window.addEventListener('wheel'");
    expect(html).toContain('Scroll');
  });

  it('renders BlogPostLayout across all 14 theme and mode combinations', async () => {
    const posts = await getCollection('blog');
    const mockPost = {
      id: 'standalone/sample-post',
      slug: 'sample-post',
      body: 'Welcome to Pomegranate content body',
      collection: 'blog' as const,
      data: {
        title: 'Sample Post',
        description: 'A sample post description',
        pubDate: new Date('2026-09-14'),
        tags: ['general'],
        draft: false,
      },
    };
    const targetPost =
      posts.find((p) => p.id.includes('welcome-to-glyph')) || posts[0] || (mockPost as any);
    expect(targetPost).toBeDefined();

    let headings: any[] = [];
    if (posts.length > 0 && targetPost !== mockPost) {
      const rendered = await render(targetPost);
      headings = rendered.headings || [];
    } else {
      headings = [{ depth: 2, slug: 'intro', text: 'Intro' }];
    }
    const container = await AstroContainer.create();

    for (const theme of themes) {
      for (const mode of modes) {
        const html = await container.renderToString(BlogPostLayout, {
          props: {
            post: targetPost,
            allPosts: posts.length > 0 ? posts : [targetPost],
            headings: headings || [],
            theme: theme.id,
            mode: mode,
          },
          slots: {
            default: '<p>Blog article body</p>',
          },
        });

        expect(html).toBeDefined();
        expect(html).toContain(targetPost!.data.title);
        expect(html).toContain(`data-theme="${theme.id}"`);
        expect(html).toContain(`data-mode="${mode}"`);
        expect(html).toContain(mode === 'light' ? 'class="light"' : 'class="dark"');
        expect(html).toContain('Blog article body');
      }
    }
  });

  describe('Mode-Aware Chrome Components Rendering', () => {
    it('renders Button with TUI bracketed and Standard rounded sub-templates with thick border', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(Button, {
        props: { variant: 'primary', shortcut: '^S' },
        slots: { default: 'Save' },
      });

      expect(html).toContain('chrome-tui-inline');
      expect(html).toContain('border-2');
      expect(html).toContain('chrome-std-inline');
      expect(html).toContain('Save');
      expect(html).toContain('^S');
    });

    it('renders Toggle with TUI [ Y ]/[ N ] and Standard sliding pill sub-templates with thick border', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(Toggle, {
        props: { label: 'Enable Feature', checked: true },
      });

      expect(html).toContain('chrome-tui-inline');
      expect(html).toContain('border-2');
      expect(html).toContain('[ Y ]');
      expect(html).toContain('[ N ]');
      expect(html).toContain('chrome-std-inline');
      expect(html).toContain('Enable Feature');
    });

    it('renders Checkbox and Radio controls', async () => {
      const container = await AstroContainer.create();
      const checkHtml = await container.renderToString(Checkbox, {
        props: { label: 'Multi select', checked: true },
      });
      expect(checkHtml).toContain('[x]');
      expect(checkHtml).toContain('[ ]');

      const radioHtml = await container.renderToString(Checkbox, {
        props: { label: 'Single select', radio: true, checked: true },
      });
      expect(radioHtml).toContain('(•)');
      expect(radioHtml).toContain('( )');
    });

    it('renders Panel with TUI titled-border and Standard rounded card sub-templates', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(Panel, {
        props: { title: 'Settings' },
        slots: { default: 'Panel Body' },
      });

      expect(html).toContain('chrome-tui-block');
      expect(html).toContain('chrome-panel-container');
      expect(html).toContain('┌─');
      expect(html).toContain('Settings');
      expect(html).toContain('─┐');
      expect(html).toContain('chrome-std-block');
      expect(html).toContain('Panel Body');
    });

    it('renders Panel with a single slot to prevent DOM duplication and input desync', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(Panel, {
        props: { title: 'Metadata' },
        slots: { default: '<div id="unique-child">Slot Payload</div>' },
      });

      const slotOccurrences = html.match(/id="unique-child"/g);
      expect(slotOccurrences).toHaveLength(1);
    });

    it('renders FileUploadTab with prefilled brand-related metadata values and unique inputs across themes', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(FileUploadTab);

      // Check that brand metadata inputs have default values
      expect(html).toContain('value="Welcome to Pomegranate Editor"');
      expect(html).toContain('value="welcome-to-pomegranate-editor.md"');
      const today = new Date().toISOString().split('T')[0];
      expect(html).toContain(`value="${today}"`);
      expect(html).toContain('Blogs/standalone/welcome-to-pomegranate-editor.md');

      // Ensure there are no duplicate input IDs in the DOM
      const titleMatches = html.match(/id="meta-title"/g);
      expect(titleMatches).toHaveLength(1);

      const filenameMatches = html.match(/id="meta-filename"/g);
      expect(filenameMatches).toHaveLength(1);

      const dateMatches = html.match(/id="meta-date"/g);
      expect(dateMatches).toHaveLength(1);
    });

    it('renders TabBar with TUI multiplexer and Standard pill tabs with thick border', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(TabBar, {
        props: {
          tabs: [
            { id: 'tab1', label: 'File Upload', active: true },
            { id: 'tab2', label: 'Settings', active: false },
          ],
        },
      });

      expect(html).toContain('chrome-tui-inline');
      expect(html).toContain('border-2');
      expect(html).toContain('[1');
      expect(html).toContain('File Upload');
      expect(html).toContain('chrome-std-inline');
    });

    it('renders Input with single input element and dual-mode responsive styling', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(Input, {
        props: { placeholder: 'Enter username...', prompt: '>' },
      });

      expect(html).toContain('chrome-input-container');
      expect(html).toContain('chrome-input-field');
      expect(html).toContain('chrome-tui-inline');
      expect(html).toContain('&gt;');
      expect(html).toContain('Enter username...');
      // Ensure only one input element is rendered
      const inputMatches = html.match(/<input\b/g);
      expect(inputMatches).toHaveLength(1);
    });

    it('renders LoadingIndicator with TUI blinking block cursor and Standard spinner', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(LoadingIndicator, {
        props: { text: 'Converting document' },
      });

      expect(html).toContain('chrome-tui-inline');
      expect(html).toContain('█');
      expect(html).toContain('chrome-std-inline');
      expect(html).toContain('animate-spin');
      expect(html).toContain('Converting document');
    });

    it('BaseLayout defaults to theme="pomegranate" and mode="dark" on first load', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(BaseLayout, {
        slots: { default: '<div>Default Layout</div>' },
      });

      expect(html).toContain('data-theme="pomegranate"');
      expect(html).toContain('data-mode="dark"');
      expect(html).toContain('class="dark"');
      expect(html).toContain(
        "localStorage.getItem('theme-pack') || localStorage.getItem('pomegranate_theme')"
      );
      expect(html).toContain("localStorage.setItem('theme-pack', savedThemePack)");
      expect(html).toContain("localStorage.setItem('pomegranate_theme', savedThemePack)");
    });

    it('verifies Subtle Ruby Glow and Animated Ruby Cursor specifications in theme-tokens.css', () => {
      const css = fs.readFileSync(
        path.resolve(process.cwd(), 'src/styles/theme-tokens.css'),
        'utf-8'
      );

      // 1. Subtle Ruby Glow rules (200ms transition and exact rgba(230, 57, 86, 0.25) shadow)
      expect(css).toContain('box-shadow: 0 0 12px rgba(230, 57, 86, 0.25)');
      expect(css).toContain('200ms ease');

      // 2. Animated Ruby Cursor (@keyframes ruby-cursor-blink and caret-color #E63956)
      expect(css).toContain('@keyframes ruby-cursor-blink');
      expect(css).toContain('caret-color: #E63956');
      expect(css).toContain('.terminal-cursor-blink');
      expect(css).toContain('.terminal-heading::after');
    });

    it('renders ThemeToggle with adaptive Sun and Moon icons for both dark and light modes', async () => {
      const container = await AstroContainer.create();
      const html = await container.renderToString(ThemeToggle);
      const toggleSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/ThemeToggle.astro'),
        'utf-8'
      );

      // Both icons are present in the DOM
      expect(html).toContain('id="theme-toggle-sun"');
      expect(html).toContain('id="theme-toggle-moon"');
      expect(html).toContain('id="theme-toggle"');

      // Mode-adaptive CSS rules in component styles
      expect(toggleSource).toContain(':global(html.dark) #theme-toggle-sun');
      expect(toggleSource).toContain(':global(html.dark) #theme-toggle-moon');
      expect(toggleSource).toContain(':global(html.light) #theme-toggle-sun');
      expect(toggleSource).toContain(':global(html.light) #theme-toggle-moon');

      // Script functions for reactive updates and synchronization
      expect(html).toContain('updateToggleState');
      expect(html).toContain('initTheme');
      expect(html).toContain('theme-change');
      expect(html).toContain('astro:after-swap');
      expect(html).toContain('astro:page-load');
    });
  });
});
