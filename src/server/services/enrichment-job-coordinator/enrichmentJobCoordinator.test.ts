// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {buildValidStoredBookFixture} from '../../../schemas/schemaCompliance';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';
import * as adminModule from '../firebaseAdmin';
import {enrichmentOrchestrator} from '../metadata';
import {
  enrichmentJobCoordinator,
  EnrichmentJobCoordinatorService,
  type EnrichmentSseEvent,
  JOB_LEASE_TTL_MS,
  persistJobSnapshotToFirestore,
  tryClaimExpiredRemoteJob,
} from './index';

vi.mock('../library', () => ({
  verifyLibraryAccess: vi.fn().mockResolvedValue(true),
}));

describe('Suite 5a — EnrichmentJobCoordinator Multi-Kind DAG, Per-Book Lock Contention & Early Unlock', () => {
  let fake: FakeFirestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    delete process.env.CLOUD_TASKS_QUEUE;
    enrichmentJobCoordinator.clearLocalJobsForTesting();
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);

    for (const id of ['b1', 'b2', 'b3', 'b4']) {
      fake.seedDoc(
        `libraries/lib-locks/books/${id}`,
        buildValidStoredBookFixture({
          id,
          title: `Book ${id}`,
          author: 'Author',
        }),
      );
    }
  });

  it('enforces per-book concurrency locks, unlocks b1 early while b2/b3 continue in Stage 1, skips locked b2 on concurrent triggers, and schedules unlocked b4 immediately', async () => {
    const coordinator = new EnrichmentJobCoordinatorService('worker-lock-test');
    const sseEvents: EnrichmentSseEvent[] = [];
    const unsubscribe = coordinator.subscribeToLibrary('lib-locks', evt => {
      sseEvents.push(evt);
    });

    let releaseStage1ForB2B3!: () => void;
    const stage1Gate = new Promise<void>(resolve => {
      releaseStage1ForB2B3 = resolve;
    });

    let notifyB1Unlocked!: () => void;
    const b1UnlockedGate = new Promise<void>(resolve => {
      notifyB1Unlocked = resolve;
    });

    const executedRuns: Array<{
      bookIds: string[];
      kinds: readonly string[];
      overwrite: boolean;
    }> = [];

    vi.spyOn(enrichmentOrchestrator, 'run').mockImplementation(async params => {
      const bookIds = params.books.map(b => b.id);
      executedRuns.push({
        bookIds,
        kinds: params.requestedKinds,
        overwrite: Boolean(params.overwrite),
      });

      // Job 1 run on ['b1', 'b2', 'b3']
      if (bookIds.includes('b2') && bookIds.includes('b3')) {
        const initialStages = [
          {
            stageIndex: 0,
            kinds: ['synopsis' as const],
            status: 'running' as const,
            totalTasks: 3,
            settledTasks: 0,
            enrichedTasks: 0,
          },
          {
            stageIndex: 1,
            kinds: ['genre' as const],
            status: 'pending' as const,
            totalTasks: 2,
            settledTasks: 0,
            enrichedTasks: 0,
          },
        ];
        await params.onPlanCompiled?.({
          plan: {
            requestedKinds: params.requestedKinds,
            effectiveKinds: ['synopsis', 'genre'],
            stages: [],
            tasksByBookId: new Map(),
            totalTasks: 5,
            targetBookIds: ['b1', 'b2', 'b3'],
            skippedSatisfiedBookIds: [],
          },
          dagStages: initialStages,
          taskCounters: {
            totalTasks: 5,
            settledTasks: 0,
            enrichedTasks: 0,
            notApplicableTasks: 0,
            unresolvedTasks: 0,
            failedTasks: 0,
          },
          alreadyCompletedBookIds: [],
        });

        // Settle b1 completely after Stage 0 while b2 & b3 still have Stage 1 tasks pending!
        await params.onBatchCommitted?.({
          report: {
            stageIndex: 0,
            kind: 'synopsis',
            processedCount: 3,
            notApplicableCount: 0,
            unresolvedCount: 0,
            failedCount: 0,
            previewPatches: [{id: 'b1', synopsis: 'Done'}],
            bookUpdates: [
              {
                bookId: 'b1',
                kind: 'synopsis',
                outcome: 'enriched',
                winningProviders: {synopsis: 'google_books'},
                updatedFields: ['synopsis'],
              },
              {bookId: 'b2', kind: 'synopsis', outcome: 'enriched'},
              {bookId: 'b3', kind: 'synopsis', outcome: 'enriched'},
            ],
          },
          newlySettledTaskKeys: ['b1:synopsis', 'b2:synopsis', 'b3:synopsis'],
          newlyCompletedBookIds: ['b1'],
          taskCounters: {
            totalTasks: 5,
            settledTasks: 3,
            enrichedTasks: 3,
            notApplicableTasks: 0,
            unresolvedTasks: 0,
            failedTasks: 0,
          },
          dagStages: [
            {
              ...initialStages[0],
              status: 'completed',
              settledTasks: 3,
              enrichedTasks: 3,
            },
            {...initialStages[1], status: 'running'},
          ],
          backpressure: [],
        });

        notifyB1Unlocked();
        await stage1Gate;

        await params.onBatchCommitted?.({
          report: {
            stageIndex: 1,
            kind: 'genre',
            processedCount: 2,
            notApplicableCount: 0,
            unresolvedCount: 0,
            failedCount: 0,
            previewPatches: [
              {id: 'b2', primaryGenre: 'Fiction'},
              {id: 'b3', primaryGenre: 'History'},
            ],
            bookUpdates: [
              {bookId: 'b2', kind: 'genre', outcome: 'enriched'},
              {bookId: 'b3', kind: 'genre', outcome: 'enriched'},
            ],
          },
          newlySettledTaskKeys: ['b2:genre', 'b3:genre'],
          newlyCompletedBookIds: ['b2', 'b3'],
          taskCounters: {
            totalTasks: 5,
            settledTasks: 5,
            enrichedTasks: 5,
            notApplicableTasks: 0,
            unresolvedTasks: 0,
            failedTasks: 0,
          },
          dagStages: [
            {
              ...initialStages[0],
              status: 'completed',
              settledTasks: 3,
              enrichedTasks: 3,
            },
            {
              ...initialStages[1],
              status: 'completed',
              settledTasks: 2,
              enrichedTasks: 2,
            },
          ],
          backpressure: [],
        });

        return {
          plan: {
            requestedKinds: params.requestedKinds,
            effectiveKinds: ['synopsis', 'genre'],
            stages: [],
            tasksByBookId: new Map(),
            totalTasks: 5,
            targetBookIds: ['b1', 'b2', 'b3'],
            skippedSatisfiedBookIds: [],
          },
          books: params.books,
          taskCounters: {
            totalTasks: 5,
            settledTasks: 5,
            enrichedTasks: 5,
            notApplicableTasks: 0,
            unresolvedTasks: 0,
            failedTasks: 0,
          },
          dagStages: [
            {
              ...initialStages[0],
              status: 'completed',
              settledTasks: 3,
              enrichedTasks: 3,
            },
            {
              ...initialStages[1],
              status: 'completed',
              settledTasks: 2,
              enrichedTasks: 2,
            },
          ],
          settledTaskKeys: [
            'b1:synopsis',
            'b2:synopsis',
            'b3:synopsis',
            'b2:genre',
            'b3:genre',
          ],
          completedBookIds: ['b1', 'b2', 'b3'],
          previewPatches: [{id: 'b1'}, {id: 'b2'}, {id: 'b3'}],
          checkpointed: false,
          aborted: false,
        };
      }

      // Fast completion for concurrent jobs on unlocked books (`b4` or early-unlocked `b1`)
      const kind = params.requestedKinds[0] ?? 'genre';
      await params.onBatchCommitted?.({
        report: {
          stageIndex: 0,
          kind,
          processedCount: bookIds.length,
          notApplicableCount: 0,
          unresolvedCount: 0,
          failedCount: 0,
          previewPatches: bookIds.map(id => ({id})),
          bookUpdates: bookIds.map(id => ({
            bookId: id,
            kind,
            outcome: 'enriched',
          })),
        },
        newlySettledTaskKeys: bookIds.map(id => `${id}:${kind}`),
        newlyCompletedBookIds: bookIds,
        taskCounters: {
          totalTasks: bookIds.length,
          settledTasks: bookIds.length,
          enrichedTasks: bookIds.length,
          notApplicableTasks: 0,
          unresolvedTasks: 0,
          failedTasks: 0,
        },
        dagStages: [
          {
            stageIndex: 0,
            kinds: [kind],
            status: 'completed',
            totalTasks: bookIds.length,
            settledTasks: bookIds.length,
            enrichedTasks: bookIds.length,
          },
        ],
        backpressure: [],
      });

      return {
        plan: {
          requestedKinds: params.requestedKinds,
          effectiveKinds: params.requestedKinds,
          stages: [],
          tasksByBookId: new Map(),
          totalTasks: bookIds.length,
          targetBookIds: bookIds,
          skippedSatisfiedBookIds: [],
        },
        books: params.books,
        taskCounters: {
          totalTasks: bookIds.length,
          settledTasks: bookIds.length,
          enrichedTasks: bookIds.length,
          notApplicableTasks: 0,
          unresolvedTasks: 0,
          failedTasks: 0,
        },
        dagStages: [],
        settledTaskKeys: bookIds.map(id => `${id}:${kind}`),
        completedBookIds: bookIds,
        previewPatches: bookIds.map(id => ({id})),
        checkpointed: false,
        aborted: false,
      };
    });

    // 1. Launch Job 1 on ['b1', 'b2', 'b3']
    const job1Snap = await coordinator.startJob(
      'u1',
      'u1@example.com',
      {
        libraryId: 'lib-locks',
        enrichmentTypes: ['synopsis', 'genre'],
        bookIds: ['b1', 'b2', 'b3'],
      },
      {skipAccessCheck: true},
    );
    expect(job1Snap.lockedBookIds).toEqual(['b1', 'b2', 'b3']);

    // Wait until Stage 0 finishes and unlocks b1 early while b2 & b3 stay locked in Stage 1
    await b1UnlockedGate;
    const activeLocks = coordinator.getLockedBookIdsForLibrary('lib-locks');
    expect(activeLocks.has('b1')).toBe(false);
    expect(activeLocks.has('b2')).toBe(true);
    expect(activeLocks.has('b3')).toBe(true);

    // 2. Concurrent single-book trigger on still-locked `b2` returns skippedLockedBookIds: ['b2'] with 0 duplicate runs!
    const lockedB2Res = await coordinator.runAndWait(
      'u1',
      'u1@example.com',
      {
        libraryId: 'lib-locks',
        enrichmentTypes: ['genre'],
        bookIds: ['b2'],
        overwrite: true,
      },
      {skipAccessCheck: true},
    );
    expect(lockedB2Res.skippedLockedBookIds).toEqual(['b2']);
    expect(lockedB2Res.processedCount).toBe(0);

    // 3. Concurrent request on `['b2', 'b4']` skips locked `b2` and runs strictly on unlocked `b4`!
    const partialRes = await coordinator.runAndWait(
      'u1',
      'u1@example.com',
      {
        libraryId: 'lib-locks',
        enrichmentTypes: ['genre'],
        bookIds: ['b2', 'b4'],
      },
      {skipAccessCheck: true},
    );
    expect(partialRes.skippedLockedBookIds).toEqual(['b2']);
    expect(partialRes.processedCount).toBe(1);

    // 4. Early-unlocked `b1` can immediately accept an `overwrite: true` re-enrich while `b2` & `b3` are STILL in Stage 1!
    const reenrichB1Res = await coordinator.runAndWait(
      'u1',
      'u1@example.com',
      {
        libraryId: 'lib-locks',
        enrichmentTypes: ['genre'],
        bookIds: ['b1'],
        overwrite: true,
      },
      {skipAccessCheck: true},
    );
    expect(reenrichB1Res.skippedLockedBookIds).toEqual([]);
    expect(reenrichB1Res.processedCount).toBe(1);

    // Release Job 1 Stage 1 for b2 & b3 and verify all locks clear on terminal completion
    releaseStage1ForB2B3();
    await vi.waitFor(async () => {
      const status = await coordinator.getJobStatus('lib-locks');
      expect(status).not.toBeNull();
      expect(coordinator.getLockedBookIdsForLibrary('lib-locks').size).toBe(0);
    });

    // Verify `b2` was NEVER passed to a second orchestrator run
    const runsTouchingB2 = executedRuns.filter(r => r.bookIds.includes('b2'));
    expect(runsTouchingB2).toHaveLength(1);

    expect(sseEvents.some(e => e.type === 'batch:committed')).toBe(true);
    expect(sseEvents.some(e => e.type === 'job:completed')).toBe(true);
    unsubscribe();
  });

  it('releases all book locks immediately upon cancelJob and ignores legacy pre-cutover single-kind Firestore job docs cleanly', async () => {
    const coordinator = new EnrichmentJobCoordinatorService('worker-cancel');

    // Seed a legacy pre-cutover historical job doc lacking `enrichmentTypes` array
    fake.seedDoc('libraries/lib-legacy/jobs/job-2025-old', {
      libraryId: 'lib-legacy',
      enrichmentType: 'genre',
      status: 'completed',
      totalBooks: 5,
      completedBooks: 5,
      failedBooks: 0,
      overwrite: false,
      startedAt: 1_700_000_000_000,
      updatedAtMs: 1_700_000_005_000,
    });
    expect(await coordinator.getJobStatus('lib-legacy')).toBeNull();

    // Start an active job on lib-locks and cancel it mid-flight
    vi.spyOn(enrichmentOrchestrator, 'run').mockImplementation(
      async params =>
        new Promise(resolve => {
          params.signal?.addEventListener(
            'abort',
            () =>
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
              }),
            {once: true},
          );
        }),
    );

    const started = await coordinator.startJob(
      'u1',
      'u1@example.com',
      {
        libraryId: 'lib-locks',
        enrichmentTypes: ['synopsis'],
        bookIds: ['b1', 'b2'],
      },
      {skipAccessCheck: true},
    );
    expect(coordinator.getLockedBookIdsForLibrary('lib-locks').size).toBe(2);

    const cancelled = await coordinator.cancelJob(
      'u1',
      'u1@example.com',
      'lib-locks',
      started.jobId,
      {skipAccessCheck: true},
    );
    expect(cancelled?.status).toBe('cancelled');
    expect(coordinator.getLockedBookIdsForLibrary('lib-locks').size).toBe(0);
  });

  it('fences zombie worker writes after another worker claims an expired job lease', async () => {
    const now = Date.now();
    await persistJobSnapshotToFirestore(
      {
        jobId: 'job-crash-1',
        libraryId: 'lib-locks',
        status: 'running',
        enrichmentTypes: ['synopsis', 'genre'],
        totalBooks: 2,
        completedBooks: 1,
        checkedBooks: 0,
        failedBooks: 0,
        settledBooks: 1,
        taskCounters: {
          totalTasks: 4,
          settledTasks: 2,
          enrichedTasks: 2,
          notApplicableTasks: 0,
          unresolvedTasks: 0,
          failedTasks: 0,
        },
        dagStages: [
          {
            stageIndex: 0,
            kinds: ['synopsis'],
            status: 'completed',
            totalTasks: 2,
            settledTasks: 2,
            enrichedTasks: 2,
          },
          {
            stageIndex: 1,
            kinds: ['genre'],
            status: 'running',
            totalTasks: 2,
            settledTasks: 0,
            enrichedTasks: 0,
          },
        ],
        lockedBookIds: ['b2'],
        backpressure: [],
        overwrite: false,
        commitSeq: 1,
        stageIndex: 1,
        leaseOwnerId: 'worker-dead-1',
        leaseExpiresAtMs: now - 10_000,
        startedAt: now - 60_000,
        updatedAt: now - 10_000,
        perBookStates: {
          b1: {bookId: 'b1', stage: 'completed', locked: false, updatedAt: now},
          b2: {bookId: 'b2', stage: 'running', locked: true, updatedAt: now},
        },
        providerTelemetry: {
          activeProviders: [],
          delayedProviders: [],
          cooldownProviders: [],
          exhaustedProviders: [],
          skippedProviders: [],
          totalActiveRequests: 0,
          totalQueuedRequests: 0,
          totalInFlight: 0,
          maxGlobalConcurrent: 8,
        },
        results: [],
      },
      {
        pendingBookIds: ['b2'],
        completedBookIds: ['b1'],
        settledTaskKeys: ['b1:synopsis', 'b2:synopsis', 'b1:genre'],
      },
    );

    const claimedByWorker2 = await tryClaimExpiredRemoteJob(
      'lib-locks',
      'job-crash-1',
      'worker-alive-2',
      now + JOB_LEASE_TTL_MS + 1_000,
    );
    expect(claimedByWorker2).not.toBeNull();
    expect(claimedByWorker2?.claimedDoc.leaseOwnerId).toBe('worker-alive-2');
    expect(claimedByWorker2?.settledTaskKeys).toEqual([
      'b1:synopsis',
      'b2:synopsis',
      'b1:genre',
    ]);

    // Stale write attempt from resurrected zombie worker-dead-1 MUST be fenced!
    const zombieWrite = await persistJobSnapshotToFirestore(
      {
        jobId: 'job-crash-1',
        libraryId: 'lib-locks',
        status: 'completed',
        enrichmentTypes: ['synopsis', 'genre'],
        totalBooks: 2,
        completedBooks: 2,
        checkedBooks: 0,
        failedBooks: 0,
        settledBooks: 2,
        taskCounters: {
          totalTasks: 4,
          settledTasks: 4,
          enrichedTasks: 4,
          notApplicableTasks: 0,
          unresolvedTasks: 0,
          failedTasks: 0,
        },
        dagStages: [],
        lockedBookIds: [],
        backpressure: [],
        overwrite: false,
        commitSeq: 2,
        stageIndex: 1,
        leaseOwnerId: 'worker-dead-1',
        leaseExpiresAtMs: now + 30_000,
        startedAt: now - 60_000,
        updatedAt: now,
        perBookStates: {},
        providerTelemetry: {
          activeProviders: [],
          delayedProviders: [],
          cooldownProviders: [],
          exhaustedProviders: [],
          skippedProviders: [],
          totalActiveRequests: 0,
          totalQueuedRequests: 0,
          totalInFlight: 0,
          maxGlobalConcurrent: 8,
        },
        results: [],
      },
      {
        verifyLeaseOwnerId: 'worker-dead-1',
      },
    );
    expect(zombieWrite.fenced).toBe(true);
    expect(
      fake.inspectDoc('libraries/lib-locks/jobs/job-crash-1')?.leaseOwnerId,
    ).toBe('worker-alive-2');
    expect(
      fake.inspectDoc('libraries/lib-locks/jobs/job-crash-1')?.status,
    ).toBe('running');
  });
});
