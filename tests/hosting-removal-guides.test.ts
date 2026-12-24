import { describe, it, expect } from 'vitest';
import {
  HOSTING_REMOVAL_GUIDES,
  deriveNetlifySiteName,
  isAllowedGuideUrl,
  removeHostFromProfileData,
  type HostingPlatformId,
} from '../src/lib/hosting-removal-guides';

const ALL_HOSTS: HostingPlatformId[] = ['github', 'netlify', 'vercel', 'cloudflare'];

describe('hosting-removal-guides', () => {
  it('defines >= 3 verified steps, https official doc source, and verified date for every host', () => {
    for (const host of ALL_HOSTS) {
      const guide = HOSTING_REMOVAL_GUIDES[host];
      expect(guide.steps.length).toBeGreaterThanOrEqual(3);
      expect(guide.docUrl.startsWith('https://')).toBe(true);
      expect(guide.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(guide.modalTitle.toLowerCase()).toContain(guide.name.toLowerCase().split(' ')[0]);
      // Main steps must NEVER instruct deleting the GitHub repository
      const stepsJoined = guide.steps.join(' ').toLowerCase();
      expect(stepsJoined).not.toContain('delete your github repository');
      expect(stepsJoined).not.toContain('delete the repository');
    }
  });

  it('enforces strict https host allowlist on all generated URLs', () => {
    expect(isAllowedGuideUrl('https://github.com/alice/blog/settings/pages')).toBe(true);
    expect(isAllowedGuideUrl('https://app.netlify.com/sites/my-blog')).toBe(true);
    expect(isAllowedGuideUrl('https://vercel.com/dashboard')).toBe(true);
    expect(isAllowedGuideUrl('https://dash.cloudflare.com/')).toBe(true);
    expect(isAllowedGuideUrl('http://github.com/alice/blog')).toBe(false);
    expect(isAllowedGuideUrl('https://evil.example.com/github.com')).toBe(false);
    expect(isAllowedGuideUrl('javascript:alert(1)')).toBe(false);

    for (const host of ALL_HOSTS) {
      const guide = HOSTING_REMOVAL_GUIDES[host];
      const url = guide.buildUrl({
        owner: 'harishkannanjs',
        repo: 'Pomegranate',
        savedUrl: 'https://pomegranate-tool.netlify.app/',
      });
      expect(isAllowedGuideUrl(url)).toBe(true);
    }
  });

  it('derives Netlify site name strictly from single-label *.netlify.app URLs and falls back safely', () => {
    expect(deriveNetlifySiteName('https://pomegranate-tool.netlify.app/')).toBe('pomegranate-tool');
    expect(deriveNetlifySiteName('https://a.b.netlify.app/')).toBeNull();
    expect(deriveNetlifySiteName('https://my-custom-domain.com/')).toBeNull();
    expect(deriveNetlifySiteName('javascript:alert(1)')).toBeNull();

    expect(
      HOSTING_REMOVAL_GUIDES.netlify.buildUrl({ savedUrl: 'https://pomegranate-tool.netlify.app/' })
    ).toBe('https://app.netlify.com/sites/pomegranate-tool');
    expect(
      HOSTING_REMOVAL_GUIDES.netlify.buildUrl({ savedUrl: 'https://custom.example.org/' })
    ).toBe('https://app.netlify.com/sites');
    expect(
      HOSTING_REMOVAL_GUIDES.netlify.buildUrl({ savedUrl: 'https://evil"><script>.netlify.app/' })
    ).toBe('https://app.netlify.com/sites');
  });

  it('handles missing or unsafe owner/repo safely for GitHub Pages URL builder', () => {
    expect(HOSTING_REMOVAL_GUIDES.github.buildUrl({})).toBe('https://github.com/');
    expect(HOSTING_REMOVAL_GUIDES.github.buildUrl({ owner: '..', repo: 'etc' })).toBe(
      'https://github.com/'
    );
    expect(
      HOSTING_REMOVAL_GUIDES.github.buildUrl({ owner: 'harishkannanjs', repo: 'Pomegranate' })
    ).toBe('https://github.com/harishkannanjs/Pomegranate/settings/pages');
  });

  it('includes copy-repo warning for Netlify and Vercel', () => {
    expect(HOSTING_REMOVAL_GUIDES.netlify.copyRepoWarning).toMatch(/copy repository/i);
    expect(HOSTING_REMOVAL_GUIDES.vercel.copyRepoWarning).toMatch(/copy repository/i);
  });

  it('removeHostFromProfileData cleans target URL, pause flag, and pause note without touching other hosts', () => {
    const profile = {
      title: 'Test',
      deployTargets: {
        netlify: 'https://my-blog.netlify.app',
        vercel: 'https://my-blog.vercel.app',
        cloudflare: '',
      },
      deployPaused: {
        netlify: true,
        vercel: true,
        github: false,
      },
      deployPausedNotes: {
        netlify: 'Back soon',
        vercel: 'Updating',
      },
    };

    const next = removeHostFromProfileData(profile, 'netlify');
    expect(next.deployTargets.netlify).toBe('');
    expect(next.deployTargets.vercel).toBe('https://my-blog.vercel.app');
    expect(next.deployPaused.netlify).toBeUndefined();
    expect(next.deployPaused.vercel).toBe(true);
    expect(next.deployPausedNotes.netlify).toBeUndefined();
    expect(next.deployPausedNotes.vercel).toBe('Updating');

    // Original object untouched
    expect(profile.deployPaused.netlify).toBe(true);
  });
});
