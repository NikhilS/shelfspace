# API Architecture & Gateway Design

> **Document Status:** Authoritative API & Gateway Standard  
> **Target Path:** `docs/evergreen/03-API-AND-EXTERNAL-GATEWAY.md`

---

## 1. The Unified Google AIP tRPC & REST Gateway Architecture

To eliminate split-brain security rules and ad-hoc RPC sprawl, **book(ish)** models both its internal tRPC v11 surface (`16` plural resource routers, `67` procedures) and its external OAuth 2.1 + Public REST API (`/api/v1/*`, OpenAPI 3.1.0 `v2.0.0`) & stateless Remote MCP Server (`POST /mcp`) after **Google's API Improvement Proposals (`google.aip.dev`)**, complemented by a unified internal SSE/worker router (`src/server/routes/internalStreamRouter.ts`).

```
+------------------------------------------------------------------------------------+
|                                BOOK(ISH) WEB CLIENT                                |
|  [React 19 + TanStack Query + 4-Lane tRPC]    [fetch ReadableStream SSE]           |
+-----------------------+-----------------------------------+------------------------+
                        |                                   |
            tRPC HTTP   | (Bearer Firebase JWT)             | /api/internal/* (Bearer JWT)
                        v                                   v
+------------------------------------------------------------------------------------+
|                         NODE.JS / EXPRESS API GATEWAY (Port 3000)                  |
|                                                                                    |
|  1. Gateway Guards: Security Headers, Rate Limiting, Scoped Body Size Caps         |
|  2. Single-Path Auth Context: verifyIdToken (Firebase Admin ID Token JWT)          |
|  3. Permission Matrix: Platform Allowlist + Library Role (Owner/Editor/Viewer)     |
+-----------------------+-----------------------------------+------------------------+
                        |                                   |
                        v                                   v
+------------------------------------------------+  +--------------------------------+
|     16 Plural Resource tRPC Routers (67 Procs) |  | internalStreamRouter, Public   |
| - users (4)       - allowlist (3) - waitlist(4)|  | & Remote MCP (/mcp)            |
| - oauthClients(9) - diagnostics(1)             |  | - GET /api/internal/libraries/ |
| - libraries (8)   - collaborators (4)          |  |   :id/enrichmentJobs:stream    |
| - books (7)       - reviews (2)                |  | - GET /api/internal/libraries/ |
| - stagedBooks (5) - duplicateClusters (4)      |  |   :id/duplicateClusters:stream |
| - enrichmentJobs (4) - constellations (3)      |  | - POST .../duplicateClusters:  |
| - readingStates (3)  - recommendations (2)     |  |        batchResolveStream      |
| - catalog (4)                                  |  | - POST /api/internal/books:    |
|                                                |  |        streamInsights          |
|                                                |  | - POST /api/internal/          |
|                                                |  |        enrichmentJobs:runWorker|
|                                                |  | - POST /api/internal/clientLogs|
|                                                |  | - GET /api/media/cover (WebP)  |
|                                                |  | - /api/oauth/*, /api/v1/*, /mcp|
+-----------------------+------------------------+  +---------------+----------------+
                        |                                           |
                        +---------------------+---------------------+
                                              |
                                              v
+------------------------------------------------------------------------------------+
|                   CLOUD FIRESTORE & CLOUD STORAGE (Admin SDK Only)                 |
|  - Accessed exclusively by the Node.js server via firebase-admin                   |
|  - Client & direct SDK access sealed (firestore.rules & storage.rules: if false)   |
+------------------------------------------------------------------------------------+
```

### Google AIP Design Standards Applied

- **AIP-121 / AIP-122 (Resource-Oriented Naming):** All `16` tRPC routers are plural resource nouns (zero vendor-named `gemini` router); `/api/v1/*` resources return canonical `name` paths (`libraries/{id}`, `libraries/{libraryId}/stagedBooks/{id}`) and `displayName`.
- **AIP-131..136 & AIP-231..235 (Standard & Batch Methods):** Standard `get`, `list` (`{ <plural>: T[], nextPageToken? }`), `create`, `update` (`updateMask`), `upsert`, `delete` (`{ id, deleted: true }`), `purge`, and batch `batchGetDetails`, `batchCreate`, `batchUpdate`, `batchApprove`, `batchDelete`. Mutations (`books.update`, `libraries.update`, `libraries.create`, `libraries.renderHero`) return the updated canonical Resource directly.
- **AIP-156 / AIP-157 / AIP-158 / AIP-159 / AIP-203:**
  - Singleton `users.getMe` / `users.updateMe` folds auth permissions, profile, and `onboardingCompletedAt` into 1 boot query.
  - `readingStates.list({ status?, view?: 'DEFAULT' | 'WITH_REVIEWS' })` uses AIP-157 views to include reviews on demand for export.
  - `pageSize`, opaque base64url `pageToken` / `nextPageToken`, and opaque `syncToken` / `nextSyncToken` (`src/schemas/aip.ts` & zero-`zod` `src/lib/aipTokens.ts`) encapsulate Firestore cursors.
  - `libraryId: '-'` (**AIP-159**) powers cross-library reads on `books.list({ libraryId: '-', filter: { status: 'unread' } })` and `collaborators.list({ libraryId: '-' })`.
  - `bookEditableFieldsSchema` (**AIP-203**) strips server-derived `OUTPUT_ONLY` Firestore index fields (`primaryGenreLower`, `missingFlags`, `cleanIsbn`, `authorKey`, `dedupeKey`, `searchTokens`, `enrichmentStatus`, `readingStatus`, `readMarker`).
- **AIP-193 (Structured Error Envelopes):** `errorFormatter` in `src/server/auth/procedures.ts` attaches `data.aipStatus` (`INVALID_ARGUMENT`, `UNAUTHENTICATED`, `PERMISSION_DENIED`, `NOT_FOUND`, `RESOURCE_EXHAUSTED`, `UNAVAILABLE`, etc.) and `data.fieldViolations` to every `TRPCError`; `/api/v1/*` returns `{ error: { code, status, message, details } }` (while `/api/oauth/token` and `/api/oauth/revoke` strictly preserve RFC 6749 `{ error, error_description }`).

---

## 2. tRPC v11 Specification

### Procedure Hierarchy & Authorization Middleware
Every procedure must use the most restrictive builder applicable:

```typescript
// 1. Public Procedure (No credentials required)
publicProcedure.query(...)

// 2. Authenticated Procedure (Valid Firebase JWT required; used pre-allowlist for waitlist status/join)
authenticatedProcedure.query(...)

// 3. Protected Procedure (Valid Firebase JWT + verified allowlist membership required)
protectedProcedure.query(...)

// 4. AI Protected Procedure (Protected + requires caller to have an active AI Plan or Admin role)
aiProtectedProcedure.mutation(...)

// 5. Administrator Procedure (Caller must belong to the verified admin allowlist)
adminProcedure.mutation(...)

// 6. Library Procedure with Role Check (Validates caller has required role on the target library)
libraryProcedure('owner').mutation(...)  // Owner-only
libraryProcedure('editor').mutation(...) // Owner or Editor
libraryProcedure('viewer').query(...)    // Owner, Editor, or Viewer (Read-only)
```

### Procedure Conventions
1. **Always Validate with Zod:** Every query and mutation must declare an `input(zodSchema)` using hardened primitives (`safeIdSchema`, `safeUrlSchema`, `safeEmailSchema`) and strict object schemas.
2. **Request-Isolated Library Access & L1 Role Cache:** `libraryProcedure` captures resolved library metadata and caller roles via `AsyncLocalStorage` (`captureLibraryAccess`) backed by a bounded 60s L1 LRU+TTL cache (`libraryMetadataCache` singleton in `src/server/services/library/libraryMetadataCache.ts`) with write-through invalidation on collaborator/library mutations.
3. **Request-Scoped Batch Deduplication (`ctx.requestLoaders`) & Short-TTL Bootstrap Coalescing (`src/server/services/userBootstrapCache.ts`):** `SecurityContext` attaches lazy per-HTTP-request loaders (`getUserLibraries`, split overlay vs. snapshot `getUserReadingStatesMap`) so batched procedures (`libraries.list`, `readingStates.list`, `books.list` with `libraryId: '-'`) execute shared Firestore reads at most once per HTTP batch, backed by a bounded short-TTL `userBootstrapCache` with write-through invalidation.
4. **4-Lane Transport (`splitLink` + Compressed Bulk GET + Compressed BatchGet POST + Slow Stream) & Single-Layer Retries:** `src/lib/trpc.ts` routes calls across four isolated lanes (with `allowMethodOverride: true` enabled on `createExpressMiddleware` in `src/server/createApiApp.ts`):
   - **Fast Metadata Lane (`httpBatchLink`):** Lightweight `users`, `allowlist`, `waitlist`, `libraries` metadata, single-book reads (`books.get`), `reviews`, `stagedBooks`, `collaborators`, `oauthClients`, `diagnostics`, and mutations—gzip/brotli compressed and batched together.
   - **Bulk Compressed GET Lane (`httpLink`):** Larger catalog, sync, shelf, and topology reads (`books.list`, `books.sync`, `constellations.get`, `readingStates.list`) kept compressed without blocking fast metadata requests.
   - **BatchGet Compressed POST Lane (`httpLink({ methodOverride: 'POST' })`):** `books.batchGetDetails` executes as a genuine `.query()` over compressed HTTP `POST` so large `bookIds` payloads and 3072-d embedding responses stay Brotli/gzip compressed without hitting URL length ceilings or triggering mutation hooks.
   - **Slow AI/Catalog Lane (`httpBatchStreamLink`):** Long-running `catalog.*`, `enrichmentJobs.*`, `recommendations.list`, `constellations.generateThemes`, `duplicateClusters.*`, and `libraries.renderHero` calls streamed incrementally as uncompressed JSONL (`compression()` bypassed when `trpc-accept: application/jsonl` is present).
   - TanStack Query disables retries (`retry: false`), confining idempotent GET transport retries to `customFetch` and transient upstream retries to server `ProviderQuotaScheduler`.
5. **Standardized Error Bubbling (AIP-193):** Use `TRPCError` with semantic codes (automatically mapped to `data.aipStatus` + `data.fieldViolations` by `errorFormatter`):
   - `BAD_REQUEST` (`INVALID_ARGUMENT`): Failed input validation or malformed identifier/ISBN/token.
   - `UNAUTHORIZED` (`UNAUTHENTICATED`): Missing or expired Firebase ID Token (`Bearer <JWT>`).
   - `FORBIDDEN` (`PERMISSION_DENIED`): User authenticated, but lacks allowlist membership or required library role.
   - `NOT_FOUND` (`NOT_FOUND`): Target library or book does not exist.
   - `TOO_MANY_REQUESTS` (`RESOURCE_EXHAUSTED`): Rate limit exceeded.
   - `SERVICE_UNAVAILABLE` (`UNAVAILABLE`, `503`): Transient Firebase Auth or Firestore upstream outage (`AuthServiceUnavailableError` / `getAllowlistPermissions` outage) or server `SIGTERM` graceful drain—never downgraded to `401` or `403` so clients never falsely sign users out or misclassify outages as waitlist rejections.
6. **Strict Auth Surface Isolation (Firebase JWT vs. OAuth 2.1 Bearer), AIP v2.0 Public REST (`/api/v1/*`) & Stateless Remote MCP (`POST /mcp`):**
   - `/trpc` and `/api/internal/*` accept **only** Firebase ID Tokens (`authSource: 'firebase'`); OAuth 2.1 opaque bearer tokens (`authSource: 'oauth'`, scopes `libraries:read`, `reading:read`, `staging:read`, and `staging:write` where `staging:write` implies `staging:read`) are scoped strictly to `/api/v1/*` and `/mcp`, and rejected on `/trpc`.
   - Public PKCE-only Dynamic Client Registration (`POST /api/oauth/register`, RFC 7591, `token_endpoint_auth_method: "none"`, strictly read-only `libraries:read` / `reading:read`) and RFC 9728 Protected Resource Metadata (`GET /.well-known/oauth-protected-resource`) enable standard MCP hosts (Claude, Cursor, Antigravity) to connect with zero manual client setup; any allowlisted user can approve read-only consent on `/oauth/authorize` and inspect or revoke active sessions from `UserProfileDialog` (`src/components/account/ConnectedAppsSection.tsx`).
   - Shared personal knowledge domain service (`src/server/services/agent-knowledge/index.ts`, strict Zod schemas in `src/schemas/agentKnowledge.ts`) serves both the AIP REST surface and the thin stateless Streamable HTTP MCP server (`src/server/mcp/index.ts`, 7 strictly read-only tools + 3 `bookish://me/*` resources):
     - **Personal Knowledge Base (Read-Only):**
       - `GET /api/v1/users/me/readingProfile` (`reading:read`) — compact reader profile, currently reading, recent finishes, all-time favorites, taste signals, and themes.
       - `GET /api/v1/users/me/readingStates` & `GET /api/v1/users/me/readingStates/:stateKey` (`reading:read`) — filterable reading history, ratings, ownership flag, and personal reviews (`view=BASIC|FULL`).
       - `GET /api/v1/users/me/constellation` (`reading:read`) — precomputed thematic reading clusters (coordinates & embeddings stripped).
       - `GET /api/v1/libraries/:libraryId/books` (`libraries:read`, supports AIP-159 `-` across all editable non-virtual libraries, `view=BASIC|FULL`)
       - `GET /api/v1/libraries/:libraryId/books:search` (`libraries:read` and/or `reading:read`, supports `-`, accent-folded Unicode + ISBN local search)
       - `GET /api/v1/libraries/:libraryId/books/:bookId` (`libraries:read`, default `view=FULL`)
     - **Editable Libraries & Staging (Public Staging API, `src/server/routes/publicApiRouter.ts`, OpenAPI 3.1.0 in `src/server/routes/openapiSpec.ts`, `/llms.txt` and `/api/v1/guide.md` in `src/lib/publicApiGuide.ts`):**
       - `GET /api/v1/libraries` & `GET /api/v1/libraries/:libraryId` (`libraries:read` or `staging:read`; non-virtual `owner`/`editor` libraries with `bookCount` and `pendingStagedCount`)
       - `GET /api/v1/libraries/:libraryId/stagedBooks` (`staging:read`)
       - `POST /api/v1/libraries/:libraryId/stagedBooks` & `POST /api/v1/libraries/:libraryId/stagedBooks:batchCreate` (`staging:write`).

---

## 3. Gateway Guards & Rate Limiting

1. **Payload Size Guards:**
   - Default JSON/URL-encoded request bodies are capped at `2MB`.
   - Base64 image vision and upload endpoints (`catalog.parseShelfImage`, `libraries.uploadMedia`) use a scoped `15MB` parser with a `5MB` decoded binary buffer cap and raster magic-byte verification.
2. **Sliding-Window Rate Limiting & Multi-Instance Backing (`RATE_LIMIT_STORE`):**
   - `/trpc`: IP gateway ceiling paired with post-authentication per-UID rate limiting in tRPC middleware ($300\text{ req/min}$).
   - `/api/internal/libraries/:libraryId/enrichmentJobs:stream`, `/api/internal/libraries/:libraryId/duplicateClusters:stream`, `/api/internal/libraries/:libraryId/duplicateClusters:batchResolveStream`, and `/api/internal/books:streamInsights` (all unified behind `withAuthenticatedSseStream` in `src/server/routes/internalStreamRouter.ts`): $30\text{ req/min}$ per user/IP and max $5$ concurrent SSE streams per user (`compression()` bypassed).
   - `/api/media/cover`: allowlisted SSRF-protected responsive WebP cover proxy (`w=160|320|640&fmt=webp`, `sharp`, bounded LRU cache, `Cache-Control: public, max-age=31536000, immutable`, explicit CORS headers) so covers land as non-opaque entries in the Service Worker `COVER_CACHE` and support responsive `srcSet` (`ArchivalCoverImage` / `src/lib/coverProxy.ts`).
   - `/api/oauth/*`, `/api/v1/*`, & `/mcp`: dedicated per-client/IP rate limits (including `POST /api/oauth/register` IP cap) with `sourceExternalId` / `requestId` staging idempotency.
   - `/api/internal/clientLogs`: $20\text{ req/min}$ per IP.
   - Emits `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `Retry-After` headers on `429 Too Many Requests`.
   - Backed by `memory` (Mac Mini single-instance default) or `firestore` (`RATE_LIMIT_STORE=firestore` for multi-instance Cloud Run).
3. **Header-Only Bearer Auth, Single-Hop `trust proxy`, Strict Nonce CSP, Pre-Compressed Static Serving & Structured Logging:**
   - Express configures `trust proxy` as `process.env.K_SERVICE ? 1 : 'loopback'` (single-hop Cloud Run / local loopback Tailscale Serve) and resolves public OAuth/OpenAPI base URLs from validated `APP_URL` first.
   - Production static serving (`src/server/productionStatic.ts`) negotiates build-time pre-compressed `.br` (Brotli q11) and `.gz` (Gzip level 9) assets ahead of `express.static` (`Vary: Accept-Encoding`, `public, max-age=31536000, immutable` on `/assets/*`, `public, max-age=300, must-revalidate` on `manifest.webmanifest`), explicitly 404-blocks `*.map`, `server.*`, `/.vite/*`, percent-encoded variants (e.g., `/%73erver.cjs`), and their `.br`/`.gz` companions, and stamps every `no-store` production HTML response with a per-request cryptographic CSP nonce (`buildProductionHtmlCsp` in `src/server/middleware/securityGateway.ts`: `script-src 'self' 'nonce-...' https://apis.google.com`, zero `'unsafe-inline'`/`'unsafe-eval'` in `script-src`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`, `Cross-Origin-Resource-Policy: same-origin`).
   - All internal API and SSE endpoints (`/trpc`, `/api/internal/*`) authenticate exclusively via `Authorization: Bearer <idToken>` headers (`?token=` query-string JWTs are rejected so tokens never leak into proxy logs or browser history). `verifyIdToken` (`src/server/auth/tokenVerifier.ts`) checks cryptographic signatures on every request paired with a 60s per-UID `getUser()` revocation/disabled LRU cache (`tokensValidAfterTime` & `disabled`), throwing `AuthServiceUnavailableError` (`503`) on transient upstream outages.
   - Internal Cloud Tasks continuation (`POST /api/internal/enrichmentJobs:runWorker`) authenticates via Google OIDC JWT (`ENRICHMENT_WORKER_AUDIENCE` + `CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL`) and returns `503` during `<8s` `SIGTERM` graceful drain so Cloud Tasks retries cleanly on a healthy replica.
   - Structured Pino logging (`serverLogger` in `src/server/logging/logger.ts`, enforced by `no-console: 'error'` across `server.ts` and `src/server/**`) redacts `?token=...` query strings and bearer secrets, while client error logs strip control characters (`\r`, `\n`, ANSI escapes) with strict field truncation.

---

## 4. Gemini Decisions & AI Provider Governance (`src/server/services/gemini/` & `src/server/services/scheduler/`)

All Gemini and external catalog calls execute exclusively on the server via `@google/genai` with `ProviderQuotaScheduler` Deficit Round-Robin (`tenantKey`) dual-lane (`INTERACTIVE > BATCH`) rate limiting, centralized process-global upstream throttler singletons (`src/server/services/scheduler/upstreamThrottlers.ts`), and `GlobalProviderGovernor` **Pool-Isolated Concurrency**:

1. **Isolated Execution Pools (`ExecutionPool` in `GlobalProviderGovernor`)**:
   - `FAST_DECISION` (`8` max concurrent, `2` reserved interactive; `geminiDecisionLimiter` at `150 RPM` / `100ms` spacing): Dedicated exclusively to sub-300ms `gemini-decision-2` calls so 3–5.5s external catalog HTTP requests can never starve calibrated Decision evaluations.
   - `EXTERNAL_CATALOG` (`24` max concurrent, `4` reserved interactive): Shared across the centralized upstream throttler singletons (`apple_books`, `penguin_random_house`, `google_books`, `open_library`, `hardcover`, `inventaire_wikidata`, `longitood_covers`, `library_of_congress`, and `wikipedia`), with in-flight ISBN, query, and cover-verification request coalescing inside `CatalogOrchestrator`.
   - `GENERATIVE_AI` (`8` max concurrent, `2` reserved interactive): Shared across open-ended `GeminiStructuredProvider` (`geminiLimiter`), `GeminiEmbeddingProvider` (`geminiEmbeddingLimiter`), and `googleMapsGeocodeThrottler`.
2. **`GeminiDecisionProvider` (`gemini-decision-2` on `v1beta`)**:
   - Evaluates closed-set binary (`noul`), categorical (`choice`), and rubric (`score`) questions in a single zero-decoding forward pass via `ai.decisions.create`, validated at the boundary by `validateDecisionResponse` (`src/schemas/decisions.ts`).
   - Powers **7 closed-set enrichment & curation workflows**:
     - **Genre Classification (`classifyBooks`)**: Calibrated Decisions over canonical + custom genres and canonical subgenres with normalized primary `choice` confidence (`GENRE_CONFIDENCE_THRESHOLD = 0.65`).
     - **Temporal Chronology (`extractBookTemporalMetadataBatch`)**: Calibrated Decisions over `HISTORICAL_ERAS` and the 171-bucket `CHRONOLOGICAL_BUCKETS` catalog (`TEMPORAL_CONFIDENCE_THRESHOLD = 0.55`).
     - **Geographical Settings (`extractBookGeoMetadataBatch`)**: Two-stage hierarchical Country → City/Region calibrated Decisions over the pre-geocoded Gazetteer (`GEO_CONFIDENCE_THRESHOLD = 0.55`).
     - **Series Standalone Gate (`gateSeriesCandidatesWithDecisions`)**: Binary `noul` pre-filter (`SERIES_STANDALONE_NOUL_THRESHOLD = 0.45`) that prunes standalone volumes before external catalog or generative LLM lookups.
     - **Taste Re-Ranking (`rerankCandidatesWithDecisions`)**: Calibrated `score` (0–4) + curatorial `choice` lens ranking for unread shelf and catalog graph candidates.
     - **Unified Author & Book Deduplication Adjudication (`adjudicateDeduplicationClusters` via `src/server/services/deduplication/`)**: Verifies ambiguous author name clusters (with sample shelf titles) and fuzzy book edition clusters in sub-batches, selecting calibrated `isDuplicate`, `calibratedConfidence`, and `preferredWinner`.
     - **Multimodal Cover & Bookshelf Pre-Screening (`verifyCoverImageWithDecisions`, `prescreenBookshelfImage`)**: Rejects disguised placeholder cover graphics and blurry/non-book shelf photos before OCR transcription.
3. **`GeminiStructuredProvider` (`gemini-helium`)**:
   - Reserved strictly for open-ended prose generation and OCR transcription (synopses, author biographies, deep insights, cluster naming, residual series string formatting, and legible spine OCR).
4. **`GeminiEmbeddingProvider` (`gemini-embedding-2`)**:
   - Generates semantic vectors for Constellation clustering after upstream synopsis, series, genre, temporal, and geographical metadata have settled.

---

## 5. Declarative 3-Stage Metadata Enrichment DAG (`src/server/services/metadata/`)

Metadata enrichment across `N` books × `M` dimensions (`synopsis`, `coverImage`, `authorBio`, `series`, `genre`, `temporal`, `geo`, `embedding`) runs through a strict 6-layer unidirectional pipeline with zero per-field `switch` branching:

1. **Batch-First `AbstractEnrichmentProvider<Value>` (`src/server/services/metadata/abstractEnrichmentProvider.ts`)**:
   - Every concrete provider in `src/server/services/metadata/providers/` declares an explicit `maxBatchSize` (throwing `BatchSizeExceededError` if exceeded before touching any upstream API), binds to its process-global `ProviderQuotaScheduler` throttler singletons, validates per-book outputs via Zod (quarantining malformed single-book outputs as `'failed'` without aborting valid siblings), exposes pull-based backpressure (`inspectBackpressure` / `waitForBatchSlot`), and produces schema-validated Firestore patches (`toPersistencePatch`).
2. **Global 3-Stage DAG & Transitive Per-Book Prerequisite Resolution (`src/server/services/metadata/enrichmentDag.ts` & `src/server/services/metadata/enrichmentOrchestrator.ts`)**:
   - `GLOBAL_ENRICHMENT_DAG` orders **Stage 0** (`[synopsis, coverImage, authorBio]`) → **Stage 1** (`[series, genre, temporal, geo]`, depending on `synopsis`) → **Stage 2** (`[embedding]`, depending on `[synopsis, series, genre, temporal, geo]`) so `EmbeddingMetadataProvider` synthesizes the richest semantic card.
   - `planEnrichmentExecution` automatically walks transitive DAG ancestors per book: whenever a downstream stage dimension is requested and an upstream prerequisite is missing (and not marked `'unsupported'`), that prerequisite is auto-scheduled in its earlier stage with `overwrite: false`, propagating working-book mutations forward in memory and committing incremental batches via `PersistenceTarget` (`FirestoreLibraryPersistenceTarget` for libraries, `InMemoryDraftPersistenceTarget` for staging drafts).
3. **Lease-Bounded Per-Book Concurrency Locks, Cloud Tasks Mode A & Unified SSE Streaming (`src/server/services/enrichment-job-coordinator/`)**:
   - Multi-kind job state (`enrichmentTypes`, `dagStages`, `taskCounters`, `lockedBookIds`, `settledTaskKeys`, `commitSeq`, `leaseExpiresAtMs`, and TTL `expiresAt`) is persisted in `/libraries/{libraryId}/jobs/{jobId}`, enforcing at most one active enrichment per book across concurrent triggers and unlocking each book immediately once its final scheduled DAG task settles.
   - On Cloud Run (`CLOUD_TASKS_QUEUE` configured), time-bounded slices enqueue OIDC-authenticated continuations to `POST /api/internal/enrichmentJobs:runWorker` (`settledTaskKeys` preventing duplicate task re-execution); on local Mac Mini deployments, jobs continue seamlessly inline and stream `job:snapshot`, `batch:committed`, `job:telemetry`, and `job:completed` events to `src/stores/enrichmentLiveStore.ts`.
4. **Opportunistic Non-Destructive Bonus Catalog Persistence (`src/server/services/metadata/bonusCatalogPatcher.ts`)**:
   - Whenever catalog-backed providers query external catalog vendors, `applyNonDestructiveBonusCatalogPatch` opportunistically persists missing `synopsis`, `isbn` (`cleanIsbn` + recomputed `searchTokens`), `publishedDate`, verified `coverUrl`, and non-standalone `series` without overwriting existing user data.


