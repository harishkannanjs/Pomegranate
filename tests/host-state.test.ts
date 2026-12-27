import { describe, it, expect } from 'vitest';
import {
  deriveExternalHostSteps,
  deriveGitHubPagesSteps,
  deriveHostTileState,
  getExternalSignalFingerprint,
  isSignalStaleOrDeleted,
  shouldShowVercelLiveUrlInput,
} from '../src/lib/host-state';

describe('deriveHostTileState (single source of truth)', () => {
  it('marks GitHub Pages Not setup even when stale workflow run succeeded if probe returns 404', () => {
    const state = deriveHostTileState({
      host: 'github',
      liveUrl: 'https://harishkannanjs.github.io/Pomegranate/',
      ghWorkflowState: 'live',
      probe: { reachable: false, status: 404, reason: 'Returned HTTP 404' },
    });
    expect(state.tone).toBe('not-setup');
    expect(state.label).toBe('Not setup');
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
        probe: {
          reachable: true,
          paused: true,
          status: 200,
          reason: 'Paused screen is live (HTTP 200)',
        },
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

  it('surfaces Unverified · add URL, Deployed · add URL (when live-probed), Not setup (when deleted 404), Deploying, and Failed badges', () => {
    expect(
      deriveHostTileState({
        host: 'vercel',
        liveUrl: '',
        externalSignal: {
          state: 'success',
          summary: 'Deployment has completed',
          source: 'status',
          deploymentUrl: 'https://vercel.com/team/proj/dpl',
        },
      })
    ).toMatchObject({ tone: 'neutral', label: 'Unverified · add URL' });

    expect(
      deriveHostTileState({
        host: 'vercel',
        liveUrl: '',
        externalSignal: {
          state: 'success',
          summary: 'Deployment has completed',
          source: 'status',
          deploymentUrl: 'https://vercel.com/team/proj/dpl',
          liveProbe: { reachable: true, status: 200 },
        },
      })
    ).toMatchObject({ tone: 'neutral', label: 'Deployed · add URL' });

    expect(
      deriveHostTileState({
        host: 'vercel',
        liveUrl: '',
        externalSignal: {
          state: 'success',
          summary: 'Deployment has completed',
          source: 'status',
          deploymentUrl: 'https://vercel.com/team/proj/dpl',
          liveProbe: { reachable: false, status: 404, reason: 'Returned HTTP 404' },
        },
      })
    ).toMatchObject({ tone: 'not-setup', label: 'Not setup', isOffline404: true });

    expect(
      deriveHostTileState({
        host: 'vercel',
        liveUrl: '',
        externalSignal: {
          state: 'pending',
          summary: 'Vercel is deploying your app',
          source: 'status',
        },
      })
    ).toMatchObject({ tone: 'neutral', label: 'Deploying' });

    expect(
      deriveHostTileState({
        host: 'netlify',
        liveUrl: '',
        externalSignal: {
          state: 'failure',
          summary: 'Build failed',
          source: 'status',
        },
      })
    ).toMatchObject({ tone: 'not-setup', label: 'Failed' });

    // Live URL probe takes precedence over externalSignal once configured
    expect(
      deriveHostTileState({
        host: 'vercel',
        liveUrl: 'https://my-blog.vercel.app',
        probe: { reachable: true, status: 200 },
        externalSignal: {
          state: 'failure',
          summary: 'Old failure',
          source: 'status',
        },
      })
    ).toMatchObject({ tone: 'live', label: 'Live' });
  });
});

describe('deriveExternalHostSteps (automatic step tracking)', () => {
  it('does not falsely tick Step 2 on an unverified GitHub success status, ticks on liveProbe 200, and clears all ticks on 404', () => {
    const unverified = deriveExternalHostSteps({
      host: 'vercel',
      opened: false,
      liveUrl: '',
      probe: null,
      externalSignal: {
        state: 'success',
        summary: 'Deployment has completed',
        source: 'status',
      },
    });
    expect(unverified['1']).toEqual({ status: 'done', icon: '[✓]' });
    expect(unverified['2']).toEqual({ status: 'pending', icon: '[…]' });
    expect(unverified['3']).toEqual({ status: 'todo', icon: '[ ]' });

    const verifiedLive = deriveExternalHostSteps({
      host: 'vercel',
      opened: false,
      liveUrl: '',
      probe: null,
      externalSignal: {
        state: 'success',
        summary: 'Deployment has completed',
        source: 'status',
        liveProbe: { reachable: true, status: 200 },
      },
    });
    expect(verifiedLive['1']).toEqual({ status: 'done', icon: '[✓]' });
    expect(verifiedLive['2']).toEqual({ status: 'done', icon: '[✓]' });
    expect(verifiedLive['3']).toEqual({ status: 'todo', icon: '[ ]' });

    const deleted404 = deriveExternalHostSteps({
      host: 'vercel',
      opened: true,
      liveUrl: '',
      probe: null,
      externalSignal: {
        state: 'success',
        summary: 'Deployment has completed',
        source: 'status',
        liveProbe: { reachable: false, status: 404, reason: 'Returned HTTP 404' },
      },
    });
    expect(deleted404['1']).toEqual({ status: 'todo', icon: '[ ]' });
    expect(deleted404['2']).toEqual({ status: 'todo', icon: '[ ]' });
    expect(deleted404['3']).toEqual({ status: 'todo', icon: '[ ]' });
  });

  it('builds stable fingerprints and detects deleted stale signals', () => {
    const s1 = {
      state: 'success' as const,
      summary: 'Done',
      source: 'status' as const,
      deploymentUrl: 'https://vercel.com/team/proj/dpl1',
      updatedAt: '2026-12-26T11:37:36Z',
      liveProbe: { reachable: false, status: 404 },
    };
    const s2 = { ...s1, updatedAt: '2026-12-27T12:00:00Z', liveProbe: { reachable: true, status: 200 } };
    expect(getExternalSignalFingerprint(s1)).toBe(
      'status|https://vercel.com/team/proj/dpl1|2026-12-26T11:37:36Z'
    );
    expect(getExternalSignalFingerprint(s1)).not.toBe(getExternalSignalFingerprint(s2));
    expect(getExternalSignalFingerprint({ state: 'none', summary: '', source: 'none' })).toBe('');
    expect(isSignalStaleOrDeleted(s1)).toBe(true);
    expect(isSignalStaleOrDeleted(s2)).toBe(false);
  });

  it('shows pending/failed icons accurately for in-progress and failed builds', () => {
    const pending = deriveExternalHostSteps({
      host: 'vercel',
      opened: true,
      liveUrl: '',
      externalSignal: { state: 'pending', summary: 'Deploying...', source: 'status' },
    });
    expect(pending['1'].status).toBe('done');
    expect(pending['2']).toEqual({ status: 'pending', icon: '[…]' });
    expect(pending['3']).toEqual({ status: 'todo', icon: '[ ]' });

    const failed = deriveExternalHostSteps({
      host: 'cloudflare',
      opened: true,
      liveUrl: '',
      externalSignal: { state: 'failure', summary: 'Failed', source: 'check_run' },
    });
    expect(failed['2']).toEqual({ status: 'failed', icon: '[!]' });
  });

  it('requires HTTP 2xx probe before ticking Step 3 and clears all ticks on HTTP 404', () => {
    const checking = deriveExternalHostSteps({
      host: 'vercel',
      opened: true,
      liveUrl: 'https://my-blog.vercel.app',
      probe: null,
      externalSignal: { state: 'none', summary: '', source: 'none' },
    });
    expect(checking['2']).toEqual({ status: 'todo', icon: '[ ]' });
    expect(checking['3']).toEqual({ status: 'pending', icon: '[…]' });

    const notFound = deriveExternalHostSteps({
      host: 'vercel',
      opened: true,
      liveUrl: 'https://not-real.vercel.app',
      probe: { reachable: false, status: 404, reason: 'Returned HTTP 404' },
      externalSignal: { state: 'success', summary: 'Old deploy', source: 'status' },
    });
    expect(notFound['1']).toEqual({ status: 'todo', icon: '[ ]' });
    expect(notFound['2']).toEqual({ status: 'todo', icon: '[ ]' });
    expect(notFound['3']).toEqual({ status: 'todo', icon: '[ ]' });

    const broken = deriveExternalHostSteps({
      host: 'vercel',
      opened: true,
      liveUrl: 'https://not-real.vercel.app',
      probe: { reachable: false, status: 502, reason: 'HTTP 502' },
      externalSignal: { state: 'none', summary: '', source: 'none' },
    });
    expect(broken['2']).toEqual({ status: 'todo', icon: '[ ]' });
    expect(broken['3']).toEqual({ status: 'failed', icon: '[!]' });

    const live = deriveExternalHostSteps({
      host: 'vercel',
      opened: false,
      liveUrl: 'https://my-blog.vercel.app',
      probe: { reachable: true, status: 200 },
      externalSignal: { state: 'unavailable', summary: 'Rate limited', source: 'none' },
    });
    expect(live['1']).toEqual({ status: 'done', icon: '[✓]' });
    expect(live['2']).toEqual({ status: 'done', icon: '[✓]' });
    expect(live['3']).toEqual({ status: 'done', icon: '[✓]' });
  });
});

describe('shouldShowVercelLiveUrlInput (Vercel slot switching)', () => {
  it('shows the Project Name input before deployment starts or finishes', () => {
    expect(
      shouldShowVercelLiveUrlInput({
        opened: false,
        liveUrl: '',
        probe: null,
        externalSignal: null,
      })
    ).toBe(false);

    expect(
      shouldShowVercelLiveUrlInput({
        opened: true,
        liveUrl: '',
        probe: null,
        externalSignal: { state: 'pending', summary: 'Deploying...', source: 'status' },
      })
    ).toBe(false);
  });

  it('switches to the Saved Live URL input once Steps 1 & 2 succeed even before Step 3 URL entry', () => {
    expect(
      shouldShowVercelLiveUrlInput({
        opened: false,
        liveUrl: '',
        probe: null,
        externalSignal: {
          state: 'success',
          summary: 'Deployment has completed',
          source: 'status',
          liveProbe: { reachable: false, status: 404, reason: 'Returned HTTP 404' },
        },
      })
    ).toBe(false);

    expect(
      shouldShowVercelLiveUrlInput({
        opened: false,
        liveUrl: '',
        probe: null,
        externalSignal: {
          state: 'success',
          summary: 'Deployment has completed',
          source: 'status',
        },
      })
    ).toBe(true);
  });

  it('keeps the Saved Live URL input visible whenever a URL is already saved or probe is live', () => {
    expect(
      shouldShowVercelLiveUrlInput({
        opened: false,
        liveUrl: 'https://pomegranate-eosin.vercel.app/',
        probe: { reachable: false, reason: 'Could not reach site' },
        externalSignal: null,
      })
    ).toBe(true);

    expect(
      shouldShowVercelLiveUrlInput({
        opened: false,
        liveUrl: 'https://pomegranate-eosin.vercel.app/',
        probe: { reachable: true, status: 200 },
        externalSignal: { state: 'success', summary: 'Done', source: 'status' },
      })
    ).toBe(true);
  });

  it('respects explicit manual override for switching between name and URL inputs', () => {
    expect(
      shouldShowVercelLiveUrlInput({
        opened: false,
        liveUrl: '',
        override: 'url',
      })
    ).toBe(true);

    expect(
      shouldShowVercelLiveUrlInput({
        opened: true,
        liveUrl: 'https://pomegranate-eosin.vercel.app/',
        override: 'name',
      })
    ).toBe(false);
  });
});

describe('deriveGitHubPagesSteps (guided re-setup & automatic tracking)', () => {
  it('clears all 4 ticks when GitHub Pages is unpublished (404) and not re-opened', () => {
    const steps = deriveGitHubPagesSteps({
      opened: false,
      hasPages: false,
      ghWorkflowState: 'live',
      probe: { reachable: false, status: 404 },
    });
    expect(steps['1']).toEqual({ status: 'todo', icon: '[ ]' });
    expect(steps['2']).toEqual({ status: 'todo', icon: '[ ]' });
    expect(steps['3']).toEqual({ status: 'todo', icon: '[ ]' });
    expect(steps['4']).toEqual({ status: 'todo', icon: '[ ]' });
  });

  it('tracks Setup click -> Source -> Building -> Live HTTP 200 progression cleanly', () => {
    const clickedSetup = deriveGitHubPagesSteps({
      opened: true,
      hasPages: false,
      ghWorkflowState: 'not_run',
      probe: null,
    });
    expect(clickedSetup['1']).toEqual({ status: 'done', icon: '[✓]' });
    expect(clickedSetup['2']).toEqual({ status: 'pending', icon: '[…]' });
    expect(clickedSetup['3']).toEqual({ status: 'todo', icon: '[ ]' });
    expect(clickedSetup['4']).toEqual({ status: 'todo', icon: '[ ]' });

    const deploying = deriveGitHubPagesSteps({
      opened: true,
      hasPages: true,
      ghWorkflowState: 'building',
      probe: null,
    });
    expect(deploying['1']).toEqual({ status: 'done', icon: '[✓]' });
    expect(deploying['2']).toEqual({ status: 'done', icon: '[✓]' });
    expect(deploying['3']).toEqual({ status: 'pending', icon: '[…]' });
    expect(deploying['4']).toEqual({ status: 'pending', icon: '[…]' });

    const live = deriveGitHubPagesSteps({
      opened: false,
      hasPages: true,
      ghWorkflowState: 'live',
      probe: { reachable: true, status: 200 },
    });
    expect(live['1']).toEqual({ status: 'done', icon: '[✓]' });
    expect(live['2']).toEqual({ status: 'done', icon: '[✓]' });
    expect(live['3']).toEqual({ status: 'done', icon: '[✓]' });
    expect(live['4']).toEqual({ status: 'done', icon: '[✓]' });
  });

  it('does not falsely tick Step 3 from a stale live workflow after re-opening Setup until HTTP 200 responds', () => {
    const reopenedWithStaleWf = deriveGitHubPagesSteps({
      opened: true,
      hasPages: true,
      ghWorkflowState: 'live',
      probe: null,
    });
    expect(reopenedWithStaleWf['1']).toEqual({ status: 'done', icon: '[✓]' });
    expect(reopenedWithStaleWf['2']).toEqual({ status: 'done', icon: '[✓]' });
    expect(reopenedWithStaleWf['3']).toEqual({ status: 'todo', icon: '[ ]' });
    expect(reopenedWithStaleWf['4']).toEqual({ status: 'todo', icon: '[ ]' });
  });

  it('marks Step 3 failed on workflow failure and clears all ticks when hidden', () => {
    const failed = deriveGitHubPagesSteps({
      opened: true,
      hasPages: true,
      ghWorkflowState: 'failed',
      probe: null,
    });
    expect(failed['3']).toEqual({ status: 'failed', icon: '[!]' });

    const hidden = deriveGitHubPagesSteps({
      opened: true,
      hasPages: true,
      ghWorkflowState: 'live',
      probe: { reachable: true, status: 200 },
      hidden: true,
    });
    expect(hidden['1'].icon).toBe('[ ]');
    expect(hidden['2'].icon).toBe('[ ]');
    expect(hidden['3'].icon).toBe('[ ]');
    expect(hidden['4'].icon).toBe('[ ]');
  });
});
