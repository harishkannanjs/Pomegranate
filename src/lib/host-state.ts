/**
 * Pure, zero-dependency, browser-safe state machine for Settings > Deploy hosting tiles.
 * Single source of truth shared by tile badges, manual Check buttons, and the guided Removal modal.
 */

export type HostPlatform = 'github' | 'netlify' | 'vercel' | 'cloudflare';

export type HostBadgeTone = 'live' | 'not-setup' | 'neutral';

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
}

export interface HostTileState {
  tone: HostBadgeTone;
  label: string;
  statusMsg: string;
  /** True when the live site itself is definitely offline (404/410). */
  isOffline404: boolean;
}

export function isOfflineStatus(probe?: HostProbeSnapshot | null): boolean {
  return Boolean(probe && !probe.reachable && (probe.status === 404 || probe.status === 410));
}

export function deriveHostTileState(input: DeriveHostTileInput): HostTileState {
  const { host, liveUrl, hidden = false, ghWorkflowState = '', probe = null } = input;
  const hasUrl = Boolean(liveUrl && liveUrl.trim());
  const offline404 = isOfflineStatus(probe);

  // 1. Explicitly hidden / stopped tracking (e.g., GitHub Pages removed from Pomegranate)
  if (hidden) {
    return {
      tone: 'not-setup',
      label: 'Not tracking',
      statusMsg:
        host === 'github'
          ? 'Tracking removed in Pomegranate. Click Open / Sync Pages to track it again.'
          : 'Tracking removed in Pomegranate.',
      isOffline404: offline404,
    };
  }

  // 2. No live URL configured yet (external hosts with empty URL, or GitHub Pages without remote)
  if (!hasUrl) {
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
      label: host === 'github' ? 'Unpublished' : 'Not found',
      statusMsg: `Live site returned HTTP ${probe!.status} (offline / unpublished).`,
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
