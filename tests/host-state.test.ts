import { describe, it, expect } from 'vitest';
import { deriveHostTileState } from '../src/lib/host-state';

describe('deriveHostTileState (single source of truth)', () => {
  it('marks GitHub Pages Unpublished even when stale workflow run succeeded if probe returns 404', () => {
    const state = deriveHostTileState({
      host: 'github',
      liveUrl: 'https://harishkannanjs.github.io/Pomegranate/',
      ghWorkflowState: 'live',
      probe: { reachable: false, status: 404, reason: 'Returned HTTP 404' },
    });
    expect(state.tone).toBe('not-setup');
    expect(state.label).toBe('Unpublished');
    expect(state.isOffline404).toBe(true);
  });

  it('marks hidden GitHub Pages as Not tracking', () => {
    const state = deriveHostTileState({
      host: 'github',
      liveUrl: 'https://harishkannanjs.github.io/Pomegranate/',
      hidden: true,
      ghWorkflowState: 'live',
      probe: { reachable: true, status: 200 },
    });
    expect(state.tone).toBe('not-setup');
    expect(state.label).toBe('Not tracking');
  });

  it('marks unconfigured external hosts as Not setup', () => {
    const empty = deriveHostTileState({
      host: 'cloudflare',
      liveUrl: '',
      probe: null,
    });
    expect(empty.tone).toBe('not-setup');
    expect(empty.label).toBe('Not setup');
  });

  it('covers Live, Building, Failed, Not run, Unreachable, and Checking states', () => {
    const url = 'https://my-blog.netlify.app/';
    expect(
      deriveHostTileState({
        host: 'netlify',
        liveUrl: url,
        probe: { reachable: true, status: 200 },
      })
    ).toMatchObject({ tone: 'live', label: 'Live' });

    expect(
      deriveHostTileState({
        host: 'netlify',
        liveUrl: url,
        probe: { reachable: true, paused: true, status: 200, reason: 'Paused screen is live (HTTP 200)' },
      })
    ).toMatchObject({ tone: 'neutral', label: 'Paused (live)' });

    expect(
      deriveHostTileState({
        host: 'github',
        liveUrl: url,
        ghWorkflowState: 'building',
        probe: null,
      })
    ).toMatchObject({ tone: 'neutral', label: 'Building' });

    expect(
      deriveHostTileState({
        host: 'github',
        liveUrl: url,
        ghWorkflowState: 'failed',
        probe: null,
      })
    ).toMatchObject({ tone: 'not-setup', label: 'Failed' });

    expect(
      deriveHostTileState({
        host: 'github',
        liveUrl: url,
        ghWorkflowState: 'not_run',
        probe: null,
      })
    ).toMatchObject({ tone: 'not-setup', label: 'Not setup' });

    expect(
      deriveHostTileState({
        host: 'vercel',
        liveUrl: url,
        probe: { reachable: false, status: 502, reason: 'HTTP 502' },
      })
    ).toMatchObject({ tone: 'not-setup', label: 'Unreachable' });

    expect(
      deriveHostTileState({
        host: 'vercel',
        liveUrl: url,
        probe: null,
      })
    ).toMatchObject({ tone: 'neutral', label: 'Checking...' });
  });
});
