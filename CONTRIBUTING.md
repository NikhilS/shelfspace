# Contributing to book(ish)

Welcome to **book(ish)**! This guide helps engineers ramp up quickly, understand our architectural boundaries and Google TypeScript Style Guide (`gts`) conventions, and add new capabilities through our typed plugin registries without touching core orchestrators.

For deep dives into design tokens, state management, database schemas, and gateway security, read [`docs/evergreen/README.md`](./docs/evergreen/README.md) and its linked domain guides (or [`AGENTS.md`](./AGENTS.md) for a concise coding-agent cheat sheet and Canonical Domain Glossary).

---

## 1. Architecture at a Glance

```text
Browser SPA (React 19 + TanStack Query + Zustand)
        │  Firebase ID Token (Bearer JWT)
        ▼
Unified tRPC v11 Gateway (`server.ts` → `src/server/trpc/routers/index.ts`)
        │  Zod Input Validation + RBAC/ABAC Permission Guards
        ▼
Domain Services (`auth`, `user`, `book`, `library`, `deduplication`, `reading-tracker`, `staging`, `oauth`, `enrichment-job-coordinator`, `catalog`, `metadata`, `gemini`)
        │  Typed Firestore Converters (`fromFirestore` / `toFirestoreWrite`)
        ▼
Cloud Firestore via `firebase-admin/firestore` (`firestore.rules` permanently sealed: `if false`)
        │  Mode A Cloud Run (`build/server.cjs`, Cloud Tasks worker, runtime `window.__BOOKISH_PUBLIC_CONFIG__`)
        ▼
Dual-Target Deployment: Cloud Run (Production) + Mac Mini LaunchAgent / Tailscale (Local Validation)
```

### Non-Negotiable Architectural Boundaries (Enforced by ESLint, Split `tsconfig` & `codebaseConventions.test.ts`)
1. **Zero Client Firestore SDK**: Browser bundles never import `firebase/firestore` or `@firebase/firestore`, and `firestore.rules` remains `allow read, write: if false;`.
2. **Strict Client-Server-Worker Isolation**: Split `tsconfig.app.json` (browser app), `tsconfig.server.json` (`@types/node` only, no `DOM`, covering `server.ts`, `vite.config.ts`, `src/server/**`, and `scripts/build/**`), and `tsconfig.worker.json` (`WebWorker` only, no `DOM` or `@types/node`) catch cross-environment regressions. ESLint enforces that files outside `src/server/` (except `src/lib/trpc.ts` importing `type AppRouter`) never import from `src/server/**` or `firebase-admin`, and `src/constants/**` never imports React or UI modules. Shared contracts live in `src/types/`, `src/schemas/`, and `src/constants/`.
3. **Explicit Single-Barrel Package Encapsulation (Zero `export *`, Zero Deep Imports)**: Multi-file packages (`src/types/`, `src/components/enrichment/`, `src/lib/clustering/`, `src/lib/reading-status-cache/`, `src/server/auth/`, `src/server/services/book/`, `src/server/services/library/`, `src/server/services/deduplication/`, `src/server/services/reading-tracker/`, `src/server/services/recommendations/`, `src/server/services/enrichment-job-coordinator/`, `src/server/services/catalog/`, `src/server/services/metadata/`, `src/server/services/gemini/`, `src/server/services/oauth/`, `src/server/services/scheduler/`, `src/server/services/staging/`) expose a single explicit `index.ts` barrel (`ExportAllDeclaration` banned). Never create sibling re-export shims, and never deep-import internal files from outside a barrel package.
4. **100% Firestore Converter & Zod Compliance**: Every read and write across all 20 registered domain schemas (`users`, `readingStates`, `libraries`, `books`, `bookDetails`, `stagedBooks`, `reviews`, `allowedDuplicates`, `deduplicationReport`, `jobs`, `tombstones`, `allowlist`, `waitlist`, `geolocationCache`, `oauthClients`, `oauthAuthCodes`, `oauthTokens`, `constellationTopology`, `recommendationsCache`, `pickOfTheDayCache`, plus `/rateLimits` distributed counters) passes through a typed `*Converter` and `validateFirestoreReadPayload` / `validateFirestoreWritePayload`.
5. **Banner-First Read-Only Mounts & Explicit Enrichment**: Route mounts (`BookDetailsView`, `TimelineView`, `WorldMapView`, `ConstellationView`, `LibraryOverview`, `ShelfCareView`) must never auto-fire enrichment mutations on view load. Missing metadata surfaces an action banner that requires explicit user confirmation before launching durable background enrichment jobs.
6. **Structured Server Logging (`serverLogger`)**: Raw `console.*` calls are forbidden across `server.ts` and `src/server/**` (`no-console: 'error'`); use Pino `serverLogger` (`src/server/logging/logger.ts`).

---

## 2. Pre-PR Quality Gate

Before opening or merging any change, these checks must pass with **zero errors**:

```bash
# 1. Split TypeScript compiler verification (app DOM, server Node, worker WebWorker, root)
npm run compile

# 2. Google TypeScript Style Guide (gts) + Architectural Boundary ESLint check
npm run lint

# 3. Co-located unit, router, schema-compliance, a11y, and worker test suites
npm test

# 4. Real Firestore Emulator contract & index verification (requires Java 21)
npm run test:emulator

# 5. Production build, bundle/HTML/pre-compression/offline-manifest budget gate & Chromium + WebKit Playwright E2E
npm run build && npm run budget:check && npm run test:e2e

# 6. Zero-dependency secret & client-bundle leak scan
npm run security:scan && npm run security:scan:dist
```

### Secret & Credential Hygiene
- **Never commit** `.env*` (other than `.env.example`), `.antigravity/`, `.aistudio/`, private keys (`*.pem`, `*.key`), or service-account JSON credentials.
- **Server-only keys** (`GEMINI_API_KEY`, `BOOKS_API_KEY`, `HARDCOVER_API_KEY`, `PRH_API_KEY`, `GOOGLE_MAPS_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_KEY`) must never be prefixed with `VITE_` or referenced in browser code or `vite.config.ts` `define` (enforced by ESLint, unit tests, and `npm run security:scan:dist`).
- **Git hooks (`pre-commit` & `pre-push`):** Run `npm run hooks:install` once in any git checkout (also runs automatically on `npm install`) to activate `.githooks/`:
  - `.githooks/pre-commit`: fast staged-file secret scan (`scripts/secret-scan.mjs --staged` + `gitleaks protect --staged`).
  - `.githooks/pre-push`: runs `npm run security:scan`, `npm run compile`, `npm run lint`, and `npx vitest run` automatically before every `git push` (skips remote branch deletions).
- **GitHub `main` ruleset:** Enforces all 5 GitHub Actions checks (`verify`, `firestore-emulator`, `docker-smoke`, `playwright-e2e`, and `Secret Scan (Gitleaks + Repo + Client Bundle)`) before PRs merge, with auto-merge enabled and Repository Admin bypass available when needed.
- **Client-public keys** (e.g. Firebase Web `apiKey` in `firebase-applet-config.json`) must remain restricted in Google Cloud Console by HTTP referrer and API scope.

---

## 3. Google TypeScript Style Guide (`gts`) Conventions

We follow the [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html), enforced automatically by `eslint.config.cjs` (`--max-warnings=0`) and `src/server/testing/codebaseConventions.test.ts`:

- **Pure Relative Imports & `node:*` Specifiers (§ 3.4.1)**: Always use `./` and `../` for project-internal imports (zero `@/*` aliases) and explicit `node:*` specifiers for Node built-ins (`node:fs`, `node:path`). Keep all `import` declarations in one contiguous top block with inline type imports (`import {type Book, normalizeTitle}`).
- **No Hungarian Prefixes (`I` or `T`)**:
  - Never prefix interfaces with `I` (`MetadataPlugin`, `CatalogSourceProvider`, `VisualizerDescriptor` — **never** `IMetadataPlugin`).
  - Never prefix multi-letter generic type parameters with `T` (`MetadataPlugin<Output>`, `SchemaValidationResult<Payload>`, or single-letter `<T>` — **never** `<TOutput>` or `<TInput>`).
- **Named Exports Only & Explicit Barrels (§ 3.3.2–3.3.3)**: Never use `export default` in `src/` or `e2e/` (only root `vite.config.ts` and `playwright.config.ts`), and never use `export *`. Use `React.lazy(() => import('./pages/ReadingRoomView').then(m => ({default: m.ReadingRoomView})))` for route code-splitting.
- **Named `function` Declarations & Zero Static-Only Classes (§ 3.3.5, § 4.5.1)**: Use `export function BookCard(props: BookCardProps)` for top-level helpers and React components instead of top-level arrow functions, `React.FC`, or static-only container classes (`@typescript-eslint/no-extraneous-class: 'error'`). Exported non-UI functions in `src/server/`, `src/lib/`, `src/schemas/`, and `src/constants/` require explicit parameter and return types (`explicit-module-boundary-types`).
- **Whole-Word Acronym Casing & Universal `kebab-case` Directories (§ 7.2)**: Treat acronyms as normal words in `PascalCase` and `camelCase` (`IsbnLookup`, `CsvImportTab`, `normalizeIsbn`, `coverUrl`, `AppUiState`), use `kebab-case` for every directory under `src/`, end top-level pages in `*View.tsx`, name overlays `*Dialog.tsx` (zero `*Modal*`), and use React 19 `ref` props in `src/components/ui/` (zero `React.forwardRef` / `React.ElementRef`).
- **`interface` for Object Shapes, `Record<K, V>`, & `T[]` for Simple Arrays**: Use `interface` for object contracts, `type` for unions/intersections, `Record<K, V>` over `{[key: string]: V}`, `string[]` / `readonly string[]` for simple arrays, and `Array<A | B>` for complex element types.
- **No Redundant `public` Modifiers, Mandatory Braces, & `default:` in `switch`**: Omit `public` on class members, mark non-reassigned private fields `readonly`, wrap all `if` / `else` / `for` / `while` bodies in `{ ... }`, include `default:` in every `switch`, use `//` for non-JSDoc comments (zero non-JSX `/* */`), and avoid `const enum`, `export let`, and `new Array(...)`.
- **Strict Type-Checked Linting, Zero `any` & Zero Suppressions**: `tsconfig.json` (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitOverride`, `useUnknownInCatchVariables`) and `eslint.config.cjs` (`no-explicit-any`, `no-non-null-assertion` in production code, `no-unsafe-*`, `no-unnecessary-type-assertion`, `await-thenable`, `no-misused-promises`, `only-throw-error`, `prefer-promise-reject-errors`, `ban-ts-comment`) are enforced as errors across production and `*.test.ts(x)` files. Explicit or propagated `any`, `eslint-disable`, `@ts-ignore`, and `@ts-expect-error` are prohibited.

---

## 4. How to Extend the Platform (Plugin Recipes)

### Recipe A: Adding a Metadata Enrichment Plugin
Enrichments (such as Genre, Temporal, Geo, Synopsis, Author Bio, Cover Image, Series, or Embeddings) are driven by declarative descriptors, `AbstractEnrichmentProvider<Output>`, and `GLOBAL_ENRICHMENT_DAG` — **no per-field switch statements in `src/server/services/metadata/enrichmentOrchestrator.ts` or `ManualEnrichmentSection`**.

1. **Add the Key & Descriptor**:
   - Add the dimension to `CanonicalEnrichmentType` / `MetadataKey` in `src/types/metadata.ts` and status field (if persisted) in `src/schemas/book.ts` and `src/schemas/enrichmentJob.ts`.
   - Append an `EnrichmentDescriptor` entry to `ENRICHMENT_DESCRIPTORS` in `src/constants/enrichmentDescriptors.ts` (defining `key`, `statusKey`, `aliases`, `label`, `description`, `requiresAiPlan`, `isCatalogPrimary`, `stageIndex`, `dependsOn`, and `providerLabel`).
2. **Extend `AbstractEnrichmentProvider<Output>`**:
   - Create `src/server/services/metadata/providers/<Name>MetadataProvider.ts` extending `AbstractEnrichmentProvider<Output>` (`src/server/services/metadata/abstractEnrichmentProvider.ts`) with explicit `maxBatchSize`, `throttlers` (from `src/server/services/scheduler/`), `outputSchema`, `isSatisfied`, `applyToBook`, `toPersistencePatch`, and `enrichBatch`.
3. **Register in the Registry & DAG**:
   - Register the provider in `MetadataRegistry` (`src/server/services/metadata/registry.ts`), add its stage node and `dependsOn` prerequisites to `GLOBAL_ENRICHMENT_DAG` (`src/server/services/metadata/enrichmentDag.ts`), and export it explicitly from `src/server/services/metadata/index.ts`.
   - Add unit tests in `src/server/services/metadata/metadataProviders.test.ts` (or co-located `<Name>MetadataProvider.test.ts`).
   - Shelf Care's `ManualEnrichmentSection`, `<EnrichmentStatusCard />` (`src/components/enrichment/EnrichmentStatusCard.tsx`), `src/server/trpc/routers/enrichment.ts`, and `src/server/services/metadata/enrichmentOrchestrator.ts` will automatically pick up the new dimension!

### Recipe B: Adding an External Catalog Source Provider
Federated ISBN, title/author, and cover lookups are orchestrated by `CatalogOrchestrator` over `CatalogSourceProvider` plugins and exposed through `src/server/trpc/routers/catalog.ts`.

1. **Implement `CatalogSourceProvider`**:
   - Create `src/server/services/catalog/providers/<Vendor>Provider.ts` implementing `CatalogSourceProvider` from `src/server/services/catalog/types.ts`.
   - Configure a `ProviderQuotaScheduler` instance for rate-limiting and declare `authorityWeight` and `capabilities` (`isbnSearch`, `titleSearch`, `coverResolution`, `synopsis`, `series`, `genre`, `batchWave: 1 | 2`, `structuredSeries`).
2. **Register in the Manifest**:
   - Add the provider factory to `createDefaultCatalogProviders()` in `src/server/services/catalog/providerManifest.ts` and re-export explicitly from `src/server/services/catalog/index.ts`.
3. **Test**:
   - Add co-located tests (`<Vendor>Provider.test.ts`) covering normal hits, HTTP 429 backoff, and `AbortSignal` cancellation.

### Recipe C: Adding an Interactive Perspective Visualizer
Visualizers on the Reading Room and Library Overview strips (`Timeline`, `World Map`, `Constellation`, `Unread Triage`) are declared as pure data in `VISUALIZER_DESCRIPTORS` (`src/constants/visualizerDescriptors.ts`) with lazy component loaders in `VISUALIZER_COMPONENT_LOADERS` (`src/lib/routePreload.ts`).

1. **Build the Route View**:
   - Create `src/pages/<VisualizerName>View.tsx` wrapped in `<VisualizerWorkspaceLayout>` (`src/components/visualizer/VisualizerWorkspaceLayout.tsx`) for consistent header, inline filter rail, and viewport framing (keeping pure math/layout helpers and session hooks such as `usePanZoomCamera` in `src/pages/<visualizer-slug>/` with co-located `*.test.ts` suites and keeping each file well under 1,000 LOC).
   - Reuse shared UI primitives (`<SegmentedControl>`, `<InlineNoticeBanner>`, `<SearchInput>`, `<CompactBookRow>`, `<LazyMarkdown>`), use `m.*` components under `<LazyMotion strict>` with `src/lib/motion.ts` presets, and pull palette accents from `src/lib/archivalPalette.ts` / semantic CSS tokens (`--color-success`, `--color-warning`, `--color-rating`, `--color-atlas`).
2. **Register `VisualizerDescriptor` & Lazy Loader**:
   - Append a `VisualizerDescriptor` to `VISUALIZER_DESCRIPTORS` in `src/constants/visualizerDescriptors.ts` (pure data only — zero React/UI imports!) with `id`, `title`, `routeSuffix`, `libraryRoutePath`, optional `readingRoutePath`, `requiredPermission`, `iconName`, `scopes` (`['readingRoom', 'library']`), and `computeReadiness(books)` returning `{isReady, badgeLabel, subtitleText, chartedCount, minBooksRequired}`.
   - Add its lazy dynamic import loader to `VISUALIZER_COMPONENT_LOADERS` in `src/lib/routePreload.ts`.
   - `src/App.tsx` route registration, `src/lib/routePreload.ts` chunk preloading, `ExplorePerspectivesStrip`, and `ReadingOnboardingStudio` automatically wire up the new route, RBAC guard, readiness badge, and progressive unlock hint!
