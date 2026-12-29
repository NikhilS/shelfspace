import {z} from 'zod';
import {computeBookSearchTokens} from '../../../../lib/catalogNormalization';
import {
  type BonusCatalogFields,
  type EnrichableBook,
  MetadataKey,
  type MetadataPersistenceContext,
  type MetadataPersistencePatch,
  type ProviderBookOutcome,
} from '../../../../types';
import {serverLogger} from '../../../logging/logger';
import {
  extractBookSeriesBatch,
  gateSeriesCandidatesWithDecisions,
} from '../../gemini';
import {
  CATALOG_WAVE_1_UPSTREAM_IDS,
  geminiDecisionLimiter,
  geminiLimiter,
  getUpstreamThrottler,
} from '../../scheduler';
import {
  AbstractEnrichmentProvider,
  type EnrichmentProviderContext,
} from '../abstractEnrichmentProvider';
import {hydrateCatalogForResidualBooks} from '../bonusCatalogPatcher';

const seriesOutputSchema: z.ZodType<string> = z.string().trim().min(1).max(300);

function extractSynopsisText(book: EnrichableBook): string | undefined {
  return typeof book.synopsis === 'string' && book.synopsis.trim().length > 0
    ? book.synopsis.trim()
    : undefined;
}

export class SeriesMetadataProvider extends AbstractEnrichmentProvider<string> {
  readonly kind = 'series' as const;
  readonly metadataKey = MetadataKey.SERIES;
  readonly label = 'Decisions + Catalog + AI';
  readonly maxBatchSize = 15;
  readonly requiresAiPlan = false;
  override readonly supportsHybridAiFallback = true;
  readonly outputSchema = seriesOutputSchema;
  readonly throttlers = [
    geminiDecisionLimiter,
    ...CATALOG_WAVE_1_UPSTREAM_IDS.map(id => getUpstreamThrottler(id)),
    geminiLimiter,
  ];
  protected override readonly throttlerGateMode = 'any' as const;

  isSatisfied(book: EnrichableBook): boolean {
    const status = book.enrichmentStatus?.series;
    return Boolean(
      (typeof book.series === 'string' && book.series.trim().length > 0) ||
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
        series: outcome.value,
        enrichmentStatus: {
          ...(withBonus.enrichmentStatus ?? {}),
          series: 'completed',
        },
      };
    }
    if (outcome.status === 'not_applicable') {
      return {
        ...withBonus,
        enrichmentStatus: {
          ...(withBonus.enrichmentStatus ?? {}),
          series: 'unsupported',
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
    const canUseAi = this.canUseAi(context);

    let candidatesForCatalog: EnrichableBook[] = [...books];

    if (canUseAi) {
      const passedIds = await gateSeriesCandidatesWithDecisions(
        books.map(b => ({
          id: b.id,
          title: b.title,
          author: b.author || 'Unknown Author',
          synopsis: extractSynopsisText(b),
        })),
        {
          priority,
          tenantKey: context.tenantKey,
          signal: context.signal,
        },
      );

      candidatesForCatalog = [];
      for (const book of books) {
        if (passedIds.has(book.id)) {
          candidatesForCatalog.push(book);
        } else {
          outcomes.set(book.id, {
            status: 'not_applicable',
            reason: 'standalone_decision_gate',
          });
        }
      }
    }

    if (candidatesForCatalog.length === 0 || context.signal?.aborted) {
      return outcomes;
    }

    const catalogMap = await hydrateCatalogForResidualBooks(
      candidatesForCatalog,
      {
        priority,
        tenantKey: context.tenantKey,
        signal: context.signal,
        verifyCovers: false,
        preferField: 'series',
      },
    );

    const residualForGenerative: EnrichableBook[] = [];
    const bonusByBookId = new Map<string, BonusCatalogFields>();

    for (const book of candidatesForCatalog) {
      const catalogHit = catalogMap.get(book.id);
      if (catalogHit?.bonusCatalog) {
        bonusByBookId.set(book.id, catalogHit.bonusCatalog);
      }
      const catalogSeries = catalogHit?.details?.series?.trim();
      if (catalogSeries) {
        outcomes.set(book.id, {
          status: 'enriched',
          value: catalogSeries,
          source: catalogHit?.bonusCatalog?.winningProvider || 'Catalog',
          ...(catalogHit?.bonusCatalog
            ? {bonusCatalog: catalogHit.bonusCatalog}
            : {}),
        });
      } else if (canUseAi && book.title && book.title.trim()) {
        const hydratedSynopsis = catalogHit?.details?.synopsis?.trim();
        residualForGenerative.push(
          hydratedSynopsis && !extractSynopsisText(book)
            ? {...book, synopsis: hydratedSynopsis}
            : book,
        );
      } else {
        outcomes.set(book.id, {
          status: 'unresolved',
          reason: canUseAi ? 'missing_title' : 'catalog_only_unresolved',
          ...(catalogHit?.bonusCatalog
            ? {bonusCatalog: catalogHit.bonusCatalog}
            : {}),
        });
      }
    }

    if (
      residualForGenerative.length > 0 &&
      !context.signal?.aborted &&
      canUseAi
    ) {
      try {
        const aiSeriesMap = await extractBookSeriesBatch(
          residualForGenerative.map(b => ({
            id: b.id,
            title: b.title,
            author: b.author || 'Unknown Author',
            synopsis: extractSynopsisText(b),
          })),
          {
            priority,
            tenantKey: context.tenantKey,
            signal: context.signal,
            skipStandaloneGate: true,
          },
        );

        for (const book of residualForGenerative) {
          const bonus = bonusByBookId.get(book.id);
          const seriesVal = aiSeriesMap?.[book.id];
          if (typeof seriesVal === 'string' && seriesVal.trim()) {
            outcomes.set(book.id, {
              status: 'enriched',
              value: seriesVal.trim(),
              source: 'gemini_generative',
              ...(bonus ? {bonusCatalog: bonus} : {}),
            });
          } else {
            outcomes.set(book.id, {
              status: 'not_applicable',
              reason: 'standalone_generative',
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
          'SeriesMetadataProvider Gemini fallback failed:',
        );
        for (const book of residualForGenerative) {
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
    }

    return outcomes;
  }

  toPersistencePatch({
    book,
    value,
    existingStatus,
  }: MetadataPersistenceContext<string>): MetadataPersistencePatch {
    const updatedSearchTokens = computeBookSearchTokens({
      title: book.title,
      author: book.author,
      isbn: book.isbn,
      series: value,
    });
    return {
      bookUpdate: {
        series: value,
        ...(updatedSearchTokens.length > 0
          ? {searchTokens: updatedSearchTokens}
          : {}),
        enrichmentStatus: {
          ...existingStatus,
          series: 'completed',
        },
      },
      resultPreview: {
        id: book.id,
        series: value,
      },
    };
  }
}
