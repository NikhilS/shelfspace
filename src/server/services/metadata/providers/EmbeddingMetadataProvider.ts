import {FieldValue} from 'firebase-admin/firestore';
import {z} from 'zod';
import {
  type EnrichableBook,
  MetadataKey,
  type MetadataPersistenceContext,
  type MetadataPersistencePatch,
  type ProviderBookOutcome,
} from '../../../../types';
import {generateBookEmbeddings} from '../../gemini';
import {geminiEmbeddingLimiter} from '../../scheduler';
import {
  AbstractEnrichmentProvider,
  type EnrichmentProviderContext,
} from '../abstractEnrichmentProvider';

const embeddingOutputSchema: z.ZodType<number[]> = z
  .array(z.number().finite())
  .min(1)
  .max(4096);

function formatHistoricalYearLabel(year: number): string {
  if (year < 0) {
    return `${Math.abs(year)} BCE`;
  }
  return `${year} CE`;
}

export class EmbeddingMetadataProvider extends AbstractEnrichmentProvider<
  number[]
> {
  readonly kind = 'embedding' as const;
  readonly metadataKey = MetadataKey.EMBEDDING;
  readonly label = 'Gemini Embeddings';
  readonly maxBatchSize = 25;
  readonly requiresAiPlan = true;
  readonly outputSchema = embeddingOutputSchema;
  readonly throttlers = [geminiEmbeddingLimiter];

  isSatisfied(book: EnrichableBook): boolean {
    const status = book.enrichmentStatus?.embedding;
    return Boolean(
      (Array.isArray(book.embedding) && book.embedding.length > 0) ||
      book.bookDetailsMetadata?.hasEmbedding ||
      status === 'completed' ||
      status === 'unsupported',
    );
  }

  applyToBook(
    book: EnrichableBook,
    outcome: ProviderBookOutcome<number[]>,
  ): EnrichableBook {
    if (outcome.status === 'enriched') {
      return {
        ...book,
        embedding: outcome.value,
        bookDetailsMetadata: {
          ...(book.bookDetailsMetadata ?? {}),
          hasEmbedding: true,
        },
        enrichmentStatus: {
          ...(book.enrichmentStatus ?? {}),
          embedding: 'completed',
        },
      };
    }
    if (outcome.status === 'not_applicable') {
      return {
        ...book,
        enrichmentStatus: {
          ...(book.enrichmentStatus ?? {}),
          embedding: 'unsupported',
        },
      };
    }
    return book;
  }

  /**
   * Synthesizes all Stage 0 and Stage 1 metadata signals (Title, Author, Series,
   * Genres, Historical Era/Years, Geographic Countries/Sublocations, and Synopsis)
   * into a rich semantic document for `gemini-embedding-2-preview`.
   */
  buildEmbeddingText(book: EnrichableBook): string {
    const parts: string[] = [book.title];
    if (book.author && book.author.trim()) {
      parts.push(`by ${book.author.trim()}`);
    }
    if (book.series && book.series.trim()) {
      parts.push(`Series: ${book.series.trim()}`);
    }
    if (book.primaryGenre && book.primaryGenre.trim()) {
      const genreStr =
        book.subgenres && book.subgenres.length > 0
          ? `${book.primaryGenre.trim()}: ${book.subgenres.join(', ')}`
          : book.primaryGenre.trim();
      parts.push(`[${genreStr}]`);
    }
    if (book.temporalMetadata && !book.temporalMetadata.isNonHistorical) {
      const era = book.temporalMetadata.eraName?.trim();
      const start = book.temporalMetadata.startYear;
      const end = book.temporalMetadata.endYear;
      const yearSpan =
        typeof start === 'number' && typeof end === 'number'
          ? start === end
            ? formatHistoricalYearLabel(start)
            : `${formatHistoricalYearLabel(start)}–${formatHistoricalYearLabel(end)}`
          : typeof start === 'number'
            ? formatHistoricalYearLabel(start)
            : undefined;
      if (era && yearSpan) {
        parts.push(`Era: ${era} (${yearSpan})`);
      } else if (era) {
        parts.push(`Era: ${era}`);
      } else if (yearSpan) {
        parts.push(`Period: ${yearSpan}`);
      }
    }
    if (
      book.geoMetadata &&
      !book.geoMetadata.isNonEarth &&
      Array.isArray(book.geoMetadata.countries) &&
      book.geoMetadata.countries.length > 0
    ) {
      const formattedCountries = book.geoMetadata.countries.map(c => {
        const subs = (c.sublocations ?? [])
          .map(s => s.name.trim())
          .filter(Boolean);
        return subs.length > 0 ? `${c.name} (${subs.join(', ')})` : c.name;
      });
      parts.push(`Settings: ${formattedCountries.join('; ')}`);
    }
    if (typeof book.synopsis === 'string' && book.synopsis.trim()) {
      parts.push(book.synopsis.trim());
    }
    return parts.join(' - ');
  }

  protected async executeBatch(
    books: readonly EnrichableBook[],
    context: EnrichmentProviderContext,
  ): Promise<Map<string, ProviderBookOutcome<number[]>>> {
    const outcomes = new Map<string, ProviderBookOutcome<number[]>>();
    if (!this.canUseAi(context)) {
      for (const book of books) {
        outcomes.set(book.id, {
          status: 'unresolved',
          reason: 'ai_plan_required',
        });
      }
      return outcomes;
    }

    const texts = books.map(b => this.buildEmbeddingText(b));
    const embeddings = await generateBookEmbeddings(texts, undefined, {
      priority: context.priority ?? 'BATCH',
      tenantKey: context.tenantKey,
      signal: context.signal,
    });

    books.forEach((book, idx) => {
      const vec = Array.isArray(embeddings) ? embeddings[idx] : undefined;
      if (Array.isArray(vec) && vec.length > 0) {
        outcomes.set(book.id, {
          status: 'enriched',
          value: vec,
          source: 'gemini_embedding',
        });
      } else {
        outcomes.set(book.id, {
          status: 'unresolved',
          reason: 'empty_embedding_vector',
        });
      }
    });

    return outcomes;
  }

  toPersistencePatch({
    book,
    value,
    existingStatus,
    existingDetailsMeta,
  }: MetadataPersistenceContext<number[]>): MetadataPersistencePatch {
    const nextDetailsMeta = {
      ...existingDetailsMeta,
      hasEmbedding: true,
    };
    return {
      bookUpdate: {
        bookDetailsMetadata: nextDetailsMeta,
        enrichmentStatus: {
          ...existingStatus,
          embedding: 'completed',
        },
      },
      detailsUpdate: {
        embedding: value,
        updatedAt: FieldValue.serverTimestamp(),
      },
      resultPreview: {
        id: book.id,
        bookDetailsMetadata: nextDetailsMeta,
      },
    };
  }
}
