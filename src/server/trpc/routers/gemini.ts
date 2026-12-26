import {z} from 'zod';
import {router, protectedProcedure, aiProtectedProcedure} from '../trpc';
import {
  computePickOfTheDayBooksFingerprint,
  getCachedPickOfTheDay,
  setCachedPickOfTheDay,
} from '../../services/gemini/pickOfTheDayCache';
import type * as geminiServiceModule from '../../services/gemini';

type GeminiServiceModule = typeof geminiServiceModule;
let geminiServicePromise: Promise<GeminiServiceModule> | null = null;

function loadGeminiService(): Promise<GeminiServiceModule> {
  if (!geminiServicePromise) {
    geminiServicePromise = import('../../services/gemini');
  }
  return geminiServicePromise;
}

const ALLOWED_VISION_MIME_TYPES = z.enum([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const libraryBookInputSchema = z.object({
  title: z.string().trim().min(1).max(500),
  author: z.string().trim().max(500),
  primaryGenre: z.string().max(200).optional(),
  subgenres: z.array(z.string().max(200)).max(50).optional(),
});

const clusterInputSchema = z
  .array(
    z.object({
      id: z.number(),
      totalCount: z.number().int().min(0).max(50000).optional(),
      books: z
        .array(
          z.object({
            title: z.string().max(500),
            author: z.string().max(500).optional(),
            primaryGenre: z.string().max(200).optional(),
            synopsis: z.string().max(2000).optional(),
          }),
        )
        .max(2000),
    }),
  )
  .max(50);

export const geminiRouter = router({
  extractBooksFromImage: aiProtectedProcedure
    .input(
      z.object({
        base64Image: z
          .string()
          .min(1)
          .max(15 * 1024 * 1024, 'Image payload exceeds 15MB limit'),
        mimeType: ALLOWED_VISION_MIME_TYPES,
      }),
    )
    .mutation(async ({input}) => {
      const {extractBooksFromImage} = await loadGeminiService();
      return await extractBooksFromImage(input.base64Image, input.mimeType);
    }),

  extractBooksFromCsv: protectedProcedure
    .input(
      z.object({
        csvText: z
          .string()
          .min(1)
          .max(500_000, 'CSV payload exceeds 500KB limit'),
      }),
    )
    .mutation(async ({ctx, input}) => {
      const allowAiFallback = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      const {extractBooksFromCsv} = await loadGeminiService();
      return await extractBooksFromCsv(input.csvText, {allowAiFallback});
    }),

  generateLibraryHeroImage: aiProtectedProcedure
    .input(
      z.object({
        libraryName: z.string().trim().min(1).max(120),
        sampledThemes: z.array(z.string().trim().max(120)).max(8).optional(),
      }),
    )
    .mutation(async ({input}) => {
      const {generateLibraryHeroImage} = await loadGeminiService();
      return await generateLibraryHeroImage(
        input.libraryName,
        input.sampledThemes,
      );
    }),

  generateClusterThemes: aiProtectedProcedure
    .input(
      z.object({
        clusters: clusterInputSchema,
      }),
    )
    .mutation(async ({input}) => {
      const {generateClusterThemes} = await loadGeminiService();
      return await generateClusterThemes(input.clusters);
    }),

  getPickOfTheDay: aiProtectedProcedure
    .input(
      z.object({
        books: z
          .array(libraryBookInputSchema)
          .max(500, 'Maximum 500 books in context'),
      }),
    )
    .mutation(async ({ctx, input}) => {
      const fingerprint = computePickOfTheDayBooksFingerprint(input.books);
      const cached = await getCachedPickOfTheDay(ctx.user.uid, fingerprint);
      if (cached) {
        return cached;
      }
      const {getPickOfTheDay} = await loadGeminiService();
      const picks = await getPickOfTheDay(input.books);
      if (picks && picks.length > 0) {
        await setCachedPickOfTheDay(ctx.user.uid, fingerprint, picks);
      }
      return picks;
    }),

  generateBookInsights: aiProtectedProcedure
    .input(
      z.object({
        title: z.string().trim().min(1).max(500),
        author: z.string().trim().max(500).default('Unknown Author'),
        type: z.enum([
          'summary',
          'catchup',
          'similar',
          'authorBio',
          'synopsis',
        ]),
      }),
    )
    .mutation(async ({input}) => {
      const {generateBookInsights} = await loadGeminiService();
      return await generateBookInsights(input.title, input.author, input.type);
    }),
});
