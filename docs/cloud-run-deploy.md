# Cloud Run Production Deployment (Mode A — Scale-to-Zero + Cloud Tasks)

book(ish) supports **dual-target coexistence**:
- **Local / Mac Mini (`com.shelfspace.app` + Tailscale Serve):** `CLOUD_TASKS_QUEUE` is unset; `EnrichmentJobCoordinator` runs enrichment waves in-process with zero Cloud Tasks dependency.
- **Google Cloud Run (Mode A Production):** `CLOUD_TASKS_QUEUE` is set; enrichment jobs persist to Firestore and dispatch OIDC-authenticated HTTP tasks to `POST /api/internal/enrichmentJobs:runWorker` with ~20-minute continuation chaining and `503` retries on `SIGTERM`.

## 1. Least-Privilege Runtime Service Account (ADC)

Create a dedicated Cloud Run runtime service account (e.g. `bookish-runner@ai-studio-project-491616.iam.gserviceaccount.com`) and an invoker service account (e.g. `bookish-tasks-invoker@ai-studio-project-491616.iam.gserviceaccount.com`) rather than using the default Compute Engine service account or a JSON key file:

- `bookish-runner`:
  - `roles/datastore.user` (Firestore read/write)
  - `roles/firebaseauth.viewer` (read-only Firebase Auth `getUser()` lookup for revocation/disabled checks)
  - `roles/storage.objectAdmin` scoped strictly to bucket `gs://ai-studio-project-491616.firebasestorage.app`
  - `roles/cloudtasks.enqueuer` (enqueue enrichment worker tasks)
  - `roles/iam.serviceAccountUser` on `bookish-tasks-invoker` (sign OIDC task tokens)
  - `roles/secretmanager.secretAccessor` scoped to the app secrets below
  - `roles/logging.logWriter` and `roles/errorreporting.writer`
- `bookish-tasks-invoker`:
  - `roles/run.invoker` on the `book-ish` Cloud Run service

## 2. Secret Manager & Environment Configuration

Store private secrets in Secret Manager and mount via `--set-secrets` (never bake them into the image or `VITE_*` variables):
- `GEMINI_API_KEY`
- `BOOKS_API_KEY`
- `HARDCOVER_API_KEY` (if enabled)
- `GOOGLE_MAPS_API_KEY` (server-side Geocoding API only; never exposed in `window.__BOOKISH_PUBLIC_CONFIG__` — the World Map uses the built-in Pan/Zoom Archival Vector Atlas and requires no browser Maps key)

Runtime non-secret environment variables (`--set-env-vars`):
- `NODE_ENV=production`
- `APP_URL=https://<your-cloud-run-or-custom-domain>`
- `FIREBASE_PROJECT_ID=ai-studio-project-491616`
- `FIRESTORE_DATABASE_ID=ai-studio-6fef0e30-0700-498b-b173-2d35028684f8`
- `FIREBASE_STORAGE_BUCKET=ai-studio-project-491616.firebasestorage.app`
- `CLOUD_TASKS_QUEUE=projects/ai-studio-project-491616/locations/us-west1/queues/bookish-enrichment`
- `CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL=bookish-tasks-invoker@ai-studio-project-491616.iam.gserviceaccount.com`
- `ENRICHMENT_WORKER_AUDIENCE=https://bookish.ai.studio`
- `RATE_LIMIT_STORE=firestore`
- `LOG_FORMAT=json`

> **Production Static Serving & Nonce CSP:** `src/server/productionStatic.ts` automatically serves build-time `.br` (Brotli q11) / `.gz` (Gzip 9) pre-compressed static assets (`Vary: Accept-Encoding`), injects `window.__BOOKISH_PUBLIC_CONFIG__` and a per-request cryptographic CSP nonce (`nonce="__CSP_NONCE__"`, zero `'unsafe-inline'` scripts) into `< 8 KB` `dist/index.html`, and returns `404` for `*.map`, `/.vite/*`, and `server.*` paths.

## 3. Automated GitHub Actions Production Deployment (`.github/workflows/deploy.yml`)

Every push/merge to `main` automatically deploys to **`https://bookish.ai.studio`** (Cloud Run service `book-ish` in `us-west1`) once **all 5 required checks** (`verify`, `firestore-emulator`, `docker-smoke`, `playwright-e2e`, and `Secret Scan (Gitleaks + Repo + Client Bundle)`) pass on that commit SHA:

- **Keyless Auth (OIDC):** Uses Workload Identity Federation (`projects/864506295108/locations/global/workloadIdentityPools/github-pool/providers/github-provider`) impersonating `github-deployer@ai-studio-project-491616.iam.gserviceaccount.com`, strictly locked to `assertion.repository == 'NikhilS/shelfspace' && assertion.ref == 'refs/heads/main'`.
- **Artifact Registry:** Pushes immutable digest-pinned images to `us-west1-docker.pkg.dev/ai-studio-project-491616/bookish/app:<short-sha>` (with an automated cleanup policy keeping the latest 10 versions).
- **Manual Deploy / Rollback:** Trigger **Actions → Deploy Production (bookish.ai.studio) → Run workflow** for any verified commit SHA on `main`, or route traffic immediately to a previous Cloud Run revision via `gcloud run services update-traffic book-ish --region=us-west1 --to-revisions=<REVISION>=100 --project=ai-studio-project-491616`.

### Cloud Run Service Flags (`book-ish`, `us-west1`)

```bash
gcloud run deploy book-ish \
  --project=ai-studio-project-491616 \
  --region=us-west1 \
  --image=us-west1-docker.pkg.dev/ai-studio-project-491616/bookish/app:<TAG> \
  --service-account=bookish-runner@ai-studio-project-491616.iam.gserviceaccount.com \
  --port=8080 \
  --cpu-throttling \
  --min-instances=0 \
  --max-instances=2 \
  --max=2 \
  --cpu=1 \
  --memory=1Gi \
  --concurrency=80 \
  --timeout=1800
```

Configure startup/liveness probes:
- **Startup & Readiness Probe:** `GET /api/ready` (`503` while booting or draining, `200` when ready)
- **Liveness Probe:** `GET /api/health` (`200`)

## 4. Storage CORS, Domain Allowlists, Firestore Indexes, PITR & TTLs

1. **Cloud Storage CORS:** Add the deployed Cloud Run / custom domain to `cors.json` and apply:
   ```bash
   gcloud storage buckets update gs://ai-studio-project-491616.firebasestorage.app --cors-file=cors.json
   ```
2. **Domain Allowlists:**
   - Firebase Authentication → Authorized Domains: add the Cloud Run / custom domain alongside `nikhils-mac-mini.tailabd1c3.ts.net` and `localhost`.
3. **Firestore Enterprise Indexes, PITR & Native TTL Policies:**
   - Deploy `firestore.indexes.json` (**26 explicit Firestore Enterprise Edition indexes** using `SPARSE_ANY` sparse density on optional fields + **5 native TTL field overrides**) to database `ai-studio-6fef0e30-0700-498b-b173-2d35028684f8`.
   - Enable Point-in-Time Recovery (PITR) and scheduled daily backups on the Firestore database.
   - Verify Firestore TTL policies on the `expiresAt` Timestamp field for collection groups:
     `oauthTokens`, `oauthAuthCodes`, `tombstones`, `jobs`, and `rateLimits`.
