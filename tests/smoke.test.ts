import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, it, expect } from 'vitest';
import PostCard from '../src/components/PostCard.astro';

describe('PostCard Smoke Test', () => {
  it('renders a PostCard component', async () => {
    const container = await AstroContainer.create();
    const fakePost = {
      id: 'standalone/welcome-to-pomegranate.md',
      body: 'Welcome to Pomegranate',
      data: {
        title: 'Welcome to Pomegranate',
        description: 'A complete tour of Pomegranate.',
        pubDate: new Date('2026-12-23'),
        tags: ['getting-started', 'tour'],
        draft: false,
      },
    };

    const result = await container.renderToString(PostCard, {
      props: { post: fakePost, showDivider: false },
    });

    expect(result).toContain('Welcome to Pomegranate');
    expect(result).toContain('A complete tour of Pomegranate.');
  });
});
