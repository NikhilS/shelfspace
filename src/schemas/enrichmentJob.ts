import {z} from 'zod';
import type {CanonicalEnrichmentType} from '../types';
import {safeIdSchema} from './common';

export type {CanonicalEnrichmentType};

/** Per-book execution stage reported in enrichment job telemetry and SSE streams. */
export const enrichmentJobPerBookStageEnum = z.enum([
  'queued',
  'evaluating_decisions',
  'fetching_catalog',
  'fetching_ai',
  'completed',
  'skipped',
  'failed',
]);

/** Per-book telemetry entry persisted inside an enrichment job document. */
export const storedBookJobTelemetrySchema = z
  .object({
    bookId: safeIdSchema,
    stage: enrichmentJobPerBookStageEnum,
    winningProviders: z
      .record(z.string().max(64), z.string().max(100))
      .optional(),
    updatedFields: z.array(z.string().max(64)).max(20).optional(),
    error: z.string().max(500).optional(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

/** Active horizontal sieve wave state persisted inside an enrichment job document. */
export const storedActiveEnrichmentWaveSchema = z
  .object({
    waveNumber: z.number().int().min(1).max(20),
    totalWaves: z.number().int().min(1).max(20),
    tier: z.enum(['decision', 'catalog', 'generative', 'embedding']),
    remainingInWave: z.number().int().nonnegative(),
  })
  .strict();

/** Canonical enrichment dimension enum shared across API procedures and Firestore ledgers. */
export const canonicalEnrichmentTypeEnum = z.enum([
  'geo',
  'temporal',
  'genre',
  'synopsis',
  'authorBio',
  'coverImage',
  'series',
  'embedding',
]);

/** Lifecycle state of a background library enrichment job. */
export const enrichmentJobStatusEnum = z.enum([
  'running',
  'cancelling',
  'completed',
  'cancelled',
  'failed',
]);

/**
 * Stored Firestore document schema for `/libraries/{libraryId}/jobs/{jobId}`.
 * Persists active and recent enrichment jobs across stateless Cloud Run replicas.
 */
export const storedEnrichmentJobDocSchema = z
  .object({
    id: safeIdSchema.optional(),
    libraryId: safeIdSchema,
    ownerUid: safeIdSchema.optional(),
    ownerEmail: z.string().max(254).optional(),
    leaseOwnerId: safeIdSchema.optional(),
    leaseExpiresAtMs: z.number().int().nonnegative().optional(),
    enrichmentType: canonicalEnrichmentTypeEnum,
    status: enrichmentJobStatusEnum,
    totalBooks: z.number().int().nonnegative(),
    completedBooks: z.number().int().nonnegative(),
    failedBooks: z.number().int().nonnegative(),
    skippedBooks: z.number().int().nonnegative(),
    overwrite: z.boolean(),
    cancelRequested: z.boolean().optional(),
    commitSeq: z.number().int().nonnegative().optional(),
    stageIndex: z.number().int().nonnegative().optional(),
    lastError: z.string().max(500).optional(),
    pendingBookIds: z.array(safeIdSchema).max(5000).optional(),
    completedBookIds: z.array(safeIdSchema).max(5000).optional(),
    overwriteBookIds: z.array(safeIdSchema).max(5000).optional(),
    queuedJobs: z
      .array(
        z
          .object({
            enrichmentType: canonicalEnrichmentTypeEnum,
            bookIds: z.array(safeIdSchema).max(5000),
            overwrite: z.boolean().optional(),
            customGenres: z.array(z.string().max(200)).max(100).optional(),
            allowAiFallback: z.boolean().optional(),
          })
          .strict(),
      )
      .max(16)
      .optional(),
    customGenres: z.array(z.string().max(200)).max(100).optional(),
    allowAiFallback: z.boolean().optional(),
    activeWave: storedActiveEnrichmentWaveSchema.optional(),
    perBookStates: z
      .record(safeIdSchema, storedBookJobTelemetrySchema)
      .optional(),
    startedAt: z.number().int().nonnegative(),
    completedAt: z.number().int().nonnegative().optional(),
    updatedAtMs: z.number().int().nonnegative(),
    expiresAt: z.string().max(100).optional(),
    updatedAt: z.string().max(100).optional(),
  })
  .strict();

export type StoredEnrichmentJobDoc = z.infer<
  typeof storedEnrichmentJobDocSchema
>;

/** Input schema for synchronous single-batch `enrichment.trigger` mutations. */
export const enrichmentTriggerSchema = z.object({
  libraryId: safeIdSchema,
  enrichmentType: canonicalEnrichmentTypeEnum,
  bookIds: z.array(safeIdSchema).min(1).max(100),
  overwrite: z.boolean().optional().default(false),
  customGenres: z.array(z.string().max(200)).max(100).optional(),
});

/** Input schema for background streaming `enrichment.startJob` mutations. */
export const enrichmentStartJobSchema = z.object({
  libraryId: safeIdSchema,
  enrichmentType: canonicalEnrichmentTypeEnum,
  bookIds: z.array(safeIdSchema).min(1).max(5000),
  overwrite: z.boolean().optional().default(false),
  customGenres: z.array(z.string().max(200)).max(100).optional(),
});

/** Input schema for `enrichment.cancelJob` mutations. */
export const enrichmentCancelJobSchema = z.object({
  libraryId: safeIdSchema,
  jobId: safeIdSchema.optional(),
});

/** Input schema for `enrichment.getJobStatus` queries. */
export const enrichmentJobStatusSchema = z.object({
  libraryId: safeIdSchema,
});

/** Input schema for `enrichment.auditPlaceholderCovers` mutations. */
export const enrichmentAuditCoversSchema = z.object({
  libraryId: safeIdSchema,
  enableVisualAudit: z.boolean().optional(),
});

/** Candidate book summary passed to Gemini Decisions duplicate adjudication. */
export const duplicateAdjudicationCandidateSchema = z.object({
  id: safeIdSchema,
  title: z.string().trim().min(1).max(500),
  author: z.string().max(300).optional(),
  isbn: z.string().max(40).optional(),
  series: z.string().max(300).optional(),
  publishedDate: z.string().max(60).optional(),
  pageCount: z.number().int().min(0).max(50000).optional(),
  hasCover: z.boolean().optional(),
  hasSynopsis: z.boolean().optional(),
});

/** Input schema for `enrichment.adjudicateDuplicates` mutations. */
export const enrichmentAdjudicateDuplicatesSchema = z.object({
  libraryId: safeIdSchema,
  groups: z
    .array(
      z.object({
        groupKey: z.string().trim().min(1).max(2048),
        books: z.array(duplicateAdjudicationCandidateSchema).min(2).max(12),
      }),
    )
    .min(1)
    .max(50),
});
