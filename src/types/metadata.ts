import type {
  BookDetailsMetadata,
  BookEnrichmentStatus,
  BookGeoMetadata,
  BookTemporalMetadata,
} from '../schemas/book';

/** Canonical enrichment provider registry keys corresponding to each metadata dimension. */
export enum MetadataKey {
  GEO = 'geo',
  TEMPORAL = 'temporal',
  GENRE = 'genre',
  SYNOPSIS = 'synopsis',
  AUTHOR_BIO = 'authorBio',
  EMBEDDING = 'embedding',
  SERIES = 'series',
  COVER_IMAGE = 'coverImage',
}

/** Canonical enrichment dimension keys used in API inputs, job ledgers, and Firestore `enrichmentStatus`. */
export type CanonicalEnrichmentType =
  | 'geo'
  | 'temporal'
  | 'genre'
  | 'synopsis'
  | 'authorBio'
  | 'coverImage'
  | 'series'
  | 'embedding';

/** Alias emphasizing domain intent inside the DAG planner, providers, and orchestrator. */
export type EnrichmentKind = CanonicalEnrichmentType;

/** Structured genre classification output produced by the genre enrichment provider. */
export interface BookGenreData {
  primaryGenre: string;
  subgenres?: string[];
  isCustomPrimary?: boolean;
}

/**
 * Opportunistic bibliographic metadata harvested during catalog lookups and
 * applied strictly non-destructively alongside primary enrichment outputs.
 */
export interface BonusCatalogFields {
  coverUrl?: string;
  isbn?: string;
  publishedDate?: string;
  pageCount?: number;
  series?: string;
  synopsis?: string;
  winningProvider?: string;
}

/**
 * Storage-agnostic book representation consumed and transformed by
 * `AbstractEnrichmentProvider`s across both live library shelves and staged drafts.
 */
export interface EnrichableBook {
  id: string;
  title: string;
  author: string;
  isbn?: string;
  cleanIsbn?: string;
  coverUrl?: string;
  coverUrlRaw?: string;
  publishedDate?: string;
  pageCount?: number;
  primaryGenre?: string;
  subgenres?: string[];
  isCustomPrimary?: boolean;
  series?: string;
  synopsis?: string;
  authorBio?: string;
  geoMetadata?: BookGeoMetadata;
  temporalMetadata?: BookTemporalMetadata;
  embedding?: number[];
  enrichmentStatus?: BookEnrichmentStatus;
  bookDetailsMetadata?: BookDetailsMetadata;
}

/** Discriminated per-book outcome returned in `Map<bookId, ProviderBookOutcome<Value>>`. */
export type ProviderBookOutcome<Value = unknown> =
  | {
      readonly status: 'enriched';
      readonly value: Value;
      readonly source: string;
      readonly bonusCatalog?: BonusCatalogFields;
    }
  | {
      readonly status: 'not_applicable';
      readonly value?: Value;
      readonly source?: string;
      readonly reason?: string;
      readonly bonusCatalog?: BonusCatalogFields;
    }
  | {
      readonly status: 'unresolved';
      readonly reason?: string;
      readonly bonusCatalog?: BonusCatalogFields;
    }
  | {
      readonly status: 'failed';
      readonly error: string;
    };

/** Instantaneous throttle state reported by an enrichment provider's bound upstream limiters. */
export type ProviderThrottleState = 'ready' | 'paced' | 'cooldown';

/** Identifies the specific upstream API responsible when a provider is paced or cooling down. */
export interface UpstreamBottleneckInfo {
  readonly upstreamId: string;
  readonly displayName: string;
  readonly reason:
    'rpm_tokens' | 'concurrency' | 'spacing' | 'http_429_cooldown';
  readonly waitMs: number;
}

/** Backpressure and capacity snapshot surfaced from a provider's throttlers to the DAG orchestrator. */
export interface ProviderBackpressureSignal {
  readonly providerKind: EnrichmentKind;
  readonly state: ProviderThrottleState;
  readonly estimatedWaitMs: number;
  readonly cooldownRemainingMs: number;
  readonly activeRequests: number;
  readonly queuedRequests: number;
  readonly recommendedConcurrency: number;
  readonly bottleneck?: UpstreamBottleneckInfo;
}

/** Inputs passed to `AbstractEnrichmentProvider.toPersistencePatch` when committing resolved data. */
export interface MetadataPersistenceContext<Output = unknown> {
  book: EnrichableBook;
  value: Output;
  existingStatus: Record<string, unknown>;
  existingDetailsMeta: Record<string, unknown>;
  nowIso: string;
}

/** Partitioned Firestore write patches (`books/` vs `bookDetails/`) and lightweight UI preview. */
export interface MetadataPersistencePatch {
  bookUpdate: Record<string, unknown>;
  detailsUpdate?: Record<string, unknown>;
  resultPreview: Record<string, unknown>;
}
