import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const domino = require('@mixmark-io/domino');
import { extractArticleReadableBlocks, convertMathToSpeech } from '../src/lib/tts/article-reader';

class MockRange {
  startContainer: Node | null = null;
  startOffset = 0;
  endContainer: Node | null = null;
  endOffset = 0;

  setStart(node: Node, offset: number): void {
    this.startContainer = node;
    this.startOffset = offset;
  }

  setEnd(node: Node, offset: number): void {
    this.endContainer = node;
    this.endOffset = offset;
  }

  toString(): string {
    if (this.startContainer && this.startContainer.nodeValue) {
      return this.startContainer.nodeValue.slice(this.startOffset, this.endOffset);
    }
    return '';
  }
}
interface GlobalDomScope {
  document?: Document;
}

function createTestDoc(html: string): Document {
  const doc = domino.createDocument(html) as unknown as Document;
  doc.createRange = () => new MockRange() as unknown as Range;
  const globalScope: GlobalDomScope = globalThis;
  globalScope.document = doc;
  return doc;
}

describe('ArticleReader (DOM Traversal & Range Mapping)', () => {
  it('converts common KaTeX math formulas into spoken English', () => {
    expect(convertMathToSpeech('E = mc^2')).toBe('E equals m c squared');
    expect(convertMathToSpeech('\\frac{a}{b}')).toBe('fraction a over b');
    expect(convertMathToSpeech('\\sqrt{x}')).toBe('square root of x');
    expect(convertMathToSpeech('\\le')).toBe('is less than or equal to');
    expect(convertMathToSpeech('\\ge')).toBe('is greater than or equal to');
    expect(convertMathToSpeech('\\alpha + \\beta')).toBe('alpha plus beta');
  });

  it('extracts post title first and sequences through prose to the very end', () => {
    const doc = createTestDoc(`
      <nav id="top-nav">Navigation Link</nav>
      <div id="table-of-contents">TOC Content</div>
      <article id="blog-post-article" data-slug="test-post">
        <header>
          <h1 data-pagefind-meta="title">Mastering On-Device Neural TTS</h1>
          <div class="meta">November 2026 • 5 min read</div>
        </header>
        <section class="prose">
          <p>This is the first paragraph.</p>
          <h2>Architecture</h2>
          <p>Second paragraph explaining Web Audio.</p>
        </section>
        <div class="related-posts">Related Article 1</div>
        <div class="comments">Giscus Comments</div>
      </article>
      <footer>Footer content</footer>
    `);

    const article = doc.getElementById('blog-post-article');
    expect(article).not.toBeNull();
    const blocks = extractArticleReadableBlocks(article as HTMLElement);

    expect(blocks.length).toBe(4);
    // 1. Title first
    expect(blocks[0].blockType).toBe('title');
    expect(blocks[0].text).toBe('Mastering On-Device Neural TTS');

    // 2. Paragraph 1
    expect(blocks[1].blockType).toBe('paragraph');
    expect(blocks[1].text).toBe('This is the first paragraph.');

    // 3. Heading
    expect(blocks[2].blockType).toBe('heading');
    expect(blocks[2].text).toBe('Architecture');

    // 4. Paragraph 2
    expect(blocks[3].blockType).toBe('paragraph');
    expect(blocks[3].text).toBe('Second paragraph explaining Web Audio.');
  });

  it('does not duplicate title if repeated as an H1 or H2 inside prose', () => {
    const doc = createTestDoc(`
      <article id="test-article">
        <header>
          <h1 data-pagefind-meta="title">Rules of Engagement</h1>
        </header>
        <section class="prose">
          <h1>Rules of Engagement</h1>
          <p>First paragraph.</p>
          <h2>Scope and Rules</h2>
          <p>Second paragraph.</p>
        </section>
      </article>
    `);
    const article = doc.getElementById('test-article');
    const blocks = extractArticleReadableBlocks(article as HTMLElement);

    // Expect 4 blocks: 1. Title, 2. First paragraph, 3. Scope and Rules (heading), 4. Second paragraph
    expect(blocks.length).toBe(4);
    expect(blocks[0].text).toBe('Rules of Engagement');
    expect(blocks[0].blockType).toBe('title');
    expect(blocks[1].text).toBe('First paragraph.');
    expect(blocks[2].text).toBe('Scope and Rules');
    expect(blocks[2].blockType).toBe('heading');
    expect(blocks[3].text).toBe('Second paragraph.');
  });

  it('announces code blocks and diagrams as skipped', () => {
    const doc = createTestDoc(`
      <article>
        <header><h1>Code Sample</h1></header>
        <section class="prose">
          <p>Introductory line.</p>
          <pre><code class="language-js">console.log("hello");</code></pre>
          <div class="mermaid">graph TD; A-->B;</div>
          <div class="asciinema-player">recording</div>
          <p>Outro line.</p>
        </section>
      </article>
    `);

    const article = doc.querySelector('article');
    expect(article).not.toBeNull();
    const blocks = extractArticleReadableBlocks(article as HTMLElement);
    const blockTexts = blocks.map((b) => b.text);

    expect(blockTexts).toContain('Introductory line.');
    expect(blockTexts).toContain('Code block, skipped.');
    expect(blockTexts).toContain('Diagram, skipped.');
    expect(blockTexts).toContain('Outro line.');
  });

  it('announces and reads tables by row-column headers', () => {
    const doc = createTestDoc(`
      <article>
        <header><h1>Table Post</h1></header>
        <section class="prose">
          <table>
            <thead>
              <tr><th>Feature</th><th>Status</th></tr>
            </thead>
            <tbody>
              <tr><td>TTS</td><td>Active</td></tr>
              <tr><td>Sync</td><td>Enabled</td></tr>
            </tbody>
          </table>
        </section>
      </article>
    `);

    const article = doc.querySelector('article');
    expect(article).not.toBeNull();
    const blocks = extractArticleReadableBlocks(article as HTMLElement);
    const tableBlock = blocks.find((b) => b.blockType === 'table');

    expect(tableBlock).toBeDefined();
    expect(tableBlock!.text).toContain('Table, 2 rows, 2 columns.');
    expect(tableBlock!.text).toContain('Feature: TTS. Status: Active.');
    expect(tableBlock!.text).toContain('Feature: Sync. Status: Enabled.');
  });

  it('reads image alt text when non-decorative and prefixes Image:', () => {
    const doc = createTestDoc(`
      <article>
        <header><h1>Image Post</h1></header>
        <section class="prose">
          <p>Before image.</p>
          <figure>
            <img src="/diagram.png" alt="High-level architecture diagram" />
            <figcaption>Figure 1: Complete pipeline flow.</figcaption>
          </figure>
        </section>
      </article>
    `);

    const article = doc.querySelector('article');
    expect(article).not.toBeNull();
    const blocks = extractArticleReadableBlocks(article as HTMLElement);
    const blockTexts = blocks.map((b) => b.text);

    expect(blockTexts).toContain('Image: High-level architecture diagram.');
    expect(blockTexts).toContain('Caption: Figure 1: Complete pipeline flow.');
  });

  it('ignores hidden elements and comments sections', () => {
    const doc = createTestDoc(`
      <article>
        <header><h1>Visible Post</h1></header>
        <section class="prose">
          <p>Visible content.</p>
          <p style="display: none;">Hidden text.</p>
          <p aria-hidden="true">Screen reader hidden.</p>
          <div hidden>HTML hidden attribute.</div>
        </section>
        <div class="reader-mode-hide">Prev next nav</div>
      </article>
    `);

    const article = doc.querySelector('article');
    expect(article).not.toBeNull();
    const blocks = extractArticleReadableBlocks(article as HTMLElement);
    const blockTexts = blocks.map((b) => b.text);

    expect(blockTexts).toContain('Visible content.');
    expect(blockTexts).not.toContain('Hidden text.');
    expect(blockTexts).not.toContain('Screen reader hidden.');
    expect(blockTexts).not.toContain('HTML hidden attribute.');
    expect(blockTexts).not.toContain('Prev next nav');
  });

  it('generates valid DOM Ranges for words in text blocks', () => {
    const doc = createTestDoc(`
      <article>
        <header><h1>Test Range</h1></header>
        <section class="prose">
          <p>Hello beautiful world.</p>
        </section>
      </article>
    `);

    const article = doc.querySelector('article');
    expect(article).not.toBeNull();
    const blocks = extractArticleReadableBlocks(article as HTMLElement);
    const pBlock = blocks.find((b) => b.blockType === 'paragraph');

    expect(pBlock).toBeDefined();
    expect(pBlock!.ranges.length).toBe(3); // 'Hello', 'beautiful', 'world.'
    expect(pBlock!.ranges[0].toString()).toBe('Hello');
    expect(pBlock!.ranges[1].toString()).toBe('beautiful');
    expect(pBlock!.ranges[2].toString()).toBe('world.');
  });
});
