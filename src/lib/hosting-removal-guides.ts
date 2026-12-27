/**
 * Single data module for guided "Remove / Unpublish" flows per hosting platform.
 * Every menu name, button label, and URL is grounded in official docs verified on 2026-12-24.
 * Zero secrets, zero platform tokens, zero HTML string concatenation.
 */

export type HostingPlatformId = 'github' | 'netlify' | 'vercel' | 'cloudflare';

export const ALLOWED_GUIDE_HOSTS = new Set([
  'github.com',
  'app.netlify.com',
  'vercel.com',
  'dash.cloudflare.com',
]);

export interface HostingLinkContext {
  owner?: string | null;
  repo?: string | null;
  savedUrl?: string | null;
}

export interface HostingRemovalGuide {
  id: HostingPlatformId;
  name: string;
  triggerLabel: string;
  modalTitle: string;
  summary: string;
  primaryButtonLabel: string;
  steps: string[];
  notes: string[];
  copyRepoWarning?: string;
  docUrl: string;
  docLabel: string;
  lastVerified: string;
  buildUrl: (ctx: HostingLinkContext) => string;
}

const SAFE_GH_SEGMENT = /^[a-zA-Z0-9._-]+$/;
const SAFE_NETLIFY_SITE = /^[a-z0-9-]+$/;

export function isAllowedGuideUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  return ALLOWED_GUIDE_HOSTS.has(parsed.hostname.toLowerCase());
}

export function deriveNetlifySiteName(savedUrl?: string | null): string | null {
  if (!savedUrl || typeof savedUrl !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(savedUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  const suffix = '.netlify.app';
  if (!host.endsWith(suffix)) return null;
  const sub = host.slice(0, -suffix.length);
  if (!sub || sub.includes('.') || !SAFE_NETLIFY_SITE.test(sub)) return null;
  return sub;
}

export function assertSafeGuideUrl(url: string, fallback: string): string {
  return isAllowedGuideUrl(url) ? url : fallback;
}

export const HOSTING_REMOVAL_GUIDES: Record<HostingPlatformId, HostingRemovalGuide> = {
  github: {
    id: 'github',
    name: 'GitHub Pages',
    triggerLabel: 'Unpublish GitHub Pages',
    modalTitle: 'Unpublish GitHub Pages site',
    summary:
      'Turns off the published website on GitHub Pages. Your GitHub repository, code, and writing stay untouched.',
    primaryButtonLabel: 'Open GitHub Pages settings',
    steps: [
      'Click **Open GitHub Pages settings** below to jump straight to **Settings → Pages**.',
      'Next to *"Your site is live at..."*, click **`...`** → **Unpublish site** to take it offline immediately.',
      'Under **Build and deployment → Source**, switch from **GitHub Actions** to **Deploy from a branch → None**, then click **Save** so future pushes do not republish it.',
      'Return here and click **Check** below (GitHub may take ~1–2 minutes to return 404).',
    ],
    notes: [
      'If you only click **Unpublish site**, the next push or workflow run can publish the site again.',
      'Your repository URL and all blog posts remain safe on GitHub.',
    ],
    docUrl:
      'https://docs.github.com/en/pages/getting-started-with-github-pages/unpublishing-a-github-pages-site',
    docLabel: 'GitHub Pages docs',
    lastVerified: '2026-12-24',
    buildUrl: (ctx) => {
      const owner = (ctx.owner || '').trim();
      const repo = (ctx.repo || '').trim();
      if (
        owner &&
        repo &&
        owner !== '.' &&
        owner !== '..' &&
        repo !== '.' &&
        repo !== '..' &&
        SAFE_GH_SEGMENT.test(owner) &&
        SAFE_GH_SEGMENT.test(repo)
      ) {
        const candidate = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/settings/pages`;
        return assertSafeGuideUrl(candidate, 'https://github.com/');
      }
      return 'https://github.com/';
    },
  },

  netlify: {
    id: 'netlify',
    name: 'Netlify',
    triggerLabel: 'Remove from Pomegranate',
    modalTitle: 'Remove Netlify site',
    summary:
      'Deletes the hosted site on Netlify when you follow the steps below. Your real GitHub repository and writing stay untouched.',
    primaryButtonLabel: 'Open Netlify to delete it',
    steps: [
      'Click **Open Netlify to delete it** below and select your site if prompted.',
      'In the left sidebar, click **Project configuration** (shown as **Site configuration** in older views), then open the **Configuration** tab.',
      'Scroll to **Danger zone** at the bottom and click **Delete this site** (or **Disable project** to take it offline temporarily).',
      'Type your site name to confirm deletion, then return here and click **Check** below.',
    ],
    notes: [
      'Deleting the Netlify site does NOT remove custom domain DNS records at your registrar.',
      'The link jumps to the site page only when your saved URL is `<name>.netlify.app`; otherwise it opens your Netlify sites list.',
    ],
    copyRepoWarning:
      'If you originally used Netlify’s `start/deploy` button, Netlify created a separate copy repository in your GitHub account (for example `Pomegranate-9b804`). Deleting the Netlify site does NOT delete that copy repo.',
    docUrl: 'https://docs.netlify.com/manage/projects/manage-project-overview/',
    docLabel: 'Netlify docs',
    lastVerified: '2026-12-24',
    buildUrl: (ctx) => {
      const siteName = deriveNetlifySiteName(ctx.savedUrl);
      if (siteName) {
        return assertSafeGuideUrl(
          `https://app.netlify.com/sites/${encodeURIComponent(siteName)}`,
          'https://app.netlify.com/sites'
        );
      }
      return 'https://app.netlify.com/sites';
    },
  },

  vercel: {
    id: 'vercel',
    name: 'Vercel',
    triggerLabel: 'Remove from Pomegranate',
    modalTitle: 'Remove Vercel site',
    summary:
      'Deletes the hosted project on Vercel when you follow the steps below. Your GitHub repository and writing stay untouched.',
    primaryButtonLabel: 'Open Vercel to delete it',
    steps: [
      'Click **Open Vercel to delete it** below, pick the right account/team, and select your project.',
      'Click **Settings** in the top navigation bar — you will land on the **General** tab.',
      'Scroll to **Delete Project** at the bottom, click **Delete**, and type the project name to confirm.',
      'Return here and click **Check** below.',
    ],
    notes: [
      'After deletion, any custom domain DNS records you created stay until you remove or reassign them.',
      'Pomegranate opens your general Vercel dashboard because team slugs cannot be guessed safely.',
    ],
    copyRepoWarning:
      'If you originally used Vercel’s `new/clone` button, Vercel may have created a separate copy repository in your GitHub account. Deleting the Vercel project does NOT delete that copy repo.',
    docUrl: 'https://vercel.com/docs/projects/manage-projects',
    docLabel: 'Vercel docs',
    lastVerified: '2026-12-24',
    buildUrl: () => 'https://vercel.com/dashboard',
  },

  cloudflare: {
    id: 'cloudflare',
    name: 'Cloudflare Pages',
    triggerLabel: 'Remove from Pomegranate',
    modalTitle: 'Remove Cloudflare Pages site',
    summary:
      'Deletes the Pages project on Cloudflare when you follow the steps below. Your GitHub repository and writing stay untouched.',
    primaryButtonLabel: 'Open Cloudflare to delete it',
    steps: [
      'Click **Open Cloudflare to delete it** below and select **Workers & Pages** in the left sidebar.',
      'Open the **Pages** tab and click the project you want to remove.',
      'Go to **Settings → General**, scroll to the bottom, and click **Delete project** to confirm.',
      'Return here and click **Check** below.',
    ],
    notes: [
      'Known Cloudflare limit (error `8000076`): projects with **more than 100 deployments** may refuse deletion until older deployments are removed from the **Deployments** tab (or via API / `wrangler pages project delete`).',
      'Pomegranate opens the main Cloudflare dashboard because account IDs cannot be guessed safely.',
    ],
    docUrl: 'https://developers.cloudflare.com/pages/configuration/project-settings/',
    docLabel: 'Cloudflare Pages docs',
    lastVerified: '2026-12-24',
    buildUrl: () => 'https://dash.cloudflare.com/',
  },
};

export function getHostingRemovalGuide(host: HostingPlatformId): HostingRemovalGuide {
  return HOSTING_REMOVAL_GUIDES[host];
}

/**
 * Pure helper to remove a host's saved live URL from a profile.json object
 * without mutating other hosts.
 */
export function removeHostFromProfileData(
  profile: Record<string, any>,
  host: HostingPlatformId
): Record<string, any> {
  const next: Record<string, any> = { ...profile };

  if (host !== 'github' && next.deployTargets && typeof next.deployTargets === 'object') {
    const dt = { ...next.deployTargets };
    dt[host] = '';
    next.deployTargets = dt;
  }

  return next;
}
