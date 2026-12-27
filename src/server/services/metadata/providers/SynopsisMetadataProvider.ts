import {FieldValue} from 'firebase-admin/firestore';
import {z} from 'zod';
import {
  type BonusCatalogFields,
  type EnrichableBook,
  MetadataKey,
  type MetadataPersistenceContext,
  type MetadataPersistencePatch,
  type ProviderBookOutcome,
} from '../../../../types';
import {serverLogger} from '../../../logging/logger';
import {generateBookSynopsesBatch} from '../../gemini';
import {
  CATALOG_WAVE_1_UPSTREAM_IDS,
  geminiLimiter,
  getUpstreamThrottler,
} from '../../scheduler';
import {
  AbstractEnrichmentProvider,
  type EnrichmentProviderContext,
} from '../abstractEnrichmentProvider';
import {hydrateCatalogForResidualBooks} from '../bonusCatalogPatcher';

const synopsisOutputSchema: z.ZodType<string> = z
  .string()
  .trim()
  .min(1)
  .max(50000);

export class SynopsisMetadataProvider extends AbstractEnrichmentProvider<string> {
  readonly kind = 'synopsis' as const;
  readonly metadataKey = MetadataKey.SYNOPSIS;
  readonly label = 'Catalog + Gemini AI';
  readonly maxBatchSize = 10;
  readonly requiresAiPlan = false;
  override readonly supportsHybridAiFallback = true;
  readonly outputSchema = synopsisOutputSchema;
  readonly throttlers = [
    ...CATALOG_WAVE_1_UPSTREAM_IDS.map(id => getUpstreamThrottler(id)),
    geminiLimiter,
  ];
  protected override readonly throttlerGateMode = 'any' as const;

  isSatisfied(book: EnrichableBook): boolean {
    const status = book.enrichmentStatus?.synopsis;
    return Boolean(
      (typeof book.synopsis === 'string' && book.synopsis.trim().length > 0) ||
      book.bookDetailsMetadata?.hasSynopsis ||
      status === 'completed' ||
      status === 'unsupported',
    );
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
      return {
        ...withBonus,
        synopsis: outcome.value,
        bookDetailsMetadata: {
          ...(withBonus.bookDetailsMetadata ?? {}),
          hasSynopsis: true,
        },
        enrichmentStatus: {
          ...(withBonus.enrichmentStatus ?? {}),
          synopsis: 'completed',
        },
      };
    }
    if (outcome.status === 'not_applicable') {
      return {
        ...withBonus,
        enrichmentStatus: {
          ...(withBonus.enrichmentStatus ?? {}),
          synopsis: 'unsupported',
        },
      };
    }
    return withBonus;
  }

  protected async executeBatch(
    books: readonly EnrichableBook[],
    context: EnrichmentProviderContext,
  ): Promise<Map<string, ProviderBookOutcome<string>>> {
    const outcomes = new Map<string, ProviderBookOutcome<string>>();
    const priority = context.priority ?? 'BATCH';

    const catalogMap = await hydrateCatalogForResidualBooks(books, {
      priority,
      tenantKey: context.tenantKey,
      signal: context.signal,
      verifyCovers: false,
      preferField: 'synopsis',
    });

    const residualForAi: EnrichableBook[] = [];
    const bonusByBookId = new Map<string, BonusCatalogFields>();

    for (const book of books) {
      const hit = catalogMap.get(book.id);
      if (hit?.bonusCatalog) {
        bonusByBookId.set(book.id, hit.bonusCatalog);
      }
      const catalogSynopsis = hit?.details?.synopsis;
      if (typeof catalogSynopsis === 'string' && catalogSynopsis.trim()) {
        outcomes.set(book.id, {
          status: 'enriched',
          value: catalogSynopsis.trim(),
          source: hit?.bonusCatalog?.winningProvider || 'Catalog',
          ...(hit?.bonusCatalog ? {bonusCatalog: hit.bonusCatalog} : {}),
        });
      } else if (book.title && book.title.trim()) {
        residualForAi.push(book);
      } else {
        outcomes.set(book.id, {
          status: 'unresolved',
          reason: 'missing_title',
          ...(hit?.bonusCatalog ? {bonusCatalog: hit.bonusCatalog} : {}),
        });
      }
    }

    if (
      residualForAi.length > 0 &&
      !context.signal?.aborted &&
      this.canUseAi(context)
    ) {
      try {
        const aiSynopses = await generateBookSynopsesBatch(
          residualForAi.map(b => ({
            id: b.id,
            title: b.title,
            author: b.author || 'Unknown Author',
          })),
          {
            priority,
            tenantKey: context.tenantKey,
            signal: context.signal,
          },
        );
        for (const book of residualForAi) {
          const bonus = bonusByBookId.get(book.id);
          const syn = aiSynopses?.[book.id];
          if (typeof syn === 'string' && syn.trim()) {
            outcomes.set(book.id, {
              status: 'enriched',
              value: syn.trim(),
              source: 'gemini_generative',
              ...(bonus ? {bonusCatalog: bonus} : {}),
            });
          } else {
            outcomes.set(book.id, {
              status: 'unresolved',
              reason: 'no_synopsis_found',
              ...(bonus ? {bonusCatalog: bonus} : {}),
            });
          }
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          throw err;
        }
        serverLogger.warn(
          {err},
          'SynopsisMetadataProvider Gemini fallback failed:',
        );
        for (const book of residualForAi) {
          const bonus = bonusByBookId.get(book.id);
          if (!outcomes.has(book.id)) {
            outcomes.set(book.id, {
              status: 'unresolved',
              reason: 'ai_fallback_error',
              ...(bonus ? {bonusCatalog: bonus} : {}),
            });
          }
        }
      }
    } else {
      for (const book of residualForAi) {
        const bonus = bonusByBookId.get(book.id);
        outcomes.set(book.id, {
          status: 'unresolved',
          reason: this.canUseAi(context)
            ? 'no_synopsis_found'
            : 'catalog_only_unresolved',
          ...(bonus ? {bonusCatalog: bonus} : {}),
        });
      }
    }

    return outcomes;
  }

  toPersistencePatch({
    book,
    value,
    existingStatus,
    existingDetailsMeta,
  }: MetadataPersistenceContext<string>): MetadataPersistencePatch {
    const nextDetailsMeta = {
      ...existingDetailsMeta,
      hasSynopsis: true,
    };
    return {
      bookUpdate: {
        bookDetailsMetadata: nextDetailsMeta,
        enrichmentStatus: {
          ...existingStatus,
          synopsis: 'completed',
        },
      },
      detailsUpdate: {
        synopsis: value,
        updatedAt: FieldValue.serverTimestamp(),
      },
      resultPreview: {
        id: book.id,
        bookDetailsMetadata: nextDetailsMeta,
      },
    };
  }
}
