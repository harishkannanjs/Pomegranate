import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import {
  discoverImportSource,
  suggestSeries,
  resolveUniqueFilename,
  downloadPostImages,
  detectImageTypeByMagic,
  parseMediumExportZip,
  ZipSafetyError,
  clearRobotsCache,
} from '../src/lib/import/index';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  clearRobotsCache();
  server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('User-agent: *\nDisallow: /private/\nSitemap: ' + baseUrl + '/sitemap_index.xml\n');
      return;
    }

    if (urlPath === '/medium-feed.xml') {
      const items = Array.from(
        { length: 10 },
        (_, i) => `
        <item>
          <title>Medium Post ${i + 1}</title>
          <link>${baseUrl}/p/medium-${i + 1}</link>
          <pubDate>Tue, ${String(10 + i).padStart(2, '0')} Oct 2026 10:00:00 GMT</pubDate>
          <category>engineering</category>
          <content:encoded><![CDATA[<p>Medium body for post ${i + 1} with enough content words to read cleanly.</p>]]></content:encoded>
        </item>
      `
      ).join('');
      res.writeHead(200, { 'Content-Type': 'application/rss+xml' });
      res.end(
        `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Medium Profile</title>${items}</channel></rss>`
      );
      return;
    }

    if (urlPath === '/wp-site') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(
        `<!doctype html><html><head><link rel="alternate" type="application/rss+xml" href="/wp-feed.xml" /></head><body><h1>WP Blog</h1></body></html>`
      );
      return;
    }

    if (urlPath === '/wp-feed.xml') {
      const page = new URL(req.url!, baseUrl).searchParams.get('paged');
      if (!page) {
        res.writeHead(200, { 'Content-Type': 'application/rss+xml' });
        res.end(`<?xml version="1.0" encoding="UTF-8"?>
          <rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom">
            <channel>
              <title>WP Blog</title>
              <atom:link rel="next" href="${baseUrl}/wp-feed.xml?paged=2" />
              <item>
                <title>Systems Series (Part 1): Foundations</title>
                <link>${baseUrl}/blog/systems-1</link>
                <pubDate>Mon, 01 Sep 2026 09:00:00 GMT</pubDate>
                <category>systems</category>
                <content:encoded><![CDATA[<p>Part 1 content with <img src="${baseUrl}/img/valid.png" alt="Diagram" />.</p>]]></content:encoded>
              </item>
            </channel>
          </rss>`);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/rss+xml' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
          <channel>
            <title>WP Blog</title>
            <item>
              <title>Systems Series (Part 2): Consensus</title>
              <link>${baseUrl}/blog/systems-2</link>
              <pubDate>Mon, 08 Sep 2026 09:00:00 GMT</pubDate>
              <category>systems</category>
              <content:encoded><![CDATA[<p>Part 2 content with deep technical notes.</p>]]></content:encoded>
            </item>
          </channel>
        </rss>`);
      return;
    }

    if (urlPath === '/atom.xml') {
      res.writeHead(200, { 'Content-Type': 'application/atom+xml' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <title>Atom Feed</title>
          <entry>
            <title>Atom Entry One</title>
            <link rel="alternate" href="${baseUrl}/posts/atom-one" />
            <published>2026-07-12T12:00:00Z</published>
            <category term="rust" />
            <content type="html">&lt;p&gt;Hello from Atom feed content.&lt;/p&gt;</content>
          </entry>
        </feed>`);
      return;
    }

    if (urlPath === '/sitemap_index.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <sitemap><loc>${baseUrl}/sitemap-posts.xml</loc></sitemap>
        </sitemapindex>`);
      return;
    }

    if (urlPath === '/sitemap-posts.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>${baseUrl}/posts/from-sitemap</loc></url>
          <url><loc>${baseUrl}/private/secret-post</loc></url>
        </urlset>`);
      return;
    }

    if (
      urlPath === '/posts/from-sitemap' ||
      urlPath === '/jsonld-only' ||
      urlPath === '/blog/one-specific-post'
    ) {
      const headline =
        urlPath === '/jsonld-only'
          ? 'Standalone JSON-LD Article'
          : urlPath === '/blog/one-specific-post'
            ? 'Single Specific Blog Post'
            : 'Sitemap Discovered Article';
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<!doctype html>
        <html>
          <head>
            <title>${headline}</title>
            ${
              urlPath === '/blog/one-specific-post'
                ? '<link rel="alternate" type="application/rss+xml" href="/wp-feed.xml" />'
                : ''
            }
            <script type="application/ld+json">${JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'BlogPosting',
              headline,
              datePublished: '2026-06-20',
              description: 'Clean article discovered via structured data.',
              keywords: ['astro', 'static'],
            })}</script>
          </head>
          <body>
            <main>
              <article>
                <h1>${headline}</h1>
                <p>This is a full-length readable article body with enough sentences and details for Readability to extract cleanly without boilerplate noise.</p>
                <p>Second paragraph adds further substance so word count easily clears minimum thresholds for discovery.</p>
              </article>
            </main>
          </body>
        </html>`);
      return;
    }

    if (urlPath === '/img/valid.png' || urlPath === '/img/valid-copy.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(PNG_1X1);
      return;
    }

    if (urlPath === '/img/spoofed.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end('<html>not actually a png</html>');
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('Bulk Import Discovery, ZIP, Series, Slug, and Images', () => {
  const testFetchOpts = { allowPrivateForTest: true, spacingMs: 0 };

  it('discovers paginated WordPress RSS via HTML autodiscovery without auto-grouping series', async () => {
    const events: any[] = [];
    const res = await discoverImportSource({
      url: `${baseUrl}/wp-site`,
      emit: (e) => events.push(e),
      fetchOptions: testFetchOpts,
    });

    expect(res.posts.length).toBe(2);
    expect(res.posts[0].title).toBe('Systems Series (Part 1): Foundations');
    expect(res.posts[1].title).toBe('Systems Series (Part 2): Consensus');
    expect(res.suggestions.length).toBe(1);
    expect(res.suggestions[0].name).toBe('Systems Series');
    expect(res.suggestions[0].posts.map((p) => p.part)).toEqual([1, 2]);
  });

  it('discovers Atom feeds directly', async () => {
    const events: any[] = [];
    const res = await discoverImportSource({
      url: `${baseUrl}/atom.xml`,
      emit: (e) => events.push(e),
      fetchOptions: testFetchOpts,
    });
    expect(res.posts.length).toBe(1);
    expect(res.posts[0].title).toBe('Atom Entry One');
    expect(res.posts[0].tags).toContain('rust');
  });

  it('discovers sitemap index -> child sitemap while honoring robots.txt disallow', async () => {
    const events: any[] = [];
    const res = await discoverImportSource({
      url: `${baseUrl}/sitemap_index.xml`,
      emit: (e) => events.push(e),
      fetchOptions: testFetchOpts,
    });
    expect(res.posts.length).toBe(1);
    expect(res.posts[0].title).toBe('Sitemap Discovered Article');
    expect(res.posts.some((p) => p.canonicalUrl.includes('/private/'))).toBe(false);
  });

  it('distinguishes Medium profile URLs from single Medium post URLs and extracts only the requested single post', async () => {
    const { resolveMediumTarget } = await import('../src/lib/import/discover');

    // Profile / publication URLs
    expect(resolveMediumTarget('https://medium.com/@harish').kind).toBe('profile');
    expect(resolveMediumTarget('https://harish.medium.com').kind).toBe('profile');
    expect(resolveMediumTarget('https://medium.com/my-pub').kind).toBe('profile');

    // Single post URLs
    expect(resolveMediumTarget('https://medium.com/@harish/my-post-deadbeef1234').kind).toBe(
      'single-post'
    );
    expect(resolveMediumTarget('https://harish.medium.com/my-post-deadbeef1234').kind).toBe(
      'single-post'
    );
    expect(resolveMediumTarget('https://medium.com/my-pub/my-post-deadbeef1234').kind).toBe(
      'single-post'
    );
    expect(resolveMediumTarget('https://medium.com/p/deadbeef1234').kind).toBe('single-post');

    // Mock Medium RSS with 10 posts where item 3 matches deadbeef1234
    const mediumFeedXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
        <channel>
          <title>Harish on Medium</title>
          ${Array.from({ length: 10 }, (_, i) => {
            const hex = i === 2 ? 'deadbeef1234' : `00000000000${i}`;
            return `
              <item>
                <title>Medium Post ${i + 1}</title>
                <link>https://medium.com/@harish/post-${i + 1}-${hex}?source=rss-xyz</link>
                <pubDate>Tue, ${String(10 + i).padStart(2, '0')} Oct 2026 10:00:00 GMT</pubDate>
                <category>systems</category>
                <content:encoded><![CDATA[<p>Specific Medium post ${i + 1} full body content with plenty of words.</p>]]></content:encoded>
              </item>
            `;
          }).join('')}
        </channel>
      </rss>`;

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url === 'https://medium.com/feed/@harish') {
        return new Response(mediumFeedXml, {
          status: 200,
          headers: { 'Content-Type': 'application/rss+xml' },
        });
      }
      return new Response('Not found', { status: 404 });
    };

    // 1. Single Medium post URL -> returns ONLY 1 post and NO 10-post profile warning
    const singleEvents: any[] = [];
    const singleRes = await discoverImportSource({
      url: 'https://medium.com/@harish/post-3-deadbeef1234',
      emit: (e) => singleEvents.push(e),
      fetchOptions: {
        resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: mockFetch,
        spacingMs: 0,
      },
    });
    expect(singleRes.posts.length).toBe(1);
    expect(singleRes.posts[0].title).toBe('Medium Post 3');
    expect(singleRes.posts[0].canonicalUrl).toBe('https://medium.com/@harish/post-3-deadbeef1234');
    expect(
      singleEvents.some((e) => e.type === 'warning' && String(e.message).includes('latest 10'))
    ).toBe(false);

    // 2. Medium profile URL -> returns all 10 posts + 10-post profile warning
    const profileEvents: any[] = [];
    const profileRes = await discoverImportSource({
      url: 'https://medium.com/@harish',
      emit: (e) => profileEvents.push(e),
      fetchOptions: {
        resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: mockFetch,
        spacingMs: 0,
      },
    });
    expect(profileRes.posts.length).toBe(10);
    expect(
      profileEvents.some((e) => e.type === 'warning' && String(e.message).includes('latest 10'))
    ).toBe(true);
  });

  it('extracts ONLY the single post when given a non-Medium single blog link that also advertises an RSS feed and sitemap', async () => {
    const events: any[] = [];
    const res = await discoverImportSource({
      url: `${baseUrl}/blog/one-specific-post`,
      emit: (e) => events.push(e),
      fetchOptions: testFetchOpts,
    });
    expect(res.posts.length).toBe(1);
    expect(res.posts[0].title).toBe('Single Specific Blog Post');
    expect(res.posts[0].canonicalUrl).toBe(`${baseUrl}/blog/one-specific-post`);
  });

  it('extracts generic blog ZIPs (markdown and HTML files without a posts/ folder) as separate standalone items', () => {
    const genericZip = Buffer.from(
      zipSync({
        'my-blogs/first-note.md': strToU8(
          '---\ntitle: "First Markdown Note"\npubDate: "2026-08-10"\ntags: ["notes"]\n---\n\nBody of first markdown note inside zip.'
        ),
        'my-blogs/second-article.html': strToU8(
          '<html><body><article><h1>Second HTML Article</h1><p>Full article paragraph inside a generic blog HTML file with enough words to read.</p></article></body></html>'
        ),
        'my-blogs/draft_skip-me.md': strToU8('# Draft\n\nShould be skipped.'),
      })
    );

    const parsed = parseMediumExportZip(genericZip);
    expect(parsed.posts.length).toBe(2);
    expect(parsed.posts.map((p) => p.title).sort()).toEqual([
      'First Markdown Note',
      'Second HTML Article',
    ]);
    expect(parsed.skippedDrafts).toBe(1);
  });

  it('discovers Medium RSS feed and resolves Medium profile/subdomain/publication feed URLs', async () => {
    const events: any[] = [];
    const res = await discoverImportSource({
      url: `${baseUrl}/medium-feed.xml`,
      emit: (e) => events.push(e),
      fetchOptions: testFetchOpts,
    });
    expect(res.posts.length).toBe(10);
    expect(res.posts[0].title).toBe('Medium Post 1');
    expect(res.posts[0].tags).toContain('engineering');

    const { resolveMediumFeedUrl } = await import('../src/lib/import/discover');
    expect(resolveMediumFeedUrl('https://medium.com/@harish').feedUrl).toBe(
      'https://medium.com/feed/@harish'
    );
    expect(resolveMediumFeedUrl('https://harish.medium.com').feedUrl).toBe(
      'https://harish.medium.com/feed'
    );
    expect(resolveMediumFeedUrl('https://medium.com/my-pub').feedUrl).toBe(
      'https://medium.com/feed/my-pub'
    );
  });

  it('falls back to single JSON-LD BlogPosting page when no feed or sitemap matches', async () => {
    const noSitemapServer = http.createServer((req, res) => {
      if ((req.url || '/') === '/jsonld-only') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`<!doctype html>
          <html>
            <head>
              <title>JSON-LD Article Page</title>
              <script type="application/ld+json">${JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'BlogPosting',
                headline: 'Standalone JSON-LD Article',
                datePublished: '2026-06-20',
                description: 'Clean article discovered via structured data.',
                keywords: ['astro', 'static'],
              })}</script>
            </head>
            <body>
              <main>
                <article>
                  <h1>Standalone JSON-LD Article</h1>
                  <p>This is a full-length readable article body with enough sentences and details for Readability to extract cleanly without boilerplate noise.</p>
                  <p>Second paragraph adds further substance so word count easily clears minimum thresholds for discovery.</p>
                </article>
              </main>
            </body>
          </html>`);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => noSitemapServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = noSitemapServer.address() as { port: number };
    const noSmUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const events: any[] = [];
      const res = await discoverImportSource({
        url: `${noSmUrl}/jsonld-only`,
        emit: (e) => events.push(e),
        fetchOptions: testFetchOpts,
      });
      expect(res.posts.length).toBe(1);
      expect(res.posts[0].title).toBe('Standalone JSON-LD Article');
      expect(res.posts[0].pubDate).toBe('2026-06-20');
    } finally {
      await new Promise<void>((resolve) => noSitemapServer.close(() => resolve()));
    }
  });

  it('parses Medium export ZIP safely, ignores drafts/non-posts, and rejects zip-slip paths', () => {
    const validZip = Buffer.from(
      zipSync({
        'posts/2026-08-01_Published-Post.html': strToU8(
          '<html><body><h1 class="p-name">Published Post</h1><time class="dt-published" datetime="2026-08-01T10:00:00Z"></time><a class="p-canonical" href="https://medium.com/@u/published-post"></a><section class="e-content"><p>Hello Medium export world with real content.</p></section></body></html>'
        ),
        'posts/draft_Secret-Draft.html': strToU8('<html><body><h1>Draft</h1></body></html>'),
        'profile/profile.html': strToU8('<html><body>Profile</body></html>'),
      })
    );

    const parsed = parseMediumExportZip(validZip);
    expect(parsed.posts.length).toBe(1);
    expect(parsed.posts[0].title).toBe('Published Post');
    expect(parsed.posts[0].pubDate).toBe('2026-08-01');
    expect(parsed.skippedDrafts).toBe(1);
    expect(parsed.skippedNonPosts).toBe(1);

    const traversalZip = Buffer.from(
      zipSync({
        '../../evil.html': strToU8('<p>bad</p>'),
      })
    );
    expect(() => parseMediumExportZip(traversalZip)).toThrow(ZipSafetyError);
  });

  it('suggests series from Part N, #N, N/M, and common prefixes without auto-grouping', () => {
    const suggestions = suggestSeries([
      {
        id: '1',
        title: 'Kernel Notes #1',
        pubDate: '2026-01-01',
        canonicalUrl: 'https://e.dev/1',
        importedFrom: 'https://e.dev/feed',
        excerpt: '',
        tags: [],
        wordCount: 100,
        imageCount: 0,
      },
      {
        id: '2',
        title: 'Kernel Notes #2',
        pubDate: '2026-01-05',
        canonicalUrl: 'https://e.dev/2',
        importedFrom: 'https://e.dev/feed',
        excerpt: '',
        tags: [],
        wordCount: 100,
        imageCount: 0,
      },
      {
        id: '3',
        title: 'Compilers: Lexing',
        pubDate: '2026-02-01',
        canonicalUrl: 'https://e.dev/3',
        importedFrom: 'https://e.dev/feed',
        excerpt: '',
        tags: [],
        wordCount: 100,
        imageCount: 0,
      },
      {
        id: '4',
        title: 'Compilers: Parsing',
        pubDate: '2026-02-05',
        canonicalUrl: 'https://e.dev/4',
        importedFrom: 'https://e.dev/feed',
        excerpt: '',
        tags: [],
        wordCount: 100,
        imageCount: 0,
      },
    ]);
    expect(suggestions.length).toBe(2);
    expect(suggestions.map((s) => s.name)).toContain('Kernel Notes');
    expect(suggestions.map((s) => s.name)).toContain('Compilers');
  });

  it('resolves non-colliding filenames with -imported and -2 suffixes', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pom-slug-'));
    try {
      const r1 = resolveUniqueFilename('Hello World', tmp);
      expect(r1.filename).toBe('hello-world.md');
      expect(r1.collision).toBe(false);

      fs.writeFileSync(path.join(tmp, 'hello-world.md'), 'x');
      const r2 = resolveUniqueFilename('Hello World', tmp);
      expect(r2.filename).toBe('hello-world-imported.md');
      expect(r2.collision).toBe(true);

      fs.writeFileSync(path.join(tmp, 'hello-world-imported.md'), 'x');
      const r3 = resolveUniqueFilename('Hello World', tmp);
      expect(r3.filename).toBe('hello-world-2.md');
      expect(r3.collision).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('downloads images verified by magic bytes, dedupes by hash, and keeps remote URL on failure/spoof', async () => {
    expect(detectImageTypeByMagic(PNG_1X1)?.ext).toBe('png');
    expect(detectImageTypeByMagic(Buffer.from('<html>bad</html>'))).toBeNull();

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pom-img-'));
    try {
      const md = [
        `![A](${baseUrl}/img/valid.png)`,
        `![B](${baseUrl}/img/valid-copy.png)`,
        `![C](${baseUrl}/img/spoofed.png)`,
        `![D](${baseUrl}/img/missing.png)`,
      ].join('\n\n');

      const res = await downloadPostImages(md, 'my-post', {
        cwd: tmp,
        fetchOptions: testFetchOpts,
      });

      // valid.png and valid-copy.png have identical bytes -> deduped to 1 saved file!
      expect(res.savedImages.length).toBe(1);
      expect(res.savedImages[0]).toBe('public/imported/my-post/01.png');
      expect(fs.existsSync(path.join(tmp, 'public', 'imported', 'my-post', '01.png'))).toBe(true);
      expect(res.markdown).toContain('![A](/imported/my-post/01.png)');
      expect(res.markdown).toContain('![B](/imported/my-post/01.png)');
      // spoofed & missing keep remote URL and report warnings
      expect(res.markdown).toContain(`![C](${baseUrl}/img/spoofed.png)`);
      expect(res.markdown).toContain(`![D](${baseUrl}/img/missing.png)`);
      expect(res.warnings.length).toBe(2);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
