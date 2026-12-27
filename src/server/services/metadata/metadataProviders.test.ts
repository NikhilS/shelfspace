// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {isFirestoreFieldValueSentinel} from '../../../schemas/common';
import {
  storedBookDetailsDocSchema,
  storedBookDocSchema,
} from '../../../schemas/book';
import {type EnrichableBook, type EnrichmentKind} from '../../../types';
import {catalogOrchestrator, wikipediaProvider} from '../catalog';
import * as geminiModule from '../gemini';
import {resetAllUpstreamThrottlersForTesting} from '../scheduler';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';
import {
  type AbstractEnrichmentProvider,
  BatchSizeExceededError,
} from './abstractEnrichmentProvider';
import {
  commitPendingEnrichmentWrites,
  createEnrichmentWriteCollector,
  isNonEmptyMetadataValue,
} from './enrichmentWriteBuilder';
import {AuthorBioMetadataProvider} from './providers/AuthorBioMetadataProvider';
import {CoverImageMetadataProvider} from './providers/CoverImageMetadataProvider';
import {EmbeddingMetadataProvider} from './providers/EmbeddingMetadataProvider';
import {GenreMetadataProvider} from './providers/GenreMetadataProvider';
import {GeoMetadataProvider} from './providers/GeoMetadataProvider';
import {SeriesMetadataProvider} from './providers/SeriesMetadataProvider';
import {SynopsisMetadataProvider} from './providers/SynopsisMetadataProvider';
import {TemporalMetadataProvider} from './providers/TemporalMetadataProvider';

function stripSentinels(
  obj: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!obj) {
    return {};
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!isFirestoreFieldValueSentinel(v)) {
      clean[k] = v;
    }
  }
  return clean;
}

function buildSampleBooks(count: number): EnrichableBook[] {
  return Array.from({length: count}, (_, i) => ({
    id: `book-${i + 1}`,
    title: `Specimen Title ${i + 1}`,
    author: `Author ${i + 1}`,
    isbn: `978014044${String(1000 + i).slice(-4)}`,
  }));
}

interface ProviderMatrixEntry {
  readonly kind: EnrichmentKind;
  readonly expectedMaxBatchSize: number;
  readonly create: () => AbstractEnrichmentProvider;
  readonly stubUpstreamForBatch: (
    books: readonly EnrichableBook[],
    options?: {corruptBookId?: string},
  ) => void;
}

const PROVIDER_MATRIX: readonly ProviderMatrixEntry[] = [
  {
    kind: 'synopsis',
    expectedMaxBatchSize: 10,
    create: () => new SynopsisMetadataProvider(),
    stubUpstreamForBatch: (books, opts) => {
      vi.spyOn(catalogOrchestrator, 'searchByIsbn').mockImplementation(
        async isbn => {
          const matched = books.find(b => b.isbn === isbn);
          if (!matched) {
            return null;
          }
          if (matched.id === opts?.corruptBookId) {
            return null;
          }
          return {
            title: matched.title,
            author: matched.author,
            isbn,
            coverUrl: '',
            publishedDate: '2020',
            synopsis:
              'A richly detailed archival synopsis spanning over eighty characters so catalog resolution succeeds cleanly without needing fallback.',
            sources: ['Google Books'],
          };
        },
      );
      vi.spyOn(catalogOrchestrator, 'searchByQuery').mockResolvedValue({
        books: [],
        skippedProviders: [],
        respondedProviders: [],
      });
      vi.spyOn(geminiModule, 'generateBookSynopsesBatch').mockImplementation(
        async items => {
          const out: Record<string, string> = {};
          for (const item of items) {
            // Exceeding max(50000) triggers Zod outputSchema quarantine on corruptBookId
            out[item.id] =
              item.id === opts?.corruptBookId
                ? 'x'.repeat(50_005)
                : 'Generated fallback synopsis.';
          }
          return out;
        },
      );
    },
  },
  {
    kind: 'coverImage',
    expectedMaxBatchSize: 10,
    create: () => new CoverImageMetadataProvider(),
    stubUpstreamForBatch: (books, opts) => {
      vi.spyOn(catalogOrchestrator, 'fetchCoverCandidates').mockImplementation(
        async query => {
          const matched = books.find(b => b.title === query.title);
          if (!matched) {
            return {
              candidates: [],
              skippedProviders: [],
              respondedProviders: [],
            };
          }
          const url =
            matched.id === opts?.corruptBookId
              ? `https://covers.openlibrary.org/${'x'.repeat(2_100)}.jpg`
              : `https://covers.openlibrary.org/b/id/${matched.id}-L.jpg`;
          return {
            candidates: [
              {
                url,
                source: 'Open Library',
                resolutionTier: 'high',
              },
            ],
            skippedProviders: [],
            respondedProviders: ['open-library'],
          };
        },
      );
      vi.spyOn(catalogOrchestrator, 'searchByIsbn').mockResolvedValue(null);
      vi.spyOn(catalogOrchestrator, 'searchByQuery').mockResolvedValue({
        books: [],
        skippedProviders: [],
        respondedProviders: [],
      });
    },
  },
  {
    kind: 'authorBio',
    expectedMaxBatchSize: 15,
    create: () => new AuthorBioMetadataProvider(),
    stubUpstreamForBatch: (books, opts) => {
      vi.spyOn(wikipediaProvider, 'fetchAuthorBio').mockImplementation(
        async author => {
          const matched = books.find(b => b.author === author);
          if (matched && matched.id === opts?.corruptBookId) {
            return null;
          }
          return `${author} is an acclaimed novelist and essayist with an extensive body of literary work.`;
        },
      );
      vi.spyOn(geminiModule, 'generateAuthorBiosBatch').mockImplementation(
        async items => {
          const out: Record<string, string> = {};
          for (const item of items) {
            out[item.id] =
              item.id === opts?.corruptBookId
                ? 'x'.repeat(50_005)
                : `${item.author} biography.`;
          }
          return out;
        },
      );
    },
  },
  {
    kind: 'series',
    expectedMaxBatchSize: 15,
    create: () => new SeriesMetadataProvider(),
    stubUpstreamForBatch: (books, opts) => {
      vi.spyOn(
        geminiModule,
        'gateSeriesCandidatesWithDecisions',
      ).mockResolvedValue(new Set(books.map(b => b.id)));
      vi.spyOn(catalogOrchestrator, 'searchByIsbn').mockImplementation(
        async isbn => {
          const matched = books.find(b => b.isbn === isbn);
          if (!matched || matched.id === opts?.corruptBookId) {
            return null;
          }
          return {
            title: matched.title,
            author: matched.author,
            isbn,
            coverUrl: '',
            publishedDate: '2020',
            series: 'Culture #1',
            sources: ['Hardcover'],
          };
        },
      );
      vi.spyOn(catalogOrchestrator, 'searchByQuery').mockResolvedValue({
        books: [],
        skippedProviders: [],
        respondedProviders: [],
      });
      vi.spyOn(geminiModule, 'extractBookSeriesBatch').mockImplementation(
        async items => {
          const out: Record<string, string> = {};
          for (const item of items) {
            out[item.id] =
              item.id === opts?.corruptBookId
                ? 'x'.repeat(5_000)
                : 'Culture #1';
          }
          return out;
        },
      );
    },
  },
  {
    kind: 'genre',
    expectedMaxBatchSize: 15,
    create: () => new GenreMetadataProvider(),
    stubUpstreamForBatch: (books, opts) => {
      vi.spyOn(geminiModule, 'classifyBooks').mockResolvedValue(
        books.map(b => ({
          id: b.id,
          primaryGenre:
            b.id === opts?.corruptBookId ? 'x'.repeat(500) : 'Literary Fiction',
          subgenres: ['Classics'],
          isCustomPrimary: false,
          confidence: 0.91,
        })),
      );
    },
  },
  {
    kind: 'temporal',
    expectedMaxBatchSize: 15,
    create: () => new TemporalMetadataProvider(),
    stubUpstreamForBatch: (books, opts) => {
      vi.spyOn(
        geminiModule,
        'extractBookTemporalMetadataBatch',
      ).mockResolvedValue({
        enrichment: books.map(b => ({
          id: b.id,
          isNonHistorical: false,
          startYear: 1920,
          endYear: 1929,
          eraName:
            b.id === opts?.corruptBookId
              ? 'x'.repeat(500)
              : 'Interwar & Jazz Age',
          rationale: 'Set in 1920s Paris.',
        })),
      });
    },
  },
  {
    kind: 'geo',
    expectedMaxBatchSize: 10,
    create: () => new GeoMetadataProvider(),
    stubUpstreamForBatch: (books, opts) => {
      vi.spyOn(geminiModule, 'extractBookGeoMetadataBatch').mockResolvedValue({
        enrichment: books.map(b => ({
          id: b.id,
          isNonEarth: false,
          countries: [
            {
              countryCode: b.id === opts?.corruptBookId ? 'INVALID_CODE' : 'FR',
              name: 'France',
              macroRegion: 'Europe',
              coordinates: {lat: 48.8566, lng: 2.3522},
              rationale: 'Primary story setting.',
              sublocations: [
                {
                  name: 'Paris',
                  adminLevel: 'city' as const,
                  coordinates: {lat: 48.8566, lng: 2.3522},
                },
              ],
            },
          ],
        })),
      });
    },
  },
  {
    kind: 'embedding',
    expectedMaxBatchSize: 25,
    create: () => new EmbeddingMetadataProvider(),
    stubUpstreamForBatch: (books, opts) => {
      vi.spyOn(geminiModule, 'generateBookEmbeddings').mockResolvedValue(
        books.map(b =>
          b.id === opts?.corruptBookId ? [Number.NaN] : [0.12, -0.34, 0.56],
        ),
      );
    },
  },
];

describe('Suite 2b — Parametric 8-Provider Contract, Schema & Signal Synthesis Matrix', () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    vi.restoreAllMocks();
    resetAllUpstreamThrottlersForTesting();
    process.env.GEMINI_API_KEY = 'test-gemini-key';
  });

  afterEach(() => {
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }
  });

  describe.each(PROVIDER_MATRIX)(
    'Provider contract: $kind (maxBatchSize=$expectedMaxBatchSize)',
    entry => {
      it('enforces 0-book no-op, exact maxBatchSize acceptance, maxBatchSize + 1 BatchSizeExceededError, schema compliance, round-trip satisfaction, and AbortSignal hygiene', async () => {
        const provider = entry.create();
        expect(provider.kind).toBe(entry.kind);
        expect(provider.maxBatchSize).toBe(entry.expectedMaxBatchSize);
        expect(provider.throttlers.length).toBeGreaterThan(0);

        // 1. Empty batch -> empty Map
        const emptyMap = await provider.enrichBatch([]);
        expect(emptyMap.size).toBe(0);

        // 2. maxBatchSize + 1 -> synchronous BatchSizeExceededError
        const overBatch = buildSampleBooks(provider.maxBatchSize + 1);
        await expect(provider.enrichBatch(overBatch)).rejects.toBeInstanceOf(
          BatchSizeExceededError,
        );

        // 3. Pre-aborted signal -> AbortError
        const preAbort = new AbortController();
        preAbort.abort();
        await expect(
          provider.enrichBatch(buildSampleBooks(1), {signal: preAbort.signal}),
        ).rejects.toMatchObject({name: 'AbortError'});

        // 4. Exact maxBatchSize with 1 corrupted book -> quarantines ONLY the corrupted book
        const maxBooks = buildSampleBooks(provider.maxBatchSize);
        const corruptId = maxBooks[1].id;
        entry.stubUpstreamForBatch(maxBooks, {corruptBookId: corruptId});

        const outcomes = await provider.enrichBatch(maxBooks);
        expect(outcomes.size).toBe(provider.maxBatchSize);
        expect(outcomes.get(corruptId)?.status).toBe('failed');

        const validBook = maxBooks[0];
        const validOutcome = outcomes.get(validBook.id)!;
        expect(validOutcome.status).toBe('enriched');
        if (validOutcome.status !== 'enriched') {
          return;
        }

        // 5. Round-trip satisfaction invariant
        expect(provider.isSatisfied(validBook)).toBe(false);
        const updatedBook = provider.applyToBook(validBook, validOutcome);
        expect(provider.isSatisfied(updatedBook)).toBe(true);

        // 6. Strict Firestore StoredBookDoc / StoredBookDetailsDoc partial schema compliance
        const patch = provider.toPersistencePatch({
          book: validBook,
          value: validOutcome.value,
          existingStatus: {},
          existingDetailsMeta: {},
          nowIso: '2026-12-27T00:00:00.000Z',
        });

        const cleanBookPatch = stripSentinels(patch.bookUpdate);
        const bookParse = storedBookDocSchema
          .partial()
          .safeParse(cleanBookPatch);
        expect(bookParse.success).toBe(true);

        if (patch.detailsUpdate) {
          const cleanDetailsPatch = stripSentinels(patch.detailsUpdate);
          const detailsParse = storedBookDetailsDocSchema
            .partial()
            .safeParse(cleanDetailsPatch);
          expect(detailsParse.success).toBe(true);
        }
      });
    },
  );

  it('synthesizes Stage 0 synopsis + Stage 1 series, genres, BCE/CE eras, and hierarchical countries/cities in EmbeddingMetadataProvider.buildEmbeddingText', () => {
    const provider = new EmbeddingMetadataProvider();
    const enrichedBook: EnrichableBook = {
      id: 'b-rich',
      title: 'The Song of Achilles',
      author: 'Madeline Miller',
      series: 'Greek Myth Retellings #1',
      primaryGenre: 'Historical Fiction',
      subgenres: ['Mythology', 'Literary Fiction'],
      temporalMetadata: {
        isNonHistorical: false,
        startYear: -1250,
        endYear: -1180,
        eraName: 'Late Bronze Age & Trojan War',
      },
      geoMetadata: {
        isNonEarth: false,
        countries: [
          {
            countryCode: 'GR',
            name: 'Greece',
            macroRegion: 'Europe',
            coordinates: {lat: 39.0, lng: 22.0},
            sublocations: [
              {
                name: 'Phthia',
                adminLevel: 'region',
                coordinates: {lat: 38.9, lng: 22.4},
              },
            ],
          },
          {
            countryCode: 'TR',
            name: 'Turkey',
            macroRegion: 'Middle East & North Africa',
            coordinates: {lat: 39.9, lng: 26.2},
            sublocations: [
              {
                name: 'Troy',
                adminLevel: 'city',
                coordinates: {lat: 39.957, lng: 26.239},
              },
            ],
          },
        ],
      },
      synopsis:
        'Patroclus and Achilles grow from boyhood companions to heroes at the siege of Troy.',
    };

    const text = provider.buildEmbeddingText(enrichedBook);
    expect(text).toContain('The Song of Achilles');
    expect(text).toContain('by Madeline Miller');
    expect(text).toContain('Series: Greek Myth Retellings #1');
    expect(text).toContain('[Historical Fiction: Mythology, Literary Fiction]');
    expect(text).toContain(
      'Era: Late Bronze Age & Trojan War (1250 BCE–1180 BCE)',
    );
    expect(text).toContain('Settings: Greece (Phthia); Turkey (Troy)');
    expect(text).toContain(
      'Patroclus and Achilles grow from boyhood companions to heroes at the siege of Troy.',
    );
  });

  it('deduplicates author lookups within AuthorBioMetadataProvider so 15 books by 2 authors make strictly 2 Wikipedia requests', async () => {
    const wikiSpy = vi
      .spyOn(wikipediaProvider, 'fetchAuthorBio')
      .mockImplementation(
        async author =>
          `${author} is an internationally recognized speculative fiction writer whose novels won multiple Hugo and Nebula awards.`,
      );
    const aiSpy = vi.spyOn(geminiModule, 'generateAuthorBiosBatch');

    const books: EnrichableBook[] = Array.from({length: 15}, (_, idx) => ({
      id: `b-${idx + 1}`,
      title: `Novel ${idx + 1}`,
      author: idx % 2 === 0 ? 'Ursula K. Le Guin' : 'Octavia E. Butler',
    }));

    const provider = new AuthorBioMetadataProvider();
    const outcomes = await provider.enrichBatch(books);

    expect(wikiSpy).toHaveBeenCalledTimes(2);
    expect(aiSpy).not.toHaveBeenCalled();
    expect(outcomes.size).toBe(15);
    for (const book of books) {
      const outcome = outcomes.get(book.id);
      expect(outcome?.status).toBe('enriched');
    }
  });

  describe('enrichmentWriteBuilder', () => {
    let fake: FakeFirestore;
    let db: FirebaseFirestore.Firestore;

    beforeEach(() => {
      const created = createFakeFirestore();
      fake = created.fake;
      db = created.db;
      fake.seedDoc('libraries/lib-1/books/book-1', {
        id: 'book-1',
        title: 'Dune',
        author: 'Frank Herbert',
      });
      fake.seedDoc('libraries/lib-1/books/book-2', {
        id: 'book-2',
        title: 'Standalone Essay',
        author: 'Author Two',
      });
    });

    it('validates non-empty metadata values and commits collector writes cleanly to FakeFirestore', async () => {
      expect(isNonEmptyMetadataValue('hello')).toBe(true);
      expect(isNonEmptyMetadataValue('   ')).toBe(false);
      expect(isNonEmptyMetadataValue([])).toBe(false);
      expect(isNonEmptyMetadataValue([1])).toBe(true);
      expect(isNonEmptyMetadataValue(null)).toBe(false);

      const libRef = db.collection('libraries').doc('lib-1');
      const seriesProvider = new SeriesMetadataProvider();
      const collector = createEnrichmentWriteCollector({
        libraryId: 'lib-1',
        provider: seriesProvider,
        allowAiFallback: false,
        booksCollection: libRef.collection('books'),
        detailsCollection: libRef.collection('bookDetails'),
        nowIso: '2026-12-27T00:00:00.000Z',
      });

      collector.commitResolvedBook({
        bookData: {id: 'book-1', title: 'Dune', author: 'Frank Herbert'},
        rawDoc: {id: 'book-1', title: 'Dune', author: 'Frank Herbert'},
        value: 'Dune Chronicles #1',
        winningProvider: 'Hardcover',
      });
      collector.commitNotApplicableBook({
        bookData: {
          id: 'book-2',
          title: 'Standalone Essay',
          author: 'Author Two',
        },
        rawDoc: {
          id: 'book-2',
          title: 'Standalone Essay',
          author: 'Author Two',
        },
      });

      await commitPendingEnrichmentWrites(db, collector.pendingWrites);

      expect(fake.inspectDoc('libraries/lib-1/books/book-1')?.series).toBe(
        'Dune Chronicles #1',
      );
      expect(
        fake.inspectDoc('libraries/lib-1/books/book-2')?.enrichmentStatus,
      ).toEqual({series: 'unsupported'});
    });
  });
});
