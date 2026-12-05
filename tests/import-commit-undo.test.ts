import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { commitImport, undoImport } from '../src/lib/import/index';
import { parsePostFile } from '../src/lib/posts/reader';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/pic.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(PNG_1X1);
      return;
    }
    res.writeHead(404);
    res.end();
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

describe('Bulk Import Commit & Undo Integration (real upload-blog write path)', () => {
  it('writes standalone & series posts with frontmatter, downloads images, isolates conflicts, and undoes to trash', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pom-commit-'));
    try {
      // Pre-create an existing standalone file and existing series ep 1 to test collision & conflict isolation
      const standaloneDir = path.join(tmp, 'Blogs', 'standalone');
      fs.mkdirSync(standaloneDir, { recursive: true });
      fs.writeFileSync(
        path.join(standaloneDir, 'hello-world.md'),
        '---\ntitle: "Hello World"\ndescription: "Existing"\npubDate: "2026-01-01"\ntags: ["meta"]\ndraft: false\n---\n\nExisting content.\n',
        'utf-8'
      );

      const seriesDir = path.join(tmp, 'Blogs', 'series', 'systems');
      fs.mkdirSync(seriesDir, { recursive: true });
      fs.writeFileSync(
        path.join(seriesDir, 'part-1.md'),
        '---\ntitle: "Part 1"\ndescription: "Ep 1"\npubDate: "2026-01-02"\ntags: ["systems", "episode-1"]\nseries: "Systems"\nseriesPart: 1\nseriesTotal: 1\ndraft: false\n---\n\nEp 1.\n',
        'utf-8'
      );

      const events: any[] = [];
      const manifest = await commitImport({
        cwd: tmp,
        emit: (e) => events.push(e),
        fetchOptions: { allowPrivateForTest: true, spacingMs: 0 },
        options: {
          downloadImages: true,
          draft: true,
          source: 'test-fixture',
          rightsConfirmed: true,
        },
        items: [
          {
            id: 'a',
            title: 'Hello World',
            pubDate: '2026-05-01',
            description: 'Imported copy',
            tags: ['imported-tag'],
            canonicalUrl: 'https://example.dev/hello-world',
            importedFrom: 'https://example.dev/feed.xml',
            track: 'standalone',
            markdown: `# Hello World\n\nBody with image ![Pic](${baseUrl}/pic.png).`,
          },
          {
            id: 'b',
            title: 'Part 2 Consensus',
            pubDate: '2026-05-02',
            description: 'Imported ep 2',
            tags: ['systems'],
            canonicalUrl: 'https://example.dev/systems-2',
            importedFrom: 'https://example.dev/feed.xml',
            track: 'series',
            seriesName: 'systems',
            seriesPart: 2,
            seriesTotal: 2,
            markdown: '# Part 2 Consensus\n\nSeries body.',
          },
          {
            id: 'c',
            title: 'Conflicting Ep 1',
            pubDate: '2026-05-03',
            description: 'Should fail cleanly without stopping batch',
            tags: ['systems'],
            canonicalUrl: 'https://example.dev/systems-1-dup',
            importedFrom: 'https://example.dev/feed.xml',
            track: 'series',
            seriesName: 'systems',
            seriesPart: 1,
            seriesTotal: 2,
            markdown: 'Conflict body.',
          },
        ],
      });

      // Item a renamed to hello-world-imported.md, item b saved & synced seriesTotal=2 on part-1.md, item c failed cleanly
      expect(manifest.files).toEqual([
        'Blogs/standalone/hello-world-imported.md',
        'Blogs/series/systems/part-2-consensus.md',
      ]);
      expect(manifest.images).toEqual(['public/imported/hello-world-imported/01.png']);
      expect(fs.existsSync(path.join(tmp, '.pomegranate', 'imports', `${manifest.id}.json`))).toBe(
        true
      );

      // Verify failed item emitted item-error
      const errEv = events.find((e) => e.type === 'item-error' && e.id === 'c');
      expect(errEv).toBeDefined();
      expect(errEv.error).toMatch(/Episode 1 is already assigned/i);

      // Verify existing hello-world.md was untouched
      expect(fs.readFileSync(path.join(standaloneDir, 'hello-world.md'), 'utf-8')).toContain(
        'Existing content.'
      );

      // Verify imported post passes parsePostFile & carries canonicalUrl/importedFrom/importId/draft
      const importedRec = parsePostFile(
        path.join(standaloneDir, 'hello-world-imported.md'),
        path.join(tmp, 'Blogs')
      );
      expect(importedRec.status).toBe('ok');
      expect(importedRec.draft).toBe(true);
      expect(importedRec.canonicalUrl).toBe('https://example.dev/hello-world');
      expect(importedRec.importedFrom).toBe('https://example.dev/feed.xml');
      expect(importedRec.importId).toBe(manifest.id);
      expect(importedRec.body).toContain('/imported/hello-world-imported/01.png');

      // Verify seriesTotal synced on existing part-1.md
      const ep1Raw = fs.readFileSync(path.join(seriesDir, 'part-1.md'), 'utf-8');
      expect(ep1Raw).toContain('seriesTotal: 2');

      // Undo moves created files & images to .trash/ and preserves pre-existing files
      const undoRes = await undoImport(manifest.id, { cwd: tmp });
      expect(undoRes.success).toBe(true);
      expect(undoRes.trashedFiles.length).toBe(2);
      expect(undoRes.trashedImages.length).toBe(1);
      expect(fs.existsSync(path.join(standaloneDir, 'hello-world-imported.md'))).toBe(false);
      expect(fs.existsSync(path.join(seriesDir, 'part-2-consensus.md'))).toBe(false);
      expect(
        fs.existsSync(path.join(tmp, 'public', 'imported', 'hello-world-imported', '01.png'))
      ).toBe(false);
      expect(fs.existsSync(path.join(standaloneDir, 'hello-world.md'))).toBe(true);
      expect(fs.existsSync(path.join(tmp, '.trash', 'metadata.json'))).toBe(true);
      expect(
        fs.existsSync(
          path.join(tmp, '.trash', 'imported', manifest.id, 'hello-world-imported', '01.png')
        )
      ).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
