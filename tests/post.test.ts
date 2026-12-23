import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, it, expect } from 'vitest';
import { getCollection, render } from 'astro:content';
import BlogPostLayout from '../src/layouts/BlogPostLayout.astro';

describe('Blog Post Smoke Test', () => {
  it('renders blog post via BlogPostLayout without throwing', async () => {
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
      posts.find(
        (p) =>
          p.id.includes('welcome-to-pomegranate-editor') || p.id.includes('welcome-to-pomegranate')
      ) ||
      posts[0] ||
      (mockPost as any);
    expect(targetPost).toBeDefined();

    let headings: any[] = [];
    if (posts.length > 0 && targetPost !== mockPost) {
      const rendered = await render(targetPost);
      headings = rendered.headings || [];
    } else {
      headings = [{ depth: 2, slug: 'intro', text: 'Intro' }];
    }
    const container = await AstroContainer.create();

    const result = await container.renderToString(BlogPostLayout, {
      props: {
        post: targetPost,
        allPosts: posts.length > 0 ? posts : [targetPost],
        headings: headings || [],
      },
      slots: {
        default: '<p>Welcome to Pomegranate content body</p>',
      },
    });

    expect(result).toBeDefined();
    expect(result).toContain(targetPost.data.title);
    expect(result).toContain('Welcome to Pomegranate content body');
  });
});
