# 01. Design System, Typography & UI Architecture

## 1. Visual Identity & Aesthetic Philosophy: "Warm Archival Studio"
`book(ish)` embodies the **Warm Archival Studio** aesthetic—inspired by museum exhibition catalogs, architectural monographs, and independent literary presses. It blends the intellectual warmth of archival paper and deep literary ink with the crisp precision of a modern curatorial studio.

* **60-30-10 Color Discipline:**
  * **60% Dominant Warm Paper Canvas:** Alabaster Paper (`#FAF7F2`) and Parchment Surface (`#FFFFFF`) in Light Mode; Deep Espresso Obsidian (`#12100E`) and Ascending Warm Charcoal Surfaces (`#181512` &rarr; `#1A1714` &rarr; `#1F1B18` &rarr; `#25211D` &rarr; `#2E2924`) in Dark Mode.
  * **30% Structural Surfaces & Ink Typography:** Warm Limestone containers (`#F4EFE6`, `#ECE5D8`), delicate 1px hairline borders (`#E4DDD0` light / `#332D27` dark), and high-contrast Antique Charcoal Ink (`#1C1917` light / `#F5F2EB` dark) paired with Warm Stone muted text (`#686259` light / `#A8A29E` dark).
  * **10% Curatorial Accent & Semantic Token Budget:** Deep Archival Ink primary actions, Terracotta Bronze (`#9A3412` / `#EA580C`) curatorial highlights, Forest Ink (`--color-success`), Warm Ochre (`--color-warning`), Archival Amber (`--color-rating`), and Slate Teal (`--color-atlas`) defined as semantic tokens in `src/theme.css`. Raw Tailwind color utilities or hardcoded hexes are banned in feature components; book-cloth binding swatches share a single unified client/server palette in `src/lib/archivalPalette.ts` (`ARCHIVAL_CLOTH_PALETTE`, `deriveArchivalClothHex`).
* **Single-Elevation Depth, Specular Dark-Mode Rim Lighting & Hairline Architecture:** Avoid nesting "cards within cards" or placing thick left accent bars (`border-l-2`, `border-l-4`) on callouts. Surfaces are separated by generous negative space, crisp `1px solid` warm stone hairlines (`border-outline-variant/60`), and theme-reactive ambient shadows (`--shadow-elevation-1` through `--shadow-elevation-3`) that pair deep obsidian drop shadows with a `1px` top warm-ivory specular rim (`inset 0 1px 0 0 rgba(245, 242, 235, 0.05..0.075)`) in dark mode.
* **Zero-Pill & Unobstructed Cover Discipline:** Book cover frames (`2:3`) keep artwork unobstructed—static genre taxonomy belongs in the unboxed inline `Author · Year · Genre` metadata row below the title, never as a floating badge over the cover corner. Interactive segmented switchers use tactile `rounded-lg` tracks with shared Framer Motion `layoutId` spring pills (`stiffness: 500, damping: 38`).

---

## 2. Typography Hierarchy (Geometric Display Sans + UI Sans + Tabular Mono — Never Use Serif)
`book(ish)` uses a strictly sans-serif + tabular-mono typographic hierarchy across all screens, titles, and content (**never introduce, apply, or suggest serif fonts** anywhere in headings, book titles, quotes, drop caps, or UI copy):

1. **Geometric Display & Title Sans (`--font-display` / `--font-headline-*` — `'Plus Jakarta Sans', 'Plus Jakarta Sans Fallback', 'Manrope', sans-serif`, with `'Playfair Display'` Italic reserved strictly for `--font-brand`):**
   * `Plus Jakarta Sans` (weights `500–700`, paired with metric-adjusted `@font-face` fallbacks in `src/index.css` for zero CLS) powers page display headings (`.layout-header-title`, `.section-heading`), library collection titles, book titles across cards and spreads, and `.editorial-dropcap` initials. Always apply `font-display` / `--font-display` (legacy `--font-serif` / `font-serif` aliases have been permanently removed and are blocked by `src/server/testing/codebaseConventions.test.ts`).
   * `Playfair Display` (italic bold) is strictly reserved solely for the `book(ish)` brand wordmark (`--font-brand`).
   * **Non-Negotiable Constraint:** Never use or propose serif typefaces (e.g., `Fraunces`, `Georgia`, `Newsreader`, `Lora`, `Source Serif`) in UI or future design iterations.
   * Display headlines use `text-wrap: balance` to prevent isolated orphan words on trailing lines.
2. **UI & Body Sans-Serif (`--font-sans` — `'Manrope', sans-serif`):**
   * Powers all interactive controls (buttons, dropdowns, tabs, inputs), navigation links, uppercase archival eyebrows (`.metadata-eyebrow`), curatorial quotes/rationales, and long-form body prose (constrained to `65ch–75ch` reading measure with `leading-relaxed`).
3. **Tabular Monospace (`--font-mono` — `'JetBrains Mono', monospace` + `tabular-nums`):**
   * Enforced on all numeric counters, publication years, date ranges, ISBNs, coordinates, and telemetry metrics (`font-variant-numeric: tabular-nums`) to guarantee vertical alignment and zero layout jitter.

---

## 3. Centralized UI Primitives (`src/components/ui/`)
All interactive and structural elements MUST use the centralized primitives in `src/components/ui/` rather than ad-hoc HTML elements or inline styles. Every UI primitive uses **React 19 named `export function` components accepting `ref` directly as a prop** (`React.forwardRef` and deprecated `React.ElementRef` are banned by `src/server/testing/codebaseConventions.test.ts`):

* **Buttons (`src/components/ui/button.tsx`):**
  * Standardized on `rounded-lg` geometry (`0.5rem`), `whitespace-nowrap shrink-0`, subtle active press feedback (`active:scale-[0.99]`), and visible focus rings (`focus-visible:ring-2 focus-visible:ring-primary/40`).
* **Selects & Dropdowns (`src/components/ui/select.tsx`):**
  * Built on Radix UI Select with `rounded-lg` triggers, warm popover surfaces, `border-outline-variant` borders, and 150ms compositor transitions.
* **Badges (`src/components/ui/badge.tsx`):**
  * Archival `rounded-md` geometry with semantic variants (`status-read`, `status-reading`, `status-to-read`, `status-abandoned`, `genre`, `subgenre`, `temporal`, `format`).
* **Dialogs & Mobile Sheets (`src/components/ui/dialog.tsx`):**
  * Responsive modal system that renders as a centered architectural dialog (`sm:rounded-2xl`) on desktop and a smooth bottom sheet (`max-sm:rounded-t-2xl`) on mobile viewports. All modals (including visualizer mobile inspector sheets and the `Cmd+K` Command Palette) must use `<Dialog>` rather than hand-rolled backdrop overlays.
* **Segmented Controls (`src/components/ui/segmented-control.tsx`):**
  * Single WAI-ARIA `role="tablist"` + roving-focus segmented switcher with a shared `m.div` Framer Motion `layoutId` spring pill (`TACTILE_SPRING`). All mode toggles, filter tabs, zoom scales, and status switchers must use `<SegmentedControl>` instead of hand-rolled button rows.
* **Inline Notice Banners (`src/components/ui/inline-notice-banner.tsx`):**
  * Single-elevation hairline status and missing-metadata action banners (`info`, `warning`, `success`, `error`, `neutral`) used across visualizers, detail spreads, and Shelf Care.
* **Search Inputs & Compact Book Rows (`src/components/ui/search-input.tsx`, `src/components/ui/compact-book-row.tsx`, `src/components/ui/lazy-markdown.tsx`):**
  * Shared clearable search bar, shared compact cover + title/author/badge row (backed by `<SharedCoverFrame>`), and lazy-loaded Markdown renderer (`vendor-markdown` split off the entry bundle).
* **Dual-Mode DataTable (`src/components/ui/data-table.tsx`):**
  * Automatically switches between standard semantic `<table>` rendering (`<= 50` rows) and virtualized `TableVirtuoso` rendering (`> 50` rows), featuring crisp geometric sans book title cells, `tabular-nums` date columns, and 44px touch-friendly selection targets.
* **Accessible Tablists & Unified Live Enrichment UX (`src/lib/tablistA11y.ts`, `src/components/enrichment/EnrichmentStatusCard.tsx` & `src/components/enrichment/BookEnrichmentIndicator.tsx`):**
  * Every `role="tablist"` widget wires roving `tabIndex`, `aria-controls` ↔ `role="tabpanel"` `aria-labelledby`, and `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard navigation, while visualizers (`WorldMapView`, `TimelineView`, `ConstellationView`), `LibraryView`, `ShelfCareView`, and `BookDetailsView` never auto-mutate on mount—sharing `<EnrichmentStatusCard />` (`banner`, `card`, `workspace`, and `book` variants backed by native `<progress>`) and `<BookEnrichmentIndicator />` (`cover-pill`, `table-cell`, and `inline-lock` per-book lock indicators) once the reader explicitly starts enrichment (see [`05-CROSS-CUTTING-CONCERNS.md`](./05-CROSS-CUTTING-CONCERNS.md#6-accessibility-wai-aria--wcag-21-aa)).

### Motion Grammar (`src/lib/motion.ts`, `src/lib/viewTransitions.ts`)
* **Strict LazyMotion:** Wrap the app in `<LazyMotion features={loadMotionFeatures} strict>` + `<MotionConfig reducedMotion="user">` (`src/App.tsx`) and use `m.*` everywhere — direct `{motion}` imports are banned so the root entry bundle stays lean.
* **Canonical Presets (`src/lib/motion.ts`):** Reuse `EDITORIAL_EASE`, `TACTILE_SPRING`, `SETTLE_TRANSITION`, `ARCHIVAL_COVER_SPRING`, `prefersReducedMotion()`, and reactive `usePrefersReducedMotion()` instead of inline spring/bezier literals.
* **Progressive Hub Transitions & Tactile Micro-Motion:** Use `navigateWithViewTransition` (`src/lib/viewTransitions.ts`) for smooth `document.startViewTransition` hub crossfades (with automatic reduced-motion fallback and `#main-content` focus routing), and CSS keyframes gated under `@media (prefers-reduced-motion: no-preference)` (`animate-archival-ink-press` 180ms status commit press, `animate-archival-page-turn` loader leaf sway, `animate-archival-scanline` optical viewfinder sweep).

---

## 4. Signature Layout Patterns
1. **3-Zone Global Wayfinding Shell & `Cmd+K` Command Palette (`AppLayout.tsx`, `CommandPaletteDialog.tsx`):**
   * Sticky top navigation follows a 3-zone contract: Zone 1 (`book(ish)` wordmark + tagline), Zone 2 (semantic `<nav aria-label="Primary wayfinding">` containing the contextual shelf switcher breadcrumb with `aria-current="page"` links and the `Cmd+K` / `Ctrl+K` quick-search trigger), and Zone 3 (`ConnectivityBanner` + User Profile & Settings trigger).
   * Pressing `Cmd+K` / `Ctrl+K` or clicking the search trigger lazily mounts `<CommandPaletteDialog />` (`role="combobox"` / `role="listbox"`), providing 0ms local search over cached books and shelves in `useEntityCacheStore`, quick actions (visualizers, Add Book, Export, Theme Toggle, Profile), and a debounced online fallback to `readingTracker.searchUnified`.
2. **Bento Editorial Cards (`BookCard`, `LibraryCard` & `MonographCoverFallback`):**
   * Combine framed artwork (2:3 book covers with subtle spine lighting and responsive `/api/media/cover` `srcSet` via `ArchivalCoverImage` or 16:9 library banners) with crisp geometric sans titles (`line-clamp-2`), stretched `<Link>` click targets with `focus-visible:opacity-100` selection controls, author/curator bylines, and unboxed `Author · Year · Genre` metadata inside a unified `bento-card` container.
   * Any book without cover artwork—and marketing preview showcases—must render via the shared `<MonographCoverFallback />` component (`src/components/book/MonographCoverFallback.tsx`) in `card`, `compact`, or `micro` variants rather than generic gray `"No cover"` placeholders or external stock photos.
3. **Unified Library Command Toolbar (`LibraryView` & `LibraryCollection`):**
   * Consolidates workspace mode tabs (*Overview · All Books · Shelf Care*), live search, filter/sort triggers, and *Grid / Table* view toggles into a coordinated sticky header system respecting the 15% mobile sticky height cap.
4. **Magazine-Style Book Details Spread (`BookDetailsView`, `BookContent` & Streaming `AiInsightsPanel`):**
   * A 12-column asymmetric exhibition layout (4-column sticky edition showcase + `dl` Accession Metadata Ledger on the left; 8-column geometric sans display header, drop-cap synopsis, narrative Where/When setting cards, author bio, reviews, and progressive token-streaming AI insights drawer on the right).
5. **Shared-Element Archival Cover Transitions (`SharedCoverFrame` & `BookContent`):**
   * Opening a book from any shelf surface (Library Grid, Library Table thumbnails, Library Overview Recent Additions, `CurrentlyReadingCard`, `ReadStackCanvasCard`, `SuggestedNextReadsCard`, Want-to-Read strip, Unread Library Pick, or `ReadingShelfCard`) physically lifts the `2:3` cover or `<MonographCoverFallback />` bookplate via a damped Framer Motion FLIP spring (`ARCHIVAL_COVER_SPRING`: `stiffness: 380, damping: 36, mass: 0.85`) while the Accession Ledger and Magazine Literary Spread settle in via a compositor-only `opacity` + `translateY` reveal (`<= 200ms`).
   * Returning via `BackToLibrary` or browser Back restores the originating route's exact `scrollY` pre-paint and reverses the cover flight to the currently active book—automatically respecting `prefers-reduced-motion`.
6. **Grounded Threshold Library Transitions & Living Multi-Style Curated Hero Stage (`LibraryHeroArtStage`, `hero-styles/` & `LibraryHeader`):**
   * Opening a library from the Reading Room (`LibraryCard` &rarr; `LibraryHeader`) never stretches a compact card banner via `layoutId` FLIP aspect-ratio morphing. Instead, `LibraryCard` responds with tactile `active:scale-[0.99]` press feedback while `LibraryHeader` settles via a grounded `180ms` `cubic-bezier(0.16, 1, 0.3, 1)` compositor-only optical focus (`opacity: 0 -> 1`, `scale: 1.015 -> 1`), sticky command toolbars animate `opacity` only (preserving CSS `position: sticky`), and workspace content settles via `opacity` + `translateY(6px -> 0)`—restoring `window.scrollY` pre-paint with a `140ms` dissolve on return to the Reading Room. Style changes crossfade optically in `220ms` inside `LibraryHeader`.
   * Gallery-proportioned `LibraryCard` (`variant="card"`, `aspect-[16/10] sm:aspect-[16/9] min-h-[200px] sm:min-h-[224px] max-h-[272px]` inside an adaptive 1/2/3-column Reading Room grid, capped at 8–12 `w=160` cover tiles on Dashboard boot), the tall full-bleed `LibraryHeader` (`variant="header"`, `min-h-[304px] sm:min-h-[364px] md:min-h-[420px] lg:min-h-[456px]`), and the expanded exhibition viewer `<LibraryHeroLightboxDialog />` (`variant="lightbox"`, `src/pages/library/LibraryHeroLightboxDialog.tsx`) render `<LibraryHeroArtStage />` across **9 user-selectable library representation styles** grouped into 3 clear categories inside `<HeroStylePickerDialog />`: *Studio Line Illustration* (`archival_illustration`, default for newly created libraries; 4 reshuffle-cycled panoramic dual-tone warm ink + terracotta monoline & engraving-hatched architectural reading-room vignettes matching Section 6 and adapting natively to Light/Dark mode with zero covers or AI plan required), *Dense Cover Mosaic* (`cover_mosaic`, quilted `grid-flow-dense` archival wall displaying 24–42 real book covers across harmonic `1×1` and `2×2` `2:3` tiles), *Collector's Spine Row* (`collector_spines`, 28–36 upright varied spines combining real straightened shelf-scan spine photographs `spineImageUrl` stored in Firebase Storage with cover-wrapped 3D edition bindings stamped strictly in `Plus Jakarta Sans` + `JetBrains Mono`—never serif), *Vitsoe 606 Modular Face-Out Rail* (`vitsoe_rail`, two-tier anodized-aluminum rails displaying 12–20 covers), *Studio Knolling 90° Flat-Lay* (`studio_knolling`, two-row numbered orthogonal specimen grid displaying 12–20 covers), *Ideal Bookshelf Spine & Cover Stacks* (`ideal_stacks`, twin cloth-bound horizontal spine stacks paired with upright companion editions showing 12–18 books), *Exhibition Reading Table Plinth* (`exhibition_plinth`, staggered two-row gallery table spread showing 12–18 editions), *Swiss Modernist Color-Block Grid* (`swiss_grid`, two-row rectilinear hairline matrix pairing 10–16 covers with typographic color blocks), and *Illustrated Sanctuary* (`ai_illustration`). In `LibraryHeader`, the hero stage is purely ambient (`pointer-events-none`) and merges seamlessly into `--color-background` via an 8-stop perceptual vertical CSS dissolve mask (`.hero-stage-dissolve-mask`) + tonal canvas melt gradient + subtle top/edge continuity fades so collection titles, metadata, and corner controls (`Style`, `Reshuffle`, and `Expand Hero Artwork`) rest in a calm, AAA-contrast zone with zero hard rectangular cover cutoffs. Clicking the corner expand button opens `<LibraryHeroLightboxDialog />` at full unobstructed `16:9` gallery scale with interactive `1.75x` optical zoom & pan on sanctuary illustrations, live style switching/reshuffling, and clickable featured book editions.
   * Only verified high-resolution covers (`>= 140x200` px, non-placeholder binary headers, persisted as cover-verified flags for 0 HTTP probes on reshuffle) or real shelf-scan spine crops sampled across semantic embedding clusters appear in cover/spine showcases (`24` curated items for dense cover styles, `36` items for `collector_spines`, `42` items for `cover_mosaic`, supplemented zero-allocation from warm `useEntityCacheStore` books when needed), evolving subtly (`~15%` swap chance, `100%` on open slots or new clusters) as books are added while preserving `archival_illustration` without cover probes and falling back cleanly to `<ArchivalParchmentBannerArt />` when a cover-based library has no verified covers yet.
7. **Unified Perspective Visualizer Shell (`VisualizerWorkspaceLayout`):**
   * All three interactive perspectives (**Thematic Constellations**, **Historical Timeline**, and **Literary World Map**) share `<VisualizerWorkspaceLayout>` (`src/components/visualizer/VisualizerWorkspaceLayout.tsx`) with a unified 2-row archival toolbar (including Reading Status filtering; docked below the fold on Constellations for maximum above-the-fold canvas area), stable `persistent-rail` desktop inspector, mobile `<Dialog>` inspector sheet, framed `bento-card` stage cartouche header/footer, and URL search-param deep linking.
   * **Thematic Constellations** renders an expansive (`max-w-[1600px]`, `~75–82%` initial viewport height) **Open Starfield Continuum** on a `16:10` Warm Archival Paper (`#FAF7F2`) / Espresso Obsidian (`#161310`) celestial plate (`src/pages/constellation/`) with PCA-aligned robust P5–P95 UMAP relaxation (`layoutVersion: 2`, auto-upgrading legacy cramped cached topologies in-memory with zero mount writes), a high-chroma 18-hue editorial gouache/jewel pigment palette for small-mark cluster legibility (while keeping all surrounding UI chrome in the quiet Warm Archival Studio palette), pruned hairline asterisms, 4-point engraving landmarks, focus-only contour outlines, unboxed pocket-anchored theme typography, on-click unobstructed `<ArchivalCoverImage>` book cover plate strictly for the tapped/selected star (keeping all zoomed-in stars crisp without auto-popping covers), and controls, filters, and missing-embedding callouts tucked cleanly below the fold.
   * **Literary World Map** runs exclusively on the custom Pan/Zoom **Archival Vector Atlas** (`WorldMapCanvas` / `ArchivalWorldMapSvg`) with `scaleClusters` count badges, click-to-zoom, density-scaled heat halos, Earth vs. non-Earth realm toggle, and **Atlas Insights** (Top Literary Capitals fly-to, Regions breakdown, Reading Status lens)—requiring no browser Google Maps SDK or client API key.

---

## 5. Voice, Tone & Microcopy: "Warm, Friendly, Crisp"
Every heading, subtitle, empty state, modal prompt, and status banner in `book(ish)` must embody three core qualities:

1. **Warm:**
   * Evokes the quiet comfort of a sunlit reading room or a favorite independent bookshop.
   * Celebrates *books*, *stories*, *shelves*, and *reading life* rather than databases, payloads, or software plumbing.
2. **Friendly:**
   * Conversational, encouraging, and human—speaking naturally in second person (*your shelves*, *books you're reading*).
   * Never scolds the user when a filter returns no matches, a shelf is empty, or the browser is offline; instead offers a clear, helpful next step.
3. **Crisp:**
   * Concise, scannable, and direct. Front-loads meaning in short sentences (1–2 clauses max for subtitles and descriptions) and 2–4 word action labels.
   * Avoids redundant qualifiers (e.g., use *Historical Timeline* rather than *Historical Temporal Timeline*) and avoids exposing internal engineering terminology unless paired as a brief, secondary technical footnote.

### Preferred Vocabulary & Anti-Jargon Reference

| Avoid (Robotic / Database / Over-Formal) | Prefer (Warm, Friendly, Crisp) |
| :--- | :--- |
| *records*, *documents*, *volumes*, *payloads* | **books**, **copies**, **editions** |
| *metadata*, *backfilling*, *taxonomy* | **book details**, **covers, summaries & settings**, **genres** |
| *purge heavy data leaks*, *harden persistence layer* | **optimize library storage** *(with brief `bookDetails` footnote)* |
| *surviving record*, *candidate editions* | **copy to keep**, **matching books** |
| *personal reading tracker*, *catalog only* | **Your Reading Life / Reading Room**, **Shelf Only** |
| *transaction cannot be undone*, *working offline* | **action cannot be undone**, **You're offline** |

---

## 6. Empty States & Bespoke Spot Illustrations
Empty states, ingestion dropzones, auth/share gates, loaders, and error screens should feel like an inviting archival studio—never a dead end, a generic SaaS icon-in-a-circle, or a cold error screen. Spot illustrations are split into **4 lightweight modules** so the root entry bundle only ships the tiny book loader (`archival-loader-svg.tsx`):

* **Three-Part Structure:**
  1. **Dual-Tone Ink + Terracotta Spot Illustration:** Every major empty, ingestion, gate, loading, or error state renders a lightweight, theme-aware SVG illustration (`1.5px` warm ink strokes in `currentColor` paired with `fill-surface` paper bodies and warm `--color-tertiary` terracotta focal highlights at 15–30% fill opacity + `stroke-tertiary`), complemented by `<ArchivalWorldMapSvg />` equirectangular vector cartography in `WorldMapCanvas`.
  2. **Warm Display Heading:** Set in `Plus Jakarta Sans` bold (`--font-display` / `font-display`), stating the state invitingly (e.g., *"Ready for Its First Book"*, *"Your Nightstand Is Clear"*, *"All Tidy—No Duplicates Found"*).
  3. **Crisp One-Sentence Prompt & Single Primary Action:** A concise sentence explaining how to populate or adjust the view, followed by at most one clear action button (when applicable).
* **Canonical Spot Illustration Catalog (17 Illustrations across 4 Lazy-Safe Modules):**
  * `src/components/ui/empty-state-illustrations.tsx` (empty shelf & visualizer states): `NightstandBookIllustration`, `BedsideStackIllustration`, `BookshelfBookendsIllustration`, `MagnifyingBookmarkIllustration`, `ConstellationSkyIllustration`, `ChronicleSundialIllustration`, `CartographyCompassIllustration`
  * `src/components/ui/workbench-spot-illustrations.tsx` (workbench & error states): `TidyShelfCheckIllustration`, `ArchivalLedgerImportIllustration`, `ShelfViewfinderIllustration` (with GPU scanline sweep when `scanning={true}`), `ExLibrisStampIllustration`, `FallenBookendIllustration`
  * `src/components/ui/gate-spot-illustrations.tsx` (lazy auth, OAuth & share gates): `WaitlistPassIllustration` (`WaitlistView`), `OauthSealIllustration` (`OauthAuthorizeView`), `AccessGateIllustration` (`src/App.tsx` Access Denied / Verification Unavailable), `SharedParcelIllustration` (`ShareTargetView`)
  * `src/components/ui/archival-loader-svg.tsx` (root-safe loader motif): `ArchivalBookLoaderIllustration` (calm terracotta page-turn sway used by `<BookLoader />`)
* **Progressive Onboarding & Getting Started Studio (`src/components/book/ReadingOnboardingStudio.tsx`):**
  * **Zero-Book State (`0` Tracked Books):** Instead of rendering multiple empty Bento cards side-by-side in the Personal Reading Room, `ReadingBento` renders `<ReadingOnboardingStudio />`—a unified Getting Started studio highlighting 3 actionable quick-start paths (search & track a book, swipe through unread library shelves or create a home library via photo/ISBN/search, and build a Want-to-Read queue) plus a 3-milestone unlock preview rail.
  * **Early-Reader State (`1–2` Tracked Books):** As books are added, `ReadingBento` progressively unlocks cards (`SuggestedNextReadsCard`, `GenreBreakdownCard` once a book is finished, and `ExplorePerspectivesStrip` with a `Needs 3+ books (X/3)` readiness indicator on Thematic Constellations) accompanied by a compact, dismissible `<ReadingOnboardingBanner />`.
