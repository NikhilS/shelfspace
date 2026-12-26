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
   - **Slow AI/Catalog Lane (`httpBatchStreamLink`):** Long-running `gemini.*`, `catalog.*`, `enrichment.*`, `readingTracker.getRecommendations`, `readingTracker.searchUnified`, and `library.generateAndSaveAiHero` calls streamed incrementally as uncompressed JSONL (`compression()` bypassed when `trpc-accept: application/jsonl` is present).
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

## 4. Gemini Decisions & AI Provider Governance (`src/server/services/gemini/`)

All Gemini and external catalog calls execute exclusively on the server via `@google/genai` with `ProviderQuotaScheduler` dual-lane (`INTERACTIVE > BATCH`) rate limiting and `GlobalProviderGovernor` **Pool-Isolated Concurrency**:

1. **Isolated Execution Pools (`ExecutionPool` in `GlobalProviderGovernor`)**:
   - `FAST_DECISION` (`8` max concurrent, `2` reserved interactive; `geminiDecisionLimiter` at `150 RPM` / `100ms` spacing): Dedicated exclusively to sub-300ms `gemini-decision-1` calls so 3–5.5s external catalog HTTP scrapes can never starve calibrated Decision evaluations.
   - `EXTERNAL_CATALOG` (`24` max concurrent, `4` reserved interactive): Shared across Apple Books, Google Books, Open Library, Penguin Random House, Hardcover, Library of Congress, Wikidata, and Wikipedia.
   - `GENERATIVE_AI` (`8` max concurrent, `2` reserved interactive): Shared across open-ended `GeminiStructuredProvider` (`geminiLimiter`) and `GeminiEmbeddingProvider` (`geminiEmbeddingLimiter`).
2. **`GeminiDecisionProvider` (`gemini-decision-1` on `v1beta`)**:
   - Evaluates closed-set binary (`noul`), categorical (`choice`), and rubric (`score`) questions in a single zero-decoding forward pass via `ai.decisions.create`, validated at the boundary by `validateDecisionResponse` (`src/schemas/decisions.ts`).
   - Supports **Coalesced Multi-Domain Evaluation** (`DecisionQuestionContributor<Result>` & `runCoalescedDecisionsBatch` in `src/server/services/gemini/coalescedDecisions.ts`), packing multiple rubrics (such as `Genre` classification + `Series` standalone `noul` gating on book creation) into a single `gemini-decision-1` request per chunk.
   - Powers **7 closed-set enrichment & curation workflows**:
     - **Genre Classification (`classifyBooks`)**: Calibrated Decisions over canonical + custom genres and canonical subgenres with normalized primary `choice` confidence (`GENRE_CONFIDENCE_THRESHOLD = 0.65`).
     - **Temporal Chronology (`extractBookTemporalMetadataBatch`)**: Calibrated Decisions over `HISTORICAL_ERAS` and the 171-bucket `CHRONOLOGICAL_BUCKETS` catalog (`TEMPORAL_CONFIDENCE_THRESHOLD = 0.55`).
     - **Geographical Settings (`extractBookGeoMetadataBatch`)**: Calibrated Decisions over the 6-zone pre-geocoded `GLOBAL_LITERARY_GAZETTEER` (`GEO_CONFIDENCE_THRESHOLD = 0.55`), eliminating external geocoding calls on Gazetteer hits.
     - **Series Standalone Gate (`gateSeriesCandidatesWithDecisions`)**: Binary `noul` pre-filter (`SERIES_STANDALONE_NOUL_THRESHOLD = 0.45`) that prunes standalone volumes before external catalog or generative LLM lookups.
     - **Taste Re-Ranking (`rerankCandidatesWithDecisions`)**: Calibrated `score` (0–4) + curatorial `choice` lens ranking for unread shelf and catalog graph candidates.
     - **Fuzzy Duplicate Adjudication (`adjudicateDuplicateGroups` / `enrichment.adjudicateDuplicates`)**: Separates true duplicate editions from multi-volume sequels and selects `preferredSurvivorId`.
     - **Multimodal Cover & Bookshelf Pre-Screening (`verifyCoverImageWithDecisions`, `prescreenBookshelfImage`)**: Rejects disguised placeholder cover graphics and blurry/non-book shelf photos before OCR transcription.
3. **`GeminiStructuredProvider` (`gemini-3.8-flash` / `gemini-3.1-flash-lite`)**:
   - Reserved strictly for open-ended prose generation and OCR transcription (synopses, author biographies, deep insights, cluster naming, residual series string formatting, and legible spine OCR).
4. **`GeminiEmbeddingProvider` (`gemini-embedding-2-preview`)**:
   - Generates semantic vectors for Constellation clustering.

---

## 5. Multi-Tier Horizontal Wave Sieve (`src/server/services/metadata/`)

Metadata enrichment pipelines avoid per-field `if (enrichmentType === ...)` branching by declaring ordered `EnrichmentPipelineStage<Output>[]` arrays (`tier: 'decision' | 'catalog' | 'generative' | 'embedding'`) directly on each `MetadataPlugin<Output>`:

1. **Stateless Durable Job Persistence, Cloud Tasks Mode A & Horizontal Wave Execution (`EnrichmentJobCoordinator` & `src/server/services/enrichmentService.ts`):**
   - Job state, lease heartbeats, cancellation flags (`cancelRequested`), transactional `commitSeq` + `stageIndex`, `queuedJobs` chaining, and TTL `expiresAt` are persisted in `/libraries/{libraryId}/jobs/{jobId}` (`enrichmentJobDocConverter`), allowing any Cloud Run instance to serve `/api/enrichment/stream` via Firestore `onSnapshot` without sticky sessions.
   - **Mode A Cloud Run Continuation:** On Cloud Run (`CLOUD_TASKS_QUEUE` configured), `EnrichmentJobCoordinator` executes time-bounded chunks (`CLOUD_TASKS_MAX_RUN_MS`) and enqueues an OIDC-authenticated Cloud Task to `POST /api/internal/enrichment/worker` (`dispatchDeadline: '1800s'`) to resume seamlessly across container lifecycles and `<8s` `SIGTERM` drains. On local Mac Mini runs without `CLOUD_TASKS_QUEUE`, jobs seamlessly continue inline in-process.
   - **Explicit User Trigger Only:** Bulk enrichment starts exclusively from explicit user action (Shelf Care buttons or missing-metadata action banners) — never automatically on route mount.
   - Wave 0 (`decision`, micro-batch size `30`) evaluates **all** eligible books in the job first using `Title + Author` (+ any already-saved Firestore `bookDetails.synopsis` read via `db.getAll`), immediately committing and streaming `resolved` and `pruned` books over SSE (`batch:committed` triggering client `commitSyncChangesDelta`).
   - Subsequent waves (`catalog` micro-batch `10`, `generative` micro-batch `20`) dynamically batch **only** the residual books that returned `{ status: 'escalate' }` (e.g., standalone-surviving `Series` candidates, or `Genre` / `Geo` / `Temporal` books lacking a saved synopsis whose calibrated Decision confidence fell below threshold).
2. **Split Fast/Slow On-Create Enrichment (`MetadataRegistry` & `bookBatchUpsert`)**:
   - `enrichBooksOnCreateFastTier` runs coalesced `Genre + Series Gate` Decisions within the interactive synchronous create budget (`<= 30` books, `2.5s`), while `enrichBooksOnCreateSlowTier` hydrates catalog covers/synopses/series, targeted low-confidence Genre re-passes, and embeddings asynchronously after the primary Firestore batch commit.
3. **Opportunistic Non-Destructive Bonus Catalog Persistence (`bonusCatalogPatcher.ts`)**:
   - Whenever any residual book queries external catalog providers, `applyNonDestructiveBonusCatalogPatch` opportunistically persists missing `synopsis` (into `bookDetails` + `bookDetailsMetadata.hasSynopsis = true`), `isbn` (`cleanIsbn` + recomputed `searchTokens`), `publishedDate`, verified `coverUrl`, and non-standalone `series` without overwriting existing user data.


