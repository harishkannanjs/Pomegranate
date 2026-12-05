import { describe, it, expect } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import fs from 'node:fs';
import path from 'node:path';
import FileUploadTab from '../src/components/dashboard/FileUploadTab.astro';

describe('FileUploadTab Restructure & Live Site Preview Suite', () => {
  it('removes the bottom split-editor-container from the main page and hosts the editor inside the preview modal', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(FileUploadTab);

    // 1. Ensure the old split-editor-container does not exist
    expect(html).not.toContain('class="split-editor-container');
    expect(html).not.toContain('pomegranate upload --split-editor');

    // 2. Ensure top command toolbar has clean command prompt and Preview blog site button
    expect(html).toContain('pomegranate upload');
    expect(html).toContain('data-action="preview-blog-site"');
    expect(html).toContain('Preview blog site');

    // 3. Ensure the live preview modal contains two-step workflow controls:
    // Step 1: Edit Blog, Preview Blog, Split, Next >, close symbol ✕
    // Step 2: < Back, Save post
    expect(html).toContain('id="modal-btn-edit-blog"');
    expect(html).toContain('data-action="modal-view-edit"');
    expect(html).toContain('Edit Blog');

    expect(html).toContain('id="modal-btn-preview-blog"');
    expect(html).toContain('data-action="modal-view-preview"');
    expect(html).toContain('Preview Blog');

    expect(html).toContain('id="modal-btn-split"');
    expect(html).toContain('data-action="modal-toggle-split"');
    expect(html).toContain('id="modal-split-label"');

    expect(html).toContain('id="modal-btn-next-step"');
    expect(html).toContain('data-action="modal-go-metadata"');
    expect(html).toContain('Next');

    expect(html).toContain('id="modal-btn-back-editor"');
    expect(html).toContain('data-action="modal-back-preview"');
    expect(html).toContain('Back');

    expect(html).toContain('id="modal-btn-save-blog"');
    expect(html).toContain('data-action="save-from-preview"');
    expect(html).toContain('Save post');

    expect(html).toContain('data-action="close-preview-modal"');
    expect(html).toContain('✕');

    // 4. Ensure Article Metadata appears as dedicated Step 2 modal screen with HUD corner framing
    expect(html).toContain('id="modal-metadata-screen"');
    expect(html).toContain('ARTICLE METADATA_');
    expect(html).toContain('id="meta-title"');
    expect(html).toContain('id="meta-filename"');
    expect(html).toContain('id="meta-tags"');
    expect(html).toContain('id="meta-date"');
    expect(html).toContain('id="meta-desc"');
    expect(html).toContain('id="meta-draft"');
    expect(html).toContain('id="track-standalone-btn"');
    expect(html).toContain('id="track-series-btn"');
    expect(html).toContain('id="target-path-display"');

    // 4. Ensure the modal editor pane contains Raw Markdown & Frontmatter with Live Sync
    expect(html).toContain('id="modal-editor-pane"');
    expect(html).toContain('Raw Markdown &amp; Frontmatter');
    expect(html).toContain('Live Sync');
    expect(html).toContain('id="raw-markdown-input"');
    expect(html).toContain('id="editor-stats"');

    // 5. Ensure the modal preview pane contains Rendered HTML Preview & Real Layout
    expect(html).toContain('id="modal-preview-pane"');
    expect(html).toContain('Rendered HTML Preview');
    expect(html).toContain('id="preview-modal-title"');
    expect(html).toContain('id="preview-modal-body"');
    expect(html).toContain('id="rendered-markdown-output"');
  });

  it('verifies script and style source contains upload glow trigger, tab switch listener, and split toggle mechanics', () => {
    const fileSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/dashboard/FileUploadTab.astro'),
      'utf-8'
    );

    // Glow CSS definitions
    expect(fileSource).toContain('.preview-btn-glow');
    expect(fileSource).toContain('preview-button-pulse');
    expect(fileSource).toContain('var(--read-accent)');

    // Glow handlers
    expect(fileSource).toContain('highlightPreviewButton()');
    expect(fileSource).toContain('removePreviewGlow()');
    expect(fileSource).toContain(
      "window.addEventListener('pomegranate:tab-switched', removePreviewGlow)"
    );
    expect(fileSource).toContain("window.addEventListener('pagehide', removePreviewGlow)");

    // Modal layout switcher supporting single section view and split mode
    expect(fileSource).toContain('function renderModalLayout()');
    expect(fileSource).toContain("action === 'modal-view-edit'");
    expect(fileSource).toContain("action === 'modal-view-preview'");
    expect(fileSource).toContain("action === 'modal-toggle-split'");
    expect(fileSource).toContain("action === 'close-preview-modal'");

    // Live sync mechanism & two-step modal workflow
    expect(fileSource).toContain('function syncPreviewData()');
    expect(fileSource).toContain('function updateLivePreview()');
    expect(fileSource).toContain('function parseFrontmatterAndBody(');
    expect(fileSource).toContain('function ensureFrontmatter(');
    expect(fileSource).toContain('function ensureFrontmatterInEditor()');
    expect(fileSource).toContain('function switchToEditorMode()');
    expect(fileSource).toContain('function switchToPreviewMode()');
    expect(fileSource).toContain('function toggleSplitMode()');
    expect(fileSource).toContain('function switchToMetadataStep()');
    expect(fileSource).toContain('function switchBackToPreviewStep()');
    expect(fileSource).toContain('function syncEditorToMetadataInputs()');
    expect(fileSource).toContain("action === 'modal-go-metadata'");
    expect(fileSource).toContain("action === 'modal-back-preview'");
  });

  it('ensures initial draft, draggable splitter, synchronized scroll, and draft status badge are implemented', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(FileUploadTab);

    // Draggable Split Divider in DOM
    expect(html).toContain('id="modal-split-divider"');
    expect(html).toContain('cursor-col-resize');
    expect(html).toContain('role="separator"');

    // Synchronized scroll container & indicator in DOM
    expect(html).toContain('id="preview-scroll-container"');
    expect(html).toContain('id="editor-scroll-sync-indicator"');
    expect(html).toContain('Scroll Sync');

    // Draft Status badge in DOM
    expect(html).toContain('id="preview-modal-draft-badge"');
    expect(html).toContain('id="preview-modal-title-text"');
    expect(html).toContain('[DRAFT]');

    const fileSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/dashboard/FileUploadTab.astro'),
      'utf-8'
    );

    // Initial draft has YAML frontmatter
    expect(fileSource).toContain('title: "Welcome to Pomegranate Editor"');
    expect(fileSource).toContain(
      'description: "A distraction-free terminal-grade writing environment."'
    );
    expect(fileSource).toContain('pubDate:');
    expect(fileSource).toContain('tags:');

    // Proportional scroll lock synchronization
    expect(fileSource).toContain('function handleEditorScroll()');
    expect(fileSource).toContain('function handlePreviewScroll()');
    expect(fileSource).toContain('isSyncingScrollEditor');
    expect(fileSource).toContain('isSyncingScrollPreview');

    // Drag-to-resize divider logic
    expect(fileSource).toContain('function applySplitRatio(');
    expect(fileSource).toContain('function onDividerPointerDown(');
    expect(fileSource).toContain('splitRatioPercent');
  });

  it('verifies persistent split ratio in localStorage, line-number gutter, and frontmatter validation warnings', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(FileUploadTab);

    // 1. Line-Number Gutter Elements in DOM
    expect(html).toContain('id="editor-gutter-container"');
    expect(html).toContain('id="editor-line-gutter"');
    expect(html).toContain('id="editor-line-numbers"');
    expect(html).toContain('id="editor-line-measurer"');

    // 2. Frontmatter Validation Warning Badge in Editor Toolbar DOM
    expect(html).toContain('id="editor-fm-warning-badge"');
    expect(html).toContain('id="editor-fm-warning-text"');
    expect(html).toContain('role="alert"');

    const fileSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/dashboard/FileUploadTab.astro'),
      'utf-8'
    );

    // 3. Persistent Split Ratio in localStorage
    expect(fileSource).toContain("STORAGE_KEY_SPLIT_RATIO = 'pomegranate:editor-split-ratio'");
    expect(fileSource).toContain('function getStoredSplitRatio()');
    expect(fileSource).toContain('localStorage.setItem(STORAGE_KEY_SPLIT_RATIO');

    // 4. Line Number Gutter logic & scroll lock
    expect(fileSource).toContain('function updateLineNumbers()');
    expect(fileSource).toContain('editorLineGutter.scrollTop = rawInput.scrollTop');

    // 5. Frontmatter Validation Logic
    expect(fileSource).toContain('function validateFrontmatter(');
    expect(fileSource).toContain('function checkFrontmatterWarnings()');
    expect(fileSource).toContain("Missing required frontmatter key: 'title'");
    expect(fileSource).toContain("Missing required frontmatter key: 'pubDate'");
  });

  it('removes goal/kicks readout below football pitch, shows temporary controls preview, and wires direct controls', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(FileUploadTab);

    // Goal/kicks statistics bar below animation is removed
    expect(html).not.toContain('id="football-readout"');
    expect(html).not.toContain('id="football-goals"');
    expect(html).not.toContain('id="football-kicks"');
    expect(html).not.toContain('id="football-state"');

    // Temporary controls preview includes Navigation, Shooting, and Skills
    expect(html).toContain('id="football-controls-preview"');
    expect(html).toContain('Controls Preview');
    expect(html).toContain('Navigation');
    expect(html).toContain('Shooting');
    expect(html).toContain('Skills');
    expect(html).toContain('Rainbow / Bicycle / Flip');
    expect(html).toContain('Step-over');
    expect(html).toContain('Roulette');
    expect(html).toContain('Cruyff');

    const fileSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/dashboard/FileUploadTab.astro'),
      'utf-8'
    );
    expect(fileSource).toContain('CONTROLS_PREVIEW_DURATION_MS = 8000');
    expect(fileSource).toContain('showControlsPreview()');
    expect(fileSource).toContain("tabId === 'file-upload'");
    expect(fileSource).toContain('focusUploadDropzoneIfSafe()');

    const gameSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/dashboard/football-game.ts'),
      'utf-8'
    );
    expect(gameSource).toContain("window.addEventListener('keydown', onKeyDown)");
    expect(gameSource).toContain("window.addEventListener('keyup', onKeyUp)");
    expect(gameSource).toContain('function isPitchActive()');
    expect(gameSource).toContain('function shouldHandleKeyDown(');
  });
});
