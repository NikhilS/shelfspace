# Cloud Run Production Deployment (Mode A — Scale-to-Zero + Cloud Tasks)

book(ish) supports **dual-target coexistence**:
- **Local / Mac Mini (`com.shelfspace.app` + Tailscale Serve):** `CLOUD_TASKS_QUEUE` is unset; `EnrichmentJobCoordinator` runs enrichment waves in-process with zero Cloud Tasks dependency.
- **Google Cloud Run (Mode A Production):** `CLOUD_TASKS_QUEUE` is set; enrichment jobs persist to Firestore and dispatch OIDC-authenticated HTTP tasks to `POST /api/internal/enrichment/worker` with ~20-minute continuation chaining and `503` retries on `SIGTERM`.

## 1. Least-Privilege Runtime Service Account (ADC)

Create a dedicated Cloud Run runtime service account (e.g. `bookish-runner@ai-studio-project-491616.iam.gserviceaccount.com`) and an invoker service account (e.g. `bookish-tasks-invoker@ai-studio-project-491616.iam.gserviceaccount.com`) rather than using the default Compute Engine service account or a JSON key file:

- `bookish-runner`:
  - `roles/datastore.user` (Firestore read/write)
  - `roles/storage.objectAdmin` scoped strictly to bucket `gs://ai-studio-project-491616.firebasestorage.app`
  - `roles/cloudtasks.enqueuer` (enqueue enrichment worker tasks)
  - `roles/iam.serviceAccountUser` on `bookish-tasks-invoker` (sign OIDC task tokens)
  - `roles/secretmanager.secretAccessor` scoped to the app secrets below
  - `roles/logging.logWriter` and `roles/errorreporting.writer`
- `bookish-tasks-invoker`:
  - `roles/run.invoker` on the `bookish` Cloud Run service

## 2. Secret Manager & Environment Configuration

Store private secrets in Secret Manager and mount via `--set-secrets` (never bake them into the image or `VITE_*` variables):
- `GEMINI_API_KEY`
- `BOOKS_API_KEY`
- `HARDCOVER_API_KEY` (if enabled)
- `GOOGLE_MAPS_API_KEY` (server-side only; never exposed in `window.__BOOKISH_PUBLIC_CONFIG__`)

Runtime non-secret environment variables (`--set-env-vars`):
- `NODE_ENV=production`
- `APP_URL=https://<your-cloud-run-or-custom-domain>`
- `FIREBASE_PROJECT_ID=ai-studio-project-491616`
- `FIRESTORE_DATABASE_ID=ai-studio-6fef0e30-0700-498b-b173-2d35028684f8`
- `FIREBASE_STORAGE_BUCKET=ai-studio-project-491616.firebasestorage.app`
- `VITE_GOOGLE_MAPS_API_KEY=<HTTP-referrer-restricted browser key>`
- `CLOUD_TASKS_QUEUE=projects/ai-studio-project-491616/locations/us-central1/queues/bookish-enrichment`
- `CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL=bookish-tasks-invoker@ai-studio-project-491616.iam.gserviceaccount.com`
- `ENRICHMENT_WORKER_AUDIENCE=https://<your-cloud-run-or-custom-domain>`
- `RATE_LIMIT_STORE=firestore`
- `LOG_FORMAT=json`

## 3. Recommended Cloud Run Service Flags

```bash
gcloud run deploy bookish \
  --project=ai-studio-project-491616 \
  --region=us-central1 \
  --image=us-central1-docker.pkg.dev/ai-studio-project-491616/bookish/app:<TAG> \
  --service-account=bookish-runner@ai-studio-project-491616.iam.gserviceaccount.com \
  --cpu-throttling \
  --min-instances=0 \
  --max-instances=2 \
  --cpu=1 \
  --memory=1Gi \
  --concurrency=80 \
  --timeout=1800 \
  --allow-unauthenticated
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
   - Browser Google Maps key (`VITE_GOOGLE_MAPS_API_KEY`): restrict by HTTP referrer to the same explicit origins.
3. **Firestore Indexes, PITR & Native TTL Policies:**
   - Deploy `firestore.indexes.json` to database `ai-studio-6fef0e30-0700-498b-b173-2d35028684f8`.
   - Enable Point-in-Time Recovery (PITR) and scheduled daily backups on the Firestore database.
   - Enable Firestore TTL policies on the `expiresAt` Timestamp field for collection groups:
     `oauthTokens`, `oauthAuthCodes`, `tombstones`, `jobs`, and `rateLimits`.
