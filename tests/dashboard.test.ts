import fs from 'node:fs';
import path from 'node:path';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, it, expect } from 'vitest';
import SettingsPage from '../src/dashboard/settings.astro';
import FileUploadTab from '../src/components/dashboard/FileUploadTab.astro';
import SettingsTab from '../src/components/dashboard/SettingsTab.astro';
import Header from '../src/components/Header.astro';
import { siteConfig } from '../src/site.config';

describe('Phase 4: Dashboard Restructure Tests', () => {
  it('renders settings.astro dashboard with two primary tabs and mode-aware TabBar', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(SettingsPage);
    expect(result).toBeDefined();
    // Header brand and title
    expect(result).toContain('Settings');
    expect(result).toContain('DEV // LOCALHOST');

    // Tab navigation buttons: only Settings and File Upload
    expect(result).toContain('Settings');
    expect(result).toContain('File Upload');
    expect(result).not.toContain('Public Profile View');

    // Tab content panel containers
    expect(result).toContain('id="tab-content-settings"');
    expect(result).toContain('id="tab-content-file-upload"');
    expect(result).not.toContain('id="tab-content-public-profile"');

    // Public Profile feed and filters removed
    expect(result).not.toContain('id="article-status-filter"');
  });

  it('renders FileUploadTab with split editor, dropzone, and action CTAs', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(FileUploadTab);

    // Dropzone and conversion seam indicators
    expect(result).toContain('id="file-dropzone"');
    expect(result).toContain('Direct pass-through for');
    expect(result).toContain('Phase 5 conversion seam');

    // Action CTAs
    expect(result).toContain('New Draft');
    expect(result).toContain('Open file');
    expect(result).toContain('Preview blog site');
    expect(result).toContain('Save post');
    expect(result).toContain('Push to github');

    // Split editor panels
    expect(result).toContain('id="raw-markdown-input"');
    expect(result).toContain('id="rendered-markdown-output"');
    expect(result).toContain('Raw Markdown &amp; Frontmatter');
    expect(result).toContain('Rendered HTML Preview');

    // Rich Floating Toast Notification
    expect(result).toContain('id="upload-toast-notification"');
    expect(result).toContain('Post saved • Audio generated (64kbps mono) • Live synchronized');
    expect(result).toContain('id="upload-toast-view-link"');
    expect(result).toContain('id="upload-toast-dismiss-btn"');

    // Visual Progress & Status Banner with blog link above upload box
    expect(result).toContain('id="upload-alert-banner"');
    expect(result).toContain('id="upload-progress-container"');
    expect(result).toContain('id="upload-progress-bar"');
    expect(result).toContain('id="upload-progress-percent"');
    expect(result).toContain('id="upload-progress-step"');
    expect(result).toContain('id="upload-progress-elapsed"');
    expect(result).toContain('id="upload-success-link-box"');
    expect(result).toContain('id="upload-success-blog-link"');
    expect(result).toContain('id="upload-success-countdown"');
    expect(result).toContain('Published blog link:');

    // Modals
    expect(result).toContain('id="live-preview-modal"');
    expect(result).toContain('id="git-push-modal"');
  });

  it('renders SettingsTab with all 6 required sections and all 8 active feature toggles', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(SettingsTab);

    // 1. Appearance section
    expect(result).toContain('Appearance &amp; Theming');
    expect(result).toContain('Active Theme Picker');
    expect(result).toContain('data-theme-id="pomegranate"');
    expect(result).toContain('data-theme-id="catppuccin"');
    expect(result).toContain('theme-active-badge');
    expect(result).toContain('theme-check-icon');
    expect(result).toContain('theme-active-footer');

    // 2. Features toggles
    expect(result).toContain('Reader Features');
    expect(result).toContain('data-feature-key="audioReader"');
    expect(result).toContain('data-feature-key="readerMode"');
    expect(result).toContain('data-feature-key="textMagnifier"');
    expect(result).toContain('data-feature-key="copyLink"');
    expect(result).toContain('data-feature-key="copyMarkdown"');
    expect(result).toContain('data-feature-key="tableOfContents"');
    expect(result).toContain('data-feature-key="readingProgressBar"');
    expect(result).toContain('data-feature-key="relatedPosts"');
    // Destroy Blog (Sprite Fusion)
    expect(result).toContain('data-feature-key="destroyBlog"');
    expect(result).toContain('Destroy This Blog');

    // 3. Post Management section
    expect(result).toContain('Post Management');
    expect(result).toContain('id="posts-list-standalone"');
    expect(result).toContain('id="posts-list-series"');

    // 4. Deploy section & GitHub Account
    expect(result).toContain('Publish &amp; Deploy');
    expect(result).toContain('Save &amp; Push to GitHub');
    expect(result).toContain('Latest Changes &amp; History');
    expect(result).toContain('Hosting &amp; Live Sites');
    expect(result).toContain('GitHub Pages');
    expect(result).toContain('Vercel');
    expect(result).toContain('Netlify');
    expect(result).toContain('Cloudflare Pages');
    expect(result).toContain('GitHub Account (Localhost)');

    // 5. Privacy section
    expect(result).toContain('Privacy &amp; Data Storage');
    expect(result).toContain('Visitor Data Explainer');
    expect(result).not.toContain('Built-in Analytics');
    expect(result).not.toContain('privacy-analytics');
    expect(result).not.toContain('data-privacy-key="analytics"');
    expect(result).toContain('data-privacy-key="footerNote"');

    // 6. Advanced section & deduplicated single homes
    expect(result).toContain('Advanced Operations');
    expect(result).toContain('More publishing tools');
    expect(result).toContain('Export Site as ZIP');
    expect(result).toContain('Undo last push (Git Revert)');
    expect(result).not.toContain('id="raw-config-editor"');
    expect(result).not.toContain('data-setting-item="advanced-raw-config"');
    expect(result).not.toContain('data-action="jump-to-raw-config"');
    expect(result).toContain('data-action="disconnect-github"');
    expect(result).toContain('Disconnect GitHub');
    // Each <Button> renders 1 TUI + 1 Standard sub-template (length 2 == single control)
    expect(result.match(/data-action="export-site-zip"/g) || []).toHaveLength(2);
    expect(result.match(/data-action="undo-last-change"/g) || []).toHaveLength(2);
    expect(result).not.toContain('id="deploy-advanced-details"');
  });

  it('exposes features and privacy configurations in siteConfig', () => {
    expect(siteConfig.features).toBeDefined();
    expect(siteConfig.features?.audioReader).toBe(true);
    expect(siteConfig.features?.readerMode).toBe(true);
    expect(siteConfig.features?.textMagnifier).toBe(true);
    expect(siteConfig.features?.copyLink).toBe(true);
    expect(siteConfig.features?.copyMarkdown).toBe(true);
    expect(siteConfig.features?.tableOfContents).toBe(true);
    expect(siteConfig.features?.readingProgressBar).toBe(true);
    expect(siteConfig.features?.relatedPosts).toBe(true);
    expect(siteConfig.features?.highlighter).toBe(true);

    expect(siteConfig.privacy).toBeDefined();
    expect((siteConfig.privacy as Record<string, unknown>)?.analytics).toBeUndefined();
    expect(siteConfig.privacy?.footerNote).toBe(true);
  });

  it('verifies all interactive buttons in SettingsTab have active actions and zero event suppression blockers', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(SettingsTab);

    // Critical: Post Management buttons must not be choked by stopPropagation
    expect(result).not.toContain('stopPropagation');

    // Floating Action Dock replaces individual section save buttons
    expect(result).toContain('id="settings-floating-dock"');
    expect(result).toContain('id="dock-save-btn"');
    expect(result).toContain('id="dock-discard-btn"');

    // Appearance & Theming
    expect(result).toContain('data-action="rerun-wizard"');
    expect(result).toContain('data-action="reset-appearance"');

    // Post Management
    expect(result).toContain('data-action="refresh-posts-list"');
    expect(result).toContain('post-subtab-standalone');
    expect(result).toContain('post-subtab-series');

    // Multi-Target Deploy CTAs
    expect(result).toContain('data-action="enable-pages"');
    expect(result).toContain('data-action="deploy-vercel"');
    expect(result).toContain('data-action="deploy-netlify"');
    expect(result).toContain('data-action="deploy-cloudflare"');

    // Advanced & Key tools
    expect(result).toContain('data-action="export-site-zip"');
    expect(result).toContain('data-action="undo-last-change"');
    expect(result).not.toContain('data-action="save-groq-key"');
    expect(result).not.toContain('data-action="toggle-groq-key-visibility"');
    expect(result).not.toContain('data-action="clear-groq-key"');
    expect(result).not.toContain('data-action="save-raw-config"');

    // GitHub Connection
    expect(result).toContain('data-action="open-device-flow"');
    expect(result).toContain('data-action="disconnect-github"');
    expect(result).toContain('data-action="copy-device-code"');
    expect(result).toContain('data-action="open-device-url"');
    expect(result).toContain('data-action="close-device-flow-modal"');
  });

  it('differentiates local post saving and GitHub push modal workflow', () => {
    const fileUploadSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/dashboard/FileUploadTab.astro'),
      'utf-8'
    );

    // 1. All 5 top command options exist
    expect(fileUploadSource).toContain('data-action="new-draft"');
    expect(fileUploadSource).toContain('data-action="open-file"');
    expect(fileUploadSource).toContain('data-action="preview-blog-site"');
    expect(fileUploadSource).toContain('data-action="save-post"');
    expect(fileUploadSource).toContain('data-action="open-git-push-modal"');

    // 2. Save post flow changes code locally and triggers rich floating toast
    expect(fileUploadSource).toContain('showUploadToast');
    expect(fileUploadSource).toContain(
      'Post saved • Audio generated (64kbps mono) • Live synchronized'
    );
    // 3. Save post does not automatically open the git push modal
    const savePostHandlerBlock = fileUploadSource.slice(
      fileUploadSource.indexOf("action === 'save-post'"),
      fileUploadSource.indexOf("action === 'open-git-push-modal'")
    );
    expect(savePostHandlerBlock).not.toContain("gitPushModal.classList.remove('hidden')");

    // 4. Push to GitHub triggers modal asking for branch and related git configs
    const gitPushHandlerBlock = fileUploadSource.slice(
      fileUploadSource.indexOf("action === 'open-git-push-modal'"),
      fileUploadSource.indexOf("action === 'close-git-push-modal'")
    );
    expect(gitPushHandlerBlock).toContain("gitPushModal.classList.remove('hidden')");
    expect(gitPushHandlerBlock).toContain('git-target-branch-select');
    expect(gitPushHandlerBlock).toContain('git-commit-msg-inp');
  });

  it('renders modern Move post to Trash confirmation modal', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(SettingsTab);

    // Modern Trash confirmation modal elements
    expect(result).toContain('id="delete-terminal-modal"');
    expect(result).toContain('Move post to Trash?');
    expect(result).toContain('id="delete-modal-confirm-btn"');
    expect(result).toContain('id="delete-modal-decline-btn"');
    expect(result).toContain('Move to Trash');
    expect(result).toContain('Cancel');

    // SettingsTab script keeps Escape handling and avoids native window.confirm
    const settingsSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/dashboard/SettingsTab.astro'),
      'utf-8'
    );
    expect(settingsSource).not.toContain('if (!confirm(`Are you sure you want to delete');
  });

  it('renders Header without home/dashboard/rss navlinks and with settings gear icon', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(Header, { props: { isDev: true } });

    // 1. home, dashboard, rss navlinks are removed from right of ascii logo
    expect(result).not.toContain('<nav');
    expect(result).not.toContain('>home</a>');
    expect(result).not.toContain('>rss</a>');

    // 2. Profile logo at rightest end is replaced with settings gear icon
    expect(result).not.toContain('data-header-avatar');
    expect(result).toContain('id="header-settings-link"');
    expect(result).toContain('header-settings-btn');
    expect(result).toContain('<svg');

    // 3. Header styling supports Pomegranate TUI and Standard themes
    const headerSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/Header.astro'),
      'utf-8'
    );
    expect(headerSource).toContain('html[data-theme="pomegranate"] .header-settings-btn');
    expect(headerSource).toContain('border-radius: 0');
  });

  it('ensures author profile updates are persisted and live-reflected everywhere', () => {
    const settingsSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/dashboard/SettingsTab.astro'),
      'utf-8'
    );
    const baseLayoutSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/layouts/BaseLayout.astro'),
      'utf-8'
    );
    const statusBarSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/patterns/StatusBar.astro'),
      'utf-8'
    );

    // SettingsTab saves and dispatches profile-updated event
    expect(settingsSource).toContain("localStorage.setItem('pomegranate_profile'");
    expect(settingsSource).toContain(
      "window.dispatchEvent(new CustomEvent('pomegranate:profile-updated'"
    );
    expect(settingsSource).toContain('document.querySelectorAll(\'[data-status-key="AUTHOR"]\')');

    // BaseLayout has global sync handler listening for storage and custom events
    expect(baseLayoutSource).toContain('syncProfileEverywhere');
    expect(baseLayoutSource).toContain("window.addEventListener('pomegranate:profile-updated'");
    expect(baseLayoutSource).toContain("document.querySelectorAll('[data-profile-author]')");
    expect(baseLayoutSource).toContain('document.querySelectorAll(\'[data-status-key="AUTHOR"]\')');

    // StatusBar exposes data-status-key for live reflection
    expect(statusBarSource).toContain('data-status-key={p.key}');
  });

  it('prevents unwanted page reloads on avatar upload and blog saves while preserving typed author input', () => {
    const astroConfigSource = fs.readFileSync(
      path.resolve(process.cwd(), 'astro.config.mjs'),
      'utf-8'
    );
    const settingsSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/dashboard/SettingsTab.astro'),
      'utf-8'
    );

    // 1. astro.config.mjs must NOT touch site.config.ts with utimesSync
    expect(astroConfigSource).not.toContain('utimesSync');

    // 2. vite.server.watch.ignored must ignore public, Blogs, blogs, and profile.json
    expect(astroConfigSource).toContain("'**/profile.json'");
    expect(astroConfigSource).toContain("'**/public/**'");
    expect(astroConfigSource).toContain("'**/Blogs/**'");
    expect(astroConfigSource).toContain("normalized.includes('/public/')");

    // 3. SettingsTab must defensively snapshot active author input fields into localStorage
    expect(settingsSource).toContain('const authorInputIds = [');
    expect(settingsSource).toContain("'prof-author-name'");
    expect(settingsSource).toContain('handleAvatarUpload');
    expect(settingsSource).toContain('if (nameInp && nameInp.value) p.author = nameInp.value;');
  });

  it('guarantees /api/upload-blog does not reference undeclared audioMeta and guards against ERR_HTTP_HEADERS_SENT', () => {
    const astroConfigSource = fs.readFileSync(
      path.resolve(process.cwd(), 'astro.config.mjs'),
      'utf-8'
    );

    // audioMeta was removed when neural TTS moved to on-device; ensure no dangling references remain
    expect(astroConfigSource).not.toContain('audioMeta');

    // Ensure /api/upload-blog checks headersSent before writeHead on error
    const uploadApiMatch = astroConfigSource.match(
      /registerApi\('\/api\/upload-blog'[\s\S]*?registerApi\('/
    );
    expect(uploadApiMatch).not.toBeNull();
    const uploadApiCode = uploadApiMatch![0];
    expect(uploadApiCode).toContain('!res.headersSent');
    expect(uploadApiCode).not.toContain('audioMeta');
  });
});
