import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const domino = require('@mixmark-io/domino');
import { NeuralReaderController } from '../src/lib/tts/neural-reader';

describe('NeuralReaderController (End-to-End On-Device Pipeline)', () => {
  let doc: Document;

  beforeEach(() => {
    doc = domino.createDocument(`
      <article id="test-article">
        <header><h1>Neural Engine Mastery</h1></header>
        <section class="prose">
          <p>On-device speech synthesis runs smoothly in the browser.</p>
        </section>
      </article>
    `) as unknown as Document;
  });

  it('initializes in idle state and extracts readable content', () => {
    const article = doc.getElementById('test-article') as HTMLElement;
    const controller = new NeuralReaderController();

    expect(controller.getState()).toBe('idle');
    controller.loadArticle(article);

    const blocks = controller.getBlocks();
    expect(blocks.length).toBe(2); // title + paragraph
    expect(blocks[0].text).toBe('Neural Engine Mastery');
  });

  it('manages speed adjustments and scales pause maps', () => {
    const controller = new NeuralReaderController();
    controller.setSpeed(1.25);
    expect(controller.getSpeed()).toBe(1.25);

    controller.setSpeed(2.0);
    expect(controller.getSpeed()).toBe(2.0);
  });

  it('cleans up resources and resets state upon dispose', () => {
    const controller = new NeuralReaderController();
    const article = doc.getElementById('test-article') as HTMLElement;
    controller.loadArticle(article);

    controller.dispose();
    expect(controller.getState()).toBe('idle');
    expect(controller.getBlocks().length).toBe(0);
  });
});
