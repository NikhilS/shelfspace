# Cross-Cutting Architectural Concerns

> **Document Status:** Authoritative Cross-Cutting Specifications  
> **Target Path:** `docs/evergreen/05-CROSS-CUTTING-CONCERNS.md`

---

## 1. Authentication & Authorization (RBAC & ABAC)

### The Two-Tiered Security Model
Access control operates on two distinct layers: **Platform Administration** and **Library-Level Ownership**.

```
+-------------------------------------------------------------------------------+
| LAYER 1: PLATFORM ALLOWLIST & ORTHOGONAL AI PLAN (Superadmin & Allowlist)     |
| - Verifies user email in `/appSettings/allowlist/users/{email}`               |
| - Superadmins (`isAdmin: true`) bypass all library-level ownership checks     |
| - Orthogonal AI Plan (`hasAiPlan: boolean`): gates Gemini token expenditure   |
|   (default `true` for admins, admin-controlled opt-in `false` for users)      |
+-------------------------------------------------------------------------------+
                                       |
+-------------------------------------------------------------------------------+
| LAYER 2: LIBRARY-LEVEL ABAC (Attribute-Based Access Control)                  |
| - Owner: User ID matches `library.ownerId`. Full read/write/delete/share.     |
| - Editor: `library.access[email] == 'editor'`. Read/add/edit books, staging & |
|   Shelf Care (`ShelfCareView`) maintenance.                                   |
| - Viewer: `library.access[email] == 'viewer'`. Read-only catalog view.        |
+-------------------------------------------------------------------------------+
```

### Context Resolution Pipeline & Auth Caching Boundaries
Every server request executes the single-path JWT context pipeline (`src/server/auth/context.ts`):
1. Extract Firebase ID Token from `Authorization: Bearer <token>` via `extractTokenFromHeader` (`src/server/auth/tokenVerifier.ts`).
2. **Per-Request Cryptographic JWT Check + 60s Revocation/Disabled LRU (`verifyIdToken`):** Verify token signature, expiration, and `email_verified` claim on **every** request via Firebase Admin SDK (`verifyIdToken`; verified JWT claims are never cached across requests). Pair this with a bounded 60-second per-UID `getUser()` LRU cache (`REVOCATION_CACHE_TTL_MS = 60_000`, max 2,000 entries) enforcing `disabled` and `tokensValidAfterTime` revocation checks. Transient Firebase Auth/IAM outages throw `AuthServiceUnavailableError` (`503 SERVICE_UNAVAILABLE`) rather than returning `401`, so outages never trigger false sign-outs.
3. **Fail-Closed Allowlist & Bounded Role Caching:** Check `getAllowlistPermissions(user.email)` (`src/server/auth/allowlistService.ts`: 5-minute TTL, 1,000-entry bounded LRU with write-through invalidation; throws `503 SERVICE_UNAVAILABLE` on transient Firestore failures instead of silently treating users as un-allowlisted) and `libraryMetadataCache` (`src/server/services/library/libraryMetadataCache.ts`: 60-second TTL, 500-entry bounded LRU with write-through invalidation on library/collaborator writes). OAuth 2.1 opaque bearer tokens (`authSource: 'oauth'`, SHA-256 hashed tokens + `scrypt` confidential client secrets or RFC 7591 public PKCE-only clients + single-use `S256` PKCE auth codes) are accepted exclusively on `/api/v1/*` and `/mcp`, and rejected on `/trpc`; staging scopes & `client_credentials` enforce active admin membership while read-only knowledge scopes (`libraries:read`, `reading:read`) enforce active allowlist membership for any user.
4. **Client Synchronous JWT Cache, Folded `AuthShellSnapshot` Permissions & Instant Cached Boot (`src/lib/authTokenCache.ts`, `src/hooks/useAppPermissions.ts`):** On the client, `onIdTokenChanged` maintains a synchronous `0ms` in-memory JWT header cache (proactively refreshed 2 minutes before expiry), while `AuthShellSnapshot` in `localStorage` folds the user's cached permissions (`isAppAllowed`, `isAdmin`, `hasAiPlan`, purging legacy standalone permission keys) and renders returning verified readers in `< 50ms` from priority IndexedDB shards before Firebase Auth completes background session verification (revalidating live via singleton `users.getMe` and atomically purging all caches if the session was revoked).
5. Construct the request `SecurityContext`:
   ```typescript
   export interface SecurityContext {
     req: express.Request;
     res: express.Response;
     user: AuthUser | null;
     authSource?: 'firebase' | 'oauth';
     isAppAllowed: boolean;
     isAdmin: boolean;
     allowAdminOverride?: boolean;
     hasAiPlan?: boolean;
     requestLoaders?: RequestScopedLoaders;
   }
   ```

---

## 2. Telemetry & Zero-Overhead Cross-Cutting Observability

### The Zero-Cost Diagnostics Directive
Observability must be automatic across new features, zero-cost (`0 KB` UI bundle, `0` allocations) for normal readers, and cleanly separated from feature code.

#### Banned Patterns
1. **No Render-Path Serialization:** Never run `JSON.stringify(data)` or `new Blob([json]).size` to estimate payload bytes.
2. **No `window.console` Monkey-Patching:** Never wrap `console.log`/`warn`/`error`; Chrome DevTools must preserve real TypeScript `file:line` clickable stack traces.
3. **No Feature-Level Debug Imports:** Pages (`src/pages/**`), components (`src/components/**`), and general hooks (`src/hooks/**`) are barred by ESLint (`no-restricted-imports`) from importing `src/debug/**` or `src/lib/diagnosticsSink.ts`.
4. **No Background Telemetry Polling:** Never run `setInterval` queries against server telemetry endpoints.

#### The 4 Cross-Cutting Choke Points
1. **Server tRPC Gateway & Validated Firestore Converters (`src/server/auth/procedures.ts`, `src/schemas/common.ts`, `src/server/services/telemetry/requestDiagnostics.ts`):**
   - `instrumentedProcedure` wraps every procedure in an `AsyncLocalStorage` span capturing `auth`, validated Firestore converter read/write counts (`attachFirestoreValidationObserver`), `GlobalProviderGovernor` queue wait (`gov_wait`), and Gemini call duration (`gemini`).
   - Appends W3C `Server-Timing` HTTP headers (`safeAppendServerTimingHeader`, guarded by `!res.headersSent && !res.writableEnded` for `httpBatchStreamLink` safety) for admins and non-production environments.
2. **Client tRPC Link Chain (`src/lib/trpc.ts`):**
   - `createDiagnosticsTrpcLink` sits on **both** `trpcClient` and `trpcVanilla` and parses `Server-Timing` headers in `customFetch` when `isDiagnosticsSinkActive()` is true (`null` pointer check when off).
3. **Local-First Cache & Sharded IndexedDB Persister (`src/lib/queryClient.ts`, `src/lib/idbQueryShardPersister.ts`, `src/stores/entityCacheStore.ts`):**
   - Tracks Phase 1/Phase 2 `bookish-cache-v3` shard hydration, debounced shard flushes, and `zustand/middleware` `devtools` (`enabled: import.meta.env.DEV`) on `useEntityCacheStore`.
4. **Web Workers & SSE Streams (`src/lib/umapWorkerAdapter.ts`, `src/lib/enrichmentSseClient.ts`, `src/lib/deduplicationSseClient.ts`):**
   - Emits `worker:span` (`umap`) and `sse:event` (`/api/internal/libraries/:libraryId/enrichmentJobs:stream`, `/api/internal/libraries/:libraryId/duplicateClusters:stream`) spans without hook-level ESLint exemptions.

---

## 3. Native DevTools Augmentation & Unified Diagnostics Pill (`src/debug/`)

When an administrator enables **Debug HUD** (`UserProfileDialog` switch or `Ctrl/Cmd + Shift + D`), `App.tsx` lazy-loads `src/debug/DiagnosticsRuntime.tsx`:

1. **Chrome DevTools Performance Extensibility Track (`src/debug/performanceTrackBridge.ts`):**
   - Publishes tRPC, IndexedDB shard, Web Worker, and SSE spans via `performance.measure(..., { detail: { devtools: { dataType: 'track-entry', trackGroup: 'book(ish) Diagnostics' } } })` and calls `performance.clearMeasures` on a 300-entry ring cap.
2. **Typed Console Toolkit (`window.__bookish` in `src/debug/windowToolkit.ts`):**
   - Exposes `auditCache()` (live `console.table` drift report across `EntityCacheStore`, React Query, and `bookish-cache-v3` IndexedDB shards), `entity(libraryId, bookId)`, `governor()`, `hardReset()`, and `help()`.
3. **Single Unified Corner Pill & Compact Popover (`src/debug/DiagnosticsPillPopover.tsx`):**
   - Combines **Client & Cache** posture (online/SW status, IDB hydration/pending shard flushes, entity counts, false-positive-free **Audit Cache Drift**, optional lazy-loaded `@tanstack/react-query-devtools` toggle, and two-step inline **Purge SW & Cache**) with **Server Pools & Quotas** (`FAST_DECISION`, `EXTERNAL_CATALOG`, `GENERATIVE_AI` active/queued slots, 429 provider cooldowns, active enrichment job leases, and Gemini token totals via `diagnostics.getTelemetry`)—fetched strictly on popover open or manual **Refresh** (`staleTime: Infinity`, `refetchInterval: false`).
4. **Build Commit & Last-Change Timestamp Metadata (`scripts/build/resolveBuildInfo.ts`, `src/lib/buildInfo.ts`, `vite.config.ts`):**
   - At Vite build/dev time, `define.__BOOKISH_BUILD_INFO__` injects the git short/full commit SHA, dirty working-tree marker (`*`), last-change timestamp (`HEAD` committer timestamp when clean; latest modified file mtime when dirty; CI env / filesystem mtime fallback outside git), and build time.
   - Referenced strictly inside `src/debug/DiagnosticsPillPopover.tsx` (`0` bytes added to the root `index-*.js` entry bundle), displayed as a subtle monospace tag on the corner pill (`· <shortSha>` / `· <shortSha>*`) and in a dedicated popover metadata strip (`data-testid="diagnostics-build-info"`) with full SHA + ISO tooltips.

---

## 4. Progressive Web App (PWA) & Offline Resiliency

### Invariants for Offline Behavior
- **Lean `< 8 KB` HTML Shell, Standardized `window.__BOOKISH_*__` Globals & Nonce-Safe Boot Recovery (`index.html`, `public/boot-recovery.js`, `src/vite-env.d.ts`):**
  - `dist/index.html` stays strictly under `8.0 KB` raw (enforced by `npm run budget:check`). Boot recovery and chunk-error watchdog logic live in external `public/boot-recovery.js` (precached by the SW), while `src/server/productionStatic.ts` stamps every HTML response with a per-request cryptographic CSP nonce (`nonce="__CSP_NONCE__"`, zero `'unsafe-inline'` scripts). All internal boot globals follow the `window.__BOOKISH_*__` convention (`__BOOKISH_BOOT_START__`, `__BOOKISH_BOOTED__`, `__BOOKISH_EARLY_ERRORS__`, `__BOOKISH_HARD_RESET__`, `__BOOKISH_REPORT_LOG__`, `__BOOKISH_PUBLIC_CONFIG__`, `__BOOKISH_BUILD_INFO__`).
- **Service Worker, Idle Offline Chunk Warming & Pinned Tiered Caches (`public/sw.js`, `scripts/build/buildPostProcess.ts`):**
  - Build hash cache names (`__BOOKISH_SW_VERSION__` substituted by Vite via `scripts/build/swBuildVersion.ts`) automatically purge stale shell caches while preserving `POST /share-target` PWA share intake (`public/manifest.webmanifest`).
  - **App Shell (`bookish-shell-<ver>`):** Precaches `/`, `/index.html`, `/boot-recovery.js`, `/manifest.webmanifest`, and `/icon-192.png`. HTML navigation requests (`request.mode === 'navigate'`) use Network-First with ETag / HTML body diffing (skipping redundant cache writes when unchanged) and offline fallback to the precached `/` app shell so deep links boot cleanly without a network connection.
  - **Static Bundles, 1-Deploy Retention & `WARM_OFFLINE_CHUNKS` (`bookish-static-<ver>`):** Hashed `/assets/*` bundles, stylesheets, and Web Workers (`umap.worker`) use Cache-First with Network fallback. On `activate`, the SW retains the single most recent prior `bookish-static-*` cache for one deploy cycle so already-open tabs navigating to lazy chunks never hit 404 mid-session. At build time, `scripts/build/buildPostProcess.ts` emits `dist/offline-chunks.json` from the Rollup/Rolldown dependency graph (core offline routes + static deps, excluding heavy online-only modules such as ZXing and Admin), which `src/main.tsx` gently warms into `STATIC_CACHE` during `requestIdleCallback` via `WARM_OFFLINE_CHUNKS` (4-at-a-time batches, skipped on Save-Data / 2G).
  - **Pinned Typography Cache (`bookish-fonts-v2`):** Version-pinned independently of build digests so deploys never wipe cached Google Fonts CSS (`fonts.googleapis.com`) and WOFF2 binaries (`fonts.gstatic.com`).
  - **Pinned Cover Caches (`bookish-covers-v2` & `bookish-covers-opaque-v2`):** Version-pinned independently of build digests. CORS-readable book covers—including same-origin `/api/media/cover` WebP responses explicitly exempted ahead of the `/api/` bypass—use Stale-While-Revalidate in `bookish-covers-v2` (capped at `500` entries). Cross-origin opaque (`type === 'opaque'`) cover responses are segregated into `bookish-covers-opaque-v2` capped at `25` entries to prevent Chromium's ~7 MB/entry opaque quota padding from exhausting storage. Uncached covers fall back cleanly to `<MonographCoverFallback />`.
- **Two-Phase UID-Indexed Sharded IndexedDB Hydration & Fast Offline Short-Circuit:**
  - `src/lib/idbQueryShardPersister.ts` and `src/lib/queryClient.ts` store TanStack Query state in native structured-clone IndexedDB shards (`bookish-cache-v3` with `by_uid` index -> `core-shell`, `reading-room`, `editorial-daily`, `library:<id>`, `book-detail:<libId>:<bookId>`) with two-phase restoration: Phase 1 hydrates priority shards for `window.location.pathname` (`150ms` online / `600ms` offline safety cap) before `PrivateRoute` evaluates optimistic/offline guards, and Phase 2 hydrates remaining user shards via `IDBKeyRange.only(uid)` in `requestIdleCallback`.
  - `src/lib/trpc.ts` reads the synchronous in-memory JWT cache (`0ms`) and immediately short-circuits outbound `/trpc` fetches when `navigator.onLine === false` so React Query never spins in retry loops offline.
- **Offline Mutation Outbox & Conservative Server-Side Conflict Resolution (`src/lib/offline-outbox/`, `src/stores/offlineOutboxStore.ts`):** When `navigator.onLine === false` (or when a personal reading mutation hits a transient mid-flight network drop):
  - Cached library data, book details, `Cmd+K` instant local search, and spatial visualizers (Timeline, Pan/Zoom Archival Vector Atlas, Constellation Map) remain browsable via TanStack Query's IndexedDB persistence.
  - **Offline-Capable Personal Mutations (Queued Durably):** Single-book personal state changes on already-cached books—reading status + `readMarker`, 1–5 star quick ratings, *Have You Read It?* swipe decisions/skips/4-second undo, and own written reviews (`reviews.upsert`)—apply optimistically in `0ms`, persist as storage- and wire-agnostic domain intents in `bookish-offline-outbox-v1` (re-overlayed after Phase 1 & Phase 2 IDB shard hydration), coalesce per `(uid, kind, libraryId, bookId)`, and replay sequentially (FIFO) under a per-user Web Locks API guard when connectivity returns.
  - **Dual-Timestamp Server Conflict Resolution:** `readingStates.upsert` and `reviews.upsert` verify target book existence inside Firestore transactions (throwing `NOT_FOUND` on deleted library books without creating orphaned reviews), deduplicate via `lastClientMutationId`, compare causal freshness using server-clamped `lastClientUpdatedAt` (`[serverNow - 30d, serverNow + 60s]`), and stamp monotonic `updatedAt: FieldValue.serverTimestamp()` so `books.sync` on other devices never misses late-arriving syncs. Stale status replays conservatively keep the newer server state; superseded or deleted-book written reviews preserve the user's offline draft in `ConnectivityBanner.tsx`'s on-demand sync dialog with **Copy Draft** and **Keep My Offline Version** (`forceOverwrite: true`).
  - **Intentionally Online-Only Controls:** Adding/importing/staging books, tracking new external (`virtual_<uid>`) books, editing/deleting shared book metadata, bulk multi-select (`useSelection`), library/collaborator/username/OAuth/admin actions, and AI/Shelf Care operations remain visible in place with `disabled={!isOnline}` and `title="Unavailable while offline"`.
  - Opening an uncached library or book while offline renders a dedicated offline empty state (`"Not Available Offline Yet"`) with a return button rather than a false `"Access Denied"` or `"Not Found"` redirect.
  - Incoming Android PWA shares (`POST /share-target`) received offline are durably preserved in `bookish-share-target-v1` IndexedDB without being deleted on failure, surfaced in `ConnectivityBanner.tsx`, and automatically resume processing in `ShareTargetView.tsx` when connectivity returns.

---

## 5. Client Caching Lifecycles & Surgical Delta Reconciliation

### The Stale Window & Sharded Persistent Cache Contract
`src/lib/queryClient.ts` (`QUERY_CACHE_BUSTER = 'v4.0.0'`) configures TanStack Query as the single authoritative client cache for zero-spinner navigation and instant warm boots:
- **`staleTime: 1000 * 60 * 5` (5 minutes default; 60 minutes for warm `books.list` backed by opaque-token `books.sync`; 24 hours for `recommendations.list`):** Mounted components serve warm data in `0ms` without redundant network refetches.
- **`refetchOnWindowFocus: false`:** Focusing the browser tab does not trigger background revalidation.
- **7-Day UID-Indexed Sharded Structured-Clone IndexedDB Persistence (`bookish-cache-v3`):** Dirty shards flush independently after a 250ms debounce with `embedding` vectors stripped and zero `JSON.stringify`.

### Passive `QueryCache` Read Index & Cross-Query Predicate Reconciliation
`useEntityCacheStore` (`src/stores/entityCacheStore.ts`) passively mirrors hydrated query data via `QueryCache.subscribe()` (preventing dual-write drift), while every mutation modifying an entity rendered across multiple query keys synchronizes the entire query family via `src/lib/reading-status-cache/` (and `purgeRevokedLibraryCache` in `src/lib/libraryCacheEviction.ts` on delete/leave/revocation):
1. **Optimistic + Surgical Delta Helpers (`src/lib/reading-status-cache/`):**
   - Apply `applyOptimisticReadingStatusPatch`, `applyOptimisticBookEditPatch`, or `removeBookFromReadingCaches` before the network call (with monotonic version guards against stale rollbacks) and commit the server's authoritative delta via `commitReadingStatusDelta`, `commitBookUpsertDelta`, `commitBookDeleteDelta`, `commitBookReviewDelta`, `commitSyncChangesDelta`, or `clearLibraryEnrichmentField` on success—eliminating post-mutation full-collection refetch storms.
2. **Synchronized Query Keys for Reading Status & Books:**
   - `readingStates.list({ status: 'all' })` (Personal Reading Room Bento, Currently Reading Card, Stats, Timeline, World Map, Constellation Map)
   - `books.list({ libraryId: '-', filter: { status: 'unread' } })` (AIP-159 cross-library unread shelf & Swipe Review queue)
   - `books.list({ libraryId })` (Library Overview Currently Reading card & Catalog grid)
   - `books.get({ libraryId, bookId })` & `reviews.list({ libraryId, bookId })` (Book Details view)
   - `libraries.list()` / `libraries.get({ libraryId })` (in-place `bookCount`, `pendingStagedCount`, and `heroConfig` updates)
   - `recommendations.list()` (in-place status & dismissal reconciliation)

---

## 6. Accessibility (WAI-ARIA & WCAG 2.1 AA)

- **Landmarks, Wayfinding & Skip Navigation:** Both the authenticated 3-zone `AppLayout` shell (`aria-current="page"`, WCAG 2.5.3 `label-content-name-mismatch`-compliant icon/text triggers) and public standalone routes (`/login`, `/developers`, `/oauth/authorize`, including loading states) provide a visible-on-focus skip-to-content link targeting `<main id="main-content" tabIndex={-1}>`.
- **Command Palette & Roving-Focus Tablists (`CommandPaletteDialog.tsx`, `src/lib/tablistA11y.ts`):** The global `Cmd/Ctrl+K` Command Palette implements accessible `role="combobox"` / `role="listbox"` keyboard navigation with WCAG AA contrast across light and dark archival themes. Every `role="tablist"` widget wires `role="tab"`, `id`, `aria-selected`, roving `tabIndex` (`0` active / `-1` inactive), `aria-controls` ↔ `role="tabpanel"` `id` + `aria-labelledby`, and `ArrowLeft` / `ArrowRight` / `Home` / `End` keyboard navigation.
- **Interactive Canvases:** `ConstellationChart` and `ReadStackCanvasCard` expose keyboard focus (`tabIndex={0}`), arrow/Enter/zoom controls, semantic button controls (never clickable `<div>`s), and `aria-live="polite"` status announcements.
- **Automated Verification:** `src/lib/tablistA11y.test.tsx` and the Playwright `@axe-core/playwright` suite enforce zero critical/serious WCAG violations across light and dark archival themes (including strict nonce CSP & offline SW reload checks) in both Chromium and WebKit.

