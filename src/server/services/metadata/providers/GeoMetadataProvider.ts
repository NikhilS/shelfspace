import type {z} from 'zod';
import {
  bookGeoMetadataSchema,
  type BookGeoMetadata,
} from '../../../../schemas/book';
import {
  type EnrichableBook,
  MetadataKey,
  type MetadataPersistenceContext,
  type MetadataPersistencePatch,
  type ProviderBookOutcome,
} from '../../../../types';
import {
  type BatchExtractedGeoBookResult,
  extractBookGeoMetadataBatch,
} from '../../gemini';
import {geminiDecisionLimiter} from '../../scheduler';
import {
  AbstractEnrichmentProvider,
  type EnrichmentProviderContext,
} from '../abstractEnrichmentProvider';

const geoOutputSchema: z.ZodType<BookGeoMetadata> = bookGeoMetadataSchema;

function extractSynopsisText(book: EnrichableBook): string | undefined {
  return typeof book.synopsis === 'string' && book.synopsis.trim().length > 0
    ? book.synopsis.trim()
    : undefined;
}

function toGeoMetadataRecord(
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

export class GeoMetadataProvider extends AbstractEnrichmentProvider<BookGeoMetadata> {
  readonly kind = 'geo' as const;
  readonly metadataKey = MetadataKey.GEO;
  readonly label = 'Gemini Decisions';
  readonly maxBatchSize = 10;
  readonly requiresAiPlan = true;
  readonly outputSchema = geoOutputSchema;
  readonly throttlers = [geminiDecisionLimiter];

  isSatisfied(book: EnrichableBook): boolean {
    const status = book.enrichmentStatus?.geo;
    return Boolean(
      book.geoMetadata?.isNonEarth ||
      (Array.isArray(book.geoMetadata?.countries) &&
        book.geoMetadata.countries.length > 0) ||
      status === 'completed' ||
      status === 'unsupported',
    );
  }

  applyToBook(
    book: EnrichableBook,
    outcome: ProviderBookOutcome<BookGeoMetadata>,
  ): EnrichableBook {
    if (outcome.status === 'enriched') {
      return {
        ...book,
        geoMetadata: outcome.value,
        enrichmentStatus: {
          ...(book.enrichmentStatus ?? {}),
          geo: outcome.value.isNonEarth ? 'unsupported' : 'completed',
        },
      };
    }
    if (outcome.status === 'not_applicable') {
      return {
        ...book,
        ...(outcome.value ? {geoMetadata: outcome.value} : {}),
        enrichmentStatus: {
          ...(book.enrichmentStatus ?? {}),
          geo: 'unsupported',
        },
      };
    }
    return book;
  }

  protected async executeBatch(
    books: readonly EnrichableBook[],
    context: EnrichmentProviderContext,
  ): Promise<Map<string, ProviderBookOutcome<BookGeoMetadata>>> {
    const outcomes = new Map<string, ProviderBookOutcome<BookGeoMetadata>>();
    if (!this.canUseAi(context)) {
      for (const book of books) {
        outcomes.set(book.id, {
          status: 'unresolved',
          reason: 'ai_plan_required',
        });
      }
      return outcomes;
    }

    const geoResult = await extractBookGeoMetadataBatch(
      books.map(b => ({
        id: b.id,
        title: b.title,
        author: b.author || 'Unknown Author',
        synopsis: extractSynopsisText(b),
      })),
      {
        priority: context.priority ?? 'BATCH',
        tenantKey: context.tenantKey,
        signal: context.signal,
        includeConfidence: true,
      },
    );

    const syncedAt = new Date().toISOString();
    const byId = new Map(
      (geoResult?.enrichment ?? []).map(item => [item.id, item]),
    );

    for (const book of books) {
      const item = byId.get(book.id);
      if (!item) {
        outcomes.set(book.id, {
          status: 'unresolved',
          reason: 'no_geo_decision',
        });
        continue;
      }
      const metadata = toGeoMetadataRecord(item, syncedAt);
      if (metadata.isNonEarth) {
        outcomes.set(book.id, {
          status: 'not_applicable',
          value: metadata,
          source: 'gemini_decisions',
          reason: 'non_earth',
        });
      } else {
        outcomes.set(book.id, {
          status: 'enriched',
          value: metadata,
          source: 'gemini_decisions',
        });
      }
    }

    return outcomes;
  }

  toPersistencePatch({
    book,
    value,
    existingStatus,
  }: MetadataPersistenceContext<BookGeoMetadata>): MetadataPersistencePatch {
    const resolvedStatus = value.isNonEarth ? 'unsupported' : 'completed';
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
}
