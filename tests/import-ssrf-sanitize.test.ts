import { describe, it, expect } from 'vitest';
import {
  assertSafeUrl,
  isPrivateIp,
  normalizeImportUrl,
  safeFetch,
  SsrfError,
  parseRobotsTxt,
} from '../src/lib/import/ssrf';
import { sanitizedHtmlToMarkdown, sanitizeSvg } from '../src/lib/import/sanitize';

describe('Bulk Import SSRF Guard & URL Normalization', () => {
  it('normalizes @handles and bare domains to https URLs', () => {
    expect(normalizeImportUrl('@harish')).toBe('https://medium.com/@harish');
    expect(normalizeImportUrl('example.dev/blog')).toBe('https://example.dev/blog');
    expect(normalizeImportUrl('https://example.dev/feed.xml')).toBe('https://example.dev/feed.xml');
    expect(() => normalizeImportUrl('file:///etc/passwd')).toThrow(SsrfError);
    expect(() => normalizeImportUrl('javascript:alert(1)')).toThrow(SsrfError);
    expect(() => normalizeImportUrl('ftp://example.dev/file')).toThrow(SsrfError);
  });

  it('blocks loopback, private, link-local, metadata, and ULA IP addresses', () => {
    const blocked = [
      '127.0.0.1',
      '127.255.255.254',
      '10.0.0.1',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.5',
      '169.254.169.254',
      '0.0.0.0',
      '100.64.0.1',
      '::1',
      '::',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:192.168.1.1',
    ];
    for (const ip of blocked) {
      expect(isPrivateIp(ip)).toBe(true);
    }

    expect(isPrivateIp('93.184.216.34')).toBe(false);
    expect(isPrivateIp('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
  });

  it('rejects hostile URLs including decimal/octal/hex IPs and DNS resolving to private IPs', async () => {
    const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];
    const privateDns = async () => [{ address: '10.0.0.42', family: 4 }];
    const metadataDns = async () => [{ address: '169.254.169.254', family: 4 }];

    const hostileUrls = [
      'http://127.0.0.1/admin',
      'http://[::1]/admin',
      'http://localhost:4321/settings',
      'http://169.254.169.254/latest/meta-data/',
      'http://192.168.1.5/blog',
      'http://2130706433/admin',
      'http://0177.0.0.1/admin',
      'http://0x7f.0.0.1/admin',
      'http://0x7f000001/admin',
      'https://user:pass@example.dev/blog',
      'http://metadata.google.internal/computeMetadata/v1/',
    ];

    for (const u of hostileUrls) {
      await expect(assertSafeUrl(u, publicDns)).rejects.toThrow(SsrfError);
    }

    await expect(assertSafeUrl('https://rebind.example.dev/blog', privateDns)).rejects.toThrow(
      SsrfError
    );
    await expect(assertSafeUrl('https://rebind2.example.dev/blog', metadataDns)).rejects.toThrow(
      SsrfError
    );

    const safe = await assertSafeUrl('https://example.dev/blog', publicDns);
    expect(safe.hostname).toBe('example.dev');
  });

  it('re-checks SSRF on redirects, enforces max redirects, strips cookies, and sets fixed User-Agent', async () => {
    const seenRequests: Array<{
      url: string;
      headers: HeadersInit | undefined;
      credentials: RequestCredentials | undefined;
    }> = [];

    const mockRedirectToMetadata: typeof fetch = async (input, init) => {
      seenRequests.push({
        url: String(input),
        headers: init?.headers,
        credentials: init?.credentials,
      });
      return new Response(null, {
        status: 302,
        headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
      });
    };

    await expect(
      safeFetch('https://example.dev/start', {
        resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: mockRedirectToMetadata,
        spacingMs: 0,
      })
    ).rejects.toThrow(SsrfError);

    expect(seenRequests[0].credentials).toBe('omit');
    expect((seenRequests[0].headers as Record<string, string>)['User-Agent']).toBe(
      'PomegranateImporter/1.0 (+local)'
    );

    // Redirect loop > 5 hops rejected
    let hop = 0;
    const mockLoopFetch: typeof fetch = async () => {
      hop++;
      return new Response(null, {
        status: 302,
        headers: { Location: `https://example.dev/hop/${hop}` },
      });
    };
    await expect(
      safeFetch('https://example.dev/hop/0', {
        resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: mockLoopFetch,
        spacingMs: 0,
      })
    ).rejects.toThrow(/maximum redirects/i);
  });

  it('enforces response body byte caps', async () => {
    const oversized = Buffer.alloc(2048, 'a');
    const mockLargeFetch: typeof fetch = async () =>
      new Response(oversized, { status: 200, headers: { 'content-length': '2048' } });

    await expect(
      safeFetch('https://example.dev/huge', {
        resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: mockLargeFetch,
        maxBytes: 1024,
        spacingMs: 0,
      })
    ).rejects.toThrow(/exceeds/i);
  });

  it('parses robots.txt Disallow and Sitemap directives', () => {
    const policy = parseRobotsTxt(
      [
        'User-agent: *',
        'Disallow: /private/',
        'Allow: /private/public-post',
        'Sitemap: https://example.dev/sitemap_index.xml',
      ].join('\n'),
      'https://example.dev'
    );
    expect(policy.disallows).toContain('/private/');
    expect(policy.allows).toContain('/private/public-post');
    expect(policy.sitemaps).toEqual(['https://example.dev/sitemap_index.xml']);
  });
});

describe('Bulk Import HTML & SVG Sanitization', () => {
  it('strips scripts, trackers, clutter widgets, inline styles, and non-allowlisted iframes while preserving semantic Markdown', () => {
    const html = `
      <article>
        <h1 style="color:red">Post Title</h1>
        <p onclick="alert(1)">Intro with <a href="/docs/guide">relative link</a>.</p>
        <img src="https://doubleclick.net/pixel.gif" width="1" height="1" />
        <img src="/assets/diagram.png" alt="Diagram" />
        <figure>
          <img src="/assets/chart.webp" alt="Chart" />
          <figcaption>Latency over time</figcaption>
        </figure>
        <pre><code class="language-typescript">const x: number = 42;</code></pre>
        <blockquote><p>Quoted insight</p></blockquote>
        <table>
          <thead><tr><th>Tool</th><th>Speed</th></tr></thead>
          <tbody><tr><td>Linkedom</td><td>Fast</td></tr></tbody>
        </table>
        <div data-testid="claps">500 claps</div>
        <div class="newsletter-signup"><form><input type="email" /></form></div>
        <iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" title="Demo Video"></iframe>
        <iframe src="https://evil-tracker.example/frame.html"></iframe>
        <script>alert('xss')</script>
      </article>
    `;

    const { markdown, images } = sanitizedHtmlToMarkdown(html, 'https://example.dev/posts/hello');
    expect(markdown).not.toContain('<script');
    expect(markdown).not.toContain('alert(');
    expect(markdown).not.toContain('500 claps');
    expect(markdown).not.toContain('evil-tracker.example');
    expect(markdown).not.toContain('doubleclick.net');
    expect(markdown).not.toContain('style=');
    expect(markdown).toContain('[relative link](https://example.dev/docs/guide)');
    expect(markdown).toContain('![Diagram](https://example.dev/assets/diagram.png)');
    expect(markdown).toContain('![Chart](https://example.dev/assets/chart.webp)');
    expect(markdown).toContain('*Latency over time*');
    expect(markdown).toContain('```typescript\nconst x: number = 42;\n```');
    expect(markdown).toContain('> Quoted insight');
    expect(markdown).toContain('| Tool | Speed |');
    expect(markdown).toContain('[Demo Video](https://www.youtube.com/embed/dQw4w9WgXcQ)');
    expect(images).toEqual([
      'https://example.dev/assets/diagram.png',
      'https://example.dev/assets/chart.webp',
    ]);
  });

  it('sanitizes SVG buffers by stripping scripts, event handlers, foreignObject, and external hrefs', () => {
    const dirtySvg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>evil()</script><foreignObject><div>x</div></foreignObject><use href="https://evil.test/x.svg#a"/><rect width="10" height="10" onclick="steal()"/></svg>'
    );
    const cleaned = sanitizeSvg(dirtySvg);
    expect(cleaned).not.toBeNull();
    const text = cleaned!.toString('utf-8');
    expect(text).not.toContain('<script');
    expect(text).not.toContain('onload');
    expect(text).not.toContain('onclick');
    expect(text).not.toContain('foreignObject');
    expect(text).not.toContain('evil.test');
    expect(text).toContain('<rect');

    expect(sanitizeSvg(Buffer.from('<html><body>not an svg</body></html>'))).toBeNull();
  });
});
