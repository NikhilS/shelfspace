import type {EnrichmentKind} from '../types';

/**
 * All 8 canonical metadata enrichment kinds supported by the global DAG.
 * Ordered in natural topological progression (Stage 0 -> Stage 1 -> Stage 2).
 */
export const ALL_ENRICHMENT_KINDS: readonly EnrichmentKind[] = [
  'synopsis',
  'coverImage',
  'authorBio',
  'series',
  'genre',
  'temporal',
  'geo',
  'embedding',
] as const;

/**
 * Default enrichment profile run inline for incoming staged book drafts
 * (UI staging & Public OAuth REST v1 `/api/v1/libraries/:id/stagedBooks:batchCreate`).
 * Remaining dimensions (`authorBio`, `temporal`, `geo`, `embedding`) run
 * automatically via the durable DAG job when drafts are approved onto the shelf.
 */
export const STAGING_ENRICHMENT_KINDS: readonly EnrichmentKind[] = [
  'synopsis',
  'coverImage',
  'series',
  'genre',
] as const;

/**
 * Canonical server-side sizing and calibrated decision thresholds for metadata enrichment.
 */
export const ENRICHMENT_CONSTANTS = {
  /** Maximum operations grouped into a single Firestore WriteBatch commit */
  FIRESTORE_WRITE_BATCH_MAX_OPS: 400,

  /** Maximum book documents fetched per `db.getAll` read slice */
  FIRESTORE_READ_CHUNK_SIZE: 200,
} as const;

export const SERIES_STANDALONE_NOUL_THRESHOLD = 0.45;
export const GENRE_CONFIDENCE_THRESHOLD = 0.65;
export const GEO_CONFIDENCE_THRESHOLD = 0.55;
export const TEMPORAL_CONFIDENCE_THRESHOLD = 0.55;
