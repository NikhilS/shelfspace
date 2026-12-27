import type {z} from 'zod';
import type {
  BonusCatalogFields,
  EnrichableBook,
  EnrichmentKind,
  MetadataKey,
  MetadataPersistenceContext,
  MetadataPersistencePatch,
  ProviderBackpressureSignal,
  ProviderBookOutcome,
  ProviderThrottleState,
  UpstreamBottleneckInfo,
} from '../../../types';
import type {
  CapacitySnapshot,
  ProviderQuotaScheduler,
  SchedulePriority,
} from '../scheduler';

/**
 * Thrown synchronously by `AbstractEnrichmentProvider.enrichBatch` when a caller
 * passes more books than the provider's declared `maxBatchSize`, guaranteeing
 * zero upstream requests or throttler tokens are consumed.
 */
export class BatchSizeExceededError extends Error {
  constructor(
    readonly providerKind: EnrichmentKind,
    readonly receivedSize: number,
    readonly maxBatchSize: number,
  ) {
    super(
      `Provider '${providerKind}' received batch of ${receivedSize} books, exceeding maxBatchSize=${maxBatchSize}.`,
    );
    this.name = 'BatchSizeExceededError';
  }
}

/** Per-batch execution context threaded from the DAG orchestrator into each provider. */
export interface EnrichmentProviderContext {
  readonly libraryId?: string;
  readonly tenantKey?: string;
  readonly priority?: SchedulePriority;
  readonly signal?: AbortSignal;
  readonly allowAiFallback?: boolean;
  readonly customGenres?: string[];
}

function createAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

/**
 * Template-method base contract for all 8 metadata enrichment providers.
 *
 * Centralizes cross-cutting invariants in one place:
 * - Hard `books.length <= maxBatchSize` guard (`BatchSizeExceededError`)
 * - Pre- and post-execution `AbortSignal` short-circuiting
 * - Per-book Zod `outputSchema` validation (quarantining malformed payloads as `'failed'`)
 * - Centralized upstream throttler capacity inspection (`inspectBackpressure`) and
 *   pull-based dispatch gating (`waitForBatchSlot`)
 * - Non-destructive folding of opportunistic `bonusCatalog` fields onto working books
 */
export abstract class AbstractEnrichmentProvider<Value = unknown> {
  abstract readonly kind: EnrichmentKind;
  abstract readonly metadataKey: MetadataKey;
  abstract readonly label: string;
  abstract readonly maxBatchSize: number;
  readonly maxConcurrentBatchesPerJob: number = 2;
  abstract readonly requiresAiPlan: boolean;
  readonly supportsHybridAiFallback: boolean = false;
  abstract readonly outputSchema: z.ZodType<Value>;
  abstract readonly throttlers: readonly ProviderQuotaScheduler[];
  protected readonly throttlerGateMode: 'all' | 'any' = 'all';

  protected abstract executeBatch(
    books: readonly EnrichableBook[],
    context: EnrichmentProviderContext,
  ): Promise<Map<string, ProviderBookOutcome<Value>>>;

  abstract isSatisfied(book: EnrichableBook): boolean;

  abstract applyToBook(
    book: EnrichableBook,
    outcome: ProviderBookOutcome<Value>,
  ): EnrichableBook;

  abstract toPersistencePatch(
    context: MetadataPersistenceContext<Value>,
  ): MetadataPersistencePatch;

  protected canUseAi(context?: EnrichmentProviderContext): boolean {
    const apiKey = process.env.GEMINI_API_KEY;
    return (
      context?.allowAiFallback !== false &&
      Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY')
    );
  }

  isAvailable(context?: EnrichmentProviderContext): boolean {
    if (this.requiresAiPlan) {
      return this.canUseAi(context);
    }
    return true;
  }

  protected applyBonusCatalogToBook(
    book: EnrichableBook,
    bonus?: BonusCatalogFields,
  ): EnrichableBook {
    if (!bonus) {
      return book;
    }

    const next: EnrichableBook = {
      ...book,
      enrichmentStatus: {...(book.enrichmentStatus ?? {})},
      bookDetailsMetadata: {...(book.bookDetailsMetadata ?? {})},
    };

    if (!next.coverUrl && bonus.coverUrl) {
      next.coverUrl = bonus.coverUrl;
      next.enrichmentStatus = {
        ...next.enrichmentStatus,
        coverImage: 'completed',
      };
    }
    if (!next.isbn && bonus.isbn) {
      next.isbn = bonus.isbn;
    }
    if (!next.publishedDate && bonus.publishedDate) {
      next.publishedDate = bonus.publishedDate;
    }
    if (!next.pageCount && typeof bonus.pageCount === 'number') {
      next.pageCount = bonus.pageCount;
    }
    if (
      !next.series &&
      next.enrichmentStatus?.series !== 'unsupported' &&
      bonus.series
    ) {
      next.series = bonus.series;
      next.enrichmentStatus = {
        ...next.enrichmentStatus,
        series: 'completed',
      };
    }
    if (
      (!next.synopsis || !next.synopsis.trim()) &&
      !next.bookDetailsMetadata?.hasSynopsis &&
      bonus.synopsis
    ) {
      next.synopsis = bonus.synopsis;
      next.bookDetailsMetadata = {
        ...next.bookDetailsMetadata,
        hasSynopsis: true,
      };
      next.enrichmentStatus = {
        ...next.enrichmentStatus,
        synopsis: 'completed',
      };
    }

    return next;
  }

  inspectBackpressure(
    priority: SchedulePriority = 'BATCH',
  ): ProviderBackpressureSignal {
    if (this.throttlers.length === 0) {
      return {
        providerKind: this.kind,
        state: 'ready',
        estimatedWaitMs: 0,
        cooldownRemainingMs: 0,
        activeRequests: 0,
        queuedRequests: 0,
        recommendedConcurrency: this.maxConcurrentBatchesPerJob,
      };
    }

    const snapshots: CapacitySnapshot[] = this.throttlers.map(t =>
      t.inspectCapacity(priority),
    );
    let activeRequests = 0;
    let queuedRequests = 0;
    for (const snap of snapshots) {
      activeRequests += snap.activeCount;
      queuedRequests +=
        priority === 'INTERACTIVE'
          ? snap.interactiveQueueDepth
          : snap.interactiveQueueDepth + snap.batchQueueDepth;
    }

    const cooldownSnaps = snapshots.filter(s => s.status === 'COOLDOWN');
    const worstCooldown = cooldownSnaps.reduce<CapacitySnapshot | undefined>(
      (best, cur) =>
        !best || cur.cooldownRemainingMs > best.cooldownRemainingMs
          ? cur
          : best,
      undefined,
    );

    let state: ProviderThrottleState = 'ready';
    let estimatedWaitMs = 0;
    let cooldownRemainingMs = 0;
    let bottleneckSnap: CapacitySnapshot | undefined;

    if (this.throttlerGateMode === 'all') {
      if (worstCooldown) {
        state = 'cooldown';
        cooldownRemainingMs = worstCooldown.cooldownRemainingMs;
        estimatedWaitMs = worstCooldown.estimatedWaitMs;
        bottleneckSnap = worstCooldown;
      } else {
        const slowest = snapshots.reduce<CapacitySnapshot | undefined>(
          (best, cur) =>
            !best || cur.estimatedWaitMs > best.estimatedWaitMs ? cur : best,
          undefined,
        );
        if (slowest && slowest.estimatedWaitMs > 0) {
          state = 'paced';
          estimatedWaitMs = slowest.estimatedWaitMs;
          bottleneckSnap = slowest;
        }
      }
    } else {
      const nonCooldownSnaps = snapshots.filter(s => s.status !== 'COOLDOWN');
      if (nonCooldownSnaps.length === 0 && worstCooldown) {
        const earliestRecovery = cooldownSnaps.reduce((best, cur) =>
          cur.cooldownRemainingMs < best.cooldownRemainingMs ? cur : best,
        );
        state = 'cooldown';
        cooldownRemainingMs = earliestRecovery.cooldownRemainingMs;
        estimatedWaitMs = earliestRecovery.estimatedWaitMs;
        bottleneckSnap = earliestRecovery;
      } else if (nonCooldownSnaps.length > 0) {
        const fastestReady = nonCooldownSnaps.reduce((best, cur) =>
          cur.estimatedWaitMs < best.estimatedWaitMs ? cur : best,
        );
        if (fastestReady.estimatedWaitMs > 0) {
          state = 'paced';
          estimatedWaitMs = fastestReady.estimatedWaitMs;
          bottleneckSnap = fastestReady;
        } else if (worstCooldown) {
          state = 'cooldown';
          cooldownRemainingMs = worstCooldown.cooldownRemainingMs;
          estimatedWaitMs = 0;
          bottleneckSnap = worstCooldown;
        }
      }
    }

    const bottleneck: UpstreamBottleneckInfo | undefined = bottleneckSnap
      ? {
          upstreamId: bottleneckSnap.providerId,
          displayName: bottleneckSnap.displayName,
          reason:
            bottleneckSnap.reason ??
            (bottleneckSnap.status === 'COOLDOWN'
              ? 'http_429_cooldown'
              : 'spacing'),
          waitMs:
            bottleneckSnap.status === 'COOLDOWN'
              ? bottleneckSnap.cooldownRemainingMs
              : bottleneckSnap.estimatedWaitMs,
        }
      : undefined;

    const recommendedConcurrency =
      state === 'cooldown' && estimatedWaitMs > 0
        ? 1
        : state === 'paced' && estimatedWaitMs > 1500
          ? 1
          : this.maxConcurrentBatchesPerJob;

    return {
      providerKind: this.kind,
      state,
      estimatedWaitMs,
      cooldownRemainingMs,
      activeRequests,
      queuedRequests,
      recommendedConcurrency,
      ...(bottleneck ? {bottleneck} : {}),
    };
  }

  async waitForBatchSlot(options?: {
    priority?: SchedulePriority;
    signal?: AbortSignal;
  }): Promise<ProviderBackpressureSignal> {
    const priority = options?.priority ?? 'BATCH';
    const signal = options?.signal;
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (this.throttlers.length === 0) {
      return this.inspectBackpressure(priority);
    }

    if (this.throttlerGateMode === 'all' || this.throttlers.length === 1) {
      await Promise.all(
        this.throttlers.map(t => t.awaitCapacity({priority, signal})),
      );
      return this.inspectBackpressure(priority);
    }

    const raceController = new AbortController();
    const onParentAbort = () => raceController.abort();
    if (signal) {
      signal.addEventListener('abort', onParentAbort, {once: true});
    }
    try {
      await Promise.any(
        this.throttlers.map(t =>
          t.awaitCapacity({priority, signal: raceController.signal}),
        ),
      );
    } catch (err) {
      if (signal?.aborted) {
        throw createAbortError();
      }
      throw err;
    } finally {
      if (signal) {
        signal.removeEventListener('abort', onParentAbort);
      }
      raceController.abort();
    }

    return this.inspectBackpressure(priority);
  }

  async enrichBatch(
    books: readonly EnrichableBook[],
    context?: EnrichmentProviderContext,
  ): Promise<Map<string, ProviderBookOutcome<Value>>> {
    if (books.length > this.maxBatchSize) {
      throw new BatchSizeExceededError(
        this.kind,
        books.length,
        this.maxBatchSize,
      );
    }
    if (books.length === 0) {
      return new Map();
    }
    if (context?.signal?.aborted) {
      throw createAbortError();
    }

    const rawOutcomes = await this.executeBatch(books, context ?? {});
    if (context?.signal?.aborted) {
      throw createAbortError();
    }

    const validated = new Map<string, ProviderBookOutcome<Value>>();
    for (const book of books) {
      const outcome = rawOutcomes.get(book.id);
      if (!outcome) {
        validated.set(book.id, {
          status: 'unresolved',
          reason: 'no_provider_outcome',
        });
        continue;
      }

      if (outcome.status === 'enriched') {
        const parsed = this.outputSchema.safeParse(outcome.value);
        if (!parsed.success) {
          validated.set(book.id, {
            status: 'failed',
            error: `Invalid ${this.kind} payload: ${parsed.error.message}`,
          });
          continue;
        }
        validated.set(book.id, {
          ...outcome,
          value: parsed.data,
        });
        continue;
      }

      if (outcome.status === 'not_applicable' && outcome.value !== undefined) {
        const parsed = this.outputSchema.safeParse(outcome.value);
        if (!parsed.success) {
          validated.set(book.id, {
            status: 'failed',
            error: `Invalid ${this.kind} payload: ${parsed.error.message}`,
          });
          continue;
        }
        validated.set(book.id, {
          ...outcome,
          value: parsed.data,
        });
        continue;
      }

      validated.set(book.id, outcome);
    }

    return validated;
  }
}
