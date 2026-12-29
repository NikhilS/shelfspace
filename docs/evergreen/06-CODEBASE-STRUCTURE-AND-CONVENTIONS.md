# 06. Codebase Structure, Naming, Style Guide & Testing Conventions

> **Parent Document:** [Evergreen Architecture & Engineering Guidelines](./README.md)  
> **Scope:** Repository Layout, Casing Rules, Barrel Exports, Router Organization, Google TypeScript Style Guide Compliance, Test Co-Location, and Minimum Test Coverage Standards

---

## 1. Canonical Directory Topology

The **book(ish)** monorepo follows a strict, layered folder structure with clear boundaries between browser presentation code, shared contracts, and server-only execution:

```text
/
├── README.md                         # Repository overview, architecture diagram, Quick Start & quality gates
├── AGENTS.md                         # Concise AI coding-agent & contributor style/domain quick reference
├── CONTRIBUTING.md                   # Plugin extension recipes, secret-scan hooks & pre-PR workflow
├── Dockerfile                        # Multi-stage linux/amd64 Cloud Run image (dist/ + isolated build/server.cjs)
├── server.ts                         # Express 5 + tRPC v11 + SSE + Cloud Tasks worker entry point
├── tsconfig.{json,app,server,worker}.json  # Split browser, Node server, WebWorker & root typecheck boundaries
├── playwright.config.ts              # Chromium + WebKit Playwright E2E + axe-core configuration
├── .github/
│   ├── pull_request_template.md      # Style, boundary, glossary & Evergreen doc checklist
│   └── workflows/                    # Native Node 24 CI (`ci.yml`: 4 jobs; `secret-scan.yml`)
├── e2e/                              # Cross-browser E2E, offline SW, CSP & WCAG 2.1 AA Playwright specs
├── public/                           # Static PWA shell assets (`sw.js`, `boot-recovery.js`, `manifest.webmanifest`)
├── scripts/
│   ├── build/                        # Node build helpers (`buildPostProcess.ts`, `resolveBuildInfo.ts`, `swBuildVersion.ts`) + tests
│   └── *.mjs                         # CI gate, hooks & budget scripts (`check-bundle-budgets.mjs`, `secret-scan.mjs`, `install-git-hooks.mjs`)
├── docs/
│   ├── cloud-run-deploy.md           # Cloud Run Mode A production runbook (IAM, Secret Manager, TTLs, probes)
│   └── evergreen/                    # Authoritative living architecture documentation
└── src/                              # Every directory under src/ is strictly kebab-case
    ├── components/
    │   ├── ui/                       # Foundational React 19 UI primitives (kebab-case.tsx; zero React.forwardRef)
    │   ├── visualizer/               # Shared visualizer frame (`VisualizerWorkspaceLayout.tsx`)
    │   └── <domain>/                 # Shared domain components (PascalCase.tsx, `*Dialog.tsx` overlays)
    ├── pages/
    │   ├── <Name>View.tsx            # Top-level route views (all end in `*View.tsx`)
    │   └── <feature-slug>/           # View-scoped sub-components, math engines & hooks (`reading-room/`, `shelf-care/`, `constellation/`, etc.)
    ├── hooks/                        # Shared React hooks strictly matching `use*.ts(x)` (`usePanZoomCamera.ts`, `useDialogBackDismiss.ts`)
    ├── stores/                       # Zustand client stores (`*Store.ts`: `authStore.ts`, `appStore.ts`, `bookSelectionStore.ts`, `entityCacheStore.ts`, `coverTransitionStore.ts`, `debugStore.ts`)
    ├── workers/                      # Web Workers (`*.worker.ts`)
    ├── debug/                        # Lazy-loaded admin diagnostics runtime, pill/popover, build metadata badge, cache drift auditor & DevTools bridges
    ├── lib/                          # Pure client & shared utilities (`aipTokens.ts`, `authorNormalization.ts`, `catalogNormalization.ts`, `deduplicationSseClient.ts`, `libraryCacheEviction.ts`, `motion.ts`, `viewTransitions.ts`, `archivalPalette.ts`, `buildInfo.ts`, `coverEnhancer.ts`, `authListener.ts`, `readSwipeMath.ts`, `routePreload.ts`, `tablistA11y.ts`), `clustering/`, `reading-status-cache/`, `diagnosticsSink.ts`
    ├── constants/                    # Pure isomorphic domain constants, taxonomies, Decisions catalogs & descriptors (`enrichmentDescriptors.ts`, `visualizerDescriptors.ts` — zero React/UI imports)
    ├── types/                        # Shared TypeScript domain interfaces & DTOs (`index.ts` barrel, `readingTracker.ts`, `metadata.ts`, `publicRuntimeConfig.ts`)
    ├── schemas/                      # Domain-aligned Zod runtime validation schemas (`aip.ts`, `common.ts`, `book.ts`, `readingState.ts`, `library.ts`, `deduplication.ts`, `user.ts`, `enrichmentJob.ts`, `waitlist.ts`, `geolocation.ts`, `staging.ts`, `oauth.ts`, `constellation.ts`, `recommendation.ts`, `decisions.ts`, `schemaCompliance.ts`)
    └── server/                       # Server-only boundary (NEVER imported by browser code; enforced by ESLint)
        ├── auth/                     # JWT + revocation verification, RBAC/ABAC permissions & procedures (`index.ts` barrel)
        ├── config/                   # Validated runtime environment parsing (`env.ts`)
        ├── logging/                  # Structured Pino `serverLogger` with token/secret redaction (`no-console` enforced)
        ├── middleware/               # Express security headers, nonce CSP, post-auth per-UID rate limiting & SSE guards
        ├── routes/                   # AIP v2.0 REST `/api/v1/*`, OAuth 2.0, `/api/media/cover` WebP proxy, unified `internalStreamRouter.ts` (`/api/internal/*` SSE streams, client logs & Cloud Tasks worker)
        ├── productionStatic.ts       # Pre-compressed `.br`/`.gz` serving, `*.map`/`server.*` 404 guards, nonce CSP & runtime config injection
        ├── runtimeLifecycle.ts       # Readiness state (`/api/ready`) & <8s `SIGTERM` graceful drain coordinator
        ├── trpc/
        │   ├── trpc.ts               # tRPC initialization & procedure re-exports
        │   └── routers/              # 1-to-1 plural resource routers + `index.ts` root `appRouter` (16 routers, 63 procedures, zero `*Api` or AI-vendor suffixes)
        ├── testing/                  # `fakeFirestore.ts`, `firestoreEmulator.contract.test.ts`, `codebaseConventions.test.ts`
        └── services/                 # Modular server domain service packages (`book/`, `library/`, `deduplication/`, `reading-tracker/`, `recommendations/`, `enrichment-job-coordinator/`, `catalog/`, `metadata/`, `gemini/`, `oauth/`, `staging/`)
```

---

## 2. File & Identifier Naming Conventions

| Layer / Artifact | File Naming Pattern | Exported Symbol Casing | Examples |
| :--- | :--- | :--- | :--- |
| **All Directories under `src/`** | `kebab-case/` | N/A | `src/pages/reading-room/`, `src/pages/shelf-care/`, `src/lib/reading-status-cache/`, `src/server/services/enrichment-job-coordinator/` |
| **Top-Level Route Views (`src/pages/`)** | `<Name>View.tsx` | `PascalCase` (`*View`) | `ReadingRoomView.tsx`, `LibraryView.tsx`, `ShelfCareView.tsx`, `WorldMapView.tsx`, `ConstellationView.tsx`, `DevelopersView.tsx` |
| **Domain Components & Overlays** | `PascalCase.tsx` (`*Dialog.tsx`, zero `*Modal*`) | `PascalCase` | `BookCard.tsx`, `BookFieldCustomizeDialog.tsx`, `LibrarySettingsDialogs.tsx`, `VisualizerWorkspaceLayout.tsx` |
| **UI Primitives (`src/components/ui/`)** | `kebab-case.tsx` (React 19 `ref` prop) | `PascalCase` `export function` | `button.tsx`, `dialog.tsx`, `select.tsx`, `search-input.tsx`, `segmented-control.tsx` |
| **React Hooks (`src/hooks/`)** | `use<Name>.ts(x)` | `camelCase` (`use...`) | `useLibraryData.ts`, `useBookFilters.ts`, `useDialogBackDismiss.ts` |
| **Zustand Stores (`src/stores/`)** | `<domain>Store.ts` | `camelCase` (`use...Store`) | `authStore.ts`, `appStore.ts`, `bookSelectionStore.ts`, `entityCacheStore.ts` |
| **Web Workers (`src/workers/`)** | `<domain>.worker.ts` | Message handler | `umap.worker.ts` |
| **Schemas, Utilities & Routers** | `camelCase.ts` (zero `*Api.ts`) | `camelCase` / `PascalCase` | `library.ts`, `user.ts`, `enrichmentJob.ts`, `coverEnhancer.ts`, `securityGateway.ts` |
| **Catalog & Metadata Providers** | `<Vendor>Provider.ts` / `<Domain>MetadataProvider.ts` | `PascalCase` class | `OpenLibraryProvider.ts`, `GoogleBooksProvider.ts`, `GenreMetadataProvider.ts` |
| **Stateful Orchestrators & Caches** | `camelCase.ts` | `PascalCase` class + `camelCase` singleton | `catalogOrchestrator.ts`, `enrichmentOrchestrator.ts`, `globalProviderGovernor.ts`, `libraryMetadataCache.ts` |
| **Stateless Server Services** | `camelCase.ts` | Exported `function`s (no static classes) | `bookReadService.ts`, `libraryCrudService.ts`, `libraryShelfCareService.ts`, `userService.ts` |

### Canonical Domain Glossary

| User-Facing Concept | Route | Page & Folder | tRPC Router | Server Service Package | Schema File |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Reading Room** | `/` | `ReadingRoomView.tsx` · `src/pages/reading-room/` | `readingStates`, `recommendations`, `books` (`libraryId: '-'`) | `src/server/services/reading-tracker/` · `src/server/services/recommendations/` | `src/schemas/readingState.ts` · `src/schemas/recommendation.ts` |
| **Library / Shelf** | `/library/:id` | `LibraryView.tsx` · `src/pages/library/` | `libraries`, `collaborators` | `src/server/services/library/` | `src/schemas/library.ts` |
| **Book Details & Reviews** | `/library/:libraryId/book/:bookId` | `BookDetailsView.tsx` · `src/pages/book-details/` | `books`, `reviews` *(+ `POST /api/internal/books:streamInsights`)* | `src/server/services/book/` | `src/schemas/book.ts` |
| **Shelf Care** | `/library/:id/shelf-care` *(permanent redirect from `/spruce-up`)* | `ShelfCareView.tsx` · `src/pages/shelf-care/` | `enrichmentJobs`, `duplicateClusters`, `libraries` | `src/server/services/deduplication/` · `src/server/services/library/libraryShelfCareService.ts` · `src/server/services/enrichment-job-coordinator/` · `src/server/services/metadata/` | `src/schemas/enrichmentJob.ts` · `src/schemas/deduplication.ts` |
| **External Catalog & Imports** | — | `src/components/import/` | `catalog` | `src/server/services/catalog/` · `src/server/services/gemini/` | `src/schemas/book.ts` |
| **Staging Queue** | `/library/:id/staging` | `StagingView.tsx` · `src/pages/staging/` | `stagedBooks` | `src/server/services/staging/` | `src/schemas/staging.ts` |
| **Literary World Map** | `/library/:id/map`, `/reading/map` | `WorldMapView.tsx` · `src/pages/world-map/` | — | `src/server/services/geolocation.ts` | `src/schemas/geolocation.ts` |
| **Historical Timeline** | `/library/:id/timeline`, `/reading/timeline` | `TimelineView.tsx` · `src/pages/timeline/` | — | — | `src/schemas/book.ts` |
| **Thematic Constellations** | `/library/:id/constellation`, `/reading/constellation` | `ConstellationView.tsx` · `src/pages/constellation/` | `constellations` | `src/server/services/book/constellationTopologyService.ts` | `src/schemas/constellation.ts` |
| **Unread Triage** | `/library/:id/swipe` | `ReadSwipeView.tsx` · `src/pages/read-swipe/` | `readingStates`, `books` | `src/server/services/book/` | `src/schemas/readingState.ts` · `src/schemas/book.ts` |
| **Developer Portal / OAuth** | `/developers`, `/oauth/authorize` | `DevelopersView.tsx` · `OauthAuthorizeView.tsx` | `oauthClients` *(+ `/api/v1/*` AIP REST)* | `src/server/services/oauth/` | `src/schemas/oauth.ts` · `src/schemas/aip.ts` |
| **Admin Dashboard & Telemetry** | `/admin` | `AdminView.tsx` | `allowlist`, `waitlist`, `oauthClients`, `diagnostics` | `src/server/auth/` · `src/server/services/telemetry/` | `src/schemas/waitlist.ts` · `src/schemas/oauth.ts` |
| **Current User Session** | — | `src/hooks/useAppPermissions.ts` | `users` (`getMe`, `updateMe`) | `src/server/services/userService.ts` · `src/server/services/userBootstrapCache.ts` | `src/schemas/user.ts` |
| **Curator Lens Enhancer** | *(Book Cover Studio)* | `src/lib/coverEnhancer.ts` | — | — | — |
| **Book Multi-Selection Store** | — | `src/stores/bookSelectionStore.ts` | — | — | — |
| **Waitlist / Login** | `/login` *(+ gate)* | `LoginView.tsx` · `WaitlistView.tsx` | `waitlist`, `users` | `src/server/auth/` | `src/schemas/waitlist.ts` |

---

## 3. Module Resolution & Barrel Rules (No Sibling Shims)

1. **Single Explicit Barrel Entry Point per Package (Zero `export *`, Zero Deep Imports):**
   - Multi-file packages (`src/types/`, `src/components/enrichment/`, `src/lib/clustering/`, `src/lib/reading-status-cache/`, `src/server/auth/`, `src/server/services/book/`, `src/server/services/library/`, `src/server/services/deduplication/`, `src/server/services/reading-tracker/`, `src/server/services/recommendations/`, `src/server/services/enrichment-job-coordinator/`, `src/server/services/gemini/`, `src/server/services/catalog/`, `src/server/services/metadata/`, `src/server/services/oauth/`, `src/server/services/scheduler/`, `src/server/services/staging/`) expose their public surface via explicit named/type exports in `index.ts` (`ExportAllDeclaration` is banned by `eslint.config.cjs`) and keep individual implementation modules focused (<1,000 LOC).
   - **Never** create a redundant 1-line sibling re-export file (such as a sibling `types.ts` next to `src/types/index.ts`, or `bookService.ts` next to `book/index.ts`). Every module has exactly one canonical import path.
   - External production callers must import from the package barrel rather than deep internal files (enforced by both `eslint.config.cjs` and `src/server/testing/codebaseConventions.test.ts`).
2. **Typed Plugin Registries (Open-Closed Extensibility):**
   - **Metadata Enrichment**: Declared in `src/constants/enrichmentDescriptors.ts` (`ENRICHMENT_DESCRIPTORS`) and `src/server/services/metadata/enrichmentDag.ts` (`GLOBAL_ENRICHMENT_DAG`), and executed via `AbstractEnrichmentProvider<Output>` registrations in `MetadataRegistry` (`src/server/services/metadata/`).
   - **Catalog Sources**: Declared via `CatalogSourceProvider` implementations registered in `src/server/services/catalog/providerManifest.ts` (`createDefaultCatalogProviders()`), driving wave scheduling and structured-series authority in `CatalogOrchestrator`.
   - **Interactive Visualizers**: Declared as pure isomorphic data in `src/constants/visualizerDescriptors.ts` (`VISUALIZER_DESCRIPTORS`, with per-visualizer progressive unlock readiness `computeReadiness`) paired with lazy component loaders in `src/lib/routePreload.ts` (`VISUALIZER_COMPONENT_LOADERS`).
   - See [`CONTRIBUTING.md`](../../CONTRIBUTING.md) for step-by-step plugin recipes.
3. **1-to-1 Google AIP Plural tRPC Router Mapping (16 Routers, 63 Procedures, Zero `*Api` / Vendor Suffixes):**
   - Every top-level namespace `<key>` on `appRouter` in `src/server/trpc/routers/index.ts` maps 1-to-1 to `src/server/trpc/routers/<key>.ts` exporting `<key>Router` and a co-located `<key>.test.ts` (enforced by `codebaseConventions.test.ts`):
     - `users` (`2`: `getMe`, `updateMe`) · `allowlist` (`3`: `list`, `upsert`, `delete`) · `waitlist` (`4`: `getMyStatus`, `create`, `list`, `review`) · `oauthClients` (`7`) · `diagnostics` (`1`: `getTelemetry`)
     - `libraries` (`8`) · `collaborators` (`4`) · `books` (`7`) · `reviews` (`2`) · `constellations` (`3`)
     - `stagedBooks` (`5`) · `duplicateClusters` (`4`) · `enrichmentJobs` (`4`)
     - `readingStates` (`3`) · `recommendations` (`2`) · `catalog` (`4`)
4. **Strict Client/Server, Constants & Feature/Diagnostics Boundaries (Enforced in `eslint.config.cjs`):**
   - Files under `src/server/` and `firebase-admin` may never be imported by browser components, hooks, or stores (except `import type {AppRouter}` in `src/lib/trpc.ts`). Shared DTOs reside in `src/types/` or `src/schemas/`.
   - `src/constants/**` must remain pure isomorphic data/helpers with zero React, `src/pages/**`, `src/components/**`, or `src/hooks/**` imports.
   - Feature modules (`src/pages/**`, `src/components/**`, and general `src/hooks/**`) may never import `src/debug/**` or `src/lib/diagnosticsSink.ts`; diagnostics are wired exclusively at the 4 cross-cutting architectural choke points.
   - Browser and server code must never import `firebase/firestore` or `@firebase/firestore`. Client-side mutation wrappers (`storage.ts`, `bookActions.ts`, `reading-status-cache/`) live in `src/lib/` and delegate 100% of persistence to `trpc`.
   - Server modules (`server.ts` and `src/server/**`) must use Pino `serverLogger` (`src/server/logging/logger.ts`) rather than `console.*` (`no-console: 'error'`).

---

## 4. Google TypeScript Style Guide Compliance

The repository adheres to the official [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html) and enforces compliance automatically via `gts` (`eslint.config.cjs`, `tsconfig.json`, `.prettierrc.cjs`) and `src/server/testing/codebaseConventions.test.ts`.

### Core Enforced Rules
1. **Pure Relative Imports, `node:*` Built-Ins & Contiguous Import Blocks (§ 3.4):**
   - Always use relative paths (`./`, `../`) for project-internal imports — zero `@/*` path aliases (`no-restricted-imports` + `codebaseConventions.test.ts`).
   - Always import Node.js built-ins using explicit `node:*` specifiers (`node:fs`, `node:path`, `node:crypto`).
   - Keep all `import` declarations in one contiguous top block (zero interleaved statements/exports) and use inline type imports (`@typescript-eslint/consistent-type-imports: inline-type-imports`).
2. **Named Exports Only & Explicit Barrels (§ 3.3.2–3.3.4):**
   - Always use named exports (`export function ...`, `export const ...`, `export interface ...`). Default exports (`export default`), wildcard `export *`, and mutable exports (`export let` / `export var`) are banned across `src/` and `e2e/`.
   - When code-splitting route views with `React.lazy`, resolve the named export explicitly:
     ```ts
     const ReadingRoomView = lazy(() =>
       import('./pages/ReadingRoomView').then(m => ({default: m.ReadingRoomView})),
     );
     ```
3. **Named `function` Declarations & Zero Static-Only Container Classes (§ 3.3.5, § 4.5.1):**
   - Declare React components and top-level helper functions using standard `function` declarations (`export function BookCard(props: BookCardProps)`), not top-level arrow functions, `React.FC`, or static-only container classes (`@typescript-eslint/no-extraneous-class: 'error'`).
   - Exported non-UI functions in `src/server/`, `src/lib/`, `src/schemas/`, and `src/constants/` must declare explicit parameter and return types (`@typescript-eslint/explicit-module-boundary-types: 'error'`).
4. **`interface` Over `type` for Object Shapes, `Record<K, V>`, & `T[]` Array Syntax:**
   - Declare object shapes with `interface` (`consistent-type-definitions: 'interface'`), index maps with `Record<K, V>` (`consistent-indexed-object-style: 'record'`), avoid `{}` empty object types (`no-empty-object-type`), and use `T[]` / `readonly T[]` for simple arrays and `Array<...>` for complex union/function types (`array-type: 'array-simple'`).
5. **No Redundant `public` Modifiers, `prefer-readonly`, & Safe Constructors:**
   - Omit `public` on class members (`explicit-member-accessibility: 'no-public'`), mark non-reassigned private fields `readonly` (`prefer-readonly`), and avoid `new Array(...)` (`no-array-constructor`), wrapper types (`no-wrapper-object-types`), `const enum`, and inferrable literal annotations (`no-inferrable-types`).
6. **Whole-Word CamelCase for Acronyms & No Hungarian Prefixes (§ 7.2):**
   - Treat acronyms as whole words in `PascalCase` and `camelCase` (`CsvImportTab`, `ScanIsbnTab`, `AppUiState`, `handleExportToCsv`, `isbn`, `coverUrl`).
   - Never prefix interfaces with `I` or multi-letter generic type parameters with `T` (`@typescript-eslint/naming-convention`), and use `UPPER_CASE` for enum members.
7. **Mandatory Braces, `default:` in `switch`, & `//` Comments:**
   - Wrap every `if`, `else`, `for`, `while`, and `do` body in `{ ... }` (`curly: ['error', 'all']`), include `default:` in every `switch` (`default-case: 'error'`), prefer `Boolean(x)` over `!!x`, and use `//` for non-JSDoc comments (zero non-JSX `/* ... */` block comments).
8. **Zero `any`, Zero Production `!` Assertions, Clean Folder-Only Split `tsconfig`s & Strict Type-Checked Linting:**
   - `tsconfig.json` is paired with three clean, folder-scoped configs enforced by `npm run compile` (zero file-specific exclusion hacks): `tsconfig.app.json` (browser application in `src/`), `tsconfig.server.json` (`@types/node` only, no `DOM`; covers `server.ts`, `vite.config.ts`, `src/server/**`, `src/schemas/**`, `src/types/**`, `src/constants/**`, and `scripts/build/**`), and `tsconfig.worker.json` (`WebWorker` only, no `DOM` or `@types/node`).
   - All configs enforce `"strict": true`, `"noUnusedLocals": true`, `"noUnusedParameters": true`, `"noImplicitReturns": true`, `"noFallthroughCasesInSwitch": true`, `"noImplicitOverride": true`, and `"useUnknownInCatchVariables": true` across all source and co-located test files.
   - `eslint.config.cjs` enforces `@typescript-eslint/no-explicit-any: 'error'` together with full type-checked `no-unsafe-*` rules, `no-unnecessary-type-assertion`, `await-thenable`, `no-misused-promises`, `only-throw-error`, `prefer-promise-reject-errors`, and `ban-ts-comment` across 100% of the repository, plus `@typescript-eslint/no-non-null-assertion: 'error'` across all non-test production files. Lint and compiler suppressions (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`) are prohibited.

### Intentional React, Vite & Playwright Framework Exceptions
- **`PascalCase.tsx` Component Filenames & `kebab-case.tsx` UI Primitives:** **book(ish)** follows idiomatic React `PascalCase.tsx` for domain components/views, `kebab-case.tsx` for foundational UI primitives in `src/components/ui/` (using React 19 `ref` props), and `camelCase.ts` for hooks/utilities.
- **Root Tooling Configs (`vite.config.ts`, `playwright.config.ts`):** Vite and Playwright loaders expect default exports in their root config files; `ExportDefaultDeclaration` remains strictly banned across `src/**/*` and `e2e/**/*`.

---

## 5. Test Co-Location & 1-to-1 Coverage Standard

1. **100% Co-Located Tests (`*.test.ts` / `*.test.tsx`):**
   - Every unit, integration, schema, build-helper, worker, store, and security test file sits in the **exact same directory** as the source file it tests and shares its base filename:
     - `src/schemas/common.ts` → `src/schemas/common.test.ts`
     - `scripts/build/buildPostProcess.ts` → `scripts/build/buildPostProcess.test.ts`
     - `src/server/middleware/securityGateway.ts` → `src/server/middleware/securityGateway.test.ts`
     - `src/server/services/book/bookPartitioner.ts` → `src/server/services/book/bookPartitioner.test.ts`
     - `src/server/trpc/routers/books.ts` → `src/server/trpc/routers/books.test.ts`
     - `src/workers/umap.worker.ts` → `src/workers/umap.worker.test.ts`
2. **No Isolated `__tests__/` Subdirectories:**
   - Do not create `__tests__/` folders anywhere in `src/`. Keeping tests adjacent to implementation files ensures immediate visibility of test coverage and shallow relative imports.
3. **1-to-1 Router, Service, Math Engine, Worker & Store Invariant:**
   - **Routers**: Every domain router in `src/server/trpc/routers/` (`allowlist.ts`, `books.ts`, `catalog.ts`, `collaborators.ts`, `constellations.ts`, `diagnostics.ts`, `duplicateClusters.ts`, `enrichmentJobs.ts`, `libraries.ts`, `oauthClients.ts`, `readingStates.ts`, `recommendations.ts`, `reviews.ts`, `stagedBooks.ts`, `users.ts`, `waitlist.ts`) must have a dedicated co-located `*.test.ts` file exercising its procedures via `createCaller`.
   - **Backend Services & Auth**: Every core server service (`book`, `library`, `deduplication`, `reading-tracker`, `recommendations`, `enrichment-job-coordinator`, `catalog`, `gemini`, `metadata`, `oauth`, `staging`, `scheduler`, `telemetry`, `userService`, `geolocation`) and auth module (`tokenVerifier`, `allowlistService`, `waitlistService`, `permissions`, `procedures`, `context`) must maintain a co-located unit test suite (executed in Vitest's fast `node` project pool without `jsdom` overhead).
   - **Pure Mathematical & Spatial Engines**: All clustering, geometry, chronological, normalization, and spatial modules (`clustering/`, `timelineMath.ts`, `worldMapMath.ts`, `readSwipeMath.ts`, `authorNormalization.ts`, `catalogNormalization.ts`, `isbn.ts`, `date.ts`, `coverEnhancer.ts`) and Web Workers (`umap.worker.ts`) must have deterministic unit test suites.
   - **Client RBAC, Gateway Helpers & Zustand Stores**: All client permission/gateway utilities (`permissions.ts`, `storage.ts`, `bookActions.ts`, `reading-status-cache/`, `idbQueryShardPersister.ts`, `tablistA11y.ts`) and Zustand stores/helpers (`authStore.ts`, `appStore.ts`, `bookSelectionStore.ts`, `entityCacheStore.ts`, `entityCacheHelpers.ts`, `coverTransitionStore.ts`) must have co-located unit suites.

---

## 6. Minimum Test Coverage & Verification Invariants

Every pull request or feature addition must satisfy seven verification pillars before completion:

1. **Security & Boundary Enforcement:**
   - Router and service tests must verify unauthenticated rejection (`UNAUTHORIZED`), cross-tenant / cross-user IDOR rejection (`FORBIDDEN`), and Zod input boundary enforcement (MIME allowlists, payload size caps, safe IDs, and batch length ceilings).
2. **Deterministic Mathematical & Layout Invariants:**
   - Stochastic algorithms (K-Means++, silhouette optimal-$K$, force-directed layout relaxation, UMAP worker pipelines) must be tested with fixed PRNG seeds and assert strict geometric invariants (e.g., non-overlapping cluster bounding circles, $[-range, range]$ coordinate bounds, and $[-1, 1]$ silhouette bounds).
3. **Asynchronous Resilience & Cancellation:**
   - Outbound provider orchestrators, rate-limit governors, and batch enrichment utilities must test both happy paths and degraded/cancelled paths (`AbortSignal` propagation, 429 quota backoff, interactive slot reservation, and ring-buffer bounding).
4. **100% Read/Write Schema & Test Fixture Compliance (`src/schemas/schemaCompliance.ts`, `FakeFirestore` & `src/lib/schema.test.ts`):**
   - Every Firestore read and write in `src/server/**` must route through a typed `*Converter` (`fromFirestore` / `toFirestoreWrite`) and shared strict validators (`validateFirestoreReadPayload`, `validateFirestoreWritePayload`, `validateIncomingApiData`), with production bulk-list `allowFastReadPath` strictly retaining 5% strict Zod read auditing and 100% strict validation on writes, single-doc reads, and dev/test runs.
   - Production server services must never contain mock-appeasing runtime reflection guards (`typeof col.where === 'function'`) or silent `catch {}` blocks that swallow broken query chains. Instead, back unit and integration tests with `FakeFirestore` (`src/server/testing/fakeFirestore.ts`) and schema-compliant fixtures (`src/schemas/schemaCompliance.ts`), and ensure `src/lib/schema.test.ts`, `src/schemas/schemaCompliance.test.ts`, and `src/server/testing/firestoreEmulator.contract.test.ts` pass across all 19 registered Firestore schemas.
5. **Cross-Browser E2E, Nonce CSP & Accessibility (`playwright.config.ts`, `e2e/*.spec.ts`):**
   - End-to-end journeys (Auth Emulator sign-in, shelf CRUD, non-admin editor Shelf Care including `/spruce-up` → `/shelf-care` redirect, explicit banner click → SSE → `books.sync`, staging + OAuth PKCE `S256`, offline SW reload + `POST /share-target`, strict nonce CSP validation, and `@axe-core/playwright` light/dark WCAG audits) execute in both **Chromium** and **WebKit** against the production build (`dist/` + `build/server.cjs`) and local Firebase Auth + Firestore Emulators via `npm run test:e2e`.
6. **Automated Bundle, Pre-Compression, Offline Manifest & Firestore Read Budgets (`scripts/check-bundle-budgets.mjs`, `firestoreReadBudgets.test.ts`):**
   - Every build runs `scripts/build/buildPostProcess.ts` to emit `dist/offline-chunks.json` and Brotli q11 (`.br`) + Gzip 9 (`.gz`) companions. `npm run budget:check` (enforced in CI `verify`) asserts `dist/index.html <= 8.0 KB` raw, root entry JS+CSS excl. Firebase `<= 235 KB gz` (`index-*.js <= 60 KB gz`, `index-*.css <= 35 KB gz`), lazy route chunks `<= 300 KB gz`, valid `dist/offline-chunks.json` with zero forbidden ZXing/Admin/sourcemap chunks, and complete `.br`/`.gz` companions.
   - `src/server/services/book/firestoreReadBudgets.test.ts` enforces Firestore RPC/query ceilings (`books.get <= 2` RPCs / `0` queries, `books.sync <= 3` queries, `BOOK_LIST_PROJECTION_FIELDS` projection hygiene).
7. **Automated Style, Naming, Concept & Documentation Path-Rot Guardrails (`src/server/testing/codebaseConventions.test.ts`):**
   - Runs automatically on every `npm test`, `.githooks/pre-push`, and CI `verify` job with zero external dependencies, verifying package name (`bookish`), pure relative imports (zero `@/*`), contiguous top imports, zero non-JSX `/* */` comments, zero `--font-serif`/`font-serif` or raw palette/hex colors, barrel encapsulation across all 15 barrel packages, universal `kebab-case` `src/` directories, hook-only `src/hooks/`, `*View.tsx` pages, zero `*Modal*` files, React 19 UI primitives (zero `React.forwardRef` / `React.ElementRef`), 1-to-1 tRPC router/test/schema naming, zero retired domain terms (`nanobanana`, `uiStore`, `spruce` outside `src/App.tsx`'s legacy redirect) or legacy window globals, zero `eslint-disable`/`@ts-*` suppressions, and **Evergreen Documentation Path-Rot Verification** asserting every backtick-quoted repo path in `README.md`, `AGENTS.md`, `CONTRIBUTING.md`, and `docs/evergreen/*.md` exists on disk.

---

## 7. Zero-Warning Build, Test, Emulator & CI Maintainer Standards

Exit code `0` alone is not sufficient—maintainers must preserve a **zero-warning, zero-annotation bar** across every local tool and GitHub Actions workflow:

1. **Zero-Warning Local Quality Gates:**
   - **Typecheck (`npm run compile`):** Must pass across all 4 `tsconfig` projects. *(Note: `gts/tsconfig-google.json` sets `"pretty": true`; pass `--pretty false` when parsing `tsc` output programmatically, and keep any temporary extended `tsconfig` inside the repo root so `node_modules` `typeRoots` resolve.)*
   - **Lint (`npm run lint`):** Must pass with `--max-warnings=0`. When invoking `eslint` directly over glob lists containing `**/*.jsx`, include `--no-error-on-unmatched-pattern`.
   - **Production Build & Budgets (`npm run build && npm run budget:check`):** `npx vite build --logLevel warn` and `esbuild ... --log-level=warning` must emit **0 warnings**. Any function-based `rolldownOptions.output.codeSplitting.groups[].name` entry in `vite.config.ts` must declare a `debugName` (e.g., `debugName: 'vendor-chunks'`). Confirm `build/server.cjs` exists and `dist/server.cjs*` does not.
   - **Vitest 5 Clean Stderr (`npm run test:coverage`):** Test stderr must emit **0** React `act(...)` warnings, **0** jsdom `Not implemented` warnings (`src/setupTests.ts` stubs `HTMLCanvasElement.prototype.getContext` cleanly), and **0** Node deprecation warnings. *(Vitest 5 removed `--reporter=basic`; use the default reporter or `--reporter=verbose`.)*
   - **Firebase Emulators (`npm run test:emulator` / `npm run test:e2e`):** Requires Java 21 with pinned `firebase-tools@14.27.0`. Keep `firebase.json`'s `"firestore"` block as a single object (array syntax emits emulator warnings), and remove stray `firebase-debug.log` / `firestore-debug.log` / `ui-debug.log` files before committing.
   - **Secret Scanning & Dependencies:** `npm run security:scan`, `npm run security:scan:dist`, and `npm audit --omit=dev` must pass with **0** findings/vulnerabilities (`.githooks/pre-commit` runs `npm run security:scan:staged` automatically via `npm run hooks:install`). Preserve multi-arch optional native entries (`darwin-arm64` + `linux`) in `package-lock.json` so `npm ci` works cleanly on both macOS Apple Silicon workstations and Linux CI/Cloud Run containers.
2. **GitHub Actions Zero-Annotation CI (`.github/workflows/ci.yml`, `secret-scan.yml`):**
   - `ci.yml` runs 4 parallel jobs on every push/PR to `main`: `verify`, `firestore-emulator`, `docker-smoke` (verifying `/api/health`, `/api/ready`, `404` on `/server.cjs.map`, strict nonce CSP + zero leaked secrets, and `<8s` `SIGTERM` exit with strict `EXIT_CODE=0`), and `playwright-e2e` (Chromium + WebKit + axe-core), alongside `secret-scan.yml`.
   - Keep GitHub Actions pinned to native Node 24 majors (`actions/checkout@v7`, `actions/setup-node@v7`, `actions/setup-java@v6`, `actions/upload-artifact@v7`) so every check run completes with `annotations=0`.
3. **Dev-Mode HMR Behind HTTPS Reverse Proxies (Vite 8):**
   - When running live-reload development behind an HTTPS reverse proxy (e.g., Tailscale Serve), attach Vite 8 to Express's `http.Server` with `configLoader: 'native'`, `ws: {server: httpServer}`, and `hmr: true` (avoids Vite 8's deprecated `server.hmr.server` and temp-file watcher loops in `node_modules/.vite-temp/`), and scope Node `--watch-path` strictly to `src/server`, `src/schemas`, `src/constants`, and `src/types` (never root `server.ts`, which watches `node_modules/` on macOS).
4. **Phased Change Discipline:**
   - For multi-phase refactors or architectural migrations, land and verify one cohesive phase at a time—running all applicable local gates before advancing—rather than batching unverified cross-cutting rewrites.


