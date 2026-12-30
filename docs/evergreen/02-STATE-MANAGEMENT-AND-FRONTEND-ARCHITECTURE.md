# State Architecture & Frontend Data Flow

> **Document Status:** Authoritative State Management Specification  
> **Target Path:** `docs/evergreen/02-STATE-MANAGEMENT-AND-FRONTEND-ARCHITECTURE.md`

---

## 1. The Four-Tier State Taxonomy

To avoid state fragmentation and dual-state synchronization bugs, **book(ish)** enforces a strict separation of concerns across four distinct state layers:

```
+-----------------------------------------------------------------------------+
| TIER 1: URL ROUTE & SEARCH PARAMETERS (Single Source of Truth for Navigation) |
| - Library filters: Search `q`, genres, subgenres, authors, year range, sort  |
| - Active view: Grid, List, Table, Spatial Constellations, Timeline, Map      |
| - Visualizer lenses: era/mode/zoom/status/colorBy/realm/selectedBook params  |
| - Modal state: `?editBook=ID`, `?scanner=open`                               |
+-----------------------------------------------------------------------------+
                                       |
+-----------------------------------------------------------------------------+
| TIER 2: SERVER STATE (TanStack React Query via tRPC)                         |
| - Libraries, Books, Metadata, Permissions, Background Enrichment Jobs       |
| - Handles caching, deduplication, stale-while-revalidate, optimistic updates |
+-----------------------------------------------------------------------------+
                                       |
+-----------------------------------------------------------------------------+
| TIER 3: CLIENT EPHEMERAL GLOBAL STATE & PASSIVE READ INDEX (Zustand)          |
| - `useAppStore`: Theme mode (`light` | `dark` | `system`) persisted locally |
| - `useBookSelectionStore`: Multi-selection set (`selectedBookIds: Set<string>`) |
| - `useAuthStore`: Firebase Auth user, allowlist readiness, superadmin flag  |
| - `useEntityCacheStore`: Passive `QueryCache`-subscribed O(1) read index    |
| - `useOfflineOutboxStore`: Reactive pending/syncing/failed & conflict state |
| - `useCoverTransitionStore`: Shared-element FLIP cover state & scrollY map  |
| - `useDebugStore`: Lazy Diagnostics Pill visibility & debug session toggles |
+-----------------------------------------------------------------------------+
                                       |
+-----------------------------------------------------------------------------+
| TIER 4: LOCAL COMPONENT STATE (`useState`, `useRef`, `useReducer`)           |
| - Strictly scoped to immediate UI transitions (dropdown toggle, form inputs)|
| - Never used to mirror server data or duplicate store state                 |
+-----------------------------------------------------------------------------+
```

---

## 2. Server State Invariants (TanStack React Query & tRPC)

### Rule 1: Declarative Queries Over Imperative Plumbing
- **Never use `skipToken` as a pseudo-global store.** TanStack Query must be given a real query function:
  ```typescript
  // CORRECT: Declarative query via tRPC React Query client
  const booksQuery = trpc.books.list.useQuery(
    { libraryId, filter },
    {
      staleTime: 60 * 1000, // 1 minute fresh
      gcTime: 10 * 60 * 1000, // 10 minutes garbage collection
    }
  );
  ```
- Do not maintain parallel `useState` flags for `isLoading`, `isError`, or `books`. Rely directly on the reactive properties of the query result (`booksQuery.isLoading`, `booksQuery.data`).

### Rule 2: Unified Cache Keys via tRPC Context
- Always use `trpc.useUtils()` to invalidate or mutate queries. Never invent raw string array query keys like `queryClient.invalidateQueries(['books'])`.
  ```typescript
  // CORRECT: Type-safe cache invalidation
  const utils = trpc.useUtils();
  await utils.books.list.invalidate({ libraryId });
  ```

### Rule 3: Single-Authority Cache, Passive `QueryCache` Read Index & Optimistic Reconciliation
TanStack Query (`src/lib/queryClient.ts`, `QUERY_CACHE_BUSTER = 'v4.0.0'`) is the **single authoritative client cache**. `useEntityCacheStore` (`src/stores/entityCacheStore.ts` + `src/stores/entityCacheHelpers.ts`) subscribes passively to `queryClient.getQueryCache().subscribe(...)` to maintain O(1) entity lookup maps (`librariesById`, `booksByKey`, `readingStatesByBookKey`, `isbnReadingStateIndex`) without manual dual-write drift. When applying mutations (toggling reading status, adding/editing/deleting a book, or posting a review), use the predicate-based domain reconcilers in `src/lib/reading-status-cache/`:
1. Snapshot the existing entity and query cache state with a monotonically increasing mutation version and apply the optimistic patch (`applyOptimisticReadingStatusPatch`, `applyOptimisticBookEditPatch`, or `removeBookFromReadingCaches`).
2. When mutating reading status or swipe reviews on a client-known book, pass `bookSnapshot: buildBookSnapshotHint(...)` (`< 2KB` `MinimalBookStub`, free of heavy prose or oversized `data:` URLs) so the server skips pre-write Firestore reads (`0` pre-write reads).
3. On mutation error: invoke the returned version-guarded rollback closure, which restores state only if no newer mutation superseded the failed optimistic write, and toast a warm, clear message.
4. On mutation success: commit the authoritative delta returned by the server (`commitReadingStatusDelta`, `commitBookUpsertDelta`, `commitBookDeleteDelta`, `commitBookReviewDelta`, or `commitSyncChangesDelta` for `books.sync` deltas) across coupled TanStack Query projections (`books.update` and `libraries.update` return the updated canonical resource directly)—**do not** trigger full-collection `invalidateQueries` storms for single-entity writes. On revocation, leave, or library deletion, invoke `purgeRevokedLibraryCache` (`src/lib/libraryCacheEviction.ts`) to atomically clear memory queries, `useEntityCacheStore`, and persisted IDB shards.
5. **Single-Layer Retries (`queryClient` Retries Disabled) & Offline Mutation Outbox (`src/lib/offline-outbox/`):** `queryClient` disables automatic retries on queries and mutations (`retry: false`); single-layer transport retries for idempotent `GET`/`HEAD` requests live solely in `customFetch` (`src/lib/trpc.ts`), personal single-book offline mutations (`reading_progress` and `book_review` intents) queue and replay sequentially via the storage-agnostic `src/lib/offline-outbox/` domain outbox (`bookish-offline-outbox-v1`, decoupled from `bookish-cache-v3` via `OfflineOutboxStorage` and thin cache/tRPC translators in `src/lib/offline-outbox/outboxTranslators.ts`), and transient outbound provider retries and 429 backoff live exclusively in the server `ProviderQuotaScheduler`, preventing retry multiplication across layers.

### Rule 4: Cross-Query Cache Synchronization & UID-Indexed Sharded Persistence
`src/lib/queryClient.ts` configures a **5-minute `staleTime`** (60 minutes for warm `books.list` caches backed by opaque-token incremental `books.sync`), `refetchOnWindowFocus: false`, and **7-day UID-Indexed Sharded Structured-Clone IndexedDB Persistence** (`bookish-cache-v3` with native `by_uid` `IDBIndex` in `src/lib/idbQueryShardPersister.ts`, querying `IDBKeyRange.only(uid)` instead of full-store cursor scans, flushing only dirty domain shards with `embedding` vectors stripped and zero `JSON.stringify`).

1. **Synchronize the Entire Query Family, Never Just the Local View's Query:**
   When a domain entity is projection-backed across multiple tRPC procedures, a mutation must patch **all** projections simultaneously via `src/lib/reading-status-cache/`:
   - `trpc.readingStates.list({ status: 'all' })` (Personal Reading Room Bento, Currently Reading card, and shelf counts)
   - `trpc.books.list({ libraryId: '-', filter: { status: 'unread' } })` (AIP-159 cross-library unread shelf picker)
   - `trpc.books.list({ libraryId })` (`LibraryView` collection grid/list/table and `LibraryOverview` Reading Pulse)
   - `trpc.books.get({ libraryId, bookId })` & `trpc.reviews.list({ libraryId, bookId })` (`BookDetailsView` and `BookSwipeDeck` preview slots)
   - `trpc.libraries.list()` / `trpc.libraries.get({ libraryId })` (in-place `bookCount`, `pendingStagedCount`, and `heroConfig` updates)
   - `trpc.recommendations.list()` (reconciles status/dismissals in place while keeping its 24h `staleTime` decoupled from unrelated catalog mutations).

2. **Centralize Cache Patching & Audit Every Mutation Entry Point:**
   Never hand-roll partial cache patches inside individual components. Route every mutation through `src/lib/reading-status-cache/` and `useEntityCacheStore` across all entry points:
   - Single-book detail & edit actions (`src/pages/book-details/useBook.ts`)
   - Personal Reading Room & shelf actions (`src/pages/reading-room/useReadingShelf.ts`)
   - Library Overview inline status actions (`src/pages/library/LibraryOverview.tsx`)
   - Bulk selection toolbar actions (`src/hooks/useSelection.ts`)
   - Quick-add & full-page search/track flows (`src/components/book/QuickAddBookDialog.tsx`, `src/pages/AddBookView.tsx`, `src/pages/add-book/useAddBooks.ts`)
   - Interactive triage flows (`src/pages/read-swipe/useReadSwipeSession.ts`)
   - Shelf Care duplicate deletes/merges, cover audits, multi-kind DAG enrichment deltas & detail resets (`src/pages/shelf-care/useShelfCare.ts`, `src/stores/enrichmentLiveStore.ts`, `src/hooks/useLibraryEnrichment.ts`, `src/hooks/useBookEnrichmentState.ts`, `src/pages/shelf-care/ResetMetadataSection.tsx`)

---

## 3. Client Stores Invariants (Zustand)

### Store Purity
- **Store files must be pure TypeScript (`.ts`), not `.tsx`.** Never mix JSX into store definitions.
- Keep store selectors granular to prevent unnecessary re-renders:
  ```typescript
  // CORRECT: Select only the required slice
  const selectedCount = useBookSelectionStore(state => state.selectedBookIds.size);
  const toggleBook = useBookSelectionStore(state => state.toggleBookSelection);

  // WRONG: Subscribes to the entire store
  const {selectedBookIds, toggleBookSelection} = useBookSelectionStore();
  ```

### Cross-Tab & Storage Persistence
- Only long-term user preferences (theme mode, table column visibility preferences) may use `zustand/middleware/persist` with `localStorage`.
- Ephemeral state (multi-selected items, temporary search inputs) must reset when a session terminates or the tab closes.

---

## 4. Heavy Computing Offloading, 60fps Pan/Zoom Visualizers & Streaming AI

The main browser thread must remain silky smooth ($60\text{fps}$). Any mathematical or vector computation that exceeds $10\text{ms}$ execution time must be delegated to a dedicated Web Worker, and interactive spatial viewports must avoid React re-renders during drag/pan/zoom frames:

- **Spatial Constellations & Precomputed Topology (`constellations.get`, `constellations.save`, `src/workers/umap.worker.ts`):**
  - Warm visits to **Thematic Constellations** (both Library and Personal Reading Room scopes) load a single precomputed Firestore document (`~80 KB` cached in `/libraries/{id}/computed/constellation` or `/users/{uid}/computed/readingConstellation` and persisted in priority IDB shards) for `< 350ms` offline-capable startup—never refetching raw 3072-d embeddings on warm opens.
  - Cold recomputation runs UMAP dimensionality reduction and K-Means++ clustering inside `src/workers/umap.worker.ts` and persists the computed topology via `constellations.save` (preserving `books.updatedAt`).
  - Canvas rendering uses offscreen star sprite stamps, ref-driven `usePanZoomCamera` (`src/hooks/usePanZoomCamera.ts`), and rAF `translate3d` DOM overlay plates (committing React state only on LOD threshold changes or camera settle—0 React commits per drag/glide frame).
- **Historical Timeline & Literary World Map (`VisualizerWorkspaceLayout`):**
  - All three visualizers share `<VisualizerWorkspaceLayout>` (stable desktop inspector rail that never resizes the canvas + mobile `<Dialog>` sheet + top/bottom toolbar placement) and synchronize active lenses/selections to URL search parameters.
  - **Historical Timeline** supports Story Setting Era vs. Publication Year mode, semantic `<SegmentedControl>` zoom (`1x / 5x / 20x`), chronological gap markers, interactive `spanArcs`, and Reading Status filtering.
  - **Literary World Map** uses the ref-driven Pan/Zoom **Archival Vector Atlas** (`scaleClusters` count badges, click-to-zoom, heat halos, Earth vs. non-Earth toggle, and Atlas Insights).
- **Worker Termination & Progressive Server-Side Deduplication (`src/workers/umap.worker.ts`, `src/lib/deduplicationSseClient.ts`):**
  - Client Web Workers (`src/workers/umap.worker.ts`) are gracefully terminated on unmount using standard `useEffect` teardown routines to avoid memory leaks, while Shelf Care author & book deduplication executes 100% server-side (`src/server/services/deduplication/`) and streams stage progress, `< 120ms` deterministic clusters, Gemini AI verification ticks, and batch-merge progress over authenticated SSE (`GET /api/internal/libraries/:libraryId/duplicateClusters:stream` and `POST /api/internal/libraries/:libraryId/duplicateClusters:batchResolveStream`).
- **Progressive Streaming AI Insights (`POST /api/internal/books:streamInsights`):**
  - `BookDetailsView` (`useBookInsights` + `AiInsightsPanel`) streams Gemini book-insight tokens progressively via `fetch` `ReadableStream` SSE for sub-second TTFT without blocking tRPC batch lanes.

---

## 5. Responsive Book Details Navigation, Constant-$O(1)$ 3-Slot Folio Deck & Directional Pre-Caching

To deliver native document ergonomics on desktop and locked 60/120fps touch page-turns on mobile without third-party imperative carousel libraries:

1. **Responsive Dual-Mode Shell (`BookDetailsView.tsx`):**
   - **Desktop Monograph (`>= 768px`):** Renders a single mounted `BookContent` participating in native browser document scroll (`window.scrollY`) with a sticky left `BookCoverStage` + `EditionColophon`, top-bar Editorial Folio Stepper (with hover/focus adjacent-book cover/title micro-preview), and `ArrowLeft` / `ArrowRight` keyboard navigation.
   - **Mobile Folio Deck (`< 768px`) & Dashboard Cards (`CurrentlyReadingCard`, `SuggestedNextReadsCard`):** Uses the constant-$O(1)$ **3-Slot GPU Motion Deck** (`src/components/book/BookSwipeDeck.tsx`). In `variant="folio"`, `BookSwipeDeck` drives compositor-only parallax depth (`scale`, `opacity`), a `12px` stone folio gutter, dynamic vertical spine-edge shadows via `useTransform(dragX)`, and a `20px` OS edge-gesture guard.
2. **Constant $O(1)$ Virtual Window (`prev`, `active`, `next`):**
   - Regardless of collection size, at most **3 physical slot containers** (`offset: -1 | 0 | 1`) are mounted in the mobile deck DOM, keyed by `bookId`.
   - During a touch drag or spring animation, pointer deltas drive a single `MotionValue` (`dragX`) on the compositor thread with **zero React state updates**, firing `onIndexPreview` immediately at gesture commit so the header counter and directional preloader advance mid-flight before atomic spring settle.
3. **Route-Boundary Key Stabilization (`getRouteBoundaryKey`):**
   - `PageWrapper` in `src/App.tsx` normalizes `/library/:libraryId/book/:bookId` paths to `/library/:libraryId/book`, and `ScrollToTop` skips window scroll resets on intra-library book transitions so URL updates never remount `BookDetailsView`.
4. **Two-Tier Slot Lifecycle & Banner-First Read-Only Mounts:**
   - Flanking mobile slots (`isActive === false`) render synchronously from the TanStack Query / `useEntityCacheStore` cache with `listReviews`, `AiInsightsPanel`, and `ReviewSection` gated to `isActive === true`, while rendering `<LazyMarkdown>` consistently on synopsis/bio to prevent post-settle text reflow.
   - **Banner-First Read-Only Mounts:** Neither `BookDetailsView` (`useBookInsights`) nor exploratory views (`TimelineView`, `WorldMapView`, `ConstellationView`, `LibraryOverview`, `ShelfCareView`) auto-trigger enrichment writes on route mount. When metadata is missing, the view displays an action banner and starts durable enrichment only upon explicit user click.
5. **Directional Sliding-Window Pre-Caching (`useAdjacentBooksPreloader`):**
   - `src/pages/book-details/useAdjacentBooksPreloader.ts` immediately pre-decodes exact `/api/media/cover` responsive `srcSet` bitmaps for `±1` flanking books (`new Image().decode()`), biases a persistent non-cancelling lookahead window (`[+1, -1, +2, +3, +4, -2]`) in the reader's travel direction, and batches missing `synopsis` / `authorBio` / `clusterCoordinates` into a single compressed-POST `books.batchGetDetails` query when list metadata is warm (falling back to `books.get.prefetch` on cold direct-URL entry).
6. **Zero-Overhead Shared-Element Cover Transitions (`useCoverTransitionStore` & `SharedCoverFrame`):**
   - `SharedCoverFrame` renders a plain `<div>` for 99.9% of shelf items via the granular `useShelfCoverLayoutId(surface, libraryId, bookId)` selector, upgrading only the single active `(surface, libraryId, bookId)` slot inside `flushSync` (`navigateWithCoverTransition`) so 1,000-book virtualized shelves incur zero idle Motion layout observers.
   - `BookSwipeDeck` notifies `setDeckDragging(true | false)` so `BookCoverStage` detaches `layoutId` during horizontal drags and `BookDetailsView` calls `syncActiveDetailBook(libraryId, nextBookId)` on commit—allowing `prepareReturnWithCoverTransition` and `ScrollToTop` (`useLayoutEffect` pre-paint `scrollY` restoration) to reverse-morph whichever book the reader navigated to back into its shelf slot.

---

## 6. Progressive Catalog Hydration & Large Library Scaling (1,000+ Books)

To support multi-thousand-volume libraries without sacrificing first-paint speed or client-side search/filter completeness:

1. **Two-Stage Progressive Hydration (`useLibraryData`):**
   - **Stage 1 (Instant 1,000-Book First Paint):** `trpc.books.list.useQuery({ libraryId })` fetches the first 1,000 lightweight book records immediately (`isBooksLoading = false`, `isCachedFirstPaint = true`).
   - **Stage 2 (Background Opaque-Token Drain):** When `nextPageToken` (**AIP-158**) is present, `useLibraryData` automatically drains remaining 1,000-book pages via `trpcVanilla.books.list.query` and merges deduplicated books directly into the canonical `{ libraryId }` TanStack Query cache entry (`nextPageToken: undefined` once exhausted).
2. **Exploratory View Synchronization (`useCollectionScope` & `useShelfCare`):**
   - Exploratory views (`ConstellationView`, `TimelineView`, `WorldMapView`, and `ShelfCareView` duplicate scanning) gate on `isBooksLoading || isPaginating` so UMAP/K-Means clustering and duplicate detection execute once across the complete catalog rather than restarting mid-drain.
   - `books.batchGetDetails` (a genuine `.query()` routed via `methodOverride: 'POST'` for Brotli/gzip compression) batches full `bookDetails` reads in chunks of up to 250 books per request.
3. **Lookahead Pagination & Self-Healing `library.bookCount` (`listBooks` in `src/server/services/book/`):**
   - Server queries use `pageSize + 1` lookahead to mint an opaque `nextPageToken` only when a $(N+1)\text{th}$ document exists, and asynchronously self-heal `libraries/{libraryId}.bookCount` whenever an unfiltered read detects drift between the stored count and actual collection count.
4. **Incremental Warm Delta Sync (`books.sync`, Opaque `syncToken` & `commitSyncChangesDelta`):**
   - Once a library's initial catalog is cached in memory or hydrated from its `library:<id>` IndexedDB shard, `useLibraryData` extends `books.list` freshness to 60 minutes and reconciles collaborator/cross-device changes via `trpcVanilla.books.sync.query({ libraryId, syncToken, knownCount })` (throttled to 45s per library), downloading only `.select(...)`-projected modified `books` documents, Timestamp-filtered `readingStates` deltas (`updatedAt > cutoff`, forwarding `startedAt`/`finishedAt`), and durable `/libraries/{libraryId}/tombstones` deletions (`<= 3` Firestore queries when unchanged or single-edited; `0` spurious `activeBookIds` scans).
   - **Opaque Composite Timestamp+DocID Pagination (`(updatedAt, __name__)`):** When more than 500 books change (including bulk imports sharing an identical Firestore sub-millisecond `Timestamp`), `books.sync` paginates via an opaque AIP-158 `nextPageToken` encoding `(sec, nanos, docId)` over `orderBy('updatedAt', 'asc').orderBy(FieldPath.documentId(), 'asc').startAfter(...)`, returning `nextSyncToken` (`src/lib/aipTokens.ts`) once caught up—preventing boundary drops, duplicates, or infinite cursor loops while keeping internal Firestore cursor formats encapsulated.
   - `useLibraryData`, `enrichmentLiveStore` (triggered on SSE `batch:committed` wakeups), and `useShelfCare` all apply `books.sync` payloads through the single shared `commitSyncChangesDelta` reconciler (`src/lib/reading-status-cache/syncChangesDelta.ts`) so `useEntityCacheStore`, `books.list`, `books.get`, `libraries.list`, `libraries.get`, and reading-shelf projections stay 100% consistent.
5. **Global Instant Search (`Cmd+K` Command Palette):**
   - `CommandPaletteDialog` queries warm `useEntityCacheStore` (`librariesById` + `booksByKey`) synchronously at `0ms` for books, shelves, and actions, falling back after a `220ms` debounce to `trpcVanilla.catalog.search.query({ query, includeLibraries: true })` only when online and local hits are sparse (`< 5`).


