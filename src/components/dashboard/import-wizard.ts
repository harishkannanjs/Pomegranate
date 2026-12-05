import type { DiscoveredPost, SeriesSuggestion } from '@/lib/import/types';

export interface ImportWizardRow extends DiscoveredPost {
  selected: boolean;
  track: 'standalone' | 'series';
  seriesName: string;
  seriesPart: number | '';
  filename: string;
  collision: boolean;
  collisionName: string;
  seriesConflict: string;
  status: string;
  error?: string;
  imagesSaved?: string[];
  imageWarnings?: string[];
}

export interface OpenInEditorPayload {
  markdown: string;
  filename: string;
  title: string;
  pubDate: string;
  tags: string[];
  description: string;
  draft: boolean;
  track: 'standalone' | 'series';
  seriesName?: string;
  seriesPart?: number;
  seriesTotal?: number;
}

export interface ImportWizardOptions {
  form: HTMLFormElement;
  urlInput: HTMLInputElement;
  findBtn: HTMLButtonElement;
  zipBtn: HTMLButtonElement;
  zipInput: HTMLInputElement;
  rightsInput: HTMLInputElement;
  htmlBtn: HTMLButtonElement;
  htmlInput: HTMLInputElement;
  htmlText: HTMLTextAreaElement;
  htmlPasteBtn: HTMLButtonElement;
  htmlDrop: HTMLElement;
  panel: HTMLElement;
  statusEl: HTMLElement | null;
  seriesDatalist: HTMLDataListElement | null;
  renderMarkdownToHtml: (md: string) => string;
  openInEditor: (payload: OpenInEditorPayload) => void;
  onOpenPostManagement?: () => void;
}

interface ExistingSeriesInfo {
  name: string;
  displayName: string;
  totalEpisodes: number;
  nextEpisode: number;
  episodes: Record<number, { episode: number; filename: string; title: string }>;
}

const PAGE_SIZE = 50;

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugTitle(t: string): string {
  const s = String(t || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return s || 'untitled';
}

function slugSeries(t: string): string {
  return (
    String(t || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'series'
  );
}

function normalizeClientUrl(raw: string): string {
  const v = raw.trim();
  if (!v) return '';
  if (/^@[a-zA-Z0-9_.-]+$/.test(v)) return `https://medium.com/${v}`;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(v)) return `https://${v.replace(/^\/+/, '')}`;
  return v;
}

function isClientAllowedUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !h ||
      h === 'localhost' ||
      h.endsWith('.localhost') ||
      h.endsWith('.local') ||
      h.endsWith('.internal') ||
      h === '::1' ||
      h === '0.0.0.0' ||
      /^\d+$/.test(h) ||
      /^0x[0-9a-f.]+$/i.test(h) ||
      /^0[0-7.]+$/.test(h) ||
      /^127\./.test(h) ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^169\.254\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
      /^fc|^fd|^fe80/i.test(h)
    ) {
      return false;
    }
    return h.includes('.');
  } catch {
    return false;
  }
}

function isLikelySingleArticleUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    const segments = u.pathname.split('/').filter(Boolean);
    if (host === 'medium.com' || host === 'www.medium.com') {
      if (segments[0] === 'feed') return false;
      if (segments[0] === 'p' && segments[1]) return true;
      if (segments[0]?.startsWith('@')) return segments.length >= 2;
      if (
        segments[0] &&
        !['tag', 'tags', 'm', 'search', 'plans', 'about', 'me', 'new-story'].includes(
          segments[0].toLowerCase()
        )
      ) {
        return segments.length >= 2;
      }
      return false;
    }
    if (host.endsWith('.medium.com')) {
      return segments.length > 0 && segments[0].toLowerCase() !== 'feed';
    }

    const p = u.pathname.toLowerCase();
    if (
      /\.(xml|rss|atom|json)$/i.test(p) ||
      /sitemap/i.test(p) ||
      /\/(feed|rss|atom)\/?$/i.test(p)
    ) {
      return false;
    }
    const clean = p.replace(/\/+$/, '');
    if (!clean) return false;
    if (
      /^\/(blog|posts|post|articles|article|writing|notes|essays|stories|archive|all|latest|journal)$/i.test(
        clean
      )
    ) {
      return false;
    }
    if (
      /^\/(@[^/]+|u\/[^/]+|author\/[^/]+|authors\/[^/]+|tag\/[^/]+|tags\/[^/]+|category\/[^/]+|categories\/[^/]+|page\/\d+)$/i.test(
        clean
      )
    ) {
      return false;
    }
    return (
      /\/\d{4}\/\d{2}\//.test(p) ||
      /\/(blog|posts|post|p|articles|article|writing|notes|essays|stories)\/[^/]+/.test(p)
    );
  } catch {
    return false;
  }
}

function btnHtml(label: string, attrs: string, extraClass = ''): string {
  return `<button type="button" class="import-btn ${extraClass}" ${attrs}><span class="import-tui-b" aria-hidden="true">[ </span>${label}<span class="import-tui-b" aria-hidden="true"> ]</span></button>`;
}

export function initImportWizard(options: ImportWizardOptions) {
  const {
    form,
    urlInput,
    findBtn,
    zipBtn,
    zipInput,
    rightsInput,
    htmlBtn,
    htmlInput,
    htmlText,
    htmlPasteBtn,
    htmlDrop,
    panel,
    statusEl,
    seriesDatalist,
    renderMarkdownToHtml,
    openInEditor,
    onOpenPostManagement,
  } = options;

  let activeController: AbortController | null = null;
  let existingFiles = new Set<string>(); // lowercased relPaths e.g. "blogs/standalone/foo.md"
  let existingSeries: Record<string, ExistingSeriesInfo> = {};

  let state: {
    phase: 'idle' | 'discover' | 'review' | 'commit' | 'summary';
    sourceLabel: string;
    sourceKind: string;
    warnings: string[];
    rows: ImportWizardRow[];
    suggestions: SeriesSuggestion[];
    selectedRowId: string | null;
    page: number;
    rightsConfirmed: boolean;
    downloadImages: boolean;
    drafts: boolean;
    importId: string | null;
    succeeded: number;
    failed: number;
    imagesSavedCount: number;
    allCommitWarnings: string[];
  } = {
    phase: 'idle',
    sourceLabel: '',
    sourceKind: '',
    warnings: [],
    rows: [],
    suggestions: [],
    selectedRowId: null,
    page: 1,
    rightsConfirmed: false,
    downloadImages: true,
    drafts: true,
    importId: null,
    succeeded: 0,
    failed: 0,
    imagesSavedCount: 0,
    allCommitWarnings: [],
  };

  function say(msg: string) {
    if (statusEl) statusEl.textContent = msg;
  }

  function manualFallbackHtml(): string {
    return `<div class="import-actions-row">${btnHtml(
      'Medium export ZIP',
      'id="import-manual-zip"'
    )}${btnHtml('Import saved page', 'id="import-manual-html"')}</div>`;
  }

  function openSavedHtmlPicker() {
    const details = document.getElementById('import-manual') as HTMLDetailsElement | null;
    if (details) details.open = true;
    htmlBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
    htmlBtn.focus({ preventScroll: true });
    htmlBtn.click();
  }

  function wireManualFallback() {
    const manualZip = document.getElementById('import-manual-zip') as HTMLButtonElement | null;
    if (manualZip) manualZip.onclick = () => zipBtn.click();
    const manualHtml = document.getElementById('import-manual-html') as HTMLButtonElement | null;
    if (manualHtml) manualHtml.onclick = () => openSavedHtmlPicker();
  }

  async function handleSavedHtmlFile(file: File) {
    if (!rightsInput.checked) {
      say('tick the rights checkbox before importing a saved page');
      rightsInput.focus();
      return;
    }
    if (!/\.html?$/i.test(file.name)) {
      say('choose a saved .html or .htm page');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      say('saved HTML is larger than the 10 MB limit');
      return;
    }
    let text = '';
    try {
      text = await file.text();
    } catch {
      say('could not read that saved page');
      return;
    }
    await startSavedHtml(text, file.name);
  }

  async function startSavedHtml(html: string, filename: string) {
    if (!rightsInput.checked) {
      say('tick the rights checkbox before importing a saved page');
      rightsInput.focus();
      return;
    }
    if (!html.trim()) {
      say('paste the saved page HTML first');
      htmlText.focus();
      return;
    }
    const bytes = new Blob([html]).size;
    if (bytes > 10 * 1024 * 1024) {
      say(`saved HTML is ${(bytes / (1024 * 1024)).toFixed(1)} MB; the limit is 10 MB`);
      return;
    }
    const rawUrl = urlInput.value.trim();
    let normalized = '';
    if (rawUrl) {
      const candidate = normalizeClientUrl(rawUrl);
      if (isClientAllowedUrl(candidate)) normalized = candidate;
    }
    await startDiscovery({
      url: normalized || undefined,
      html,
      savedHtmlFilename: filename,
      rightsConfirmed: true,
    });
  }

  function stepNav(curIdx: number): string {
    const names = ['Source', 'Discover', 'Review', 'Import'];
    return `<div class="import-steps" role="list">${names
      .map(
        (n, i) =>
          `<span role="listitem" class="import-step ${i === curIdx ? 'cur' : i < curIdx ? 'done' : ''}">${i + 1} ${n}</span>`
      )
      .join('')}</div>`;
  }

  async function refreshRepoContext() {
    try {
      const [blogsRes, seriesRes] = await Promise.all([
        fetch('/api/list-blogs'),
        fetch('/api/series-info'),
      ]);
      if (blogsRes.ok) {
        const bData = await blogsRes.json();
        const nextFiles = new Set<string>();
        for (const b of bData.blogs || []) {
          if (b.relPath) nextFiles.add(String(b.relPath).toLowerCase());
        }
        existingFiles = nextFiles;
      }
      if (seriesRes.ok) {
        const sData = await seriesRes.json();
        if (sData && typeof sData === 'object') {
          existingSeries = sData;
          if (seriesDatalist) {
            seriesDatalist.innerHTML = Object.values(existingSeries)
              .map((s) => `<option value="${esc(s.name)}">${esc(s.displayName)}</option>`)
              .join('');
          }
        }
      }
    } catch {}
  }

  function computeRowCollisionsAndConflicts() {
    const seenTargets = new Set<string>();
    const seriesPartOwner = new Map<string, string>(); // "seriesSlug:part" -> rowId

    for (const row of state.rows) {
      const baseSlug = slugTitle(row.title);
      const isSeries = row.track === 'series';
      const sSlug = isSeries ? slugSeries(row.seriesName || 'series') : '';
      const dirPrefix = isSeries ? `blogs/series/${sSlug}` : 'blogs/standalone';

      const candidate = (name: string) => `${dirPrefix}/${name.toLowerCase()}`;
      let finalName = `${baseSlug}.md`;
      let collision = false;

      if (existingFiles.has(candidate(finalName)) || seenTargets.has(candidate(finalName))) {
        collision = true;
        finalName = `${baseSlug}-imported.md`;
        let n = 2;
        while (existingFiles.has(candidate(finalName)) || seenTargets.has(candidate(finalName))) {
          finalName = `${baseSlug}-${n}.md`;
          n++;
        }
      }

      if (row.selected) {
        seenTargets.add(candidate(finalName));
      }
      row.filename = finalName;
      row.collision = collision;
      row.collisionName = finalName;

      // Series episode conflict check
      row.seriesConflict = '';
      if (row.selected && isSeries && row.seriesName.trim()) {
        const ep = typeof row.seriesPart === 'number' ? row.seriesPart : parseInt(String(row.seriesPart || ''), 10);
        if (isNaN(ep) || ep < 1) {
          row.seriesConflict = 'Part number must be >= 1';
        } else {
          const existing = existingSeries[sSlug];
          if (existing?.episodes?.[ep]) {
            const epInfo = existing.episodes[ep];
            if (epInfo.filename.toLowerCase() !== finalName.toLowerCase()) {
              row.seriesConflict = `Part ${ep} already used by "${epInfo.filename}" in "${sSlug}"`;
            }
          }
          const batchKey = `${sSlug}:${ep}`;
          if (!row.seriesConflict) {
            if (seriesPartOwner.has(batchKey)) {
              row.seriesConflict = `Duplicate part ${ep} in "${sSlug}" within this batch`;
            } else {
              seriesPartOwner.set(batchKey, row.id);
            }
          }
        }
      }
    }
  }

  async function ensureRowContent(row: ImportWizardRow): Promise<string> {
    if (row.cachedMarkdown && row.cachedMarkdown.trim()) {
      return row.cachedMarkdown;
    }
    const res = await fetch('/api/import/fetch-post', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: row.canonicalUrl,
        zipSessionId: row.zipSessionId,
        zipEntry: row.zipEntry,
        cachedHtml: row.cachedHtml,
        title: row.title,
        pubDate: row.pubDate,
        tags: row.tags,
        description: row.excerpt,
        canonicalUrl: row.canonicalUrl,
        importedFrom: row.importedFrom,
        rightsConfirmed: state.rightsConfirmed,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Could not extract post content');
    }
    const md: string = typeof data.markdown === 'string' ? data.markdown : '';
    row.cachedMarkdown = md;
    if (typeof data.wordCount === 'number' && data.wordCount > 0) {
      row.wordCount = data.wordCount;
    }
    if (Array.isArray(data.images)) {
      row.images = data.images;
      row.imageCount = data.images.length;
    }
    return md;
  }

  function buildFullFrontmatterMarkdown(row: ImportWizardRow, bodyMd: string): string {
    const cleanBody = bodyMd.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trimStart();
    const tags = row.tags?.length ? row.tags : ['imported'];
    const lines = [
      '---',
      `title: ${JSON.stringify(row.title || 'Untitled Post')}`,
      `pubDate: ${JSON.stringify(row.pubDate || new Date().toISOString().split('T')[0])}`,
      `description: ${JSON.stringify(row.excerpt || `Imported article: ${row.title}`)}`,
      'tags:',
      ...tags.map((t) => `  - ${t}`),
    ];
    if (row.canonicalUrl) lines.push(`canonicalUrl: ${JSON.stringify(row.canonicalUrl)}`);
    if (row.importedFrom) lines.push(`importedFrom: ${JSON.stringify(row.importedFrom)}`);
    if (row.track === 'series' && row.seriesName.trim()) {
      const part = typeof row.seriesPart === 'number' ? row.seriesPart : parseInt(String(row.seriesPart || '1'), 10) || 1;
      const sameSeriesRows = state.rows.filter(
        (r) => r.selected && r.track === 'series' && slugSeries(r.seriesName) === slugSeries(row.seriesName)
      );
      const total = Math.max(part, sameSeriesRows.length);
      lines.push(`series: ${JSON.stringify(row.seriesName.trim())}`);
      lines.push(`seriesPart: ${part}`);
      lines.push(`seriesTotal: ${total}`);
    }
    lines.push(`draft: ${state.drafts}`);
    lines.push('---', '', cleanBody);
    return lines.join('\n');
  }

  function cancelDiscovery() {
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
    if (state.phase === 'discover') {
      state.phase = 'idle';
      panel.classList.add('hidden');
      panel.innerHTML = '';
      say('import cancelled');
    }
  }

  function renderDiscoverScreen(label: string) {
    state.phase = 'discover';
    panel.classList.remove('hidden');
    panel.innerHTML = `
      ${stepNav(1)}
      <div class="import-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
        <i id="import-discover-bar"></i>
      </div>
      <div class="import-found" id="import-discover-found">
        Contacting <b>${esc(label)}</b>... <span class="import-cursor" aria-hidden="true">█</span>
      </div>
      <div id="import-discover-warnings"></div>
      <div class="import-actions-row">
        ${btnHtml('Cancel', 'id="import-cancel-btn"')}
      </div>
    `;

    const cancelBtn = document.getElementById('import-cancel-btn');
    if (cancelBtn) {
      cancelBtn.onclick = cancelDiscovery;
    }
  }

  function appendDiscoverWarning(msg: string) {
    const box = document.getElementById('import-discover-warnings');
    if (!box) return;
    const div = document.createElement('div');
    div.className = 'import-warn';
    div.textContent = msg;
    box.appendChild(div);
  }

  function addDiscoveredPost(p: DiscoveredPost) {
    const row: ImportWizardRow = {
      ...p,
      selected: true,
      track: 'standalone',
      seriesName: '',
      seriesPart: '',
      filename: `${slugTitle(p.title)}.md`,
      collision: false,
      collisionName: `${slugTitle(p.title)}.md`,
      seriesConflict: '',
      status: '',
    };
    state.rows.push(row);

    const foundEl = document.getElementById('import-discover-found');
    const barEl = document.getElementById('import-discover-bar');
    const barTrack = barEl?.parentElement;
    const count = state.rows.length;
    if (foundEl) {
      foundEl.innerHTML = `Found <b>${count}</b> post${count === 1 ? '' : 's'}... <span class="import-cursor" aria-hidden="true">█</span>`;
    }
    const pct = Math.min(95, Math.max(10, Math.round((count / Math.max(count + 2, 10)) * 100)));
    if (barEl) barEl.style.width = `${pct}%`;
    if (barTrack) barTrack.setAttribute('aria-valuenow', String(pct));
  }

  function getActiveSuggestions(): Array<SeriesSuggestion & { unmatchedIds: string[] }> {
    const out: Array<SeriesSuggestion & { unmatchedIds: string[] }> = [];
    for (const sug of state.suggestions) {
      const unmatched = sug.posts.filter((sp) => {
        const row = state.rows.find((r) => r.id === sp.id);
        return row && row.track === 'standalone';
      });
      if (unmatched.length >= 2) {
        out.push({ ...sug, unmatchedIds: unmatched.map((u) => u.id) });
      }
    }
    return out;
  }

  function renderReviewFooter() {
    const footEl = document.getElementById('import-review-foot');
    if (!footEl) return;
    computeRowCollisionsAndConflicts();

    const selectedRows = state.rows.filter((r) => r.selected);
    const n = selectedRows.length;
    const missingSeriesName = selectedRows.some((r) => r.track === 'series' && !r.seriesName.trim());
    const hasConflict = selectedRows.some((r) => Boolean(r.seriesConflict));

    footEl.innerHTML = `
      <label class="import-foot-check">
        <input type="checkbox" id="import-rights-confirm" ${state.rightsConfirmed ? 'checked' : ''} />
        <span>I wrote these posts, or I have the right to republish them.</span>
      </label>
      <label class="import-foot-check">
        <input type="checkbox" id="import-dl-images" ${state.downloadImages ? 'checked' : ''} />
        <span>Download images into the repo (recommended)</span>
      </label>
      <label class="import-foot-check">
        <input type="checkbox" id="import-as-drafts" ${state.drafts ? 'checked' : ''} />
        <span>Import as drafts so I can review each before publishing</span>
      </label>
      <div class="import-path-note">
        Files land in <b>Blogs/standalone/</b> and <b>Blogs/series/&lt;name&gt;/</b>; images in <b>public/imported/&lt;slug&gt;/</b>. Existing files are never overwritten.
        ${missingSeriesName ? '<span class="import-bad"> A series entry has no series name.</span>' : ''}
        ${hasConflict ? '<span class="import-bad"> Resolve series part conflicts before importing.</span>' : ''}
      </div>
      <div class="import-actions-row">
        <button type="button" id="import-commit-btn" class="import-btn import-btn-pri" ${
          state.rightsConfirmed && n > 0 && !missingSeriesName && !hasConflict ? '' : 'disabled'
        }>
          <span class="import-tui-b" aria-hidden="true">[ </span>Import ${n} post${n === 1 ? '' : 's'}<span class="import-tui-b" aria-hidden="true"> ]</span>
        </button>
        ${btnHtml('Start over', 'id="import-start-over-btn"')}
      </div>
    `;

    const ownEl = document.getElementById('import-rights-confirm') as HTMLInputElement | null;
    const dlEl = document.getElementById('import-dl-images') as HTMLInputElement | null;
    const drEl = document.getElementById('import-as-drafts') as HTMLInputElement | null;
    const goEl = document.getElementById('import-commit-btn') as HTMLButtonElement | null;
    const backEl = document.getElementById('import-start-over-btn');

    const updateBtn = () => {
      if (!goEl) return;
      const curSelected = state.rows.filter((r) => r.selected);
      const miss = curSelected.some((r) => r.track === 'series' && !r.seriesName.trim());
      const conf = curSelected.some((r) => Boolean(r.seriesConflict));
      goEl.disabled = !(state.rightsConfirmed && curSelected.length > 0 && !miss && !conf);
    };

    ownEl?.addEventListener('change', () => {
      state.rightsConfirmed = Boolean(ownEl.checked);
      updateBtn();
    });
    dlEl?.addEventListener('change', () => {
      state.downloadImages = Boolean(dlEl.checked);
    });
    drEl?.addEventListener('change', () => {
      state.drafts = Boolean(drEl.checked);
    });
    if (goEl) goEl.onclick = () => runCommit();
    if (backEl) {
      backEl.onclick = () => {
        state.phase = 'idle';
        panel.classList.add('hidden');
        panel.innerHTML = '';
        say('ready');
      };
    }
  }

  async function renderPreviewForRow(row: ImportWizardRow) {
    const pvEl = document.getElementById('import-preview-pane');
    if (!pvEl) return;
    pvEl.innerHTML = `<div class="import-pvp-meta">Loading preview for <b>${esc(row.title)}</b>... <span class="import-cursor" aria-hidden="true">█</span></div>`;

    try {
      const md = await ensureRowContent(row);
      const rendered = renderMarkdownToHtml(md);
      const tagsHtml = (row.tags || [])
        .map((t) => `<span class="import-pv-tag">${esc(t)}</span>`)
        .join(' ');
      pvEl.innerHTML = `
        <div class="import-pv-head">
          <h3>${esc(row.title)}</h3>
          <div class="import-pvp-meta">
            ${esc(row.pubDate)} · ${row.wordCount} words · ${row.imageCount} images
            ${row.canonicalUrl ? ` · <a href="${esc(row.canonicalUrl)}" target="_blank" rel="noopener noreferrer">original</a>` : ''}
          </div>
          ${tagsHtml ? `<div class="import-pv-tags">${tagsHtml}</div>` : ''}
          <div class="import-actions-row" style="margin-top:8px">
            ${btnHtml('Open in editor', 'id="import-pv-open-editor"')}
          </div>
        </div>
        <div class="prose max-w-none text-read-text-primary text-[13px] leading-relaxed">${rendered}</div>
      `;
      const openBtn = document.getElementById('import-pv-open-editor');
      if (openBtn) {
        openBtn.onclick = () => handleOpenRowInEditor(row);
      }
    } catch (err: any) {
      pvEl.innerHTML = `<div class="import-warn">Could not render preview: ${esc(err?.message || 'Error')}</div>`;
    }
  }

  async function handleOpenRowInEditor(row: ImportWizardRow) {
    try {
      say(`loading "${row.title}" into editor`);
      const bodyMd = await ensureRowContent(row);
      const fullMd = buildFullFrontmatterMarkdown(row, bodyMd);
      const partNum =
        typeof row.seriesPart === 'number'
          ? row.seriesPart
          : parseInt(String(row.seriesPart || '1'), 10) || 1;
      const sameSeriesCount =
        row.track === 'series'
          ? Math.max(
              partNum,
              state.rows.filter(
                (r) => r.selected && r.track === 'series' && slugSeries(r.seriesName) === slugSeries(row.seriesName)
              ).length
            )
          : 1;

      openInEditor({
        markdown: fullMd,
        filename: row.filename || `${slugTitle(row.title)}.md`,
        title: row.title,
        pubDate: row.pubDate,
        tags: row.tags?.length ? row.tags : ['imported'],
        description: row.excerpt || `Imported article: ${row.title}`,
        draft: state.drafts,
        track: row.track,
        seriesName: row.track === 'series' ? row.seriesName : undefined,
        seriesPart: row.track === 'series' ? partNum : undefined,
        seriesTotal: row.track === 'series' ? sameSeriesCount : undefined,
      });
      say(`opened "${row.title}" in split editor`);
    } catch (err: any) {
      say(`could not open in editor: ${err?.message || 'error'}`);
    }
  }

  function renderReviewRowsAndControls() {
    computeRowCollisionsAndConflicts();
    const tbEl = document.getElementById('import-review-tb');
    const sugEl = document.getElementById('import-review-sug');
    const rowsEl = document.getElementById('import-review-rows');
    const pagerEl = document.getElementById('import-review-pager');
    if (!tbEl || !sugEl || !rowsEl) return;

    const selectedCount = state.rows.filter((r) => r.selected).length;
    const seriesCount = new Set(
      state.rows.filter((r) => r.selected && r.track === 'series' && r.seriesName.trim()).map((r) => slugSeries(r.seriesName))
    ).size;

    tbEl.innerHTML = `
      <label class="import-tb-check">
        <input type="checkbox" id="import-select-all" ${selectedCount === state.rows.length && state.rows.length > 0 ? 'checked' : ''} />
        <span>Select all</span>
      </label>
      <span><b>${selectedCount}</b> of ${state.rows.length} selected</span>
      <span>${seriesCount} series</span>
      ${btnHtml('All standalone', 'id="import-all-standalone"')}
    `;

    const allCb = document.getElementById('import-select-all') as HTMLInputElement | null;
    if (allCb) {
      allCb.onchange = () => {
        state.rows.forEach((r) => {
          r.selected = allCb.checked;
        });
        renderReviewRowsAndControls();
      };
    }
    const allStdBtn = document.getElementById('import-all-standalone');
    if (allStdBtn) {
      allStdBtn.onclick = () => {
        state.rows.forEach((r) => {
          r.track = 'standalone';
        });
        renderReviewRowsAndControls();
      };
    }

    // Series suggestions (never auto-grouped)
    const activeSugs = getActiveSuggestions();
    sugEl.innerHTML = activeSugs
      .map((s) => {
        const partsList = s.posts
          .map((p) => p.part)
          .sort((a, b) => a - b)
          .join(', ');
        return `<div class="import-sug">
          <span>Looks like a series: <b>${esc(s.name)}</b> (${s.unmatchedIds.length} posts, parts ${esc(partsList)})</span>
          ${btnHtml('Group as series', `data-group-sug="${esc(s.id)}"`)}
        </div>`;
      })
      .join('');

    sugEl.querySelectorAll('[data-group-sug]').forEach((btn) => {
      (btn as HTMLButtonElement).onclick = () => {
        const sugId = btn.getAttribute('data-group-sug');
        const sug = state.suggestions.find((s) => s.id === sugId);
        if (!sug) return;
        for (const sp of sug.posts) {
          const row = state.rows.find((r) => r.id === sp.id);
          if (row) {
            row.track = 'series';
            row.seriesName = sug.name;
            row.seriesPart = sp.part;
          }
        }
        renderReviewRowsAndControls();
      };
    });

    // Pagination beyond 100 rows
    const totalPages = Math.max(1, Math.ceil(state.rows.length / PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;
    const startIdx = state.rows.length > 100 ? (state.page - 1) * PAGE_SIZE : 0;
    const visibleRows = state.rows.length > 100 ? state.rows.slice(startIdx, startIdx + PAGE_SIZE) : state.rows;

    if (pagerEl) {
      if (state.rows.length > 100) {
        pagerEl.innerHTML = `
          <div class="import-pager">
            <span>Showing ${startIdx + 1}–${Math.min(startIdx + PAGE_SIZE, state.rows.length)} of ${state.rows.length}</span>
            ${btnHtml('Prev', `id="import-page-prev" ${state.page <= 1 ? 'disabled' : ''}`)}
            <span>Page ${state.page} / ${totalPages}</span>
            ${btnHtml('Next', `id="import-page-next" ${state.page >= totalPages ? 'disabled' : ''}`)}
          </div>
        `;
        const prevB = document.getElementById('import-page-prev');
        const nextB = document.getElementById('import-page-next');
        if (prevB) prevB.onclick = () => { if (state.page > 1) { state.page--; renderReviewRowsAndControls(); } };
        if (nextB) nextB.onclick = () => { if (state.page < totalPages) { state.page++; renderReviewRowsAndControls(); } };
      } else {
        pagerEl.innerHTML = '';
      }
    }

    rowsEl.innerHTML = '';
    for (const row of visibleRows) {
      const div = document.createElement('div');
      div.className =
        'import-rw' +
        (row.selected ? '' : ' off') +
        (state.selectedRowId === row.id ? ' sel' : '') +
        (row.track === 'series' ? ' isser' : '');
      div.setAttribute('role', 'listitem');
      div.dataset.rowId = row.id;

      div.innerHTML = `
        <label class="import-cb-wrap">
          <input type="checkbox" class="import-cb" aria-label="Import this post" ${row.selected ? 'checked' : ''} />
        </label>
        <input class="import-ti" type="text" aria-label="Title" value="${esc(row.title)}" />
        <div class="import-m">
          <span>${esc(row.pubDate)}</span>
          <span>${row.wordCount} words</span>
          <span>${row.imageCount} images</span>
          <select class="import-track-sel" aria-label="Track">
            <option value="standalone"${row.track === 'standalone' ? ' selected' : ''}>Standalone</option>
            <option value="series"${row.track === 'series' ? ' selected' : ''}>Series entry</option>
          </select>
          ${row.collision ? `<span class="import-bad" title="Will be saved as ${esc(row.collisionName)}">file exists, will be renamed</span>` : ''}
          ${row.seriesConflict ? `<span class="import-bad">${esc(row.seriesConflict)}</span>` : ''}
          <span class="import-row-btns">
            ${btnHtml('Preview', 'data-row-pv="1"', 'import-pv-btn')}
            ${btnHtml('Open in editor', 'data-row-ed="1"', 'import-ed-btn')}
          </span>
        </div>
        <div class="import-ser">
          <input type="text" class="import-ser-name" list="import-series-datalist" placeholder="Series name" aria-label="Series name" value="${esc(row.seriesName)}" />
          <span>part</span>
          <input type="number" class="import-ser-part" min="1" aria-label="Part" value="${esc(row.seriesPart)}" />
        </div>
      `;

      const cb = div.querySelector('.import-cb') as HTMLInputElement;
      const ti = div.querySelector('.import-ti') as HTMLInputElement;
      const trackSel = div.querySelector('.import-track-sel') as HTMLSelectElement;
      const serName = div.querySelector('.import-ser-name') as HTMLInputElement;
      const serPart = div.querySelector('.import-ser-part') as HTMLInputElement;
      const pvBtn = div.querySelector('[data-row-pv]') as HTMLButtonElement;
      const edBtn = div.querySelector('[data-row-ed]') as HTMLButtonElement;

      cb.onchange = () => {
        row.selected = cb.checked;
        renderReviewRowsAndControls();
      };
      ti.oninput = () => {
        row.title = ti.value;
        computeRowCollisionsAndConflicts();
        renderReviewFooter();
      };
      trackSel.onchange = () => {
        row.track = trackSel.value === 'series' ? 'series' : 'standalone';
        if (row.track === 'series' && !row.seriesPart) {
          const sSlug = slugSeries(row.seriesName || 'series');
          row.seriesPart = existingSeries[sSlug]?.nextEpisode || 1;
        }
        renderReviewRowsAndControls();
      };
      serName.oninput = () => {
        row.seriesName = serName.value;
        computeRowCollisionsAndConflicts();
        renderReviewFooter();
      };
      serPart.oninput = () => {
        const val = parseInt(serPart.value, 10);
        row.seriesPart = isNaN(val) ? '' : val;
        computeRowCollisionsAndConflicts();
        renderReviewFooter();
      };
      pvBtn.onclick = () => {
        state.selectedRowId = row.id;
        rowsEl.querySelectorAll('.import-rw').forEach((el) => el.classList.remove('sel'));
        div.classList.add('sel');
        renderPreviewForRow(row);
      };
      edBtn.onclick = () => handleOpenRowInEditor(row);

      rowsEl.appendChild(div);
    }

    renderReviewFooter();
  }

  async function renderReviewScreen() {
    await refreshRepoContext();
    state.phase = 'review';
    state.page = 1;
    say(`review ${state.rows.length} post${state.rows.length === 1 ? '' : 's'}`);

    const warningsHtml = state.warnings.map((w) => `<div class="import-warn">${esc(w)}</div>`).join('');

    panel.innerHTML = `
      ${stepNav(2)}
      ${warningsHtml}
      ${
        state.rows.length === 0
          ? `<div class="import-warn">No posts were found for this link.</div>${manualFallbackHtml()}<div class="import-actions-row">${btnHtml('Start over', 'id="import-empty-reset"')}</div>`
          : `
        <div class="import-rv">
          <div class="import-rv-left">
            <div class="import-tb" id="import-review-tb"></div>
            <div id="import-review-sug"></div>
            <div id="import-review-pager"></div>
            <div class="import-rows" id="import-review-rows" role="list"></div>
          </div>
          <div class="import-rv-right">
            <div class="import-pvp" id="import-preview-pane" aria-live="polite">
              <p class="import-pvp-meta">Select <b>Preview</b> on any post to render it with your active theme, or <b>Open in editor</b> to edit before saving.</p>
            </div>
          </div>
        </div>
        <div class="import-foot2" id="import-review-foot"></div>
      `
      }
    `;

    const emptyReset = document.getElementById('import-empty-reset');
    if (emptyReset) {
      wireManualFallback();
      emptyReset.onclick = () => {
        state.phase = 'idle';
        panel.classList.add('hidden');
        panel.innerHTML = '';
        say('ready');
      };
      return;
    }

    renderReviewRowsAndControls();
    if (state.rows.length === 1) {
      state.selectedRowId = state.rows[0].id;
      renderPreviewForRow(state.rows[0]);
    }
  }

  async function executeCommitSubset(targetRows: ImportWizardRow[]) {
    if (targetRows.length === 0) return;

    const controller = new AbortController();
    activeController = controller;

    const seriesTotals = new Map<string, number>();
    for (const r of state.rows) {
      if (r.selected && r.track === 'series' && r.seriesName.trim()) {
        const sSlug = slugSeries(r.seriesName);
        const part = typeof r.seriesPart === 'number' ? r.seriesPart : parseInt(String(r.seriesPart || '1'), 10) || 1;
        seriesTotals.set(sSlug, Math.max(seriesTotals.get(sSlug) || 0, part));
      }
    }

    const itemsPayload = targetRows.map((r) => {
      const part = typeof r.seriesPart === 'number' ? r.seriesPart : parseInt(String(r.seriesPart || '1'), 10) || 1;
      const sSlug = slugSeries(r.seriesName);
      return {
        id: r.id,
        title: r.title,
        pubDate: r.pubDate,
        description: r.excerpt,
        tags: r.tags,
        canonicalUrl: r.canonicalUrl,
        importedFrom: r.importedFrom,
        track: r.track,
        seriesName: r.track === 'series' ? r.seriesName : undefined,
        seriesPart: r.track === 'series' ? part : undefined,
        seriesTotal: r.track === 'series' ? Math.max(part, seriesTotals.get(sSlug) || 1) : undefined,
        filename: r.filename,
        markdown: r.cachedMarkdown,
        cachedHtml: r.cachedHtml,
        zipSessionId: r.zipSessionId,
        zipEntry: r.zipEntry,
      };
    });

    try {
      const res = await fetch('/api/import/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: itemsPayload,
          options: {
            downloadImages: state.downloadImages,
            draft: state.drafts,
            source: state.sourceLabel,
            rightsConfirmed: state.rightsConfirmed,
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(errData.error || 'Import commit failed');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let doneCount = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.type === 'item-stage') {
            const stEl = document.getElementById(`import-st-${ev.id}`);
            if (stEl) stEl.textContent = ev.stage;
          } else if (ev.type === 'item-done') {
            doneCount++;
            const row = state.rows.find((r) => r.id === ev.id);
            if (row) {
              row.status = 'ok';
              row.error = undefined;
              row.imagesSaved = ev.imagesSaved || [];
              row.imageWarnings = ev.imageWarnings || [];
              if (ev.imageWarnings?.length) {
                state.allCommitWarnings.push(...ev.imageWarnings);
              }
            }
            const stEl = document.getElementById(`import-st-${ev.id}`);
            if (stEl) {
              stEl.textContent = '✓ ok';
              stEl.className = 'import-st import-ok';
            }
            const barEl = document.getElementById('import-commit-bar');
            const foundEl = document.getElementById('import-commit-found');
            const pct = Math.round((doneCount / targetRows.length) * 100);
            if (barEl) barEl.style.width = `${pct}%`;
            if (foundEl) foundEl.innerHTML = `Imported <b>${doneCount}</b> of ${targetRows.length}`;
          } else if (ev.type === 'item-error') {
            doneCount++;
            const row = state.rows.find((r) => r.id === ev.id);
            if (row) {
              row.status = 'failed';
              row.error = ev.error || 'Failed';
            }
            const stEl = document.getElementById(`import-st-${ev.id}`);
            if (stEl) {
              stEl.textContent = `✕ ${ev.error || 'failed'}`;
              stEl.className = 'import-st import-bad';
            }
            const retryWrap = document.getElementById(`import-retry-${ev.id}`);
            if (retryWrap && row) {
              retryWrap.innerHTML = btnHtml('Retry', `data-retry-id="${esc(row.id)}"`);
              const rBtn = retryWrap.querySelector('[data-retry-id]') as HTMLButtonElement | null;
              if (rBtn) {
                rBtn.onclick = () => executeCommitSubset([row]);
              }
            }
          } else if (ev.type === 'done') {
            state.importId = ev.importId;
            state.succeeded = ev.succeeded;
            state.failed = ev.failed;
            state.imagesSavedCount = ev.imagesSaved;
          }
        }
      }

      window.dispatchEvent(
        new CustomEvent('pomegranate:blog-updated', { detail: { importId: state.importId } })
      );
      renderSummaryScreen(targetRows);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        say('import cancelled');
      } else {
        say(`import error: ${err?.message || 'failed'}`);
      }
    } finally {
      if (activeController === controller) activeController = null;
    }
  }

  async function runCommit() {
    const selected = state.rows.filter((r) => r.selected);
    if (selected.length === 0 || !state.rightsConfirmed) return;
    state.phase = 'commit';
    state.allCommitWarnings = [];
    say(`importing ${selected.length} post${selected.length === 1 ? '' : 's'}`);

    panel.innerHTML = `
      ${stepNav(3)}
      <div class="import-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
        <i id="import-commit-bar"></i>
      </div>
      <div class="import-found" id="import-commit-found">
        Importing <b>0</b> of ${selected.length}... <span class="import-cursor" aria-hidden="true">█</span>
      </div>
      <div class="import-rows" id="import-commit-rows">
        ${selected
          .map(
            (r) => `
          <div class="import-rw import-commit-rw">
            <span class="import-st" id="import-st-${esc(r.id)}">..</span>
            <div class="import-commit-info">
              <b>${esc(r.title)}</b>
              <div class="import-m">${
                r.track === 'series'
                  ? `Blogs/series/${esc(slugSeries(r.seriesName))}/`
                  : 'Blogs/standalone/'
              }${esc(r.filename)}</div>
              <div id="import-retry-${esc(r.id)}"></div>
            </div>
          </div>
        `
          )
          .join('')}
      </div>
    `;

    await executeCommitSubset(selected);
  }

  function renderSummaryScreen(committedRows: ImportWizardRow[]) {
    state.phase = 'summary';
    const okRows = committedRows.filter((r) => r.status === 'ok');
    const failedRows = committedRows.filter((r) => r.status === 'failed');
    const seriesRows = okRows.filter((r) => r.track === 'series');
    const standaloneCount = okRows.length - seriesRows.length;
    const seriesCount = new Set(seriesRows.map((r) => slugSeries(r.seriesName))).size;
    const imgsTotal = okRows.reduce((sum, r) => sum + (r.imagesSaved?.length || 0), 0);

    say(`import finished (${okRows.length} imported${failedRows.length ? `, ${failedRows.length} failed` : ''})`);

    const failedHtml =
      failedRows.length > 0
        ? `<div class="import-warn">
            <b>${failedRows.length} post(s) failed:</b>
            <ul>${failedRows.map((r) => `<li>${esc(r.title)}: ${esc(r.error)}</li>`).join('')}</ul>
            <div class="import-actions-row">${btnHtml('Retry failed', 'id="import-retry-failed"')}</div>
          </div>`
        : '';

    const imgWarningsHtml =
      state.allCommitWarnings.length > 0
        ? `<div class="import-warn">
            <b>Image notes (${state.allCommitWarnings.length}):</b> Some remote images could not be downloaded and kept their original URL.
          </div>`
        : '';

    panel.innerHTML = `
      ${stepNav(4)}
      <div class="import-sum">
        <h3>✓ Imported ${okRows.length} post${okRows.length === 1 ? '' : 's'}</h3>
        <p>${standaloneCount} standalone, ${seriesRows.length} in ${seriesCount} series. ${imgsTotal} image${imgsTotal === 1 ? '' : 's'} saved. ${state.drafts ? 'All created as drafts.' : 'Created as published posts.'}</p>
        ${failedHtml}
        ${imgWarningsHtml}
        <div class="import-actions-row">
          <button type="button" id="import-open-pm" class="import-btn import-btn-pri">
            <span class="import-tui-b" aria-hidden="true">[ </span>Open Post Management<span class="import-tui-b" aria-hidden="true"> ]</span>
          </button>
          ${state.importId ? btnHtml('Undo this import', 'id="import-undo-btn"') : ''}
          ${btnHtml('Import more', 'id="import-more-btn"')}
        </div>
      </div>
    `;

    const retryFailedBtn = document.getElementById('import-retry-failed');
    if (retryFailedBtn) {
      retryFailedBtn.onclick = () => executeCommitSubset(failedRows);
    }

    const openPmBtn = document.getElementById('import-open-pm');
    if (openPmBtn) {
      openPmBtn.onclick = () => {
        if (onOpenPostManagement) {
          onOpenPostManagement();
        } else {
          if (typeof (window as any).switchDashboardTab === 'function') {
            (window as any).switchDashboardTab('settings');
          }
          const pmHeading = Array.from(document.querySelectorAll('h2')).find((h) =>
            h.textContent?.includes('Post Management')
          );
          pmHeading?.scrollIntoView({ behavior: 'smooth' });
        }
      };
    }

    const undoBtn = document.getElementById('import-undo-btn') as HTMLButtonElement | null;
    if (undoBtn && state.importId) {
      undoBtn.onclick = async () => {
        undoBtn.disabled = true;
        try {
          const res = await fetch('/api/import/undo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: state.importId }),
          });
          const data = await res.json();
          if (res.ok && data.success) {
            window.dispatchEvent(
              new CustomEvent('pomegranate:blog-updated', { detail: { undone: true, importId: state.importId } })
            );
            panel.classList.add('hidden');
            panel.innerHTML = '';
            state.phase = 'idle';
            say(`import undone, ${data.trashedFiles?.length || 0} file(s) moved to trash`);
          } else {
            say(`undo failed: ${data.error || 'error'}`);
            undoBtn.disabled = false;
          }
        } catch (err: any) {
          say(`undo failed: ${err?.message || 'error'}`);
          undoBtn.disabled = false;
        }
      };
    }

    const moreBtn = document.getElementById('import-more-btn');
    if (moreBtn) {
      moreBtn.onclick = () => {
        panel.classList.add('hidden');
        panel.innerHTML = '';
        state.phase = 'idle';
        urlInput.focus();
        say('ready');
      };
    }
  }

  async function startDiscovery(payload: {
    url?: string;
    zipFile?: File;
    html?: string;
    savedHtmlFilename?: string;
    rightsConfirmed?: boolean;
  }) {
    if (activeController) {
      activeController.abort();
    }
    const controller = new AbortController();
    activeController = controller;

    state.rows = [];
    state.suggestions = [];
    state.warnings = [];
    state.selectedRowId = null;
    state.rightsConfirmed = Boolean(payload.rightsConfirmed);
    state.importId = null;

    const label = payload.zipFile
      ? payload.zipFile.name
      : payload.savedHtmlFilename
        ? `saved page: ${payload.savedHtmlFilename}`
        : new URL(payload.url!).hostname;
    state.sourceLabel = label;
    say('discovering posts');
    renderDiscoverScreen(label);

    try {
      let res: Response;
      if (payload.zipFile) {
        const fd = new FormData();
        fd.append('zip', payload.zipFile, payload.zipFile.name);
        res = await fetch('/api/import/discover', {
          method: 'POST',
          body: fd,
          signal: controller.signal,
        });
      } else {
        res = await fetch('/api/import/discover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: payload.url,
            html: payload.html,
            savedHtmlFilename: payload.savedHtmlFilename,
            rightsConfirmed: Boolean(payload.rightsConfirmed),
          }),
          signal: controller.signal,
        });
      }

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(errData.error || 'Discovery failed');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let streamError = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.type === 'source') {
            state.sourceKind = ev.source || '';
            state.sourceLabel = ev.label || label;
          } else if (ev.type === 'warning' && ev.message) {
            state.warnings.push(ev.message);
            appendDiscoverWarning(ev.message);
          } else if (ev.type === 'post' && ev.post) {
            addDiscoveredPost(ev.post);
          } else if (ev.type === 'done') {
            state.suggestions = Array.isArray(ev.suggestions) ? ev.suggestions : [];
          } else if (ev.type === 'error') {
            streamError = ev.message || 'Discovery failed';
          }
        }
      }

      if (controller.signal.aborted) return;

      if (streamError && state.rows.length === 0) {
        throw new Error(streamError);
      }

      await renderReviewScreen();
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return;
      }
      const msg = err?.message || 'Could not discover posts from that link';
      say(`discovery error: ${msg}`);
      panel.innerHTML = `
        ${stepNav(1)}
        <div class="import-warn">${esc(msg)}</div>
        ${manualFallbackHtml()}
        <div class="import-actions-row">${btnHtml('Close', 'id="import-err-close"')}</div>
      `;
      wireManualFallback();
      const closeBtn = document.getElementById('import-err-close');
      if (closeBtn) {
        closeBtn.onclick = () => {
          panel.classList.add('hidden');
          panel.innerHTML = '';
          state.phase = 'idle';
        };
      }
    } finally {
      if (activeController === controller) activeController = null;
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = urlInput.value.trim();
    if (!raw) {
      say('paste a link first');
      urlInput.focus();
      return;
    }
    const normalized = normalizeClientUrl(raw);
    if (!isClientAllowedUrl(normalized)) {
      say('that link is not allowed (private or invalid address)');
      urlInput.focus();
      return;
    }
    if (isLikelySingleArticleUrl(normalized) && !rightsInput.checked) {
      say('tick the rights checkbox before fetching a single article');
      rightsInput.focus();
      return;
    }
    startDiscovery({ url: normalized, rightsConfirmed: rightsInput.checked });
  });

  findBtn.addEventListener('click', (e) => {
    if (findBtn.type !== 'submit') {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  zipBtn.addEventListener('click', () => zipInput.click());
  zipInput.addEventListener('change', () => {
    const file = zipInput.files?.[0];
    zipInput.value = '';
    if (file) {
      startDiscovery({ zipFile: file });
    }
  });

  htmlBtn.addEventListener('click', () => htmlInput.click());
  htmlInput.addEventListener('change', async () => {
    const file = htmlInput.files?.[0];
    htmlInput.value = '';
    if (file) {
      await handleSavedHtmlFile(file);
    }
  });
  htmlPasteBtn.addEventListener('click', () => {
    void startSavedHtml(htmlText.value, 'pasted-page.html');
  });
  htmlDrop.addEventListener('dragover', (e) => {
    e.preventDefault();
    htmlDrop.classList.add('drag');
  });
  htmlDrop.addEventListener('dragleave', () => htmlDrop.classList.remove('drag'));
  htmlDrop.addEventListener('drop', (e) => {
    e.preventDefault();
    htmlDrop.classList.remove('drag');
    const file = e.dataTransfer?.files?.[0];
    if (file) void handleSavedHtmlFile(file);
  });

  // Football IMPORT goal event
  document.addEventListener('football:import-goal', () => {
    form.classList.add('pulse');
    window.setTimeout(() => form.classList.remove('pulse'), 1600);
    urlInput.focus({ preventScroll: false });
    if (urlInput.value.trim()) {
      form.requestSubmit();
    } else {
      say('import goal! Paste your blog or Medium link, then press Enter');
    }
  });

  // Escape cancels active discovery
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.phase === 'discover') {
      e.preventDefault();
      cancelDiscovery();
    }
  });

  return {
    getState: () => state,
    cancel: cancelDiscovery,
  };
}
