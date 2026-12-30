import {z} from 'zod';
import {safeIdSchema, safeImageUrlSchema} from './common';

export const bookStatusEnum = z.enum([
  'unset',
  'want_to_read',
  'reading',
  'finished',
  'abandoned',
]);

export const readMarkerEnum = z.enum(['manual', 'bulk']);
export type ReadMarker = z.infer<typeof readMarkerEnum>;

export const ownershipStatusEnum = z.enum(['owned', 'unowned']);
export type OwnershipStatus = z.infer<typeof ownershipStatusEnum>;

export const geoMacroRegionEnum = z.enum([
  'North America',
  'Latin America & Caribbean',
  'Europe',
  'Middle East & North Africa',
  'Sub-Saharan Africa',
  'South & Central Asia',
  'East & Southeast Asia',
  'Oceania',
  'Polar & High Seas',
]);

export type GeoMacroRegion = z.infer<typeof geoMacroRegionEnum>;

export const geoCoordinatesSchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  })
  .strict();

export const geoSublocationSchema = z
  .object({
    name: z.string().min(1).max(200),
    adminLevel: z.enum(['city', 'state', 'region']),
    coordinates: geoCoordinatesSchema,
    rationale: z.string().max(1000).optional(),
  })
  .strict();

export const geoCountrySettingSchema = z
  .object({
    countryCode: z
      .string()
      .regex(/^[A-Z]{2}$/, 'countryCode must be a 2-letter uppercase ISO code'),
    name: z.string().min(1).max(150),
    macroRegion: geoMacroRegionEnum,
    coordinates: geoCoordinatesSchema,
    rationale: z.string().max(1000).optional(),
    sublocations: z.array(geoSublocationSchema).max(12),
  })
  .strict();

export const bookGeoMetadataSchema = z
  .object({
    isNonEarth: z.boolean(),
    countries: z.array(geoCountrySettingSchema).max(15),
    lastSyncedAt: z.string().max(100).optional(),
  })
  .strict();

export const bookTemporalMetadataSchema = z
  .object({
    isNonHistorical: z.boolean().optional(),
    startYear: z.number().nullable().optional(),
    endYear: z.number().nullable().optional(),
    eraName: z.string().max(300).nullable().optional(),
    rationale: z.string().max(2000).nullable().optional(),
    lastSyncedAt: z.string().max(100).nullable().optional(),
  })
  .strict();

export const clusterCoordinatesSchema = z
  .object({
    x: z.number(),
    y: z.number(),
    clusterId: z.number().optional(),
    clusterName: z.string().max(200).optional(),
    clusterThesis: z.string().max(600).optional(),
  })
  .strict();

export const readingStateKeyTypeEnum = z.enum(['book', 'ext']);
export type ReadingStateKeyType = z.infer<typeof readingStateKeyTypeEnum>;

/**
 * Deterministic stable lookup key for `/users/{userId}/readingStates/{stateKey}`:
 * - `book:<LIBRARY_ID>:<BOOK_ID>` for library-backed books (immutable across ISBN edits/enrichment).
 * - `ext:<IDENTIFIER>` for standalone unowned external editions without a library book record.
 */
export const readingStateKeySchema = z
  .string()
  .trim()
  .min(5)
  .max(280)
  .regex(
    /^(book:[a-zA-Z0-9_-]{1,128}:[a-zA-Z0-9_-]{1,128}|ext:[a-zA-Z0-9_-]{1,128})$/,
    'Reading state key must be book:<LIBRARY_ID>:<BOOK_ID> or ext:<IDENTIFIER>',
  );

/**
 * Accepts either a standard Firestore document ID (`safeIdSchema`) or a deterministic
 * reading state key (`book:...` or `ext:...`).
 */
export const safeBookOrStateIdSchema = z.union([
  safeIdSchema,
  readingStateKeySchema,
]);

/**
 * Slim `< 2KB` fallback book metadata stub embedded inside a user's reading state document.
 * Heavy prose (`synopsis`, `authorBio`), `subgenres`, `geoMetadata`, `temporalMetadata`, and
 * `clusterCoordinates` are strictly excluded and hydrated live from `/libraries/{libId}/books/{bookId}`.
 */
export const minimalBookStubSchema = z
  .object({
    title: z.string().max(300),
    author: z.string().max(300),
    isbn: z.string().max(64).optional(),
    cleanIsbn: z.string().max(64).optional(),
    coverUrl: safeImageUrlSchema.optional(),
    publishedDate: z.string().max(100).optional(),
    primaryGenre: z.string().max(200).optional(),
    series: z.string().max(200).optional(),
    format: z.enum(['physical', 'digital']).optional(),
    libraryId: safeIdSchema.optional(),
    libraryName: z.string().max(200).optional(),
    bookId: safeIdSchema.optional(),
    ownershipStatus: ownershipStatusEnum.optional(),
  })
  .strict();

export const userReadingStateBookSnapshotSchema = minimalBookStubSchema;

/**
 * Stored Firestore document schema for `/users/{userId}/readingStates/{stateKey}`.
 * Represents the exact on-disk structure persisted in Firestore.
 */
export const storedUserReadingStateDocSchema = z
  .object({
    id: readingStateKeySchema,
    userId: safeIdSchema,
    keyType: readingStateKeyTypeEnum,
    cleanIsbn: z.string().max(64).optional(),
    bookId: safeIdSchema.optional(),
    libraryId: safeIdSchema.optional(),
    status: bookStatusEnum.optional(),
    rating: z.number().min(1).max(5).optional(),
    reviewText: z.string().max(5000).optional(),
    reviewedAt: z.string().max(100).nullable().optional(),
    startedAt: z.string().max(100).nullable().optional(),
    finishedAt: z.string().max(100).nullable().optional(),
    readMarker: readMarkerEnum.nullable().optional(),
    readStatusReviewedAt: z.string().max(100).nullable().optional(),
    bookSnapshot: minimalBookStubSchema.optional(),
    lastClientMutationId: safeIdSchema.optional(),
    lastClientUpdatedAt: z.string().max(100).optional(),
    updatedAt: z.string().max(100).optional(),
  })
  .strict();

/**
 * Hydrated UserReadingState DTO returned to application callers.
 */
export const userReadingStateSchema = storedUserReadingStateDocSchema
  .extend({
    status: bookStatusEnum,
    bookSnapshot: minimalBookStubSchema,
  })
  .strict();

export {
  computeReadingStateKey,
  resolveReadingStateKeyType,
} from '../lib/readingStateKey';

export const readingStateViewEnum = z.enum(['DEFAULT', 'WITH_REVIEWS']);
export type ReadingStateView = z.infer<typeof readingStateViewEnum>;

export const listReadingStatesInputSchema = z
  .object({
    status: z
      .enum(['all', 'want_to_read', 'reading', 'finished', 'abandoned'])
      .optional()
      .default('all'),
    view: readingStateViewEnum.optional().default('DEFAULT'),
  })
  .strict()
  .optional();

export type ListReadingStatesInput = z.input<
  typeof listReadingStatesInputSchema
>;

export const externalReadingBookInputSchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    author: z.string().trim().max(500).optional(),
    isbn: z.string().trim().max(64).optional(),
    coverUrl: safeImageUrlSchema.optional(),
    publishedDate: z.string().trim().max(100).optional(),
    primaryGenre: z.string().trim().max(200).optional(),
    subgenres: z.array(z.string().trim().max(200)).max(50).optional(),
    synopsis: z.string().max(50000).optional(),
    authorBio: z.string().max(50000).optional(),
    series: z.string().trim().max(300).optional(),
    format: z.enum(['physical', 'digital']).optional(),
  })
  .strict();

export type ExternalReadingBookInput = z.infer<
  typeof externalReadingBookInputSchema
>;

/**
 * Unified AIP-134 (`allowMissing: true`) upsert schema for `/users/me/readingStates/{stateKey}`.
 * Replaces the 3 separate legacy procedures (`book.updateStatus`, `book.recordReadSwipeReview`,
 * and `readingTracker.trackBook`).
 */
export const upsertReadingStateInputSchema = z
  .object({
    libraryId: safeIdSchema.optional(),
    bookId: safeBookOrStateIdSchema.optional(),
    targetLibraryId: safeIdSchema.optional(),
    externalBook: externalReadingBookInputSchema.optional(),
    status: bookStatusEnum.optional(),
    rating: z.number().min(1).max(5).optional(),
    reviewText: z.string().max(5000).optional(),
    readMarker: readMarkerEnum.optional(),
    recordSwipeReview: z.boolean().optional(),
    swipeReviewedAt: z.string().max(100).nullable().optional(),
    startedAt: z.string().max(100).nullable().optional(),
    finishedAt: z.string().max(100).nullable().optional(),
    clientMutationId: safeIdSchema.optional(),
    clientUpdatedAt: z.string().max(100).optional(),
    bookSnapshot: minimalBookStubSchema.optional(),
  })
  .strict()
  .refine(
    data =>
      Boolean(data.libraryId && data.bookId) ||
      Boolean(data.externalBook && data.externalBook.title),
    {
      message:
        'Provide either (libraryId + bookId) for an existing book or externalBook for a newly tracked book',
    },
  )
  .refine(
    data =>
      data.status !== undefined ||
      data.rating !== undefined ||
      data.recordSwipeReview === true ||
      data.swipeReviewedAt !== undefined,
    {
      message:
        'At least one reading state update (status, rating, or swipe review marker) is required',
    },
  );

export type UpsertReadingStateInput = z.input<
  typeof upsertReadingStateInputSchema
>;

/**
 * AIP-234 batch reading state update schema (`viewer`-accessible on library books).
 */
export const batchUpdateReadingStatesInputSchema = z
  .object({
    libraryId: safeIdSchema,
    bookIds: z.array(safeBookOrStateIdSchema).min(1).max(500),
    status: bookStatusEnum,
    readMarker: readMarkerEnum.nullable().optional(),
  })
  .strict();

export type BatchUpdateReadingStatesInput = z.infer<
  typeof batchUpdateReadingStatesInputSchema
>;

export type GeoCoordinates = z.infer<typeof geoCoordinatesSchema>;
export type GeoSublocation = z.infer<typeof geoSublocationSchema>;
export type GeoCountrySetting = z.infer<typeof geoCountrySettingSchema>;
export type BookGeoMetadata = z.infer<typeof bookGeoMetadataSchema>;
export type BookTemporalMetadata = z.infer<typeof bookTemporalMetadataSchema>;
export type ClusterCoordinates = z.infer<typeof clusterCoordinatesSchema>;
export type MinimalBookStub = z.infer<typeof minimalBookStubSchema>;
export type UserReadingStateBookSnapshot = MinimalBookStub;
export type StoredUserReadingStateDoc = z.infer<
  typeof storedUserReadingStateDocSchema
>;
export type UserReadingState = z.infer<typeof userReadingStateSchema>;
