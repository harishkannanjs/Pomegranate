import { describe, it, expect } from 'vitest';
import { deriveHostTileState } from '../src/lib/host-state';

describe('deriveHostTileState (single source of truth)', () => {
  it('marks GitHub Pages Unpublished even when stale workflow run succeeded if probe returns 404', () => {
    const state = deriveHostTileState({
      host: 'github',
      liveUrl: 'https://harishkannanjs.github.io/Pomegranate/',
      pauseFlag: false,
      ghWorkflowState: 'live',
      probe: { reachable: false, paused: false, status: 404, reason: 'Returned HTTP 404' },
    });
    expect(state.tone).toBe('not-setup');
    expect(state.label).toBe('Unpublished');
    expect(state.isOffline404).toBe(true);
    expect(state.canPause).toBe(false);
    expect(state.showPushApply).toBe(false);
  });

  it('marks hidden GitHub Pages as Not tracking and disables pause', () => {
    const state = deriveHostTileState({
      host: 'github',
      liveUrl: 'https://harishkannanjs.github.io/Pomegranate/',
      hidden: true,
      pauseFlag: false,
      ghWorkflowState: 'live',
      probe: { reachable: true, paused: false, status: 200 },
    });
    expect(state.tone).toBe('not-setup');
    expect(state.label).toBe('Not tracking');
    expect(state.canPause).toBe(false);
  });

  it('does not show Pause pending when site is already 404 offline', () => {
    const state = deriveHostTileState({
      host: 'github',
      liveUrl: 'https://harishkannanjs.github.io/Pomegranate/',
      pauseFlag: true,
      ghWorkflowState: 'live',
      probe: { reachable: false, paused: false, status: 404 },
    });
    expect(state.label).toBe('Offline (404)');
    expect(state.pending).toBe(false);
    expect(state.showPushApply).toBe(false);
    expect(state.canPause).toBe(true);
  });

  it('handles unconfigured external hosts without showing Pause pending', () => {
    const empty = deriveHostTileState({
      host: 'cloudflare',
      liveUrl: '',
      pauseFlag: false,
      probe: null,
    });
    expect(empty.label).toBe('Not setup');
    expect(empty.canPause).toBe(false);

    const orphaned = deriveHostTileState({
      host: 'cloudflare',
      liveUrl: '',
      pauseFlag: true,
      probe: null,
    });
    expect(orphaned.label).toBe('Not setup');
    expect(orphaned.pending).toBe(false);
    expect(orphaned.showPushApply).toBe(false);
    expect(orphaned.canPause).toBe(true);
  });

  it('covers Pause pending, Paused, Resume pending, Live, Building, Failed, and Unreachable', () => {
    const url = 'https://my-blog.netlify.app/';
    expect(
      deriveHostTileState({
        host: 'netlify',
        liveUrl: url,
        pauseFlag: true,
        probe: { reachable: true, paused: false, status: 200 },
      })
    ).toMatchObject({ tone: 'pending', label: 'Pause pending', pending: true, showPushApply: true });

    expect(
      deriveHostTileState({
        host: 'netlify',
        liveUrl: url,
        pauseFlag: true,
        probe: { reachable: true, paused: true, status: 200 },
      })
    ).toMatchObject({ tone: 'paused', label: 'Paused', pending: false, dimTile: true });

    expect(
      deriveHostTileState({
        host: 'netlify',
        liveUrl: url,
        pauseFlag: false,
        probe: { reachable: true, paused: true, status: 200 },
      })
    ).toMatchObject({ tone: 'pending', label: 'Resume pending', pending: true, showPushApply: true });

    expect(
      deriveHostTileState({
        host: 'netlify',
        liveUrl: url,
        pauseFlag: false,
        probe: { reachable: true, paused: false, status: 200 },
      })
    ).toMatchObject({ tone: 'live', label: 'Live', canPause: true });

    expect(
      deriveHostTileState({
        host: 'github',
        liveUrl: url,
        pauseFlag: false,
        ghWorkflowState: 'building',
        probe: null,
      })
    ).toMatchObject({ tone: 'neutral', label: 'Building' });

    expect(
      deriveHostTileState({
        host: 'github',
        liveUrl: url,
        pauseFlag: false,
        ghWorkflowState: 'failed',
        probe: null,
      })
    ).toMatchObject({ tone: 'not-setup', label: 'Failed' });

    expect(
      deriveHostTileState({
        host: 'vercel',
        liveUrl: url,
        pauseFlag: false,
        probe: { reachable: false, paused: false, status: 502, reason: 'HTTP 502' },
      })
    ).toMatchObject({ tone: 'not-setup', label: 'Unreachable' });
  });
});
