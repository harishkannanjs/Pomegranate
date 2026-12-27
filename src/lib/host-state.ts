/**
 * Pure, zero-dependency, browser-safe state machine for Settings > Deploy hosting tiles.
 * Single source of truth shared by tile badges, manual Check buttons, and the guided Removal modal.
 */

export type HostPlatform = 'github' | 'netlify' | 'vercel' | 'cloudflare';

export type ExternalHostPlatform = 'netlify' | 'vercel' | 'cloudflare';

export type HostBadgeTone = 'live' | 'not-setup' | 'neutral';

export type ExternalDeployState =
  | 'none'
  | 'pending'
  | 'success'
  | 'failure'
  | 'error'
  | 'unavailable';

export interface ExternalDeploySignal {
  state: ExternalDeployState;
  summary: string;
  source: 'status' | 'check_run' | 'none';
  deploymentUrl?: string;
  projectUrl?: string;
  detectedLiveUrl?: string;
  updatedAt?: string;
  context?: string;
  /** Optional HTTP liveness probe of `detectedLiveUrl` when no custom liveUrl is saved. */
  liveProbe?: HostProbeSnapshot | null;
}

export type HostStepStatus = 'done' | 'pending' | 'failed' | 'todo';

export interface HostStepItem {
  status: HostStepStatus;
  icon: '[✓]' | '[…]' | '[!]' | '[ ]';
}

export interface HostProbeSnapshot {
  reachable: boolean;
  paused?: boolean;
  status?: number;
  reason?: string;
  cacheAgeSeconds?: number;
  cacheStatus?: string;
}

export interface DeriveHostTileInput {
  host: HostPlatform;
  liveUrl: string;
  /** True when user explicitly clicked "Remove from Pomegranate" on GitHub Pages. */
  hidden?: boolean;
  /** GitHub Actions workflow state (only relevant for host === 'github'). */
  ghWorkflowState?: string;
  /** Result of `/api/check-site`, if probed. */
  probe?: HostProbeSnapshot | null;
  /** Optional GitHub Commit Status / Check Run signal for external hosts. */
  externalSignal?: ExternalDeploySignal | null;
}

export interface HostTileState {
  tone: HostBadgeTone;
  label: string;
  statusMsg: string;
  /** True when the live site itself is definitely offline (404/410). */
  isOffline404: boolean;
}

function isValidHttpUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isOfflineStatus(probe?: HostProbeSnapshot | null): boolean {
  return Boolean(probe && !probe.reachable && (probe.status === 404 || probe.status === 410));
}

export function getExternalSignalFingerprint(signal?: ExternalDeploySignal | null): string {
  if (!signal || signal.state === 'none' || signal.state === 'unavailable') return '';
  const url = (signal.deploymentUrl || signal.detectedLiveUrl || '').trim();
  const updated = (signal.updatedAt || '').trim();
  if (!url && !updated) return '';
  return `${signal.source}|${url}|${updated}`;
}

export function isSignalStaleOrDeleted(signal?: ExternalDeploySignal | null): boolean {
  return Boolean(signal && isOfflineStatus(signal.liveProbe));
}

export function deriveGitHubPagesSteps(input: {
  opened: boolean;
  hasPages: boolean | null;
  ghWorkflowState: string;
  probe?: HostProbeSnapshot | null;
  hidden?: boolean;
}): Record<'1' | '2' | '3' | '4', HostStepItem> {
  if (input.hidden) {
    return {
      '1': { status: 'todo', icon: '[ ]' },
      '2': { status: 'todo', icon: '[ ]' },
      '3': { status: 'todo', icon: '[ ]' },
      '4': { status: 'todo', icon: '[ ]' },
    };
  }

  const offline404 = isOfflineStatus(input.probe);
  const probeOk = Boolean(input.probe?.reachable && !input.probe.paused);

  // Authoritative 404/410 (not actively re-opening Setup) clears all 4 ticks.
  if (offline404 && !input.opened) {
    return {
      '1': { status: 'todo', icon: '[ ]' },
      '2': { status: 'todo', icon: '[ ]' },
      '3': { status: 'todo', icon: '[ ]' },
      '4': { status: 'todo', icon: '[ ]' },
    };
  }

  const wf = input.ghWorkflowState || '';
  const hasPages = input.hasPages === true;

  const step1Done = input.opened || hasPages || probeOk;

  const step2: HostStepItem =
    hasPages || probeOk
      ? { status: 'done', icon: '[✓]' }
      : input.opened
        ? { status: 'pending', icon: '[…]' }
        : { status: 'todo', icon: '[ ]' };

  // Only mark Step 3 done once HTTP 2xx confirms the site is actually live — a stale
  // `'live'` workflow state from before unpublishing must not falsely tick Step 3.
  const step3: HostStepItem = probeOk
    ? { status: 'done', icon: '[✓]' }
    : wf === 'building' || wf === 'queued'
      ? { status: 'pending', icon: '[…]' }
      : wf === 'failed'
        ? { status: 'failed', icon: '[!]' }
        : { status: 'todo', icon: '[ ]' };

  const step4: HostStepItem = probeOk
    ? { status: 'done', icon: '[✓]' }
    : wf === 'building' || wf === 'queued'
      ? { status: 'pending', icon: '[…]' }
      : offline404 || (input.probe && !input.probe.reachable)
        ? { status: 'failed', icon: '[!]' }
        : { status: 'todo', icon: '[ ]' };

  return {
    '1': { status: step1Done ? 'done' : 'todo', icon: step1Done ? '[✓]' : '[ ]' },
    '2': step2,
    '3': step3,
    '4': step4,
  };
}

export function deriveExternalHostSteps(input: {
  host: ExternalHostPlatform;
  opened: boolean;
  liveUrl: string;
  probe?: HostProbeSnapshot | null;
  externalSignal?: ExternalDeploySignal | null;
}): Record<'1' | '2' | '3', HostStepItem> {
  const hasValidUrl = isValidHttpUrl(input.liveUrl);

  // Authoritative 404/410 probe (saved URL OR discovered deployment URL) clears all tick marks.
  if (isOfflineStatus(input.probe) || (!hasValidUrl && isSignalStaleOrDeleted(input.externalSignal))) {
    return {
      '1': { status: 'todo', icon: '[ ]' },
      '2': { status: 'todo', icon: '[ ]' },
      '3': { status: 'todo', icon: '[ ]' },
    };
  }

  const sig = input.externalSignal?.state ?? 'none';
  const hasProviderSignal = sig !== 'none' && sig !== 'unavailable';
  const probeOk = Boolean(hasValidUrl && input.probe?.reachable);
  const probeFailed = Boolean(hasValidUrl && input.probe && !input.probe.reachable);
  const detectedProbeOk = Boolean(!hasValidUrl && input.externalSignal?.liveProbe?.reachable);

  const step1Done = input.opened || hasValidUrl || hasProviderSignal;

  // Never tick Step 2 solely from a historical immutable GitHub commit status:
  // require a live HTTP 2xx probe (on either the saved URL or discovered deployment URL).
  const step2: HostStepItem =
    probeOk || (sig === 'success' && detectedProbeOk)
      ? { status: 'done', icon: '[✓]' }
      : sig === 'pending' || (sig === 'success' && !probeFailed)
        ? { status: 'pending', icon: '[…]' }
        : sig === 'failure' || sig === 'error'
          ? { status: 'failed', icon: '[!]' }
          : { status: 'todo', icon: '[ ]' };

  const step3: HostStepItem = !hasValidUrl
    ? { status: 'todo', icon: '[ ]' }
    : probeOk
      ? { status: 'done', icon: '[✓]' }
      : probeFailed
        ? { status: 'failed', icon: '[!]' }
        : { status: 'pending', icon: '[…]' };

  return {
    '1': { status: step1Done ? 'done' : 'todo', icon: step1Done ? '[✓]' : '[ ]' },
    '2': step2,
    '3': step3,
  };
}

/**
 * Decides whether the Vercel tile's Saved Live URL slot should show the live URL
 * domain input (true) or the optional pre-deploy Project Name input (false).
 *
 * Switching once a deploy succeeded (and is not deleted 404) avoids a deadlock with
 * Step 3, which can only turn [✓] after the user enters a URL and the live probe succeeds.
 */
export function shouldShowVercelLiveUrlInput(input: {
  opened: boolean;
  liveUrl: string;
  probe?: HostProbeSnapshot | null;
  externalSignal?: ExternalDeploySignal | null;
  override?: 'name' | 'url' | null;
}): boolean {
  if (input.override === 'url') return true;
  if (input.override === 'name') return false;
  if (input.liveUrl && input.liveUrl.trim().length > 0) return true;
  if (isSignalStaleOrDeleted(input.externalSignal)) return false;
  if (input.externalSignal?.liveProbe?.reachable) return true;
  if (input.externalSignal?.state === 'success') return true;
  const steps = deriveExternalHostSteps({
    host: 'vercel',
    opened: input.opened,
    liveUrl: input.liveUrl,
    probe: input.probe,
    externalSignal: input.externalSignal,
  });
  return steps['1'].status === 'done' && steps['2'].status === 'done';
}

export function deriveHostTileState(input: DeriveHostTileInput): HostTileState {
  const {
    host,
    liveUrl,
    hidden = false,
    ghWorkflowState = '',
    probe = null,
    externalSignal = null,
  } = input;
  const hasUrl = Boolean(liveUrl && liveUrl.trim());
  const offline404 = isOfflineStatus(probe);

  // 1. Explicitly hidden / stopped tracking (e.g., GitHub Pages removed from Pomegranate)
  if (hidden) {
    return {
      tone: 'not-setup',
      label: 'Not tracking',
      statusMsg:
        host === 'github'
          ? 'Tracking removed in Pomegranate. Click Setup in GitHub Pages to track it again.'
          : 'Tracking removed in Pomegranate.',
      isOffline404: offline404,
    };
  }

  // 2. No live URL configured yet (external hosts with empty URL, or GitHub Pages without remote)
  if (!hasUrl) {
    if (host !== 'github' && externalSignal) {
      if (isSignalStaleOrDeleted(externalSignal)) {
        return {
          tone: 'not-setup',
          label: 'Not setup',
          statusMsg: `Previous deployment URL returned HTTP ${externalSignal.liveProbe?.status ?? 404} (project appears deleted).`,
          isOffline404: true,
        };
      }
      if (externalSignal.state === 'success') {
        if (externalSignal.liveProbe?.reachable) {
          return {
            tone: 'neutral',
            label: 'Deployed · add URL',
            statusMsg:
              externalSignal.summary ||
              'Live deployment confirmed — paste/save your URL below to finish setup.',
            isOffline404: false,
          };
        }
        return {
          tone: 'neutral',
          label: 'Unverified · add URL',
          statusMsg:
            'GitHub shows a past deploy, but live status is unverified. Paste your URL or click Refresh.',
          isOffline404: false,
        };
      }
      if (externalSignal.state === 'pending') {
        return {
          tone: 'neutral',
          label: 'Deploying',
          statusMsg: externalSignal.summary || 'Deployment in progress on GitHub.',
          isOffline404: false,
        };
      }
      if (externalSignal.state === 'failure' || externalSignal.state === 'error') {
        return {
          tone: 'not-setup',
          label: 'Failed',
          statusMsg: externalSignal.summary || 'Latest deployment failed on GitHub.',
          isOffline404: false,
        };
      }
    }
    return {
      tone: 'not-setup',
      label: 'Not setup',
      statusMsg: '',
      isOffline404: false,
    };
  }

  // 3. Authoritative live probe says HTTP 404 / 410 (e.g., unpublished GitHub Pages or deleted site)
  if (offline404) {
    return {
      tone: 'not-setup',
      label: 'Not setup',
      statusMsg: `Live site returned HTTP ${probe!.status} (not found / removed).`,
      isOffline404: true,
    };
  }

  // 4. Active Actions build/queue on GitHub Pages
  if (host === 'github' && (ghWorkflowState === 'building' || ghWorkflowState === 'queued')) {
    return {
      tone: 'neutral',
      label: ghWorkflowState === 'building' ? 'Building' : 'Queued',
      statusMsg: '',
      isOffline404: false,
    };
  }

  // 5. Live probe confirmed reachable (HTTP 2xx) — distinguish paused maintenance screen
  if (probe?.reachable) {
    if (probe.paused) {
      return {
        tone: 'neutral',
        label: 'Paused (live)',
        statusMsg: probe.reason || 'Paused maintenance screen is live.',
        isOffline404: false,
      };
    }
    return {
      tone: 'live',
      label: 'Live',
      statusMsg: '',
      isOffline404: false,
    };
  }

  // 6. GitHub Pages workflow failed or never ran (and site isn't responding 2xx)
  if (host === 'github' && ghWorkflowState === 'failed') {
    return {
      tone: 'not-setup',
      label: 'Failed',
      statusMsg: '',
      isOffline404: false,
    };
  }

  if (host === 'github' && ghWorkflowState === 'not_run') {
    return {
      tone: 'not-setup',
      label: 'Not setup',
      statusMsg: '',
      isOffline404: false,
    };
  }

  // 7. Probe explicitly failed / unreachable (non-404 error, DNS, timeout)
  if (probe && !probe.reachable) {
    return {
      tone: 'not-setup',
      label: 'Unreachable',
      statusMsg: probe.reason || '',
      isOffline404: false,
    };
  }

  // 8. Probe hasn't returned yet
  return {
    tone: 'neutral',
    label: 'Checking...',
    statusMsg: '',
    isOffline404: false,
  };
}
