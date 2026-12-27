// @vitest-environment node
import {afterEach, describe, expect, it} from 'vitest';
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
import type {ProviderQuotaScheduler} from '../scheduler';
import {AbstractEnrichmentProvider} from './abstractEnrichmentProvider';
import {MetadataRegistry, metadataRegistry} from './registry';

class CustomGenreOverrideProvider extends AbstractEnrichmentProvider<{
  primaryGenre: string;
}> {
  readonly kind = 'genre' as const;
  readonly metadataKey = MetadataKey.GENRE;
  readonly label = 'Custom Override Genre Provider';
  readonly maxBatchSize = 5;
  readonly requiresAiPlan = false;
  readonly outputSchema = z.object({primaryGenre: z.string().min(1)});
  readonly throttlers: readonly ProviderQuotaScheduler[] = [];

  isSatisfied(book: EnrichableBook): boolean {
    return Boolean(book.primaryGenre);
  }

  applyToBook(
    book: EnrichableBook,
    outcome: ProviderBookOutcome<{primaryGenre: string}>,
  ): EnrichableBook {
    return outcome.status === 'enriched'
      ? {...book, primaryGenre: outcome.value.primaryGenre}
      : book;
  }

  toPersistencePatch({
    value,
  }: MetadataPersistenceContext<{
    primaryGenre: string;
  }>): MetadataPersistencePatch {
    return {
      bookUpdate: {primaryGenre: value.primaryGenre},
      resultPreview: {primaryGenre: value.primaryGenre},
    };
  }

  protected async executeBatch(
    books: readonly EnrichableBook[],
  ): Promise<Map<string, ProviderBookOutcome<{primaryGenre: string}>>> {
    return new Map(
      books.map(b => [
        b.id,
        {
          status: 'enriched',
          value: {primaryGenre: 'Archival Override'},
          source: 'custom',
        },
      ]),
    );
  }
}

describe('Suite 2c — MetadataRegistry Singleton & Provider Lookup Contract', () => {
  afterEach(() => {
    metadataRegistry.resetToDefaultsForTesting();
  });

  it('registers all 8 concrete AbstractEnrichmentProvider implementations and resolves both EnrichmentKind and MetadataKey', () => {
    const registry = MetadataRegistry.getInstance();
    const providers = registry.getAllProviders();
    expect(providers).toHaveLength(8);
    expect(providers.map(p => p.kind)).toEqual(ALL_ENRICHMENT_KINDS);

    for (const kind of ALL_ENRICHMENT_KINDS) {
      const provider = registry.getProviderByKind(kind);
      expect(provider).toBeInstanceOf(AbstractEnrichmentProvider);
      expect(registry.getProvider(provider.metadataKey)).toBe(provider);
    }
  });

  it('supports runtime provider registration overrides and clean resetToDefaultsForTesting restoration', async () => {
    const override = new CustomGenreOverrideProvider();
    metadataRegistry.register(override);
    expect(metadataRegistry.getProviderByKind('genre')).toBe(override);

    const outcomes = await metadataRegistry
      .getProviderByKind<{primaryGenre: string}>('genre')
      .enrichBatch([{id: 'b1', title: 'Test', author: 'Author'}]);
    expect(outcomes.get('b1')).toEqual({
      status: 'enriched',
      value: {primaryGenre: 'Archival Override'},
      source: 'custom',
    });

    metadataRegistry.resetToDefaultsForTesting();
    expect(metadataRegistry.getProviderByKind('genre')).not.toBe(override);
    expect(metadataRegistry.getProviderByKind('genre').label).toBe(
      'Gemini Decisions',
    );
  });

  it('throws a clear error when getProviderByKind is called with an unregistered kind', () => {
    expect(() =>
      metadataRegistry.getProviderByKind('nonexistent' as EnrichmentKind),
    ).toThrow(/No metadata enrichment provider registered/);
  });
});
