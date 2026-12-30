# AGENTS.md — book(ish) Coding Agent & Contributor Guide

**Package name:** `bookish` · **Brand:** *book(ish)* · **Stack:** React 19 · TypeScript 5.9 · Vite 8 · Tailwind CSS v4 · Express 5 · tRPC v11 · Zod v4 · `@modelcontextprotocol/sdk` (server-only) · `firebase-admin` v14 · Vitest 5 · Playwright

This file is the concise quick-reference for AI coding agents and human contributors. For full specifications, see [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`docs/evergreen/README.md`](./docs/evergreen/README.md).

---

## 1. Non-Negotiable Architecture Boundaries

1. **Zero Client Firestore SDK:** Browser bundles must never import `firebase/firestore` or `@firebase/firestore`. All data flows through the tRPC v11 gateway (`src/server/trpc/routers/index.ts`) backed by `firebase-admin/firestore`. Keep `firestore.rules` permanently sealed (`allow read, write: if false;`).
2. **Strict 4-Project TypeScript Isolation:** `tsconfig.app.json` (browser DOM), `tsconfig.server.json` (Node server + `scripts/build/`), `tsconfig.worker.json` (WebWorker), and `tsconfig.json` (root). Browser code must never import from `src/server/**` (except `import type {AppRouter}` in `src/lib/trpc.ts`), `firebase-admin`, or `@modelcontextprotocol/sdk`. `src/constants/**` must remain isomorphic with zero React/UI imports.
3. **100% Typed Firestore Converters:** Every Firestore read and write across all 19 schemas in `STORED_DOCUMENT_SCHEMAS` (`src/schemas/schemaCompliance.ts`) must pass through a typed `*Converter` (`validateFirestoreReadPayload` / `validateFirestoreWritePayload`). Never cast raw `.data() as ...`.
4. **Banner-First Read-Only Mounts:** Views (`BookDetailsView`, `TimelineView`, `WorldMapView`, `ConstellationView`, `LibraryOverview`, `ShelfCareView`) must never auto-fire enrichment mutations on mount. Render an `<InlineNoticeBanner>` and start jobs only on explicit user action.
5. **Zero-Cost Diagnostics:** Feature pages, components, and hooks must never import `src/debug/**` or `src/lib/diagnosticsSink.ts`. Diagnostics flow exclusively through the 4 architectural choke points.
6. **Server Structured Logging:** Never call `console.*` in `server.ts` or `src/server/**` (enforced by ESLint `no-console: 'error'`). Always use Pino `serverLogger` (`src/server/logging/logger.ts`).
7. **6-Layer Metadata Enrichment DAG:** All enrichment flows through `GLOBAL_ENRICHMENT_DAG` (`src/server/services/metadata/enrichmentDag.ts`), `AbstractEnrichmentProvider<Value>` (declared `maxBatchSize`, per-book Zod quarantine), process-global `upstreamThrottlers` (`src/server/services/scheduler/`), `EnrichmentOrchestrator`, `EnrichmentJobCoordinator` (lease-bounded per-book `lockedBookIds`), `enrichmentLiveStore` (`O(1)` per-book selectors over 1 ref-counted SSE stream), and shared `src/components/enrichment/` components (`<EnrichmentStatusCard />`, `<BookEnrichmentIndicator />`). Never re-introduce legacy enrichment modules or ad-hoc progress bars (enforced by `codebaseConventions.test.ts`).
8. **Local Dev vs. Production Cloud Run Separation:** Local live-reload (`ENABLE_LIVE_RELOAD=1` via `scripts/dev-live-server.mjs`) must remain strictly gated off whenever `NODE_ENV=production` or `K_SERVICE` is set (`src/server/config/env.ts`). Never assume local dev behavior guarantees Cloud Run parity (`linux/amd64`, `1 vCPU / 1 GiB`, Cloud Tasks + `--cpu-throttling`, `max-instances=2`, `RATE_LIMIT_STORE=firestore`, strict nonce CSP, real `/sw.js`); verify production builds, E2E, and emulator/Cloud Tasks tests before shipping.
9. **Shared Agent Knowledge Base & Stateless Remote MCP (`src/server/services/agent-knowledge/` & `src/server/mcp/`):** Both the read-only AIP REST v1 endpoints (`/api/v1/users/me/*`, `/api/v1/libraries/:id/books*`) and the stateless Streamable HTTP Remote MCP Server (`POST /mcp`, 7 read-only tools + 3 `bookish://me/*` resources) must delegate 100% to `AgentKnowledgeService` and authenticate strictly via OAuth 2.1 Bearer tokens (`libraries:read`, `reading:read`; never Firebase ID tokens, and never exposing viewer-only libraries, collaborator PII, embeddings, or UMAP coordinates).

---

## 2. Google TypeScript Style Guide & Repo Conventions

Enforced automatically by `eslint.config.cjs` (`--max-warnings=0`) and `src/server/testing/codebaseConventions.test.ts`:

- **Pure Relative Imports (Zero `@/*` Aliases):** Always use `./` and `../` paths (Google TS § 3.4.1). Always use `node:*` specifiers for Node built-ins (`node:fs`, `node:path`). Keep all `import` statements in one contiguous block at the top of each file, using inline `type` imports (`import {type Foo, bar}`).
- **Named Exports & Explicit Barrels:** Never use `export default` in `src/` or `e2e/` (only root `vite.config.ts` and `playwright.config.ts`). Never use `export *` — always re-export explicit named/type symbols in package `index.ts` barrels, and never deep-import internal files of a barrel package from outside.
- **Functions Over Static Classes & Top-Level Arrows:** Use named `export function` declarations for top-level helpers and React components (no top-level arrow functions, no `React.FC`, no static-only container classes). Exported non-UI functions in `src/server/`, `src/lib/`, `src/schemas/`, and `src/constants/` require explicit parameter and return types.
- **Types & Syntax:** Use `interface` for object shapes, `T[]` / `readonly T[]` for simple arrays, `Record<K, V>` for index signatures, non-Hungarian multi-letter generic type parameters (`<Value>`, not `<TValue>`), mandatory `{ ... }` braces (`curly`), `default:` in every `switch`, `//` for non-JSDoc comments (zero non-JSX `/* */`), `Boolean(x)` over `!!x`, and zero `any`, `@ts-*`, `eslint-disable`, `const enum`, `export let`, or production `!` non-null assertions.
- **Directory & File Naming:**
  - All directories under `src/` are `kebab-case` (`reading-room/`, `shelf-care/`, `reading-status-cache/`, `enrichment-job-coordinator/`, `reading-tracker/`).
  - Top-level route views in `src/pages/` end in `*View.tsx` (`ReadingRoomView.tsx`, `ShelfCareView.tsx`).
  - Overlays and dialogs use `*Dialog.tsx` — never `*Modal*`.
  - UI primitives in `src/components/ui/` are `kebab-case.tsx` and use React 19 `export function` accepting `ref` directly (never `React.forwardRef` or `React.ElementRef`).
  - `src/hooks/` contains strictly `use*.ts(x)` hooks. Browser lifecycle listeners live in `src/lib/` (no standalone client services directory).
  - tRPC routers in `src/server/trpc/routers/` follow Google AIP plural resource naming and map 1-to-1 to `appRouter` keys (`16` plural routers, `67` procedures: `<key>.ts`, `export const <key>Router`, `<key>.test.ts`) with zero `*Api` or AI-vendor (`gemini`) suffixes.
- **Design Tokens & Boot Globals:**
  - Display headings use `--font-display` / `font-display` (`Plus Jakarta Sans`) — never `--font-serif` / `font-serif` and never introduce serif fonts (except `Playfair Display` italic strictly on `--font-brand`).
  - Never use raw Tailwind palette classes (`bg-red-500`) or hardcoded `#hex` colors in non-illustration `.tsx` files; use semantic tokens from `src/theme.css` and `src/lib/archivalPalette.ts`.
  - Internal browser boot globals follow `window.__BOOKISH_*__` (`__BOOKISH_BOOT_START__`, `__BOOKISH_BOOTED__`, `__BOOKISH_EARLY_ERRORS__`, `__BOOKISH_HARD_RESET__`, `__BOOKISH_REPORT_LOG__`, `__BOOKISH_PUBLIC_CONFIG__`, `__BOOKISH_BUILD_INFO__`).

---

## 3. Canonical Domain Glossary

Use these canonical terms consistently across routes, filenames, routers, schemas, and copy (retiring legacy terms like `SpruceUp`, `nanobanana`, `uiStore`, and `metadata` router):

| User-Facing Concept | Route | Page & Folder | tRPC Router | Server Service Package | Schema File |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Reading Room** | `/` | `src/pages/ReadingRoomView.tsx` · `src/pages/reading-room/` | `readingStates`, `recommendations`, `books` (`libraryId: '-'`) | `src/server/services/reading-tracker/` · `src/server/services/recommendations/` | `src/schemas/readingState.ts` · `src/schemas/recommendation.ts` |
| **Library / Shelf** | `/library/:id` | `src/pages/LibraryView.tsx` · `src/pages/library/` | `libraries`, `collaborators` | `src/server/services/library/` | `src/schemas/library.ts` |
| **Book Details & Reviews** | `/library/:libraryId/book/:bookId` | `src/pages/BookDetailsView.tsx` · `src/pages/book-details/` | `books`, `reviews` *(+ `POST /api/internal/books:streamInsights`)* | `src/server/services/book/` | `src/schemas/book.ts` |
| **Shelf Care** | `/library/:id/shelf-care` *(legacy redirect from `spruce-up`)* | `src/pages/ShelfCareView.tsx` · `src/pages/shelf-care/` | `enrichmentJobs`, `duplicateClusters`, `libraries` | `src/server/services/deduplication/` · `src/server/services/library/libraryShelfCareService.ts` · `src/server/services/enrichment-job-coordinator/` · `src/server/services/metadata/` | `src/schemas/enrichmentJob.ts` · `src/schemas/deduplication.ts` |
| **External Catalog & Imports** | — | `src/components/import/` | `catalog` | `src/server/services/catalog/` · `src/server/services/gemini/` | `src/schemas/book.ts` |
| **Staging Queue** | `/library/:id/staging` | `src/pages/StagingView.tsx` · `src/pages/staging/` | `stagedBooks` | `src/server/services/staging/` | `src/schemas/staging.ts` |
| **Literary World Map** | `/library/:id/map`, `/reading/map` | `src/pages/WorldMapView.tsx` · `src/pages/world-map/` | — | `src/server/services/geolocation.ts` | `src/schemas/geolocation.ts` |
| **Historical Timeline** | `/library/:id/timeline`, `/reading/timeline` | `src/pages/TimelineView.tsx` · `src/pages/timeline/` | — | — | `src/schemas/book.ts` |
| **Thematic Constellations** | `/library/:id/constellation`, `/reading/constellation` | `src/pages/ConstellationView.tsx` · `src/pages/constellation/` | `constellations` | `src/server/services/book/constellationTopologyService.ts` | `src/schemas/constellation.ts` |
| **Unread Triage** | `/library/:id/swipe` | `src/pages/ReadSwipeView.tsx` · `src/pages/read-swipe/` | `readingStates`, `books` | `src/server/services/book/` | `src/schemas/readingState.ts` · `src/schemas/book.ts` |
| **Developer Portal / OAuth** | `/developers`, `/oauth/authorize` | `src/pages/DevelopersView.tsx` · `src/pages/OauthAuthorizeView.tsx` · `src/components/account/ConnectedAppsSection.tsx` | `oauthClients` *(+ `/api/oauth/*`, `/api/v1/*` AIP REST)* | `src/server/services/oauth/` | `src/schemas/oauth.ts` · `src/schemas/aip.ts` |
| **Agent Knowledge Base & Remote MCP** | `POST /mcp`, `/api/v1/users/me/*`, `/api/v1/libraries/:id/books*` | `src/pages/DevelopersView.tsx` · `src/pages/developers/ApiSchemaAndExamplesSection.tsx` | — *(OAuth 2.1 `libraries:read` / `reading:read`)* | `src/server/services/agent-knowledge/` · `src/server/mcp/` | `src/schemas/agentKnowledge.ts` · `src/schemas/oauth.ts` |
| **Admin Dashboard & Telemetry** | `/admin` | `src/pages/AdminView.tsx` | `allowlist`, `waitlist`, `oauthClients`, `diagnostics` | `src/server/auth/` · `src/server/services/telemetry/` | `src/schemas/waitlist.ts` · `src/schemas/oauth.ts` |
| **Current User Session** | — | `src/hooks/useAppPermissions.ts` | `users` (`getMe`, `updateMe`) | `src/server/services/userService.ts` · `src/server/services/userBootstrapCache.ts` | `src/schemas/user.ts` |
| **Curator Lens Enhancer** | *(Book Cover Studio)* | `src/lib/coverEnhancer.ts` | — | — | — |
| **Book Multi-Selection Store** | — | `src/stores/bookSelectionStore.ts` | — | — | — |
| **Waitlist / Login** | `/login` *(+ access gate)* | `src/pages/LoginView.tsx` · `src/pages/WaitlistView.tsx` | `waitlist`, `users` | `src/server/auth/` | `src/schemas/waitlist.ts` |

---

## 4. Verification Gates (Zero Errors, Zero Warnings)

Run these checks before committing or opening a PR:

```bash
npm run compile                                   # All 4 isolated tsconfigs
npm run lint                                      # ESLint (--max-warnings=0 across ts/tsx/js/jsx/mjs/cjs)
npm test                                          # Vitest (includes codebaseConventions.test.ts & schema.test.ts)
npm run build && npm run budget:check             # Vite 8 + esbuild (build/server.cjs) + bundle budgets
npm run test:emulator                             # Real Firestore Emulator contract tests (requires Java 21)
npm run test:e2e                                  # Chromium + WebKit Playwright E2E + axe-core WCAG 2.1 AA
npm run security:scan && npm run security:scan:dist && npm run deps:audit
```

Keep Evergreen docs synchronized whenever paths, schemas, routers, or conventions change — `src/server/testing/codebaseConventions.test.ts` automatically fails CI if any documented repo path goes stale.
