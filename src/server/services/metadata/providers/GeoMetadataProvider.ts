import {type z} from 'zod';
import {GEO_CONFIDENCE_THRESHOLD} from '../../../../constants/enrichment';
import {
  bookGeoMetadataSchema,
  type BookGeoMetadata,
} from '../../../../schemas/book';
import {
  type EnrichmentStageContext,
  type CoreBookData,
  type EnrichmentPipelineStage,
  type MetadataBulkFetchOptions,
  MetadataKey,
  type MetadataPersistenceContext,
  type MetadataPersistencePatch,
  type MetadataPlugin,
  type StageBookOutcome,
} from '../../../../types';
import {
  type BatchExtractedGeoBookResult,
  extractBookGeoMetadataBatch,
} from '../../gemini';
import {hydrateCatalogForResidualBooks} from '../bonusCatalogPatcher';
import {runPluginStagesToRecord} from '../stageRunner';

const geoPluginOutputSchema: z.ZodType<BookGeoMetadata | null> =
  bookGeoMetadataSchema.nullable();

function extractExistingSynopsis(book?: CoreBookData): string | undefined {
  if (!book) {
    return undefined;
  }
  const raw = book.synopsis;
  return typeof raw === 'string' && raw.trim().length > 0
    ? raw.trim()
    : undefined;
}

const EFFECTIVE_GEO_CONFIDENCE_THRESHOLD = GEO_CONFIDENCE_THRESHOLD;

export class GeoMetadataProvider implements MetadataPlugin<BookGeoMetadata | null> {
  readonly statusKey = 'geo' as const;
  readonly needsSynopsis = true;
  readonly supportsHybridAiFallback = false;
  readonly outputSchema = geoPluginOutputSchema;

  readonly stages: ReadonlyArray<
    EnrichmentPipelineStage<BookGeoMetadata | null>
  > = [
    {
      id: 'geo-decision',
      tier: 'decision',
      execute: async ({
        books,
        options,
      }: EnrichmentStageContext<BookGeoMetadata | null>): Promise<
        Map<string, StageBookOutcome<BookGeoMetadata | null>>
      > => {
        const outcomes = new Map<
          string,
          StageBookOutcome<BookGeoMetadata | null>
        >();
        if (
          books.length === 0 ||
          options?.signal?.aborted ||
          options?.allowAiFallback === false
        ) {
          return outcomes;
        }

        const bookById = new Map(books.map(b => [b.id, b]));
        const batchedBooks = books.map(b => ({
          id: b.id,
          title: b.title,
          author: b.author,
          synopsis: extractExistingSynopsis(b),
        }));

        const evaluated = await this.evaluateGeoBatchInChunks(
          batchedBooks,
          options,
        );
        const confidenceThreshold = EFFECTIVE_GEO_CONFIDENCE_THRESHOLD;

        for (const [bookId, entry] of evaluated.entries()) {
          const sourceBook = bookById.get(bookId);
          const hasSavedSynopsis = Boolean(extractExistingSynopsis(sourceBook));
          const isLowConfidence =
            typeof entry.confidence === 'number' &&
            entry.confidence < confidenceThreshold;

          if (!hasSavedSynopsis && isLowConfidence) {
            outcomes.set(bookId, {
              status: 'escalate',
              fallbackValue: entry.metadata,
            });
          } else {
            outcomes.set(bookId, {
              status: 'resolved',
              value: entry.metadata,
              winningProvider: 'gemini_decisions',
            });
          }
        }

        return outcomes;
      },
    },
    {
      id: 'geo-catalog-repass',
      tier: 'catalog',
      execute: async ({
        books,
        options,
        priorEscalations,
      }: EnrichmentStageContext<BookGeoMetadata | null>): Promise<
        Map<string, StageBookOutcome<BookGeoMetadata | null>>
      > => {
        const outcomes = new Map<
          string,
          StageBookOutcome<BookGeoMetadata | null>
        >();
        if (
          books.length === 0 ||
          options?.signal?.aborted ||
          options?.allowAiFallback === false
        ) {
          return outcomes;
        }

        const catalogMap = await hydrateCatalogForResidualBooks(books, {
          signal: options?.signal,
          verifyCovers: false,
          preferField: 'synopsis',
        });

        if (options?.signal?.aborted) {
          return outcomes;
        }

        const booksForRepass: Array<{
          id: string;
          title: string;
          author: string;
          synopsis: string;
        }> = [];

        for (const book of books) {
          const catalogHit = catalogMap.get(book.id);
          const hydratedSynopsis = catalogHit?.details?.synopsis?.trim();
          const priorFallback = priorEscalations?.get(book.id)?.fallbackValue;

          if (hydratedSynopsis && hydratedSynopsis.length > 0) {
            booksForRepass.push({
              id: book.id,
              title: book.title,
              author: book.author,
              synopsis: hydratedSynopsis,
            });
          } else if (priorFallback !== undefined) {
            outcomes.set(book.id, {
              status: 'resolved',
              value: priorFallback,
              winningProvider: 'gemini_decisions',
              ...(catalogHit?.bonusCatalog
                ? {bonusCatalog: catalogHit.bonusCatalog}
                : {}),
            });
          }
        }

        if (booksForRepass.length > 0 && !options?.signal?.aborted) {
          const repassed = await this.evaluateGeoBatchInChunks(
            booksForRepass,
            options,
          );
          for (const b of booksForRepass) {
            const refreshed = repassed.get(b.id);
            const catalogHit = catalogMap.get(b.id);
            const priorFallback = priorEscalations?.get(b.id)?.fallbackValue;
            if (refreshed) {
              outcomes.set(b.id, {
                status: 'resolved',
                value: refreshed.metadata,
                winningProvider: 'gemini_decisions',
                ...(catalogHit?.bonusCatalog
                  ? {bonusCatalog: catalogHit.bonusCatalog}
                  : {}),
              });
            } else if (priorFallback !== undefined) {
              outcomes.set(b.id, {
                status: 'resolved',
                value: priorFallback,
                winningProvider: 'gemini_decisions',
                ...(catalogHit?.bonusCatalog
                  ? {bonusCatalog: catalogHit.bonusCatalog}
                  : {}),
              });
            }
          }
        }

        return outcomes;
      },
    },
  ];

  getKey(): MetadataKey {
    return MetadataKey.GEO;
  }

  private async evaluateGeoBatchInChunks(
    batchedBooks: Array<{
      id: string;
      title: string;
      author: string;
      synopsis?: string;
    }>,
    options?: MetadataBulkFetchOptions,
  ): Promise<Map<string, {metadata: BookGeoMetadata; confidence?: number}>> {
    const CHUNK_SIZE = 10;
    const evaluated = new Map<
      string,
      {metadata: BookGeoMetadata; confidence?: number}
    >();
    const chunks: Array<typeof batchedBooks> = [];

    for (let i = 0; i < batchedBooks.length; i += CHUNK_SIZE) {
      chunks.push(batchedBooks.slice(i, i + CHUNK_SIZE));
    }

    await Promise.all(
      chunks.map(async chunk => {
        if (options?.signal?.aborted) {
          return;
        }
        const geoResult = await extractBookGeoMetadataBatch(chunk, {
          priority: 'BATCH',
          signal: options?.signal,
          includeConfidence: true,
        });

        if (geoResult && geoResult.enrichment) {
          const syncedAt = new Date().toISOString();
          for (const item of geoResult.enrichment) {
            if (options?.signal?.aborted || !item.id) {
              continue;
            }
            const metadata = this.buildGeoMetadata(item, syncedAt);
            evaluated.set(item.id, {
              metadata,
              confidence: item.confidence,
            });
          }
        }
      }),
    );

    return evaluated;
  }

  private buildGeoMetadata(
    item: BatchExtractedGeoBookResult,
    lastSyncedAt: string,
  ): BookGeoMetadata {
    if (
      item.isNonEarth ||
      !Array.isArray(item.countries) ||
      item.countries.length === 0
    ) {
      return {
        isNonEarth: true,
        countries: [],
        lastSyncedAt,
      };
    }

    return {
      isNonEarth: false,
      countries: item.countries.slice(0, 15).map(country => ({
        countryCode: country.countryCode,
        name: country.name,
        macroRegion: country.macroRegion,
        coordinates: {
          lat: country.coordinates.lat,
          lng: country.coordinates.lng,
        },
        ...(country.rationale ? {rationale: country.rationale} : {}),
        sublocations: (country.sublocations || []).slice(0, 12).map(sub => ({
          name: sub.name,
          adminLevel: sub.adminLevel,
          coordinates: {
            lat: sub.coordinates.lat,
            lng: sub.coordinates.lng,
          },
          ...(sub.rationale ? {rationale: sub.rationale} : {}),
        })),
      })),
      lastSyncedAt,
    };
  }

  async fetch(
    book: CoreBookData,
    options?: MetadataBulkFetchOptions,
  ): Promise<BookGeoMetadata | null> {
    const batchResult = await this.bulkFetch([book], options);
    return batchResult[book.id] || null;
  }

  async bulkFetch(
    books: CoreBookData[],
    options?: MetadataBulkFetchOptions,
  ): Promise<Record<string, BookGeoMetadata | null>> {
    return runPluginStagesToRecord(this.stages, books, options);
  }

  toPersistencePatch({
    book,
    value,
    existingStatus,
  }: MetadataPersistenceContext<BookGeoMetadata | null>): MetadataPersistencePatch {
    const resolvedStatus = value?.isNonEarth ? 'unsupported' : 'completed';
    return {
      bookUpdate: {
        geoMetadata: value,
        enrichmentStatus: {
          ...existingStatus,
          geo: resolvedStatus,
        },
      },
      resultPreview: {
        id: book.id,
        geoMetadata: value,
      },
    };
  }

  shouldFetchOnCreate(): boolean {
    return false;
  }

  isAvailable(): boolean {
    return Boolean(process.env.GEMINI_API_KEY);
  }
}
