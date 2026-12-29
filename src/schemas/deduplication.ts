import {z} from 'zod';
import {bookStatusEnum} from './readingState';
import {safeIdSchema, safeImageUrlSchema, safeUrlSchema} from './common';

export const DEDUPE_ALGORITHM_VERSION = 1;

export const dedupeEntityKindEnum = z.enum(['author', 'book']);
export type DedupeEntityKind = z.infer<typeof dedupeEntityKindEnum>;

export const authorMatchReasonEnum = z.enum([
  'Initials & Punctuation',
  'Diacritics & Casing',
  'Name Order & Co-Authors',
  'Initial Expansion',
  'Middle Name / Initial',
  'Spelling & Transliteration',
]);
export type AuthorMatchReason = z.infer<typeof authorMatchReasonEnum>;

export const bookMatchReasonEnum = z.enum([
  'Exact ISBN',
  'Exact Title & Author',
  'Cross-Format Edition',
  'Fuzzy Title/Subtitle Match',
]);
export type BookMatchReason = z.infer<typeof bookMatchReasonEnum>;

export const authorSampleBookSchema = z
  .object({
    id: safeIdSchema,
    title: z.string().min(1).max(500),
    coverUrl: safeImageUrlSchema.optional(),
    primaryGenre: z.string().max(200).optional(),
  })
  .strict();

export type AuthorSampleBook = z.infer<typeof authorSampleBookSchema>;

export const authorDedupeCandidateSchema = z
  .object({
    id: z.string().min(1).max(320),
    rawName: z.string().trim().min(1).max(300),
    bookCount: z.number().int().min(0).max(5000),
    bookIds: z.array(safeIdSchema).max(2500),
    hasAuthorBio: z.boolean(),
    isRecommended: z.boolean(),
    isSynthesized: z.boolean(),
    sampleBooks: z.array(authorSampleBookSchema).max(6),
  })
  .strict();

export type AuthorDedupeCandidate = z.infer<typeof authorDedupeCandidateSchema>;

export const bookDedupeCandidateSchema = z
  .object({
    id: safeIdSchema,
    title: z.string().min(1).max(500),
    author: z.string().max(500),
    isbn: z.string().max(64).optional(),
    publishedDate: z.string().max(100).optional(),
    pageCount: z.number().int().min(1).max(50000).optional(),
    format: z.enum(['physical', 'digital']),
    series: z.string().max(300).optional(),
    primaryGenre: z.string().max(200).optional(),
    subgenres: z.array(z.string().max(200)).max(50).optional(),
    coverUrl: safeImageUrlSchema.optional(),
    addedAt: z.string().max(100).optional(),
    readingStatus: bookStatusEnum.optional(),
    userRating: z.number().min(1).max(5).optional(),
    hasCover: z.boolean(),
    hasSynopsis: z.boolean(),
    hasAuthorBio: z.boolean(),
    hasGeo: z.boolean(),
    hasTemporal: z.boolean(),
    isRecommended: z.boolean(),
  })
  .strict();

export type BookDedupeCandidate = z.infer<typeof bookDedupeCandidateSchema>;

export const dedupeTierSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);
export type DedupeTier = z.infer<typeof dedupeTierSchema>;

export const authorDedupeClusterSchema = z
  .object({
    id: z.string().min(1).max(256),
    kind: z.literal('author'),
    clusterSignature: z.string().min(1).max(256),
    canonicalKey: z.string().min(1).max(300),
    confidence: z.number().int().min(1).max(100),
    tier: dedupeTierSchema,
    reason: authorMatchReasonEnum,
    recommendedWinnerId: z.string().min(1).max(320),
    recommendedCanonical: z.string().trim().min(1).max(300),
    isSynthesizedRecommendation: z.boolean(),
    isAutoResolvable: z.boolean(),
    totalBooks: z.number().int().min(1).max(10000),
    booksToUpdateCount: z.number().int().min(0).max(10000),
    willPropagateAuthorBio: z.boolean(),
    bioRecipientCount: z.number().int().min(0).max(10000),
    rescueSummary: z.array(z.string().max(160)).max(6),
    candidates: z.array(authorDedupeCandidateSchema).min(2).max(30),
  })
  .strict();

export type AuthorDedupeCluster = z.infer<typeof authorDedupeClusterSchema>;

export const bookDedupeClusterSchema = z
  .object({
    id: z.string().min(1).max(256),
    kind: z.literal('book'),
    clusterSignature: z.string().min(1).max(256),
    confidence: z.number().int().min(1).max(100),
    tier: dedupeTierSchema,
    reason: bookMatchReasonEnum,
    isCrossFormat: z.boolean(),
    recommendedWinnerId: safeIdSchema,
    isAutoResolvable: z.boolean(),
    rescueSummary: z.array(z.string().max(160)).max(8),
    candidates: z.array(bookDedupeCandidateSchema).min(2).max(50),
  })
  .strict();

export type BookDedupeCluster = z.infer<typeof bookDedupeClusterSchema>;

export const dedupeClusterSchema = z.discriminatedUnion('kind', [
  authorDedupeClusterSchema,
  bookDedupeClusterSchema,
]);

export type DedupeCluster = z.infer<typeof dedupeClusterSchema>;

export const adjudicationVerdictEntrySchema = z
  .object({
    isDuplicate: z.boolean(),
    calibratedConfidence: z.number().int().min(1).max(100),
    preferredWinner: z.string().max(320).optional(),
  })
  .strict();

export type AdjudicationVerdictEntry = z.infer<
  typeof adjudicationVerdictEntrySchema
>;

export const deduplicationSummarySchema = z
  .object({
    totalClusters: z.number().int().nonnegative().max(2000),
    authorClusterCount: z.number().int().nonnegative().max(2000),
    bookClusterCount: z.number().int().nonnegative().max(2000),
    highConfidenceCount: z.number().int().nonnegative().max(2000),
    scannedBooks: z.number().int().nonnegative().max(50000),
    uniqueAuthors: z.number().int().nonnegative().max(50000),
  })
  .strict();

export type DeduplicationSummary = z.infer<typeof deduplicationSummarySchema>;

/**
 * Stored Firestore document schema for `/libraries/{libraryId}/computed/duplicates`.
 * Caches the unified server-side Author + Book deduplication report and memoized
 * Gemini Decisions API adjudication verdicts keyed by `catalogFingerprint`.
 */
export const storedDeduplicationReportDocSchema = z
  .object({
    version: z.literal(1),
    algorithmVersion: z.number().int().min(1).max(100),
    libraryId: safeIdSchema,
    catalogFingerprint: z.string().min(1).max(512),
    summary: deduplicationSummarySchema,
    clusters: z.array(dedupeClusterSchema).max(500),
    adjudicationLedger: z
      .record(z.string().max(256), adjudicationVerdictEntrySchema)
      .optional(),
    updatedAt: z.string().max(100),
  })
  .strict();

export type StoredDeduplicationReportDoc = z.infer<
  typeof storedDeduplicationReportDocSchema
>;

export const getDuplicatesInputSchema = z
  .object({
    libraryId: safeIdSchema,
    forceRefresh: z.boolean().optional(),
  })
  .strict();

export type GetDuplicatesInput = z.infer<typeof getDuplicatesInputSchema>;

export const bookMergeFieldOverridesSchema = z
  .object({
    title: z.string().trim().min(1).max(500).optional(),
    author: z.string().trim().max(500).optional(),
    isbn: z.string().trim().max(64).optional(),
    coverUrl: safeUrlSchema.optional(),
    coverUrlRaw: safeUrlSchema.optional(),
    spineImageUrl: safeImageUrlSchema.optional(),
    pageCount: z.number().int().min(1).max(50000).optional(),
    publishedDate: z.string().trim().max(100).optional(),
    primaryGenre: z.string().trim().max(200).optional(),
    subgenres: z.array(z.string().trim().max(200)).max(50).optional(),
    isCustomPrimary: z.boolean().optional(),
    series: z.string().trim().max(300).optional(),
    format: z.enum(['physical', 'digital']).optional(),
    synopsis: z.string().max(50000).optional(),
    authorBio: z.string().max(50000).optional(),
  })
  .strict();

export type BookMergeFieldOverrides = z.infer<
  typeof bookMergeFieldOverridesSchema
>;

export const resolveAuthorClusterPayloadSchema = z
  .object({
    kind: z.literal('author'),
    clusterId: z.string().max(256).optional(),
    canonicalAuthor: z.string().trim().min(1).max(300),
    variantAuthors: z.array(z.string().trim().min(1).max(300)).min(1).max(30),
    bookIds: z.array(safeIdSchema).max(2500).optional(),
  })
  .strict();

export const resolveBookClusterPayloadSchema = z
  .object({
    kind: z.literal('book'),
    clusterId: z.string().max(256).optional(),
    survivorBookId: safeIdSchema,
    duplicateBookIds: z.array(safeIdSchema).min(1).max(100),
    mergedFields: bookMergeFieldOverridesSchema.optional(),
  })
  .strict();

export const resolveDuplicateItemSchema = z.discriminatedUnion('kind', [
  resolveAuthorClusterPayloadSchema,
  resolveBookClusterPayloadSchema,
]);

export type ResolveDuplicateItem = z.infer<typeof resolveDuplicateItemSchema>;

export const resolveDuplicateInputSchema = z.discriminatedUnion('kind', [
  resolveAuthorClusterPayloadSchema.extend({libraryId: safeIdSchema}).strict(),
  resolveBookClusterPayloadSchema.extend({libraryId: safeIdSchema}).strict(),
]);

export type ResolveDuplicateInput = z.infer<typeof resolveDuplicateInputSchema>;

export const batchResolveDuplicatesInputSchema = z
  .object({
    libraryId: safeIdSchema,
    items: z.array(resolveDuplicateItemSchema).min(1).max(50),
  })
  .strict();

export const resolveDuplicatesInputSchema = batchResolveDuplicatesInputSchema;

export type BatchResolveDuplicatesInput = z.infer<
  typeof batchResolveDuplicatesInputSchema
>;
export type ResolveDuplicatesInput = BatchResolveDuplicatesInput;

export const dismissDuplicateInputSchema = z.discriminatedUnion('kind', [
  z
    .object({
      libraryId: safeIdSchema,
      kind: z.literal('author'),
      authorVariants: z.array(z.string().trim().min(1).max(300)).min(2).max(30),
    })
    .strict(),
  z
    .object({
      libraryId: safeIdSchema,
      kind: z.literal('book'),
      bookIds: z.array(safeIdSchema).min(2).max(100),
    })
    .strict(),
]);

export type DismissDuplicateInput = z.infer<typeof dismissDuplicateInputSchema>;

export const undoDismissDuplicateInputSchema = z
  .object({
    libraryId: safeIdSchema,
    allowedId: safeIdSchema,
  })
  .strict();

export type UndoDismissDuplicateInput = z.infer<
  typeof undoDismissDuplicateInputSchema
>;

export type DedupeScanStageName =
  'loading_catalog' | 'matching_catalog' | 'verifying_ai' | 'complete';

export interface DedupeScanProgressEvent {
  stage: DedupeScanStageName;
  percent: number;
  message: string;
  totalBooks?: number;
  scannedBooks?: number;
  uniqueAuthors?: number;
  verifiedCount?: number;
  totalAiCandidates?: number;
}

export interface DedupeDeterministicReadyEvent {
  percent: number;
  clusters: DedupeCluster[];
  pendingAiCount: number;
  scannedBooks: number;
  uniqueAuthors: number;
}

export interface DedupeAiProgressEvent {
  percent: number;
  verifiedCount: number;
  totalAiCandidates: number;
  newlyConfirmedClusters: DedupeCluster[];
  message: string;
}

export interface DedupeScanCompleteEvent {
  percent: 100;
  fromCache: boolean;
  durationMs: number;
  report: StoredDeduplicationReportDoc;
}

export interface DedupeBatchResolveProgressEvent {
  completedCount: number;
  totalCount: number;
  percent: number;
  updatedBooksSoFar: number;
  propagatedBiosSoFar: number;
  lastResolvedClusterId?: string;
  currentLabel: string;
}
