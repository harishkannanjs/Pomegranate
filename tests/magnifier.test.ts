import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, it, expect } from 'vitest';
import TextMagnifier from '../src/components/TextMagnifier.astro';

describe('TextMagnifier Component', () => {
  it('renders toggle button, glassy loupe, and mobile draggable puck', async () => {
    const container = await AstroContainer.create();
    const result = await container.renderToString(TextMagnifier);

    expect(result).toBeDefined();

    // Toggle button
    expect(result).toContain('id="magnifier-toggle-btn"');
    expect(result).toContain('aria-label="Toggle Text Magnifier"');

    // Loupe element
    expect(result).toContain('id="text-magnifier-loupe"');
    expect(result).toContain('id="magnifier-mirror-wrapper"');

    // Mobile draggable puck
    expect(result).toContain('id="mobile-magnifier-puck"');
    expect(result).toContain('aria-label="Draggable text magnifier"');
    expect(result).toContain('touch-action: none');
    expect(result).toContain('drag');
  });
});
