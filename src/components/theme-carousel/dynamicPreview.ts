import { themePacks } from '../../lib/themes/packs';
import type { ThemeId } from '../../lib/themes/types';
import { THEME_PREVIEWS } from './manifest';

export interface PageSnapshot {
  title: string;
  path: string;
  description: string;
  author: string;
  date: string;
  tags: string[];
  codeSnippet: string;
  isArticle: boolean;
}

/**
 * Safely captures key structural and content elements from the currently viewed page.
 */
export function capturePageSnapshot(): PageSnapshot {
  if (typeof document === 'undefined') {
    return {
      title: 'Pomegranate',
      path: '/',
      description: 'Terminal Aesthetic Technical Publishing Platform',
      author: 'Author',
      date: '',
      tags: [],
      codeSnippet: '',
      isArticle: false,
    };
  }

  const h1 = document.querySelector('article h1, main h1, h1');
  const title = h1?.textContent?.trim() || document.title.split('—')[0].trim() || 'Pomegranate';
  const path = typeof window !== 'undefined' ? window.location.pathname || '/' : '/';
  const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute('content');
  const firstPara = document.querySelector('article p, main p')?.textContent?.trim();
  const description = metaDesc || firstPara?.slice(0, 160) || 'Technical research notes, architecture, and engineering.';
  const author = document.querySelector('[data-profile-author]')?.textContent?.trim() || 'Harish Kannan J S';
  const date = document.querySelector('time')?.textContent?.trim() || '';
  const tagElements = Array.from(document.querySelectorAll('[data-tag], a[href*="/tags/"]'));
  const tags = tagElements.map((el) => el.textContent?.trim() || '').filter((t) => t.length > 0 && t.length < 25).slice(0, 4);
  const codeEl = document.querySelector('pre code');
  const codeSnippet = codeEl?.textContent?.trim().slice(0, 180) || '';
  const isArticle = Boolean(document.querySelector('article'));

  return {
    title,
    path,
    description,
    author,
    date,
    tags,
    codeSnippet,
    isArticle,
  };
}

/**
 * Dynamically generates a high-resolution 1024x640 (16:10) untainted canvas preview
 * of the current page styled with the specified theme's exact colors, fonts, and mode.
 */
export function generateDynamicThemePreview(
  themeId: string,
  variant: 'dark' | 'light',
  snapshot: PageSnapshot
): string {
  // SSR or missing DOM environment fallback
  if (typeof document === 'undefined') {
    const fallback =
      THEME_PREVIEWS.find((p) => p.theme === themeId && p.variant === variant) ||
      THEME_PREVIEWS.find((p) => p.theme === themeId && p.variant === 'dark');
    return fallback?.src || '';
  }

  try {
    const pack = themePacks[themeId as ThemeId] || themePacks.pomegranate;
    const tokens = pack.tokens[variant];
    const isTui = pack.mode === 'tui';
    const font = pack.fontFamily || 'monospace';

    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 640;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    const bgBase = tokens.read['bg-base'];
    const bgSurface = tokens.read['bg-surface'];
    const bgRaised = tokens.read['bg-surface-raised'];
    const border = tokens.read.border;
    const borderStrong = tokens.read['border-strong'];
    const textPrimary = tokens.read['text-primary'];
    const textSecondary = tokens.read['text-secondary'];
    const textTertiary = tokens.read['text-tertiary'];
    const accent = tokens.read.accent;

    // 1. Draw base canvas background
    ctx.fillStyle = bgBase;
    ctx.fillRect(0, 0, 1024, 640);

    // 2. Draw Top Navigation Header
    ctx.fillStyle = bgSurface;
    ctx.fillRect(0, 0, 1024, 64);
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 64);
    ctx.lineTo(1024, 64);
    ctx.stroke();

    // Wordmark
    ctx.fillStyle = accent;
    ctx.font = 'bold 22px ' + font;
    ctx.fillText(isTui ? 'pomegranate_' : 'pomegranate', 44, 40);

    // Search & Nav pill
    ctx.fillStyle = bgRaised;
    if (isTui) {
      ctx.fillRect(720, 16, 170, 32);
      ctx.strokeStyle = border;
      ctx.strokeRect(720, 16, 170, 32);
    } else {
      ctx.beginPath();
      ctx.roundRect(720, 16, 170, 32, 6);
      ctx.fill();
      ctx.strokeStyle = border;
      ctx.stroke();
    }
    ctx.fillStyle = textTertiary;
    ctx.font = '13px ' + font;
    ctx.fillText('Search  Ctrl+K', 736, 37);

    // Theme badge in header
    ctx.fillStyle = accent;
    ctx.font = '12px ' + font;
    ctx.fillText(`[ ${pack.name.toUpperCase()} ]`, 910, 37);

    // 3. Current Page Breadcrumb / URL Path
    ctx.fillStyle = textTertiary;
    ctx.font = '14px ' + font;
    ctx.fillText(snapshot.path, 60, 108);

    // 4. Current Page Title (H1)
    ctx.fillStyle = textPrimary;
    ctx.font = 'bold 36px ' + font;
    const displayTitle = snapshot.title.length > 40 ? snapshot.title.slice(0, 38) + '...' : snapshot.title;
    ctx.fillText(displayTitle, 60, 154);

    // 5. Metadata line
    ctx.fillStyle = accent;
    ctx.font = '14px ' + font;
    const metaText = snapshot.date ? `${snapshot.author}  •  ${snapshot.date}` : snapshot.author;
    ctx.fillText(metaText, 60, 188);

    // Accent rule
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(60, 204);
    ctx.lineTo(isTui ? 400 : 340, 204);
    ctx.stroke();

    // 6. Description / excerpt
    ctx.fillStyle = textSecondary;
    ctx.font = '16px ' + font;
    const descText = snapshot.description.length > 95 ? snapshot.description.slice(0, 92) + '...' : snapshot.description;
    ctx.fillText(descText, 60, 238);

    // 7. Dynamic Main Content Card: Post Article View vs Homepage Grid
    if (snapshot.isArticle) {
      // Post View: Code Block or Prose Container
      const cardY = 270;
      const cardW = 904;
      const cardH = 260;

      ctx.fillStyle = bgSurface;
      if (isTui) {
        ctx.fillRect(60, cardY, cardW, cardH);
        ctx.strokeStyle = borderStrong;
        ctx.strokeRect(60, cardY, cardW, cardH);
      } else {
        ctx.beginPath();
        ctx.roundRect(60, cardY, cardW, cardH, 8);
        ctx.fill();
        ctx.strokeStyle = border;
        ctx.stroke();
      }

      // Code Block / Terminal Header
      ctx.fillStyle = bgRaised;
      if (isTui) {
        ctx.fillRect(60, cardY, cardW, 36);
        ctx.strokeStyle = border;
        ctx.strokeRect(60, cardY, cardW, 36);
      } else {
        ctx.beginPath();
        ctx.roundRect(60, cardY, cardW, 36, [8, 8, 0, 0]);
        ctx.fill();
      }

      ctx.fillStyle = textTertiary;
      ctx.font = '13px ' + font;
      ctx.fillText(isTui ? '┌─[ terminal: active article buffer ]' : 'article-content.md', 80, cardY + 23);

      // Render actual code snippet or article excerpt
      if (snapshot.codeSnippet) {
        ctx.font = '14px ' + font;
        const lines = snapshot.codeSnippet.split('\n').slice(0, 5);
        lines.forEach((line, lIdx) => {
          ctx.fillStyle = lIdx % 2 === 0 ? accent : textPrimary;
          ctx.fillText(line.slice(0, 75), 84, cardY + 68 + lIdx * 28);
        });
      } else {
        ctx.font = '15px ' + font;
        ctx.fillStyle = textPrimary;
        ctx.fillText('// Verified production target parameters and security checklist', 84, cardY + 70);
        ctx.fillStyle = textSecondary;
        ctx.fillText('All systems aligned with domain architecture and security specifications.', 84, cardY + 106);
        ctx.fillStyle = accent;
        ctx.fillText('const verificationScope = { network: "hardened", a11y: "wcag-aa" };', 84, cardY + 142);
        ctx.fillStyle = textTertiary;
        ctx.fillText('// Ready for continuous automated testing across all environments.', 84, cardY + 178);
      }

      // Tags row
      if (snapshot.tags.length > 0) {
        let tagX = 84;
        snapshot.tags.forEach((tag) => {
          const tagW = ctx.measureText('#' + tag).width + 16;
          ctx.fillStyle = bgRaised;
          if (isTui) {
            ctx.fillRect(tagX, cardY + cardH - 36, tagW, 22);
            ctx.strokeStyle = border;
            ctx.strokeRect(tagX, cardY + cardH - 36, tagW, 22);
          } else {
            ctx.beginPath();
            ctx.roundRect(tagX, cardY + cardH - 36, tagW, 22, 4);
            ctx.fill();
          }
          ctx.fillStyle = accent;
          ctx.font = '11px ' + font;
          ctx.fillText('#' + tag, tagX + 8, cardY + cardH - 21);
          tagX += tagW + 8;
        });
      }
    } else {
      // Homepage View: Profile Summary & Post Cards Grid
      const colW = 436;
      const colH = 240;

      // Card 1
      ctx.fillStyle = bgSurface;
      if (isTui) {
        ctx.fillRect(60, 275, colW, colH);
        ctx.strokeStyle = border;
        ctx.strokeRect(60, 275, colW, colH);
      } else {
        ctx.beginPath();
        ctx.roundRect(60, 275, colW, colH, 8);
        ctx.fill();
        ctx.strokeStyle = border;
        ctx.stroke();
      }

      ctx.fillStyle = accent;
      ctx.font = 'bold 18px ' + font;
      ctx.fillText(snapshot.title, 84, 315);
      ctx.fillStyle = textSecondary;
      ctx.font = '14px ' + font;
      ctx.fillText(descText.slice(0, 48), 84, 348);
      ctx.fillStyle = textTertiary;
      ctx.font = '12px ' + font;
      ctx.fillText('Nov 03, 2026  •  3 min read', 84, 380);

      // Card 2
      ctx.fillStyle = bgSurface;
      if (isTui) {
        ctx.fillRect(528, 275, colW, colH);
        ctx.strokeStyle = border;
        ctx.strokeRect(528, 275, colW, colH);
      } else {
        ctx.beginPath();
        ctx.roundRect(528, 275, colW, colH, 8);
        ctx.fill();
        ctx.strokeStyle = border;
        ctx.stroke();
      }

      ctx.fillStyle = textPrimary;
      ctx.font = 'bold 18px ' + font;
      ctx.fillText('Architecture & Design Systems', 552, 315);
      ctx.fillStyle = textSecondary;
      ctx.font = '14px ' + font;
      ctx.fillText('Dual TUI and Standard mode technical specifications.', 552, 348);
      ctx.fillStyle = textTertiary;
      ctx.font = '12px ' + font;
      ctx.fillText('Oct 28, 2026  •  5 min read', 552, 380);
    }

    // 8. Footer
    ctx.fillStyle = textTertiary;
    ctx.font = '13px ' + font;
    ctx.fillText('© 2026 Pomegranate  •  Published via Astro 5', 60, 580);
    ctx.fillText('[ 100% On-Device Live Preview ]', 780, 580);

    return canvas.toDataURL('image/webp');
  } catch {
    const fallback =
      THEME_PREVIEWS.find((p) => p.theme === themeId && p.variant === variant) ||
      THEME_PREVIEWS.find((p) => p.theme === themeId && p.variant === 'dark');
    return fallback?.src || '';
  }
}
