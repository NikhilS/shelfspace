import type {
  EnrichmentTaskCounters,
  ProviderBackpressureSummary,
  StoredDagStageTelemetry,
} from '../../../schemas/enrichmentJob';
import type {
  EnrichableBook,
  EnrichmentKind,
  ProviderBookOutcome,
} from '../../../types';
import {serverLogger} from '../../logging/logger';
import type {SchedulePriority} from '../scheduler';
import type {EnrichmentProviderContext} from './abstractEnrichmentProvider';
import {
  type EnrichmentDagNode,
  type EnrichmentExecutionPlan,
  formatEnrichmentTaskKey,
  planEnrichmentExecution,
  type PlannedDagStage,
  type PlannedProviderStageBucket,
} from './enrichmentDag';
import {
  type CommittedBatchReport,
  type DraftEnrichmentSummary,
  type EnrichmentPersistenceTarget,
  InMemoryDraftPersistenceTarget,
} from './persistenceTargets';
import {type MetadataRegistry, metadataRegistry} from './registry';

export interface OrchestratorBatchCommittedEvent {
  readonly report: CommittedBatchReport;
  readonly newlySettledTaskKeys: readonly string[];
  readonly newlyCompletedBookIds: readonly string[];
  readonly taskCounters: EnrichmentTaskCounters;
  readonly dagStages: readonly StoredDagStageTelemetry[];
  readonly backpressure: readonly ProviderBackpressureSummary[];
}

export interface RunEnrichmentPlanParams {
  readonly books: readonly EnrichableBook[];
  readonly requestedKinds: readonly EnrichmentKind[];
  readonly persistenceTarget: EnrichmentPersistenceTarget;
  readonly libraryId?: string;
  readonly tenantKey?: string;
  readonly priority?: SchedulePriority;
  readonly overwrite?: boolean;
  readonly overwriteBookIds?: ReadonlySet<string>;
  readonly allowAiFallback?: boolean;
  readonly customGenres?: string[];
  readonly settledTaskKeys?: ReadonlySet<string>;
  readonly initialTaskCounters?: Partial<EnrichmentTaskCounters>;
  readonly maxRunMs?: number;
  readonly signal?: AbortSignal;
  readonly registry?: MetadataRegistry;
  readonly dag?: Readonly<Record<EnrichmentKind, EnrichmentDagNode>>;
  readonly onPlanCompiled?: (info: {
    plan: EnrichmentExecutionPlan;
    dagStages: readonly StoredDagStageTelemetry[];
    taskCounters: EnrichmentTaskCounters;
    alreadyCompletedBookIds: readonly string[];
  }) => void | Promise<void>;
  readonly onStageStatusChanged?: (info: {
    stageIndex: number;
    dagStages: readonly StoredDagStageTelemetry[];
    backpressure: readonly ProviderBackpressureSummary[];
  }) => void | Promise<void>;
  readonly onBatchCommitted?: (
    event: OrchestratorBatchCommittedEvent,
  ) => void | Promise<void>;
}

export interface EnrichmentOrchestratorResult {
  readonly plan: EnrichmentExecutionPlan;
  readonly books: readonly EnrichableBook[];
  readonly taskCounters: EnrichmentTaskCounters;
  readonly dagStages: readonly StoredDagStageTelemetry[];
  readonly settledTaskKeys: readonly string[];
  readonly completedBookIds: readonly string[];
  readonly previewPatches: ReadonlyArray<Record<string, unknown>>;
  readonly checkpointed: boolean;
  readonly aborted: boolean;
}

export function collectProviderBackpressureSummaries(
  kinds: readonly EnrichmentKind[],
  priority: SchedulePriority = 'BATCH',
  registry: MetadataRegistry = metadataRegistry,
): ProviderBackpressureSummary[] {
  const summaries: ProviderBackpressureSummary[] = [];
  for (const kind of kinds) {
    const provider = registry.getProvider(kind);
    if (!provider) {
      continue;
    }
    const signal = provider.inspectBackpressure(priority);
    if (signal.state === 'ready') {
      continue;
    }
    summaries.push({
      providerKind: kind,
      state: signal.state,
      estimatedWaitMs: signal.estimatedWaitMs,
      cooldownRemainingMs: signal.cooldownRemainingMs,
      ...(signal.bottleneck
        ? {
            upstreamId: signal.bottleneck.upstreamId,
            upstreamName: signal.bottleneck.displayName,
            reason: signal.bottleneck.reason,
          }
        : {}),
    });
  }
  return summaries;
}

/**
 * Pull-based multi-stage DAG enrichment orchestrator.
 *
 * Executes stages sequentially (`Stage 0 -> Stage 1 -> Stage 2`) and independent
 * providers within each stage in parallel, pulling batches of size `<= maxBatchSize`
 * strictly after `provider.waitForBatchSlot()` confirms upstream throttler capacity.
 */
export class EnrichmentOrchestrator {
  async run(
    params: RunEnrichmentPlanParams,
  ): Promise<EnrichmentOrchestratorResult> {
    const registry = params.registry ?? metadataRegistry;
    const priority: SchedulePriority = params.priority ?? 'BATCH';
    const startedRunAt = Date.now();
    const isTimeBudgetExceeded = (): boolean =>
      typeof params.maxRunMs === 'number' &&
      params.maxRunMs > 0 &&
      Date.now() - startedRunAt >= params.maxRunMs;

    const workingBooksById = new Map<string, EnrichableBook>();
    for (const book of params.books) {
      workingBooksById.set(book.id, {...book});
    }

    const plan = planEnrichmentExecution(params.books, params.requestedKinds, {
      overwrite: params.overwrite,
      overwriteBookIds: params.overwriteBookIds,
      allowAiFallback: params.allowAiFallback,
      registry,
      dag: params.dag,
    });

    const settledTaskKeysSet = new Set<string>(params.settledTaskKeys ?? []);
    const completedBookIdsSet = new Set<string>();
    const remainingTasksByBookId = new Map<string, Set<string>>();

    for (const [bookId, specs] of plan.tasksByBookId.entries()) {
      const remaining = new Set<string>();
      for (const spec of specs) {
        if (!settledTaskKeysSet.has(spec.taskKey)) {
          remaining.add(spec.taskKey);
        }
      }
      if (remaining.size === 0) {
        completedBookIdsSet.add(bookId);
      } else {
        remainingTasksByBookId.set(bookId, remaining);
      }
    }

    const dagStages: StoredDagStageTelemetry[] = plan.stages.map(stage => {
      let preSettled = 0;
      for (const bucket of stage.buckets) {
        for (const bookId of bucket.bookIds) {
          if (
            settledTaskKeysSet.has(formatEnrichmentTaskKey(bookId, bucket.kind))
          ) {
            preSettled++;
          }
        }
      }
      return {
        stageIndex: stage.stageIndex,
        kinds: [...stage.kinds],
        status:
          stage.totalTasks > 0 && preSettled >= stage.totalTasks
            ? 'completed'
            : 'pending',
        totalTasks: stage.totalTasks,
        settledTasks: preSettled,
        enrichedTasks: 0,
      };
    });

    const preSettledTotal = dagStages.reduce(
      (sum, s) => sum + s.settledTasks,
      0,
    );
    const taskCounters: EnrichmentTaskCounters = {
      totalTasks: plan.totalTasks,
      settledTasks: Math.max(
        preSettledTotal,
        params.initialTaskCounters?.settledTasks ?? 0,
      ),
      enrichedTasks: params.initialTaskCounters?.enrichedTasks ?? 0,
      notApplicableTasks: params.initialTaskCounters?.notApplicableTasks ?? 0,
      unresolvedTasks: params.initialTaskCounters?.unresolvedTasks ?? 0,
      failedTasks: params.initialTaskCounters?.failedTasks ?? 0,
    };

    const allPreviewPatches: Array<Record<string, unknown>> = [];

    await params.onPlanCompiled?.({
      plan,
      dagStages: dagStages.map(s => ({...s})),
      taskCounters: {...taskCounters},
      alreadyCompletedBookIds: [
        ...plan.skippedSatisfiedBookIds,
        ...Array.from(completedBookIdsSet),
      ],
    });

    let checkpointed = false;

    const markTasksSettled = (
      stageIndex: number,
      kind: EnrichmentKind,
      bookIds: readonly string[],
      counts: {
        enriched: number;
        notApplicable: number;
        unresolved: number;
        failed: number;
      },
    ): {
      newlySettledTaskKeys: string[];
      newlyCompletedBookIds: string[];
    } => {
      const newlySettledTaskKeys: string[] = [];
      const newlyCompletedBookIds: string[] = [];

      for (const bookId of bookIds) {
        const key = formatEnrichmentTaskKey(bookId, kind);
        if (!settledTaskKeysSet.has(key)) {
          settledTaskKeysSet.add(key);
          newlySettledTaskKeys.push(key);
        }
        const remaining = remainingTasksByBookId.get(bookId);
        if (remaining) {
          remaining.delete(key);
          if (remaining.size === 0) {
            remainingTasksByBookId.delete(bookId);
            if (!completedBookIdsSet.has(bookId)) {
              completedBookIdsSet.add(bookId);
              newlyCompletedBookIds.push(bookId);
            }
          }
        }
      }

      const deltaSettled = newlySettledTaskKeys.length;
      taskCounters.settledTasks = Math.min(
        taskCounters.totalTasks,
        taskCounters.settledTasks + deltaSettled,
      );
      taskCounters.enrichedTasks += counts.enriched;
      taskCounters.notApplicableTasks += counts.notApplicable;
      taskCounters.unresolvedTasks += counts.unresolved;
      taskCounters.failedTasks += counts.failed;

      const stageEntry = dagStages[stageIndex];
      if (stageEntry) {
        stageEntry.settledTasks = Math.min(
          stageEntry.totalTasks,
          stageEntry.settledTasks + deltaSettled,
        );
        stageEntry.enrichedTasks += counts.enriched;
      }

      return {newlySettledTaskKeys, newlyCompletedBookIds};
    };

    const runProviderBucket = async (
      stage: PlannedDagStage,
      bucket: PlannedProviderStageBucket,
    ): Promise<void> => {
      const provider = registry.getProviderByKind(bucket.kind);
      const pendingBookIds = bucket.bookIds.filter(
        bookId =>
          !settledTaskKeysSet.has(formatEnrichmentTaskKey(bookId, bucket.kind)),
      );
      if (pendingBookIds.length === 0) {
        return;
      }

      const providerContext: EnrichmentProviderContext = {
        libraryId: params.libraryId,
        tenantKey: params.tenantKey ?? params.libraryId,
        priority,
        signal: params.signal,
        allowAiFallback: params.allowAiFallback,
        customGenres: params.customGenres,
      };

      let cursor = 0;
      const maxWorkers = Math.max(
        1,
        Math.min(
          provider.maxConcurrentBatchesPerJob,
          Math.ceil(pendingBookIds.length / provider.maxBatchSize),
        ),
      );

      const workerLoop = async (): Promise<void> => {
        while (cursor < pendingBookIds.length) {
          if (params.signal?.aborted) {
            return;
          }
          if (isTimeBudgetExceeded()) {
            checkpointed = true;
            return;
          }

          try {
            await provider.waitForBatchSlot({
              priority,
              signal: params.signal,
            });
          } catch (waitErr) {
            if ((waitErr as Error)?.name === 'AbortError') {
              return;
            }
            throw waitErr;
          }

          if (params.signal?.aborted) {
            return;
          }
          if (isTimeBudgetExceeded()) {
            checkpointed = true;
            return;
          }
          if (cursor >= pendingBookIds.length) {
            return;
          }

          const sliceIds = pendingBookIds.slice(
            cursor,
            cursor + provider.maxBatchSize,
          );
          cursor += sliceIds.length;
          if (sliceIds.length === 0) {
            return;
          }

          // Short-circuit any book in this slice that was already opportunistically
          // satisfied by an earlier stage's non-destructive bonus catalog fields.
          const booksToExecute: EnrichableBook[] = [];
          const bonusSatisfiedIds: string[] = [];
          for (const bookId of sliceIds) {
            const working = workingBooksById.get(bookId);
            if (!working) {
              continue;
            }
            if (
              !bucket.overwriteBookIds.has(bookId) &&
              provider.isSatisfied(working)
            ) {
              bonusSatisfiedIds.push(bookId);
            } else {
              booksToExecute.push(working);
            }
          }

          if (bonusSatisfiedIds.length > 0) {
            const {newlySettledTaskKeys, newlyCompletedBookIds} =
              markTasksSettled(
                stage.stageIndex,
                bucket.kind,
                bonusSatisfiedIds,
                {
                  enriched: bonusSatisfiedIds.length,
                  notApplicable: 0,
                  unresolved: 0,
                  failed: 0,
                },
              );
            const syntheticReport: CommittedBatchReport = {
              stageIndex: stage.stageIndex,
              kind: bucket.kind,
              processedCount: bonusSatisfiedIds.length,
              notApplicableCount: 0,
              unresolvedCount: 0,
              failedCount: 0,
              previewPatches: [],
              bookUpdates: bonusSatisfiedIds.map(bookId => ({
                bookId,
                kind: bucket.kind,
                outcome: 'enriched',
              })),
            };
            await params.onBatchCommitted?.({
              report: syntheticReport,
              newlySettledTaskKeys,
              newlyCompletedBookIds,
              taskCounters: {...taskCounters},
              dagStages: dagStages.map(s => ({...s})),
              backpressure: collectProviderBackpressureSummaries(
                stage.kinds,
                priority,
                registry,
              ),
            });
          }

          if (booksToExecute.length === 0 || params.signal?.aborted) {
            continue;
          }

          let outcomes: Map<string, ProviderBookOutcome>;
          try {
            outcomes = await provider.enrichBatch(
              booksToExecute,
              providerContext,
            );
          } catch (batchErr) {
            if (
              (batchErr as Error)?.name === 'AbortError' &&
              params.signal?.aborted
            ) {
              return;
            }
            const errMessage =
              batchErr instanceof Error ? batchErr.message : String(batchErr);
            serverLogger.warn(
              {err: batchErr, kind: bucket.kind, stageIndex: stage.stageIndex},
              `[EnrichmentOrchestrator] Isolated provider batch error in '${bucket.kind}':`,
            );
            outcomes = new Map<string, ProviderBookOutcome>();
            for (const b of booksToExecute) {
              outcomes.set(b.id, {
                status: 'failed',
                error: errMessage,
              });
            }
          }

          if (params.signal?.aborted) {
            return;
          }

          for (const b of booksToExecute) {
            const outcome = outcomes.get(b.id);
            const latestWorking = workingBooksById.get(b.id) ?? b;
            if (outcome) {
              workingBooksById.set(
                b.id,
                provider.applyToBook(latestWorking, outcome),
              );
            }
          }

          const report = await params.persistenceTarget.commitProviderBatch({
            stageIndex: stage.stageIndex,
            provider: provider,
            books: booksToExecute,
            outcomes,
            allowAiFallback: params.allowAiFallback,
          });

          for (const patch of report.previewPatches) {
            allPreviewPatches.push(patch);
          }

          const executedIds = booksToExecute.map(b => b.id);
          const {newlySettledTaskKeys, newlyCompletedBookIds} =
            markTasksSettled(stage.stageIndex, bucket.kind, executedIds, {
              enriched: report.processedCount,
              notApplicable: report.notApplicableCount,
              unresolved: report.unresolvedCount,
              failed: report.failedCount,
            });

          await params.onBatchCommitted?.({
            report,
            newlySettledTaskKeys,
            newlyCompletedBookIds,
            taskCounters: {...taskCounters},
            dagStages: dagStages.map(s => ({...s})),
            backpressure: collectProviderBackpressureSummaries(
              stage.kinds,
              priority,
              registry,
            ),
          });
        }
      };

      await Promise.all(Array.from({length: maxWorkers}, () => workerLoop()));
    };

    for (const stage of plan.stages) {
      if (params.signal?.aborted) {
        break;
      }
      if (isTimeBudgetExceeded()) {
        checkpointed = true;
        break;
      }

      const stageTelemetry = dagStages[stage.stageIndex];
      if (stageTelemetry && stageTelemetry.status === 'completed') {
        continue;
      }
      if (stageTelemetry) {
        stageTelemetry.status = 'running';
      }
      await params.onStageStatusChanged?.({
        stageIndex: stage.stageIndex,
        dagStages: dagStages.map(s => ({...s})),
        backpressure: collectProviderBackpressureSummaries(
          stage.kinds,
          priority,
          registry,
        ),
      });

      await Promise.all(
        stage.buckets.map(bucket => runProviderBucket(stage, bucket)),
      );

      if (params.signal?.aborted || checkpointed) {
        break;
      }

      if (stageTelemetry) {
        stageTelemetry.status = 'completed';
      }
      await params.onStageStatusChanged?.({
        stageIndex: stage.stageIndex,
        dagStages: dagStages.map(s => ({...s})),
        backpressure: collectProviderBackpressureSummaries(
          stage.kinds,
          priority,
          registry,
        ),
      });
    }

    return {
      plan,
      books: Array.from(workingBooksById.values()),
      taskCounters,
      dagStages,
      settledTaskKeys: Array.from(settledTaskKeysSet),
      completedBookIds: [
        ...plan.skippedSatisfiedBookIds,
        ...Array.from(completedBookIdsSet),
      ],
      previewPatches: allPreviewPatches,
      checkpointed,
      aborted: Boolean(params.signal?.aborted),
    };
  }

  /**
   * Convenience entry point for inline staging draft enrichment (`stagingEnricher.ts`),
   * running the requested DAG profile purely in memory without touching `/books`.
   */
  async runForDrafts(params: {
    drafts: readonly EnrichableBook[];
    requestedKinds: readonly EnrichmentKind[];
    tenantKey?: string;
    priority?: SchedulePriority;
    allowAiFallback?: boolean;
    customGenres?: string[];
    signal?: AbortSignal;
    registry?: MetadataRegistry;
  }): Promise<DraftEnrichmentSummary> {
    const draftTarget = new InMemoryDraftPersistenceTarget(params.drafts);
    await this.run({
      books: params.drafts,
      requestedKinds: params.requestedKinds,
      persistenceTarget: draftTarget,
      tenantKey: params.tenantKey,
      priority: params.priority ?? 'INTERACTIVE',
      allowAiFallback: params.allowAiFallback,
      customGenres: params.customGenres,
      signal: params.signal,
      registry: params.registry,
    });
    return draftTarget.getSummary();
  }
}

export const enrichmentOrchestrator = new EnrichmentOrchestrator();
