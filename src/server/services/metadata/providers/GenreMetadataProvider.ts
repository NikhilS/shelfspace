import {z} from 'zod';
import {
  type BookGenreData,
  type EnrichableBook,
  MetadataKey,
  type MetadataPersistenceContext,
  type MetadataPersistencePatch,
  type ProviderBookOutcome,
} from '../../../../types';
import {classifyBooks} from '../../gemini';
import {geminiDecisionLimiter} from '../../scheduler';
import {
  AbstractEnrichmentProvider,
  type EnrichmentProviderContext,
} from '../abstractEnrichmentProvider';

const genreOutputSchema: z.ZodType<BookGenreData> = z.object({
  primaryGenre: z.string().trim().min(1).max(200),
  subgenres: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  isCustomPrimary: z.boolean().optional(),
});

function extractSynopsisText(book: EnrichableBook): string | undefined {
  return typeof book.synopsis === 'string' && book.synopsis.trim().length > 0
    ? book.synopsis.trim()
    : undefined;
}

export class GenreMetadataProvider extends AbstractEnrichmentProvider<BookGenreData> {
  readonly kind = 'genre' as const;
  readonly metadataKey = MetadataKey.GENRE;
  readonly label = 'Gemini Decisions';
  readonly maxBatchSize = 15;
  readonly requiresAiPlan = true;
  readonly outputSchema = genreOutputSchema;
  readonly throttlers = [geminiDecisionLimiter];

  isSatisfied(book: EnrichableBook): boolean {
    const status = book.enrichmentStatus?.genre;
    return Boolean(
      (typeof book.primaryGenre === 'string' &&
        book.primaryGenre.trim().length > 0) ||
      status === 'completed' ||
      status === 'unsupported',
    );
  }

  applyToBook(
    book: EnrichableBook,
    outcome: ProviderBookOutcome<BookGenreData>,
  ): EnrichableBook {
    if (outcome.status === 'enriched') {
      return {
        ...book,
        primaryGenre: outcome.value.primaryGenre,
        subgenres: outcome.value.subgenres ?? [],
        isCustomPrimary: Boolean(outcome.value.isCustomPrimary),
        enrichmentStatus: {
          ...(book.enrichmentStatus ?? {}),
          genre: 'completed',
        },
      };
    }
    if (outcome.status === 'not_applicable') {
      return {
        ...book,
        enrichmentStatus: {
          ...(book.enrichmentStatus ?? {}),
          genre: 'unsupported',
        },
      };
    }
    return book;
  }

  protected async executeBatch(
    books: readonly EnrichableBook[],
    context: EnrichmentProviderContext,
  ): Promise<Map<string, ProviderBookOutcome<BookGenreData>>> {
    const outcomes = new Map<string, ProviderBookOutcome<BookGenreData>>();
    if (!this.canUseAi(context)) {
      for (const book of books) {
        outcomes.set(book.id, {
          status: 'unresolved',
          reason: 'ai_plan_required',
        });
      }
      return outcomes;
    }

    const classified = await classifyBooks(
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
        customGenres: context.customGenres,
        includeConfidence: true,
      },
    );

    const byId = new Map(
      (Array.isArray(classified) ? classified : []).map(item => [
        item.id,
        item,
      ]),
    );

    for (const book of books) {
      const item = byId.get(book.id);
      if (item && typeof item.primaryGenre === 'string') {
        outcomes.set(book.id, {
          status: 'enriched',
          value: {
            primaryGenre: item.primaryGenre,
            subgenres: item.subgenres ?? [],
            isCustomPrimary: Boolean(item.isCustomPrimary),
          },
          source: 'gemini_decisions',
        });
      } else {
        outcomes.set(book.id, {
          status: 'unresolved',
          reason: 'no_genre_classified',
        });
      }
    }

    return outcomes;
  }

  toPersistencePatch({
    book,
    value,
    existingStatus,
  }: MetadataPersistenceContext<BookGenreData>): MetadataPersistencePatch {
    const subgenres = value.subgenres || [];
    const isCustomPrimary = Boolean(value.isCustomPrimary);
    return {
      bookUpdate: {
        primaryGenre: value.primaryGenre,
        subgenres,
        isCustomPrimary,
        enrichmentStatus: {
          ...existingStatus,
          genre: 'completed',
        },
      },
      resultPreview: {
        id: book.id,
        primaryGenre: value.primaryGenre,
        subgenres,
        isCustomPrimary,
      },
    };
  }
}
