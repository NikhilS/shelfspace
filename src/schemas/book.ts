import {z} from 'zod';
import {
  aipPageTokenSchema,
  aipRequestIdSchema,
  libraryIdOrWildcardSchema,
} from './aip';
import {safeIdSchema, safeImageUrlSchema, safeUrlSchema} from './common';
import {
  bookStatusEnum,
  readMarkerEnum,
  ownershipStatusEnum,
  geoMacroRegionEnum,
  geoCoordinatesSchema,
  geoSublocationSchema,
  geoCountrySettingSchema,
  bookGeoMetadataSchema,
  bookTemporalMetadataSchema,
  clusterCoordinatesSchema,
  readingStateKeyTypeEnum,
  readingStateKeySchema,
  safeBookOrStateIdSchema,
  minimalBookStubSchema,
  userReadingStateBookSnapshotSchema,
  storedUserReadingStateDocSchema,
  userReadingStateSchema,
  computeReadingStateKey,
  resolveReadingStateKeyType,
  type ReadMarker,
  type ReadingStateKeyType,
  type OwnershipStatus,
  type GeoMacroRegion,
  type GeoCoordinates,
  type GeoSublocation,
  type GeoCountrySetting,
  type BookGeoMetadata,
  type BookTemporalMetadata,
  type ClusterCoordinates,
  type MinimalBookStub,
  type UserReadingStateBookSnapshot,
  type StoredUserReadingStateDoc,
  type UserReadingState,
} from './readingState';

export {
  bookStatusEnum,
  readMarkerEnum,
  ownershipStatusEnum,
  geoMacroRegionEnum,
  geoCoordinatesSchema,
  geoSublocationSchema,
  geoCountrySettingSchema,
  bookGeoMetadataSchema,
  bookTemporalMetadataSchema,
  clusterCoordinatesSchema,
  readingStateKeyTypeEnum,
  readingStateKeySchema,
  safeBookOrStateIdSchema,
  minimalBookStubSchema,
  userReadingStateBookSnapshotSchema,
  storedUserReadingStateDocSchema,
  userReadingStateSchema,
  computeReadingStateKey,
  resolveReadingStateKeyType,
  type ReadMarker,
  type ReadingStateKeyType,
  type OwnershipStatus,
  type GeoMacroRegion,
  type GeoCoordinates,
  type GeoSublocation,
  type GeoCountrySetting,
  type BookGeoMetadata,
  type BookTemporalMetadata,
  type ClusterCoordinates,
  type MinimalBookStub,
  type UserReadingStateBookSnapshot,
  type StoredUserReadingStateDoc,
  type UserReadingState,
};

export const enrichmentTypeStatusSchema = z.enum([
  'completed',
  'unsupported',
  'failed',
  'pending',
  'in_progress',
  'processing',
  'skipped',
]);

export const bookEnrichmentStatusSchema = z
  .object({
    geo: enrichmentTypeStatusSchema.optional(),
    temporal: enrichmentTypeStatusSchema.optional(),
    genre: enrichmentTypeStatusSchema.optional(),
    synopsis: enrichmentTypeStatusSchema.optional(),
    authorBio: enrichmentTypeStatusSchema.optional(),
    coverImage: enrichmentTypeStatusSchema.optional(),
    series: enrichmentTypeStatusSchema.optional(),
    embedding: enrichmentTypeStatusSchema.optional(),
    lastAttemptedAt: z.string().max(100).optional(),
  })
  .strict();

export const bookDetailsMetadataSchema = z
  .object({
    hasSynopsis: z.boolean().optional(),
    hasAuthorBio: z.boolean().optional(),
    hasEmbedding: z.boolean().optional(),
    hasClusterCoordinates: z.boolean().optional(),
  })
  .strict();

export const bookDetailsPayloadSchema = z
  .object({
    synopsis: z.string().max(50000).nullable().optional(),
    authorBio: z.string().max(50000).nullable().optional(),
    embedding: z.array(z.number()).max(4096).nullable().optional(),
    clusterCoordinates: clusterCoordinatesSchema.nullable().optional(),
    updatedAt: z.string().max(100).optional(),
  })
  .strict();

export const storedBookDetailsDocSchema = bookDetailsPayloadSchema;

export const storedReviewDocSchema = z
  .object({
    id: safeIdSchema,
    userId: safeIdSchema,
    userName: z.string().max(200),
    rating: z.number().min(1).max(5),
    text: z.string().max(5000),
    lastClientMutationId: safeIdSchema.optional(),
    lastClientUpdatedAt: z.string().max(100).optional(),
    createdAt: z.string().max(100).optional(),
    updatedAt: z.string().max(100).optional(),
  })
  .strict();

export const bookReviewRecordSchema = storedReviewDocSchema;

/**
 * Stored Firestore document schema for `/libraries/{libraryId}/tombstones/{bookId}`.
 * Persists hard-delete events across stateless multi-instance Cloud Run replicas.
 */
export const storedBookTombstoneDocSchema = z
  .object({
    id: safeIdSchema.optional(),
    bookId: safeIdSchema,
    deletedAtMs: z.number().int().nonnegative(),
    deletedBy: safeIdSchema.optional(),
    expiresAt: z.string().max(100).optional(),
    updatedAt: z.string().max(100).optional(),
  })
  .strict();

export const coverCandidateSchema = z
  .object({
    url: safeUrlSchema.refine(val => val.length > 0, {
      message: 'Cover candidate URL is required',
    }),
    source: z.string().min(1).max(100),
    resolutionTier: z.enum(['ultra', 'high', 'standard']).optional(),
    widthHint: z.number().optional(),
    label: z.string().max(200).optional(),
  })
  .strict();

/**
 * AIP-203 user-editable (`INPUT`) fields on a Book resource.
 * Excludes `OUTPUT_ONLY` server-derived Firestore index fields (`primaryGenreLower`,
 * `missingFlags`, `cleanIsbn`, `authorKey`, `dedupeKey`, `searchTokens`,
 * `bookDetailsMetadata`, `enrichmentStatus`, `embedding`, `clusterCoordinates`)
 * and per-user `readingStates` fields.
 */
export const BOOK_EDITABLE_FIELD_NAMES = [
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
  'ownershipStatus',
  'synopsis',
  'authorBio',
  'geoMetadata',
  'temporalMetadata',
  'coverCandidates',
  'sources',
  'fieldSources',
  'skippedProviders',
] as const;

export const bookEditableFieldEnum = z.enum(BOOK_EDITABLE_FIELD_NAMES);
export type BookEditableFieldName = z.infer<typeof bookEditableFieldEnum>;

export const bookEditableFieldsSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'title cannot be empty')
      .max(500)
      .optional(),
    author: z.string().trim().max(500).optional(),
    isbn: z.string().trim().max(64).optional(),
    coverUrl: safeUrlSchema.optional(),
    coverUrlRaw: safeUrlSchema.optional(),
    spineImageUrl: safeImageUrlSchema.optional(),
    pageCount: z.number().int().min(1).max(50000).optional(),
    publishedDate: z.string().trim().max(100).optional(),
    primaryGenre: z.string().trim().max(200).nullable().optional(),
    subgenres: z.array(z.string().trim().max(200)).max(50).optional(),
    isCustomPrimary: z.boolean().optional(),
    series: z.string().trim().max(300).nullable().optional(),
    format: z.enum(['physical', 'digital']).optional(),
    ownershipStatus: ownershipStatusEnum.optional(),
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
  })
  .strict();

export type BookEditableFields = z.infer<typeof bookEditableFieldsSchema>;

/**
 * Internal server write fields schema (extends `bookEditableFieldsSchema` for server-side
 * enrichment/partitioning pipelines; not exposed on client `books.update`).
 */
export const bookMutableFieldsSchema = bookEditableFieldsSchema
  .extend({
    primaryGenreLower: z.string().trim().max(200).optional(),
    missingFlags: z.array(z.string().trim().max(40)).max(16).optional(),
    readingStatus: bookStatusEnum.optional(),
    readMarker: readMarkerEnum.nullable().optional(),
    embedding: z.array(z.number()).max(4096).nullable().optional(),
    clusterCoordinates: clusterCoordinatesSchema.nullable().optional(),
    enrichmentStatus: bookEnrichmentStatusSchema.optional(),
    bookDetailsMetadata: bookDetailsMetadataSchema.optional(),
    cleanIsbn: z.string().trim().max(64).optional(),
    authorKey: z.string().trim().max(500).optional(),
    dedupeKey: z.string().trim().max(1000).optional(),
    searchTokens: z.array(z.string().trim().max(100)).max(60).optional(),
  })
  .strict();

export const bookCreateSchema = bookMutableFieldsSchema
  .extend({
    libraryId: safeIdSchema,
    id: safeIdSchema.optional(),
    bookId: safeIdSchema.optional(),
    title: z.string().trim().min(1, 'title is required').max(500),
    author: z.string().trim().max(500).default('Unknown Author'),
    format: z.enum(['physical', 'digital']).optional().default('physical'),
  })
  .strict();

/**
 * AIP-134 `books.update` input schema: accepts strictly user-editable `book` fields
 * and an optional explicit `updateMask`.
 */
export const bookAipUpdateSchema = z
  .object({
    libraryId: safeIdSchema,
    bookId: safeIdSchema,
    book: bookEditableFieldsSchema,
    updateMask: z.array(bookEditableFieldEnum).min(1).max(30).optional(),
  })
  .strict();

export type BookAipUpdateInput = z.infer<typeof bookAipUpdateSchema>;

export const bookUpdateSchema = z
  .object({
    libraryId: safeIdSchema,
    bookId: safeIdSchema,
    updates: bookMutableFieldsSchema,
  })
  .strict();

export const bookDeleteSchema = z
  .object({
    libraryId: safeIdSchema,
    bookId: safeIdSchema,
  })
  .strict();

/**
 * AIP-233 `books.batchCreate` item & request schemas.
 */
export const bookBatchCreateItemSchema = bookEditableFieldsSchema
  .extend({
    id: safeIdSchema.optional(),
    title: z.string().trim().min(1, 'title is required').max(500),
    author: z.string().trim().max(500).optional().default('Unknown Author'),
    format: z.enum(['physical', 'digital']).optional().default('physical'),
    readingStatus: bookStatusEnum.optional(),
    readMarker: readMarkerEnum.nullable().optional(),
  })
  .strict();

export type BookBatchCreateItem = z.input<typeof bookBatchCreateItemSchema>;

export const bookBatchCreateSchema = z
  .object({
    libraryId: safeIdSchema,
    books: z.array(bookBatchCreateItemSchema).min(1).max(2000),
    enrichOnCreate: z.boolean().optional(),
    requestId: aipRequestIdSchema.optional(),
  })
  .strict();

export type BookBatchCreateInput = z.input<typeof bookBatchCreateSchema>;

/**
 * AIP-235 `books.batchDelete` request schema.
 */
export const bookBatchDeleteSchema = z
  .object({
    libraryId: safeIdSchema,
    bookIds: z.array(safeIdSchema).min(1).max(2000),
  })
  .strict();

export type BookBatchDeleteInput = z.infer<typeof bookBatchDeleteSchema>;

/**
 * AIP-231 `books.batchGetDetails` query schema.
 */
export const bookBatchGetDetailsSchema = z
  .object({
    libraryId: safeIdSchema,
    bookIds: z.array(safeIdSchema).min(1).max(250),
    fields: z
      .array(
        z.enum(['synopsis', 'authorBio', 'embedding', 'clusterCoordinates']),
      )
      .min(1)
      .max(4)
      .optional(),
  })
  .strict();

export type BookBatchGetDetailsInput = z.infer<
  typeof bookBatchGetDetailsSchema
>;

/**
 * AIP-136 `books.sync` incremental delta sync query schema using single opaque `syncToken` / `pageToken`.
 */
export const bookSyncSchema = z
  .object({
    libraryId: safeIdSchema,
    syncToken: aipPageTokenSchema.optional(),
    pageToken: aipPageTokenSchema.optional(),
    knownCount: z.number().int().min(0).optional(),
  })
  .strict();

export type BookSyncInput = z.infer<typeof bookSyncSchema>;

export const reviewUpsertSchema = z
  .object({
    libraryId: safeIdSchema,
    bookId: safeBookOrStateIdSchema,
    rating: z.number().min(1).max(5).optional().default(5),
    text: z.string().trim().min(1, 'Review text is required').max(5000),
    clientMutationId: safeIdSchema.optional(),
    clientUpdatedAt: z.string().max(100).optional(),
    forceOverwrite: z.boolean().optional(),
  })
  .strict();

export type ReviewUpsertInput = z.input<typeof reviewUpsertSchema>;

export const bookBatchItemSchema = bookMutableFieldsSchema
  .extend({
    id: safeIdSchema.optional(),
    bookId: safeIdSchema.optional(),
    action: z.enum(['create', 'update', 'delete', 'upsert']).optional(),
    operation: z.enum(['create', 'update', 'delete', 'upsert']).optional(),
  })
  .strict();

export const bookBatchOperationSchema = z
  .object({
    type: z.enum(['create', 'update', 'delete', 'set']),
    bookId: safeIdSchema.optional(),
    data: bookMutableFieldsSchema
      .extend({
        id: safeIdSchema.optional(),
        bookId: safeIdSchema.optional(),
      })
      .strict()
      .optional(),
    merge: z.boolean().optional(),
  })
  .strict();

export const bookDetailsSchema = z.object({
  title: z.string(),
  author: z.string(),
  isbn: z.string(),
  coverUrl: safeUrlSchema,
  spineImageUrl: safeImageUrlSchema.optional(),
  pageCount: z.number().int().min(1).max(50000).optional(),
  publishedDate: z.string(),
  primaryGenre: z.string().optional(),
  subgenres: z.array(z.string()).optional(),
  isCustomPrimary: z.boolean().optional(),
  series: z.string().optional(),
  synopsis: z.string().optional(),
  authorBio: z.string().optional(),
  format: z.enum(['physical', 'digital']).optional(),
  coverCandidates: z.array(coverCandidateSchema).optional(),
  sources: z.array(z.string()).optional(),
  fieldSources: z.record(z.string(), z.string()).optional(),
  skippedProviders: z.array(z.string()).optional(),
});

export const bookBatchUpsertSchema = z
  .object({
    libraryId: safeIdSchema,
    books: z
      .array(bookBatchItemSchema)
      .max(5000, 'Maximum 5000 books per batch')
      .optional(),
    operations: z
      .array(bookBatchOperationSchema)
      .max(5000, 'Maximum 5000 operations per batch')
      .optional(),
    enrichOnCreate: z.boolean().optional(),
  })
  .strict()
  .refine(
    data =>
      (data.books && data.books.length > 0) ||
      (data.operations && data.operations.length > 0),
    {
      message:
        'Either books or operations array must be provided and non-empty',
    },
  );

export const bookListFilterSchema = z
  .object({
    missingMetadata: z
      .enum([
        'geo',
        'temporal',
        'genre',
        'synopsis',
        'authorBio',
        'coverImage',
        'series',
        'embedding',
      ])
      .optional(),
    primaryGenre: z.string().max(200).optional(),
    author: z.string().max(300).optional(),
    status: z.union([bookStatusEnum, z.literal('unread')]).optional(),
  })
  .strict();

/**
 * AIP-132 / AIP-158 / AIP-159 `books.list` input schema (`libraryId: '-'` reads across all accessible shelves).
 */
export const bookAipListSchema = z
  .object({
    libraryId: libraryIdOrWildcardSchema,
    filter: bookListFilterSchema.optional(),
    pageSize: z.number().int().min(1).max(2000).optional().default(1000),
    pageToken: aipPageTokenSchema.optional(),
  })
  .strict();

export type BookAipListInput = z.input<typeof bookAipListSchema>;

export const bookListSchema = z.object({
  libraryId: safeIdSchema,
  filters: bookListFilterSchema.optional(),
  limit: z.number().int().min(1).max(2000).optional().default(1000),
  cursor: safeIdSchema.optional(),
});

/**
 * Stored Firestore document schema for `/libraries/{libraryId}/books/{bookId}`.
 * Contains lightweight catalog metadata and search/dedupe/filter index fields.
 * Heavy prose/vector fields live in `bookDetails/{bookId}` and per-user reading state
 * lives in `/users/{userId}/readingStates/{stateKey}`.
 */
export const storedBookDocSchema = z
  .object({
    id: safeIdSchema,
    title: z.string().max(500),
    author: z.string().max(500),
    authorKey: z.string().max(500).optional(),
    isbn: z.string().max(64).optional(),
    cleanIsbn: z.string().max(64).optional(),
    dedupeKey: z.string().max(1000).optional(),
    searchTokens: z.array(z.string().max(100)).max(60).optional(),
    coverUrl: safeImageUrlSchema.optional(),
    coverUrlRaw: safeImageUrlSchema.optional(),
    spineImageUrl: safeImageUrlSchema.optional(),
    pageCount: z.number().int().min(1).max(50000).optional(),
    publishedDate: z.string().max(100).optional(),
    primaryGenre: z.string().max(200).nullable().optional(),
    primaryGenreLower: z.string().max(200).optional(),
    missingFlags: z.array(z.string().max(40)).max(16).optional(),
    subgenres: z.array(z.string().max(200)).max(50).optional(),
    isCustomPrimary: z.boolean().optional(),
    series: z.string().max(300).nullable().optional(),
    format: z.enum(['physical', 'digital']).optional(),
    ownershipStatus: ownershipStatusEnum.optional(),
    geoMetadata: bookGeoMetadataSchema.nullable().optional(),
    temporalMetadata: bookTemporalMetadataSchema
      .partial()
      .nullable()
      .optional(),
    enrichmentStatus: bookEnrichmentStatusSchema.optional(),
    bookDetailsMetadata: bookDetailsMetadataSchema.optional(),
    coverCandidates: z.array(coverCandidateSchema).max(50).optional(),
    sources: z.array(z.string().max(100)).max(30).optional(),
    fieldSources: z.record(safeIdSchema, z.string().max(100)).optional(),
    skippedProviders: z.array(z.string().max(100)).max(30).optional(),
    addedBy: z.string().max(128).nullable().optional(),
    addedAt: z.string().max(100).optional(),
    updatedAt: z.string().max(100).optional(),
  })
  .strict();

export type CoverCandidate = z.infer<typeof coverCandidateSchema>;
export type BookDetails = z.infer<typeof bookDetailsSchema>;
export type EnrichmentTypeStatus = z.infer<typeof enrichmentTypeStatusSchema>;
export type BookEnrichmentStatus = z.infer<typeof bookEnrichmentStatusSchema>;
export type BookDetailsMetadata = z.infer<typeof bookDetailsMetadataSchema>;
export type BookDetailsPayload = z.infer<typeof bookDetailsPayloadSchema>;
export type StoredBookDetailsDoc = z.infer<typeof storedBookDetailsDocSchema>;
export type StoredBookDoc = z.infer<typeof storedBookDocSchema>;
export type StoredReviewDoc = z.infer<typeof storedReviewDocSchema>;
export type BookReviewRecord = z.infer<typeof bookReviewRecordSchema>;
export type StoredBookTombstoneDoc = z.infer<
  typeof storedBookTombstoneDocSchema
>;

export type BookCreateInput = z.input<typeof bookCreateSchema>;
export type BookUpdateInput = z.infer<typeof bookUpdateSchema>;
export type BookDeleteInput = z.infer<typeof bookDeleteSchema>;
export type BookBatchUpsertInput = z.infer<typeof bookBatchUpsertSchema>;
export type BookListInput = z.input<typeof bookListSchema>;
