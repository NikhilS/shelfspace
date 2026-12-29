import {z} from 'zod';
import type {CanonicalEnrichmentType} from '../types';
import {safeIdSchema} from './common';

export type {CanonicalEnrichmentType};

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

/** Per-book execution stage reported in enrichment job telemetry and SSE streams. */
export const enrichmentJobPerBookStageEnum = z.enum([
  'queued',
  'running',
  'completed',
  'unchanged',
  'failed',
]);

export type EnrichmentBookStage = z.infer<typeof enrichmentJobPerBookStageEnum>;

/** Per-book telemetry entry persisted inside an enrichment job document. */
export const storedBookJobTelemetrySchema = z
  .object({
    bookId: safeIdSchema,
    stage: enrichmentJobPerBookStageEnum,
    locked: z.boolean().optional(),
    activeKinds: z.array(canonicalEnrichmentTypeEnum).max(8).optional(),
    completedKinds: z.array(canonicalEnrichmentTypeEnum).max(8).optional(),
    winningProviders: z
      .record(z.string().max(64), z.string().max(100))
      .optional(),
    updatedFields: z.array(z.string().max(64)).max(20).optional(),
    error: z.string().max(500).optional(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export type StoredBookJobTelemetry = z.infer<
  typeof storedBookJobTelemetrySchema
>;

/** Lifecycle status of an individual stage within the compiled enrichment DAG. */
export const dagStageStatusEnum = z.enum(['pending', 'running', 'completed']);

/** Stage-level progress snapshot persisted inside an enrichment job document. */
export const storedDagStageTelemetrySchema = z
  .object({
    stageIndex: z.number().int().min(0).max(7),
    kinds: z.array(canonicalEnrichmentTypeEnum).min(1).max(8),
    status: dagStageStatusEnum,
    totalTasks: z.number().int().nonnegative(),
    settledTasks: z.number().int().nonnegative(),
    enrichedTasks: z.number().int().nonnegative(),
  })
  .strict();

export type StoredDagStageTelemetry = z.infer<
  typeof storedDagStageTelemetrySchema
>;

/** Exact atomic `(bookId, kind)` unit-of-work counters driving monotonic 0..100% progress. */
export const enrichmentTaskCountersSchema = z
  .object({
    totalTasks: z.number().int().nonnegative(),
    settledTasks: z.number().int().nonnegative(),
    enrichedTasks: z.number().int().nonnegative(),
    notApplicableTasks: z.number().int().nonnegative(),
    unresolvedTasks: z.number().int().nonnegative(),
    failedTasks: z.number().int().nonnegative(),
  })
  .strict();

export type EnrichmentTaskCounters = z.infer<
  typeof enrichmentTaskCountersSchema
>;

/** Active backpressure or rate-limit cooldown signal surfaced from provider throttlers. */
export const providerBackpressureSummarySchema = z
  .object({
    providerKind: canonicalEnrichmentTypeEnum,
    state: z.enum(['paced', 'cooldown']),
    estimatedWaitMs: z.number().int().nonnegative(),
    cooldownRemainingMs: z.number().int().nonnegative(),
    upstreamId: z.string().max(64).optional(),
    upstreamName: z.string().max(100).optional(),
    reason: z
      .enum(['rpm_tokens', 'concurrency', 'spacing', 'http_429_cooldown'])
      .optional(),
  })
  .strict();

export type ProviderBackpressureSummary = z.infer<
  typeof providerBackpressureSummarySchema
>;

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
 * Persists multi-kind DAG enrichment jobs, per-book locks, and task counters across replicas.
 */
export const storedEnrichmentJobDocSchema = z
  .object({
    id: safeIdSchema.optional(),
    libraryId: safeIdSchema,
    ownerUid: safeIdSchema.optional(),
    ownerEmail: z.string().max(254).optional(),
    leaseOwnerId: safeIdSchema.optional(),
    leaseExpiresAtMs: z.number().int().nonnegative().optional(),
    enrichmentTypes: z.array(canonicalEnrichmentTypeEnum).min(1).max(8),
    status: enrichmentJobStatusEnum,
    totalBooks: z.number().int().nonnegative(),
    completedBooks: z.number().int().nonnegative(),
    checkedBooks: z.number().int().nonnegative().optional(),
    failedBooks: z.number().int().nonnegative(),
    settledBooks: z.number().int().nonnegative().optional(),
    taskCounters: enrichmentTaskCountersSchema,
    dagStages: z.array(storedDagStageTelemetrySchema).max(8),
    lockedBookIds: z.array(safeIdSchema).max(5000).optional(),
    backpressure: z.array(providerBackpressureSummarySchema).max(8).optional(),
    overwrite: z.boolean(),
    cancelRequested: z.boolean().optional(),
    commitSeq: z.number().int().nonnegative().optional(),
    stageIndex: z.number().int().nonnegative().optional(),
    lastError: z.string().max(500).optional(),
    pendingBookIds: z.array(safeIdSchema).max(5000).optional(),
    completedBookIds: z.array(safeIdSchema).max(5000).optional(),
    overwriteBookIds: z.array(safeIdSchema).max(5000).optional(),
    settledTaskKeys: z.array(z.string().max(120)).max(20000).optional(),
    customGenres: z.array(z.string().max(200)).max(100).optional(),
    allowAiFallback: z.boolean().optional(),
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

/** Input schema for unified AIP-151 `enrichmentJobs.create` mutations (optional `wait: true` for <= 100 books). */
export const enrichmentJobCreateSchema = z
  .object({
    libraryId: safeIdSchema,
    enrichmentTypes: z.array(canonicalEnrichmentTypeEnum).min(1).max(8),
    bookIds: z.array(safeIdSchema).min(1).max(5000),
    overwrite: z.boolean().optional().default(false),
    customGenres: z.array(z.string().max(200)).max(100).optional(),
    wait: z.boolean().optional().default(false),
  })
  .strict()
  .refine(data => !data.wait || data.bookIds.length <= 100, {
    message: 'Synchronous wait mode supports at most 100 books per request',
    path: ['bookIds'],
  });

export type EnrichmentJobCreateInput = z.input<
  typeof enrichmentJobCreateSchema
>;

/** Input schema for `enrichmentJobs.cancel` mutations. */
export const enrichmentCancelJobSchema = z
  .object({
    libraryId: safeIdSchema,
    jobId: safeIdSchema.optional(),
  })
  .strict();

/** Input schema for `enrichmentJobs.get` queries (active library job or specific `jobId`). */
export const enrichmentJobGetSchema = z
  .object({
    libraryId: safeIdSchema,
    jobId: safeIdSchema.optional(),
  })
  .strict();

/** Input schema for `enrichmentJobs.auditCovers` mutations. */
export const enrichmentAuditCoversSchema = z
  .object({
    libraryId: safeIdSchema,
    enableVisualAudit: z.boolean().optional(),
  })
  .strict();
