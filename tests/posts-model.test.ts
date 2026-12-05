import { describe, it, expect } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import {
  readAllPosts,
  parsePostFile,
  publishedPosts,
  draftPosts,
  needsAttentionPosts,
  seriesList,
  postsByTag,
  relatedTo,
  latest,
  neighbors,
  computeMetrics,
  validatePostFrontmatter,
} from '../src/lib/posts';

describe('Canonical Post Model & Selectors', () => {
  it('reads all posts from repository root and assigns canonical fields', () => {
    const posts = readAllPosts();
    expect(posts.length).toBeGreaterThan(0);
    const latest3 = latest(posts, 3);
    expect(latest3.length).toBeLessThanOrEqual(3);
    const tagMap = postsByTag(posts, true);
    const firstTag = posts[0].tags[0].toLowerCase().trim();
    expect(tagMap[firstTag]?.length).toBeGreaterThanOrEqual(1);
    for (const post of posts) {
      expect(post.id).toBeDefined();
      expect(post.slug).toBeDefined();
      expect(post.track).toMatch(/^(standalone|series)$/);
      expect(post.title).toBeTruthy();
      expect(post.pubDate).toBeInstanceOf(Date);
      expect(typeof post.draft).toBe('boolean');
      expect(Array.isArray(post.tags)).toBe(true);
      expect(post.tags.length).toBeGreaterThan(0);
      expect(post.wordCount).toBeGreaterThanOrEqual(0);
      expect(post.readingMinutes).toBeGreaterThanOrEqual(1);
      expect(typeof post.hasAudio).toBe('boolean');
      expect(post.contentHash).toMatch(/^[a-f0-9]{64}$/);
      expect(post.status).toMatch(/^(ok|needs-attention)$/);

      if (post.track === 'series') {
        expect(post.series).toBeDefined();
        expect(post.seriesPart).toBeGreaterThanOrEqual(1);
        expect(post.seriesTotal).toBeGreaterThanOrEqual(post.seriesPart || 1);
      }
    }
  });

  it('correctly filters published versus draft posts', () => {
    const posts = readAllPosts();
    const published = publishedPosts(posts);
    const drafts = draftPosts(posts);

    for (const p of published) {
      expect(p.draft).toBe(false);
      expect(p.status).toBe('ok');
    }

    for (const p of drafts) {
      expect(p.draft).toBe(true);
    }

    expect(published.length + drafts.length + needsAttentionPosts(posts).length).toBe(posts.length);
  });

  it('aggregates seriesList with sorted parts and derived seriesTotal', () => {
    const posts = readAllPosts();
    const series = seriesList(posts, true);

    for (const s of series) {
      expect(s.name).toBeTruthy();
      expect(s.slug).toBeTruthy();
      expect(s.total).toBeGreaterThanOrEqual(s.posts.length);
      // Confirm episodes are ordered
      for (let i = 1; i < s.posts.length; i++) {
        expect(s.posts[i].seriesPart || 0).toBeGreaterThanOrEqual(s.posts[i - 1].seriesPart || 0);
      }
    }
  });

  it('computes unified metrics where public numbers exclude drafts', () => {
    const posts = readAllPosts();
    const metrics = computeMetrics(posts);

    expect(metrics.total).toBe(posts.length);
    expect(metrics.published).toBe(publishedPosts(posts).length);
    expect(metrics.drafts).toBe(draftPosts(posts).length);
    expect(metrics.totalWords).toBeGreaterThanOrEqual(0);
    expect(metrics.formattedWords).toBeTruthy();
    expect(metrics.seriesCount).toBe(seriesList(publishedPosts(posts)).length);
    expect(metrics.totalSeries).toBe(seriesList(posts, true).length);
    expect(metrics.tagCount).toBe(metrics.authorTags.length);
  });

  it('finds related posts based on tag overlap and series affinity', () => {
    const posts = readAllPosts();
    const published = publishedPosts(posts);
    if (published.length > 1) {
      const target = published[0];
      const related = relatedTo(target, posts, 3);
      expect(related).not.toContain(target);
      expect(related.length).toBeLessThanOrEqual(3);
    }
  });

  it('computes previous and next neighbors accurately', () => {
    const posts = readAllPosts();
    const published = publishedPosts(posts);

    if (published.length >= 2) {
      const newest = published[0];
      const nNewest = neighbors(newest, posts);
      // Newest should have no next (no newer post) and prev should be index 1
      expect(nNewest.next).toBeNull();
      expect(nNewest.prev?.id).toBe(published[1].id);
    }
  });

  it('is resilient: broken YAML frontmatter returns needs-attention instead of throwing', () => {
    const tmpDir = path.resolve(process.cwd(), '.test-tmp-blogs');
    fs.mkdirSync(path.join(tmpDir, 'standalone'), { recursive: true });

    const brokenFile = path.join(tmpDir, 'standalone', 'broken-article.md');
    fs.writeFileSync(
      brokenFile,
      `---
title: "Broken Post"
pubDate: not-a-date
tags: [
---
# Content
Some text here
`,
      'utf-8'
    );

    try {
      const record = parsePostFile(brokenFile, tmpDir);
      expect(record.status).toBe('needs-attention');
      expect(record.statusReason).toBeTruthy();
      expect(record.title).toBe('Broken Post');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates schema refinements: series requires both part and total', () => {
    const valid = validatePostFrontmatter({
      title: 'Valid Series',
      description: 'Desc',
      pubDate: new Date(),
      tags: ['test'],
      series: 'My Series',
      seriesPart: 1,
      seriesTotal: 5,
    });
    expect(valid.success).toBe(true);

    const invalid = validatePostFrontmatter({
      title: 'Invalid Series',
      description: 'Desc',
      pubDate: new Date(),
      tags: ['test'],
      series: 'My Series',
      seriesPart: 1,
      // seriesTotal omitted!
    });
    expect(invalid.success).toBe(false);
    expect(invalid.errors?.length).toBeGreaterThan(0);
  });
});
