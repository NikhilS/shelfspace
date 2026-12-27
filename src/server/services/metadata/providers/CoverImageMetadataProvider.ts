import {z} from 'zod';
import {isSafeImageOrHttpUrl} from '../../../../schemas/common';
import {
  type EnrichableBook,
  MetadataKey,
  type MetadataPersistenceContext,
  type MetadataPersistencePatch,
  type ProviderBookOutcome,
} from '../../../../types';
import {serverLogger} from '../../../logging/logger';
import {catalogOrchestrator} from '../../catalog';
import {CATALOG_ALL_UPSTREAM_THROTTLERS} from '../../scheduler';
import {
  AbstractEnrichmentProvider,
  type EnrichmentProviderContext,
} from '../abstractEnrichmentProvider';
import {hydrateCatalogForResidualBooks} from '../bonusCatalogPatcher';

const coverImageOutputSchema: z.ZodType<string> = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine(val => /^https?:\/\//i.test(val) && isSafeImageOrHttpUrl(val), {
    message: 'Cover image must be a valid safe HTTP(S) URL',
  });

export class CoverImageMetadataProvider extends AbstractEnrichmentProvider<string> {
  readonly kind = 'coverImage' as const;
  readonly metadataKey = MetadataKey.COVER_IMAGE;
  readonly label = 'Multi-Source Catalog';
  readonly maxBatchSize = 10;
  readonly requiresAiPlan = false;
  readonly outputSchema = coverImageOutputSchema;
  readonly throttlers = CATALOG_ALL_UPSTREAM_THROTTLERS;
  protected override readonly throttlerGateMode = 'any' as const;

  isSatisfied(book: EnrichableBook): boolean {
    const status = book.enrichmentStatus?.coverImage;
    return Boolean(
      (typeof book.coverUrl === 'string' && book.coverUrl.trim().length > 0) ||
      (typeof book.coverUrlRaw === 'string' &&
        book.coverUrlRaw.trim().length > 0) ||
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
        coverUrl: outcome.value,
        enrichmentStatus: {
          ...(withBonus.enrichmentStatus ?? {}),
          coverImage: 'completed',
        },
      };
    }
    if (outcome.status === 'not_applicable') {
      return {
        ...withBonus,
        enrichmentStatus: {
          ...(withBonus.enrichmentStatus ?? {}),
          coverImage: 'unsupported',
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
    const residualForDetails: EnrichableBook[] = [];

    await Promise.all(
      books.map(async book => {
        if (context.signal?.aborted) {
          return;
        }
        try {
          if (book.isbn || book.title) {
            const candidateRes = await catalogOrchestrator.fetchCoverCandidates(
              {
                isbn: book.isbn,
                title: book.title,
                author: book.author || undefined,
              },
              {
                priority,
                tenantKey: context.tenantKey,
                verifyCovers: true,
                signal: context.signal,
              },
            );
            if (candidateRes.candidates.length > 0) {
              const best = candidateRes.candidates[0];
              outcomes.set(book.id, {
                status: 'enriched',
                value: best.url,
                source: best.source || 'Catalog',
              });
              return;
            }
          }
          residualForDetails.push(book);
        } catch (error) {
          if ((error as Error)?.name === 'AbortError') {
            return;
          }
          serverLogger.error(
            {err: error},
            `CoverImageMetadataProvider failed for "${book.title}":`,
          );
          outcomes.set(book.id, {
            status: 'failed',
            error:
              error instanceof Error ? error.message : 'Cover lookup failed',
          });
        }
      }),
    );

    if (residualForDetails.length > 0 && !context.signal?.aborted) {
      const catalogMap = await hydrateCatalogForResidualBooks(
        residualForDetails,
        {
          priority,
          tenantKey: context.tenantKey,
          signal: context.signal,
          verifyCovers: true,
          preferField: 'coverUrl',
        },
      );

      for (const book of residualForDetails) {
        const hit = catalogMap.get(book.id);
        if (hit?.details?.coverUrl) {
          outcomes.set(book.id, {
            status: 'enriched',
            value: hit.details.coverUrl,
            source: hit.bonusCatalog?.winningProvider || 'Catalog',
            ...(hit.bonusCatalog ? {bonusCatalog: hit.bonusCatalog} : {}),
          });
        } else {
          outcomes.set(book.id, {
            status: 'unresolved',
            reason: 'no_cover_found',
            ...(hit?.bonusCatalog ? {bonusCatalog: hit.bonusCatalog} : {}),
          });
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
    return {
      bookUpdate: {
        coverUrl: value,
        enrichmentStatus: {
          ...existingStatus,
          coverImage: 'completed',
        },
      },
      resultPreview: {
        id: book.id,
        coverUrl: value,
      },
    };
  }
}
