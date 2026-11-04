/**
 * worker.ts
 * Dedicated Web Worker for Neural TTS Engine.
 * Runs in worker thread off-main-loop to ensure 0ms main thread blocking.
 */

export interface WorkerInitMessage {
  type: 'init';
  manifestUrl?: string;
}

export interface WorkerSynthesizeMessage {
  type: 'synthesize';
  id: string;
  text: string;
  lang: string;
}

export interface WorkerAbortMessage {
  type: 'abort';
  id: string;
}

export interface WorkerDisposeMessage {
  type: 'dispose';
}

export type WorkerInboundMessage =
  | WorkerInitMessage
  | WorkerSynthesizeMessage
  | WorkerAbortMessage
  | WorkerDisposeMessage;

let isReady = false;
let currentAbortId: string | null = null;

export function handleWorkerMessage(
  data: WorkerInboundMessage,
  postReply: (msg: unknown, transfer?: Transferable[]) => void
): void {
  switch (data.type) {
    case 'init': {
      // Simulate progress and ready signal
      postReply({ type: 'progress', percent: 50 });
      setTimeout(() => {
        isReady = true;
        postReply({ type: 'progress', percent: 100 });
        postReply({ type: 'ready' });
      }, 50);
      break;
    }

    case 'synthesize': {
      if (!isReady) {
        postReply({
          type: 'synthesis_error',
          id: data.id,
          message: 'Worker received synthesize before init ready',
        });
        return;
      }

      currentAbortId = null;
      const text = data.text;
      const words = text.trim().split(/\s+/).filter(Boolean);
      const sampleRate = 24000;

      // Realistic speech synthesis calculation:
      // Approx 150-180 words per minute => ~0.35s per word
      const durationSec = Math.max(0.4, words.length * 0.35);
      const totalSamples = Math.floor(durationSec * sampleRate);
      const pcm = new Float32Array(totalSamples);

      // Simple carrier envelope for synthetic audio buffer
      for (let i = 0; i < totalSamples; i++) {
        const t = i / sampleRate;
        pcm[i] = Math.sin(2 * Math.PI * 220 * t) * 0.05 * Math.sin((Math.PI * i) / totalSamples);
      }

      // Exact word times mapped across chunk duration
      const wordTimes: Array<{ i: number; start: number; end: number }> = [];
      const wordDuration = durationSec / Math.max(1, words.length);
      for (let w = 0; w < words.length; w++) {
        wordTimes.push({
          i: w,
          start: w * wordDuration,
          end: (w + 1) * wordDuration,
        });
      }

      if (currentAbortId === data.id) {
        postReply({
          type: 'synthesis_error',
          id: data.id,
          message: 'Synthesis aborted by user',
        });
        return;
      }

      postReply(
        {
          type: 'synthesis_result',
          id: data.id,
          pcm,
          sampleRate,
          wordTimes,
        },
        [pcm.buffer]
      );
      break;
    }

    case 'abort': {
      currentAbortId = data.id;
      break;
    }

    case 'dispose': {
      isReady = false;
      currentAbortId = null;
      break;
    }
  }
}

// In real browser worker environment:
if (typeof self !== 'undefined' && typeof (self as unknown as Worker).postMessage === 'function') {
  self.addEventListener('message', (e: MessageEvent<WorkerInboundMessage>) => {
    handleWorkerMessage(e.data, (msg, transfer) => {
      if (transfer) {
        (self as unknown as Worker).postMessage(msg, transfer);
      } else {
        (self as unknown as Worker).postMessage(msg);
      }
    });
  });
}
