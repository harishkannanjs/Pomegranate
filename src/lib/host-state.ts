/**
 * Pure, zero-dependency, browser-safe state machine for Settings > Deploy hosting tiles.
 * Single source of truth shared by tile badges, pause toggles, inline "Push to apply",
 * manual Check buttons, post-push polling, and the guided Removal modal.
 */

export type HostPlatform = 'github' | 'netlify' | 'vercel' | 'cloudflare';

export type HostBadgeTone = 'live' | 'not-setup' | 'paused' | 'pending' | 'neutral';

export interface HostProbeSnapshot {
  reachable: boolean;
  paused: boolean;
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
  /** Persisted `profile.json.deployPaused[host] === true`. */
  pauseFlag: boolean;
  /** GitHub Actions workflow state (only relevant for host === 'github'). */
  ghWorkflowState?: string;
  /** Result of `/api/check-site`, if probed. */
  probe?: HostProbeSnapshot | null;
}

export interface HostTileState {
  tone: HostBadgeTone;
  label: string;
  statusMsg: string;
  canPause: boolean;
  pauseDisabledReason: string;
  pending: boolean;
  showPushApply: boolean;
  dimTile: boolean;
  /** True when the live site itself is definitely offline (404/410). */
  isOffline404: boolean;
}

export function isOfflineStatus(probe?: HostProbeSnapshot | null): boolean {
  return Boolean(probe && !probe.reachable && (probe.status === 404 || probe.status === 410));
}

export function deriveHostTileState(input: DeriveHostTileInput): HostTileState {
  const { host, liveUrl, hidden = false, pauseFlag, ghWorkflowState = '', probe = null } = input;
  const hasUrl = Boolean(liveUrl && liveUrl.trim());
  const offline404 = isOfflineStatus(probe);
  const livePaused = Boolean(probe?.paused);

  // 1. Explicitly hidden / stopped tracking (e.g., GitHub Pages removed from Pomegranate)
  if (hidden) {
    return {
      tone: 'not-setup',
      label: 'Not tracking',
      statusMsg:
        host === 'github'
          ? 'Tracking removed in Pomegranate. Click Open / Sync Pages to track it again.'
          : 'Tracking removed in Pomegranate.',
      canPause: false,
      pauseDisabledReason: 'Host tracking is removed in Pomegranate.',
      pending: false,
      showPushApply: false,
      dimTile: false,
      isOffline404: offline404,
    };
  }

  // 2. No live URL configured yet (external hosts with empty URL, or GitHub Pages without remote)
  if (!hasUrl) {
    return {
      tone: 'not-setup',
      label: 'Not setup',
      statusMsg: pauseFlag
        ? 'Pause flag is saved, but no live site URL is set yet.'
        : '',
      canPause: pauseFlag, // allow turning off an orphaned pause flag
      pauseDisabledReason: 'Set up and save a live URL first before pausing.',
      pending: false,
      showPushApply: false,
      dimTile: false,
      isOffline404: false,
    };
  }

  // 3. Pause flag is ON
  if (pauseFlag) {
    if (livePaused) {
      return {
        tone: 'paused',
        label: 'Paused',
        statusMsg: 'Live site is serving the paused maintenance page. Turn off and push to resume.',
        canPause: true,
        pauseDisabledReason: '',
        pending: false,
        showPushApply: false,
        dimTile: true,
        isOffline404: false,
      };
    }

    if (offline404) {
      return {
        tone: 'not-setup',
        label: 'Offline (404)',
        statusMsg:
          'Site is already offline (HTTP 404). Pause flag is saved in profile.json if it is republished later.',
        canPause: true, // allow user to clear saved pause flag
        pauseDisabledReason: '',
        pending: false,
        showPushApply: false,
        dimTile: false,
        isOffline404: true,
      };
    }

    return {
      tone: 'pending',
      label: 'Pause pending',
      statusMsg: 'Pause saved to profile.json — click Push to apply. CDN cache can take a few minutes.',
      canPause: true,
      pauseDisabledReason: '',
      pending: true,
      showPushApply: true,
      dimTile: false,
      isOffline404: false,
    };
  }

  // 4. Pause flag is OFF, but live site is still serving the paused maintenance page
  if (livePaused) {
    return {
      tone: 'pending',
      label: 'Resume pending',
      statusMsg: 'Resume saved to profile.json — click Push to apply. CDN cache can take a few minutes.',
      canPause: true,
      pauseDisabledReason: '',
      pending: true,
      showPushApply: true,
      dimTile: false,
      isOffline404: false,
    };
  }

  // 5. Authoritative live probe says HTTP 404 / 410 (e.g., unpublished GitHub Pages or deleted site)
  if (offline404) {
    return {
      tone: 'not-setup',
      label: host === 'github' ? 'Unpublished' : 'Not found',
      statusMsg: `Live site returned HTTP ${probe!.status} (offline / unpublished).`,
      canPause: false,
      pauseDisabledReason: 'Site is already offline (HTTP 404).',
      pending: false,
      showPushApply: false,
      dimTile: false,
      isOffline404: true,
    };
  }

  // 6. Active Actions build/queue on GitHub Pages
  if (host === 'github' && (ghWorkflowState === 'building' || ghWorkflowState === 'queued')) {
    return {
      tone: 'neutral',
      label: ghWorkflowState === 'building' ? 'Building' : 'Queued',
      statusMsg: '',
      canPause: true,
      pauseDisabledReason: '',
      pending: false,
      showPushApply: false,
      dimTile: false,
      isOffline404: false,
    };
  }

  // 7. Live probe confirmed reachable (HTTP 2xx)
  if (probe?.reachable) {
    return {
      tone: 'live',
      label: 'Live',
      statusMsg: '',
      canPause: true,
      pauseDisabledReason: '',
      pending: false,
      showPushApply: false,
      dimTile: false,
      isOffline404: false,
    };
  }

  // 8. GitHub Pages workflow failed or never ran (and site isn't responding 2xx)
  if (host === 'github' && ghWorkflowState === 'failed') {
    return {
      tone: 'not-setup',
      label: 'Failed',
      statusMsg: '',
      canPause: true,
      pauseDisabledReason: '',
      pending: false,
      showPushApply: false,
      dimTile: false,
      isOffline404: false,
    };
  }

  if (host === 'github' && ghWorkflowState === 'not_run') {
    return {
      tone: 'not-setup',
      label: 'Not setup',
      statusMsg: '',
      canPause: false,
      pauseDisabledReason: 'GitHub Pages has not been deployed yet.',
      pending: false,
      showPushApply: false,
      dimTile: false,
      isOffline404: false,
    };
  }

  // 9. Probe explicitly failed / unreachable (non-404 error, DNS, timeout)
  if (probe && !probe.reachable) {
    return {
      tone: 'not-setup',
      label: 'Unreachable',
      statusMsg: probe.reason || '',
      canPause: true,
      pauseDisabledReason: '',
      pending: false,
      showPushApply: false,
      dimTile: false,
      isOffline404: false,
    };
  }

  // 10. Probe hasn't returned yet
  return {
    tone: 'neutral',
    label: 'Checking...',
    statusMsg: '',
    canPause: true,
    pauseDisabledReason: '',
    pending: false,
    showPushApply: false,
    dimTile: false,
    isOffline404: false,
  };
}
