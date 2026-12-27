import type {EnrichmentKind} from '../../../types';
import {serverLogger} from '../../logging/logger';
import {
  collectProviderBackpressureSummaries,
  enrichmentOrchestrator,
  FirestoreLibraryPersistenceTarget,
} from '../metadata';
import {globalProviderGovernor} from '../scheduler';
import {
  buildJobSnapshot,
  checkCrossReplicaCancellationOrFence,
  computeJobProgressCounters,
  type PersistJobResult,
  renewJobLeaseInFirestore,
  serializeJobTx,
} from './jobStore';
import {
  type BookJobTelemetryEntry,
  type EnrichmentJobSnapshot,
  type EnrichmentSseEvent,
  type InternalJobState,
  JOB_HEARTBEAT_INTERVAL_MS,
  JOB_LEASE_TTL_MS,
  JOB_TELEMETRY_INTERVAL_MS,
  type JobLoopExitReason,
  SSE_TELEMETRY_DEBOUNCE_MS,
} from './jobTypes';

export interface RunDagJobLoopCallbacks {
  workerId: string;
  maxRunMs?: number;
  isJobActiveLocally: (job: InternalJobState) => boolean;
  emitLibraryEvent: (libraryId: string, event: EnrichmentSseEvent) => void;
  markJobFencedInMemory: (job: InternalJobState) => void;
  markJobCancelledInMemory: (job: InternalJobState) => void;
  persistJobState: (
    job: InternalJobState,
    snapshot: EnrichmentJobSnapshot,
    options?: {incrementCommitSeq?: boolean},
  ) => Promise<PersistJobResult>;
  onJobTerminal?: (job: InternalJobState) => void | Promise<void>;
}

interface BookOutcomeAccumulator {
  enrichedCount: number;
  failedCount: number;
  lastError?: string;
}

export async function runEnrichmentDagJobLoop(
  job: InternalJobState,
  callbacks: RunDagJobLoopCallbacks,
): Promise<JobLoopExitReason> {
  const {
    workerId,
    maxRunMs,
    isJobActiveLocally,
    emitLibraryEvent,
    markJobFencedInMemory,
    markJobCancelledInMemory,
    persistJobState,
    onJobTerminal,
  } = callbacks;

  let emittedTerminalEvent = false;
  let pendingTelemetryTimer: ReturnType<typeof setTimeout> | null = null;
  const bookOutcomeAccumulators = new Map<string, BookOutcomeAccumulator>();

  const getActiveKindsForBackpressure = (): EnrichmentKind[] => {
    const runningStage = job.dagStages.find(s => s.status === 'running');
    return runningStage ? runningStage.kinds : job.enrichmentTypes;
  };

  const broadcastTelemetryNow = () => {
    if (job.status !== 'running' || job.fenced || !isJobActiveLocally(job)) {
      return;
    }
    const backpressure = collectProviderBackpressureSummaries(
      getActiveKindsForBackpressure(),
      'BATCH',
    );
    job.backpressure = backpressure;
    emitLibraryEvent(job.libraryId, {
      type: 'job:telemetry',
      payload: {
        jobId: job.jobId,
        libraryId: job.libraryId,
        backpressure,
        providerTelemetry: globalProviderGovernor.getTelemetrySummary('BATCH'),
      },
    });
  };

  const emitTelemetryThrottled = () => {
    if (pendingTelemetryTimer !== null) {
      return;
    }
    pendingTelemetryTimer = setTimeout(() => {
      pendingTelemetryTimer = null;
      broadcastTelemetryNow();
    }, SSE_TELEMETRY_DEBOUNCE_MS);
    pendingTelemetryTimer.unref?.();
  };

  const unsubscribeGovernor = globalProviderGovernor.subscribe(() => {
    if (job.status !== 'running' || job.fenced || !isJobActiveLocally(job)) {
      return;
    }
    emitTelemetryThrottled();
  });

  const telemetryTimer = setInterval(() => {
    if (
      job.status !== 'running' ||
      job.fenced ||
      job.draining ||
      !isJobActiveLocally(job)
    ) {
      return;
    }
    const activeBackpressure = collectProviderBackpressureSummaries(
      getActiveKindsForBackpressure(),
      'BATCH',
    );
    if (activeBackpressure.length > 0 || job.backpressure.length > 0) {
      job.backpressure = activeBackpressure;
      emitLibraryEvent(job.libraryId, {
        type: 'job:telemetry',
        payload: {
          jobId: job.jobId,
          libraryId: job.libraryId,
          backpressure: activeBackpressure,
          providerTelemetry:
            globalProviderGovernor.getTelemetrySummary('BATCH'),
        },
      });
    }
  }, JOB_TELEMETRY_INTERVAL_MS);
  telemetryTimer.unref?.();

  const heartbeatTimer = setInterval(() => {
    void serializeJobTx(job, async () => {
      if (
        job.status !== 'running' ||
        job.fenced ||
        job.draining ||
        !isJobActiveLocally(job)
      ) {
        return;
      }
      const leaseState = await renewJobLeaseInFirestore(job, workerId);
      if (leaseState.fenced) {
        markJobFencedInMemory(job);
      } else if (leaseState.cancelled) {
        markJobCancelledInMemory(job);
      }
    });
  }, JOB_HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref?.();

  try {
    const preCheck = await serializeJobTx(job, () =>
      checkCrossReplicaCancellationOrFence(job, workerId),
    );
    if (preCheck === 'fenced') {
      markJobFencedInMemory(job);
      return 'fenced';
    }
    if (preCheck === 'cancelled') {
      markJobCancelledInMemory(job);
      return 'cancelled';
    }

    const unfinishedBookIds = job.bookIds.filter(
      id => !job.completedBookIds.has(id),
    );

    const dataset = await FirestoreLibraryPersistenceTarget.loadForBooks(
      job.libraryId,
      unfinishedBookIds,
      {signal: job.abortController.signal},
    );

    if (job.fenced || !isJobActiveLocally(job)) {
      return 'fenced';
    }
    if (job.draining) {
      return 'draining';
    }
    if (job.cancelRequested || job.abortController.signal.aborted) {
      markJobCancelledInMemory(job);
    }

    if (
      dataset.missingOrUntitledBookIds.length > 0 &&
      job.status === 'running'
    ) {
      const now = Date.now();
      for (const missingId of dataset.missingOrUntitledBookIds) {
        job.lockedBookIds.delete(missingId);
        job.completedBookIds.add(missingId);
        job.perBookStates.set(missingId, {
          bookId: missingId,
          stage: 'unchanged',
          locked: false,
          updatedAt: now,
        });
      }
      job.updatedAt = now;
    }

    if (job.status === 'running' && !job.fenced && !job.draining) {
      const orchestratorResult = await enrichmentOrchestrator.run({
        books: dataset.books,
        requestedKinds: job.enrichmentTypes,
        persistenceTarget: dataset.target,
        libraryId: job.libraryId,
        tenantKey: `${job.libraryId}:${job.jobId}`,
        priority: 'BATCH',
        overwrite: job.overwrite,
        overwriteBookIds: job.overwriteBookIds,
        allowAiFallback: job.allowAiFallback,
        customGenres: job.customGenres,
        settledTaskKeys: job.settledTaskKeys,
        initialTaskCounters: job.taskCounters,
        maxRunMs,
        signal: job.abortController.signal,
        onPlanCompiled: async ({
          plan,
          dagStages,
          taskCounters,
          alreadyCompletedBookIds,
        }) => {
          if (job.fenced || !isJobActiveLocally(job)) {
            return;
          }
          const now = Date.now();
          job.dagStages = dagStages.map(s => ({...s, kinds: [...s.kinds]}));
          job.taskCounters = {...taskCounters};

          for (const doneId of alreadyCompletedBookIds) {
            job.lockedBookIds.delete(doneId);
            job.completedBookIds.add(doneId);
            const prev = job.perBookStates.get(doneId);
            const hasPriorUpdates = Boolean(
              prev?.updatedFields && prev.updatedFields.length > 0,
            );
            job.perBookStates.set(doneId, {
              bookId: doneId,
              stage: hasPriorUpdates ? 'completed' : 'unchanged',
              locked: false,
              ...(prev?.completedKinds
                ? {completedKinds: prev.completedKinds}
                : {}),
              ...(prev?.winningProviders
                ? {winningProviders: prev.winningProviders}
                : {}),
              ...(prev?.updatedFields
                ? {updatedFields: prev.updatedFields}
                : {}),
              updatedAt: now,
            });
          }

          for (const [bookId, specs] of plan.tasksByBookId.entries()) {
            if (job.completedBookIds.has(bookId)) {
              continue;
            }
            const prev = job.perBookStates.get(bookId);
            const activeKinds = specs
              .filter(s => !job.settledTaskKeys.has(s.taskKey))
              .map(s => s.kind);
            job.perBookStates.set(bookId, {
              bookId,
              stage: 'running',
              locked: true,
              activeKinds,
              ...(prev?.completedKinds
                ? {completedKinds: prev.completedKinds}
                : {}),
              ...(prev?.winningProviders
                ? {winningProviders: prev.winningProviders}
                : {}),
              ...(prev?.updatedFields
                ? {updatedFields: prev.updatedFields}
                : {}),
              updatedAt: now,
            });
          }

          job.updatedAt = now;
          const snap = buildJobSnapshot(job);
          const persisted = await serializeJobTx(job, () =>
            persistJobState(job, snap),
          );
          if (persisted.fenced) {
            markJobFencedInMemory(job);
            return;
          }
          if (persisted.cancelled) {
            markJobCancelledInMemory(job);
            return;
          }
          emitLibraryEvent(job.libraryId, {
            type: 'job:snapshot',
            payload: buildJobSnapshot(job),
          });
        },
        onStageStatusChanged: async ({stageIndex, dagStages, backpressure}) => {
          if (
            job.fenced ||
            job.status !== 'running' ||
            !isJobActiveLocally(job)
          ) {
            return;
          }
          job.stageIndex = stageIndex;
          job.dagStages = dagStages.map(s => ({...s, kinds: [...s.kinds]}));
          job.backpressure = [...backpressure];
          job.updatedAt = Date.now();
          emitLibraryEvent(job.libraryId, {
            type: 'job:snapshot',
            payload: buildJobSnapshot(job),
          });
        },
        onBatchCommitted: async event => {
          if (job.fenced || !isJobActiveLocally(job)) {
            return;
          }

          const liveFenceState = await serializeJobTx(job, () =>
            checkCrossReplicaCancellationOrFence(job, workerId),
          );
          if (liveFenceState === 'fenced') {
            markJobFencedInMemory(job);
            return;
          }
          if (liveFenceState === 'cancelled') {
            markJobCancelledInMemory(job);
            return;
          }

          const now = Date.now();
          job.stageIndex = event.report.stageIndex;
          job.taskCounters = {...event.taskCounters};
          job.dagStages = event.dagStages.map(s => ({
            ...s,
            kinds: [...s.kinds],
          }));
          job.backpressure = [...event.backpressure];
          for (const key of event.newlySettledTaskKeys) {
            job.settledTaskKeys.add(key);
          }
          for (const patch of event.report.previewPatches) {
            job.accumulatedResults.push(patch);
          }

          const releasedSet = new Set(event.newlyCompletedBookIds);
          const touchedTelemetry: BookJobTelemetryEntry[] = [];

          for (const bookUpdate of event.report.bookUpdates) {
            const prev = job.perBookStates.get(bookUpdate.bookId);
            const acc = bookOutcomeAccumulators.get(bookUpdate.bookId) ?? {
              enrichedCount: prev?.updatedFields?.length ?? 0,
              failedCount: prev?.error ? 1 : 0,
              lastError: prev?.error,
            };

            if (bookUpdate.outcome === 'enriched') {
              acc.enrichedCount++;
            } else if (bookUpdate.outcome === 'failed') {
              acc.failedCount++;
              acc.lastError = bookUpdate.error;
              job.lastError = (bookUpdate.error || 'Batch error').slice(0, 500);
            }
            bookOutcomeAccumulators.set(bookUpdate.bookId, acc);

            const mergedProviders = {
              ...(prev?.winningProviders ?? {}),
              ...(bookUpdate.winningProviders ?? {}),
            };
            const mergedFields = Array.from(
              new Set([
                ...(prev?.updatedFields ?? []),
                ...(bookUpdate.updatedFields ?? []),
              ]),
            );
            const completedKinds = Array.from(
              new Set([...(prev?.completedKinds ?? []), bookUpdate.kind]),
            );
            const remainingActiveKinds = (prev?.activeKinds ?? []).filter(
              k => k !== bookUpdate.kind,
            );

            const isBookReleased = releasedSet.has(bookUpdate.bookId);
            let nextStage: BookJobTelemetryEntry['stage'] = 'running';
            if (isBookReleased) {
              job.lockedBookIds.delete(bookUpdate.bookId);
              job.completedBookIds.add(bookUpdate.bookId);
              if (acc.enrichedCount > 0 || mergedFields.length > 0) {
                nextStage = 'completed';
              } else if (acc.failedCount > 0) {
                nextStage = 'failed';
              } else {
                nextStage = 'unchanged';
              }
            }

            const entry: BookJobTelemetryEntry = {
              bookId: bookUpdate.bookId,
              stage: nextStage,
              locked: !isBookReleased,
              ...(remainingActiveKinds.length > 0 && !isBookReleased
                ? {activeKinds: remainingActiveKinds}
                : {}),
              ...(completedKinds.length > 0 ? {completedKinds} : {}),
              ...(Object.keys(mergedProviders).length > 0
                ? {winningProviders: mergedProviders}
                : {}),
              ...(mergedFields.length > 0 ? {updatedFields: mergedFields} : {}),
              ...(acc.lastError ? {error: acc.lastError} : {}),
              updatedAt: now,
            };
            job.perBookStates.set(bookUpdate.bookId, entry);
            touchedTelemetry.push(entry);
          }

          for (const releasedId of event.newlyCompletedBookIds) {
            if (job.lockedBookIds.has(releasedId)) {
              job.lockedBookIds.delete(releasedId);
              job.completedBookIds.add(releasedId);
              const prev = job.perBookStates.get(releasedId);
              const entry: BookJobTelemetryEntry = {
                bookId: releasedId,
                stage:
                  prev?.updatedFields && prev.updatedFields.length > 0
                    ? 'completed'
                    : 'unchanged',
                locked: false,
                ...(prev?.completedKinds
                  ? {completedKinds: prev.completedKinds}
                  : {}),
                ...(prev?.winningProviders
                  ? {winningProviders: prev.winningProviders}
                  : {}),
                ...(prev?.updatedFields
                  ? {updatedFields: prev.updatedFields}
                  : {}),
                updatedAt: now,
              };
              job.perBookStates.set(releasedId, entry);
              touchedTelemetry.push(entry);
            }
          }

          job.leaseExpiresAtMs = now + JOB_LEASE_TTL_MS;
          job.updatedAt = now;

          const postBatchSnap = buildJobSnapshot(job);
          const persistRes = await serializeJobTx(job, () =>
            persistJobState(job, postBatchSnap, {incrementCommitSeq: true}),
          );
          if (persistRes.fenced) {
            markJobFencedInMemory(job);
            return;
          }
          if (persistRes.cancelled) {
            markJobCancelledInMemory(job);
            return;
          }
          job.commitSeq = persistRes.commitSeq;

          const counters = computeJobProgressCounters(job);
          emitLibraryEvent(job.libraryId, {
            type: 'batch:committed',
            payload: {
              jobId: job.jobId,
              libraryId: job.libraryId,
              kind: event.report.kind,
              stageIndex: event.report.stageIndex,
              commitSeq: job.commitSeq,
              previewPatches: [...event.report.previewPatches],
              releasedBookIds: [...event.newlyCompletedBookIds],
              bookUpdates: touchedTelemetry,
              totalBooks: counters.totalBooks,
              completedBooks: counters.completedBooks,
              checkedBooks: counters.checkedBooks,
              failedBooks: counters.failedBooks,
              settledBooks: counters.settledBooks,
              taskCounters: {...job.taskCounters},
              dagStages: job.dagStages.map(s => ({...s, kinds: [...s.kinds]})),
              backpressure: [...job.backpressure],
            },
          });
        },
      });

      if (orchestratorResult.checkpointed && !job.cancelRequested) {
        job.stopReason = 'time_budget';
        const checkpointSnap = buildJobSnapshot(job);
        await serializeJobTx(job, () => persistJobState(job, checkpointSnap));
        return 'time_budget';
      }
    }

    if (job.draining) {
      return 'draining';
    }
    if (job.fenced || !isJobActiveLocally(job)) {
      return 'fenced';
    }

    const now = Date.now();
    job.lockedBookIds.clear();
    job.backpressure = [];

    for (const [bookId, entry] of job.perBookStates.entries()) {
      if (entry.stage === 'queued' || entry.stage === 'running') {
        job.completedBookIds.add(bookId);
        job.perBookStates.set(bookId, {
          ...entry,
          stage: 'unchanged',
          locked: false,
          activeKinds: undefined,
          updatedAt: now,
        });
      } else if (entry.locked) {
        job.perBookStates.set(bookId, {
          ...entry,
          locked: false,
          activeKinds: undefined,
        });
      }
    }

    if (job.cancelRequested || job.status === 'cancelled') {
      job.status = 'cancelled';
    } else {
      const finalCounters = computeJobProgressCounters(job);
      const allFailed =
        finalCounters.completedBooks === 0 &&
        finalCounters.checkedBooks === 0 &&
        finalCounters.failedBooks > 0;
      job.status = allFailed ? 'failed' : 'completed';
    }

    job.updatedAt = now;
    job.completedAt = now;

    const finalSnap = buildJobSnapshot(job);
    const finalPersist = await serializeJobTx(job, () =>
      persistJobState(job, finalSnap, {incrementCommitSeq: true}),
    );
    if (finalPersist.fenced) {
      markJobFencedInMemory(job);
      return 'fenced';
    }
    if (finalPersist.cancelled && job.status !== 'cancelled') {
      markJobCancelledInMemory(job);
    }
    job.commitSeq = finalPersist.commitSeq;

    const committedFinalSnap = buildJobSnapshot(job);
    emitLibraryEvent(job.libraryId, {
      type: 'job:completed',
      payload: committedFinalSnap,
    });
    emittedTerminalEvent = true;

    if (job.status === 'cancelled') {
      return 'cancelled';
    }
    if (job.status === 'failed') {
      return 'failed';
    }
    return 'completed';
  } catch (err) {
    if (job.draining) {
      return 'draining';
    }
    if (job.fenced || !isJobActiveLocally(job)) {
      return 'fenced';
    }
    serverLogger.error(
      {err, jobId: job.jobId, libraryId: job.libraryId},
      '[EnrichmentJobCoordinator] Unhandled error in DAG job loop:',
    );
    const now = Date.now();
    job.lockedBookIds.clear();
    job.backpressure = [];
    job.lastError = (
      err instanceof Error ? err.message : 'Enrichment job failed'
    ).slice(0, 500);
    job.status = job.cancelRequested ? 'cancelled' : 'failed';
    job.updatedAt = now;
    job.completedAt = now;

    if (!emittedTerminalEvent) {
      const failSnap = buildJobSnapshot(job);
      const persisted = await serializeJobTx(job, () =>
        persistJobState(job, failSnap, {incrementCommitSeq: true}),
      );
      if (!persisted.fenced) {
        job.commitSeq = persisted.commitSeq;
        emitLibraryEvent(job.libraryId, {
          type: 'job:completed',
          payload: buildJobSnapshot(job),
        });
      }
    }
    return job.status === 'cancelled' ? 'cancelled' : 'failed';
  } finally {
    clearInterval(heartbeatTimer);
    clearInterval(telemetryTimer);
    if (pendingTelemetryTimer !== null) {
      clearTimeout(pendingTelemetryTimer);
      pendingTelemetryTimer = null;
    }
    unsubscribeGovernor();
    if (
      !job.fenced &&
      !job.draining &&
      job.stopReason !== 'time_budget' &&
      isJobActiveLocally(job)
    ) {
      await onJobTerminal?.(job);
    }
  }
}
