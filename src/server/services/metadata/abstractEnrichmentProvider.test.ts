// @vitest-environment node
import {afterEach, describe, expect, it, vi} from 'vitest';
import {z} from 'zod';
import {
  type EnrichableBook,
  MetadataKey,
  type MetadataPersistenceContext,
  type MetadataPersistencePatch,
  type ProviderBookOutcome,
} from '../../../types';
import {ProviderQuotaScheduler} from '../scheduler';
import {
  AbstractEnrichmentProvider,
  BatchSizeExceededError,
  type EnrichmentProviderContext,
} from './abstractEnrichmentProvider';

class DummyTestProvider extends AbstractEnrichmentProvider<string> {
  readonly kind = 'synopsis' as const;
  readonly metadataKey = MetadataKey.SYNOPSIS;
  readonly label = 'Dummy Provider';
  readonly maxBatchSize = 3;
  readonly requiresAiPlan = false;
  readonly outputSchema = z.string().trim().min(3);
  readonly throttlers: readonly ProviderQuotaScheduler[];
  protected override readonly throttlerGateMode: 'all' | 'any';
  readonly executeSpy =
    vi.fn<
      (
        books: readonly EnrichableBook[],
        ctx: EnrichmentProviderContext,
      ) => Promise<Map<string, ProviderBookOutcome<string>>>
    >();

  constructor(
    throttlers: readonly ProviderQuotaScheduler[] = [],
    gateMode: 'all' | 'any' = 'all',
  ) {
    super();
    this.throttlers = throttlers;
    this.throttlerGateMode = gateMode;
  }

  isSatisfied(book: EnrichableBook): boolean {
    return Boolean(book.synopsis && book.synopsis.trim().length >= 3);
  }

  applyToBook(
    book: EnrichableBook,
    outcome: ProviderBookOutcome<string>,
  ): EnrichableBook {
    const withBonus = this.applyBonusCatalogToBook(
      book,
      'bonusCatalog' in outcome ? outcome.bonusCatalog : undefined,
    );
    if (outcome.status === 'enriched') {
      return {...withBonus, synopsis: outcome.value};
    }
    return withBonus;
  }

  toPersistencePatch({
    value,
  }: MetadataPersistenceContext<string>): MetadataPersistencePatch {
    return {
      bookUpdate: {enrichmentStatus: {synopsis: 'completed'}},
      detailsUpdate: {synopsis: value},
      resultPreview: {synopsis: value},
    };
  }

  protected async executeBatch(
    books: readonly EnrichableBook[],
    context: EnrichmentProviderContext,
  ): Promise<Map<string, ProviderBookOutcome<string>>> {
    return this.executeSpy(books, context);
  }
}

describe('Suite 2a — AbstractEnrichmentProvider Base Contract & Backpressure Gating', () => {
  const schedulers: ProviderQuotaScheduler[] = [];

  afterEach(() => {
    for (const s of schedulers.splice(0)) {
      s.stop();
    }
    vi.useRealTimers();
  });

  it('rejects batches larger than maxBatchSize with BatchSizeExceededError and zero executeBatch calls', async () => {
    const provider = new DummyTestProvider();
    const oversized: EnrichableBook[] = [
      {id: '1', title: 'B1', author: 'A'},
      {id: '2', title: 'B2', author: 'A'},
      {id: '3', title: 'B3', author: 'A'},
      {id: '4', title: 'B4', author: 'A'},
    ];

    await expect(provider.enrichBatch(oversized)).rejects.toBeInstanceOf(
      BatchSizeExceededError,
    );
    await expect(provider.enrichBatch(oversized)).rejects.toMatchObject({
      providerKind: 'synopsis',
      receivedSize: 4,
      maxBatchSize: 3,
    });
    expect(provider.executeSpy).not.toHaveBeenCalled();

    const empty = await provider.enrichBatch([]);
    expect(empty.size).toBe(0);
    expect(provider.executeSpy).not.toHaveBeenCalled();
  });

  it('quarantines malformed per-book payloads via Zod outputSchema without aborting valid siblings, and folds non-destructive bonusCatalog fields', async () => {
    const provider = new DummyTestProvider();
    provider.executeSpy.mockResolvedValueOnce(
      new Map<string, ProviderBookOutcome<string>>([
        [
          'valid-1',
          {
            status: 'enriched',
            value: 'Valid long synopsis',
            source: 'google_books',
            bonusCatalog: {
              coverUrl: 'https://covers.example.com/1.jpg',
              series: 'Foundation #1',
              publishedDate: '1951',
              pageCount: 255,
            },
          },
        ],
        [
          'corrupt-2',
          {
            status: 'enriched',
            // Violates min(3) on outputSchema
            value: 'x',
            source: 'gemini',
          },
        ],
      ]),
    );

    const books: EnrichableBook[] = [
      {
        id: 'valid-1',
        title: 'Foundation',
        author: 'Isaac Asimov',
        // Existing coverUrl and unsupported series must NOT be overwritten by bonusCatalog
        coverUrl: 'https://my-curated-cover.example.com/orig.jpg',
        enrichmentStatus: {series: 'unsupported'},
      },
      {id: 'corrupt-2', title: 'Bad Payload Book', author: 'Author B'},
      {id: 'omitted-3', title: 'Omitted Book', author: 'Author C'},
    ];

    const outcomes = await provider.enrichBatch(books);
    expect(outcomes.get('valid-1')).toMatchObject({
      status: 'enriched',
      value: 'Valid long synopsis',
    });
    expect(outcomes.get('corrupt-2')).toMatchObject({
      status: 'failed',
    });
    expect(outcomes.get('omitted-3')).toEqual({
      status: 'unresolved',
      reason: 'no_provider_outcome',
    });

    const applied = provider.applyToBook(books[0], outcomes.get('valid-1')!);
    expect(applied.synopsis).toBe('Valid long synopsis');
    // Curated cover and unsupported series preserved!
    expect(applied.coverUrl).toBe(
      'https://my-curated-cover.example.com/orig.jpg',
    );
    expect(applied.series).toBeUndefined();
    // Missing publishedDate and pageCount populated opportunistically!
    expect(applied.publishedDate).toBe('1951');
    expect(applied.pageCount).toBe(255);
  });

  it('computes accurate backpressure signals across "all" vs "any" throttlerGateMode and honors AbortSignal in waitForBatchSlot', async () => {
    vi.useFakeTimers();
    const fastThrottler = new ProviderQuotaScheduler({
      providerId: 'fast-up',
      displayName: 'Fast Upstream',
      maxConcurrent: 2,
      minSpacingMs: 0,
      maxRequestsPerMinute: 120,
      burstCapacity: 5,
    });
    const cooldownThrottler = new ProviderQuotaScheduler({
      providerId: 'cool-up',
      displayName: 'Cooldown Upstream',
      maxConcurrent: 2,
      minSpacingMs: 0,
      maxRequestsPerMinute: 60,
      burstCapacity: 5,
    });
    schedulers.push(fastThrottler, cooldownThrottler);
    cooldownThrottler.recordCooldown(10_000);

    const allGateProvider = new DummyTestProvider(
      [fastThrottler, cooldownThrottler],
      'all',
    );
    const anyGateProvider = new DummyTestProvider(
      [fastThrottler, cooldownThrottler],
      'any',
    );

    const allSignal = allGateProvider.inspectBackpressure('BATCH');
    expect(allSignal.state).toBe('cooldown');
    expect(allSignal.estimatedWaitMs).toBeGreaterThanOrEqual(9_000);
    expect(allSignal.recommendedConcurrency).toBe(1);

    // In 'any' mode, Fast Upstream has 0ms wait while Cooldown Upstream is cooling down
    const anySignal = anyGateProvider.inspectBackpressure('BATCH');
    expect(anySignal.estimatedWaitMs).toBe(0);

    // waitForBatchSlot in 'all' mode waits for cooldownThrottler unless aborted
    const abortCtrl = new AbortController();
    const waitPromise = allGateProvider.waitForBatchSlot({
      priority: 'BATCH',
      signal: abortCtrl.signal,
    });
    abortCtrl.abort();
    await expect(waitPromise).rejects.toMatchObject({name: 'AbortError'});
  });
});
