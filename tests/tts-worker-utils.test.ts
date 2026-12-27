import { describe, it, expect, afterEach } from 'vitest';
import {
  LruCache,
  SynthesisTaskQueue,
  configureOrtExecution,
} from '../src/lib/tts/workers/worker-utils';

describe('worker-utils (SynthesisTaskQueue, LruCache & ORT Execution Config)', () => {
  const origIsolated = (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated;

  afterEach(() => {
    Object.defineProperty(globalThis, 'crossOriginIsolated', {
      configurable: true,
      value: origIsolated,
    });
  });

  it('executes synthesis tasks strictly single-flight without concurrent overlap', async () => {
    const queue = new SynthesisTaskQueue();
    let activeCount = 0;
    let maxObservedConcurrency = 0;
    const order: string[] = [];

    const makeTask = (id: string, delayMs: number, priority: 'high' | 'normal' = 'normal') => ({
      id,
      priority,
      run: async () => {
        activeCount++;
        maxObservedConcurrency = Math.max(maxObservedConcurrency, activeCount);
        order.push(`start:${id}`);
        await new Promise((r) => setTimeout(r, delayMs));
        order.push(`end:${id}`);
        activeCount--;
      },
    });

    queue.enqueue(makeTask('a', 15));
    queue.enqueue(makeTask('b', 10));
    queue.enqueue(makeTask('c', 5));

    await new Promise((r) => setTimeout(r, 80));

    expect(maxObservedConcurrency).toBe(1);
    expect(order).toEqual(['start:a', 'end:a', 'start:b', 'end:b', 'start:c', 'end:c']);
  });

  it('preempts queued normal-priority lookahead tasks when a high-priority preview arrives', async () => {
    const queue = new SynthesisTaskQueue();
    const order: string[] = [];

    queue.enqueue({
      id: 'active',
      priority: 'normal',
      run: async () => {
        order.push('active');
        await new Promise((r) => setTimeout(r, 20));
      },
    });
    queue.enqueue({
      id: 'lookahead-1',
      priority: 'normal',
      run: async () => {
        order.push('lookahead-1');
      },
    });
    queue.enqueue({
      id: 'preview-high',
      priority: 'high',
      run: async () => {
        order.push('preview-high');
      },
    });

    await new Promise((r) => setTimeout(r, 60));

    expect(order).toEqual(['active', 'preview-high', 'lookahead-1']);
  });

  it('honors early abort(id) arriving BEFORE enqueue (regression test for premature delete race)', async () => {
    const queue = new SynthesisTaskQueue();
    let executed = false;
    let abortedCalled = false;

    // Abort arrives before the synthesize message enters the queue
    queue.abort('req-race');

    queue.enqueue({
      id: 'req-race',
      priority: 'normal',
      onAborted: () => {
        abortedCalled = true;
      },
      run: async () => {
        executed = true;
      },
    });

    await new Promise((r) => setTimeout(r, 20));

    expect(executed).toBe(false);
    expect(abortedCalled).toBe(true);
  });

  it('cancels queued normal tasks immediately with cancelPending({ belowPriority: "high" })', async () => {
    const queue = new SynthesisTaskQueue();
    const abortedIds: string[] = [];
    const executedIds: string[] = [];

    queue.enqueue({
      id: 'in-flight',
      priority: 'normal',
      run: async () => {
        executedIds.push('in-flight');
        await new Promise((r) => setTimeout(r, 25));
      },
    });
    queue.enqueue({
      id: 'lookahead-a',
      priority: 'normal',
      onAborted: () => abortedIds.push('lookahead-a'),
      run: async () => {
        executedIds.push('lookahead-a');
      },
    });
    queue.enqueue({
      id: 'preview-keep',
      priority: 'high',
      onAborted: () => abortedIds.push('preview-keep'),
      run: async () => {
        executedIds.push('preview-keep');
      },
    });

    queue.cancelPending({ belowPriority: 'high' });

    await new Promise((r) => setTimeout(r, 60));

    expect(abortedIds).toEqual(['lookahead-a']);
    expect(executedIds).toEqual(['in-flight', 'preview-keep']);
  });

  it('LruCache evicts least-recently-used entries cleanly at capacity', () => {
    const cache = new LruCache<string, string>(2);
    cache.set('a', '1');
    cache.set('b', '2');
    // Refresh 'a' so 'b' becomes oldest
    expect(cache.get('a')).toBe('1');
    cache.set('c', '3');

    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('1');
    expect(cache.get('c')).toBe('3');
    expect(cache.size).toBe(2);
  });

  it('configureOrtExecution enables single-thread without COOP/COEP and bounded multi-thread when isolated', () => {
    const mockOrt = {
      env: { wasm: { numThreads: 0, simd: false, proxy: true } },
    };

    Object.defineProperty(globalThis, 'crossOriginIsolated', {
      configurable: true,
      value: false,
    });
    configureOrtExecution(mockOrt as unknown as typeof import('onnxruntime-web/wasm'));
    expect(mockOrt.env.wasm.numThreads).toBe(1);
    expect(mockOrt.env.wasm.simd).toBe(true);
    expect(mockOrt.env.wasm.proxy).toBe(false);

    Object.defineProperty(globalThis, 'crossOriginIsolated', {
      configurable: true,
      value: true,
    });
    configureOrtExecution(mockOrt as unknown as typeof import('onnxruntime-web/wasm'));
    expect(mockOrt.env.wasm.numThreads).toBeGreaterThanOrEqual(1);
    expect(mockOrt.env.wasm.numThreads).toBeLessThanOrEqual(4);
  });
});
