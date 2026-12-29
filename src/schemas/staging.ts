import {z} from 'zod';
import {aipPageTokenSchema, aipRequestIdSchema} from './aip';
import {
  bookGeoMetadataSchema,
  bookStatusEnum,
  bookTemporalMetadataSchema,
  coverCandidateSchema,
} from './book';
import {safeIdSchema, safeImageUrlSchema, safeUrlSchema} from './common';

export const stagedBookStatusEnum = z.enum(['pending', 'approved', 'rejected']);
export type StagedBookStatus = z.infer<typeof stagedBookStatusEnum>;

export const stagedBookSourceEnum = z.enum(['ui', 'api']);
export type StagedBookSource = z.infer<typeof stagedBookSourceEnum>;

export const stagedBookEnrichmentStatusEnum = z.enum([
  'enriched',
  'partial',
  'minimal',
]);
export type StagedBookEnrichmentStatus = z.infer<
  typeof stagedBookEnrichmentStatusEnum
>;

export const stagedDuplicateMatchReasonEnum = z.enum([
  'isbn',
  'title_author',
  'fuzzy_title',
]);
export type StagedDuplicateMatchReason = z.infer<
  typeof stagedDuplicateMatchReasonEnum
>;

export const stagedDuplicateEntityTypeEnum = z.enum([
  'live_book',
  'staged_book',
]);
export type StagedDuplicateEntityType = z.infer<
  typeof stagedDuplicateEntityTypeEnum
>;

export const stagedDuplicateMatchSchema = z
  .object({
    matchedEntityType: stagedDuplicateEntityTypeEnum,
    matchedBookId: safeIdSchema,
    matchedTitle: z.string().max(500),
    matchedAuthor: z.string().max(500),
    matchedCoverUrl: safeImageUrlSchema.optional(),
    matchedPublishedDate: z.string().max(100).optional(),
    matchedFormat: z.enum(['physical', 'digital']).optional(),
    matchReason: stagedDuplicateMatchReasonEnum,
  })
  .strict();

export type StagedDuplicateMatch = z.infer<typeof stagedDuplicateMatchSchema>;

/**
 * Stored Firestore document schema for `/libraries/{libraryId}/stagedBooks/{stagedBookId}`.
 * Holds draft/suggested books awaiting curator approval or rejection before promotion
 * into live `/books` and `/bookDetails` collections.
 */
export const storedStagedBookDocSchema = z
  .object({
    id: safeIdSchema,
    title: z.string().min(1).max(500),
    author: z.string().min(1).max(500),
    isbn: z.string().max(64).optional(),
    cleanIsbn: z.string().max(64).optional(),
    dedupeKey: z.string().max(1000).optional(),
    coverUrl: safeImageUrlSchema.optional(),
    coverUrlRaw: safeImageUrlSchema.optional(),
    spineImageUrl: safeImageUrlSchema.optional(),
    pageCount: z.number().int().min(1).max(50000).optional(),
    publishedDate: z.string().max(100).optional(),
    primaryGenre: z.string().max(200).nullable().optional(),
    subgenres: z.array(z.string().max(200)).max(50).optional(),
    isCustomPrimary: z.boolean().optional(),
    series: z.string().max(300).nullable().optional(),
    format: z.enum(['physical', 'digital']).optional(),
    synopsis: z.string().max(50000).nullable().optional(),
    authorBio: z.string().max(50000).nullable().optional(),
    geoMetadata: bookGeoMetadataSchema.nullable().optional(),
    temporalMetadata: bookTemporalMetadataSchema
      .partial()
      .nullable()
      .optional(),
    coverCandidates: z.array(coverCandidateSchema).max(50).optional(),
    sources: z.array(z.string().max(100)).max(30).optional(),
    fieldSources: z.record(safeIdSchema, z.string().max(100)).optional(),
    skippedProviders: z.array(z.string().max(100)).max(30).optional(),
    targetReadingStatus: bookStatusEnum.optional(),
    status: stagedBookStatusEnum,
    source: stagedBookSourceEnum,
    sourceLabel: z.string().max(300).optional(),
    sourceExternalId: z.string().max(256).optional(),
    enrichmentStatus: stagedBookEnrichmentStatusEnum,
    duplicateMatch: stagedDuplicateMatchSchema.nullable().optional(),
    stagedByUid: safeIdSchema,
    stagedByName: z.string().max(200).optional(),
    resolvedByUid: safeIdSchema.optional(),
    resolvedAt: z.string().max(100).optional(),
    promotedBookId: safeIdSchema.optional(),
    createdAt: z.string().max(100),
    updatedAt: z.string().max(100),
  })
  .strict();

export type StoredStagedBookDoc = z.infer<typeof storedStagedBookDocSchema>;

/**
 * Editable fields allowed when staging or updating a staged book draft.
 * Shared across internal UI procedures and external ingestion workflows.
 */
export const stagedBookEditableFieldsSchema = z
  .object({
    title: z.string().trim().max(500).optional(),
    author: z.string().trim().max(500).optional(),
    isbn: z.string().trim().max(64).optional(),
    coverUrl: safeUrlSchema.optional(),
    coverUrlRaw: safeUrlSchema.optional(),
    spineImageUrl: safeImageUrlSchema.optional(),
    pageCount: z.number().int().min(1).max(50000).nullable().optional(),
    publishedDate: z.string().trim().max(100).optional(),
    primaryGenre: z.string().trim().max(200).nullable().optional(),
    subgenres: z.array(z.string().trim().max(200)).max(50).optional(),
    isCustomPrimary: z.boolean().optional(),
    series: z.string().trim().max(300).nullable().optional(),
    format: z.enum(['physical', 'digital']).optional(),
    synopsis: z.string().max(50000).nullable().optional(),
    authorBio: z.string().max(50000).nullable().optional(),
    geoMetadata: bookGeoMetadataSchema.nullable().optional(),
    temporalMetadata: bookTemporalMetadataSchema
      .partial()
      .nullable()
      .optional(),
    coverCandidates: z.array(coverCandidateSchema).max(50).optional(),
    sources: z.array(z.string().max(100)).max(30).optional(),
    fieldSources: z.record(safeIdSchema, z.string().max(100)).optional(),
    skippedProviders: z.array(z.string().max(100)).max(30).optional(),
    targetReadingStatus: bookStatusEnum.optional(),
    sourceLabel: z.string().trim().max(300).nullable().optional(),
  })
  .strict();

export type StagedBookEditableFields = z.infer<
  typeof stagedBookEditableFieldsSchema
>;

/**
 * Single candidate book input accepted by `StagingService.stageBooks`.
 * Requires at least a non-empty `title` or a non-empty `isbn` (when only an ISBN
 * is supplied, auto-enrichment resolves title, author, and cover art from catalogs).
 */
export const stageBookInputItemSchema = stagedBookEditableFieldsSchema
  .extend({
    id: safeIdSchema.optional(),
    readingStatus: bookStatusEnum.optional(),
    sourceExternalId: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .refine(val => !val.includes('/') && !val.includes('\0'), {
        message: 'sourceExternalId cannot contain slashes or null bytes',
      })
      .optional(),
  })
  .strict()
  .refine(
    data =>
      Boolean(data.title && data.title.trim().length > 0) ||
      Boolean(data.isbn && data.isbn.trim().length > 0),
    {
      message: 'Either a book title or ISBN is required to stage a book',
    },
  );

export type StageBookInputItem = z.input<typeof stageBookInputItemSchema>;

export const STAGED_BOOK_EDITABLE_FIELD_NAMES = [
  'title',
  'author',
  'isbn',
  'coverUrl',
  'coverUrlRaw',
  'spineImageUrl',
  'pageCount',
  'publishedDate',
  'primaryGenre',
  'subgenres',
  'isCustomPrimary',
  'series',
  'format',
  'synopsis',
  'authorBio',
  'geoMetadata',
  'temporalMetadata',
  'coverCandidates',
  'sources',
  'fieldSources',
  'skippedProviders',
  'targetReadingStatus',
  'sourceLabel',
] as const;

export const stagedBookEditableFieldEnum = z.enum(
  STAGED_BOOK_EDITABLE_FIELD_NAMES,
);

export const stageBooksInputSchema = z
  .object({
    libraryId: safeIdSchema,
    books: z
      .array(stageBookInputItemSchema)
      .min(1, 'At least one book is required')
      .max(200, 'Maximum 200 books per staging batch'),
    source: stagedBookSourceEnum.optional().default('ui'),
    sourceLabel: z.string().trim().max(300).optional(),
    autoEnrich: z.boolean().optional().default(true),
    requestId: aipRequestIdSchema.optional(),
  })
  .strict();

export const batchCreateStagedBooksInputSchema = stageBooksInputSchema;

export type StageBooksInput = z.input<typeof stageBooksInputSchema>;
export type BatchCreateStagedBooksInput = StageBooksInput;

export const listStagedBooksInputSchema = z
  .object({
    libraryId: safeIdSchema,
    status: z
      .enum(['all', 'pending', 'approved', 'rejected'])
      .optional()
      .default('all'),
    pageSize: z.number().int().min(1).max(500).optional().default(250),
    pageToken: aipPageTokenSchema.optional(),
  })
  .strict();

export type ListStagedBooksInput = z.input<typeof listStagedBooksInputSchema>;

export const updateStagedBookInputSchema = z
  .object({
    libraryId: safeIdSchema,
    stagedBookId: safeIdSchema,
    updates: stagedBookEditableFieldsSchema,
  })
  .strict();

export type UpdateStagedBookInput = z.infer<typeof updateStagedBookInputSchema>;

/**
 * AIP-234 `stagedBooks.batchUpdate` item & request schemas (unifies single draft field edits,
 * `status: 'rejected'` rejection, and `status: 'pending'` restoration).
 */
export const batchUpdateStagedBookItemSchema = z
  .object({
    stagedBookId: safeIdSchema,
    status: z.enum(['pending', 'rejected']).optional(),
    updates: stagedBookEditableFieldsSchema.optional(),
    updateMask: z.array(stagedBookEditableFieldEnum).min(1).max(30).optional(),
  })
  .strict()
  .refine(data => data.status !== undefined || data.updates !== undefined, {
    message: 'Each item must specify status and/or updates',
  });

export type BatchUpdateStagedBookItem = z.infer<
  typeof batchUpdateStagedBookItemSchema
>;

export const batchUpdateStagedBooksInputSchema = z
  .object({
    libraryId: safeIdSchema,
    items: z
      .array(batchUpdateStagedBookItemSchema)
      .min(1, 'At least one staged book item is required')
      .max(100, 'Maximum 100 staged books per batch update'),
  })
  .strict();

export type BatchUpdateStagedBooksInput = z.infer<
  typeof batchUpdateStagedBooksInputSchema
>;

export const approveStagedBooksInputSchema = z
  .object({
    libraryId: safeIdSchema,
    stagedBookIds: z
      .array(safeIdSchema)
      .min(1, 'At least one staged book ID is required')
      .max(100, 'Maximum 100 staged books per approval batch'),
    overridesById: z
      .record(safeIdSchema, stagedBookEditableFieldsSchema)
      .optional(),
  })
  .strict();

export const batchApproveStagedBooksInputSchema = approveStagedBooksInputSchema;

export type ApproveStagedBooksInput = z.infer<
  typeof approveStagedBooksInputSchema
>;

export const rejectStagedBooksInputSchema = z
  .object({
    libraryId: safeIdSchema,
    stagedBookIds: z
      .array(safeIdSchema)
      .min(1, 'At least one staged book ID is required')
      .max(100, 'Maximum 100 staged books per rejection batch'),
  })
  .strict();

export type RejectStagedBooksInput = z.infer<
  typeof rejectStagedBooksInputSchema
>;

export const restoreStagedBooksInputSchema = z
  .object({
    libraryId: safeIdSchema,
    stagedBookIds: z
      .array(safeIdSchema)
      .min(1, 'At least one staged book ID is required')
      .max(100, 'Maximum 100 staged books per restore batch'),
  })
  .strict();

export type RestoreStagedBooksInput = z.infer<
  typeof restoreStagedBooksInputSchema
>;

export const clearResolvedStagedBooksInputSchema = z
  .object({
    libraryId: safeIdSchema,
  })
  .strict();

export const purgeStagedBooksInputSchema = clearResolvedStagedBooksInputSchema;

export type ClearResolvedStagedBooksInput = z.infer<
  typeof clearResolvedStagedBooksInputSchema
>;
export type PurgeStagedBooksInput = ClearResolvedStagedBooksInput;
