import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

describe('Theme Previews Stale Guard & Manifest Integrity', () => {
  const manifestPath = path.resolve(process.cwd(), 'public/theme-previews/manifest.json');
  const tokensCssPath = path.resolve(process.cwd(), 'src/styles/theme-tokens.css');
  const previewsDir = path.resolve(process.cwd(), 'public/theme-previews');

  it('manifest.json exists and contains all 7 themes', () => {
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    expect(Array.isArray(manifest)).toBe(true);
    expect(manifest.length).toBeGreaterThanOrEqual(7);

    const requiredThemes = [
      'pomegranate',
      'catppuccin',
      'gruvbox',
      'solarized',
      'tokyo-night',
      'nord',
      'dracula',
    ];
    for (const themeId of requiredThemes) {
      const entry = manifest.find((m: any) => m.theme === themeId);
      expect(entry, `Missing manifest entry for required theme ${themeId}`).toBeDefined();
    }
  });

  it('no preview used fallback font (authentic Consolas/primary font verified)', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    for (const entry of manifest) {
      if (entry.fontFallback === true) {
        throw new Error(
          `Theme preview for ${entry.id} was generated with a fallback font! Run 'npm run theme-previews' on a system with authentic fonts.`
        );
      }
      expect(entry.fontFallback).toBe(false);
    }
  });

  it('every preview image exists, matches sha256 hash, and satisfies size budget', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    let totalSize = 0;

    for (const entry of manifest) {
      const filename = path.basename(entry.src);
      const filePath = path.join(previewsDir, filename);

      expect(fs.existsSync(filePath), `Preview file missing: ${filePath}`).toBe(true);

      const buf = fs.readFileSync(filePath);
      const hash = crypto.createHash('sha256').update(buf).digest('hex');
      expect(hash, `File hash mismatch for ${filename}. Run 'npm run theme-previews'`).toBe(
        entry.sha256
      );

      expect(entry.width).toBe(1024);
      expect(entry.height).toBe(640);
      expect(buf.length).toBeLessThanOrEqual(95 * 1024); // <= ~90KB each
      totalSize += buf.length;
    }

    expect(totalSize).toBeLessThanOrEqual(700 * 1024); // total <= ~700KB
  });

  it('token hashes in manifest match current theme-tokens.css (stale guard)', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    const css = fs.readFileSync(tokensCssPath, 'utf-8').replace(/\r\n/g, '\n');

    function extractThemeTokenCss(theme: string, variant: string = 'dark') {
      const themeNames: Record<string, string> = {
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

    for (const entry of manifest) {
      const tokenBlock = extractThemeTokenCss(entry.theme, entry.variant);
      expect(tokenBlock.length, `Could not extract CSS block for ${entry.id}`).toBeGreaterThan(0);

      const currentTokenHash = crypto.createHash('sha256').update(tokenBlock).digest('hex');
      if (currentTokenHash !== entry.tokenHash) {
        throw new Error(
          `Stale theme preview for '${entry.id}'! Token CSS changed since last preview generation. Run 'npm run theme-previews' to regenerate.`
        );
      }
      expect(currentTokenHash).toBe(entry.tokenHash);
    }
  });
});
