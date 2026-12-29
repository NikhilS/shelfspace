// @vitest-environment node
import type http from 'node:http';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {FieldValue, Timestamp} from 'firebase-admin/firestore';
import {TRPCError} from '@trpc/server';
import * as firebaseAdmin from './services/firebaseAdmin';
import {createFakeFirestore, type FakeFirestore} from './testing/fakeFirestore';
import {createApiApp} from './createApiApp';
import {
  createMemoryRateLimitStore,
  type RateLimitStore,
} from './middleware/securityGateway';
import {
  clearAllowlistCache,
  getAllowlistPermissions,
} from './auth/allowlistService';
import {libraryMetadataCache} from './services/library/libraryMetadataCache';
import type {enrichmentJobCoordinator as EnrichmentJobCoordinatorType} from './services/enrichment-job-coordinator';
import * as libraryService from './services/library';
import * as bookService from './services/book';
import * as deduplicationService from './services/deduplication';
import {deleteOwnedCoverBlobs} from './services/library/coverStorageCleanup';
import {EmbeddingMetadataProvider} from './services/metadata/providers/EmbeddingMetadataProvider';
import {SynopsisMetadataProvider} from './services/metadata/providers/SynopsisMetadataProvider';
import {AuthorBioMetadataProvider} from './services/metadata/providers/AuthorBioMetadataProvider';
import {
  defaultCloudTasksDispatcher,
  EnrichmentJobCoordinatorService,
} from './services/enrichment-job-coordinator';
import {globalProviderGovernor} from './services/scheduler';
import {
  enrichmentJobConverter,
  persistJobSnapshotToFirestore,
  tryClaimExpiredRemoteJob,
} from './services/enrichment-job-coordinator/jobStore';
import {appRouter} from './trpc/routers';
import type {SecurityContext} from './auth/types';
import {OauthService} from './services/oauth';

function startTestServer(app: ReturnType<typeof createApiApp>): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to resolve bound port'));
        return;
      }
      resolve({server, baseUrl: `http://127.0.0.1:${addr.port}`});
    });
    server.once('error', reject);
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise(resolve => {
    server.close(() => resolve());
  });
}

describe('Post-Audit Hardening Regressions (Server P1 & P2)', () => {
  let fake: FakeFirestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(firebaseAdmin, 'getAdminDb').mockReturnValue(created.db);
    libraryMetadataCache.clear();
    clearAllowlistCache();
  });

  afterEach(() => {
    delete process.env.CLOUD_TASKS_QUEUE;
    delete process.env.CLOUD_TASKS_LOCATION;
    delete process.env.CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL;
    delete process.env.APP_URL;
  });

  it('P1-1 & P3-2: library.getCollaborators blocks viewers/editors with FORBIDDEN and missing ownerId falls back to unknown_owner', async () => {
    fake.seedDoc('libraries/lib-pii', {
      name: 'Private Shelf',
      ownerId: 'u-owner',
      access: {
        'owner@example.com': 'owner',
        'editor@example.com': 'editor',
        'viewer@example.com': 'viewer',
        'secret@example.com': 'editor',
      },
    });

    const makeCtx = (uid: string, email: string): SecurityContext => ({
      req: {} as SecurityContext['req'],
      res: {
        setHeader: vi.fn(),
        getHeader: vi.fn(),
      } as unknown as SecurityContext['res'],
      user: {uid, email},
      authSource: 'firebase',
      isAppAllowed: true,
      isAdmin: false,
      allowAdminOverride: false,
      hasAiPlan: false,
    });

    await expect(
      appRouter
        .createCaller(makeCtx('u-viewer', 'viewer@example.com'))
        .collaborators.list({libraryId: 'lib-pii'}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});

    await expect(
      appRouter
        .createCaller(makeCtx('u-editor', 'editor@example.com'))
        .collaborators.list({libraryId: 'lib-pii'}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});

    const ownerRes = await appRouter
      .createCaller(makeCtx('u-owner', 'owner@example.com'))
      .collaborators.list({libraryId: 'lib-pii'});
    expect(ownerRes.collaborators.map(c => c.email)).toContain(
      'secret@example.com',
    );

    // Corrupted legacy library missing ownerId must NOT promote arbitrary caller to owner
    fake.seedDoc('libraries/lib-corrupt', {
      name: 'Orphan Legacy Shelf',
      access: {'realowner@example.com': 'owner'},
    });
    await expect(
      libraryService.verifyLibraryAccess(
        'u-intruder',
        'intruder@example.com',
        'lib-corrupt',
        'viewer',
      ),
    ).rejects.toMatchObject({code: 'FORBIDDEN'});
  });

  it('P2-2: deleteOwnedCoverBlobs ignores malformed percent-encoded URLs without throwing URIError', async () => {
    const res = await deleteOwnedCoverBlobs('lib-1', [
      'https://storage.googleapis.com/my-bucket/libraries/lib-1/%ZZbroken.png',
      'https://firebasestorage.googleapis.com/v0/b/my-bucket/o/libraries%2Flib-1%2F%E0%A4%A.jpg',
    ]);
    expect(res.deletedPaths).toEqual([]);
  });

  it('P1-3: bookService.syncChanges drains 550 books sharing the exact same nanosecond Timestamp with zero drops or loops', async () => {
    fake.seedDoc('libraries/lib-ties', {
      name: 'Tie Boundary Shelf',
      ownerId: 'u1',
      bookCount: 550,
    });

    const tiedTs = new Timestamp(1_750_000_000, 123_456_789);
    for (let i = 1; i <= 550; i++) {
      const id = `book_${String(i).padStart(4, '0')}`;
      fake.seedDoc(`libraries/lib-ties/books/${id}`, {
        id,
        title: `Title ${i}`,
        author: 'Author',
        updatedAt: tiedTs,
      });
    }

    const page1 = await bookService.syncChanges('u1', 'lib-ties', {
      sinceUpdatedAtMs: tiedTs.toMillis() - 10_000,
    });
    expect(page1.upsertedBooks).toHaveLength(500);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursorDocId).toBe('book_0500');
    expect(page1.nextCursorSeconds).toBe(1_750_000_000);
    expect(page1.nextCursorNanos).toBe(123_456_789);

    const page2 = await bookService.syncChanges('u1', 'lib-ties', {
      sinceUpdatedAtMs: page1.nextCursorMs!,
      exactCursor: true,
      cursorDocId: page1.nextCursorDocId,
      cursorUpdatedAtSeconds: page1.nextCursorSeconds,
      cursorUpdatedAtNanos: page1.nextCursorNanos,
    });
    expect(page2.upsertedBooks).toHaveLength(50);
    expect(page2.hasMore).toBe(false);

    const combinedIds = new Set([
      ...page1.upsertedBooks.map(b => b.id),
      ...page2.upsertedBooks.map(b => b.id),
    ]);
    expect(combinedIds.size).toBe(550);
    expect(combinedIds.has('book_0501')).toBe(true);
    expect(combinedIds.has('book_0550')).toBe(true);
  });

  it('P1-4: resetMetadata("genre") preserves unrelated skippedProviders instead of wiping them', async () => {
    fake.seedDoc('libraries/lib-reset', {
      name: 'Reset Shelf',
      ownerId: 'u1',
      bookCount: 1,
    });
    fake.seedDoc('libraries/lib-reset/books/b1', {
      id: 'b1',
      title: 'Dune',
      author: 'Frank Herbert',
      primaryGenre: 'Science Fiction',
      skippedProviders: ['Wikipedia', 'Hardcover'],
    });

    await libraryService.resetMetadata(
      'u1',
      'owner@example.com',
      'lib-reset',
      'genre',
      {skipAccessCheck: true},
    );

    const updated = fake.inspectDoc('libraries/lib-reset/books/b1');
    expect(updated?.primaryGenre).toBeUndefined();
    expect(updated?.skippedProviders).toEqual(['Wikipedia', 'Hardcover']);
  });

  it('P2-8: live Embedding, Synopsis, and AuthorBio providers write FieldValue.serverTimestamp() onto /bookDetails', () => {
    const sampleBook = {id: 'b1', title: 'Dune', author: 'Frank Herbert'};
    const ctx = {
      book: sampleBook,
      existingStatus: {},
      existingDetailsMeta: {},
      nowIso: '2026-06-01T00:00:00.000Z',
    };

    const embPatch = new EmbeddingMetadataProvider().toPersistencePatch({
      ...ctx,
      value: [0.1, 0.2],
    });
    const synPatch = new SynopsisMetadataProvider().toPersistencePatch({
      ...ctx,
      value: 'Desert planet.',
    });
    const bioPatch = new AuthorBioMetadataProvider().toPersistencePatch({
      ...ctx,
      value: 'American sci-fi author.',
    });

    for (const patch of [embPatch, synPatch, bioPatch]) {
      expect(patch.detailsUpdate?.updatedAt).toEqual(
        FieldValue.serverTimestamp(),
      );
      expect(typeof patch.detailsUpdate?.updatedAt).not.toBe('string');
    }
  });

  it('P1-7 & P2-9: batchUpsert deduplicates/transactionalizes deletes (no double-decrement), and mergeBookCluster stays below 500 writes', async () => {
    fake.seedDoc('libraries/lib-del', {
      name: 'Delete Shelf',
      ownerId: 'u1',
      bookCount: 2,
    });
    fake.seedDoc('libraries/lib-del/books/b1', {
      id: 'b1',
      title: 'One',
      author: 'A',
    });
    fake.seedDoc('libraries/lib-del/books/b2', {
      id: 'b2',
      title: 'Two',
      author: 'B',
    });

    // Duplicate delete ops within a single request + concurrent delete call must decrement bookCount only once per book
    const [res1, res2] = await Promise.all([
      bookService.batchUpsert('u1', {
        libraryId: 'lib-del',
        operations: [
          {type: 'delete', bookId: 'b1'},
          {type: 'delete', bookId: 'b1'},
        ],
      }),
      bookService.batchUpsert('u1', {
        libraryId: 'lib-del',
        operations: [{type: 'delete', bookId: 'b1'}],
      }),
    ]);

    expect(res1.deleted + res2.deleted).toBe(1);
    expect(fake.inspectDoc('libraries/lib-del')?.bookCount).toBe(1);

    // mergeBookCluster with 80 duplicates + 200 reviews stays safely under Firestore 500-op tx limit
    fake.seedDoc('libraries/lib-merge', {
      name: 'Merge Shelf',
      ownerId: 'u1',
      bookCount: 81,
    });
    fake.seedDoc('libraries/lib-merge/books/surv', {
      id: 'surv',
      title: 'Survivor',
      author: 'Author',
    });
    const dupIds: string[] = [];
    for (let i = 1; i <= 80; i++) {
      const dupId = `dup_${i}`;
      dupIds.push(dupId);
      fake.seedDoc(`libraries/lib-merge/books/${dupId}`, {
        id: dupId,
        title: `Dup ${i}`,
        author: 'Author',
      });
      for (let r = 1; r <= 3; r++) {
        fake.seedDoc(
          `libraries/lib-merge/books/${dupId}/reviews/rev_${i}_${r}`,
          {
            userId: 'u1',
            userName: 'Reader',
            rating: 5,
            text: 'Great',
            createdAt: '2026-06-01T00:00:00.000Z',
          },
        );
      }
    }

    const mergeRes = await deduplicationService.mergeBookCluster('u1', {
      libraryId: 'lib-merge',
      survivorBookId: 'surv',
      duplicateBookIds: dupIds,
      mergedFields: {title: 'Survivor Merged'},
    });
    expect(mergeRes.deletedCount).toBe(80);
    expect(fake.inspectDoc('libraries/lib-merge')?.bookCount).toBe(1);
  });

  it('P1-5 & P1-6: Cloud Tasks dispatchDeadline=1800s, expired same-worker reclaim, Mode A expired merge, SIGTERM fence, and failed re-entry', async () => {
    // 1. defaultCloudTasksDispatcher includes dispatchDeadline: '1800s'
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({name: 'projects/p/locations/us/queues/q/tasks/t1'}),
        {
          status: 200,
          headers: {'content-type': 'application/json'},
        },
      ),
    );
    vi.spyOn(
      (await import('google-auth-library')).GoogleAuth.prototype,
      'getAccessToken',
    ).mockResolvedValue('adc-token');

    await defaultCloudTasksDispatcher.dispatchEnrichmentTask(
      {libraryId: 'lib-1', jobId: 'job-1', continuationCount: 0},
      {
        queuePath: 'projects/p/locations/us-central1/queues/bookish',
        targetUrl:
          'https://bookish.run.app/api/internal/enrichmentJobs:runWorker',
        serviceAccountEmail: 'invoker@p.iam.gserviceaccount.com',
        audience: 'https://bookish.run.app',
        maxRunMs: 1_200_000,
      },
    );
    const rawPostedBody = fetchSpy.mock.calls[0]?.[1]?.body;
    const postedBody = JSON.parse(
      typeof rawPostedBody === 'string' ? rawPostedBody : '{}',
    ) as {
      task?: {dispatchDeadline?: string};
    };
    expect(postedBody.task?.dispatchDeadline).toBe('1800s');

    // 2. Same workerId can reclaim its own expired lease
    const now = Date.now();
    const singleTaskCounters = {
      totalTasks: 1,
      settledTasks: 0,
      enrichedTasks: 0,
      notApplicableTasks: 0,
      unresolvedTasks: 0,
      failedTasks: 0,
    };
    const singleGenreStage = [
      {
        stageIndex: 0,
        kinds: ['genre' as const],
        status: 'running' as const,
        totalTasks: 1,
        settledTasks: 0,
        enrichedTasks: 0,
      },
    ];
    fake.seedDoc(
      'libraries/lib-reclaim/jobs/job-exp',
      enrichmentJobConverter.toFirestoreWrite('lib-reclaim', 'job-exp', {
        ownerUid: 'u1',
        leaseOwnerId: 'worker-same',
        leaseExpiresAtMs: now - 5_000,
        enrichmentTypes: ['genre'],
        status: 'running',
        totalBooks: 1,
        completedBooks: 0,
        checkedBooks: 0,
        failedBooks: 0,
        settledBooks: 0,
        taskCounters: singleTaskCounters,
        dagStages: singleGenreStage,
        lockedBookIds: ['b1'],
        overwrite: false,
        cancelRequested: false,
        commitSeq: 1,
        pendingBookIds: ['b1'],
        perBookStates: {
          b1: {bookId: 'b1', stage: 'queued', updatedAt: now - 60_000},
        },
        startedAt: now - 60_000,
        updatedAtMs: now - 5_000,
      }),
    );
    const reclaimed = await tryClaimExpiredRemoteJob(
      'lib-reclaim',
      'job-exp',
      'worker-same',
      now,
    );
    expect(reclaimed).not.toBeNull();
    expect(reclaimed?.unfinishedBookIds).toEqual(['b1']);

    // 3. Mode A startJob skips locked books on an active remote job and dispatches an unleased Cloud Task for unlocked books
    process.env.CLOUD_TASKS_QUEUE =
      'projects/p/locations/us-central1/queues/bookish';
    process.env.CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL =
      'invoker@p.iam.gserviceaccount.com';
    process.env.APP_URL = 'https://bookish.run.app';
    const dispatched: Array<{libraryId: string; jobId: string}> = [];
    const coord = new EnrichmentJobCoordinatorService('worker-test-coord');
    coord.setTaskDispatcherForTesting({
      dispatchEnrichmentTask: async payload => {
        dispatched.push({libraryId: payload.libraryId, jobId: payload.jobId});
        return {
          targetUrl:
            'https://bookish.run.app/api/internal/enrichmentJobs:runWorker',
          payload,
        };
      },
    });
    fake.seedDoc(
      'libraries/lib-modea/jobs/job-old',
      enrichmentJobConverter.toFirestoreWrite('lib-modea', 'job-old', {
        ownerUid: 'u1',
        leaseExpiresAtMs: 0,
        enrichmentTypes: ['genre'],
        status: 'running',
        totalBooks: 1,
        completedBooks: 0,
        checkedBooks: 0,
        failedBooks: 0,
        settledBooks: 0,
        taskCounters: singleTaskCounters,
        dagStages: singleGenreStage,
        lockedBookIds: ['b1'],
        overwrite: false,
        cancelRequested: false,
        commitSeq: 1,
        pendingBookIds: ['b1'],
        perBookStates: {
          b1: {bookId: 'b1', stage: 'queued', locked: true, updatedAt: now},
        },
        startedAt: now - 5_000,
        updatedAtMs: now - 1_000,
      }),
    );

    const launchedSnap = await coord.startJob(
      'u1',
      'u1@example.com',
      {
        libraryId: 'lib-modea',
        enrichmentTypes: ['genre'],
        bookIds: ['b1', 'b2'],
        overwrite: false,
      },
      {skipAccessCheck: true},
    );
    expect(launchedSnap.totalBooks).toBe(1);
    expect(launchedSnap.skippedLockedBookIds).toEqual(['b1']);
    expect(dispatched).toEqual([
      {libraryId: 'lib-modea', jobId: launchedSnap.jobId},
    ]);
    const persisted = fake.inspectDoc(
      `libraries/lib-modea/jobs/${launchedSnap.jobId}`,
    );
    expect(persisted?.pendingBookIds).toEqual(['b2']);
    expect(persisted?.leaseExpiresAtMs).toBe(0);

    // 4. Explicit SIGTERM lease release (leaseExpiresAtMs: 0, no leaseOwnerId) fences stale worker persistJobState
    const fencedRes = await persistJobSnapshotToFirestore(
      {
        jobId: 'job-old',
        libraryId: 'lib-modea',
        status: 'running',
        enrichmentTypes: ['genre'],
        totalBooks: 1,
        completedBooks: 0,
        checkedBooks: 0,
        failedBooks: 0,
        settledBooks: 0,
        taskCounters: singleTaskCounters,
        dagStages: singleGenreStage,
        lockedBookIds: ['b1'],
        backpressure: [],
        overwrite: false,
        cancelRequested: false,
        commitSeq: 1,
        stageIndex: 0,
        startedAt: now - 5_000,
        updatedAt: now,
        perBookStates: {},
        providerTelemetry: globalProviderGovernor.getTelemetrySummary('BATCH'),
        results: [],
      },
      {
        verifyLeaseOwnerId: 'dead-worker',
        pendingBookIds: ['b1'],
      },
    );
    expect(fencedRes.fenced).toBe(true);
    expect(
      fake.inspectDoc('libraries/lib-modea/jobs/job-old')?.leaseOwnerId,
    ).toBeUndefined();

    // 5. Cross-replica cancelRequested flag persisted in Firestore signals active worker via cancelled: true
    fake.seedDoc(
      'libraries/lib-cancel/jobs/job-cancel',
      enrichmentJobConverter.toFirestoreWrite('lib-cancel', 'job-cancel', {
        ownerUid: 'u1',
        leaseOwnerId: 'w-active',
        leaseExpiresAtMs: now + 30_000,
        enrichmentTypes: ['genre'],
        status: 'cancelling',
        totalBooks: 2,
        completedBooks: 0,
        checkedBooks: 0,
        failedBooks: 0,
        settledBooks: 0,
        taskCounters: {
          ...singleTaskCounters,
          totalTasks: 2,
        },
        dagStages: [
          {
            ...singleGenreStage[0],
            totalTasks: 2,
          },
        ],
        lockedBookIds: [],
        overwrite: false,
        cancelRequested: true,
        commitSeq: 1,
        stageIndex: 0,
        pendingBookIds: ['b-pending'],
        perBookStates: {
          'b-pending': {bookId: 'b-pending', stage: 'queued', updatedAt: now},
        },
        startedAt: now - 10_000,
        updatedAtMs: now,
      }),
    );
    const cancelRes = await persistJobSnapshotToFirestore(
      {
        jobId: 'job-cancel',
        libraryId: 'lib-cancel',
        status: 'running',
        enrichmentTypes: ['genre'],
        totalBooks: 2,
        completedBooks: 1,
        checkedBooks: 0,
        failedBooks: 0,
        settledBooks: 1,
        taskCounters: {
          ...singleTaskCounters,
          totalTasks: 2,
          settledTasks: 1,
          enrichedTasks: 1,
        },
        dagStages: [
          {
            ...singleGenreStage[0],
            totalTasks: 2,
            settledTasks: 1,
            enrichedTasks: 1,
          },
        ],
        lockedBookIds: ['b-pending'],
        backpressure: [],
        overwrite: false,
        cancelRequested: false,
        commitSeq: 1,
        stageIndex: 0,
        startedAt: now - 10_000,
        updatedAt: now,
        perBookStates: {
          'b-pending': {bookId: 'b-pending', stage: 'running', updatedAt: now},
        },
        providerTelemetry: globalProviderGovernor.getTelemetrySummary('BATCH'),
        results: [],
      },
      {
        verifyLeaseOwnerId: 'w-active',
        pendingBookIds: ['b-pending'],
      },
    );
    expect(cancelRes.cancelled).toBe(true);
  });

  it('P1-5, P2-1, P2-4 & P2-5: worker returns 503 on already_leased, OAuth returns 503 JSON on allowlist outage, shared rateLimitStore covers OAuth, and Express POST /share-target parses multipart/form-data + X-Forwarded-Host', async () => {
    const consumedKeys: string[] = [];
    const baseStore = createMemoryRateLimitStore();
    const spyStore: RateLimitStore = {
      consume(key, windowMs, maxRequests) {
        consumedKeys.push(key);
        return baseStore.consume(key, windowMs, maxRequests);
      },
    };

    const app = createApiApp({
      trustProxy: 1,
      rateLimitStore: spyStore,
      verifyWorkerOidcToken: async () => ({
        ok: true,
        email: 'invoker@p.iam.gserviceaccount.com',
      }),
      loadBackendModules: async () => ({
        trpcMiddleware: (_req, res) => {
          res.status(200).json({ok: true});
        },
        extractTokenFromHeader: () => null,
        verifyIdToken: async () => null,
        getAllowlistPermissions,
        verifyLibraryAccess: libraryService.verifyLibraryAccess,
        enrichmentJobCoordinator: {
          executeDispatchedWorkerTask: async () => ({
            outcome: 'already_leased',
            jobId: 'job-busy',
            libraryId: 'lib-1',
          }),
        } as unknown as typeof EnrichmentJobCoordinatorType,
      }),
    });

    vi.spyOn(OauthService, 'exchangeToken').mockRejectedValueOnce(
      new TRPCError({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Allowlist temporarily unavailable',
      }),
    );

    const {server, baseUrl} = await startTestServer(app);
    try {
      // 1. already_leased -> 503 retryable
      const workerRes = await fetch(
        `${baseUrl}/api/internal/enrichmentJobs:runWorker`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer mock-oidc',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({libraryId: 'lib-1', jobId: 'job-busy'}),
        },
      );
      expect(workerRes.status).toBe(503);
      expect(await workerRes.json()).toMatchObject({
        status: 'already_leased',
        retryable: true,
      });

      // 2. OAuth token endpoint maps TRPCError(SERVICE_UNAVAILABLE) to 503 JSON & hits shared rateLimitStore
      const oauthRes = await fetch(`${baseUrl}/api/oauth/token`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({grant_type: 'client_credentials'}),
      });
      expect(oauthRes.status).toBe(503);
      expect(await oauthRes.json()).toMatchObject({
        error: 'temporarily_unavailable',
      });
      expect(consumedKeys.some(k => k.startsWith('oauth-token:'))).toBe(true);

      // 3. Express POST /share-target trusts X-Forwarded-Host (trustProxy=1) & extracts multipart text fields while skipping file bytes
      const boundary = '----BookishBoundary12345';
      const multipartBody = [
        `--${boundary}`,
        'Content-Disposition: form-data; name="photos"; filename="cover.jpg"',
        'Content-Type: image/jpeg',
        '',
        'FAKE_BINARY_IMAGE_PAYLOAD',
        `--${boundary}`,
        'Content-Disposition: form-data; name="title"',
        '',
        'The Dispossessed',
        `--${boundary}`,
        'Content-Disposition: form-data; name="url"',
        '',
        'https://example.org/book/dispossessed',
        `--${boundary}--`,
        '',
      ].join('\r\n');

      const shareRes = await fetch(`${baseUrl}/share-target`, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          Origin: 'https://shelfspace.example.com',
          'X-Forwarded-Host': 'shelfspace.example.com',
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
        },
        body: multipartBody,
      });
      expect(shareRes.status).toBe(303);
      const location = shareRes.headers.get('location') || '';
      expect(location).toContain('fallback=1');
      expect(location).toContain('title=The+Dispossessed');
      expect(location).toContain(
        'url=https%3A%2F%2Fexample.org%2Fbook%2Fdispossessed',
      );
    } finally {
      await closeServer(server);
    }
  });
});
