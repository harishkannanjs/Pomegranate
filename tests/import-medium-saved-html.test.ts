import { describe, it, expect, beforeEach } from 'vitest';
import {
  BROWSER_USER_AGENT,
  IMPORTER_USER_AGENT,
  MAX_SAVED_HTML_BYTES,
  clearRobotsCache,
  discoverImportSource,
  extractMediumPostFromHtml,
  extractMediumPostFromLegacyJson,
  fetchAndConvertPost,
  parseRobotsTxt,
} from '../src/lib/import/index';

const MEDIUM_URL = 'https://medium.com/the-liberators/my-favorite-developer-blogs-4411d8c8dddd';
const MEDIUM_ID = '4411d8c8dddd';

function apolloHtml(options: { locked?: boolean; secret?: string } = {}): string {
  const secret = options.secret || 'Secret body text should never be extracted.';
  const paragraphs = [
    { type: 'H3', text: 'My Favorite Developer Blogs' },
    { type: 'H4', text: 'The more ideas you read about, the better your code becomes' },
    {
      type: 'P',
      text: 'I love coding and reading about how other people build software.',
      markups: [
        { type: 'STRONG', start: 0, end: 13 },
        { type: 'A', start: 18, end: 25, href: 'https://example.com/reading' },
      ],
    },
    { type: 'IMG', metadata: { id: '1*diagram.png', alt: 'A diagram' } },
    {
      type: 'P',
      text: secret,
    },
    {
      type: 'P',
      text: 'Another substantial paragraph with useful reading recommendations and notes.',
    },
    { type: 'ULI', text: 'First list item' },
    { type: 'ULI', text: 'Second list item' },
    { type: 'PRE', text: 'console.log("hello")', codeBlockMetadata: { lang: 'ts' } },
  ];

  const state: Record<string, any> = {
    ROOT_QUERY: {
      [`postResult({"id":"${MEDIUM_ID}"})`]: { __ref: `Post:${MEDIUM_ID}` },
    },
    [`Post:${MEDIUM_ID}`]: {
      __typename: 'Post',
      title: 'My Favorite Developer Blogs',
      firstPublishedAt: 1654502484202,
      latestPublishedAt: 1654502484202,
      canonicalUrl: MEDIUM_URL,
      tags: [{ __ref: 'Tag:software-development' }],
      isLockedPreviewOnly: Boolean(options.locked),
      isMarkedPaywallOnly: false,
      isLocked: false,
      lockedSource: 'LOCKED_POST_SOURCE_NONE',
      [`content({"id":"${MEDIUM_ID}"})`]: { __ref: `Content:${MEDIUM_ID}` },
    },
    [`Content:${MEDIUM_ID}`]: {
      isLockedPreviewOnly: Boolean(options.locked),
      bodyModel: {
        paragraphs: paragraphs.map((_, index) => ({ __ref: `Paragraph:${index}` })),
      },
    },
    'Tag:software-development': {
      displayTitle: 'Software Development',
      normalizedTagSlug: 'software-development',
    },
  };
  paragraphs.forEach((paragraph, index) => {
    state[`Paragraph:${index}`] = paragraph;
  });

  return `<!doctype html><html><head><title>My Favorite Developer Blogs</title></head><body><script>window.__APOLLO_STATE__ = ${JSON.stringify(
    state
  )};</script></body></html>`;
}

function legacyJson(options: { locked?: boolean; secret?: string } = {}): string {
  const secret = options.secret || 'Legacy secret body text should never be extracted.';
  const value = {
    title: 'Legacy Medium Post',
    isLockedPreviewOnly: Boolean(options.locked),
    isMarkedPaywallOnly: false,
    latestPublishedAt: 1654502484202,
    canonicalUrl: 'https://medium.com/example/legacy-12345678',
    virtuals: {
      subtitle: 'A legacy subtitle',
      wordCount: 25,
      tags: [{ displayTitle: 'Legacy' }],
    },
    content: {
      bodyModel: {
        paragraphs: [
          { type: 3, text: 'Legacy Medium Post' },
          {
            type: 1,
            text: 'This is a legacy body with enough words for the reader.',
            markups: [{ type: 1, start: 0, end: 4 }],
          },
          { type: 1, text: secret },
        ],
      },
    },
  };
  return '])}while(1);</x>' + JSON.stringify({ payload: { value } });
}

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/html' } });
}

function mockMediumFetch(seen: Array<{ url: string; userAgent: string }>, page: Response) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers = (init?.headers || {}) as Record<string, string>;
    seen.push({ url, userAgent: headers['User-Agent'] || '' });
    if (url === 'https://medium.com/robots.txt') {
      return new Response('User-agent: *\nAllow: /\n', { status: 200 });
    }
    if (url.includes('/feed/')) return new Response('Not found', { status: 404 });
    if (url === MEDIUM_URL) return page;
    if (url.startsWith(`${MEDIUM_URL}?format=json`)) {
      return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('Not found', { status: 404 });
  };
}

const mediumFetchOptions = (seen: Array<{ url: string; userAgent: string }>, page: Response) => ({
  resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
  fetchFn: mockMediumFetch(seen, page) as typeof fetch,
  spacingMs: 0,
});

describe('Medium structured extraction', () => {
  it('maps Apollo paragraphs, markups, images, tags, dates, and code blocks', () => {
    const result = extractMediumPostFromHtml(apolloHtml(), MEDIUM_URL);
    expect(result).not.toBeNull();
    expect(result!.isLocked).toBe(false);
    expect(result!.post.title).toBe('My Favorite Developer Blogs');
    expect(result!.post.pubDate).toBe('2022-06-06');
    expect(result!.post.tags).toEqual(['Software Development']);
    expect(result!.post.markdown).toContain('**I love coding**');
    expect(result!.post.markdown).toContain('[reading](https://example.com/reading)');
    expect(result!.post.markdown).toContain(
      '![A diagram](https://miro.medium.com/v2/resize:fit:2000/1*diagram.png)'
    );
    expect(result!.post.markdown).toContain('```ts');
    expect(result!.post.markdown).toContain('console.log("hello")');
    expect(result!.post.markdown).toContain('First list item');
    expect(result!.post.markdown).toContain('Second list item');
    expect(result!.post.markdown).not.toContain('My Favorite Developer Blogs\n\nMy Favorite');
  });

  it('refuses a locked Apollo post without reading its body text', () => {
    const result = extractMediumPostFromHtml(
      apolloHtml({ locked: true, secret: 'PAYWALLED BODY MUST NOT LEAK' }),
      MEDIUM_URL
    );
    expect(result?.isLocked).toBe(true);
    expect(result?.post.markdown).toBe('');
    expect(JSON.stringify(result)).not.toContain('PAYWALLED BODY MUST NOT LEAK');
  });

  it('maps unlocked legacy JSON and refuses locked legacy JSON without body text', () => {
    const unlocked = extractMediumPostFromLegacyJson(legacyJson(), MEDIUM_URL);
    expect(unlocked?.isLocked).toBe(false);
    expect(unlocked?.post.title).toBe('Legacy Medium Post');
    expect(unlocked?.post.markdown).toContain('**This** is a legacy body');
    expect(unlocked?.post.tags).toEqual(['Legacy']);

    const locked = extractMediumPostFromLegacyJson(
      legacyJson({ locked: true, secret: 'LEGACY PAYWALLED BODY MUST NOT LEAK' }),
      MEDIUM_URL
    );
    expect(locked?.isLocked).toBe(true);
    expect(locked?.post.markdown).toBe('');
    expect(JSON.stringify(locked)).not.toContain('LEGACY PAYWALLED BODY MUST NOT LEAK');
  });
});

describe('Medium discovery gating and blockers', () => {
  beforeEach(() => clearRobotsCache());

  it('uses the browser UA only for the rights-confirmed single Medium article; feed and robots stay honest', async () => {
    const seen: Array<{ url: string; userAgent: string }> = [];
    const events: any[] = [];
    const res = await discoverImportSource({
      url: MEDIUM_URL,
      rightsConfirmed: true,
      emit: (e) => events.push(e),
      fetchOptions: mediumFetchOptions(seen, htmlResponse(apolloHtml())),
    });

    expect(res.posts).toHaveLength(1);
    expect(res.posts[0].title).toBe('My Favorite Developer Blogs');
    expect(res.posts[0].cachedMarkdown).toContain('**I love coding**');
    expect(res.posts[0].imageCount).toBe(1);

    const robots = seen.find((r) => r.url === 'https://medium.com/robots.txt');
    const feed = seen.find((r) => r.url === 'https://medium.com/feed/the-liberators');
    const page = seen.find((r) => r.url === MEDIUM_URL);
    expect(robots?.userAgent).toBe(IMPORTER_USER_AGENT);
    expect(feed?.userAgent).toBe(IMPORTER_USER_AGENT);
    expect(page?.userAgent).toBe(BROWSER_USER_AGENT);
  });

  it('does not request a single Medium article without the rights checkbox', async () => {
    const seen: Array<{ url: string; userAgent: string }> = [];
    const events: any[] = [];
    const res = await discoverImportSource({
      url: MEDIUM_URL,
      rightsConfirmed: false,
      emit: (e) => events.push(e),
      fetchOptions: mediumFetchOptions(seen, htmlResponse(apolloHtml())),
    });

    expect(res.posts).toHaveLength(0);
    expect(seen.some((r) => r.url === MEDIUM_URL)).toBe(false);
    expect(events.some((e) => e.type === 'warning' && String(e.message).includes('rights'))).toBe(
      true
    );
  });

  it('stops at a bot challenge, does not retry, and never asks legacy JSON for locked text', async () => {
    const seen: Array<{ url: string; userAgent: string }> = [];
    const events: any[] = [];
    const res = await discoverImportSource({
      url: MEDIUM_URL,
      rightsConfirmed: true,
      emit: (e) => events.push(e),
      fetchOptions: mediumFetchOptions(
        seen,
        htmlResponse('<html><title>Just a moment...</title><body>cf_chl_opt</body></html>', 403)
      ),
    });

    expect(res.posts).toHaveLength(0);
    expect(seen.filter((r) => r.url === MEDIUM_URL)).toHaveLength(1);
    expect(seen.some((r) => r.url.includes('format=json'))).toBe(false);
    expect(
      events.some(
        (e) =>
          e.type === 'warning' &&
          String(e.message).includes('bot-protection') &&
          String(e.message).includes('Saved page HTML')
      )
    ).toBe(true);
  });

  it('refuses a locked Medium page before any legacy JSON request', async () => {
    const seen: Array<{ url: string; userAgent: string }> = [];
    const events: any[] = [];
    const res = await discoverImportSource({
      url: MEDIUM_URL,
      rightsConfirmed: true,
      emit: (e) => events.push(e),
      fetchOptions: mediumFetchOptions(
        seen,
        htmlResponse(apolloHtml({ locked: true, secret: 'MEMBER ONLY BODY' }))
      ),
    });

    expect(res.posts).toHaveLength(0);
    expect(seen.some((r) => r.url.includes('format=json'))).toBe(false);
    expect(
      events.some((e) => e.type === 'warning' && String(e.message).includes('member-only'))
    ).toBe(true);
    expect(JSON.stringify(events)).not.toContain('MEMBER ONLY BODY');
  });
});

describe('Saved HTML and explicit User-Agent rules', () => {
  beforeEach(() => clearRobotsCache());

  it('keeps bot-only Disallow groups out of the wildcard robots group', () => {
    const policy = parseRobotsTxt(
      [
        'User-Agent: *',
        'Disallow: /m/',
        'Disallow: /media/',
        'Allow: /',
        '',
        'User-Agent: GPTBot',
        'User-Agent: ClaudeBot',
        'Disallow: /',
        'Allow: /about',
        'Sitemap: https://medium.com/sitemap/sitemap.xml',
      ].join('\n'),
      'https://medium.com'
    );
    expect(policy.disallows).toContain('/m/');
    expect(policy.disallows).not.toContain('/');
    expect(policy.sitemaps).toEqual(['https://medium.com/sitemap/sitemap.xml']);
  });

  it('keeps a disallow that follows a crawl-delay directive', () => {
    const policy = parseRobotsTxt(
      ['User-Agent: *', 'Crawl-delay: 5', 'Disallow: /private/'].join('\n'),
      'https://example.test'
    );
    expect(policy.disallows).toEqual(['/private/']);
  });

  it('matches a versioned importer user-agent group in robots.txt', () => {
    const policy = parseRobotsTxt(
      [
        'User-Agent: *',
        'Allow: /',
        '',
        'User-Agent: PomegranateImporter/1.0',
        'Disallow: /private/',
      ].join('\n'),
      'https://example.test'
    );
    expect(policy.disallows).toEqual(['/private/']);
    expect(policy.allows).toEqual([]);
  });

  it('keeps direct feed discovery on the honest importer UA even with rights confirmed', async () => {
    const seen: Array<{ url: string; userAgent: string }> = [];
    const feed = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Feed</title><item><title>Feed Post</title><link>https://example.test/blog/feed-post</link><pubDate>Mon, 01 Sep 2026 09:00:00 GMT</pubDate><content:encoded><![CDATA[<p>Feed body with enough words to import cleanly into the blog.</p>]]></content:encoded></item></channel></rss>`;
    const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      const headers = (init?.headers || {}) as Record<string, string>;
      seen.push({ url, userAgent: headers['User-Agent'] || '' });
      return new Response(feed, {
        status: 200,
        headers: { 'Content-Type': 'application/rss+xml' },
      });
    };

    const res = await discoverImportSource({
      url: 'https://example.test/feed.xml',
      rightsConfirmed: true,
      emit: () => {},
      fetchOptions: {
        resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: mockFetch as typeof fetch,
        spacingMs: 0,
      },
    });
    expect(res.posts).toHaveLength(1);
    expect(seen[0].userAgent).toBe(IMPORTER_USER_AGENT);
    expect(seen.some((r) => r.userAgent === BROWSER_USER_AGENT)).toBe(false);
  });

  it('honors robots.txt for direct feed and sitemap URLs', async () => {
    const seen: string[] = [];
    const mockFetch = async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      seen.push(url);
      if (url === 'https://example.test/robots.txt') {
        return new Response('User-agent: *\nDisallow: /feed.xml\nDisallow: /sitemap.xml\n', {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        });
      }
      return new Response('should not be fetched', { status: 200 });
    };
    const fetchOptions = {
      resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchFn: mockFetch as typeof fetch,
      spacingMs: 0,
    };

    await expect(
      discoverImportSource({
        url: 'https://example.test/feed.xml',
        emit: () => {},
        fetchOptions,
      })
    ).rejects.toThrow(/robots\.txt/i);

    await expect(
      discoverImportSource({
        url: 'https://example.test/sitemap.xml',
        emit: () => {},
        fetchOptions,
      })
    ).rejects.toThrow(/robots\.txt/i);

    expect(seen).not.toContain('https://example.test/feed.xml');
    expect(seen).not.toContain('https://example.test/sitemap.xml');
  });

  it('uses the browser UA in the fetch-post fallback only after rights and reuses the Medium adapter', async () => {
    const seen: Array<{ url: string; userAgent: string }> = [];
    const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      const headers = (init?.headers || {}) as Record<string, string>;
      seen.push({ url, userAgent: headers['User-Agent'] || '' });
      if (url === 'https://medium.com/robots.txt') {
        return new Response('User-agent: *\nAllow: /\n', { status: 200 });
      }
      if (url === MEDIUM_URL) return htmlResponse(apolloHtml());
      return new Response('Not found', { status: 404 });
    };
    const fetchOptions = {
      resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchFn: mockFetch as typeof fetch,
      spacingMs: 0,
    };

    const withRights = await fetchAndConvertPost(
      { url: MEDIUM_URL, rightsConfirmed: true },
      fetchOptions
    );
    expect(withRights.markdown).toContain('**I love coding**');
    expect(withRights.frontmatter.title).toBe('My Favorite Developer Blogs');
    expect(seen.find((r) => r.url === MEDIUM_URL)?.userAgent).toBe(BROWSER_USER_AGENT);

    seen.length = 0;
    clearRobotsCache();
    const withoutRights = await fetchAndConvertPost({ url: MEDIUM_URL }, fetchOptions);
    expect(withoutRights.markdown).toContain('**I love coding**');
    expect(seen.find((r) => r.url === MEDIUM_URL)?.userAgent).toBe(IMPORTER_USER_AGENT);
  });

  it('refuses a locked Medium page in the fetch-post fallback', async () => {
    const seen: Array<{ url: string; userAgent: string }> = [];
    await expect(
      fetchAndConvertPost(
        { url: MEDIUM_URL, rightsConfirmed: true },
        mediumFetchOptions(
          seen,
          htmlResponse(apolloHtml({ locked: true, secret: 'FALLBACK PAYWALLED BODY' }))
        )
      )
    ).rejects.toThrow(/member-only/i);
    expect(seen.some((r) => r.url.includes('format=json'))).toBe(false);
  });

  it('sanitizes saved HTML and sends it through the same rights gate', async () => {
    const events: any[] = [];
    const body = `<!doctype html><html><head><title>Saved Post</title>
      <script>window.__APOLLO_STATE__ = null;</script></head><body>
      <article><h1>Saved Post</h1>
      <p onclick="alert(1)">This saved article has enough words to clear the minimum threshold and contains a <a href="/relative">relative link</a>.</p>
      <p>Another paragraph with useful content for the reader, including an image <img src="https://example.com/pic.png" alt="pic" />.</p>
      <script>alert('xss')</script></article></body></html>`;
    const res = await discoverImportSource({
      html: body,
      url: 'https://example.com/blog/saved-post',
      savedHtmlFilename: 'saved.html',
      rightsConfirmed: true,
      emit: (e) => events.push(e),
    });

    expect(res.posts).toHaveLength(1);
    expect(res.posts[0].title).toBe('Saved Post');
    expect(res.posts[0].cachedMarkdown).toContain('[relative link](https://example.com/relative)');
    expect(res.posts[0].cachedMarkdown).not.toContain('<script');
    expect(res.posts[0].cachedMarkdown).not.toContain('onclick');
    expect(res.posts[0].cachedMarkdown).toContain('![pic](https://example.com/pic.png)');
    expect(events.some((e) => e.type === 'source' && e.source === 'saved-html')).toBe(true);
  });

  it('rejects saved HTML without rights confirmation and enforces the size cap', async () => {
    await expect(
      discoverImportSource({
        html: '<html><body><article><h1>No rights</h1><p>Body</p></article></body></html>',
        rightsConfirmed: false,
        emit: () => {},
      })
    ).rejects.toThrow(/Rights confirmation/i);

    await expect(
      discoverImportSource({
        html: 'a'.repeat(MAX_SAVED_HTML_BYTES + 1),
        rightsConfirmed: true,
        emit: () => {},
      })
    ).rejects.toThrow(/limit is 10 MB/i);
  });

  it('uses the browser UA for a typed single article only after rights, and keeps multi-page fetches honest', async () => {
    const seen: Array<{ url: string; userAgent: string }> = [];
    const article = `<!doctype html><html><head><title>UA Test Post</title>
      <script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'BlogPosting',
        headline: 'UA Test Post',
        datePublished: '2026-06-20',
        description: 'UA test',
      })}</script></head><body><main><article><h1>UA Test Post</h1>
      <p>This is a full-length readable article body with enough sentences and details for Readability to extract cleanly without boilerplate noise.</p>
      <p>Second paragraph adds further substance so word count easily clears minimum thresholds for discovery.</p>
      </article></main></body></html>`;
    const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      const headers = (init?.headers || {}) as Record<string, string>;
      seen.push({ url, userAgent: headers['User-Agent'] || '' });
      if (url === 'https://example.test/robots.txt') {
        return new Response('User-agent: *\nAllow: /\n', { status: 200 });
      }
      if (url === 'https://example.test/blog/ua-post') return htmlResponse(article);
      return new Response('Not found', { status: 404 });
    };
    const fetchOptions = {
      resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchFn: mockFetch as typeof fetch,
      spacingMs: 0,
    };

    const withRights = await discoverImportSource({
      url: 'https://example.test/blog/ua-post',
      rightsConfirmed: true,
      emit: () => {},
      fetchOptions,
    });
    expect(withRights.posts).toHaveLength(1);
    expect(seen.find((r) => r.url === 'https://example.test/robots.txt')?.userAgent).toBe(
      IMPORTER_USER_AGENT
    );
    expect(seen.find((r) => r.url === 'https://example.test/blog/ua-post')?.userAgent).toBe(
      BROWSER_USER_AGENT
    );

    seen.length = 0;
    clearRobotsCache();
    const withoutRights = await discoverImportSource({
      url: 'https://example.test/blog/ua-post',
      rightsConfirmed: false,
      emit: () => {},
      fetchOptions,
    });
    expect(withoutRights.posts).toHaveLength(1);
    expect(seen.find((r) => r.url === 'https://example.test/blog/ua-post')?.userAgent).toBe(
      IMPORTER_USER_AGENT
    );
  });
});
