# API Architecture & Gateway Design

> **Document Status:** Authoritative API & Gateway Standard  
> **Target Path:** `docs/evergreen/03-API-AND-EXTERNAL-GATEWAY.md`

---

## 1. The Unified tRPC Gateway Architecture

To eliminate split-brain security rules and redundant REST wrappers, **book(ish)** routes 100% of data queries, mutations, and AI enrichment through a unified tRPC v11 Gateway running in the Node/Express service, complemented by a dedicated Server-Sent Events (SSE) progress stream.

```
+-----------------------------------------------------------------------------------+
|                                BOOK(ISH) WEB CLIENT                               |
|   [React 19 + TanStack Query + tRPC Client]      [fetch ReadableStream SSE]       |
+-----------------------+----------------------------------+------------------------+
                        |                                  |
            tRPC HTTP   | (Bearer Firebase JWT)            | GET /api/enrichment/stream (Bearer JWT)
                        v                                  v
+-----------------------------------------------------------------------------------+
|                         NODE.JS / EXPRESS API GATEWAY (Port 3000)                 |
|                                                                                   |
|  1. Gateway Guards: Security Headers, Rate Limiting, Scoped Body Size Caps        |
|  2. Single-Path Auth Context: verifyIdToken (Firebase Admin ID Token JWT)         |
|  3. Permission Matrix: Platform Allowlist + Library Role (Owner/Editor/Viewer)    |
+-----------------------+----------------------------------+------------------------+
                        |                                  |
                        v                                  v
+-----------------------------------------------+  +--------------------------------+
|               tRPC v11 AppRouter (10 Routers) |  |  SSE, Media, OAuth & Tasks     |
| - auth         - user         - library       |  |  - GET /api/enrichment/stream  |
| - book         - readingTracker - staging     |  |  - POST /api/ai/book-insights/ |
| - enrichment   - catalog      - gemini        |  |         stream (SSE tokens)    |
| - oauth                                       |  |  - GET /api/media/cover (WebP) |
|                                               |  |  - /api/oauth/* & /api/v1/*    |
|                                               |  |  - POST /api/internal/         |
|                                               |  |         enrichment/worker      |
+-----------------------+-----------------------+  +---------------+----------------+
                        |                                          |
                        +--------------------+---------------------+
                                             |
                                             v
+-----------------------------------------------------------------------------------+
|                   CLOUD FIRESTORE & CLOUD STORAGE (Admin SDK Only)                |
|  - Accessed exclusively by the Node.js server via firebase-admin                  |
|  - Client & direct SDK access sealed (firestore.rules & storage.rules: if false)  |
+-----------------------------------------------------------------------------------+
```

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
3. **Request-Scoped Batch Deduplication (`ctx.requestLoaders`):** `SecurityContext` attaches lazy per-HTTP-request loaders (`getUserLibraries`, split overlay vs. snapshot `getUserReadingStatesMap`) so batched procedures (`library.list`, `readingTracker.getShelf`, `readingTracker.getUnreadLibraryBooks`) execute shared Firestore reads at most once per HTTP batch.
4. **3-Lane Transport (`splitLink` + Compressed Bulk & Slow Streaming) & Single-Layer Retries:** `src/lib/trpc.ts` routes calls across three isolated lanes:
   - **Fast Metadata Lane (`httpBatchLink`):** Lightweight auth, user, library metadata, single-book reads, mutations, reading shelf, staging, and OAuth procedures—gzip/brotli compressed and batched together.
   - **Bulk Compressed Lane (`httpBatchLink`):** Larger catalog & topology reads (`book.list`, `book.syncChanges`, `book.getBookDetailsChunk` with optional `fields` projection, `book.getConstellationTopology`) kept compressed without blocking fast metadata requests.
   - **Slow AI/Catalog Lane (`httpBatchStreamLink`):** Long-running `gemini.*`, `catalog.*`, `enrichment.*`, `readingTracker.getRecommendations`, `readingTracker.searchUnified`, and `library.renderHero` calls streamed incrementally as uncompressed JSONL (`compression()` bypassed when `trpc-accept: application/jsonl` is present).
   - TanStack Query disables retries (`retry: false`), confining idempotent GET transport retries to `customFetch` and transient upstream retries to server `ProviderQuotaScheduler`.
5. **Standardized Error Bubbling:** Use `TRPCError` with semantic codes:
   - `BAD_REQUEST`: Failed input validation or malformed identifier/ISBN.
   - `UNAUTHORIZED`: Missing or expired Firebase ID Token (`Bearer <JWT>`).
   - `FORBIDDEN`: User authenticated, but lacks allowlist membership or required library role.
   - `NOT_FOUND`: Target library or book does not exist.
   - `TOO_MANY_REQUESTS`: Rate limit exceeded.
   - `SERVICE_UNAVAILABLE` (`503`): Transient Firebase Auth or Firestore upstream outage (`AuthServiceUnavailableError` / `getAllowlistPermissions` outage) or server `SIGTERM` graceful drain—never downgraded to `401` or `403` so clients never falsely sign users out or misclassify outages as waitlist rejections.
6. **Strict Auth Surface Isolation (Firebase JWT vs. OAuth 2.0 Bearer):**
   - `/trpc`, `/api/enrichment/stream`, and `/api/ai/book-insights/stream` accept **only** Firebase ID Tokens (`authSource: 'firebase'`); OAuth 2.0 opaque bearer tokens (`authSource: 'oauth'`) are scoped strictly to `/api/v1/*` and rejected on `/trpc`.
   - `POST /api/v1/libraries/:libraryId/staged-books` enforces `editor`+ library RBAC, tags records with `source: 'api'`, and deduplicates retries idempotently via `sourceExternalId`.

---

## 3. Gateway Guards & Rate Limiting

1. **Payload Size Guards:**
   - Default JSON/URL-encoded request bodies are capped at `2MB`.
   - Base64 image vision and upload endpoints (`gemini.extractBooksFromImage`, `library.uploadImage`) use a scoped `15MB` parser with a `5MB` decoded binary buffer cap and raster magic-byte verification.
2. **Sliding-Window Rate Limiting & Multi-Instance Backing (`RATE_LIMIT_STORE`):**
   - `/trpc`: IP gateway ceiling paired with post-authentication per-UID rate limiting in tRPC middleware ($300\text{ req/min}$).
   - `/api/enrichment/stream` & `/api/ai/book-insights/stream`: $30\text{ req/min}$ per user/IP and max $5$ concurrent SSE streams per user (`compression()` bypassed).
   - `/api/media/cover`: allowlisted SSRF-protected responsive WebP cover proxy (`w=160|320|640&fmt=webp`, `sharp`, bounded LRU cache, `Cache-Control: public, max-age=31536000, immutable`, explicit CORS headers) so covers land as non-opaque entries in the Service Worker `COVER_CACHE` and support responsive `srcSet` (`ArchivalCoverImage` / `src/lib/coverProxy.ts`).
   - `/api/oauth/*` & `/api/v1/*`: dedicated per-client/IP rate limits with `sourceExternalId` staging idempotency.
   - `/api/client-log`: $20\text{ req/min}$ per IP.
   - Emits `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `Retry-After` headers on `429 Too Many Requests`.
   - Backed by `memory` (Mac Mini single-instance default) or `firestore` (`RATE_LIMIT_STORE=firestore` for multi-instance Cloud Run).
3. **Header-Only Bearer Auth, Single-Hop `trust proxy`, Strict Nonce CSP, Pre-Compressed Static Serving & Structured Logging:**
   - Express configures `trust proxy` as `process.env.K_SERVICE ? 1 : 'loopback'` (single-hop Cloud Run / local loopback Tailscale Serve) and resolves public OAuth/OpenAPI base URLs from validated `APP_URL` first.
   - Production static serving (`src/server/productionStatic.ts`) negotiates build-time pre-compressed `.br` (Brotli q11) and `.gz` (Gzip level 9) assets ahead of `express.static` (`Vary: Accept-Encoding`, `public, max-age=31536000, immutable` on `/assets/*`, `public, max-age=300, must-revalidate` on `manifest.webmanifest`), explicitly 404-blocks `*.map`, `server.*`, `/.vite/*`, percent-encoded variants (e.g., `/%73erver.cjs`), and their `.br`/`.gz` companions, and stamps every `no-store` production HTML response with a per-request cryptographic CSP nonce (`buildProductionHtmlCsp` in `src/server/middleware/securityGateway.ts`: `script-src 'self' 'nonce-...' https://apis.google.com`, zero `'unsafe-inline'`/`'unsafe-eval'` in `script-src`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`, `Cross-Origin-Resource-Policy: same-origin`).
   - All internal API and SSE endpoints (`/trpc`, `/api/enrichment/stream`, `/api/ai/book-insights/stream`) authenticate exclusively via `Authorization: Bearer <idToken>` headers (`?token=` query-string JWTs are rejected so tokens never leak into proxy logs or browser history). `verifyIdToken` (`src/server/auth/tokenVerifier.ts`) checks cryptographic signatures on every request paired with a 60s per-UID `getUser()` revocation/disabled LRU cache (`tokensValidAfterTime` & `disabled`), throwing `AuthServiceUnavailableError` (`503`) on transient upstream outages.
   - Internal Cloud Tasks continuation (`POST /api/internal/enrichment/worker`) authenticates via Google OIDC JWT (`ENRICHMENT_WORKER_AUDIENCE` + `CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL`) and returns `503` during `<8s` `SIGTERM` graceful drain so Cloud Tasks retries cleanly on a healthy replica.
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
   - On Cloud Run (`CLOUD_TASKS_QUEUE` configured), time-bounded slices enqueue OIDC-authenticated continuations to `POST /api/internal/enrichment/worker` (`settledTaskKeys` preventing duplicate task re-execution); on local Mac Mini deployments, jobs continue seamlessly inline and stream `job:snapshot`, `batch:committed`, `job:telemetry`, and `job:completed` events to `src/stores/enrichmentLiveStore.ts`.
4. **Opportunistic Non-Destructive Bonus Catalog Persistence (`src/server/services/metadata/bonusCatalogPatcher.ts`)**:
   - Whenever catalog-backed providers query external catalog vendors, `applyNonDestructiveBonusCatalogPatch` opportunistically persists missing `synopsis`, `isbn` (`cleanIsbn` + recomputed `searchTokens`), `publishedDate`, verified `coverUrl`, and non-standalone `series` without overwriting existing user data.


