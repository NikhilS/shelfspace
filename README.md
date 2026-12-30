<div align="center">

# *book(ish)*

**A warm archival studio for cataloging physical & digital shelves, tracking your reading life, and exploring libraries across time, geography, and semantic themes.**

[![CI](https://github.com/NikhilS/shelfspace/actions/workflows/ci.yml/badge.svg)](https://github.com/NikhilS/shelfspace/actions/workflows/ci.yml)
![Node 24](https://img.shields.io/badge/Node.js-24-339933?logo=node.js&logoColor=white)
![TypeScript 5.9](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![Vite 8](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)

[Quick Start](#quick-start) · [Architecture](#architecture) · [Verification](#verification--quality-gates) · [Deployment](#deployment) · [Documentation](#documentation)

</div>

---

## Highlights

| Area | Capabilities |
| :--- | :--- |
| **Reading Room & Shared Shelves** | Personal reading ledger (`reading`, `want_to_read`, `finished`, ratings, private reviews, swipe triage), global `Cmd/Ctrl+K` Command Palette with instant local search, plus collaborative multi-library shelves with `owner`, `editor`, and `viewer` RBAC and curated hero galleries. |
| **Multi-Modal Book Capture** | Gemini Vision bookshelf photo scanning with automatic spine detection, cropping & Cloud Storage offloading, live ISBN barcode scanning, manual search, lossless JSON/CSV import & export, and Android PWA Web Share Target ingestion (`POST /share-target`) with offline preservation & reconnect auto-resume. |
| **Interactive Perspectives & AI** | Unified `<VisualizerWorkspaceLayout>` housing the **Archival Vector Atlas** (pan/zoom vector world map + non-Earth archive, zero client Maps SDK), **Historical River Timeline** (D3 + Canvas century scrubber with Era/Pub toggle), **Semantic Constellations** (precomputed topology + Web Worker UMAP/K-Means++ + 60fps pan/zoom camera), **3-Pillar Suggested Next Reads**, and streaming **AI Book Insights** (`POST /api/internal/books:streamInsights`). |
| **Shelf Care & Declarative Enrichment DAG** | Banner-first, explicit user-triggered metadata backfill across 8 canonical dimensions (`synopsis`, `coverImage`, `authorBio`, `series`, `genre`, `temporal`, `geo`, `embedding`) orchestrated via a 3-stage declarative DAG with lease-bounded per-book locks, centralized upstream throttlers, and live SSE progress (`GET /api/internal/libraries/:libraryId/enrichmentJobs:stream`), plus server-side author & book deduplication (`GET /api/internal/libraries/:libraryId/duplicateClusters:stream`). |
| **Personal Knowledge Base, Remote MCP & Staging API** | Connect AI agents (Claude, Cursor, Antigravity) to your owned books, reading history, ratings, personal reviews, taste profile, and thematic clusters via a stateless Streamable HTTP **Remote MCP Server** (`POST /mcp`, 7 read-only tools + 3 `bookish://me/*` resources) or **Google AIP v2.0 REST** (`/api/v1/users/me/*`, `/api/v1/libraries/:id/books*`, `/api/v1/libraries`, `/stagedBooks`, `:batchCreate`). Protected by **OAuth 2.1** (`S256` PKCE, RFC 7591 public Dynamic Client Registration at `POST /api/oauth/register`, RFC 9728 protected-resource metadata, `libraries:read` / `reading:read` / `staging:read` / `staging:write` scopes, and Profile → Connected Apps revocation), with live `/api/v1/openapi.json`, `/llms.txt`, and `/developers`. |
| **Local-First PWA & Diagnostics** | Lean `< 8 KB` HTML shell + strict per-request nonce CSP, unified progressive skeletons (`SuspenseFallbackRouter`, `LibrarySkeletons`, `BookDetailsInlineSkeletons`), build-time `.br`/`.gz` pre-compressed assets, responsive WebP cover proxy (`/api/media/cover`), UID-indexed sharded IndexedDB (`bookish-cache-v3` with `QUERY_CACHE_BUSTER = 'v4.0.0'`), passive `QueryCache`-subscribed `useEntityCacheStore` read index, opaque-token incremental delta sync (`books.sync`), idle SW `WARM_OFFLINE_CHUNKS` with pinned cover/font caches, and a `0 KB`-default lazy admin Diagnostics Pill (`Ctrl/Cmd + Shift + D`) showing W3C `Server-Timing` headers plus build commit SHA & last-change timestamp. |

---

## Architecture

Every browser read and write flows through a single type-safe Express 5 + tRPC v11 gateway backed by `firebase-admin/firestore`. Browser bundles never import the Firestore client SDK, and [`firestore.rules`](./firestore.rules) stays permanently sealed (`allow read, write: if false;`).

```mermaid
flowchart TB
  subgraph Client["Browser SPA (React 19 · Vite 8 · Tailwind CSS v4)"]
    UI["Views, Unified Skeletons, Cmd+K Palette & WAI-ARIA Tabs<br/>Reading Room · Shelves · Visualizers · Shelf Care"]
    State["TanStack Query (Authoritative) + Passive Entity Read Index<br/>Sharded IndexedDB (bookish-cache-v3) · Web Workers"]
    Transport["4-Lane tRPC v11 Client (Fast Batch · Bulk GET · BatchGet POST · Slow Stream)<br/>Fetch SSE (/api/internal/*) · Responsive /api/media/cover"]
    UI --> State --> Transport
  end

  subgraph Server["Node.js 24 Server (Express 5 · build/server.cjs)"]
    Gateway["Security & Auth Gateway · Nonce CSP · Pre-Compressed Static (.br/.gz)<br/>Firebase ID Token · OAuth 2.1 Bearer (PKCE / DCR) · Per-UID & Per-Client Rate Limiter"]
    Routers["16 Plural Resource tRPC Routers (67 Procs) + AIP v2.0 REST (/api/v1/*) + Remote MCP (/mcp)<br/>OpenAPI 3.1 · /llms.txt · RFC 9728 · internalStreamRouter (/api/internal/*)"]
    Services["Domain Services & Plugin Registries<br/>AgentKnowledgeService · MetadataRegistry · CatalogOrchestrator · GlobalProviderGovernor"]
    Workers["EnrichmentJobCoordinator<br/>Cloud Tasks OIDC Worker (Cloud Run) / In-Process (Local)"]
    Gateway --> Routers --> Services --> Workers
  end

  subgraph Cloud["Data & AI Backing Services"]
    Firestore[("Cloud Firestore Enterprise (Admin SDK Only)<br/>19 Strict Zod Schemas · 26 Explicit Indexes · 5 Native TTLs")]
    Storage[("Firebase Cloud Storage<br/>Covers · Spines · Hero Artwork")]
    Tasks["Google Cloud Tasks<br/>Mode A Scale-to-Zero Continuations"]
    External["Gemini API + External Catalogs<br/>Google Books · Open Library · Hardcover · PRH · Wikipedia"]
  end

  Transport -- "HTTPS / Bearer JWT" --> Gateway
  Services --> Firestore
  Services --> Storage
  Services --> External
  Workers -- "OIDC POST /api/internal/enrichmentJobs:runWorker" --> Tasks
  Tasks --> Gateway
  Workers --> Firestore
```

### Core Engineering Invariants

- **Strict Client–Server–Worker Isolation:** Four `tsconfig` boundaries ([`tsconfig.app.json`](./tsconfig.app.json), [`tsconfig.server.json`](./tsconfig.server.json), [`tsconfig.worker.json`](./tsconfig.worker.json), [`tsconfig.json`](./tsconfig.json)) plus ESLint import rules enforce zero server/Admin imports in browser code and zero DOM usage in server or worker code.
- **100% Typed Firestore Converters:** All 19 registered domain schemas (`STORED_DOCUMENT_SCHEMAS`, plus `/rateLimits` distributed counters) read and write through Zod-validated converters (`fromFirestore` / `toFirestoreWrite`) with native Firestore `expiresAt` TTL fields on ephemeral collection groups (`jobs`, `tombstones`, `oauthAuthCodes`, `oauthTokens`, `rateLimits`).
- **Read-Only Route Mounts:** Visualizers and detail pages never mutate on mount; missing metadata renders a two-state action banner that requires explicit user confirmation before launching durable background enrichment jobs.
- **Google TypeScript Style Guide (`gts`):** Pure relative imports (zero `@/*` aliases), explicit `node:*` built-ins, named exports only (zero `export *` barrels), named `function` declarations (zero static-only classes), Pino `serverLogger` on server (`no-console`), `kebab-case` directories, zero `any`, zero `@ts-*` / `eslint-disable` suppressions, zero non-null assertions (`!`) in production code, `noUnusedLocals` & `noUnusedParameters`, `--max-warnings=0`, and automated architectural/doc-path enforcement via `src/server/testing/codebaseConventions.test.ts`.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript 5.9, Vite 8 (Rolldown), Tailwind CSS v4, Radix UI, Motion (`<LazyMotion strict>` + View Transitions), Lucide Icons, React Router 7, React Virtuoso, Archival Vector Atlas |
| **State & Offline** | TanStack Query v5, Zustand v5 (normalized entity store), sharded IndexedDB, Web Workers (UMAP), progressive SSE streams, Service Worker PWA (`WARM_OFFLINE_CHUNKS` + pinned caches) |
| **Backend & API** | Node.js 24, Express 5, tRPC v11, `@modelcontextprotocol/sdk` (stateless Streamable HTTP `/mcp`), Zod v4, Pino structured logging, Sharp WebP cover proxy, `.br`/`.gz` pre-compression, nonce CSP, esbuild (`build/server.cjs` isolated from static `dist/`) |
| **Data & AI** | Firebase Auth, `firebase-admin` v14 (Cloud Firestore Enterprise + Storage), Google Gemini (`@google/genai`), Google Cloud Tasks, Google Maps Geocoding API (server-only) |
| **Testing & CI** | Vitest 5 (isolated `node` & `browser` projects), Firebase Auth & Firestore Emulators, Playwright (Chromium + WebKit), `@axe-core/playwright` (WCAG 2.1 AA), Docker smoke tests |

---

## Quick Start

### Prerequisites

- **Node.js 24** (`node -v`) and **npm**
- **Java 21** (only required locally if running `npm run test:emulator` or `npm run test:e2e`)
- A Firebase project with Authentication, Firestore, and Storage configured

### 1. Clone & Install

```bash
git clone https://github.com/NikhilS/shelfspace.git
cd shelfspace
npm ci
```

### 2. Configure Environment

Copy [`.env.example`](./.env.example) to `.env` and populate the values for your environment:

```bash
cp .env.example .env
```

| Variable | Required | Purpose |
| :--- | :---: | :--- |
| `GEMINI_API_KEY` | Yes | Gemini AI models (shelf scanning, metadata decisions, recommendations, embeddings). |
| `APP_URL` | Yes | Canonical public origin (e.g. `http://localhost:3000` or your Cloud Run / Tailscale URL) for OAuth callbacks and self-referential links. |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | Local | Service account JSON string (or rely on Application Default Credentials on Cloud Run). |
| `GOOGLE_MAPS_API_KEY` | Optional | Server-side Geocoding API key (kept strictly server-only; the World Map renders via the built-in Pan/Zoom Archival Vector Atlas with no browser Maps key). |
| `BOOKS_API_KEY`, `HARDCOVER_API_KEY`, `PRH_API_KEY` | Optional | Higher-quota external book catalog metadata & cover providers. |
| `CLOUD_TASKS_QUEUE`, `CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL`, `ENRICHMENT_WORKER_AUDIENCE` | Cloud Run | Enables Mode A Cloud Tasks enrichment continuation; leave unset locally for in-process execution. |

### 3. Run Locally

```bash
# Development server (Express 5 + Vite middleware on http://localhost:3000)
npm run dev

# Production build & run (client -> dist/, server -> build/server.cjs)
npm run build
npm start
```

Health & readiness endpoints:
- `GET /api/health` — liveness probe (`200`)
- `GET /api/ready` — readiness probe (`200` when ready, `503` while booting or draining on `SIGTERM`)

---

## Verification & Quality Gates

All checks run automatically across 5 CI jobs across [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) (`verify`, `firestore-emulator`, `docker-smoke`, `playwright-e2e`) and [`.github/workflows/secret-scan.yml`](./.github/workflows/secret-scan.yml) (`Secret Scan`):

| Command | What It Checks |
| :--- | :--- |
| `npm run compile` | Strict typecheck across all 4 isolated TypeScript projects (`app`, `server`, `worker`, root). |
| `npm run lint` | Google TypeScript Style Guide (`gts`), strict type-checked rules, architectural boundary rules, and zero warnings. |
| `npm test` | Full Vitest 5 suite (230 suites, 1,100+ tests across `node` and `browser` projects, including `codebaseConventions.test.ts`, `schema.test.ts`, and Firestore read-count budgets). |
| `npm run test:coverage` | Vitest suite with V8 coverage enforcement thresholds. |
| `npm run budget:check` | Production artifact budgets: `< 8 KB` `dist/index.html`, gzipped root/lazy bundle ceilings, `.br`/`.gz` pre-compression companions, and `dist/offline-chunks.json` integrity. |
| `npm run test:emulator` | Real Firebase Firestore Emulator contract tests verifying converters, Enterprise indexes, and sealed `firestore.rules`. |
| `npm run build && npm run test:e2e` | Production bundle build + Chromium & WebKit Playwright E2E, strict nonce CSP, offline SW reload, and `@axe-core/playwright` WCAG 2.1 AA accessibility audits against Auth & Firestore Emulators. |
| `npm run security:scan && npm run security:scan:dist` | Repository & built client-bundle secret/leak verification (paired with Gitleaks in CI). |
| `npm run deps:audit` | Production dependency vulnerability audit (`npm audit --omit=dev`). |

---

## Deployment

**book(ish)** is designed for **dual-target coexistence** from the same codebase:

- **Google Cloud Run (Mode A Production):** Scale-to-zero (`--min-instances=0`, `--cpu-throttling`) with durable Cloud Tasks enrichment continuations (`POST /api/internal/enrichmentJobs:runWorker` with OIDC verification), `<8s` `SIGTERM` graceful draining, Firestore-backed distributed rate limiting (`RATE_LIMIT_STORE=firestore`), Secret Manager mounts, and zero secrets inside the container image or HTML shell. See the full runbook in [**`docs/cloud-run-deploy.md`**](./docs/cloud-run-deploy.md).
- **Self-Hosted / Local Mac Mini:** Run `npm run build && npm start` behind a reverse proxy or Tailscale Serve with `CLOUD_TASKS_QUEUE` unset; `EnrichmentJobCoordinator` seamlessly executes enrichment waves in-process with zero Cloud Tasks dependency.

---

## Documentation

- [**Coding Agent & Style Quick Reference (`AGENTS.md`)**](./AGENTS.md) — Concise architectural boundaries, Google TS Style Guide rules, Canonical Domain Glossary, and verification commands.
- [**Contributing & Plugin Extension Recipes**](./CONTRIBUTING.md) — Architecture invariants, `gts` conventions, and step-by-step recipes for adding new metadata providers, catalog sources, or perspective visualizers.
- [**Cloud Run Production Deployment Runbook**](./docs/cloud-run-deploy.md) — IAM roles, Secret Manager, `gcloud run deploy` flags, Storage CORS, Firestore indexes, PITR, and TTL policies.
- [**Evergreen Architecture Standards**](./docs/evergreen/README.md) — Authoritative engineering handbook partitioned into 6 domain specs:
  1. [Design System & UI Guidelines](./docs/evergreen/01-DESIGN-SYSTEM-AND-UI.md)
  2. [State Architecture & Frontend Data Flow](./docs/evergreen/02-STATE-MANAGEMENT-AND-FRONTEND-ARCHITECTURE.md)
  3. [API Architecture & External Gateway](./docs/evergreen/03-API-AND-EXTERNAL-GATEWAY.md)
  4. [Backend & Database Schema](./docs/evergreen/04-BACKEND-AND-DATABASE-SCHEMA.md)
  5. [Cross-Cutting Concerns (Auth, Diagnostics, PWA)](./docs/evergreen/05-CROSS-CUTTING-CONCERNS.md)
  6. [Codebase Structure, Style Guide & Testing](./docs/evergreen/06-CODEBASE-STRUCTURE-AND-CONVENTIONS.md)
- **Live Developer Docs & Agent Endpoints (when running):** `/developers`, `/api/v1/openapi.json`, `/llms.txt`, `/.well-known/oauth-protected-resource`, and `POST /mcp`.
