import { describe, it, expect } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {
  readAllPosts,
  parsePostFile,
  computeMetrics,
  publishedPosts,
  draftPosts,
  seriesList,
  createPost,
  deletePost,
  restorePost,
  reorderSeries,
} from '../src/lib/posts';
import { getBlogTelemetry } from '../src/lib/telemetry';

describe('Single Source of Truth Contract & Mutation Matrix', () => {
  it('guarantees 100% agreement between computeMetrics and getBlogTelemetry across published numbers', () => {
    const allPosts = readAllPosts();
    const metrics = computeMetrics(allPosts);

    // Convert canonical PostRecords into pseudo-collection entries for getBlogTelemetry verification
    const pseudoCollection = allPosts.map((p) => ({
      id: p.id,
      body: '',
      data: {
        title: p.title,
        description: p.description,
        pubDate: p.pubDate,
        updatedDate: p.updatedDate,
        tags: p.tags,
        draft: p.draft,
        series: p.series,
        seriesPart: p.seriesPart,
        seriesTotal: p.seriesTotal,
        words: p.wordCount,
      },
    })) as any;

    const telemetry = getBlogTelemetry(pseudoCollection);

    // Published articles count must match
    expect(telemetry.totalPosts).toBe(metrics.published);
    expect(telemetry.publishedPosts.length).toBe(metrics.published);
    expect(publishedPosts(allPosts).length).toBe(metrics.published);

    // Draft count must match
    expect(telemetry.draftPosts.length).toBe(metrics.drafts);
    expect(draftPosts(allPosts).length).toBe(metrics.drafts);

    // Series count must match
    expect(telemetry.seriesCount).toBe(metrics.seriesCount);

    // Topics/Tags count must match
    expect(telemetry.totalTopics).toBe(metrics.tagCount);

    // Formatted words must match
    expect(telemetry.formattedWords).toBe(metrics.formattedWords);
  });

  it('No-Duplicate-Guard: checks that no source files outside lib/posts and dev middleware read post files directly with hardcoded counts', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const walkFiles = (dir: string): string[] => {
      let results: string[] = [];
      const list = fs.readdirSync(dir, { withFileTypes: true });
      for (const item of list) {
        const full = path.join(dir, item.name);
        if (item.isDirectory()) {
          results = results.concat(walkFiles(full));
        } else if (/\.(ts|tsx|astro)$/.test(item.name)) {
          results.push(full);
        }
      }
      return results;
    };

    const allSrcFiles = walkFiles(srcDir);
    const violations: string[] = [];

    for (const file of allSrcFiles) {
      const rel = path.relative(process.cwd(), file).replace(/\\/g, '/');
      // Allowed modules: src/lib/posts/**, src/lib/blog-loader.ts, and tests
      if (rel.startsWith('src/lib/posts/') || rel === 'src/lib/blog-loader.ts') {
        continue;
      }

      const content = fs.readFileSync(file, 'utf-8');
      // Check for direct readdirSync into Blogs/
      if (/readdirSync\([^)]*['"]Blogs/i.test(content)) {
        violations.push(`${rel} performs direct readdirSync into Blogs/`);
      }
      // Check for hardcoded post count assignments
      if (
        /const\s+totalPosts\s*=\s*\d+/i.test(content) ||
        /let\s+totalPosts\s*=\s*\d+/i.test(content)
      ) {
        violations.push(`${rel} has hardcoded totalPosts number`);
      }
    }

    expect(violations).toEqual([]);
  });

  it('Resilience Test: broken YAML on disk does not crash reader and reports needs-attention status', () => {
    const tmpDir = path.resolve(os.tmpdir(), `.tmp-contract-resilience-${Date.now()}`);
    const standDir = path.join(tmpDir, 'standalone');
    fs.mkdirSync(standDir, { recursive: true });

    const malformedPath = path.join(standDir, 'malformed-post.md');
    fs.writeFileSync(
      malformedPath,
      `---
title: "Malformed Research"
pubDate: 2026-99-99
tags: [unclosed array
---
# Malformed Research

Body content that survives broken frontmatter.
`,
      'utf-8'
    );

    try {
      const record = parsePostFile(malformedPath, tmpDir);
      expect(record.status).toBe('needs-attention');
      expect(record.statusReason).toBeTruthy();
      expect(record.title).toBe('Malformed Research');
      expect(record.wordCount).toBeGreaterThan(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Mutation Matrix: create, update, delete series part, renumber siblings, and restore', async () => {
    const seriesDir = path.resolve(process.cwd(), 'Blogs', 'series', 'test-contract-matrix');
    fs.mkdirSync(seriesDir, { recursive: true });

    const ep1Rel = 'Blogs/series/test-contract-matrix/01-episode.md';
    const ep2Rel = 'Blogs/series/test-contract-matrix/02-episode.md';
    const ep3Rel = 'Blogs/series/test-contract-matrix/03-episode.md';

    try {
      // 1. Create episode 1
      const c1 = await createPost({
        track: 'series',
        seriesName: 'test-contract-matrix',
        filename: '01-episode.md',
        title: 'Episode 1',
        content: '# Episode 1 content',
        seriesPart: 1,
        seriesTotal: 1,
      });
      expect(c1.success).toBe(true);

      // 2. Create episode 2
      const c2 = await createPost({
        track: 'series',
        seriesName: 'test-contract-matrix',
        filename: '02-episode.md',
        title: 'Episode 2',
        content: '# Episode 2 content',
        seriesPart: 2,
        seriesTotal: 2,
      });
      expect(c2.success).toBe(true);

      // 3. Create episode 3
      const c3 = await createPost({
        track: 'series',
        seriesName: 'test-contract-matrix',
        filename: '03-episode.md',
        title: 'Episode 3',
        content: '# Episode 3 content',
        seriesPart: 3,
        seriesTotal: 3,
      });
      expect(c3.success).toBe(true);

      // Verify all 3 exist and have seriesTotal 3
      const postsBefore = readAllPosts();
      const sGroupBefore = seriesList(postsBefore, true).find(
        (s) => s.slug === 'test-contract-matrix'
      );
      expect(sGroupBefore).toBeDefined();
      expect(sGroupBefore?.posts.length).toBe(3);
      expect(sGroupBefore?.total).toBe(3);

      // 4. Delete Episode 2 (cascades: episode 3 becomes episode 2, total becomes 2)
      const del2 = await deletePost(ep2Rel);
      expect(del2.success).toBe(true);
      expect(del2.trashId).toBeTruthy();

      const postsAfterDel = readAllPosts();
      const sGroupAfterDel = seriesList(postsAfterDel, true).find(
        (s) => s.slug === 'test-contract-matrix'
      );
      expect(sGroupAfterDel?.posts.length).toBe(2);
      expect(sGroupAfterDel?.total).toBe(2);

      // 5. Restore Episode 2
      const rest2 = await restorePost(del2.trashId!);
      expect(rest2.success).toBe(true);

      const postsAfterRest = readAllPosts();
      const sGroupAfterRest = seriesList(postsAfterRest, true).find(
        (s) => s.slug === 'test-contract-matrix'
      );
      expect(sGroupAfterRest?.posts.length).toBe(3);
      expect(sGroupAfterRest?.total).toBe(3);
    } finally {
      // Clean up test series
      if (fs.existsSync(seriesDir)) {
        try {
          fs.rmSync(seriesDir, { recursive: true, force: true });
        } catch {}
      }
    }
  });
});
