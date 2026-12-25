---
title: "Welcome to Pomegranate"
description: "A complete tour of Pomegranate: write, import, listen, theme, publish, and update your blog from one place."
pubDate: 2026-12-23
tags: ["getting-started", "tour"]
draft: false
---

Welcome. This post is your complete tour of Pomegranate, a terminal-flavoured publishing platform that turns a folder of Markdown files into a website you own. Read it once, try out the tools while you browse, and remove it whenever you are ready to publish your own writing.

To delete any post, open the **Content** tab in your local dashboard at `/settings` to move it into the built-in Trash Bin, where it stays for 7 days before permanent removal. You can also delete the `.md` file directly from `Blogs/standalone/` on disk.

## What Pomegranate is

Pomegranate is a static blog. Your articles live as plain Markdown files inside the repository, the site is built into ordinary HTML, CSS, and JavaScript files, and there is no server or database to maintain.

Everything you use to write, upload, import, customize, and publish lives inside a **local-only dashboard**. That dashboard exists only on your own computer or inside your private GitHub Codespace. It is never included in the published website that visitors see.

## Getting started

### In your browser (no installation)

If you opened this project from the launch button, GitHub created a private cloud workspace (a Codespace) for you, installed the runtime automatically, and started the app.

The blog you are reading right now is your live preview. Your private dashboard lives at `/settings`. Look for the gear icon on the right side of the top header bar. That icon appears only on `localhost`, `127.0.0.1`, `[::1]`, or your own exact Codespaces preview address. Visitors on the published site never see it.

When you step away, the workspace stops on its own. To pick up where you left off, open the **Resume link** shown in the **Deploy** tab of your dashboard, or visit `github.com/codespaces`. Anything you have not pushed to GitHub stays only inside that workspace, so push your changes often.

### On your own computer

If you prefer working locally:

1. Install Bun.
2. Clone your copy of the repository.
3. Run `bun install` in the project folder.
4. Run `bun run dev` and open `http://localhost:4321`.

The development server runs on port `4321`, and your local dashboard is available at `http://localhost:4321/settings`.

## Your first post

Posts are plain Markdown (`.md` or `.mdx`) files stored in the repository root under `Blogs/`:

- Standalone articles live in `Blogs/standalone/`.
- Multi-part series live in subfolders inside `Blogs/series/<series-name>/` (for example `Blogs/series/learning-rust/01-setup.md` and `02-ownership.md`).

Each post starts with a small block of YAML settings called frontmatter:

```markdown
---
title: "My first post"
description: "One sentence that appears in search results and link previews."
pubDate: 2026-12-23
tags: ["notes"]
draft: false
---

Write your article here using standard Markdown.
```

The four required fields are `title`, `description`, `pubDate` (in `YYYY-MM-DD` format), and `tags` (a list with at least one tag). Optional fields include:

- `updatedDate`: when you revised the article.
- `draft`: set to `true` to hide a post from your published site while still previewing it in your local dashboard. Defaults to `false`.
- `heroImage`: optional image path for the post.
- `series`, `seriesPart`, and `seriesTotal`: used together when a post belongs to a multi-part series. Include all three for series episodes, and omit all three for standalone posts.
- `words`, `changelog`, `canonicalUrl`, `importedFrom`, and `importId`: optional metadata managed by the loader or importer.

If you drop a quick note without every field filled in, Pomegranate's content loader automatically infers missing details like title, description, publication date, tags, and word count from the file content and path.

You can write in any text editor and save directly into `Blogs/`, or use the dashboard editor. While the development server is running, Pomegranate refreshes your posts automatically.

## The dashboard (local only)

Open `/settings` to reach your private workspace. Everything inside `/settings` is local-only and is stripped out completely when your site is built for publishing.

The main **Settings** view is organized into six category tabs, plus a dedicated search button (<kbd>Alt</kbd>+<kbd>F</kbd>) on the right edge of the tab bar:

- **Profile**: set your author name, handle, role, bio, site URL, avatar or logo image, and social links.
- **Appearance**: choose your default theme pack, typography options, and initial color mode (light, dark, or system).
- **Reader**: switch individual article reading tools on or off for your visitors.
- **Content**: control home page visibility (standalone posts, series, and counters), browse or delete published posts, reorder series episodes, and recover or permanently clear soft-deleted posts from the 7-day **Trash Bin**.
- **Deploy**: push your site to GitHub with one button inside a Codespace, follow the first-run publishing checklist, copy your personal Resume link, or connect via GitHub Device Flow when running on `localhost`. This tab also includes links and live URL fields for GitHub Pages, Vercel, Netlify, and Cloudflare Pages.
- **Privacy & Advanced**: configure the opt-in cookie-free analytics toggle and footer privacy badge, download a ZIP backup of your site, revert your last Git commit safely, save an optional Groq API key for audio transcription, and inspect or edit the raw `profile.json` file.

Next to the main Settings tab bar, the **File Upload** tab holds the document converter and web importer. Whenever a newer release of Pomegranate is published, an **Update available** banner appears near the top of `/settings`.

## Bringing your writing in

### Upload a file

Open the **File Upload** tab in your local dashboard to drop in existing notes and documents. Pomegranate converts them into Markdown posts for you:

- **Markdown and text**: `.md`, `.markdown`, `.mdx`, `.txt`
- **Web and documents**: `.html`, `.htm`, `.docx`, and `.pdf` (extracts digital text directly, and automatically runs on-device OCR on scanned or image-only PDFs)
- **Data tables**: `.csv` and `.json` (formatted cleanly as Markdown tables or code blocks)
- **Images (on-device OCR)**: `.png`, `.jpg`, `.jpeg`, `.webp`, `.bmp`, `.tiff`, `.gif`
- **Audio (optional transcription)**: `.mp3`, `.wav`, `.m4a`, `.ogg`, `.flac`, `.aac` using your own Groq API key (Whisper Large V3), saved only in your browser's local storage

File uploads are capped at 25 MB for direct blog uploads and 50 MB for converted files (75 MB encoded request limit).

The upload box doubles as a miniature side-view football pitch themed to match your active palette. Kick the ball into the right-hand **UPLOAD** goal to choose a file from your computer, or into the left-hand **IMPORT** goal to bring in posts from a link:

- <kbd>ArrowLeft</kbd> / <kbd>ArrowRight</kbd> to move
- <kbd>ArrowUp</kbd> to jump and <kbd>ArrowDown</kbd> to slide
- <kbd>Space</kbd>: tap for a ground pass, hold for a lofted kick
- <kbd>Shift</kbd>+<kbd>ArrowUp</kbd> for a rainbow flick, bicycle kick, or flip
- <kbd>Shift</kbd>+<kbd>ArrowRight</kbd> for a step-over
- <kbd>Shift</kbd>+<kbd>ArrowLeft</kbd> for a roulette spin
- <kbd>Shift</kbd>+<kbd>ArrowDown</kbd> for a Cruyff turn

Prefer not to play? Press <kbd>Enter</kbd> on the upload area to open the file picker immediately, or type directly into the **Import from link** field just below the pitch.

### Import from the web

The importer in your local dashboard can discover and bring in writing from:

- An RSS or Atom feed address
- A sitemap address
- A single article web page
- A Medium profile, publication, feed, or single post link
- A Medium export ZIP archive (up to 50 MB)
- A saved web page HTML file from your browser (up to 10 MB)

Images found in imported posts are downloaded into your project so they stay available and do not break later. Pomegranate respects `robots.txt`, refuses to pull member-only or paywalled Medium text, and stops cleanly rather than trying to bypass bot challenges.

Before importing, you must tick the confirmation checkbox stating that you wrote the posts or have the right to republish them. After discovery, you can review each item, stage imports as drafts, group related posts into a series (with automatic series suggestions), and undo an entire import batch later if you change your mind.

## Reading experience

### Themes and modes

Seven built-in themes ship with Pomegranate: **Pomegranate**, **Catppuccin**, **Gruvbox**, **Solarized**, **Tokyo Night**, **Nord**, and **Dracula**. Each includes dark and light variants, plus a System preference that follows your device setting.

Pomegranate uses the terminal-inspired layout with hairline brackets and crisp framing. The other six themes switch into the standard rounded-card layout while preserving the same content and tools. Press <kbd>T</kbd> or click the palette icon in the header to open the theme carousel switcher (an accessible list view fallback is built right in). Your choice persists in your browser.

### Search

Press <kbd>/</kbd> or <kbd>Ctrl</kbd>+<kbd>K</kbd> from anywhere on the site to search every post instantly. Search uses a static Pagefind index generated at build time, so it runs locally in your browser without sending queries to any external search service.

### Listen

Open any article and click **Listen** to have it read aloud directly on your device. Audio is synthesized locally in your browser using KittenTTS Nano (English, downloaded quietly during idle time and cached in your browser). If you want higher-definition English voices, you can opt in to downloading the Kokoro-82M HD Studio Pack (roughly 92 MB, cached locally on your device).

While audio plays, words highlight in sync using the browser's CSS Custom Highlight API without modifying the page text or interfering with selection, search, or highlights. On constrained devices or browsers without WebAssembly support, Pomegranate falls back to your system's built-in speech voices. Nothing you read is sent to a server.

### Interactive article tools

Every article includes reader tools you can toggle from the **Reader** tab of your local dashboard:

- **Eye Comfort (Reader Mode)**: press <kbd>Alt</kbd>+<kbd>R</kbd> (or <kbd>Esc</kbd> to exit) for a distraction-free reading layout with a warmer, reduced-blue-light palette.
- **Passage Highlighter**: select text on any article to highlight passages privately in your browser's local storage. Highlights never leave your device.
- **Text Magnifier**: inspect dense code blocks or terminal output closely.
- **Copy Link** and **Copy as Markdown**: share a link or grab the clean Markdown source of an article in one click.
- **Table of Contents** and **Reading Progress Bar**: jump between sections and keep track of where you are in longer write-ups.
- **Related Posts**, **Previous / Next navigation**, **Changelog popover**, **collapsible spoilers**, and **sidenotes/footnotes**.
- **Rich technical formatting**: Shiki syntax-highlighted code blocks with a copy button, KaTeX math formulas, `<Mermaid />` diagrams, and `<Asciinema />` terminal replays.

### Series, tags and filters

On the home feed, visitors can switch between **Latest**, **Standalone**, and **Series** views, and filter posts by tag. Multi-part series automatically display episode progress and connect neighboring parts in sequence.

### Feeds and link previews

Pomegranate automatically generates RSS feeds at `/feed.xml` and `/rss.xml`, an XML sitemap at `/sitemap-index.xml`, and custom social preview (Open Graph) images under `/og/` for every post during the build.

## Publishing

When you are ready to share your blog with the world from a Codespace:

1. Open `/settings` and go to the **Deploy** tab.
2. Click **Push to GitHub**. The first time, Pomegranate asks for confirmation to create your own copy of this project on your GitHub account. Everything pushed to your GitHub copy — including drafts — is public, so do not push anything private.
3. Follow the built-in first-run checklist directly underneath:
   - Open your repository's **Actions** tab on GitHub and click the button to enable workflows (GitHub turns them off by default on forks).
   - Open **Settings**, then **Pages**, and set the **Source** to **GitHub Actions**.
4. Once the workflow finishes, your live site appears at `https://<your-username>.github.io/<repository-name>/` (or `https://<your-username>.github.io/` if your repository matches your username). Pomegranate automatically resolves sub-path links and assets so styles and images load cleanly on GitHub Pages.

If you run Pomegranate on your own computer instead of a Codespace, the **Deploy** tab offers GitHub Device Flow authentication so you can connect and push without setting up manual credentials. Ready-made configuration files for Vercel (`vercel.json`), Netlify (`netlify.toml`), and Cloudflare Pages (`wrangler.toml`) are also included in the repository root.

## Comments

Comments are powered by Giscus, which stores conversations inside GitHub Discussions on your repository with no third-party database or ads. Complete step-by-step setup instructions live in `README.md` under **Setting Up Giscus Comments**.

## Backups and export

Inside the **Privacy & Advanced** tab of your local dashboard, you can:

- Click **Export Site as ZIP** to download a backup containing your `Blogs`, `public`, `profile.json`, `src`, `package.json`, and `README.md`.
- Click **Revert Last Commit** to create a safe undo commit when your working tree is clean.
- Restore deleted posts from the **Trash Bin** in the **Content** tab for up to 7 days.

## Keeping Pomegranate up to date

When a new stable release is published upstream, your local dashboard displays an update banner with plain-text release notes and three buttons: **Update now**, **Remind me later**, and **Skip this version**.

Save and push your own work first; Pomegranate refuses to apply an update over a dirty working tree. Updates merge upstream code cleanly while protecting your writing: if an update ever conflicts with a file inside `Blogs/`, Pomegranate automatically keeps your version (including keeping deleted sample posts deleted). If a conflict occurs outside `Blogs/`, Pomegranate aborts the merge cleanly and links you straight to **Sync fork** on GitHub. If container settings changed, the dashboard reminds you to rebuild your Codespace to finish updating.

You can also click **Watch**, then **Releases only** on the upstream repository to receive notifications about new releases.

## Privacy and safety

- The dashboard is strictly local-only and is structurally excluded from the built production site.
- In a Codespace, forwarded port `4321` stays **Private** to your GitHub account by default. Do not change it to public.
- Access tokens and local state files live inside `.pomegranate/`, which is ignored by Git and never committed.
- If you add a Groq API key for audio transcription, it stays exclusively in your browser's local storage and is sent directly to Groq only when you ask to transcribe a file.
- Visitor features such as highlighting, theme preferences, and Listen narration run locally in the visitor's browser. Opt-in cookie-free analytics is configurable in **Privacy & Advanced**.

## Troubleshooting

- **Settings icon missing**: confirm you are viewing your local `localhost` address or your own Codespace preview address. The icon is intentionally hidden everywhere else.
- **Push says you need to connect first**: click **Push to GitHub** and accept the prompt to link your GitHub copy before saving further edits.
- **The workspace stopped**: open your bookmarked **Resume link** from the **Deploy** tab, or visit `github.com/codespaces`.
- **Updates say Sync fork**: open your repository on GitHub and click **Sync fork** to review and finish the update there.
- **Site looks unstyled on GitHub Pages**: verify that Pages **Source** is set to **GitHub Actions** rather than deploying from a branch.

## What now?

Delete this tour post when you are ready, write your own first article, and press **Push to GitHub**. Welcome aboard.
