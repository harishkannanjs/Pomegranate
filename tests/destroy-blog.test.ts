import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, it, expect } from 'vitest';
import DestroyBlogButton from '../src/components/DestroyBlogButton.astro';
import DestroyPageButton from '../src/components/DestroyPageButton.astro';
describe('Destroy Blog Feature Tests', () => {
  it('renders DestroyBlogButton as a compact reader toolbar button with hover tooltip', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(DestroyBlogButton);

    expect(result).toBeDefined();

    // 1. Container structure
    expect(result).toContain('id="destroy-blog-container"');

    // 2. Small button dimensions matching other reader tools
    expect(result).toContain('id="destroy-blog-btn"');
    expect(result).toContain('w-7 h-7');

    // 3. Hover tooltip & title display "Destroy this blog"
    expect(result).toContain('title="Destroy this blog"');
    expect(result).toContain('aria-label="Destroy this blog"');
    expect(result).toContain('id="destroy-blog-tooltip"');
    expect(result).toContain('Destroy this blog');

    // 4. Opens Sprite Fusion badge link in new tab
    expect(result).toContain('target="_blank"');
    expect(result).toContain('rel="noopener noreferrer"');
    expect(result).toContain('https://destroy.spritefusion.com/?from=badge&url=');

    // 5. Dynamic script for URL binding and localStorage toggle integration
    expect(result).toContain('initDestroyBlog');
    expect(result).toContain('pomegranate_features');
  });

  it('automatically populates Sprite Fusion url parameter with the specific blog post link', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(DestroyBlogButton, {
      props: { postSlug: 'welcome-to-pomegranate-editor' },
    });

    expect(result).toBeDefined();
    // Checks data-blog-url and href contain the specific blog article link
    expect(result).toContain('data-blog-url=');
    expect(result).toContain('/blog/welcome-to-pomegranate-editor');
    expect(result).toContain(encodeURIComponent('/blog/welcome-to-pomegranate-editor'));
  });

  it('renders DestroyPageButton with dark/light badges and in-page game modal', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(DestroyPageButton);

    expect(result).toBeDefined();
    // 1. Badge embeddings for dark and light themes
    expect(result).toContain('https://destroy.spritefusion.com/badge.svg');
    expect(result).toContain('https://destroy.spritefusion.com/badge-light.svg');
    expect(result).toContain('alt="Destroy this website"');
    expect(result).toContain('destroy-badge-dark');
    expect(result).toContain('destroy-badge-light');

    // 2. In-page game sandbox modal overlay
    expect(result).toContain('id="destroy-page-modal"');
    expect(result).toContain('id="destroy-game-iframe"');
    expect(result).toContain('id="destroy-modal-close-btn"');
    expect(result).toContain('EXIT GAME');
  });
});
