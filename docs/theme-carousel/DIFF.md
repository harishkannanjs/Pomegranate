# Upstream Diff Documentation: `FlexCarousel.tsx`

> Documented in Phase 2 per `PROMPT_THEME_SWITCHER_FLEX_CAROUSEL.md` §6.2.
> Compares `src/components/theme-carousel/FlexCarousel.tsx` against pristine upstream `docs/theme-carousel/FlexCarousel.upstream.tsx`.

---

## Allowed Hunks & Rationale

### Hunk 1: Props Interface Extension (`FlexCarouselProps`)
- **Diff**:
  - `items?: FlexCarouselItem[];` -> `items: FlexCarouselItem[];`
  - Added `initialIndex?: number;` (optional, default 0)
  - Added `ariaLabel?: string;` (optional, default `'Theme carousel'`)
- **Reason**:
  - `items` is provided explicitly by the application manifest to avoid remote defaults.
  - `initialIndex` allows opening the carousel centered directly on the currently active site theme.
  - `ariaLabel` customizes the carousel region name for accessibility.

### Hunk 2: Removal of `photo()` and `DEFAULT_ITEMS`
- **Diff**:
  - Deleted `const photo = ...` Unsplash URL helper.
  - Deleted `const DEFAULT_ITEMS: FlexCarouselItem[] = [ ... ]` containing 12 Unsplash image URLs.
- **Reason**:
  - Strictly prevents third-party origins, network tracking, and external dependencies at runtime. All theme preview cards are self-hosted assets under `public/theme-previews/`.

### Hunk 3: Component Signature, Initial State & List Fallback
- **Diff**:
  - Default parameters: `items = []`, `initialIndex = 0`, `ariaLabel = 'Theme carousel'`.
  - `const [active, setActive] = useState(initialIndex);`
  - `const list = items && items.length ? items : [];`
- **Reason**:
  - Sets active state index to `initialIndex`.
  - Replaces fallback to Unsplash default items with empty list fallback.

### Hunk 4: Card Centering via `initialIndex` (`resnap` and Intro)
- **Diff**:
  - In `resnap`: computes `const startTarget = m.centers[Math.max(0, Math.min(n - 1, initialIndex))] ?? 0;` and sets `goal = snapPoint(m, startTarget); pos = goal;`.
  - In intro start: computes `const startTarget = m.centers[Math.max(0, Math.min(n - 1, initialIndex))] ?? 0;` and sets `goal = snapPoint(m, startTarget); pos = goal;`.
- **Reason**:
  - Ensures the carousel immediately mounts and animates starting on the user's active theme rather than always defaulting to index 0.

### Hunk 5: Empty List Guard
- **Diff**:
  - Added `if (!list.length) return null;` before rendering JSX.
- **Reason**:
  - Safe defensive rendering when an empty items array is provided.

### Hunk 6: Focus Ring Token
- **Diff**:
  - Replaced `focus-visible:shadow-[inset_0_0_0_2px_rgba(128,128,140,0.55)]` with `focus-visible:shadow-[inset_0_0_0_2px_var(--read-accent)]`.
- **Reason**:
  - Strictly preserves product design tokens; eliminates hard-coded hex/rgb UI colors.

### Hunk 7: Pomegranate Font Token, Text Color & Accessible Label
- **Diff**:
  - Added `fontFamily: 'var(--font-theme)'` and `color: 'var(--read-text-primary)'` to the root container `style`.
  - Replaced `aria-label="Image carousel"` with `aria-label={ariaLabel}`.
- **Reason**:
  - Enforces the project font rule (§3.1): all switcher text (captions, counter digits, announcements) uses the Consolas system stack via `--font-theme` in every theme.
  - Ensures contrast compliance across all dark and light themes via `--read-text-primary`.
  - Enables custom accessibility labelling.

### Hunk 8: Type Scale Token Mapping
- **Diff**:
  - `text-[15px]` -> `text-sm` (closest standard type-scale class).
  - `text-[12px]` -> `text-xs` (closest standard type-scale class).
- **Reason**:
  - Conforms to Tailwind type scale without hard-coded pixel font sizes.

---

## Verbatim Upstream Fidelity
All other lines—including WebGL2 shaders (`cardVertex`, `cardFragment`, `lensVertex`, `lensFragment`), spring physics constants, drag/wheel listeners, RAF loop, texture management, and GL context lifecycle—are **100% verbatim identical** to the upstream source.
