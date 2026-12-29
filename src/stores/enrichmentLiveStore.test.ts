import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {ParsedSseFrame} from '../lib/enrichmentSseClient';
import {useEntityCacheStore} from './entityCacheStore';
import {
  EnrichmentLiveStore,
  type EnrichmentLiveStoreTransport,
} from './enrichmentLiveStore';

describe('Suite 6b — Client EnrichmentLiveStore SSE Multiplexing, Reconnect & O(1) Per-Book Selector Isolation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useEntityCacheStore.getState().clearAllEntities();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('multiplexes 6 retained consumers over strictly 1 SSE connection and closes cleanly after the last consumer unmounts', async () => {
    let openStreamCalls = 0;
    let activeStreamAborted = false;

    const transport: EnrichmentLiveStoreTransport = {
      fetchJobStatus: vi.fn().mockResolvedValue({
        jobId: 'job-shared-1',
        libraryId: 'lib-mux',
        status: 'running',
        enrichmentTypes: ['synopsis', 'genre'],
        totalBooks: 10,
        completedBooks: 2,
        failedBooks: 0,
        lockedBookIds: ['b3', 'b4'],
        overwrite: false,
        startedAt: Date.now() - 2_000,
        updatedAt: Date.now(),
      }),
      startJobRpc: vi.fn(),
      triggerRpc: vi.fn(),
      cancelJobRpc: vi.fn(),
      drainDeltas: vi.fn().mockResolvedValue({
        highestCursorMs: Date.now(),
        syncedCount: 0,
      }),
      openSseStream: vi.fn<EnrichmentLiveStoreTransport['openSseStream']>(
        ({signal, onConnected}) =>
          new Promise(resolve => {
            openStreamCalls++;
            onConnected();
            signal.addEventListener(
              'abort',
              () => {
                activeStreamAborted = true;
                resolve({reachedTerminal: false, shouldRetry: false});
              },
              {once: true},
            );
          }),
      ),
    };

    const store = new EnrichmentLiveStore(transport);

    // Mount 6 concurrent hooks/components retaining 'lib-mux'
    const releases = Array.from({length: 6}, () =>
      store.retainLibrary('lib-mux'),
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(transport.fetchJobStatus).toHaveBeenCalledTimes(1);
    expect(openStreamCalls).toBe(1);
    expect(store.getActiveSseStreamCountForTesting()).toBe(1);

    // Unmounting the first 5 consumers keeps the single shared stream alive
    for (let i = 0; i < 5; i++) {
      releases[i]();
    }
    await vi.advanceTimersByTimeAsync(500);
    expect(store.getActiveSseStreamCountForTesting()).toBe(1);
    expect(activeStreamAborted).toBe(false);

    // Unmounting the 6th consumer aborts the SSE stream after the 200ms grace period
    releases[5]();
    await vi.advanceTimersByTimeAsync(250);
    expect(activeStreamAborted).toBe(true);
    expect(store.getActiveSseStreamCountForTesting()).toBe(0);
    store.resetForTesting();
  });

  it('enforces O(1) per-book selector isolation so updating b2 fires b2 subscribers once and b1/b3 subscribers zero times', () => {
    const transport: EnrichmentLiveStoreTransport = {
      fetchJobStatus: vi.fn().mockResolvedValue(null),
      startJobRpc: vi.fn(),
      triggerRpc: vi.fn(),
      cancelJobRpc: vi.fn(),
      openSseStream: vi.fn(),
      drainDeltas: vi
        .fn()
        .mockResolvedValue({highestCursorMs: 1_000, syncedCount: 1}),
    };

    const store = new EnrichmentLiveStore(transport);
    store.applyIncomingFrameForTesting('lib-o1', {
      event: 'job:snapshot',
      data: JSON.stringify({
        jobId: 'job-o1',
        libraryId: 'lib-o1',
        status: 'running',
        enrichmentTypes: ['synopsis', 'genre'],
        totalBooks: 3,
        completedBooks: 0,
        failedBooks: 0,
        lockedBookIds: ['b1', 'b2', 'b3'],
        overwrite: false,
        startedAt: 1_000,
        updatedAt: 1_000,
        perBookStates: {
          b1: {bookId: 'b1', stage: 'queued', locked: true},
          b2: {bookId: 'b2', stage: 'queued', locked: true},
          b3: {bookId: 'b3', stage: 'queued', locked: true},
        },
      }),
    });

    const b1InitialRef = store.getBookState('lib-o1', 'b1');
    const b3InitialRef = store.getBookState('lib-o1', 'b3');

    const b1Listener = vi.fn();
    const b2Listener = vi.fn();
    const b3Listener = vi.fn();
    store.subscribeBook('lib-o1', 'b1', b1Listener);
    store.subscribeBook('lib-o1', 'b2', b2Listener);
    store.subscribeBook('lib-o1', 'b3', b3Listener);

    // Emit a batch:committed event that ONLY updates and unlocks `b2`
    store.applyIncomingFrameForTesting('lib-o1', {
      event: 'batch:committed',
      data: JSON.stringify({
        jobId: 'job-o1',
        libraryId: 'lib-o1',
        stageIndex: 0,
        kind: 'synopsis',
        commitSeq: 1,
        completedBooks: 1,
        totalBooks: 3,
        releasedBookIds: ['b2'],
        bookUpdates: [
          {
            bookId: 'b2',
            stage: 'completed',
            locked: false,
            completedKinds: ['synopsis'],
            winningProviders: {synopsis: 'google_books'},
            updatedFields: ['synopsis'],
          },
        ],
      }),
    });

    expect(b2Listener).toHaveBeenCalledTimes(1);
    expect(b1Listener).toHaveBeenCalledTimes(0);
    expect(b3Listener).toHaveBeenCalledTimes(0);

    // Referential identity (`===`) preserved for untouched books so useSyncExternalStore skips re-render!
    expect(store.getBookState('lib-o1', 'b1')).toBe(b1InitialRef);
    expect(store.getBookState('lib-o1', 'b3')).toBe(b3InitialRef);
    expect(store.getBookState('lib-o1', 'b2')).toMatchObject({
      bookId: 'b2',
      locked: false,
      stage: 'completed',
      completedKinds: ['synopsis'],
    });

    store.resetForTesting();
  });

  it('reconnects seamlessly on server:draining, maintains monotonic percentage, patches entity cache immediately, and refreshes viewed BookDetails prose', async () => {
    useEntityCacheStore.getState().hydrateLibraryBooks('lib-live', [
      {
        id: 'b-viewed',
        libraryId: 'lib-live',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        addedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'b-other',
        libraryId: 'lib-live',
        title: 'Jonathan Strange',
        author: 'Susanna Clarke',
        addedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);

    let streamOpenAttempt = 0;
    const refreshBookDetails = vi.fn().mockResolvedValue(undefined);
    const drainDeltas = vi
      .fn()
      .mockResolvedValue({highestCursorMs: 5_000, syncedCount: 2});

    const transport: EnrichmentLiveStoreTransport = {
      fetchJobStatus: vi.fn().mockResolvedValue(null),
      startJobRpc: vi.fn().mockResolvedValue({
        jobId: 'job-drain-1',
        libraryId: 'lib-live',
        status: 'running',
        enrichmentTypes: ['synopsis', 'genre'],
        totalBooks: 2,
        completedBooks: 0,
        failedBooks: 0,
        taskCounters: {
          totalTasks: 4,
          settledTasks: 2,
          enrichedTasks: 2,
          notApplicableTasks: 0,
          unresolvedTasks: 0,
          failedTasks: 0,
        },
        lockedBookIds: ['b-viewed', 'b-other'],
        overwrite: false,
        startedAt: 1_000,
        updatedAt: 2_000,
      }),
      triggerRpc: vi.fn(),
      cancelJobRpc: vi.fn(),
      drainDeltas,
      refreshBookDetails,
      openSseStream: vi.fn<EnrichmentLiveStoreTransport['openSseStream']>(
        async ({onConnected, onFrame}) => {
          streamOpenAttempt++;
          onConnected();
          if (streamOpenAttempt === 1) {
            // Simulate Cloud Run SIGTERM `server:draining` mid-job
            const term = onFrame({
              event: 'server:draining',
              data: '{"reason":"sigterm"}',
            } satisfies ParsedSseFrame);
            return {reachedTerminal: term, shouldRetry: true};
          }
          // Reconnected stream delivers batch:committed (with accidental lower raw settledTasks to test monotonicity) + job:completed
          onFrame({
            event: 'batch:committed',
            data: JSON.stringify({
              jobId: 'job-drain-1',
              libraryId: 'lib-live',
              stageIndex: 0,
              kind: 'synopsis',
              commitSeq: 2,
              totalBooks: 2,
              completedBooks: 1,
              taskCounters: {
                totalTasks: 4,
                settledTasks: 1,
                enrichedTasks: 1,
                notApplicableTasks: 0,
                unresolvedTasks: 0,
                failedTasks: 0,
              },
              previewPatches: [{id: 'b-viewed', primaryGenre: 'Fantasy'}],
              bookUpdates: [
                {
                  bookId: 'b-viewed',
                  stage: 'running',
                  locked: true,
                  updatedFields: ['synopsis'],
                },
                {
                  bookId: 'b-other',
                  stage: 'running',
                  locked: true,
                  updatedFields: ['synopsis'],
                },
              ],
            }),
          });
          const reachedTerminal = onFrame({
            event: 'job:completed',
            data: JSON.stringify({
              jobId: 'job-drain-1',
              libraryId: 'lib-live',
              status: 'completed',
              enrichmentTypes: ['synopsis', 'genre'],
              totalBooks: 2,
              completedBooks: 2,
              failedBooks: 0,
              commitSeq: 3,
              taskCounters: {
                totalTasks: 4,
                settledTasks: 4,
                enrichedTasks: 4,
                notApplicableTasks: 0,
                unresolvedTasks: 0,
                failedTasks: 0,
              },
              lockedBookIds: [],
              overwrite: false,
              startedAt: 1_000,
              updatedAt: 4_000,
              completedAt: 4_000,
            }),
          });
          return {reachedTerminal, shouldRetry: false};
        },
      ),
    };

    const store = new EnrichmentLiveStore(transport);
    const release = store.retainLibrary('lib-live', null);
    const unregisterViewed = store.registerViewedBookDetails(
      'lib-live',
      'b-viewed',
      null,
    );

    const observedPercents: number[] = [];
    store.subscribeLibrary('lib-live', () => {
      observedPercents.push(store.getLibraryState('lib-live').metrics.percent);
    });

    await store.startJob({
      libraryId: 'lib-live',
      enrichmentTypes: ['synopsis', 'genre'],
      bookIds: ['b-viewed', 'b-other'],
    });

    // Advance past 350ms reconnect backoff after `server:draining`
    await vi.advanceTimersByTimeAsync(600);

    expect(streamOpenAttempt).toBe(2);
    // Monotonic progress invariant: 50% -> never dropped to 25% -> 100%!
    for (let i = 1; i < observedPercents.length; i++) {
      expect(observedPercents[i]).toBeGreaterThanOrEqual(
        observedPercents[i - 1],
      );
    }
    expect(store.getLibraryState('lib-live').status).toBe('completed');
    expect(store.getLibraryState('lib-live').metrics.percent).toBe(100);

    // Instant previewPatch landed in EntityCacheStore
    expect(
      useEntityCacheStore.getState().booksByKey['lib-live:b-viewed']
        ?.primaryGenre,
    ).toBe('Fantasy');

    // Only the open/viewed BookDetails book triggered `refreshBookDetails`, NOT `b-other`!
    expect(refreshBookDetails).toHaveBeenCalledWith(
      'lib-live',
      'b-viewed',
      null,
    );
    expect(refreshBookDetails).not.toHaveBeenCalledWith(
      'lib-live',
      'b-other',
      null,
    );
    expect(drainDeltas).toHaveBeenCalled();

    unregisterViewed();
    release();
    store.resetForTesting();
  });

  it('skips bootstrap fetchJobStatus when knownActiveJobId is explicitly null and probes immediately when non-null', async () => {
    const transport: EnrichmentLiveStoreTransport = {
      fetchJobStatus: vi.fn().mockResolvedValue(null),
      startJobRpc: vi.fn(),
      triggerRpc: vi.fn(),
      cancelJobRpc: vi.fn(),
      openSseStream: vi.fn(),
      drainDeltas: vi
        .fn()
        .mockResolvedValue({highestCursorMs: 0, syncedCount: 0}),
    };

    const store = new EnrichmentLiveStore(transport);
    const releaseIdle = store.retainLibrary('lib-idle', null, {
      knownActiveJobId: null,
    });
    await Promise.resolve();
    expect(transport.fetchJobStatus).not.toHaveBeenCalled();
    releaseIdle();

    const releaseActive = store.retainLibrary('lib-running', null, {
      knownActiveJobId: 'job-running-1',
    });
    await Promise.resolve();
    expect(transport.fetchJobStatus).toHaveBeenCalledWith('lib-running');
    releaseActive();
    store.resetForTesting();
  });
});
