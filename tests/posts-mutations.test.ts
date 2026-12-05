import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import {
  createPost,
  updatePost,
  renamePost,
  deletePost,
  restorePost,
  reorderSeries,
  parsePostFile,
  getRedirects,
} from '../src/lib/posts';

describe('Posts Mutation Service', () => {
  const testStandaloneRel = 'Blogs/standalone/temp-test-mutation-article.md';
  const testStandaloneAbs = path.resolve(process.cwd(), testStandaloneRel);

  afterEach(() => {
    if (fs.existsSync(testStandaloneAbs)) {
      try {
        fs.unlinkSync(testStandaloneAbs);
      } catch {}
    }
  });

  it('creates a standalone post atomically with validated frontmatter', async () => {
    const res = await createPost({
      track: 'standalone',
      filename: 'temp-test-mutation-article.md',
      title: 'Temp Mutation Test Article',
      description: 'A test article for mutation verification',
      content: '# Temp Article\n\nTesting the mutation service.',
      tags: ['test', 'mutations'],
      draft: false,
    });

    expect(res.success).toBe(true);
    expect(res.filePath).toBe(testStandaloneRel);
    expect(fs.existsSync(testStandaloneAbs)).toBe(true);

    const record = parsePostFile(testStandaloneAbs);
    expect(record.title).toBe('Temp Mutation Test Article');
    expect(record.draft).toBe(false);
    expect(record.tags).toContain('test');
    expect(record.status).toBe('ok');
  });

  it('rejects duplicate post creation with clean error message', async () => {
    await createPost({
      track: 'standalone',
      filename: 'temp-test-mutation-article.md',
      title: 'First Creation',
      content: 'Hello world',
    });

    const duplicate = await createPost({
      track: 'standalone',
      filename: 'temp-test-mutation-article.md',
      title: 'Second Creation',
      content: 'Hello world 2',
    });

    expect(duplicate.success).toBe(false);
    expect(duplicate.error).toContain('already exists');
  });

  it('updates an existing post and stamps updatedDate when content changes', async () => {
    await createPost({
      track: 'standalone',
      filename: 'temp-test-mutation-article.md',
      title: 'Initial Title',
      content: 'Initial body',
    });

    const initialRecord = parsePostFile(testStandaloneAbs);
    expect(initialRecord.updatedDate).toBeUndefined();

    const updateRes = await updatePost({
      relPath: testStandaloneRel,
      title: 'Updated Title',
      content: 'Updated body content with new information.',
    });

    expect(updateRes.success).toBe(true);

    const updatedRecord = parsePostFile(testStandaloneAbs);
    expect(updatedRecord.title).toBe('Updated Title');
    expect(updatedRecord.updatedDate).toBeInstanceOf(Date);
  });

  it('detects external file modification conflict via expectedMtime', async () => {
    await createPost({
      track: 'standalone',
      filename: 'temp-test-mutation-article.md',
      title: 'Conflict Test',
      content: 'Initial content',
    });

    const stat = fs.statSync(testStandaloneAbs);
    const staleMtime = stat.mtimeMs - 5000; // 5 seconds in the past

    const conflictRes = await updatePost({
      relPath: testStandaloneRel,
      title: 'Conflicting Edit',
      expectedMtime: staleMtime,
    });

    expect(conflictRes.success).toBe(false);
    expect(conflictRes.error).toContain('Conflict');
  });

  it('deletes post to trash, allows undo, and cleans up properly', async () => {
    await createPost({
      track: 'standalone',
      filename: 'temp-test-mutation-article.md',
      title: 'To Be Trashed',
      content: 'Temporary content',
    });

    expect(fs.existsSync(testStandaloneAbs)).toBe(true);

    const delRes = await deletePost(testStandaloneRel);
    expect(delRes.success).toBe(true);
    expect(delRes.trashId).toBeTruthy();
    expect(fs.existsSync(testStandaloneAbs)).toBe(false);

    // Restore via undo token
    const restoreRes = await restorePost(delRes.trashId!);
    expect(restoreRes.success).toBe(true);
    expect(fs.existsSync(testStandaloneAbs)).toBe(true);
  });

  it('renames post, moves file, and records committed redirect', async () => {
    await createPost({
      track: 'standalone',
      filename: 'temp-test-mutation-article.md',
      title: 'Rename Test',
      content: 'Rename content',
    });

    const renamedRel = 'Blogs/standalone/temp-test-renamed-article.md';
    const renamedAbs = path.resolve(process.cwd(), renamedRel);

    try {
      const renameRes = await renamePost(testStandaloneRel, 'temp-test-renamed-article.md');
      expect(renameRes.success).toBe(true);
      expect(fs.existsSync(renamedAbs)).toBe(true);
      expect(fs.existsSync(testStandaloneAbs)).toBe(false);

      const redirects = getRedirects();
      expect(redirects['/blog/standalone/temp-test-mutation-article']).toBe(
        '/blog/standalone/temp-test-renamed-article'
      );
    } finally {
      if (fs.existsSync(renamedAbs)) {
        try {
          fs.unlinkSync(renamedAbs);
        } catch {}
      }
    }
  });
});
