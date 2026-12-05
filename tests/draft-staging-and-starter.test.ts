import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, it, expect } from 'vitest';
import type { CollectionEntry } from 'astro:content';
import PostCard from '../src/components/PostCard.astro';
import FileUploadTab from '../src/components/dashboard/FileUploadTab.astro';

describe('Draft Article Staging & First-Post Starter Template', () => {
  it('renders [DRAFT · STAGED] badge on PostCard when post.data.draft is true', async () => {
    const container = await AstroContainer.create();
    const draftPost: CollectionEntry<'blog'> = {
      id: 'standalone/my-draft-writeup',
      body: 'This is a draft content body',
      collection: 'blog',
      data: {
        title: 'Draft Research Notes',
        description: 'An unreleased internal study.',
        pubDate: new Date('2026-10-19'),
        tags: ['research', 'internal'],
        draft: true,
      },
    };

    const html = await container.renderToString(PostCard, {
      props: { post: draftPost },
    });

    expect(html).toContain('Draft Research Notes');
    expect(html).toContain('DRAFT');
    expect(html).toContain('STAGED');
  });

  it('does NOT render draft badge on PostCard when post.data.draft is false', async () => {
    const container = await AstroContainer.create();
    const publishedPost: CollectionEntry<'blog'> = {
      id: 'standalone/published-post',
      body: 'Published article body content',
      collection: 'blog',
      data: {
        title: 'Published System Architecture',
        description: 'A publicly accessible article.',
        pubDate: new Date('2026-10-19'),
        tags: ['systems'],
        draft: false,
      },
    };

    const html = await container.renderToString(PostCard, {
      props: { post: publishedPost },
    });

    expect(html).toContain('Published System Architecture');
    expect(html).not.toContain('DRAFT');
    expect(html).not.toContain('STAGED');
  });

  it('renders draft controls in FileUploadTab.astro for saving writeups as drafts', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(FileUploadTab);

    expect(html).toContain('meta-draft');
  });
});
