# 06. Codebase Structure, Naming, Style Guide & Testing Conventions

> **Parent Document:** [Evergreen Architecture & Engineering Guidelines](./README.md)  
> **Scope:** Repository Layout, Casing Rules, Barrel Exports, Router Organization, Google TypeScript Style Guide Compliance, Test Co-Location, and Minimum Test Coverage Standards

---

## 1. Canonical Directory Topology

The **book(ish)** monorepo follows a strict, layered folder structure with clear boundaries between browser presentation code, shared contracts, and server-only execution:

```text
/
├── README.md                         # Repository overview, architecture diagram, Quick Start & quality gates
├── CONTRIBUTING.md                   # Plugin extension recipes, secret-scan hooks & pre-PR workflow
├── Dockerfile                        # Multi-stage linux/amd64 Cloud Run image (dist/ + isolated build/server.cjs)
├── server.ts                         # Express 5 + tRPC v11 + SSE + Cloud Tasks worker entry point
├── tsconfig.{json,app,server,worker}.json  # Split browser, Node server, WebWorker & root typecheck boundaries
├── playwright.config.ts              # Chromium + WebKit Playwright E2E + axe-core configuration
├── .github/workflows/                # Native Node 24 CI (`ci.yml`: 4 jobs; `secret-scan.yml`)
├── e2e/                              # Cross-browser E2E, offline SW, CSP & WCAG 2.1 AA Playwright specs
├── public/                           # Static PWA shell assets (`sw.js`, `boot-recovery.js`, `manifest.webmanifest`)
├── scripts/                          # CI gate, hooks & build verification scripts (`check-bundle-budgets.mjs`, `secret-scan.mjs`, `install-git-hooks.mjs`)
├── docs/
│   ├── cloud-run-deploy.md           # Cloud Run Mode A production runbook (IAM, Secret Manager, TTLs, probes)
│   └── evergreen/                    # Authoritative living architecture documentation
└── src/
    ├── components/
    │   ├── ui/                       # Foundational UI primitives (kebab-case.tsx: `segmented-control`, `inline-notice-banner`, `search-input`, `compact-book-row`, `lazy-markdown`, spot illustrations)
    │   ├── visualizer/               # Shared visualizer frame (`VisualizerWorkspaceLayout.tsx`)
    │   └── <domain>/                 # Shared domain components (PascalCase.tsx)
    ├── pages/
    │   ├── <ViewName>.tsx            # Top-level route views (PascalCase.tsx)
    │   └── <feature-slug>/           # View-scoped sub-components, math engines & hooks
    ├── hooks/                        # Shared React hooks (use*.ts, incl. `usePanZoomCamera.ts`)
    ├── stores/                       # Zustand client stores (*Store.ts)
    ├── workers/                      # Web Workers (*.worker.ts)
    ├── debug/                        # Lazy-loaded admin diagnostics runtime, pill/popover, build metadata badge, cache drift auditor & DevTools bridges
    ├── lib/                          # Pure client utilities (`motion.ts`, `viewTransitions.ts`, `archivalPalette.ts`, `buildInfo.ts`, `tablistA11y.ts`), clustering/cache packages, diagnosticsSink & Node build helpers (`swBuildVersion.ts`, `buildPostProcess.ts`, `resolveBuildInfo.ts`)
    ├── services/                     # Browser lifecycle listeners (authListener.ts)
    ├── constants/                    # Immutable domain constants, taxonomies, Decisions catalogs & plugin descriptors (enrichmentDescriptors.ts, visualizerDescriptors.ts)
    ├── types/                        # Shared TypeScript domain interfaces & DTOs (index.ts barrel, readingTracker.ts, metadata.ts, runtimeConfig.ts)
    ├── schemas/                      # Shared Zod runtime validation schemas (common.ts, book.ts, libraryApi.ts, staging.ts, oauth.ts, constellation.ts, recommendation.ts, pickOfTheDay.ts, decisions.ts, schemaCompliance.ts)
    └── server/                       # Server-only boundary (NEVER imported by browser code; enforced by ESLint)
        ├── auth/                     # JWT + revocation verification, RBAC/ABAC permissions & procedures
        ├── config/                   # Validated runtime environment parsing (env.ts)
        ├── logging/                  # Structured Pino logger with token/secret redaction
        ├── middleware/               # Express security headers, nonce CSP, post-auth per-UID rate limiting & SSE guards
        ├── routes/                   # REST v1 Staging, OAuth 2.0, `/api/media/cover` WebP proxy, `/api/ai/book-insights/stream`, `/api/enrichment/stream`, Cloud Tasks worker
        ├── productionStatic.ts       # Pre-compressed `.br`/`.gz` serving, `*.map`/`server.*` 404 guards, nonce CSP & runtime config injection
        ├── runtimeLifecycle.ts       # Readiness state (`/api/ready`) & <8s `SIGTERM` graceful drain coordinator
        ├── trpc/
        │   ├── trpc.ts               # tRPC initialization & procedure re-exports
        │   └── routers/              # 1-to-1 domain routers + _app.ts root router (10 routers)
        ├── testing/                  # FakeFirestore engine (`fakeFirestore.ts`) & real Firestore Emulator contract tests
        └── services/                 # Modular server domain service packages (`book/`, `library/`, `readingTracker/`, `recommendations/`, `enrichmentJobCoordinator/`, `catalog/`, `metadata/`, `gemini/`, `legacyQuarantine/`)
```

---

## 2. File & Identifier Naming Conventions

| Layer / Artifact | File Naming Pattern | Exported Symbol Casing | Examples |
| :--- | :--- | :--- | :--- |
| **React Route Views & Domain Components** | `PascalCase.tsx` | `PascalCase` | `LibraryView.tsx`, `BookCard.tsx`, `ShareLibraryModal.tsx` |
| **UI Primitives (`src/components/ui/`)** | `kebab-case.tsx` | `PascalCase` | `button.tsx`, `dropdown-menu.tsx`, `star-rating.tsx` |
| **Feature Sub-Directories (`src/pages/`)** | `kebab-case/` | N/A | `src/pages/book-details/`, `src/pages/spruce-up/` |
| **React Hooks** | `use<Name>.ts(x)` | `camelCase` (`use...`) | `useLibraryData.ts`, `useBookFilters.ts` |
| **Zustand Stores (`src/stores/`)** | `<domain>Store.ts` | `camelCase` (`use...Store`) | `authStore.ts`, `uiStore.ts` |
| **Web Workers (`src/workers/`)** | `<domain>.worker.ts` | Message handler | `umap.worker.ts`, `duplicateDetection.worker.ts` |
| **Schemas, Utilities & Routers** | `camelCase.ts` | `camelCase` / `PascalCase` | `libraryApi.ts`, `date.ts`, `securityGateway.ts` |
| **Catalog Source Providers** | `<Vendor>Provider.ts` | `PascalCase` class | `OpenLibraryProvider.ts`, `GoogleBooksProvider.ts` |
| **Service Orchestrators & Governors** | `camelCase.ts` | `PascalCase` class + `camelCase` singleton | `catalogOrchestrator.ts`, `globalProviderGovernor.ts` |

---

## 3. Module Resolution & Barrel Rules (No Sibling Shims)

1. **Single Canonical Entry Point per Module & Provider Barrel Encapsulation:**
   - When a domain service, UI stage suite, math engine, or type module grows into a multi-file directory (e.g., `src/types/`, `src/components/book/hero-styles/`, `src/lib/clustering/`, `src/lib/readingStatusCache/`, `src/server/services/book/`, `src/server/services/library/`, `src/server/services/readingTracker/`, `src/server/services/enrichmentJobCoordinator/`, `src/server/services/gemini/`, `src/server/services/catalog/`, `src/server/services/metadata/`, `src/server/services/legacyQuarantine/`), expose its public surface via `index.ts` inside that directory and keep individual implementation modules focused (<1,000 LOC).
   - **Never** create a redundant 1-line sibling re-export file (such as `src/types.ts` next to `src/types/index.ts`, `libraryHeroStyles.tsx` next to `hero-styles/index.ts`, or `bookService.ts` next to `book/index.ts`). Every module must have exactly one import path.
   - External server callers must import metadata and catalog providers through `src/server/services/metadata` or `src/server/services/catalog` (deep imports into `providers/*` outside those packages are blocked by `eslint.config.cjs`).
2. **Typed Plugin Registries (Open-Closed Extensibility):**
   - **Metadata Enrichment**: Declared in `src/constants/enrichmentDescriptors.ts` (`ENRICHMENT_DESCRIPTORS`) and executed via `MetadataPlugin<Output>` registrations in `MetadataRegistry` (`src/server/services/metadata/`).
   - **Catalog Sources**: Declared via `CatalogSourceProvider` implementations registered in `src/server/services/catalog/providerManifest.ts` (`createDefaultCatalogProviders()`), driving wave scheduling and structured-series authority in `CatalogOrchestrator`.
   - **Interactive Visualizers**: Declared in `src/constants/visualizerDescriptors.ts` (`VISUALIZER_DESCRIPTORS`) with per-visualizer progressive unlock readiness (`computeReadiness`).
   - See [`CONTRIBUTING.md`](../../CONTRIBUTING.md) for step-by-step plugin recipes.
3. **1-to-1 tRPC Router Mapping (10 Routers):**
   - Every top-level namespace on `appRouter` in `src/server/trpc/routers/_app.ts` must live in its own dedicated file inside `src/server/trpc/routers/`:
     - `auth` → `auth.ts`
     - `user` → `user.ts`
     - `library` → `libraryApi.ts`
     - `book` → `bookApi.ts`
     - `readingTracker` → `readingTracker.ts`
     - `enrichment` → `enrichmentApi.ts`
     - `metadata` → `metadata.ts`
     - `gemini` → `gemini.ts`
     - `staging` → `stagingApi.ts`
     - `oauth` → `oauthApi.ts`
4. **Strict Client/Server & Feature/Diagnostics Boundaries (Enforced in `eslint.config.cjs`):**
   - Files under `src/server/` and `firebase-admin` may never be imported by browser components, hooks, or stores (except `import type {AppRouter}` in `src/lib/trpc.ts`). Shared DTOs (such as `src/types/readingTracker.ts`) must reside in `src/types/` or `src/schemas/`.
   - Feature modules (`src/pages/**`, `src/components/**`, and general `src/hooks/**`) may never import `src/debug/**` or `src/lib/diagnosticsSink.ts`; diagnostics are wired exclusively at the 4 cross-cutting architectural choke points.
   - Browser and server code must never import `firebase/firestore` or `@firebase/firestore`. Client-side mutation wrappers (`storage.ts`, `bookActions.ts`, `readingStatusCache/`) live in `src/lib/` and delegate 100% of persistence to `trpc`.

---

## 4. Google TypeScript Style Guide Compliance

The repository adheres to the official [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html) and enforces compliance automatically via `gts` (`eslint.config.cjs`, `tsconfig.json`, and `.prettierrc.cjs`).

### Core Enforced Rules
1. **Named Exports Only (`no-default-export` in `src/`):**
   - Always use named exports (`export function ...`, `export const ...`, `export interface ...`). Default exports (`export default`) are banned across `src/` so every symbol retains a single canonical identifier across imports, refactoring tools, and search.
   - When code-splitting route views with `React.lazy`, resolve the named export explicitly:
     ```ts
     const Dashboard = lazy(() =>
       import('./pages/Dashboard').then(m => ({default: m.Dashboard})),
     );
     ```
2. **Named `function` Declarations Over Top-Level Arrow Functions & `React.FC`:**
   - Declare React components and top-level helper functions using standard `function` declarations (`export function BookCard(props: BookCardProps)`), or named function expressions inside higher-order wrappers (`export const BookCard = React.memo(function BookCard(props: BookCardProps) { ... })`).
   - Do not use `React.FC` or `FunctionComponent` type annotations.
3. **`interface` Over `type` for Object Shapes & `T[]` Array Syntax:**
   - Declare object shapes with `interface` rather than `type` aliases (`@typescript-eslint/consistent-type-definitions: ['error', 'interface']`). Reserve `type` for unions, intersections, and mapped types.
   - Use `T[]` or `readonly T[]` for simple array types and `Array<...>` for complex union/function types (`@typescript-eslint/array-type: ['error', {default: 'array-simple'}]`).
4. **No Redundant `public` Modifiers:**
   - Class properties, methods, and constructors are public by default in TypeScript. Never add the explicit `public` keyword (`@typescript-eslint/explicit-member-accessibility: ['error', {accessibility: 'no-public'}]`). Use `readonly` directly on constructor parameter properties (`constructor(readonly id: string)`), and use `private` or `protected` for non-public members.
5. **Whole-Word CamelCase for Acronyms & No Hungarian Prefixes (§ 7.2):**
   - Treat acronyms and initialisms of 3+ letters as whole words in both `PascalCase` and `camelCase` identifiers and filenames: write `CsvImportTab`, `ScanIsbnTab`, `DebugConsoleHud`, `handleExportToCsv`, and `isbn` rather than `CSVImportTab`, `ScanISBNTab`, `DebugConsoleHUD`, `handleExportToCSV`, or `ISBN`.
   - Never prefix interfaces with Hungarian `I` (`MetadataPlugin`, `CatalogSourceProvider`, `GlobalConcurrencyGovernor` — never `IMetadataPlugin`) and never prefix multi-letter generic type parameters with Hungarian `T` (`MetadataPlugin<Output>`, `SchemaValidationResult<Payload>`, or single-letter `<T>` — never `<TOutput>`). Both rules are enforced via `@typescript-eslint/naming-convention`.
6. **Mandatory Braces on All Control Flow (`curly`):**
   - Every `if`, `else`, `for`, `while`, and `do` statement must use curly braces (`{ ... }`), even when the body is a single statement (`curly: ['error', 'all']`).
7. **Zero `any`, Zero Production `!` Assertions, Split Environment `tsconfig`s & Strict Type-Checked Linting:**
   - `tsconfig.json` is paired with three environment-scoped configs enforced by `npm run compile`: `tsconfig.app.json` (browser application; excludes Node-only build helpers `src/lib/swBuildVersion.ts`, `src/lib/buildPostProcess.ts`, and `src/lib/resolveBuildInfo.ts`), `tsconfig.server.json` (`@types/node` only, no `DOM`; includes `server.ts`, `vite.config.ts`, `src/server/**`, and those three build helpers), and `tsconfig.worker.json` (`WebWorker` only, no `DOM` or `@types/node`). *(Maintainer note: `tsconfig.app.json` transitively sees `@types/node` solely through `src/lib/trpc.ts`'s type-only `import type {AppRouter}` from `src/server/trpc/routers/_app`; server and worker tsconfigs enforce strict environment isolation.)*
   - All configs enforce `"strict": true`, `"noUnusedLocals": true`, `"noUnusedParameters": true`, `"noImplicitReturns": true`, `"noFallthroughCasesInSwitch": true`, `"noImplicitOverride": true`, and `"useUnknownInCatchVariables": true` across all source and co-located test files. *(Beyond-`strict` flags `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` are intentionally omitted for `gts` / React 19 ergonomics.)*
   - `eslint.config.cjs` enforces `@typescript-eslint/no-explicit-any: 'error'` together with full type-checked `no-unsafe-*` rules (`no-unsafe-assignment`, `no-unsafe-member-access`, `no-unsafe-call`, `no-unsafe-return`, `no-unsafe-argument`), `no-unnecessary-type-assertion`, `await-thenable`, `no-misused-promises`, `only-throw-error`, and `prefer-promise-reject-errors` across 100% of the repository (including `*.test.ts` and `*.test.tsx`), plus `@typescript-eslint/no-non-null-assertion: 'error'` across all non-test production files (`src/**` and root `*.ts`, excluding `*.test.*`, `src/server/testing/**`, and `src/setupTests.ts`). Prefer `unknown` with runtime narrowing or Zod schemas, `Partial<T>`, `Parameters<typeof fn>`, and typed `vi.fn<Signature>()` helpers over `any`, `!`, or redundant assertions.
   - Lint and compiler suppressions (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`) are prohibited (`@typescript-eslint/ban-ts-comment: 'error'`).

### Intentional React, Vite & Playwright Framework Exceptions
- **`PascalCase.tsx` Component Filenames:** While Google's general TypeScript guide uses `snake_case` or `camelCase` filenames, **book(ish)** follows the idiomatic React convention of `PascalCase.tsx` for React views/components and `camelCase.ts` for hooks/utilities (as defined in Section 2).
- **Root Tooling Configs (`vite.config.ts`, `playwright.config.ts`):** Vite and Playwright configuration loaders expect default exports in their root config files; therefore, the ban on `ExportDefaultDeclaration` excludes those root config files while remaining strictly enforced across `src/**/*` and `e2e/**/*`.

---

## 5. Test Co-Location & 1-to-1 Coverage Standard

1. **100% Co-Located Tests (`*.test.ts` / `*.test.tsx`):**
   - Every unit, integration, schema, worker, store, and security test file must sit in the **exact same directory** as the source file it tests and share its base filename:
     - `src/schemas/common.ts` → `src/schemas/common.test.ts`
     - `src/server/middleware/securityGateway.ts` → `src/server/middleware/securityGateway.test.ts`
     - `src/server/services/book/bookPartitioner.ts` → `src/server/services/book/bookPartitioner.test.ts`
     - `src/server/trpc/routers/bookApi.ts` → `src/server/trpc/routers/bookApi.test.ts`
     - `src/workers/umap.worker.ts` → `src/workers/umap.worker.test.ts`
2. **No Isolated `__tests__/` Subdirectories:**
   - Do not create `__tests__/` folders anywhere in `src/`. Keeping tests adjacent to implementation files ensures immediate visibility of test coverage and shallow relative imports.
3. **1-to-1 Router, Service, Math Engine, Worker & Store Invariant:**
   - **Routers**: Every domain router in `src/server/trpc/routers/` (`auth.ts`, `user.ts`, `libraryApi.ts`, `bookApi.ts`, `readingTracker.ts`, `enrichmentApi.ts`, `metadata.ts`, `gemini.ts`, `stagingApi.ts`, `oauthApi.ts`) must have a dedicated co-located `*.test.ts` file exercising its procedures via `createCaller`.
   - **Backend Services & Auth**: Every core server service (`book`, `library`, `catalog`, `gemini`, `metadata`, `scheduler`, `telemetry`, `legacyQuarantine`, `enrichmentService`, `enrichmentJobCoordinator`, `userService`, `geolocation`) and auth module (`tokenVerifier`, `allowlistService`, `waitlistService`, `permissions`, `procedures`, `context`) must maintain a co-located unit test suite (executed in Vitest's fast `node` project pool without `jsdom` overhead).
   - **Pure Mathematical & Spatial Engines**: All clustering, geometry, chronological, and spatial modules (`clustering/`, `timelineMath.ts`, `worldMapMath.ts`, `duplicateDetection.ts`, `isbn.ts`, `date.ts`) and Web Workers (`umap.worker.ts`, `duplicateDetection.worker.ts`) must have deterministic unit test suites.
   - **Client RBAC, Gateway Helpers & Zustand Stores**: All client permission/gateway utilities (`permissions.ts`, `storage.ts`, `bookActions.ts`, `readingStatusCache/`, `idbQueryShardPersister.ts`, `tablistA11y.ts`) and Zustand stores/helpers (`authStore.ts`, `appStore.ts`, `uiStore.ts`, `entityCacheStore.ts`, `entityCacheHelpers.ts`, `coverTransitionStore.ts`) must have co-located unit suites.

---

## 6. Minimum Test Coverage & Verification Invariants

Every pull request or feature addition must satisfy three verification pillars before completion:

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
   - End-to-end journeys (Auth Emulator sign-in, shelf CRUD, non-admin editor Shelf Care, explicit banner click → SSE → `syncChanges`, staging + OAuth PKCE `S256`, offline SW reload + `POST /share-target`, strict nonce CSP validation, and `@axe-core/playwright` light/dark WCAG audits) execute in both **Chromium** and **WebKit** against the production build (`dist/` + `build/server.cjs`) and local Firebase Auth + Firestore Emulators via `npm run test:e2e`.
6. **Automated Bundle, Pre-Compression, Offline Manifest & Firestore Read Budgets (`scripts/check-bundle-budgets.mjs`, `firestoreReadBudgets.test.ts`):**
   - Every build runs `src/lib/buildPostProcess.ts` to emit `dist/offline-chunks.json` and Brotli q11 (`.br`) + Gzip 9 (`.gz`) companions. `npm run budget:check` (enforced in CI `verify`) asserts `dist/index.html <= 8.0 KB` raw, root entry JS+CSS excl. Firebase `<= 235 KB gz` (`index-*.js <= 60 KB gz`, `index-*.css <= 35 KB gz`), lazy route chunks `<= 300 KB gz`, valid `dist/offline-chunks.json` with zero forbidden ZXing/Admin/sourcemap chunks, and complete `.br`/`.gz` companions.
   - `src/server/services/book/firestoreReadBudgets.test.ts` enforces Firestore RPC/query ceilings (`book.get <= 2` RPCs / `0` queries, `book.syncChanges <= 3` queries, `BOOK_LIST_PROJECTION_FIELDS` projection hygiene).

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


