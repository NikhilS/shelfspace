import {ENRICHMENT_CONSTANTS} from '../../../constants/enrichment';
import type {StageEscalationState} from '../../../types/metadata';
import {
  EnrichmentService,
  type PerBookProgressUpdate,
} from '../enrichmentService';
import {globalProviderGovernor} from '../scheduler/globalProviderGovernor';
import {
  buildJobSnapshot,
  checkCrossReplicaCancellationOrFence,
  computeJobProgressCounters,
  isTerminalBookStage,
  type PersistJobResult,
  renewJobLeaseInFirestore,
} from './jobStore';
import {
  type BookJobTelemetryEntry,
  type EnrichmentJobSnapshot,
  type EnrichmentSseEvent,
  type InternalJobState,
  JOB_HEARTBEAT_INTERVAL_MS,
  JOB_LEASE_TTL_MS,
  type QueuedEnrichmentJobSpec,
  SSE_PROGRESS_THROTTLE_MS,
  SSE_TELEMETRY_DEBOUNCE_MS,
} from './jobTypes';

export type WaveLoopExitReason =
  'completed' | 'cancelled' | 'failed' | 'fenced' | 'draining' | 'time_budget';

export interface RunJobWaveLoopCallbacks {
  workerId: string;
  maxRunMs?: number;
  isCurrentActiveJob: (job: InternalJobState) => boolean;
  emitLibraryEvent: (libraryId: string, event: EnrichmentSseEvent) => void;
  markJobFencedInMemory: (job: InternalJobState) => void;
  markJobCancelledInMemory: (job: InternalJobState) => void;
  persistJobState: (
    job: InternalJobState,
    snapshot: EnrichmentJobSnapshot,
    options?: {incrementCommitSeq?: boolean},
  ) => Promise<PersistJobResult>;
  onJobTerminal?: (
    job: InternalJobState,
    nextQueued: QueuedEnrichmentJobSpec[],
  ) => void;
}

function serializeJobTx<Result>(
  job: InternalJobState,
  fn: () => Promise<Result>,
): Promise<Result> {
  const next = job.txChain.then(fn, fn);
  job.txChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export async function runEnrichmentJobWaveLoop(
  job: InternalJobState,
  callbacks: RunJobWaveLoopCallbacks,
): Promise<WaveLoopExitReason> {
  const {
    workerId,
    maxRunMs,
    isCurrentActiveJob,
    emitLibraryEvent,
    markJobFencedInMemory,
    markJobCancelledInMemory,
    persistJobState,
    onJobTerminal,
  } = callbacks;
  const loopStartedAtMs = Date.now();
  const isTimeBudgetExceeded = (): boolean =>
    typeof maxRunMs === 'number' &&
    maxRunMs > 0 &&
    Date.now() - loopStartedAtMs >= maxRunMs;

  let emittedTerminalEvent = false;
  let lastProgressEmitMs = 0;
  let pendingTelemetryTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingQueuedToDrain: QueuedEnrichmentJobSpec[] = [];

  const emitTelemetryThrottled = () => {
    if (pendingTelemetryTimer !== null) {
      return;
    }
    pendingTelemetryTimer = setTimeout(() => {
      pendingTelemetryTimer = null;
      if (job.status !== 'running' || job.fenced || !isCurrentActiveJob(job)) {
        return;
      }
      emitLibraryEvent(job.libraryId, {
        type: 'provider:telemetry',
        payload: {
          jobId: job.jobId,
          libraryId: job.libraryId,
          telemetry: globalProviderGovernor.getTelemetrySummary('BATCH'),
        },
      });
    }, SSE_TELEMETRY_DEBOUNCE_MS);
    pendingTelemetryTimer.unref?.();
  };

  const unsubscribeGovernor = globalProviderGovernor.subscribe(() => {
    if (job.status !== 'running' || job.fenced || !isCurrentActiveJob(job)) {
      return;
    }
    emitTelemetryThrottled();
  });

  const heartbeatTimer = setInterval(() => {
    void serializeJobTx(job, async () => {
      if (
        job.status !== 'running' ||
        job.fenced ||
        job.draining ||
        !isCurrentActiveJob(job)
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
    const configuredStages = EnrichmentService.getPipelineStages(
      job.enrichmentType,
    );
    const stages =
      Array.isArray(configuredStages) && configuredStages.length > 0
        ? configuredStages
        : [
            {
              stageIndex: 0,
              id: `${job.enrichmentType}-default`,
              tier: 'catalog' as const,
              microBatchSize:
                ENRICHMENT_CONSTANTS.MICRO_BATCH_COMMIT_SIZE || 10,
              progressStage: 'fetching_catalog' as const,
            },
          ];

    outerLoop: while (
      job.status === 'running' &&
      !job.fenced &&
      !job.draining &&
      !job.abortController.signal.aborted
    ) {
      while (
        job.pendingQueue.length > 0 &&
        job.status === 'running' &&
        !job.fenced &&
        !job.draining &&
        !job.abortController.signal.aborted
      ) {
        if (isTimeBudgetExceeded()) {
          job.stopReason = 'time_budget';
          break outerLoop;
        }
        const initialWaveIds = job.pendingQueue.splice(
          0,
          job.pendingQueue.length,
        );
        if (initialWaveIds.length === 0) {
          break;
        }

        let waveBookIds = initialWaveIds;
        let waveEscalations = new Map<string, StageEscalationState>();

        for (let stageIdx = 0; stageIdx < stages.length; stageIdx++) {
          if (
            waveBookIds.length === 0 ||
            job.status !== 'running' ||
            job.fenced ||
            job.abortController.signal.aborted
          ) {
            break;
          }

          const stage = stages[stageIdx];
          job.stageIndex = stageIdx;
          const batchSize = Math.max(
            1,
            stage.microBatchSize ||
              ENRICHMENT_CONSTANTS.SERVER_CHUNK_SIZE ||
              10,
          );
          const nextWaveIds: string[] = [];
          const nextWaveEscalations = new Map<string, StageEscalationState>();

          for (
            let offset = 0;
            offset < waveBookIds.length;
            offset += batchSize
          ) {
            if (
              job.status !== 'running' ||
              job.fenced ||
              job.draining ||
              job.abortController.signal.aborted ||
              !isCurrentActiveJob(job)
            ) {
              break;
            }
            if (isTimeBudgetExceeded()) {
              // Return remaining wave IDs back to pendingQueue for continuation task handoff
              const remainingWave = [
                ...waveBookIds.slice(offset),
                ...nextWaveIds,
              ];
              for (const remId of remainingWave) {
                if (!job.pendingQueue.includes(remId)) {
                  job.pendingQueue.push(remId);
                }
              }
              job.stopReason = 'time_budget';
              break outerLoop;
            }

            const preCheck = await serializeJobTx(job, () =>
              checkCrossReplicaCancellationOrFence(job, workerId),
            );
            if (preCheck === 'fenced') {
              markJobFencedInMemory(job);
              break;
            }
            if (preCheck === 'cancelled') {
              markJobCancelledInMemory(job);
              break;
            }

            const microBatch = waveBookIds.slice(offset, offset + batchSize);
            if (microBatch.length === 0) {
              continue;
            }

            job.activeWave = {
              waveNumber: stageIdx + 1,
              totalWaves: stages.length,
              tier: stage.tier,
              remainingInWave: Math.max(0, waveBookIds.length - offset),
            };

            try {
              const result = await EnrichmentService.triggerBatchEnrichment(
                job.uid,
                job.userEmail,
                {
                  libraryId: job.libraryId,
                  enrichmentType: job.enrichmentType,
                  bookIds: microBatch,
                  overwrite: job.overwrite,
                  customGenres: job.customGenres,
                  allowAiFallback: job.allowAiFallback,
                },
                {
                  skipAccessCheck: true,
                  stageIndex: stage.stageIndex,
                  priorEscalations: waveEscalations,
                  overwriteBookIds: job.overwriteBookIds,
                  callbacks: {
                    signal: job.abortController.signal,
                    onBookProgress: (update: PerBookProgressUpdate) => {
                      if (
                        job.fenced ||
                        job.abortController.signal.aborted ||
                        !isCurrentActiveJob(job)
                      ) {
                        return;
                      }
                      const now = Date.now();
                      const existing = job.perBookStates.get(update.bookId);
                      const mergedProviders = {
                        ...(existing?.winningProviders || {}),
                        ...(update.winningProviders || {}),
                      };
                      const mergedFields = Array.from(
                        new Set([
                          ...(existing?.updatedFields || []),
                          ...(update.updatedFields || []),
                        ]),
                      );
                      const entry: BookJobTelemetryEntry = {
                        bookId: update.bookId,
                        stage: update.stage,
                        winningProviders:
                          Object.keys(mergedProviders).length > 0
                            ? mergedProviders
                            : undefined,
                        updatedFields:
                          mergedFields.length > 0 ? mergedFields : undefined,
                        error: update.error,
                        updatedAt: now,
                      };
                      job.perBookStates.set(update.bookId, entry);
                      if (isTerminalBookStage(update.stage)) {
                        job.completedBookIds.add(update.bookId);
                      }
                      job.updatedAt = now;

                      if (
                        now - lastProgressEmitMs >=
                        SSE_PROGRESS_THROTTLE_MS
                      ) {
                        lastProgressEmitMs = now;
                        const counters = computeJobProgressCounters(job);
                        emitLibraryEvent(job.libraryId, {
                          type: 'book:progress',
                          payload: {
                            jobId: job.jobId,
                            libraryId: job.libraryId,
                            book: entry,
                            completedBooks: counters.completedBooks,
                            failedBooks: counters.failedBooks,
                            skippedBooks: counters.skippedBooks,
                            totalBooks: counters.totalBooks,
                          },
                        });
                      }
                    },
                  },
                },
              );

              if (
                job.fenced ||
                job.abortController.signal.aborted ||
                !isCurrentActiveJob(job)
              ) {
                break;
              }

              if (Array.isArray(result.results) && result.results.length > 0) {
                job.accumulatedResults.push(...result.results);
              }

              const escalatedSet = new Set<string>();
              if (Array.isArray(result.escalatedBooks)) {
                for (const esc of result.escalatedBooks) {
                  escalatedSet.add(esc.bookId);
                  nextWaveIds.push(esc.bookId);
                  nextWaveEscalations.set(esc.bookId, esc.state);
                }
              }

              const now = Date.now();
              for (const bookId of microBatch) {
                const current = job.perBookStates.get(bookId);
                if (escalatedSet.has(bookId)) {
                  job.completedBookIds.delete(bookId);
                  job.perBookStates.set(bookId, {
                    bookId,
                    stage: 'queued',
                    winningProviders: current?.winningProviders,
                    updatedFields: current?.updatedFields,
                    updatedAt: now,
                  });
                } else if (
                  !current ||
                  current.stage === 'queued' ||
                  current.stage === 'evaluating_decisions' ||
                  current.stage === 'fetching_catalog' ||
                  current.stage === 'fetching_ai'
                ) {
                  job.completedBookIds.add(bookId);
                  job.perBookStates.set(bookId, {
                    bookId,
                    stage: 'skipped',
                    winningProviders: current?.winningProviders,
                    updatedFields: current?.updatedFields,
                    updatedAt: now,
                  });
                } else if (isTerminalBookStage(current.stage)) {
                  job.completedBookIds.add(bookId);
                }
              }

              job.activeWave = {
                waveNumber: stageIdx + 1,
                totalWaves: stages.length,
                tier: stage.tier,
                remainingInWave: Math.max(
                  0,
                  waveBookIds.length - (offset + microBatch.length),
                ),
              };
              job.leaseExpiresAtMs = now + JOB_LEASE_TTL_MS;
              job.updatedAt = now;

              const postBatchSnap = buildJobSnapshot(job);
              const persistRes = await serializeJobTx(job, () =>
                persistJobState(job, postBatchSnap, {incrementCommitSeq: true}),
              );
              if (persistRes.fenced) {
                break;
              }
              if (persistRes.cancelled) {
                markJobCancelledInMemory(job);
                break;
              }
              job.commitSeq = persistRes.commitSeq;
              if (persistRes.absorbedBookIds.length > 0) {
                const knownPending = new Set(job.pendingQueue);
                const knownBooks = new Set(job.bookIds);
                for (const id of persistRes.absorbedBookIds) {
                  if (!knownPending.has(id)) {
                    knownPending.add(id);
                    job.pendingQueue.push(id);
                  }
                  if (!knownBooks.has(id)) {
                    knownBooks.add(id);
                    job.bookIds.push(id);
                  }
                  if (!job.perBookStates.has(id)) {
                    job.perBookStates.set(id, {
                      bookId: id,
                      stage: 'queued',
                      updatedAt: now,
                    });
                  }
                }
              }
              if (persistRes.absorbedQueuedJobs.length > 0) {
                job.queuedJobs = persistRes.absorbedQueuedJobs;
              }

              const refreshedCounters = computeJobProgressCounters(job);
              emitLibraryEvent(job.libraryId, {
                type: 'batch:committed',
                payload: {
                  jobId: job.jobId,
                  libraryId: job.libraryId,
                  enrichmentType: job.enrichmentType,
                  commitSeq: job.commitSeq,
                  results: result.results || [],
                  completedBooks: refreshedCounters.completedBooks,
                  failedBooks: refreshedCounters.failedBooks,
                  skippedBooks: refreshedCounters.skippedBooks,
                  totalBooks: refreshedCounters.totalBooks,
                  ...(job.activeWave ? {activeWave: {...job.activeWave}} : {}),
                },
              });
            } catch (chunkErr: unknown) {
              if (
                job.fenced ||
                job.abortController.signal.aborted ||
                !isCurrentActiveJob(job)
              ) {
                break;
              }
              console.error(
                `[EnrichmentJobCoordinator] Micro-batch error in job ${job.jobId}:`,
                chunkErr,
              );
              const now = Date.now();
              const errMsg =
                chunkErr instanceof Error
                  ? chunkErr.message
                  : 'Batch enrichment failed';
              job.lastError = errMsg.slice(0, 500);
              for (const bookId of microBatch) {
                const current = job.perBookStates.get(bookId);
                job.completedBookIds.add(bookId);
                job.perBookStates.set(bookId, {
                  bookId,
                  stage: 'failed',
                  winningProviders: current?.winningProviders,
                  updatedFields: current?.updatedFields,
                  error: errMsg,
                  updatedAt: now,
                });
              }
              job.updatedAt = now;
              const errSnap = buildJobSnapshot(job);
              const errPersist = await serializeJobTx(job, () =>
                persistJobState(job, errSnap, {incrementCommitSeq: true}),
              );
              if (errPersist.fenced) {
                break;
              }
              if (errPersist.cancelled) {
                markJobCancelledInMemory(job);
                break;
              }
              job.commitSeq = errPersist.commitSeq;
            }
          }

          waveBookIds = nextWaveIds;
          waveEscalations = nextWaveEscalations;
        }
      }

      if (
        job.fenced ||
        job.draining ||
        job.stopReason === 'time_budget' ||
        job.status !== 'running' ||
        job.abortController.signal.aborted ||
        !isCurrentActiveJob(job)
      ) {
        break outerLoop;
      }

      // Attempt transactional completion; if another replica merged new pendingBookIds
      // right before completion, `persistJobState` re-enters 'running' and we loop again!
      const finalCounters = computeJobProgressCounters(job);
      const allFailed =
        finalCounters.completedBooks === 0 &&
        finalCounters.skippedBooks === 0 &&
        finalCounters.failedBooks > 0;
      job.activeWave = undefined;
      job.status = allFailed ? 'failed' : 'completed';
      job.updatedAt = Date.now();
      job.completedAt = job.updatedAt;

      const candidateFinalSnap = buildJobSnapshot(job);
      const finalPersist = await serializeJobTx(job, () =>
        persistJobState(job, candidateFinalSnap, {incrementCommitSeq: true}),
      );

      if (finalPersist.fenced) {
        emittedTerminalEvent = true;
        break outerLoop;
      }
      if (finalPersist.cancelled) {
        markJobCancelledInMemory(job);
        break outerLoop;
      }

      job.commitSeq = finalPersist.commitSeq;
      if (finalPersist.absorbedQueuedJobs.length > 0) {
        job.queuedJobs = finalPersist.absorbedQueuedJobs;
      }

      if (
        finalPersist.reenteredRunning &&
        finalPersist.absorbedBookIds.length > 0
      ) {
        job.status = 'running';
        job.completedAt = undefined;
        const now = Date.now();
        const knownBooks = new Set(job.bookIds);
        for (const id of finalPersist.absorbedBookIds) {
          job.pendingQueue.push(id);
          if (!knownBooks.has(id)) {
            knownBooks.add(id);
            job.bookIds.push(id);
          }
          if (!job.perBookStates.has(id)) {
            job.perBookStates.set(id, {
              bookId: id,
              stage: 'queued',
              updatedAt: now,
            });
          }
        }
        job.totalBooksBaseline = Math.max(
          job.totalBooksBaseline,
          job.bookIds.length,
        );
        continue outerLoop;
      }

      pendingQueuedToDrain = [...job.queuedJobs];
      job.queuedJobs = [];
      const committedFinalSnap = buildJobSnapshot(job);
      emitLibraryEvent(job.libraryId, {
        type: 'job:completed',
        payload: committedFinalSnap,
      });
      emittedTerminalEvent = true;
      break outerLoop;
    }

    if (
      !job.fenced &&
      !job.draining &&
      job.stopReason !== 'time_budget' &&
      !emittedTerminalEvent &&
      isCurrentActiveJob(job)
    ) {
      job.activeWave = undefined;
      if (job.status === 'running') {
        job.status = job.abortController.signal.aborted
          ? 'cancelled'
          : 'completed';
        job.updatedAt = Date.now();
        job.completedAt = job.updatedAt;
      }
      pendingQueuedToDrain =
        job.status === 'cancelled' ? [] : [...job.queuedJobs];
      job.queuedJobs = [];
      const finalSnapshot = buildJobSnapshot(job);
      const persisted = await serializeJobTx(job, () =>
        persistJobState(job, finalSnapshot, {incrementCommitSeq: true}),
      );
      if (!persisted.fenced) {
        job.commitSeq = persisted.commitSeq;
        emitLibraryEvent(job.libraryId, {
          type: 'job:completed',
          payload: buildJobSnapshot(job),
        });
        emittedTerminalEvent = true;
      }
    }
    if (job.draining) {
      return 'draining';
    }
    if (job.stopReason === 'time_budget') {
      return 'time_budget';
    }
    if (job.fenced) {
      return 'fenced';
    }
    if (job.status === 'cancelled') {
      return 'cancelled';
    }
    if (job.status === 'failed') {
      return 'failed';
    }
    return 'completed';
  } finally {
    clearInterval(heartbeatTimer);
    if (pendingTelemetryTimer !== null) {
      clearTimeout(pendingTelemetryTimer);
      pendingTelemetryTimer = null;
    }
    unsubscribeGovernor();
    if (
      !job.fenced &&
      !job.draining &&
      job.stopReason !== 'time_budget' &&
      isCurrentActiveJob(job)
    ) {
      onJobTerminal?.(job, pendingQueuedToDrain);
    }
  }
}
