// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {z} from 'zod';
import {ALL_ENRICHMENT_KINDS} from '../../../constants/enrichment';
import {
  type EnrichableBook,
  type EnrichmentKind,
  MetadataKey,
  type MetadataPersistenceContext,
  type MetadataPersistencePatch,
  type ProviderBookOutcome,
} from '../../../types';
import * as adminModule from '../firebaseAdmin';
import type {ProviderQuotaScheduler} from '../scheduler';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';
import {AbstractEnrichmentProvider} from './abstractEnrichmentProvider';
import {EnrichmentOrchestrator} from './enrichmentOrchestrator';
import {
  FirestoreLibraryPersistenceTarget,
  InMemoryDraftPersistenceTarget,
} from './persistenceTargets';
import {MetadataRegistry} from './registry';

interface InstrumentationTracker {
  activeByKind: Map<EnrichmentKind, number>;
  peakActiveByKind: Map<EnrichmentKind, number>;
  maxSeenBatchSizeByKind: Map<EnrichmentKind, number>;
  callCountByKind: Map<EnrichmentKind, number>;
  executedTaskKeys: string[];
}

function createTracker(): InstrumentationTracker {
  return {
    activeByKind: new Map(),
    peakActiveByKind: new Map(),
    maxSeenBatchSizeByKind: new Map(),
    callCountByKind: new Map(),
    executedTaskKeys: [],
  };
}

class InstrumentedMockProvider<
  Value,
> extends AbstractEnrichmentProvider<Value> {
  readonly throttlers: readonly ProviderQuotaScheduler[] = [];

  constructor(
    readonly kind: EnrichmentKind,
    readonly metadataKey: MetadataKey,
    readonly maxBatchSize: number,
    readonly outputSchema: z.ZodType<Value>,
    private readonly tracker: InstrumentationTracker,
    private readonly impl: (
      books: readonly EnrichableBook[],
      callIndex: number,
    ) => Promise<Map<string, ProviderBookOutcome<Value>>>,
    private readonly satisfyCheck: (book: EnrichableBook) => boolean,
    private readonly applyFn: (
      book: EnrichableBook,
      outcome: ProviderBookOutcome<Value>,
    ) => EnrichableBook,
    private readonly patchFn: (
      ctx: MetadataPersistenceContext<Value>,
    ) => MetadataPersistencePatch,
  ) {
    super();
  }

  readonly label = 'Instrumented Test Provider';
  readonly requiresAiPlan = false;

  isSatisfied(book: EnrichableBook): boolean {
    return this.satisfyCheck(book);
  }

  applyToBook(
    book: EnrichableBook,
    outcome: ProviderBookOutcome<Value>,
  ): EnrichableBook {
    return this.applyFn(book, outcome);
  }

  toPersistencePatch(
    context: MetadataPersistenceContext<Value>,
  ): MetadataPersistencePatch {
    return this.patchFn(context);
  }

  protected async executeBatch(
    books: readonly EnrichableBook[],
  ): Promise<Map<string, ProviderBookOutcome<Value>>> {
    const prevCalls = this.tracker.callCountByKind.get(this.kind) ?? 0;
    const callIndex = prevCalls + 1;
    this.tracker.callCountByKind.set(this.kind, callIndex);

    const curActive = (this.tracker.activeByKind.get(this.kind) ?? 0) + 1;
    this.tracker.activeByKind.set(this.kind, curActive);
    this.tracker.peakActiveByKind.set(
      this.kind,
      Math.max(this.tracker.peakActiveByKind.get(this.kind) ?? 0, curActive),
    );
    this.tracker.maxSeenBatchSizeByKind.set(
      this.kind,
      Math.max(
        this.tracker.maxSeenBatchSizeByKind.get(this.kind) ?? 0,
        books.length,
      ),
    );

    for (const b of books) {
      this.tracker.executedTaskKeys.push(`${b.id}:${this.kind}`);
    }

    try {
      await new Promise<void>(resolve => {
        setTimeout(resolve, 1);
      });
      return await this.impl(books, callIndex);
    } finally {
      this.tracker.activeByKind.set(
        this.kind,
        Math.max(0, (this.tracker.activeByKind.get(this.kind) ?? 1) - 1),
      );
    }
  }
}

function buildInstrumentedRegistry(
  tracker: InstrumentationTracker,
  options?: {
    failAuthorBioBatch2?: boolean;
    onStage1InspectBook?: (kind: EnrichmentKind, book: EnrichableBook) => void;
    onStage2InspectBook?: (book: EnrichableBook) => void;
    delayMs?: number;
  },
): MetadataRegistry {
  const registry = new MetadataRegistry();
  const maybeDelay = async () => {
    if (options?.delayMs) {
      await new Promise<void>(resolve => {
        setTimeout(resolve, options.delayMs);
      });
    }
  };

  registry.register(
    new InstrumentedMockProvider<string>(
      'synopsis',
      MetadataKey.SYNOPSIS,
      10,
      z.string().min(1),
      tracker,
      async books => {
        await maybeDelay();
        return new Map(
          books.map(b => [
            b.id,
            {
              status: 'enriched',
              value: `Synopsis for ${b.title}`,
              source: 'mock',
            },
          ]),
        );
      },
      b => Boolean(b.synopsis),
      (b, o) => (o.status === 'enriched' ? {...b, synopsis: o.value} : b),
      ({value}) => ({
        bookUpdate: {
          bookDetailsMetadata: {hasSynopsis: true},
          enrichmentStatus: {synopsis: 'completed'},
        },
        detailsUpdate: {synopsis: value},
        resultPreview: {synopsis: value},
      }),
    ),
  );

  registry.register(
    new InstrumentedMockProvider<string>(
      'coverImage',
      MetadataKey.COVER_IMAGE,
      10,
      z.string().min(1),
      tracker,
      async books => {
        await maybeDelay();
        return new Map(
          books.map(b => [
            b.id,
            {
              status: 'enriched',
              value: `https://covers.example.com/${b.id}.jpg`,
              source: 'mock',
            },
          ]),
        );
      },
      b => Boolean(b.coverUrl),
      (b, o) => (o.status === 'enriched' ? {...b, coverUrl: o.value} : b),
      ({value}) => ({
        bookUpdate: {
          coverUrl: value,
          enrichmentStatus: {coverImage: 'completed'},
        },
        resultPreview: {coverUrl: value},
      }),
    ),
  );

  registry.register(
    new InstrumentedMockProvider<string>(
      'authorBio',
      MetadataKey.AUTHOR_BIO,
      15,
      z.string().min(1),
      tracker,
      async (books, callIndex) => {
        await maybeDelay();
        if (options?.failAuthorBioBatch2 && callIndex === 2) {
          throw new Error('HTTP 500 Wikipedia Upstream Outage');
        }
        return new Map(
          books.map(b => [
            b.id,
            {status: 'enriched', value: `Bio for ${b.author}`, source: 'mock'},
          ]),
        );
      },
      b => Boolean(b.authorBio),
      (b, o) => (o.status === 'enriched' ? {...b, authorBio: o.value} : b),
      ({value}) => ({
        bookUpdate: {
          bookDetailsMetadata: {hasAuthorBio: true},
          enrichmentStatus: {authorBio: 'completed'},
        },
        detailsUpdate: {authorBio: value},
        resultPreview: {authorBio: value},
      }),
    ),
  );

  registry.register(
    new InstrumentedMockProvider<string>(
      'series',
      MetadataKey.SERIES,
      15,
      z.string().min(1),
      tracker,
      async books => {
        await maybeDelay();
        for (const b of books) {
          options?.onStage1InspectBook?.('series', b);
        }
        return new Map(
          books.map(b => [
            b.id,
            {status: 'enriched', value: 'Saga #1', source: 'mock'},
          ]),
        );
      },
      b => Boolean(b.series),
      (b, o) => (o.status === 'enriched' ? {...b, series: o.value} : b),
      ({value}) => ({
        bookUpdate: {series: value, enrichmentStatus: {series: 'completed'}},
        resultPreview: {series: value},
      }),
    ),
  );

  registry.register(
    new InstrumentedMockProvider<string>(
      'genre',
      MetadataKey.GENRE,
      15,
      z.string().min(1),
      tracker,
      async books => {
        await maybeDelay();
        for (const b of books) {
          options?.onStage1InspectBook?.('genre', b);
        }
        return new Map(
          books.map(b => [
            b.id,
            {status: 'enriched', value: 'Historical Fiction', source: 'mock'},
          ]),
        );
      },
      b => Boolean(b.primaryGenre),
      (b, o) => (o.status === 'enriched' ? {...b, primaryGenre: o.value} : b),
      ({value}) => ({
        bookUpdate: {
          primaryGenre: value,
          enrichmentStatus: {genre: 'completed'},
        },
        resultPreview: {primaryGenre: value},
      }),
    ),
  );

  registry.register(
    new InstrumentedMockProvider<string>(
      'temporal',
      MetadataKey.TEMPORAL,
      15,
      z.string().min(1),
      tracker,
      async books => {
        await maybeDelay();
        for (const b of books) {
          options?.onStage1InspectBook?.('temporal', b);
        }
        return new Map(
          books.map(b => [
            b.id,
            {status: 'enriched', value: 'Bronze Age', source: 'mock'},
          ]),
        );
      },
      b => Boolean(b.temporalMetadata),
      (b, o) =>
        o.status === 'enriched'
          ? {
              ...b,
              temporalMetadata: {
                isNonHistorical: false,
                startYear: -1200,
                endYear: -1180,
                eraName: o.value,
              },
            }
          : b,
      ({value}) => ({
        bookUpdate: {
          temporalMetadata: {
            isNonHistorical: false,
            startYear: -1200,
            endYear: -1180,
            eraName: value,
          },
          enrichmentStatus: {temporal: 'completed'},
        },
        resultPreview: {eraName: value},
      }),
    ),
  );

  registry.register(
    new InstrumentedMockProvider<string>(
      'geo',
      MetadataKey.GEO,
      10,
      z.string().min(1),
      tracker,
      async books => {
        await maybeDelay();
        for (const b of books) {
          options?.onStage1InspectBook?.('geo', b);
        }
        return new Map(
          books.map(b => [
            b.id,
            {status: 'enriched', value: 'Greece', source: 'mock'},
          ]),
        );
      },
      b => Boolean(b.geoMetadata),
      (b, o) =>
        o.status === 'enriched'
          ? {
              ...b,
              geoMetadata: {
                isNonEarth: false,
                countries: [
                  {
                    countryCode: 'GR',
                    name: o.value,
                    macroRegion: 'Europe',
                    coordinates: {lat: 39, lng: 22},
                    sublocations: [],
                  },
                ],
              },
            }
          : b,
      ({value}) => ({
        bookUpdate: {
          geoMetadata: {
            isNonEarth: false,
            countries: [
              {
                countryCode: 'GR',
                name: value,
                macroRegion: 'Europe',
                coordinates: {lat: 39, lng: 22},
                sublocations: [],
              },
            ],
          },
          enrichmentStatus: {geo: 'completed'},
        },
        resultPreview: {},
      }),
    ),
  );

  registry.register(
    new InstrumentedMockProvider<number[]>(
      'embedding',
      MetadataKey.EMBEDDING,
      25,
      z.array(z.number()).min(1),
      tracker,
      async books => {
        await maybeDelay();
        for (const b of books) {
          options?.onStage2InspectBook?.(b);
        }
        return new Map(
          books.map(b => [
            b.id,
            {status: 'enriched', value: [0.25, 0.75], source: 'mock'},
          ]),
        );
      },
      b => Boolean(b.embedding && b.embedding.length > 0),
      (b, o) => (o.status === 'enriched' ? {...b, embedding: o.value} : b),
      ({value}) => ({
        bookUpdate: {
          bookDetailsMetadata: {hasEmbedding: true},
          enrichmentStatus: {embedding: 'completed'},
        },
        detailsUpdate: {embedding: value},
        resultPreview: {},
      }),
    ),
  );

  return registry;
}

describe('Suite 4 — Pull-Based EnrichmentOrchestrator, 300-Book Scale & Fault-Injection Chaos', () => {
  let fake: FakeFirestore;
  let db: FirebaseFirestore.Firestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    const created = createFakeFirestore();
    fake = created.fake;
    db = created.db;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(db);
    fake.seedDoc('libraries/lib-chaos', {
      name: 'Chaos Test Library',
      ownerId: 'u-1',
      bookCount: 0,
    });
  });

  it('processes N = 300 books across all 8 kinds (2,400 tasks) while strictly honoring maxBatchSize, maxConcurrentBatchesPerJob, and Stage 0 -> 1 -> 2 signal propagation', async () => {
    const tracker = createTracker();
    let stage1MissingSynopsisCount = 0;
    let stage2MissingUpstreamSignalCount = 0;

    const registry = buildInstrumentedRegistry(tracker, {
      onStage1InspectBook: (_kind, book) => {
        if (!book.synopsis) {
          stage1MissingSynopsisCount++;
        }
      },
      onStage2InspectBook: book => {
        if (
          !book.synopsis ||
          !book.series ||
          !book.primaryGenre ||
          !book.temporalMetadata ||
          !book.geoMetadata
        ) {
          stage2MissingUpstreamSignalCount++;
        }
      },
    });

    const books: EnrichableBook[] = Array.from({length: 300}, (_, i) => ({
      id: `b-${i + 1}`,
      title: `Volume ${i + 1}`,
      author: `Author ${(i % 25) + 1}`,
    }));

    const target = new InMemoryDraftPersistenceTarget(books);
    const orchestrator = new EnrichmentOrchestrator();
    const result = await orchestrator.run({
      books,
      requestedKinds: ALL_ENRICHMENT_KINDS,
      persistenceTarget: target,
      registry,
    });

    expect(result.checkpointed).toBe(false);
    expect(result.aborted).toBe(false);
    expect(result.taskCounters).toEqual({
      totalTasks: 2400,
      settledTasks: 2400,
      enrichedTasks: 2400,
      notApplicableTasks: 0,
      unresolvedTasks: 0,
      failedTasks: 0,
    });
    expect(result.completedBookIds).toHaveLength(300);

    // Every single Stage 1 call saw the Stage 0 synopsis; every Stage 2 call saw all Stage 0 + Stage 1 signals!
    expect(stage1MissingSynopsisCount).toBe(0);
    expect(stage2MissingUpstreamSignalCount).toBe(0);

    for (const kind of ALL_ENRICHMENT_KINDS) {
      const provider = registry.getProviderByKind(kind);
      expect(tracker.maxSeenBatchSizeByKind.get(kind) ?? 0).toBeLessThanOrEqual(
        provider.maxBatchSize,
      );
      expect(tracker.peakActiveByKind.get(kind) ?? 0).toBeLessThanOrEqual(
        provider.maxConcurrentBatchesPerJob,
      );
    }
  });

  it('survives isolated provider 500 batch failures and mid-enrichment book deletions without orphaned bookDetails or aborting sibling stages', async () => {
    const tracker = createTracker();
    const registry = buildInstrumentedRegistry(tracker, {
      failAuthorBioBatch2: true,
    });

    // Seed 25 books in FakeFirestore so AuthorBio (maxBatchSize=15) runs 2 batches and batch 2 throws 500
    const bookIds: string[] = [];
    for (let i = 1; i <= 25; i++) {
      const id = `chaos-${i}`;
      bookIds.push(id);
      fake.seedDoc(`libraries/lib-chaos/books/${id}`, {
        id,
        title: `Chaos Book ${i}`,
        author: `Author ${i}`,
      });
    }

    const loaded = await FirestoreLibraryPersistenceTarget.loadForBooks(
      'lib-chaos',
      bookIds,
    );
    expect(loaded.books).toHaveLength(25);

    // Delete `chaos-3` from Firestore AFTER initial load to simulate concurrent user book deletion mid-enrichment!
    await db.doc('libraries/lib-chaos/books/chaos-3').delete();

    const orchestrator = new EnrichmentOrchestrator();
    const result = await orchestrator.run({
      books: loaded.books,
      requestedKinds: ALL_ENRICHMENT_KINDS,
      persistenceTarget: loaded.target,
      libraryId: 'lib-chaos',
      registry,
    });

    // AuthorBio batch 2 (10 books) threw HTTP 500 -> 10 failed tasks out of 200 total tasks; all other 190 tasks succeeded!
    expect(result.taskCounters.totalTasks).toBe(200);
    expect(result.taskCounters.settledTasks).toBe(200);
    expect(result.taskCounters.failedTasks).toBe(10);
    expect(result.taskCounters.enrichedTasks).toBe(190);

    // Deleted book `chaos-3` MUST NOT be resurrected or leave an orphaned `bookDetails/chaos-3` doc!
    expect(
      fake.inspectDoc('libraries/lib-chaos/books/chaos-3'),
    ).toBeUndefined();
    expect(
      fake.inspectDoc('libraries/lib-chaos/bookDetails/chaos-3'),
    ).toBeUndefined();

    // Surviving book in batch 2 (e.g. `chaos-20`) failed `authorBio` ONLY, yet still got its Stage 0 synopsis, Stage 1 genre/geo/temporal/series, and Stage 2 embedding!
    const survivingBook = fake.inspectDoc('libraries/lib-chaos/books/chaos-20');
    const survivingDetails = fake.inspectDoc(
      'libraries/lib-chaos/bookDetails/chaos-20',
    );
    expect(survivingBook?.primaryGenre).toBe('Historical Fiction');
    expect(survivingDetails?.synopsis).toBe('Synopsis for Chaos Book 20');
    expect(survivingDetails?.embedding).toEqual([0.25, 0.75]);
    expect(survivingDetails?.authorBio).toBeUndefined();
  });

  it('checkpoints cleanly on maxRunMs time budget expiry and resumes from settledTaskKeys with zero duplicate task executions', async () => {
    const tracker1 = createTracker();
    const registry1 = buildInstrumentedRegistry(tracker1, {delayMs: 20});

    const books: EnrichableBook[] = Array.from({length: 20}, (_, i) => ({
      id: `resume-${i + 1}`,
      title: `Resume Book ${i + 1}`,
      author: 'Author',
    }));
    const target = new InMemoryDraftPersistenceTarget(books);
    const orchestrator = new EnrichmentOrchestrator();

    const slice1 = await orchestrator.run({
      books,
      requestedKinds: ['synopsis', 'genre', 'embedding'],
      persistenceTarget: target,
      registry: registry1,
      maxRunMs: 25,
    });

    expect(slice1.checkpointed).toBe(true);
    expect(slice1.settledTaskKeys.length).toBeGreaterThan(0);
    expect(slice1.settledTaskKeys.length).toBeLessThan(120);

    const tracker2 = createTracker();
    const registry2 = buildInstrumentedRegistry(tracker2, {delayMs: 1});
    const slice2 = await orchestrator.run({
      books: target.getSummary().books,
      requestedKinds: ['synopsis', 'genre', 'embedding'],
      persistenceTarget: target,
      registry: registry2,
      settledTaskKeys: new Set(slice1.settledTaskKeys),
      initialTaskCounters: slice1.taskCounters,
      maxRunMs: 10_000,
    });

    expect(slice2.checkpointed).toBe(false);
    expect(slice2.settledTaskKeys).toHaveLength(120);

    // Zero overlap between tasks executed in slice 1 and slice 2!
    const slice1Set = new Set(slice1.settledTaskKeys);
    for (const executedInSlice2 of tracker2.executedTaskKeys) {
      expect(slice1Set.has(executedInSlice2)).toBe(false);
    }
  });
});
