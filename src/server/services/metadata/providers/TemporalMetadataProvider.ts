import type {z} from 'zod';
import {
  bookTemporalMetadataSchema,
  type BookTemporalMetadata,
} from '../../../../schemas/book';
import {
  type EnrichableBook,
  MetadataKey,
  type MetadataPersistenceContext,
  type MetadataPersistencePatch,
  type ProviderBookOutcome,
} from '../../../../types';
import {
  extractBookTemporalMetadataBatch,
  type TemporalBookResult,
} from '../../gemini';
import {geminiDecisionLimiter} from '../../scheduler';
import {
  AbstractEnrichmentProvider,
  type EnrichmentProviderContext,
} from '../abstractEnrichmentProvider';

const temporalOutputSchema: z.ZodType<BookTemporalMetadata> =
  bookTemporalMetadataSchema;

function extractSynopsisText(book: EnrichableBook): string | undefined {
  return typeof book.synopsis === 'string' && book.synopsis.trim().length > 0
    ? book.synopsis.trim()
    : undefined;
}

function toTemporalMetadataRecord(
  item: TemporalBookResult,
  syncedAt: string,
): BookTemporalMetadata {
  return {
    isNonHistorical: item.isNonHistorical,
    ...(item.startYear !== undefined ? {startYear: item.startYear} : {}),
    ...(item.endYear !== undefined ? {endYear: item.endYear} : {}),
    ...(item.eraName ? {eraName: item.eraName} : {}),
    ...(item.rationale ? {rationale: item.rationale} : {}),
    lastSyncedAt: syncedAt,
  };
}

export class TemporalMetadataProvider extends AbstractEnrichmentProvider<BookTemporalMetadata> {
  readonly kind = 'temporal' as const;
  readonly metadataKey = MetadataKey.TEMPORAL;
  readonly label = 'Gemini Decisions';
  readonly maxBatchSize = 15;
  readonly requiresAiPlan = true;
  readonly outputSchema = temporalOutputSchema;
  readonly throttlers = [geminiDecisionLimiter];

  isSatisfied(book: EnrichableBook): boolean {
    const status = book.enrichmentStatus?.temporal;
    return Boolean(
      (book.temporalMetadata &&
        (book.temporalMetadata.isNonHistorical ||
          book.temporalMetadata.startYear !== undefined ||
          book.temporalMetadata.eraName ||
          book.temporalMetadata.rationale)) ||
      status === 'completed' ||
      status === 'unsupported',
    );
  }

  applyToBook(
    book: EnrichableBook,
    outcome: ProviderBookOutcome<BookTemporalMetadata>,
  ): EnrichableBook {
    if (outcome.status === 'enriched') {
      return {
        ...book,
        temporalMetadata: outcome.value,
        enrichmentStatus: {
          ...(book.enrichmentStatus ?? {}),
          temporal: outcome.value.isNonHistorical ? 'unsupported' : 'completed',
        },
      };
    }
    if (outcome.status === 'not_applicable') {
      return {
        ...book,
        ...(outcome.value ? {temporalMetadata: outcome.value} : {}),
        enrichmentStatus: {
          ...(book.enrichmentStatus ?? {}),
          temporal: 'unsupported',
        },
      };
    }
    return book;
  }

  protected async executeBatch(
    books: readonly EnrichableBook[],
    context: EnrichmentProviderContext,
  ): Promise<Map<string, ProviderBookOutcome<BookTemporalMetadata>>> {
    const outcomes = new Map<
      string,
      ProviderBookOutcome<BookTemporalMetadata>
    >();
    if (!this.canUseAi(context)) {
      for (const book of books) {
        outcomes.set(book.id, {
          status: 'unresolved',
          reason: 'ai_plan_required',
        });
      }
      return outcomes;
    }

    const temporalResult = await extractBookTemporalMetadataBatch(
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
      (temporalResult?.enrichment ?? []).map(item => [item.id, item]),
    );

    for (const book of books) {
      const item = byId.get(book.id);
      if (!item) {
        outcomes.set(book.id, {
          status: 'unresolved',
          reason: 'no_temporal_decision',
        });
        continue;
      }
      const metadata = toTemporalMetadataRecord(item, syncedAt);
      if (metadata.isNonHistorical) {
        outcomes.set(book.id, {
          status: 'not_applicable',
          value: metadata,
          source: 'gemini_decisions',
          reason: 'non_historical',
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
  }: MetadataPersistenceContext<BookTemporalMetadata>): MetadataPersistencePatch {
    const resolvedStatus = value.isNonHistorical ? 'unsupported' : 'completed';
    return {
      bookUpdate: {
        temporalMetadata: value,
        enrichmentStatus: {
          ...existingStatus,
          temporal: resolvedStatus,
        },
      },
      resultPreview: {
        id: book.id,
        temporalMetadata: value,
      },
    };
  }
}
