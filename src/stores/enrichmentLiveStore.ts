import {notifyEnrichmentJobCompleted} from '../lib/enrichmentNotifications';
import {
  buildStageStepperItems,
  computeEnrichmentProgressMetrics,
  computeSmoothedEtaSeconds,
  type DagStageStepperItem,
  type EnrichmentProgressMetrics,
  formatBackpressureNotice,
  type FormattedBackpressureNotice,
  formatEtaShort,
  formatStageKindsHeadline,
} from '../lib/enrichmentProgress';
import {
  applyBookPatchesToCaches,
  drainSyncChangesPages,
  type EnrichmentCacheUtils,
  openEnrichmentSseStream,
  type ParsedSseFrame,
  parseSseJson,
  type SseBatchCommittedPayload,
  type SseBookTelemetryEntry,
  type SseJobSnapshotPayload,
  type SseJobTelemetryPayload,
} from '../lib/enrichmentSseClient';
import {type trpc, trpcVanilla} from '../lib/trpc';
import type {
  EnrichmentBookStage,
  EnrichmentTaskCounters,
  ProviderBackpressureSummary,
  StoredDagStageTelemetry,
} from '../schemas/enrichmentJob';
import type {EnrichmentKind} from '../types';

export interface BookLiveEnrichmentState {
  readonly bookId: string;
  readonly locked: boolean;
  readonly stage: EnrichmentBookStage | 'idle';
  readonly activeKinds: readonly EnrichmentKind[];
  readonly completedKinds: readonly EnrichmentKind[];
  readonly winningProviders?: Readonly<Record<string, string>>;
  readonly updatedFields?: readonly string[];
  readonly error?: string;
}

export interface LibraryEnrichmentState {
  readonly libraryId: string;
  readonly jobId: string | null;
  readonly status:
    'idle' | 'running' | 'cancelling' | 'completed' | 'cancelled' | 'failed';
  readonly isRunning: boolean;
  readonly isCancelling: boolean;
  readonly isVisible: boolean;
  readonly enrichmentTypes: readonly EnrichmentKind[];
  readonly headlineLabel: string;
  readonly metrics: EnrichmentProgressMetrics;
  readonly stages: readonly DagStageStepperItem[];
  readonly activeStage: DagStageStepperItem | null;
  readonly etaSeconds: number | null;
  readonly etaText: string | null;
  readonly backpressure: readonly ProviderBackpressureSummary[];
  readonly backpressureNotice: FormattedBackpressureNotice | null;
  readonly lockedBookCount: number;
  readonly skippedLockedBookIds: readonly string[];
  readonly lastError?: string;
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly completedAt?: number;
}

const EMPTY_KINDS: readonly EnrichmentKind[] = Object.freeze([]);
const EMPTY_STAGES: readonly DagStageStepperItem[] = Object.freeze([]);
const EMPTY_BACKPRESSURE: readonly ProviderBackpressureSummary[] =
  Object.freeze([]);
const EMPTY_STRINGS: readonly string[] = Object.freeze([]);
const TERMINAL_VISIBILITY_DURATION_MS = 7_500;
const RELEASE_GRACE_MS = 200;

const IDLE_METRICS = computeEnrichmentProgressMetrics({status: 'idle'});

function createIdleBookState(bookId: string): BookLiveEnrichmentState {
  return {
    bookId,
    locked: false,
    stage: 'idle',
    activeKinds: EMPTY_KINDS,
    completedKinds: EMPTY_KINDS,
  };
}

function createIdleLibraryState(libraryId: string): LibraryEnrichmentState {
  return {
    libraryId,
    jobId: null,
    status: 'idle',
    isRunning: false,
    isCancelling: false,
    isVisible: false,
    enrichmentTypes: EMPTY_KINDS,
    headlineLabel: 'Book Details',
    metrics: IDLE_METRICS,
    stages: EMPTY_STAGES,
    activeStage: null,
    etaSeconds: null,
    etaText: null,
    backpressure: EMPTY_BACKPRESSURE,
    backpressureNotice: null,
    lockedBookCount: 0,
    skippedLockedBookIds: EMPTY_STRINGS,
    startedAt: 0,
    updatedAt: 0,
  };
}

function areStringArraysEqual(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  const lenA = a?.length ?? 0;
  const lenB = b?.length ?? 0;
  if (lenA !== lenB) {
    return false;
  }
  if (!a || !b) {
    return true;
  }
  for (let i = 0; i < lenA; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function areBookStatesEqual(
  a: BookLiveEnrichmentState | undefined,
  b: BookLiveEnrichmentState,
): boolean {
  if (!a) {
    return (
      !b.locked &&
      b.stage === 'idle' &&
      b.activeKinds.length === 0 &&
      b.completedKinds.length === 0 &&
      !b.error
    );
  }
  return (
    a.locked === b.locked &&
    a.stage === b.stage &&
    a.error === b.error &&
    areStringArraysEqual(a.activeKinds, b.activeKinds) &&
    areStringArraysEqual(a.completedKinds, b.completedKinds) &&
    areStringArraysEqual(a.updatedFields, b.updatedFields)
  );
}

export interface EnrichmentLiveStoreTransport {
  fetchJobStatus: (libraryId: string) => Promise<SseJobSnapshotPayload | null>;
  startJobRpc: (input: {
    libraryId: string;
    enrichmentTypes: EnrichmentKind[];
    bookIds: string[];
    overwrite?: boolean;
    customGenres?: string[];
  }) => Promise<SseJobSnapshotPayload>;
  triggerRpc: (input: {
    libraryId: string;
    enrichmentTypes: EnrichmentKind[];
    bookIds: string[];
    overwrite?: boolean;
    customGenres?: string[];
  }) => Promise<{
    jobId: string;
    enrichmentTypes: EnrichmentKind[];
    processedCount: number;
    checkedCount: number;
    failedCount: number;
    skippedLockedBookIds: string[];
    results: Array<Record<string, unknown>>;
    snapshot: SseJobSnapshotPayload;
  }>;
  cancelJobRpc: (input: {
    libraryId: string;
    jobId?: string;
  }) => Promise<SseJobSnapshotPayload | null>;
  openSseStream: typeof openEnrichmentSseStream;
  drainDeltas: typeof drainSyncChangesPages;
  refreshBookDetails?: (
    libraryId: string,
    bookId: string,
    utils: EnrichmentCacheUtils,
  ) => Promise<void>;
}

const defaultTransport: EnrichmentLiveStoreTransport = {
  fetchJobStatus: async libraryId => {
    const queryFn = trpcVanilla.enrichmentJobs?.get?.query;
    if (typeof queryFn !== 'function') {
      return null;
    }
    return await queryFn({libraryId});
  },
  startJobRpc: async input => {
    const res = await trpcVanilla.enrichmentJobs.create.mutate({
      ...input,
      wait: false,
    });
    if (res.mode !== 'running') {
      throw new Error('Expected running enrichment job snapshot');
    }
    return res.job;
  },
  triggerRpc: async input => {
    const res = await trpcVanilla.enrichmentJobs.create.mutate({
      ...input,
      wait: true,
    });
    if (res.mode !== 'completed') {
      throw new Error('Expected completed synchronous enrichment result');
    }
    return res.result;
  },
  cancelJobRpc: async input => {
    const mutateFn = trpcVanilla.enrichmentJobs.cancel.mutate;
    return await mutateFn(input);
  },
  openSseStream: openEnrichmentSseStream,
  drainDeltas: drainSyncChangesPages,
  refreshBookDetails: async (libraryId, bookId, utils) => {
    const fullUtils = utils as ReturnType<typeof trpc.useUtils> | null;
    if (fullUtils?.books?.get?.invalidate) {
      await fullUtils.books.get.invalidate({libraryId, bookId});
    }
  },
};

interface ManagedLibraryEntry {
  libraryId: string;
  refCount: number;
  releaseTimer: ReturnType<typeof setTimeout> | null;
  terminalHideTimer: ReturnType<typeof setTimeout> | null;
  sseAbortController: AbortController | null;
  sseRunning: boolean;
  initialCheckDone: boolean;
  utils: EnrichmentCacheUtils;
  state: LibraryEnrichmentState;
  rawTaskCounters: EnrichmentTaskCounters | undefined;
  rawDagStages: StoredDagStageTelemetry[];
  rawTotalBooks: number;
  rawCompletedBooks: number;
  rawCheckedBooks: number;
  rawFailedBooks: number;
  rawSettledBooks: number;
  maxPercentForJob: number;
  lastSyncedCommitSeq: number;
  lastDeltaSyncMs: number;
  deltaSyncInFlight: boolean;
  deltaSyncQueued: boolean;
  dismissedJobId: string | null;
  trackedBookIds: Set<string>;
  viewedDetailBookCounts: Map<string, number>;
}

/**
 * Process-wide client live store multiplexing at most 1 SSE connection per
 * `libraryId`, computing shared monotonic DAG progress/ETA/backpressure state,
 * and exposing `O(1)` per-book `useSyncExternalStore` subscriptions.
 */
export class EnrichmentLiveStore {
  private readonly libraries = new Map<string, ManagedLibraryEntry>();
  private readonly idleLibraryCache = new Map<string, LibraryEnrichmentState>();
  private readonly bookStatesByKey = new Map<string, BookLiveEnrichmentState>();
  private readonly idleBookCache = new Map<string, BookLiveEnrichmentState>();
  private readonly libraryListeners = new Map<string, Set<() => void>>();
  private readonly bookListeners = new Map<string, Set<() => void>>();

  constructor(
    private readonly transport: EnrichmentLiveStoreTransport = defaultTransport,
  ) {}

  private ensureEntry(libraryId: string): ManagedLibraryEntry {
    let entry = this.libraries.get(libraryId);
    if (!entry) {
      entry = {
        libraryId,
        refCount: 0,
        releaseTimer: null,
        terminalHideTimer: null,
        sseAbortController: null,
        sseRunning: false,
        initialCheckDone: false,
        utils: null,
        state: createIdleLibraryState(libraryId),
        rawTaskCounters: undefined,
        rawDagStages: [],
        rawTotalBooks: 0,
        rawCompletedBooks: 0,
        rawCheckedBooks: 0,
        rawFailedBooks: 0,
        rawSettledBooks: 0,
        maxPercentForJob: 0,
        lastSyncedCommitSeq: 0,
        lastDeltaSyncMs: Date.now() - 10_000,
        deltaSyncInFlight: false,
        deltaSyncQueued: false,
        dismissedJobId: null,
        trackedBookIds: new Set<string>(),
        viewedDetailBookCounts: new Map<string, number>(),
      };
      this.libraries.set(libraryId, entry);
    }
    return entry;
  }

  private emitLibrary(libraryId: string): void {
    const listeners = this.libraryListeners.get(libraryId);
    if (!listeners) {
      return;
    }
    for (const listener of listeners) {
      listener();
    }
  }

  private emitBook(libraryId: string, bookId: string): void {
    const listeners = this.bookListeners.get(`${libraryId}:${bookId}`);
    if (!listeners) {
      return;
    }
    for (const listener of listeners) {
      listener();
    }
  }

  subscribeLibrary(libraryId: string, listener: () => void): () => void {
    if (!libraryId) {
      return () => {};
    }
    let set = this.libraryListeners.get(libraryId);
    if (!set) {
      set = new Set();
      this.libraryListeners.set(libraryId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.libraryListeners.delete(libraryId);
      }
    };
  }

  getLibraryState(libraryId: string): LibraryEnrichmentState {
    if (!libraryId) {
      let cached = this.idleLibraryCache.get('');
      if (!cached) {
        cached = createIdleLibraryState('');
        this.idleLibraryCache.set('', cached);
      }
      return cached;
    }
    const existing = this.libraries.get(libraryId);
    if (existing) {
      return existing.state;
    }
    let idle = this.idleLibraryCache.get(libraryId);
    if (!idle) {
      idle = createIdleLibraryState(libraryId);
      this.idleLibraryCache.set(libraryId, idle);
    }
    return idle;
  }

  subscribeBook(
    libraryId: string,
    bookId: string,
    listener: () => void,
  ): () => void {
    if (!libraryId || !bookId) {
      return () => {};
    }
    const key = `${libraryId}:${bookId}`;
    let set = this.bookListeners.get(key);
    if (!set) {
      set = new Set();
      this.bookListeners.set(key, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.bookListeners.delete(key);
      }
    };
  }

  getBookState(libraryId: string, bookId: string): BookLiveEnrichmentState {
    if (!libraryId || !bookId) {
      let empty = this.idleBookCache.get('');
      if (!empty) {
        empty = createIdleBookState('');
        this.idleBookCache.set('', empty);
      }
      return empty;
    }
    const key = `${libraryId}:${bookId}`;
    const active = this.bookStatesByKey.get(key);
    if (active) {
      return active;
    }
    let idle = this.idleBookCache.get(bookId);
    if (!idle) {
      idle = createIdleBookState(bookId);
      this.idleBookCache.set(bookId, idle);
    }
    return idle;
  }

  retainLibrary(
    libraryId: string,
    utils?: EnrichmentCacheUtils,
    options?: {
      readonly knownActiveJobId?: string | null;
      readonly skipIdleBootstrap?: boolean;
    },
  ): () => void {
    if (!libraryId) {
      return () => {};
    }
    const entry = this.ensureEntry(libraryId);
    if (utils) {
      entry.utils = utils;
    }
    if (entry.releaseTimer !== null) {
      clearTimeout(entry.releaseTimer);
      entry.releaseTimer = null;
    }
    entry.refCount++;

    const knownIdle =
      Boolean(options?.skipIdleBootstrap) ||
      (options !== undefined &&
        'knownActiveJobId' in options &&
        options.knownActiveJobId === null &&
        !entry.state.isRunning);

    if (!entry.initialCheckDone && !knownIdle) {
      entry.initialCheckDone = true;
      void this.bootstrapLibraryStatus(entry);
    } else if (entry.state.isRunning && !entry.sseRunning) {
      this.ensureSseConnected(entry);
    }

    return () => {
      entry.refCount = Math.max(0, entry.refCount - 1);
      if (entry.refCount === 0 && entry.releaseTimer === null) {
        entry.releaseTimer = setTimeout(() => {
          entry.releaseTimer = null;
          if (entry.refCount === 0) {
            this.stopSseStream(entry);
            entry.initialCheckDone = false;
          }
        }, RELEASE_GRACE_MS);
      }
    };
  }

  registerViewedBookDetails(
    libraryId: string,
    bookId: string,
    utils?: EnrichmentCacheUtils,
  ): () => void {
    if (!libraryId || !bookId) {
      return () => {};
    }
    const entry = this.ensureEntry(libraryId);
    if (utils) {
      entry.utils = utils;
    }
    const prev = entry.viewedDetailBookCounts.get(bookId) ?? 0;
    entry.viewedDetailBookCounts.set(bookId, prev + 1);
    return () => {
      const cur = entry.viewedDetailBookCounts.get(bookId) ?? 0;
      if (cur <= 1) {
        entry.viewedDetailBookCounts.delete(bookId);
      } else {
        entry.viewedDetailBookCounts.set(bookId, cur - 1);
      }
    };
  }

  getActiveSseStreamCountForTesting(): number {
    let count = 0;
    for (const entry of this.libraries.values()) {
      if (entry.sseRunning) {
        count++;
      }
    }
    return count;
  }

  private async bootstrapLibraryStatus(
    entry: ManagedLibraryEntry,
  ): Promise<void> {
    try {
      const snap = await this.transport.fetchJobStatus(entry.libraryId);
      if (!snap || entry.refCount === 0) {
        return;
      }
      if (snap.status === 'running' || snap.status === 'cancelling') {
        this.applySnapshot(entry, snap);
        this.ensureSseConnected(entry);
      }
    } catch {
      // Quietly ignore initial bootstrap check error
    }
  }

  private stopSseStream(entry: ManagedLibraryEntry): void {
    if (entry.sseAbortController) {
      entry.sseAbortController.abort();
      entry.sseAbortController = null;
    }
    entry.sseRunning = false;
  }

  private ensureSseConnected(entry: ManagedLibraryEntry): void {
    if (entry.sseRunning || entry.refCount === 0) {
      return;
    }
    const controller = new AbortController();
    entry.sseAbortController = controller;
    entry.sseRunning = true;

    void (async () => {
      let attempt = 0;
      let forceRefreshToken = false;
      while (
        !controller.signal.aborted &&
        entry.refCount > 0 &&
        entry.sseAbortController === controller
      ) {
        try {
          const outcome = await this.transport.openSseStream({
            libraryId: entry.libraryId,
            forceRefreshToken,
            signal: controller.signal,
            onConnected: () => {
              attempt = 0;
              forceRefreshToken = false;
            },
            onFrame: frame => this.handleSseFrame(entry, frame),
          });
          if (outcome.reachedTerminal || controller.signal.aborted) {
            break;
          }
          if (!outcome.shouldRetry) {
            break;
          }
          forceRefreshToken = outcome.statusCode === 401;
        } catch {
          if (controller.signal.aborted) {
            break;
          }
        }

        attempt++;
        const backoffMs = Math.min(
          8_000,
          350 * Math.pow(2, Math.min(4, attempt - 1)),
        );
        await new Promise<void>(resolve => {
          const timer = setTimeout(resolve, backoffMs);
          controller.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              resolve();
            },
            {once: true},
          );
        });
      }

      if (entry.sseAbortController === controller) {
        entry.sseAbortController = null;
        entry.sseRunning = false;
      }
    })();
  }

  private updateBookState(
    entry: ManagedLibraryEntry,
    bookId: string,
    next: BookLiveEnrichmentState,
  ): void {
    const key = `${entry.libraryId}:${bookId}`;
    const prev = this.bookStatesByKey.get(key);
    if (areBookStatesEqual(prev, next)) {
      return;
    }
    const isIdle =
      !next.locked &&
      next.stage === 'idle' &&
      next.activeKinds.length === 0 &&
      next.completedKinds.length === 0 &&
      !next.error;

    if (isIdle) {
      this.bookStatesByKey.delete(key);
      entry.trackedBookIds.delete(bookId);
    } else {
      this.bookStatesByKey.set(key, next);
      entry.trackedBookIds.add(bookId);
    }
    this.emitBook(entry.libraryId, bookId);
  }

  private toBookLiveState(
    bookId: string,
    telemetry: SseBookTelemetryEntry | undefined,
    isLocked: boolean,
  ): BookLiveEnrichmentState {
    return {
      bookId,
      locked: isLocked,
      stage: telemetry?.stage ?? (isLocked ? 'queued' : 'idle'),
      activeKinds: telemetry?.activeKinds ?? EMPTY_KINDS,
      completedKinds: telemetry?.completedKinds ?? EMPTY_KINDS,
      ...(telemetry?.winningProviders
        ? {winningProviders: telemetry.winningProviders}
        : {}),
      ...(telemetry?.updatedFields
        ? {updatedFields: telemetry.updatedFields}
        : {}),
      ...(telemetry?.error ? {error: telemetry.error} : {}),
    };
  }

  private recomputeLibraryState(
    entry: ManagedLibraryEntry,
    patch: {
      jobId?: string | null;
      status?: LibraryEnrichmentState['status'];
      enrichmentTypes?: readonly EnrichmentKind[];
      backpressure?: readonly ProviderBackpressureSummary[];
      lockedBookCount?: number;
      skippedLockedBookIds?: readonly string[];
      lastError?: string;
      startedAt?: number;
      updatedAt?: number;
      completedAt?: number;
    },
  ): void {
    const prev = entry.state;
    const nextJobId = patch.jobId !== undefined ? patch.jobId : prev.jobId;
    if (nextJobId !== prev.jobId) {
      entry.maxPercentForJob = 0;
    }

    const status = patch.status ?? prev.status;
    const isRunning = status === 'running' || status === 'cancelling';
    const isCancelling = status === 'cancelling';
    const enrichmentTypes = patch.enrichmentTypes ?? prev.enrichmentTypes;
    const backpressure = patch.backpressure ?? prev.backpressure;

    const rawMetrics = computeEnrichmentProgressMetrics({
      status,
      taskCounters: entry.rawTaskCounters,
      totalBooks: entry.rawTotalBooks,
      completedBooks: entry.rawCompletedBooks,
      checkedBooks: entry.rawCheckedBooks,
      failedBooks: entry.rawFailedBooks,
      settledBooks: entry.rawSettledBooks,
    });

    const monotonicPercent =
      status === 'completed'
        ? 100
        : Math.max(entry.maxPercentForJob, rawMetrics.percent);
    entry.maxPercentForJob = monotonicPercent;

    const metrics: EnrichmentProgressMetrics =
      monotonicPercent === rawMetrics.percent
        ? rawMetrics
        : {
            ...rawMetrics,
            percent: monotonicPercent,
            fraction: monotonicPercent / 100,
          };

    const stages = buildStageStepperItems(entry.rawDagStages);
    const activeStage =
      stages.find(s => s.status === 'running') ??
      stages.find(s => s.status === 'pending') ??
      null;

    const startedAt = patch.startedAt ?? (prev.startedAt || Date.now());
    const maxBackpressureWaitMs = backpressure.reduce(
      (max, b) => Math.max(max, b.cooldownRemainingMs, b.estimatedWaitMs),
      0,
    );
    const etaSeconds = isRunning
      ? computeSmoothedEtaSeconds({
          startedAtMs: startedAt,
          nowMs: Date.now(),
          settledTasks: metrics.settledTasks,
          totalTasks: metrics.totalTasks,
          maxBackpressureWaitMs,
          previousEtaSeconds: prev.etaSeconds,
        })
      : null;

    const isTerminal =
      status === 'completed' || status === 'cancelled' || status === 'failed';
    const isVisible =
      isRunning ||
      (isTerminal &&
        Boolean(nextJobId) &&
        entry.dismissedJobId !== nextJobId &&
        entry.rawTotalBooks > 0);

    entry.state = {
      libraryId: entry.libraryId,
      jobId: nextJobId,
      status,
      isRunning,
      isCancelling,
      isVisible,
      enrichmentTypes,
      headlineLabel: formatStageKindsHeadline(enrichmentTypes),
      metrics,
      stages,
      activeStage,
      etaSeconds,
      etaText: formatEtaShort(etaSeconds),
      backpressure,
      backpressureNotice: isRunning
        ? formatBackpressureNotice(backpressure)
        : null,
      lockedBookCount:
        patch.lockedBookCount ?? (isRunning ? prev.lockedBookCount : 0),
      skippedLockedBookIds:
        patch.skippedLockedBookIds ?? prev.skippedLockedBookIds,
      ...(patch.lastError !== undefined
        ? {lastError: patch.lastError}
        : prev.lastError
          ? {lastError: prev.lastError}
          : {}),
      startedAt,
      updatedAt: patch.updatedAt ?? Date.now(),
      ...(patch.completedAt !== undefined
        ? {completedAt: patch.completedAt}
        : prev.completedAt !== undefined && !isRunning
          ? {completedAt: prev.completedAt}
          : {}),
    };

    this.emitLibrary(entry.libraryId);
  }

  private scheduleDeltaSync(
    entry: ManagedLibraryEntry,
    commitSeq?: number,
    proseUpdatedBookIds?: readonly string[],
  ): void {
    if (
      typeof commitSeq === 'number' &&
      commitSeq > 0 &&
      commitSeq <= entry.lastSyncedCommitSeq &&
      (!proseUpdatedBookIds || proseUpdatedBookIds.length === 0)
    ) {
      return;
    }
    if (
      typeof commitSeq === 'number' &&
      commitSeq > entry.lastSyncedCommitSeq
    ) {
      entry.lastSyncedCommitSeq = commitSeq;
    }

    if (proseUpdatedBookIds && proseUpdatedBookIds.length > 0) {
      for (const bookId of proseUpdatedBookIds) {
        if ((entry.viewedDetailBookCounts.get(bookId) ?? 0) > 0) {
          void this.transport.refreshBookDetails?.(
            entry.libraryId,
            bookId,
            entry.utils,
          );
        }
      }
    }

    if (entry.deltaSyncInFlight) {
      entry.deltaSyncQueued = true;
      return;
    }

    entry.deltaSyncInFlight = true;
    void (async () => {
      try {
        do {
          entry.deltaSyncQueued = false;
          const res = await this.transport.drainDeltas({
            targetLibId: entry.libraryId,
            lastDeltaSyncMs: entry.lastDeltaSyncMs,
            isStillActiveLibrary: () => this.libraries.has(entry.libraryId),
            utils: entry.utils,
          });
          if (res.highestCursorMs > entry.lastDeltaSyncMs) {
            entry.lastDeltaSyncMs = res.highestCursorMs;
          }
        } while (entry.deltaSyncQueued);
      } finally {
        entry.deltaSyncInFlight = false;
      }
    })();
  }

  private applySnapshot(
    entry: ManagedLibraryEntry,
    snap: SseJobSnapshotPayload,
  ): void {
    if (entry.terminalHideTimer !== null) {
      clearTimeout(entry.terminalHideTimer);
      entry.terminalHideTimer = null;
    }

    const isRunning = snap.status === 'running' || snap.status === 'cancelling';
    entry.rawTotalBooks = snap.totalBooks ?? 0;
    entry.rawCompletedBooks = snap.completedBooks ?? 0;
    entry.rawCheckedBooks = snap.checkedBooks ?? 0;
    entry.rawFailedBooks = snap.failedBooks ?? 0;
    entry.rawSettledBooks =
      snap.settledBooks ??
      entry.rawCompletedBooks + entry.rawCheckedBooks + entry.rawFailedBooks;
    if (snap.taskCounters) {
      entry.rawTaskCounters = snap.taskCounters;
    }
    if (snap.dagStages) {
      entry.rawDagStages = snap.dagStages;
    }

    const lockedSet = new Set<string>(
      isRunning ? (snap.lockedBookIds ?? []) : [],
    );
    const incomingStates = snap.perBookStates ?? {};
    const candidateBookIds = new Set<string>([
      ...Object.keys(incomingStates),
      ...Array.from(lockedSet),
      ...Array.from(entry.trackedBookIds),
    ]);

    for (const bookId of candidateBookIds) {
      const telemetry = incomingStates[bookId];
      const isBookLocked =
        isRunning && (lockedSet.has(bookId) || Boolean(telemetry?.locked));
      if (!telemetry && !isBookLocked) {
        this.updateBookState(entry, bookId, createIdleBookState(bookId));
      } else {
        this.updateBookState(
          entry,
          bookId,
          this.toBookLiveState(bookId, telemetry, isBookLocked),
        );
      }
    }

    this.recomputeLibraryState(entry, {
      jobId: snap.jobId,
      status: snap.status,
      enrichmentTypes: snap.enrichmentTypes ?? EMPTY_KINDS,
      backpressure: snap.backpressure ?? EMPTY_BACKPRESSURE,
      lockedBookCount: lockedSet.size,
      skippedLockedBookIds: snap.skippedLockedBookIds ?? EMPTY_STRINGS,
      lastError: snap.lastError,
      startedAt: snap.startedAt,
      updatedAt: snap.updatedAt,
      completedAt: snap.completedAt,
    });

    if (
      typeof snap.commitSeq === 'number' &&
      snap.commitSeq > entry.lastSyncedCommitSeq
    ) {
      const viewedIds = Array.from(entry.viewedDetailBookCounts.keys());
      this.scheduleDeltaSync(entry, snap.commitSeq, viewedIds);
    }

    if (
      snap.status === 'completed' ||
      snap.status === 'cancelled' ||
      snap.status === 'failed'
    ) {
      this.handleTerminalSettlement(entry, snap);
    }
  }

  private handleTerminalSettlement(
    entry: ManagedLibraryEntry,
    snap: SseJobSnapshotPayload,
  ): void {
    this.stopSseStream(entry);

    // Ensure every tracked book lock is cleared on terminal job completion
    for (const bookId of Array.from(entry.trackedBookIds)) {
      const current = this.getBookState(entry.libraryId, bookId);
      if (current.locked) {
        this.updateBookState(entry, bookId, {
          ...current,
          locked: false,
          stage:
            current.stage === 'queued' || current.stage === 'running'
              ? 'unchanged'
              : current.stage,
          activeKinds: EMPTY_KINDS,
        });
      }
    }

    const viewedIds = Array.from(entry.viewedDetailBookCounts.keys());
    this.scheduleDeltaSync(
      entry,
      (snap.commitSeq ?? entry.lastSyncedCommitSeq) + 1,
      viewedIds,
    );

    if (snap.status === 'completed' && snap.jobId) {
      void notifyEnrichmentJobCompleted({
        jobId: snap.jobId,
        libraryId: entry.libraryId,
        enrichmentLabel: formatStageKindsHeadline(snap.enrichmentTypes ?? []),
        completedCount: snap.completedBooks ?? 0,
        totalCount: snap.totalBooks ?? 0,
      });
    }

    if (entry.terminalHideTimer !== null) {
      clearTimeout(entry.terminalHideTimer);
    }
    const settledJobId = snap.jobId;
    entry.terminalHideTimer = setTimeout(() => {
      entry.terminalHideTimer = null;
      if (entry.state.jobId === settledJobId && !entry.state.isRunning) {
        entry.dismissedJobId = settledJobId;
        this.recomputeLibraryState(entry, {});
        for (const bookId of Array.from(entry.trackedBookIds)) {
          this.updateBookState(entry, bookId, createIdleBookState(bookId));
        }
      }
    }, TERMINAL_VISIBILITY_DURATION_MS);
  }

  handleSseFrame(entry: ManagedLibraryEntry, frame: ParsedSseFrame): boolean {
    if (frame.event === 'server:draining') {
      return false;
    }

    if (frame.event === 'job:snapshot') {
      const snap = parseSseJson<SseJobSnapshotPayload>(frame.data);
      if (!snap) {
        return false;
      }
      this.applySnapshot(entry, snap);
      return (
        snap.status === 'completed' ||
        snap.status === 'cancelled' ||
        snap.status === 'failed'
      );
    }

    if (frame.event === 'batch:committed') {
      const data = parseSseJson<SseBatchCommittedPayload>(frame.data);
      if (!data) {
        return false;
      }
      entry.rawTotalBooks = data.totalBooks ?? entry.rawTotalBooks;
      entry.rawCompletedBooks = data.completedBooks ?? entry.rawCompletedBooks;
      entry.rawCheckedBooks = data.checkedBooks ?? entry.rawCheckedBooks;
      entry.rawFailedBooks = data.failedBooks ?? entry.rawFailedBooks;
      entry.rawSettledBooks =
        data.settledBooks ??
        entry.rawCompletedBooks + entry.rawCheckedBooks + entry.rawFailedBooks;
      if (data.taskCounters) {
        entry.rawTaskCounters = data.taskCounters;
      }
      if (data.dagStages) {
        entry.rawDagStages = data.dagStages;
      }

      if (data.previewPatches && data.previewPatches.length > 0) {
        applyBookPatchesToCaches(
          entry.libraryId,
          data.previewPatches,
          entry.utils,
        );
      }

      const releasedSet = new Set<string>(data.releasedBookIds ?? []);
      const proseUpdatedBookIds: string[] = [];

      for (const update of data.bookUpdates ?? []) {
        const isLocked =
          !releasedSet.has(update.bookId) && update.locked !== false;
        this.updateBookState(
          entry,
          update.bookId,
          this.toBookLiveState(update.bookId, update, isLocked),
        );
        if (
          update.updatedFields?.includes('synopsis') ||
          update.updatedFields?.includes('authorBio') ||
          data.kind === 'synopsis' ||
          data.kind === 'authorBio'
        ) {
          proseUpdatedBookIds.push(update.bookId);
        }
      }

      for (const releasedId of releasedSet) {
        const cur = this.getBookState(entry.libraryId, releasedId);
        if (cur.locked) {
          this.updateBookState(entry, releasedId, {
            ...cur,
            locked: false,
            stage:
              cur.stage === 'queued' || cur.stage === 'running'
                ? 'unchanged'
                : cur.stage,
            activeKinds: EMPTY_KINDS,
          });
        }
      }

      let lockedBookCount = 0;
      for (const bookId of entry.trackedBookIds) {
        if (this.getBookState(entry.libraryId, bookId).locked) {
          lockedBookCount++;
        }
      }

      this.recomputeLibraryState(entry, {
        jobId: data.jobId || entry.state.jobId,
        status: 'running',
        backpressure: data.backpressure ?? entry.state.backpressure,
        lockedBookCount,
        updatedAt: Date.now(),
      });

      this.scheduleDeltaSync(entry, data.commitSeq, proseUpdatedBookIds);
      return false;
    }

    if (frame.event === 'job:telemetry') {
      const data = parseSseJson<SseJobTelemetryPayload>(frame.data);
      if (!data) {
        return false;
      }
      this.recomputeLibraryState(entry, {
        backpressure: data.backpressure ?? EMPTY_BACKPRESSURE,
        updatedAt: Date.now(),
      });
      return false;
    }

    if (frame.event === 'job:completed') {
      const snap = parseSseJson<SseJobSnapshotPayload>(frame.data);
      if (snap) {
        this.applySnapshot(entry, snap);
      }
      return true;
    }

    return false;
  }

  notifyServerStartedJob(
    libraryId: string,
    snapshot?: SseJobSnapshotPayload | null,
  ): void {
    if (!libraryId) {
      return;
    }
    const entry = this.ensureEntry(libraryId);
    if (snapshot) {
      this.applySnapshot(entry, snapshot);
    }
    if (!snapshot || snapshot.status === 'running') {
      this.ensureSseConnected(entry);
    }
  }

  async startJob(params: {
    libraryId: string;
    enrichmentTypes: EnrichmentKind[];
    bookIds: string[];
    overwrite?: boolean;
    customGenres?: string[];
  }): Promise<SseJobSnapshotPayload> {
    const entry = this.ensureEntry(params.libraryId);
    const snap = await this.transport.startJobRpc(params);
    this.applySnapshot(entry, snap);
    if (snap.status === 'running' || snap.status === 'cancelling') {
      this.ensureSseConnected(entry);
    }
    return snap;
  }

  async triggerAndWait(params: {
    libraryId: string;
    enrichmentTypes: EnrichmentKind[];
    bookIds: string[];
    overwrite?: boolean;
    customGenres?: string[];
  }) {
    const entry = this.ensureEntry(params.libraryId);
    const now = Date.now();
    // Apply optimistic per-book lock immediately for unlocked books while awaiting RPC
    for (const bookId of params.bookIds) {
      const current = this.getBookState(params.libraryId, bookId);
      if (!current.locked) {
        this.updateBookState(entry, bookId, {
          bookId,
          locked: true,
          stage: 'running',
          activeKinds: params.enrichmentTypes,
          completedKinds: EMPTY_KINDS,
        });
      }
    }
    this.ensureSseConnected(entry);

    try {
      const res = await this.transport.triggerRpc(params);
      if (res.snapshot) {
        this.applySnapshot(entry, res.snapshot);
      } else {
        for (const bookId of params.bookIds) {
          this.updateBookState(entry, bookId, {
            bookId,
            locked: false,
            stage: 'completed',
            activeKinds: EMPTY_KINDS,
            completedKinds: params.enrichmentTypes,
          });
        }
      }
      this.scheduleDeltaSync(
        entry,
        (res.snapshot?.commitSeq ?? entry.lastSyncedCommitSeq) + 1,
        params.bookIds,
      );
      return res;
    } catch (err) {
      for (const bookId of params.bookIds) {
        this.updateBookState(entry, bookId, {
          bookId,
          locked: false,
          stage: 'failed',
          activeKinds: EMPTY_KINDS,
          completedKinds: EMPTY_KINDS,
          error: err instanceof Error ? err.message : 'Enrichment failed',
        });
      }
      this.recomputeLibraryState(entry, {
        updatedAt: now,
        lastError: err instanceof Error ? err.message : 'Enrichment failed',
      });
      throw err;
    }
  }

  async cancelJob(
    libraryId: string,
    jobId?: string,
  ): Promise<SseJobSnapshotPayload | null> {
    if (!libraryId) {
      return null;
    }
    const entry = this.ensureEntry(libraryId);
    if (entry.state.isRunning) {
      this.recomputeLibraryState(entry, {status: 'cancelling'});
    }
    const snap = await this.transport.cancelJobRpc({
      libraryId,
      ...(jobId
        ? {jobId}
        : entry.state.jobId
          ? {jobId: entry.state.jobId}
          : {}),
    });
    if (snap) {
      this.applySnapshot(entry, snap);
    }
    return snap;
  }

  dismissBanner(libraryId: string): void {
    const entry = this.libraries.get(libraryId);
    if (!entry || entry.state.isRunning) {
      return;
    }
    entry.dismissedJobId = entry.state.jobId;
    this.recomputeLibraryState(entry, {});
  }

  applyIncomingFrameForTesting(
    libraryId: string,
    frame: ParsedSseFrame,
  ): boolean {
    const entry = this.ensureEntry(libraryId);
    return this.handleSseFrame(entry, frame);
  }

  resetForTesting(): void {
    for (const entry of this.libraries.values()) {
      if (entry.releaseTimer !== null) {
        clearTimeout(entry.releaseTimer);
      }
      if (entry.terminalHideTimer !== null) {
        clearTimeout(entry.terminalHideTimer);
      }
      this.stopSseStream(entry);
    }
    this.libraries.clear();
    this.bookStatesByKey.clear();
    this.libraryListeners.clear();
    this.bookListeners.clear();
  }
}

export const enrichmentLiveStore = new EnrichmentLiveStore();
