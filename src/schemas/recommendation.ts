import {z} from 'zod';
import {safeIdSchema, safeImageUrlSchema} from './common';

export const recommendationSourceSchema = z.enum([
  'ai_curator',
  'catalog_graph',
  'shelf',
]);

export type RecommendationSource = z.infer<typeof recommendationSourceSchema>;

export const recommendationCategoryFilterSchema = z.enum([
  'all',
  'discover',
  'from_shelves',
  'series_and_authors',
]);

export type RecommendationCategoryFilter = z.infer<
  typeof recommendationCategoryFilterSchema
>;

export const recommendationMoodSchema = z.enum([
  'balanced',
  'recent_streak',
  'short_read',
  'something_different',
]);

export type RecommendationMood = z.infer<typeof recommendationMoodSchema>;

export const bookRecommendationItemSchema = z.object({
  id: z.string().trim().min(1).max(300),
  title: z.string().trim().min(1).max(500),
  author: z.string().trim().min(1).max(500),
  isbn: z.string().trim().max(64).optional(),
  coverUrl: safeImageUrlSchema.optional(),
  publishedDate: z.string().trim().max(100).optional(),
  primaryGenre: z.string().trim().max(200).optional(),
  subgenres: z.array(z.string().trim().max(200)).max(50).optional(),
  synopsis: z.string().max(50000).optional(),
  series: z.string().trim().max(300).optional(),
  source: recommendationSourceSchema,
  reason: z.string().trim().min(1).max(2000),
  matchTag: z.string().trim().min(1).max(200),
  libraryId: safeIdSchema.optional(),
  libraryName: z.string().trim().max(200).optional(),
  bookId: safeIdSchema.optional(),
  readingStatus: z.enum(['unset', 'want_to_read']).optional(),
});

export type BookRecommendationItem = z.infer<
  typeof bookRecommendationItemSchema
>;

export const getRecommendationsInputSchema = z
  .object({
    filter: recommendationCategoryFilterSchema.optional().default('all'),
    mood: recommendationMoodSchema.optional().default('balanced'),
    limit: z.number().int().min(1).max(24).optional().default(12),
    includeAi: z.boolean().optional().default(true),
    refreshSeed: z.number().int().min(0).max(1000000).optional().default(0),
  })
  .optional();

export type GetRecommendationsInput = z.infer<
  typeof getRecommendationsInputSchema
>;

export const dismissRecommendationInputSchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    author: z.string().trim().max(500).optional(),
    isbn: z.string().trim().max(64).optional(),
  })
  .strict();

export type DismissRecommendationInput = z.infer<
  typeof dismissRecommendationInputSchema
>;

export const dismissRecommendationOutputSchema = z
  .object({
    success: z.literal(true),
    dismissedKey: z.string().min(1).max(400),
  })
  .strict();

export type DismissRecommendationOutput = z.infer<
  typeof dismissRecommendationOutputSchema
>;

export const getRecommendationsOutputSchema = z.object({
  items: z.array(bookRecommendationItemSchema),
  tasteSummary: z.object({
    topGenres: z.array(z.string()),
    topAuthors: z.array(z.string()),
    activeSeries: z.array(z.string()),
    recentMomentumTitles: z.array(z.string()).optional(),
    finishedCount: z.number().int().nonnegative(),
    unreadShelfCount: z.number().int().nonnegative(),
  }),
});

export type GetRecommendationsOutput = z.infer<
  typeof getRecommendationsOutputSchema
>;

/**
 * Stored Firestore document schema for `/users/{userId}/computed/recommendations`.
 * Caches computed taste recommendations for 15 minutes keyed by filter, mood, and shelf fingerprint.
 */
export const storedRecommendationsCacheDocSchema = z
  .object({
    cacheKey: z.string().min(1).max(256),
    expiresAtMs: z.number().int().nonnegative(),
    payload: getRecommendationsOutputSchema,
    updatedAt: z.string().max(100),
  })
  .strict();

export type StoredRecommendationsCacheDoc = z.infer<
  typeof storedRecommendationsCacheDocSchema
>;
