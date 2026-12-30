import {z} from 'zod';
import {aipPageTokenSchema} from './aip';
import {bookGeoMetadataSchema, bookTemporalMetadataSchema} from './book';
import {safeIdSchema} from './common';
import {bookStatusEnum, readMarkerEnum} from './readingState';

/**
 * AIP-157 resource view projection for public knowledge-base endpoints.
 * `BASIC` keeps payloads compact (~250 B/book) for LLM context efficiency;
 * `FULL` includes heavy synopses, author bios, story geography/eras, and full reviews.
 */
export const publicKnowledgeViewEnum = z.enum(['BASIC', 'FULL']);
export type PublicKnowledgeView = z.infer<typeof publicKnowledgeViewEnum>;

export const publicBookResourceNameSchema = z
  .string()
  .regex(
    /^libraries\/[a-zA-Z0-9_-]+\/books\/[a-zA-Z0-9_-]+$/,
    'Expected AIP-122 resource name libraries/{libraryId}/books/{bookId}',
  );

export const publicReadingStateResourceNameSchema = z
  .string()
  .regex(
    /^users\/me\/readingStates\/[a-zA-Z0-9:_-]+$/,
    'Expected AIP-122 resource name users/me/readingStates/{stateKey}',
  );

export const publicOwnReviewProjectionSchema = z
  .object({
    rating: z.number().int().min(1).max(5),
    text: z.string().max(5000),
    updatedAt: z.string().max(100),
  })
  .strict();

export type PublicOwnReviewProjection = z.infer<
  typeof publicOwnReviewProjectionSchema
>;

/**
 * PII-free public representation of a book owned by the authenticated user
 * (residing in a non-virtual library where callerRole is `owner` or `editor`).
 */
export const publicBookResourceSchema = z
  .object({
    name: publicBookResourceNameSchema,
    id: safeIdSchema,
    libraryId: safeIdSchema,
    libraryDisplayName: z.string().trim().min(1).max(200),
    title: z.string().min(1).max(500),
    author: z.string().min(1).max(500),
    isbn: z.string().max(64).optional(),
    publishedDate: z.string().max(100).optional(),
    pageCount: z.number().int().min(1).max(50000).optional(),
    primaryGenre: z.string().max(200).optional(),
    subgenres: z.array(z.string().max(200)).max(50).optional(),
    series: z.string().max(300).optional(),
    format: z.enum(['physical', 'digital']).optional(),
    ownershipStatus: z.literal('owned'),
    addedAt: z.string().max(100).optional(),
    // Reading state overlay (included only when token also holds `reading:read`)
    readingStatus: bookStatusEnum.optional(),
    userRating: z.number().int().min(1).max(5).optional(),
    startedAt: z.string().max(100).nullable().optional(),
    finishedAt: z.string().max(100).nullable().optional(),
    readMarker: readMarkerEnum.nullable().optional(),
    ownReview: publicOwnReviewProjectionSchema.optional(),
    // FULL view fields (AIP-157)
    coverUrl: z.string().max(2048).optional(),
    synopsis: z.string().max(50000).optional(),
    authorBio: z.string().max(20000).optional(),
    geoMetadata: bookGeoMetadataSchema.nullable().optional(),
    temporalMetadata: bookTemporalMetadataSchema.nullable().optional(),
  })
  .strict();

export type PublicBookResource = z.infer<typeof publicBookResourceSchema>;

export const publicBookOrderByEnum = z.enum([
  'addedAt desc',
  'title asc',
  'author asc',
]);
export type PublicBookOrderBy = z.infer<typeof publicBookOrderByEnum>;

export const publicListBooksQuerySchema = z
  .object({
    view: publicKnowledgeViewEnum.optional().default('BASIC'),
    author: z.string().trim().min(1).max(200).optional(),
    primaryGenre: z.string().trim().min(1).max(200).optional(),
    series: z.string().trim().min(1).max(200).optional(),
    isbn: z.string().trim().min(4).max(64).optional(),
    format: z.enum(['physical', 'digital']).optional(),
    readingStatus: bookStatusEnum.optional(),
    orderBy: publicBookOrderByEnum.optional().default('addedAt desc'),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(50),
    pageToken: aipPageTokenSchema.optional(),
  })
  .strict();

export type PublicListBooksQuery = z.input<typeof publicListBooksQuerySchema>;

export const publicListBooksResponseSchema = z
  .object({
    books: z.array(publicBookResourceSchema),
    nextPageToken: z.string().optional(),
    totalCount: z.number().int().min(0),
  })
  .strict();

export type PublicListBooksResponse = z.infer<
  typeof publicListBooksResponseSchema
>;

export const publicGetBookQuerySchema = z
  .object({
    view: publicKnowledgeViewEnum.optional().default('FULL'),
  })
  .strict();

export const publicSearchScopeEnum = z.enum(['all', 'owned', 'read']);
export type PublicSearchScope = z.infer<typeof publicSearchScopeEnum>;

export const publicSearchPersonalBooksQuerySchema = z
  .object({
    query: z.string().trim().min(1, 'query is required').max(200),
    scope: publicSearchScopeEnum.optional().default('all'),
    pageSize: z.coerce.number().int().min(1).max(50).optional().default(20),
  })
  .strict();

export type PublicSearchPersonalBooksQuery = z.input<
  typeof publicSearchPersonalBooksQuerySchema
>;

export const publicSearchReadingStateSummarySchema = z
  .object({
    name: publicReadingStateResourceNameSchema,
    status: bookStatusEnum,
    rating: z.number().int().min(1).max(5).optional(),
    startedAt: z.string().max(100).nullable().optional(),
    finishedAt: z.string().max(100).nullable().optional(),
    readMarker: readMarkerEnum.nullable().optional(),
    reviewExcerpt: z.string().max(300).optional(),
  })
  .strict();

export const publicPersonalBookSearchMatchSchema = z
  .object({
    bookName: publicBookResourceNameSchema.optional(),
    title: z.string().min(1).max(500),
    author: z.string().min(1).max(500),
    isbn: z.string().max(64).optional(),
    publishedDate: z.string().max(100).optional(),
    primaryGenre: z.string().max(200).optional(),
    series: z.string().max(300).optional(),
    format: z.enum(['physical', 'digital']).optional(),
    owned: z.boolean(),
    libraryName: z
      .string()
      .regex(/^libraries\/[a-zA-Z0-9_-]+$/)
      .optional(),
    libraryDisplayName: z.string().max(200).optional(),
    readingState: publicSearchReadingStateSummarySchema.optional(),
  })
  .strict();

export type PublicPersonalBookSearchMatch = z.infer<
  typeof publicPersonalBookSearchMatchSchema
>;

export const publicSearchPersonalBooksResponseSchema = z
  .object({
    matches: z.array(publicPersonalBookSearchMatchSchema),
    totalCount: z.number().int().min(0),
  })
  .strict();

export type PublicSearchPersonalBooksResponse = z.infer<
  typeof publicSearchPersonalBooksResponseSchema
>;

export const publicReadingStateBookRefSchema = z
  .object({
    bookName: publicBookResourceNameSchema.optional(),
    libraryId: safeIdSchema.optional(),
    libraryDisplayName: z.string().max(200).optional(),
    title: z.string().min(1).max(500),
    author: z.string().min(1).max(500),
    isbn: z.string().max(64).optional(),
    publishedDate: z.string().max(100).optional(),
    primaryGenre: z.string().max(200).optional(),
    subgenres: z.array(z.string().max(200)).max(50).optional(),
    series: z.string().max(300).optional(),
    format: z.enum(['physical', 'digital']).optional(),
    synopsis: z.string().max(50000).optional(),
  })
  .strict();

export const publicReadingStateResourceSchema = z
  .object({
    name: publicReadingStateResourceNameSchema,
    stateKey: z.string().min(1).max(256),
    status: z.enum(['want_to_read', 'reading', 'finished', 'abandoned']),
    rating: z.number().int().min(1).max(5).optional(),
    startedAt: z.string().max(100).nullable().optional(),
    finishedAt: z.string().max(100).nullable().optional(),
    readMarker: readMarkerEnum.nullable().optional(),
    owned: z.boolean(),
    book: publicReadingStateBookRefSchema,
    reviewExcerpt: z.string().max(300).optional(),
    reviewText: z.string().max(5000).optional(),
    reviewedAt: z.string().max(100).optional(),
    updatedAt: z.string().max(100),
  })
  .strict();

export type PublicReadingStateResource = z.infer<
  typeof publicReadingStateResourceSchema
>;

export const publicReadingStateOrderByEnum = z.enum([
  'recent',
  'rating desc',
  'updatedAt desc',
]);

const booleanQueryParamSchema = z.preprocess(val => {
  if (val === 'true' || val === true) {
    return true;
  }
  if (val === 'false' || val === false) {
    return false;
  }
  return val;
}, z.boolean());

export const publicListReadingStatesQuerySchema = z
  .object({
    status: z
      .enum(['all', 'want_to_read', 'reading', 'finished', 'abandoned'])
      .optional()
      .default('all'),
    minRating: z.coerce.number().int().min(1).max(5).optional(),
    hasReview: booleanQueryParamSchema.optional(),
    ownership: z.enum(['all', 'owned', 'unowned']).optional().default('all'),
    finishedAfter: z.string().trim().min(4).max(100).optional(),
    finishedBefore: z.string().trim().min(4).max(100).optional(),
    view: publicKnowledgeViewEnum.optional().default('BASIC'),
    orderBy: publicReadingStateOrderByEnum.optional().default('recent'),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(50),
    pageToken: aipPageTokenSchema.optional(),
  })
  .strict();

export type PublicListReadingStatesQuery = z.input<
  typeof publicListReadingStatesQuerySchema
>;

export const publicListReadingStatesResponseSchema = z
  .object({
    readingStates: z.array(publicReadingStateResourceSchema),
    nextPageToken: z.string().optional(),
    totalCount: z.number().int().min(0),
    counts: z
      .object({
        all: z.number().int().min(0),
        want_to_read: z.number().int().min(0),
        reading: z.number().int().min(0),
        finished: z.number().int().min(0),
        abandoned: z.number().int().min(0),
      })
      .strict(),
  })
  .strict();

export type PublicListReadingStatesResponse = z.infer<
  typeof publicListReadingStatesResponseSchema
>;

export const publicProfileBookHighlightSchema = z
  .object({
    bookName: publicBookResourceNameSchema.optional(),
    readingStateName: publicReadingStateResourceNameSchema,
    title: z.string().min(1).max(500),
    author: z.string().min(1).max(500),
    primaryGenre: z.string().max(200).optional(),
    rating: z.number().int().min(1).max(5).optional(),
    startedAt: z.string().max(100).nullable().optional(),
    finishedAt: z.string().max(100).nullable().optional(),
    owned: z.boolean(),
    reviewExcerpt: z.string().max(300).optional(),
  })
  .strict();

export const publicProfileThemeSummarySchema = z
  .object({
    id: z.number().int().min(0),
    name: z.string().min(1).max(200),
    thesis: z.string().max(600),
    bookCount: z.number().int().min(0),
    sampleTitles: z.array(z.string().max(500)).max(6),
  })
  .strict();

export const publicReaderProfileSchema = z
  .object({
    name: z.literal('users/me/readingProfile'),
    displayName: z.string().max(200),
    username: z.string().max(64).optional(),
    summary: z
      .object({
        ownedLibraryCount: z.number().int().min(0).optional(),
        ownedBookCount: z.number().int().min(0).optional(),
        readingCount: z.number().int().min(0),
        finishedCount: z.number().int().min(0),
        wantToReadCount: z.number().int().min(0),
        abandonedCount: z.number().int().min(0),
        reviewedCount: z.number().int().min(0),
      })
      .strict(),
    currentlyReading: z.array(publicProfileBookHighlightSchema).max(20),
    recentActivity: z.array(publicProfileBookHighlightSchema).max(15),
    allTimeFavorites: z.array(publicProfileBookHighlightSchema).max(15),
    tasteSignals: z
      .object({
        topGenres: z.array(z.string().max(200)).max(15),
        recentGenres: z.array(z.string().max(200)).max(15),
        topSubgenres: z.array(z.string().max(200)).max(15),
        topAuthors: z.array(z.string().max(200)).max(15),
        recentAuthors: z.array(z.string().max(200)).max(15),
        activeSeries: z
          .array(
            z
              .object({
                seriesName: z.string().max(300),
                maxVolume: z.number().int().min(0),
                author: z.string().max(200),
              })
              .strict(),
          )
          .max(10),
        dislikedGenres: z.array(z.string().max(200)).max(10),
        dislikedAuthors: z.array(z.string().max(200)).max(10),
      })
      .strict(),
    themes: z.array(publicProfileThemeSummarySchema).max(20),
    updatedAt: z.string().max(100),
  })
  .strict();

export type PublicReaderProfile = z.infer<typeof publicReaderProfileSchema>;

export const publicConstellationBookRefSchema = z
  .object({
    bookName: publicBookResourceNameSchema.optional(),
    title: z.string().min(1).max(500),
    author: z.string().min(1).max(500),
    primaryGenre: z.string().max(200).optional(),
    rating: z.number().int().min(1).max(5).optional(),
    readingStatus: bookStatusEnum.optional(),
  })
  .strict();

export const publicReadingConstellationSchema = z
  .object({
    name: z.literal('users/me/constellation'),
    available: z.boolean(),
    bookCount: z.number().int().min(0),
    updatedAt: z.string().max(100).optional(),
    clusters: z
      .array(
        z
          .object({
            id: z.number().int().min(0),
            name: z.string().min(1).max(200),
            thesis: z.string().max(600),
            bookCount: z.number().int().min(0),
            books: z.array(publicConstellationBookRefSchema).max(100),
          })
          .strict(),
      )
      .max(30),
  })
  .strict();

export type PublicReadingConstellation = z.infer<
  typeof publicReadingConstellationSchema
>;
