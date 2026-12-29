// @vitest-environment node
import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {PassThrough} from 'node:stream';
import {getPublicRuntimeConfigFromEnv, validateRuntimeEnv} from './config/env';
import {createApiApp, type LoadedBackendModules} from './createApiApp';
import {
  createServerLogger,
  parseCloudTraceContext,
  reportServerError,
  requestLogContextMiddleware,
} from './logging/logger';
import {
  createFirestoreRateLimitStore,
  createRateLimiter,
} from './middleware/securityGateway';
import {
  injectPublicRuntimeConfigHtml,
  mountProductionStaticRoutes,
} from './productionStatic';
import {createRuntimeLifecycle} from './runtimeLifecycle';
import {
  EnrichmentJobCoordinatorService,
  type CloudTasksConfig,
  type EnrichmentWorkerTaskPayload,
} from './services/enrichment-job-coordinator';
import {buildValidStoredBookFixture} from '../schemas/schemaCompliance';
import * as adminModule from './services/firebaseAdmin';
import {enrichmentOrchestrator} from './services/metadata';
import {createFakeFirestore, type FakeFirestore} from './testing/fakeFirestore';

interface RunningServer {
  server: http.Server;
  baseUrl: string;
  close: () => Promise<void>;
}

async function startHttpServer(
  app: http.RequestListener,
  port = 0,
): Promise<RunningServer> {
  const server = http.createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve();
    });
  });
  const addr = server.address() as AddressInfo;
  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>(resolve => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

describe('Phase 1 Cloud Run Lifecycle, Public Config Injection, Logging & Mode A Cloud Tasks', () => {
  let running: RunningServer | null = null;
  let fake: FakeFirestore;
  const savedEnv = {...process.env};

  beforeEach(() => {
    vi.restoreAllMocks();
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);
  });

  afterEach(async () => {
    if (running) {
      await running.close();
      running = null;
    }
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, savedEnv);
  });

  it('validates dynamic PORT=8080, HOST defaults, Cloud Tasks env requirements, and rejects malformed env without leaking secrets', () => {
    const cloudRunEnv = validateRuntimeEnv({
      NODE_ENV: 'production',
      PORT: '8080',
      K_SERVICE: 'bookish',
      APP_URL: 'https://bookish.example.org',
      CLOUD_TASKS_QUEUE:
        'projects/ai-studio-project-491616/locations/us-central1/queues/enrichment',
      CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL:
        'invoker@ai-studio-project-491616.iam.gserviceaccount.com',
    });
    expect(cloudRunEnv.port).toBe(8080);
    expect(cloudRunEnv.host).toBe('0.0.0.0');
    expect(cloudRunEnv.isCloudRun).toBe(true);
    expect(cloudRunEnv.logFormat).toBe('json');

    const localMacEnv = validateRuntimeEnv({
      NODE_ENV: 'development',
    });
    expect(localMacEnv.port).toBe(3000);
    expect(localMacEnv.host).toBe('127.0.0.1');
    expect(localMacEnv.cloudTasksQueue).toBeUndefined();

    expect(() =>
      validateRuntimeEnv({
        PORT: '99999',
      }),
    ).toThrow(/PORT/);

    expect(() =>
      validateRuntimeEnv({
        APP_URL: 'ftp://invalid.example.com',
      }),
    ).toThrow(/APP_URL/);

    expect(() =>
      validateRuntimeEnv({
        FIREBASE_SERVICE_ACCOUNT_KEY: 'not-json-super-secret-value',
      }),
    ).toThrow(/FIREBASE_SERVICE_ACCOUNT_KEY/);

    expect(() =>
      validateRuntimeEnv({
        CLOUD_TASKS_QUEUE: 'enrichment',
      }),
    ).toThrow(/CLOUD_TASKS_LOCATION/);
  });

  it('injects XSS-escaped window.__BOOKISH_PUBLIC_CONFIG__ on BOTH / and /index.html while strictly excluding private keys', async () => {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'shelfspace-cfg-'));
    try {
      fs.writeFileSync(
        path.join(tmpDist, 'index.html'),
        '<!doctype html><html><head><title>book(ish)</title></head><body><div id="root"></div></body></html>',
      );

      const envSample: NodeJS.ProcessEnv = {
        VITE_GOOGLE_MAPS_API_KEY: 'retired-browser-maps-key-do-not-inject',
        FIREBASE_PROJECT_ID: 'staging-proj-123</script><script>alert(1)&',
        FIREBASE_WEB_API_KEY: 'public-web-api-key',
        // Private server secrets that must NEVER appear in client HTML:
        GOOGLE_MAPS_API_KEY: 'PRIVATE_SERVER_MAPS_SECRET_DO_NOT_LEAK',
        GEMINI_API_KEY: 'PRIVATE_GEMINI_SECRET_DO_NOT_LEAK',
        BOOKS_API_KEY: 'PRIVATE_BOOKS_SECRET_DO_NOT_LEAK',
        FIREBASE_SERVICE_ACCOUNT_KEY:
          '{"private_key":"PRIVATE_SA_KEY_DO_NOT_LEAK"}',
      };

      const app = createApiApp({isProd: true});
      mountProductionStaticRoutes(app, {
        distPath: tmpDist,
        getPublicRuntimeConfig: () => getPublicRuntimeConfigFromEnv(envSample),
      });
      running = await startHttpServer(app);

      for (const route of ['/', '/index.html', '/library/lib-1']) {
        const res = await fetch(`${running.baseUrl}${route}`);
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toContain('no-store');
        const html = await res.text();
        expect(html).toContain('window.__BOOKISH_PUBLIC_CONFIG__=');
        expect(html).toContain('public-web-api-key');
        // XSS escape verification
        expect(html).toContain(
          'staging-proj-123\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u0026',
        );
        expect(html).not.toContain('</script><script>alert(1)');
        // Retired browser Maps key and private keys MUST NOT leak
        expect(html).not.toContain('retired-browser-maps-key-do-not-inject');
        expect(html).not.toContain('PRIVATE_SERVER_MAPS_SECRET_DO_NOT_LEAK');
        expect(html).not.toContain('PRIVATE_GEMINI_SECRET_DO_NOT_LEAK');
        expect(html).not.toContain('PRIVATE_BOOKS_SECRET_DO_NOT_LEAK');
        expect(html).not.toContain('PRIVATE_SA_KEY_DO_NOT_LEAK');
      }

      // Direct unit check on U+2028 / U+2029 line separator escaping
      const escapedHtml = injectPublicRuntimeConfigHtml('<head></head>', {
        firebase: {projectId: 'a\u2028b\u2029c'},
      });
      expect(escapedHtml).toContain('a\\u2028b\\u2029c');
    } finally {
      fs.rmSync(tmpDist, {recursive: true, force: true});
    }
  });

  it('transitions /api/ready (503 -> 200 -> 503), emits server:draining on SSE, releases Firestore job leases without cancelling, and drains in <8s', async () => {
    const lifecycle = createRuntimeLifecycle({initialState: 'booting'});
    const coordinator = new EnrichmentJobCoordinatorService('worker-drain-1');

    // Seed books for lib-drain and hold enrichmentOrchestrator.run open until SIGTERM AbortSignal fires
    fake.seedDoc(
      'libraries/lib-drain/books/b1',
      buildValidStoredBookFixture({id: 'b1', title: 'Book 1', author: 'A'}),
    );
    fake.seedDoc(
      'libraries/lib-drain/books/b2',
      buildValidStoredBookFixture({id: 'b2', title: 'Book 2', author: 'B'}),
    );
    vi.spyOn(enrichmentOrchestrator, 'run').mockImplementation(
      async params =>
        new Promise(resolve => {
          const finish = () =>
            resolve({
              plan: {
                requestedKinds: params.requestedKinds,
                effectiveKinds: params.requestedKinds,
                stages: [],
                tasksByBookId: new Map(),
                totalTasks: 2,
                targetBookIds: ['b1', 'b2'],
                skippedSatisfiedBookIds: [],
              },
              books: params.books,
              taskCounters: {
                totalTasks: 2,
                settledTasks: 0,
                enrichedTasks: 0,
                notApplicableTasks: 0,
                unresolvedTasks: 0,
                failedTasks: 0,
              },
              dagStages: [],
              settledTaskKeys: [],
              completedBookIds: [],
              previewPatches: [],
              checkpointed: false,
              aborted: true,
            });
          if (params.signal?.aborted) {
            finish();
            return;
          }
          params.signal?.addEventListener('abort', finish, {once: true});
        }),
    );

    const mockModules: LoadedBackendModules = {
      trpcMiddleware: (_req, res) => {
        res.status(200).json({});
      },
      extractTokenFromHeader: (h?: string) =>
        h?.startsWith('Bearer ') ? h.slice(7) : null,
      verifyIdToken: vi.fn(async () => ({
        uid: 'u1',
        email: 'editor@example.com',
      })),
      getAllowlistPermissions: vi.fn(async () => ({
        isAppAllowed: true,
        isAdmin: false,
        hasAiPlan: true,
      })),
      verifyLibraryAccess: vi.fn(async () => true),
      enrichmentJobCoordinator: coordinator,
    };

    const app = createApiApp({
      isProd: true,
      lifecycle,
      loadBackendModules: async () => mockModules,
      sseHeartbeatIntervalMs: 60_000,
    });
    running = await startHttpServer(app);

    // 1. Pre-init readiness returns 503 while /api/health returns 200
    const preReady = await fetch(`${running.baseUrl}/api/ready`);
    expect(preReady.status).toBe(503);
    const health = await fetch(`${running.baseUrl}/api/health`);
    expect(health.status).toBe(200);

    // 2. Flip to ready -> 200
    lifecycle.markReady();
    const readyRes = await fetch(`${running.baseUrl}/api/ready`);
    expect(readyRes.status).toBe(200);
    expect(await readyRes.json()).toEqual({status: 'ready'});

    // 3. Start a local in-process enrichment job (CLOUD_TASKS_QUEUE unset)
    delete process.env.CLOUD_TASKS_QUEUE;
    const jobSnap = await coordinator.startJob(
      'u1',
      'editor@example.com',
      {
        libraryId: 'lib-drain',
        enrichmentTypes: ['geo'],
        bookIds: ['b1', 'b2'],
      },
      {skipAccessCheck: true},
    );
    expect(jobSnap.status).toBe('running');

    // 4. Open a live SSE stream
    const streamRes = await fetch(
      `${running.baseUrl}/api/internal/libraries/lib-drain/enrichmentJobs:stream`,
      {headers: {Authorization: 'Bearer ok-token'}},
    );
    expect(streamRes.status).toBe(200);
    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();
    const firstChunk = await reader.read();
    expect(decoder.decode(firstChunk.value)).toContain('event: job:snapshot');
    expect(lifecycle.getActiveSseStreamCount()).toBe(1);

    // 5. Trigger SIGTERM graceful drain
    const drainStartMs = Date.now();
    const drainPromise = lifecycle.beginDrain({
      reason: 'sigterm',
      server: running.server,
      timeoutMs: 7_500,
      releaseLeases: () => coordinator.releaseActiveLeasesForShutdown(),
    });

    // SSE stream must receive `event: server:draining` and close promptly
    let remainingText = '';
    for (;;) {
      const next = await reader.read();
      if (next.value) {
        remainingText += decoder.decode(next.value, {stream: true});
      }
      if (next.done) {
        break;
      }
    }
    expect(remainingText).toContain('event: server:draining');

    const summary = await drainPromise;
    expect(Date.now() - drainStartMs).toBeLessThan(8_000);
    expect(summary.sseStreamsClosed).toBe(1);
    expect(summary.leaseReleaseOk).toBe(true);
    expect(lifecycle.isDraining()).toBe(true);
    expect(lifecycle.isReady()).toBe(false);

    // 6. Firestore job doc must remain `running` with released lease (`leaseExpiresAtMs: 0`) so another instance resumes immediately!
    const storedJob = fake.inspectDoc(
      `libraries/lib-drain/jobs/${jobSnap.jobId}`,
    );
    expect(storedJob).toBeDefined();
    expect(storedJob?.status).toBe('running');
    expect(storedJob?.leaseOwnerId).toBeUndefined();
    expect(storedJob?.leaseExpiresAtMs).toBe(0);
    expect(storedJob?.pendingBookIds).toEqual(['b1', 'b2']);
  });

  it('supports Mode A Cloud Tasks OIDC worker auth, ~20m continuation chaining, 503 retry on SIGTERM, and local Mac in-process fallback', async () => {
    process.env.CLOUD_TASKS_QUEUE =
      'projects/ai-studio-project-491616/locations/us-central1/queues/bookish-enrichment';
    process.env.APP_URL = 'https://bookish.example.org';
    process.env.CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL =
      'tasks-invoker@ai-studio-project-491616.iam.gserviceaccount.com';

    const dispatched: Array<{
      payload: EnrichmentWorkerTaskPayload;
      config: CloudTasksConfig;
    }> = [];
    const coordinator = new EnrichmentJobCoordinatorService('worker-mode-a');
    coordinator.setTaskDispatcherForTesting({
      dispatchEnrichmentTask: async (payload, config) => {
        dispatched.push({payload, config});
        return {
          taskName: `tasks/t-${dispatched.length}`,
          targetUrl: config.targetUrl,
          payload,
        };
      },
    });

    fake.seedDoc(
      'libraries/lib-mode-a/books/b1',
      buildValidStoredBookFixture({id: 'b1', title: 'Book 1', author: 'A'}),
    );
    fake.seedDoc(
      'libraries/lib-mode-a/books/b2',
      buildValidStoredBookFixture({id: 'b2', title: 'Book 2', author: 'B'}),
    );
    fake.seedDoc(
      'libraries/lib-local-mac/books/b-local-1',
      buildValidStoredBookFixture({
        id: 'b-local-1',
        title: 'Local Book',
        author: 'A',
      }),
    );
    let processedBatches = 0;
    vi.spyOn(enrichmentOrchestrator, 'run').mockImplementation(async params => {
      processedBatches++;
      const unsettledBooks = params.books.filter(
        b => !params.settledTaskKeys?.has(`${b.id}:genre`),
      );
      const firstBook = unsettledBooks[0];
      const shouldCheckpoint =
        typeof params.maxRunMs === 'number' &&
        params.maxRunMs <= 50 &&
        unsettledBooks.length > 1;
      const booksProcessedNow = shouldCheckpoint
        ? firstBook
          ? [firstBook]
          : []
        : unsettledBooks;
      const newlySettled = booksProcessedNow.map(b => `${b.id}:genre`);
      const allSettled = [
        ...Array.from(params.settledTaskKeys ?? []),
        ...newlySettled,
      ];
      const taskCounters = {
        totalTasks: params.books.length,
        settledTasks: allSettled.length,
        enrichedTasks: allSettled.length,
        notApplicableTasks: 0,
        unresolvedTasks: 0,
        failedTasks: 0,
      };
      const dagStages = [
        {
          stageIndex: 0,
          kinds: ['genre' as const],
          status: shouldCheckpoint
            ? ('running' as const)
            : ('completed' as const),
          totalTasks: params.books.length,
          settledTasks: allSettled.length,
          enrichedTasks: allSettled.length,
        },
      ];
      if (booksProcessedNow.length > 0) {
        await params.onBatchCommitted?.({
          report: {
            stageIndex: 0,
            kind: 'genre',
            processedCount: booksProcessedNow.length,
            notApplicableCount: 0,
            unresolvedCount: 0,
            failedCount: 0,
            previewPatches: booksProcessedNow.map(b => ({
              id: b.id,
              primaryGenre: 'Fiction',
            })),
            bookUpdates: booksProcessedNow.map(b => ({
              bookId: b.id,
              kind: 'genre',
              outcome: 'enriched',
            })),
          },
          newlySettledTaskKeys: newlySettled,
          newlyCompletedBookIds: booksProcessedNow.map(b => b.id),
          taskCounters,
          dagStages,
          backpressure: [],
        });
      }
      return {
        plan: {
          requestedKinds: ['genre'],
          effectiveKinds: ['genre'],
          stages: [],
          tasksByBookId: new Map(),
          totalTasks: params.books.length,
          targetBookIds: params.books.map(b => b.id),
          skippedSatisfiedBookIds: [],
        },
        books: params.books,
        taskCounters,
        dagStages,
        settledTaskKeys: allSettled,
        completedBookIds: allSettled.map(k => k.split(':')[0]),
        previewPatches: [],
        checkpointed: shouldCheckpoint,
        aborted: false,
      };
    });

    const lifecycle = createRuntimeLifecycle({initialState: 'ready'});
    const mockModules: LoadedBackendModules = {
      trpcMiddleware: (_req, res) => {
        res.status(200).json({});
      },
      extractTokenFromHeader: () => null,
      verifyIdToken: async () => null,
      getAllowlistPermissions: async () => ({
        isAppAllowed: false,
        isAdmin: false,
        hasAiPlan: false,
      }),
      verifyLibraryAccess: async () => false,
      enrichmentJobCoordinator: coordinator,
    };

    const app = createApiApp({
      isProd: true,
      lifecycle,
      loadBackendModules: async () => mockModules,
      verifyWorkerOidcToken: async authHeader => {
        if (!authHeader) {
          return {ok: false, status: 401, error: 'Missing OIDC token'};
        }
        if (authHeader === 'Bearer wrong-sa') {
          return {ok: false, status: 403, error: 'Unauthorized SA'};
        }
        if (authHeader === 'Bearer valid-oidc') {
          return {
            ok: true,
            email:
              'tasks-invoker@ai-studio-project-491616.iam.gserviceaccount.com',
          };
        }
        return {ok: false, status: 401, error: 'Invalid OIDC token'};
      },
    });
    running = await startHttpServer(app);

    // 1. In Mode A, startJob persists unleased job & dispatches Cloud Task (does NOT execute in-process!)
    const started = await coordinator.startJob(
      'u1',
      'editor@example.com',
      {
        libraryId: 'lib-mode-a',
        enrichmentTypes: ['genre'],
        bookIds: ['b1', 'b2'],
      },
      {skipAccessCheck: true},
    );
    expect(started.status).toBe('running');
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.payload).toEqual({
      libraryId: 'lib-mode-a',
      jobId: started.jobId,
      continuationCount: 0,
    });
    expect(dispatched[0]?.config.targetUrl).toBe(
      'https://bookish.example.org/api/internal/enrichmentJobs:runWorker',
    );
    expect(processedBatches).toBe(0);

    // 2. Worker endpoint enforces OIDC 401 / 403
    const noAuth = await fetch(
      `${running.baseUrl}/api/internal/enrichmentJobs:runWorker`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({libraryId: 'lib-mode-a', jobId: started.jobId}),
      },
    );
    expect(noAuth.status).toBe(401);

    const wrongSa = await fetch(
      `${running.baseUrl}/api/internal/enrichmentJobs:runWorker`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer wrong-sa',
        },
        body: JSON.stringify({libraryId: 'lib-mode-a', jobId: started.jobId}),
      },
    );
    expect(wrongSa.status).toBe(403);

    // 3. First worker task hits soft time budget after book 1 and chains a continuation task!
    const firstExec = await fetch(
      `${running.baseUrl}/api/internal/enrichmentJobs:runWorker`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-oidc',
        },
        body: JSON.stringify({
          libraryId: 'lib-mode-a',
          jobId: started.jobId,
          continuationCount: 0,
          maxRunMs: 15,
        }),
      },
    );
    expect(firstExec.status).toBe(200);
    const firstBody = (await firstExec.json()) as {
      outcome: string;
      continuationCount?: number;
    };
    expect(firstBody.outcome).toBe('continued');
    expect(firstBody.continuationCount).toBe(1);
    expect(dispatched).toHaveLength(2);
    expect(dispatched[1]?.payload).toEqual({
      libraryId: 'lib-mode-a',
      jobId: started.jobId,
      continuationCount: 1,
    });

    // 4. Second (continuation) worker task finishes remaining book 2 cleanly!
    const secondExec = await fetch(
      `${running.baseUrl}/api/internal/enrichmentJobs:runWorker`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-oidc',
        },
        body: JSON.stringify({
          libraryId: 'lib-mode-a',
          jobId: started.jobId,
          continuationCount: 1,
          maxRunMs: 5_000,
        }),
      },
    );
    expect(secondExec.status).toBe(200);
    const secondBody = (await secondExec.json()) as {outcome: string};
    expect(secondBody.outcome).toBe('completed');
    expect(processedBatches).toBe(2);

    // 5. While draining (SIGTERM), worker endpoint immediately rejects with 503 so Cloud Tasks retries!
    await lifecycle.beginDrain({reason: 'sigterm'});
    const drainingRes = await fetch(
      `${running.baseUrl}/api/internal/enrichmentJobs:runWorker`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-oidc',
        },
        body: JSON.stringify({libraryId: 'lib-mode-a', jobId: started.jobId}),
      },
    );
    expect(drainingRes.status).toBe(503);

    // 6. Local Mac Mini fallback (CLOUD_TASKS_QUEUE unset) runs in-process with zero Cloud Tasks dispatches
    delete process.env.CLOUD_TASKS_QUEUE;
    const localCoordinator = new EnrichmentJobCoordinatorService('worker-mac');
    const localDispatchSpy = vi.fn();
    localCoordinator.setTaskDispatcherForTesting({
      dispatchEnrichmentTask: localDispatchSpy,
    });
    const localJob = await localCoordinator.startJob(
      'u1',
      'editor@example.com',
      {
        libraryId: 'lib-local-mac',
        enrichmentTypes: ['genre'],
        bookIds: ['b-local-1'],
      },
      {skipAccessCheck: true},
    );
    await vi.waitFor(async () => {
      const status = await localCoordinator.getJobStatus('lib-local-mac');
      expect(status?.status).toBe('completed');
      expect(status?.jobId).toBe(localJob.jobId);
    });
    expect(localDispatchSpy).not.toHaveBeenCalled();
  });

  it('formats GCP Cloud Logging severity, X-Cloud-Trace-Context correlation, Cloud Error Reporting events, and shared Firestore rate limiting', async () => {
    const trace = parseCloudTraceContext(
      '105445aa7843bc8bf206b120001000/42;o=1',
      'ai-studio-project-491616',
    );
    expect(trace.traceResource).toBe(
      'projects/ai-studio-project-491616/traces/105445aa7843bc8bf206b120001000',
    );
    expect(trace.spanId).toBe('42');
    expect(trace.traceSampled).toBe(true);

    const lines: string[] = [];
    const stream = new PassThrough();
    stream.on('data', (chunk: Buffer) => {
      lines.push(chunk.toString('utf-8'));
    });
    const logger = createServerLogger({level: 'info', destination: stream});

    const mockReq = {
      method: 'POST',
      path: '/trpc/book.create',
      headers: {
        'x-cloud-trace-context': 'abcdef0123456789abcdef0123456789/7;o=1',
      },
    } as unknown as Parameters<typeof requestLogContextMiddleware>[0];

    requestLogContextMiddleware(
      mockReq,
      {} as Parameters<typeof requestLogContextMiddleware>[1],
      () => {
        logger.info({token: 'secret-jwt-value'}, 'Request processed');
        reportServerError(
          new Error('Boom failure'),
          {user: 'u1', procedure: 'book.create'},
          logger,
        );
      },
    );

    const parsedLogs = lines
      .join('')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line) as Record<string, unknown>);
    expect(parsedLogs).toHaveLength(2);
    expect(parsedLogs[0]?.severity).toBe('INFO');
    expect(parsedLogs[0]?.['logging.googleapis.com/trace']).toContain(
      'abcdef0123456789abcdef0123456789',
    );
    expect(parsedLogs[0]?.token).toBe('[REDACTED]');
    expect(parsedLogs[1]?.severity).toBe('ERROR');
    expect(parsedLogs[1]?.['@type']).toBe(
      'type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent',
    );

    // Shared Firestore-backed rate limit store shares counts across independent replica middlewares
    const sharedStore = createFirestoreRateLimitStore();
    const replica1Limiter = createRateLimiter({
      windowMs: 60_000,
      maxRequests: 2,
      keyPrefix: 'shared-test',
      store: sharedStore,
    });
    const replica2Limiter = createRateLimiter({
      windowMs: 60_000,
      maxRequests: 2,
      keyPrefix: 'shared-test',
      store: sharedStore,
    });

    const runLimiter = (limiter: ReturnType<typeof createRateLimiter>) =>
      new Promise<{allowed: boolean; status?: number}>(resolve => {
        const req = {ip: '203.0.113.10'} as unknown as Parameters<
          typeof limiter
        >[0];
        const res = {
          setHeader: vi.fn(),
          status: (code: number) => ({
            json: () => resolve({allowed: false, status: code}),
          }),
        } as unknown as Parameters<typeof limiter>[1];
        limiter(req, res, () => resolve({allowed: true}));
      });

    expect((await runLimiter(replica1Limiter)).allowed).toBe(true);
    expect((await runLimiter(replica2Limiter)).allowed).toBe(true);
    const third = await runLimiter(replica1Limiter);
    expect(third.allowed).toBe(false);
    expect(third.status).toBe(429);
  });
});
