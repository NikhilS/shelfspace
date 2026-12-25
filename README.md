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
| **Reading Room & Shared Shelves** | Personal reading ledger (`reading`, `want_to_read`, `finished`, ratings, private reviews, swipe triage) plus collaborative multi-library shelves with `owner`, `editor`, and `viewer` RBAC and curated hero galleries. |
| **Multi-Modal Book Capture** | Gemini Vision bookshelf photo scanning with automatic spine detection & cropping, live ISBN barcode scanning, manual search, lossless JSON/CSV import & export, and Android PWA Web Share Target ingestion (`POST /share-target`). |
| **Interactive Perspectives** | **Literary World Map** (real-world settings + non-Earth archive), **Historical River Timeline** (D3 + Canvas century scrubber), **Semantic Constellations** (Web Worker UMAP + K-Means++ over book embeddings), and **3-Pillar Suggested Next Reads**. |
| **Shelf Care & Multi-Wave Enrichment** | Banner-first, explicit user-triggered metadata backfill across 9 canonical dimensions (`geo`, `temporal`, `genre`, `synopsis`, `authorBio`, `embedding`, `series`, `basicInfo`, `coverImage`) using a 3-tier **Decisions → External Catalog → Generative AI** wave sieve, plus fuzzy duplicate detection & merge. |
| **Staging Queue & Public REST API** | Review incoming recommendations or automated book-receipt imports before adding them to a shelf. Powered by standards-compliant **OAuth 2.0** (`S256` PKCE & Client Credentials), `/api/v1/openapi.json`, `/llms.txt`, and an interactive `/developers` portal. |
| **Local-First PWA & Diagnostics** | Instant cached boot via UID-indexed sharded IndexedDB (`bookish-cache-v3`), incremental cursor sync (`book.syncChanges`), build-stamped Service Worker, and a `0 KB`-default lazy admin Diagnostics Pill (`Ctrl/Cmd + Shift + D`) emitting W3C `Server-Timing` headers. |

---

## Architecture

Every browser read and write flows through a single type-safe Express 5 + tRPC v11 gateway backed by `firebase-admin/firestore`. Browser bundles never import the Firestore client SDK, and [`firestore.rules`](./firestore.rules) stays permanently sealed (`allow read, write: if false;`).

```mermaid
flowchart TB
  subgraph Client["Browser SPA (React 19 · Vite 8 · Tailwind CSS v4)"]
    UI["Views & WAI-ARIA Tabs<br/>Reading Room · Shelves · Visualizers · Shelf Care"]
    State["TanStack Query + Normalized Entity Store<br/>Sharded IndexedDB (bookish-cache-v3) · Web Workers"]
    Transport["Dual-Lane tRPC v11 Client<br/>Fast Lane (httpBatchLink) · Slow Lane (JSONL Stream) · Fetch SSE"]
    UI --> State --> Transport
  end

  subgraph Server["Node.js 24 Server (Express 5 · build/server.cjs)"]
    Gateway["Security & Auth Gateway<br/>Firebase ID Token · OAuth 2.0 Bearer · Rate Limiter"]
    Routers["10 tRPC Routers + REST v1 Staging API<br/>OpenAPI · /llms.txt · /api/enrichment/stream"]
    Services["Domain Services & Plugin Registries<br/>MetadataRegistry · CatalogOrchestrator · GlobalProviderGovernor"]
    Workers["EnrichmentJobCoordinator<br/>Cloud Tasks OIDC Worker (Cloud Run) / In-Process (Local)"]
    Gateway --> Routers --> Services --> Workers
  end

  subgraph Cloud["Data & AI Backing Services"]
    Firestore[("Cloud Firestore (Admin SDK Only)<br/>16 Strict Zod-Validated Collections · Native TTLs")]
    Storage[("Firebase Cloud Storage<br/>Covers · Spines · Hero Artwork")]
    Tasks["Google Cloud Tasks<br/>Mode A Scale-to-Zero Continuations"]
    External["Gemini API + External Catalogs<br/>Google Books · Open Library · Hardcover · PRH · Wikipedia"]
  end

  Transport -- "HTTPS / Bearer JWT" --> Gateway
  Services --> Firestore
  Services --> Storage
  Services --> External
  Workers -- "OIDC POST /api/internal/enrichment/worker" --> Tasks
  Tasks --> Gateway
  Workers --> Firestore
```

### Core Engineering Invariants

- **Strict Client–Server–Worker Isolation:** Four `tsconfig` boundaries ([`tsconfig.app.json`](./tsconfig.app.json), [`tsconfig.server.json`](./tsconfig.server.json), [`tsconfig.worker.json`](./tsconfig.worker.json), [`tsconfig.json`](./tsconfig.json)) plus ESLint import rules enforce zero server/Admin imports in browser code and zero DOM usage in server or worker code.
- **100% Typed Firestore Converters:** All 16 collections read and write through Zod-validated converters (`fromFirestore` / `toFirestoreWrite`) with native Firestore `expiresAt` TTL fields on ephemeral collections (`jobs`, `tombstones`, `oauthAuthCodes`, `oauthTokens`, `rateLimits`).
- **Read-Only Route Mounts:** Visualizers and detail pages never mutate on mount; missing metadata renders a two-state action banner that requires explicit user confirmation before launching durable background enrichment jobs.
- **Google TypeScript Style Guide (`gts`):** Zero `any`, zero `@ts-*` / `eslint-disable` suppressions, zero non-null assertions (`!`) in production code, `noUnusedLocals` & `noUnusedParameters`, named exports only, and `--max-warnings=0`.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript 5.9, Vite 8 (Rolldown), Tailwind CSS v4, Radix UI, Framer Motion (`motion`), Lucide Icons, React Router 7, React Virtuoso |
| **State & Offline** | TanStack Query v5, Zustand v5 (normalized entity store), sharded IndexedDB, Web Workers (UMAP & duplicate detection), Service Worker PWA |
| **Backend & API** | Node.js 24, Express 5, tRPC v11, Zod v4, Pino structured logging, esbuild (`build/server.cjs` isolated from static `dist/`) |
| **Data & AI** | Firebase Auth, `firebase-admin` v14 (Cloud Firestore + Storage), Google Gemini (`@google/genai`), Google Cloud Tasks, Google Maps Platform |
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
| `VITE_GOOGLE_MAPS_API_KEY` | Optional | HTTP-referrer-restricted browser key for the Literary World Map (injected at runtime via `window.__BOOKISH_PUBLIC_CONFIG__`, never baked with server secrets). |
| `GOOGLE_MAPS_API_KEY` | Optional | Server-side Geocoding API key (kept strictly server-only). |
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

All checks run automatically across 4 parallel GitHub Actions jobs (`verify`, `firestore-emulator`, `docker-smoke`, `playwright-e2e`) in [`.github/workflows/ci.yml`](./.github/workflows/ci.yml):

| Command | What It Checks |
| :--- | :--- |
| `npm run compile` | Strict typecheck across all 4 isolated TypeScript projects (`app`, `server`, `worker`, root). |
| `npm run lint` | Google TypeScript Style Guide (`gts`), strict type-checked rules, architectural boundary rules, and zero warnings. |
| `npm test` | Full Vitest 5 suite (214 suites, 1,015+ tests across `node` and `browser` projects) followed by `lint`. |
| `npm run test:coverage` | Vitest suite with V8 coverage enforcement thresholds. |
| `npm run test:emulator` | Real Firebase Firestore Emulator contract tests verifying converters, composite indexes, and sealed `firestore.rules`. |
| `npm run build && npm run test:e2e` | Production bundle build + Chromium & WebKit Playwright E2E + `@axe-core/playwright` WCAG 2.1 AA accessibility audits against Auth & Firestore Emulators. |
| `npm run deps:audit` | Production dependency vulnerability audit (`npm audit --omit=dev`). |

---

## Deployment

**book(ish)** is designed for **dual-target coexistence** from the same codebase:

- **Google Cloud Run (Mode A Production):** Scale-to-zero (`--min-instances=0`, `--cpu-throttling`) with durable Cloud Tasks enrichment continuations (`POST /api/internal/enrichment/worker` with OIDC verification), `<8s` `SIGTERM` graceful draining, Firestore-backed distributed rate limiting (`RATE_LIMIT_STORE=firestore`), Secret Manager mounts, and zero secrets inside the container image or HTML shell. See the full runbook in [**`docs/cloud-run-deploy.md`**](./docs/cloud-run-deploy.md).
- **Self-Hosted / Local Mac Mini:** Run `npm run build && npm start` behind a reverse proxy or Tailscale Serve with `CLOUD_TASKS_QUEUE` unset; `EnrichmentJobCoordinator` seamlessly executes enrichment waves in-process with zero Cloud Tasks dependency.

---

## Documentation

- [**Contributing & Plugin Extension Recipes**](./CONTRIBUTING.md) — Architecture invariants, `gts` conventions, and step-by-step recipes for adding new metadata providers, catalog sources, or perspective visualizers.
- [**Cloud Run Production Deployment Runbook**](./docs/cloud-run-deploy.md) — IAM roles, Secret Manager, `gcloud run deploy` flags, Storage CORS, Firestore indexes, PITR, and TTL policies.
- [**Evergreen Architecture Standards**](./docs/evergreen/README.md) — Authoritative engineering handbook partitioned into 6 domain specs:
  1. [Design System & UI Guidelines](./docs/evergreen/01-DESIGN-SYSTEM-AND-UI.md)
  2. [State Architecture & Frontend Data Flow](./docs/evergreen/02-STATE-MANAGEMENT-AND-FRONTEND-ARCHITECTURE.md)
  3. [API Architecture & External Gateway](./docs/evergreen/03-API-AND-EXTERNAL-GATEWAY.md)
  4. [Backend & Database Schema](./docs/evergreen/04-BACKEND-AND-DATABASE-SCHEMA.md)
  5. [Cross-Cutting Concerns (Auth, Diagnostics, PWA)](./docs/evergreen/05-CROSS-CUTTING-CONCERNS.md)
  6. [Codebase Structure, Style Guide & Testing](./docs/evergreen/06-CODEBASE-STRUCTURE-AND-CONVENTIONS.md)
- **Live Developer Docs (when running):** `/developers`, `/api/v1/openapi.json`, and `/llms.txt`.
