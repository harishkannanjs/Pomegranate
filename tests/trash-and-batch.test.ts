import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import {
  moveToTrash,
  restoreFromTrash,
  listTrash,
  purgeExpiredTrash,
  deletePermanently,
  emptyAllTrash,
  readTrashContent,
} from '../src/lib/trash';
import { applyTagsToMarkdown } from '../src/lib/batch';
import SettingsTab from '../src/components/dashboard/SettingsTab.astro';

describe('Trash / Soft-Delete Buffer System Tests', () => {
  const testDir = path.resolve(process.cwd(), 'Blogs', 'standalone');
  const testFileName = 'test-soft-delete-sample.md';
  const testRelPath = `Blogs/standalone/${testFileName}`;
  const testAbsPath = path.resolve(process.cwd(), testRelPath);

  beforeEach(() => {
    fs.mkdirSync(testDir, { recursive: true });
    fs.writeFileSync(
      testAbsPath,
      '---\ntitle: Sample Article\ndescription: A test sample.\ntags: [test, sample]\n---\n\nSample content for testing soft delete.',
      'utf-8'
    );
  });

  afterEach(() => {
    if (fs.existsSync(testAbsPath)) {
      try {
        fs.unlinkSync(testAbsPath);
      } catch {}
    }
  });

  it('moves an article to .trash/ buffer and records 7-day expiration metadata', async () => {
    expect(fs.existsSync(testAbsPath)).toBe(true);

    const entry = await moveToTrash(testRelPath, {
      title: 'Sample Article',
      audioFiles: ['public/audio/standalone/test-soft-delete-sample.mp3'],
      manifestEntry: { hash: 'abc1234', duration: 12.5 },
    });

    expect(entry).toBeDefined();
    expect(entry.id).toBeDefined();
    expect(entry.originalRelPath).toBe(testRelPath);
    expect(entry.title).toBe('Sample Article');

    // 7 days expiration calculation check
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    expect(entry.expiresAt - entry.trashedAt).toBeGreaterThanOrEqual(sevenDaysMs - 2000);
    expect(entry.expiresAt - entry.trashedAt).toBeLessThanOrEqual(sevenDaysMs + 2000);

    // Original file must be removed from Blogs/
    expect(fs.existsSync(testAbsPath)).toBe(false);

    // Trashed copy must exist inside .trash/
    const trashedFilePath = path.resolve(process.cwd(), '.trash', 'files', entry.storedFileName);
    expect(fs.existsSync(trashedFilePath)).toBe(true);

    // Trash list should include the item
    const allTrash = await listTrash();
    expect(allTrash.some((t) => t.id === entry.id)).toBe(true);
  });

  it('restores a soft-deleted article back to its original location upon undo', async () => {
    const entry = await moveToTrash(testRelPath, { title: 'Sample Article' });
    expect(fs.existsSync(testAbsPath)).toBe(false);

    const restoreResult = await restoreFromTrash(entry.id);
    expect(restoreResult.success).toBe(true);
    expect(restoreResult.restoredPath).toBe(testRelPath);

    // File is restored on disk with identical content
    expect(fs.existsSync(testAbsPath)).toBe(true);
    const content = fs.readFileSync(testAbsPath, 'utf-8');
    expect(content).toContain('Sample Article');
    expect(content).toContain('Sample content for testing soft delete.');

    // Removed from active trash registry
    const remaining = await listTrash();
    expect(remaining.some((t) => t.id === entry.id)).toBe(false);
  });

  it('purges items older than 7 days from trash buffer', async () => {
    const entry = await moveToTrash(testRelPath, { title: 'Sample Expired Article' });

    // Manually force expiration in metadata to simulate >7 days passing
    const metaPath = path.resolve(process.cwd(), '.trash', 'metadata.json');
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
    meta[entry.id].expiresAt = Date.now() - 10000; // expired 10 seconds ago
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf-8');

    const purgedCount = await purgeExpiredTrash();
    expect(purgedCount).toBeGreaterThanOrEqual(1);

    const activeTrash = await listTrash();
    expect(activeTrash.some((t) => t.id === entry.id)).toBe(false);
  });

  it('permanently removes an individual trash entry from buffer with deletePermanently', async () => {
    const entry = await moveToTrash(testRelPath, { title: 'Sample Article To Purge' });
    const trashedFilePath = path.resolve(process.cwd(), '.trash', 'files', entry.storedFileName);
    expect(fs.existsSync(trashedFilePath)).toBe(true);

    const success = await deletePermanently(entry.id);
    expect(success).toBe(true);
    expect(fs.existsSync(trashedFilePath)).toBe(false);

    const remaining = await listTrash();
    expect(remaining.some((t) => t.id === entry.id)).toBe(false);
  });

  it('empties all items from trash buffer with emptyAllTrash', async () => {
    await moveToTrash(testRelPath, { title: 'Item 1' });
    const allTrash = await listTrash();
    expect(allTrash.length).toBeGreaterThanOrEqual(1);

    const emptiedCount = await emptyAllTrash();
    expect(emptiedCount).toBeGreaterThanOrEqual(1);

    const afterEmpty = await listTrash();
    expect(afterEmpty.length).toBe(0);
  });

  it('renders Trash Management section under post management in SettingsTab', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SettingsTab);

    // Section header & panel presence
    expect(html).toContain('Trash Bin &amp; Soft-Deletion Recovery (.trash/)');
    expect(html).toContain('id="trash-items-list"');
    expect(html).toContain('id="trash-count-badge"');
    expect(html).toContain('id="refresh-trash-btn"');
    expect(html).toContain('id="empty-trash-btn"');
  });

  it('reads archived Markdown content and metadata for preview via readTrashContent', async () => {
    const entry = await moveToTrash(testRelPath, { title: 'Sample Article for Preview' });
    const previewData = await readTrashContent(entry.id);

    expect(previewData).toBeDefined();
    expect(previewData?.id).toBe(entry.id);
    expect(previewData?.entry.title).toBe('Sample Article for Preview');
    expect(previewData?.content).toContain('Sample content for testing soft delete.');
    expect(previewData?.content).toContain('title: Sample Article');

    // Clean up
    await deletePermanently(entry.id);
  });

  it('returns null when readTrashContent is called with a non-existent trash ID', async () => {
    const nonExistent = await readTrashContent('trash_non_existent_id_9999');
    expect(nonExistent).toBeNull();
  });

  it('renders Trash Article Preview Modal in SettingsTab', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SettingsTab);

    expect(html).toContain('id="trash-preview-modal"');
    expect(html).toContain('id="trash-preview-title"');
    expect(html).toContain('id="trash-preview-path"');
    expect(html).toContain('id="trash-preview-stats"');
    expect(html).toContain('id="trash-preview-expires"');
    expect(html).toContain('id="trash-preview-rendered-body"');
    expect(html).toContain('id="trash-preview-raw-body"');
    expect(html).toContain('id="trash-tab-rendered-btn"');
    expect(html).toContain('id="trash-tab-raw-btn"');
    expect(html).toContain('id="trash-modal-restore-btn"');
    expect(html).toContain('id="trash-modal-purge-btn"');
    expect(html).toContain('id="close-trash-preview-btn"');
  });
});

describe('Batch Article Tagging Logic Tests', () => {
  it('appends new tags without duplicates to YAML frontmatter', () => {
    const raw = `---
title: Batch Tagging Example
tags: [systems, linux]
---

Article body here.`;

    const updated = applyTagsToMarkdown(raw, ['performance', 'systems', 'kernel']);
    expect(updated).toContain('title: Batch Tagging Example');
    expect(updated).toContain('systems');
    expect(updated).toContain('linux');
    expect(updated).toContain('performance');
    expect(updated).toContain('kernel');

    // Make sure 'systems' is not duplicated twice
    const matches = updated.match(/systems/g);
    expect(matches?.length).toBe(1);
  });

  it('creates tags array when article frontmatter had no tags', () => {
    const raw = `---
title: Untagged Article
description: No tags initially.
---

Body.`;

    const updated = applyTagsToMarkdown(raw, ['frontend', 'astro']);
    expect(updated).toContain('frontend');
    expect(updated).toContain('astro');
  });
});
