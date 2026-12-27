import {type EnrichmentKind, type MetadataKey} from '../../../types';
import type {AbstractEnrichmentProvider} from './abstractEnrichmentProvider';
import {AuthorBioMetadataProvider} from './providers/AuthorBioMetadataProvider';
import {CoverImageMetadataProvider} from './providers/CoverImageMetadataProvider';
import {EmbeddingMetadataProvider} from './providers/EmbeddingMetadataProvider';
import {GenreMetadataProvider} from './providers/GenreMetadataProvider';
import {GeoMetadataProvider} from './providers/GeoMetadataProvider';
import {SeriesMetadataProvider} from './providers/SeriesMetadataProvider';
import {SynopsisMetadataProvider} from './providers/SynopsisMetadataProvider';
import {TemporalMetadataProvider} from './providers/TemporalMetadataProvider';

function createDefaultProviders(): AbstractEnrichmentProvider[] {
  return [
    new SynopsisMetadataProvider(),
    new CoverImageMetadataProvider(),
    new AuthorBioMetadataProvider(),
    new SeriesMetadataProvider(),
    new GenreMetadataProvider(),
    new TemporalMetadataProvider(),
    new GeoMetadataProvider(),
    new EmbeddingMetadataProvider(),
  ];
}

/**
 * Typed singleton registry mapping each `EnrichmentKind` / `MetadataKey` to its
 * `AbstractEnrichmentProvider` implementation.
 */
export class MetadataRegistry {
  private static instance: MetadataRegistry;
  private readonly providersByKind = new Map<
    EnrichmentKind,
    AbstractEnrichmentProvider
  >();
  private defaultsInitialized = false;

  static getInstance(): MetadataRegistry {
    if (!MetadataRegistry.instance) {
      MetadataRegistry.instance = new MetadataRegistry();
    }
    return MetadataRegistry.instance;
  }

  private ensureDefaultsRegistered(): void {
    if (this.defaultsInitialized) {
      return;
    }
    this.defaultsInitialized = true;
    for (const provider of createDefaultProviders()) {
      if (!this.providersByKind.has(provider.kind)) {
        this.providersByKind.set(provider.kind, provider);
      }
    }
  }

  register<Value>(provider: AbstractEnrichmentProvider<Value>): void {
    this.ensureDefaultsRegistered();
    this.providersByKind.set(provider.kind, provider);
  }

  resetToDefaultsForTesting(): void {
    this.providersByKind.clear();
    this.defaultsInitialized = false;
    this.ensureDefaultsRegistered();
  }

  getProvider<Value = unknown>(
    keyOrKind: MetadataKey | EnrichmentKind,
  ): AbstractEnrichmentProvider<Value> | undefined {
    this.ensureDefaultsRegistered();
    return this.providersByKind.get(keyOrKind) as
      AbstractEnrichmentProvider<Value> | undefined;
  }

  getProviderByKind<Value = unknown>(
    kind: EnrichmentKind,
  ): AbstractEnrichmentProvider<Value> {
    const provider = this.getProvider<Value>(kind);
    if (!provider) {
      throw new Error(
        `No metadata enrichment provider registered for '${kind}'.`,
      );
    }
    return provider;
  }

  getAllProviders(): readonly AbstractEnrichmentProvider[] {
    this.ensureDefaultsRegistered();
    return Array.from(this.providersByKind.values());
  }
}

export const metadataRegistry = MetadataRegistry.getInstance();
