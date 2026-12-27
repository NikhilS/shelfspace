import {z} from 'zod';
import {safeIdSchema, safeImageUrlSchema, safeUrlSchema} from './common';
import {
  bookStatusEnum,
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

export const bookMutableFieldsSchema = z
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
    primaryGenreLower: z.string().trim().max(200).optional(),
    missingFlags: z.array(z.string().trim().max(40)).max(16).optional(),
    subgenres: z.array(z.string().trim().max(200)).max(50).optional(),
    isCustomPrimary: z.boolean().optional(),
    series: z.string().trim().max(300).nullable().optional(),
    format: z.enum(['physical', 'digital']).optional(),
    ownershipStatus: ownershipStatusEnum.optional(),
    readingStatus: bookStatusEnum.optional(),
    synopsis: z.string().max(50000).nullable().optional(),
    authorBio: z.string().max(50000).nullable().optional(),
    embedding: z.array(z.number()).max(4096).nullable().optional(),
    clusterCoordinates: clusterCoordinatesSchema.nullable().optional(),
    geoMetadata: bookGeoMetadataSchema.nullable().optional(),
    temporalMetadata: bookTemporalMetadataSchema
      .partial()
      .nullable()
      .optional(),
    enrichmentStatus: bookEnrichmentStatusSchema.optional(),
    bookDetailsMetadata: bookDetailsMetadataSchema.optional(),
    cleanIsbn: z.string().trim().max(64).optional(),
    dedupeKey: z.string().trim().max(1000).optional(),
    searchTokens: z.array(z.string().trim().max(100)).max(60).optional(),
    coverCandidates: z.array(coverCandidateSchema).max(50).optional(),
    sources: z.array(z.string().max(100)).max(30).optional(),
    fieldSources: z.record(safeIdSchema, z.string().max(100)).optional(),
    skippedProviders: z.array(z.string().max(100)).max(30).optional(),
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

export const bookListSchema = z.object({
  libraryId: safeIdSchema,
  filters: z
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
      status: bookStatusEnum.optional(),
    })
    .optional(),
  limit: z.number().int().min(1).max(2000).optional().default(1000),
  cursor: safeIdSchema.optional(),
});

export const bookMergeDuplicatesSchema = z
  .object({
    libraryId: safeIdSchema,
    survivorBookId: safeIdSchema,
    duplicateBookIds: z
      .array(safeIdSchema)
      .min(1, 'At least one duplicateBookId is required')
      .max(100, 'Maximum 100 duplicateBookIds per merge'),
    mergedFields: z
      .object({
        title: z.string().trim().max(500).optional(),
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
        geoMetadata: bookGeoMetadataSchema.nullable().optional(),
        temporalMetadata: bookTemporalMetadataSchema
          .partial()
          .nullable()
          .optional(),
      })
      .strict(),
  })
  .strict();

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
export type BookMergeDuplicatesInput = z.infer<
  typeof bookMergeDuplicatesSchema
>;
