#!/usr/bin/env node

/**
 * scripts/generate-theme-previews.mjs
 *
 * Generates 16:10 (1024x640) WebP previews for all 7 Pomegranate themes
 * (and light/dark variants) using Chrome DevTools Protocol.
 *
 * Usage:
 *   bun run scripts/generate-theme-previews.mjs
 *   node scripts/generate-theme-previews.mjs [--allow-fallback]
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const allowFallback = process.argv.includes('--allow-fallback');
const baseUrl = process.env.PREVIEW_BASE_URL || 'http://localhost:4321/';
const cssPath = path.resolve(process.cwd(), 'src/styles/theme-tokens.css');
const outputDir = path.resolve(process.cwd(), 'public/theme-previews');

if (!fs.existsSync(cssPath)) {
  console.error(`Theme tokens not found at ${cssPath}`);
  process.exit(1);
}

const css = fs.readFileSync(cssPath, 'utf-8').replace(/\r\n/g, '\n');

function extractThemeTokenCss(theme, variant = 'dark') {
  const themeNames = {
    pomegranate: 'Pomegranate',
    catppuccin: 'Catppuccin',
    gruvbox: 'Gruvbox',
    solarized: 'Solarized',
    'tokyo-night': 'Tokyo Night',
    nord: 'Nord',
    dracula: 'Dracula',
  };
  const name = themeNames[theme] || theme;
  const variantCapitalized = variant === 'light' ? 'Light' : 'Dark';
  const pattern = new RegExp(
    `/\\*\\s*${name}\\s*-\\s*${variantCapitalized}[^\\*]*\\*/([\\s\\S]*?)(?=(/\\*\\s*[A-Z][a-zA-Z\\s]*-\\s*(Dark|Light)|/\\*\\s*={5,}|$))`,
    'i'
  );
  const match = css.match(pattern);
  return match ? match[0].trim() : '';
}

const themeEntries = [
  {
    id: 'pomegranate',
    theme: 'pomegranate',
    mode: 'tui',
    variant: 'dark',
    accent: '#E63956',
    file: 'pomegranate.webp',
  },
  {
    id: 'pomegranate-light',
    theme: 'pomegranate',
    mode: 'tui',
    variant: 'light',
    accent: '#A3162C',
    file: 'pomegranate-light.webp',
  },
  {
    id: 'catppuccin',
    theme: 'catppuccin',
    mode: 'standard',
    variant: 'dark',
    accent: '#F5C2E7',
    file: 'catppuccin.webp',
  },
  {
    id: 'catppuccin-light',
    theme: 'catppuccin',
    mode: 'standard',
    variant: 'light',
    accent: '#8839EF',
    file: 'catppuccin-light.webp',
  },
  {
    id: 'gruvbox',
    theme: 'gruvbox',
    mode: 'standard',
    variant: 'dark',
    accent: '#FE8019',
    file: 'gruvbox.webp',
  },
  {
    id: 'gruvbox-light',
    theme: 'gruvbox',
    mode: 'standard',
    variant: 'light',
    accent: '#AF3A03',
    file: 'gruvbox-light.webp',
  },
  {
    id: 'solarized',
    theme: 'solarized',
    mode: 'standard',
    variant: 'dark',
    accent: '#B58900',
    file: 'solarized.webp',
  },
  {
    id: 'solarized-light',
    theme: 'solarized',
    mode: 'standard',
    variant: 'light',
    accent: '#B58900',
    file: 'solarized-light.webp',
  },
  {
    id: 'tokyo-night',
    theme: 'tokyo-night',
    mode: 'standard',
    variant: 'dark',
    accent: '#BB9AF7',
    file: 'tokyo-night.webp',
  },
  {
    id: 'tokyo-night-light',
    theme: 'tokyo-night',
    mode: 'standard',
    variant: 'light',
    accent: '#7AA2F7',
    file: 'tokyo-night-light.webp',
  },
  {
    id: 'nord',
    theme: 'nord',
    mode: 'standard',
    variant: 'dark',
    accent: '#88C0D0',
    file: 'nord.webp',
  },
  {
    id: 'nord-light',
    theme: 'nord',
    mode: 'standard',
    variant: 'light',
    accent: '#5E81AC',
    file: 'nord-light.webp',
  },
  {
    id: 'dracula',
    theme: 'dracula',
    mode: 'standard',
    variant: 'dark',
    accent: '#FF79C6',
    file: 'dracula.webp',
  },
  {
    id: 'dracula-light',
    theme: 'dracula',
    mode: 'standard',
    variant: 'light',
    accent: '#BD93F9',
    file: 'dracula-light.webp',
  },
];

async function findCdpPort() {
  const candidatePorts = [5241, 9222, 9333, 9444];
  for (const port of candidatePorts) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(500),
      });
      if (res.ok) return port;
    } catch {}
  }
  return null;
}

async function run() {
  console.log('Generating theme previews for Pomegranate (16:10, 1024x640 WebP)...');

  // Verify server is reachable
  try {
    const res = await fetch(baseUrl, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) throw new Error(`Status ${res.status}`);
  } catch (err) {
    console.error(
      `Cannot connect to server at ${baseUrl}. Ensure dev server is running ('bun run dev').`
    );
    process.exit(1);
  }

  let cdpPort = await findCdpPort();
  let spawnedChrome = null;
  let tmpProfile = null;

  if (!cdpPort) {
    // Try launching Chrome or Edge
    const chromeCandidates = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium-browser',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ];
    const exe = chromeCandidates.find((c) => fs.existsSync(c));
    if (!exe) {
      console.error('No Chrome/Edge executable or active CDP port found.');
      process.exit(1);
    }

    cdpPort = 9555;
    tmpProfile = path.join(os.tmpdir(), `.pomegranate-cdp-profile-${Date.now()}`);
    fs.mkdirSync(tmpProfile, { recursive: true });

    spawnedChrome = spawn(exe, [
      '--headless=new',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${tmpProfile}`,
      '--no-first-run',
      '--disable-gpu',
      'about:blank',
    ]);

    let connected = false;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 200));
      try {
        const r = await fetch(`http://127.0.0.1:${cdpPort}/json/version`, {
          signal: AbortSignal.timeout(300),
        });
        if (r.ok) {
          connected = true;
          break;
        }
      } catch {}
    }

    if (!connected) {
      console.error('Failed to launch headless browser CDP listener.');
      if (spawnedChrome) spawnedChrome.kill();
      process.exit(1);
    }
  }

  // Open CDP target
  const target = await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, {
    method: 'PUT',
  }).then((r) => r.json());
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => (ws.onopen = resolve));

  let msgId = 1;
  function send(method, params = {}) {
    const id = msgId++;
    return new Promise((resolve, reject) => {
      function handler(e) {
        const data = JSON.parse(e.data);
        if (data.id === id) {
          ws.removeEventListener('message', handler);
          if (data.error) reject(data.error);
          else resolve(data.result);
        }
      }
      ws.addEventListener('message', handler);
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });

  await send('Page.navigate', { url: baseUrl });
  await new Promise((r) => setTimeout(r, 2000));

  // Load and verify theme fonts
  const fontStatus = await send('Runtime.evaluate', {
    expression: `
      (async () => {
        const fonts = [
          '1em "JetBrains Mono"',
          '1em "IBM Plex Mono"',
          '1em "Source Code Pro"',
          '1em "Cascadia Code"',
          '1em "Fira Code"'
        ];
        await Promise.all(fonts.map(f => document.fonts.load(f)));
        await document.fonts.ready;

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const sample = 'The quick brown fox jumps over the lazy dog 0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        
        ctx.font = '72px "Courier New"';
        const courierWidth = ctx.measureText(sample).width;
        ctx.font = '72px sans-serif';
        const sansWidth = ctx.measureText(sample).width;

        function testFamily(family) {
          ctx.font = '72px ' + family + ', "Courier New"';
          const wCourier = ctx.measureText(sample).width;
          ctx.font = '72px ' + family + ', sans-serif';
          const wSans = ctx.measureText(sample).width;
          const resolved = (wCourier === wSans) && (wCourier !== sansWidth);
          return { family, resolved };
        }

        return {
          consolas: testFamily('Consolas'),
          jetbrains: testFamily('"JetBrains Mono"'),
          ibmPlex: testFamily('"IBM Plex Mono"'),
          sourceCode: testFamily('"Source Code Pro"'),
          cascadia: testFamily('"Cascadia Code"'),
          firaCode: testFamily('"Fira Code"')
        };
      })()
    `,
    awaitPromise: true,
    returnByValue: true,
  });

  const fontResults = fontStatus.result.value;
  console.log('Font Resolution Status:');
  for (const [key, res] of Object.entries(fontResults)) {
    console.log(`  ${key}: ${res.resolved ? 'RESOLVED' : 'FAILED'}`);
  }

  if (!fontResults.consolas.resolved && !allowFallback) {
    console.error(
      '\n[ERROR] Consolas font did not resolve! Pomegranate theme preview requires Consolas for authentic look.'
    );
    console.error(
      'Run on a machine with Consolas installed, or specify --allow-fallback to proceed.\n'
    );
    ws.close();
    await fetch(`http://127.0.0.1:${cdpPort}/json/close/${target.id}`);
    if (spawnedChrome) spawnedChrome.kill();
    process.exit(1);
  }

  fs.mkdirSync(outputDir, { recursive: true });
  const manifest = [];

  for (const item of themeEntries) {
    await send('Runtime.evaluate', {
      expression: `
        document.documentElement.setAttribute('data-theme', '${item.theme}');
        document.documentElement.setAttribute('data-theme-mode', '${item.mode}');
        document.documentElement.setAttribute('data-theme-accent', '${item.accent}');
        document.documentElement.className = '${item.variant === 'dark' ? 'dark' : ''}';
      `,
    });

    await new Promise((r) => setTimeout(r, 350));

    const shot = await send('Page.captureScreenshot', {
      format: 'webp',
      quality: 85,
      clip: {
        x: 0,
        y: 0,
        width: 1024,
        height: 640,
        scale: 1,
      },
    });

    const buf = Buffer.from(shot.data, 'base64');
    const filePath = path.join(outputDir, item.file);
    fs.writeFileSync(filePath, buf);

    const fileHash = crypto.createHash('sha256').update(buf).digest('hex');
    const tokenBlock = extractThemeTokenCss(item.theme, item.variant);
    const tokenHash = crypto.createHash('sha256').update(tokenBlock).digest('hex');

    manifest.push({
      id: item.id,
      theme: item.theme,
      mode: item.mode,
      variant: item.variant,
      accent: item.accent,
      width: 1024,
      height: 640,
      src: `/theme-previews/${item.file}`,
      size: buf.length,
      sha256: fileHash,
      tokenHash: tokenHash,
      fontFallback: !fontResults.consolas.resolved,
    });

    console.log(
      `  ✓ ${item.id.padEnd(20)}: ${(buf.length / 1024).toFixed(1)} KB (hash: ${fileHash.slice(0, 10)})`
    );
  }

  ws.close();
  await fetch(`http://127.0.0.1:${cdpPort}/json/close/${target.id}`);
  if (spawnedChrome) {
    spawnedChrome.kill();
    try {
      fs.rmSync(tmpProfile, { recursive: true, force: true });
    } catch {}
  }

  const manifestPath = path.join(outputDir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  const totalSize = manifest.reduce((acc, x) => acc + x.size, 0);
  console.log(`\nGenerated ${manifest.length} preview images:`);
  console.log(`Total size: ${(totalSize / 1024).toFixed(1)} KB (budget: ≤ 700 KB)`);
  console.log(
    `Average size: ${(totalSize / manifest.length / 1024).toFixed(1)} KB (budget: ≤ 90 KB)`
  );
  console.log(`Manifest written to ${manifestPath}`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
