import {z} from 'zod';
import type {
  BookDetails,
  UnifiedExternalSearchMatch,
  UnifiedLibrarySearchMatch,
} from '../../../types';
import type * as catalogModule from '../../services/catalog';
import type * as geminiServiceModule from '../../services/gemini';
import {searchUnifiedCatalog} from '../../services/reading-tracker';
import {aiProtectedProcedure, protectedProcedure, router} from '../trpc';

type CatalogModule = typeof catalogModule;
let catalogModulePromise: Promise<CatalogModule> | null = null;

function loadCatalogModule(): Promise<CatalogModule> {
  if (!catalogModulePromise) {
    catalogModulePromise = import('../../services/catalog');
  }
  return catalogModulePromise;
}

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

export const catalogSearchInputSchema = z
  .object({
    query: z.string().trim().max(500).optional(),
    isbn: z.string().trim().max(64).optional(),
    title: z.string().trim().max(500).optional(),
    author: z.string().trim().max(500).optional(),
    includeLibraries: z.boolean().optional().default(false),
    pageSize: z.number().int().min(1).max(30).optional(),
    priority: z.enum(['INTERACTIVE', 'BATCH']).optional(),
    verifyCovers: z.boolean().optional(),
  })
  .strict()
  .refine(
    data =>
      Boolean(data.query && data.query.length > 0) ||
      Boolean(data.isbn && data.isbn.length > 0) ||
      Boolean(data.title && data.title.length > 0),
    {
      message: 'At least one of query, isbn, or title is required',
    },
  );

export interface CatalogSearchResponse {
  books: Array<BookDetails & Partial<UnifiedExternalSearchMatch>>;
  libraryMatches?: UnifiedLibrarySearchMatch[];
}

export const catalogRouter = router({
  search: protectedProcedure
    .input(catalogSearchInputSchema)
    .query(async ({ctx, input}): Promise<CatalogSearchResponse> => {
      if (input.includeLibraries) {
        const unifiedQuery = (
          input.query ||
          input.isbn ||
          [input.title, input.author].filter(Boolean).join(' ')
        ).trim();
        const unified = await searchUnifiedCatalog(
          ctx.user.uid,
          ctx.user.email,
          unifiedQuery,
        );
        return {
          books: unified.externalMatches,
          libraryMatches: unified.libraryMatches,
        };
      }

      const {catalogOrchestrator} = await loadCatalogModule();
      const priority = input.priority ?? 'INTERACTIVE';

      if (input.isbn && !input.title && !input.query) {
        const match = await catalogOrchestrator.searchByIsbn(input.isbn, {
          priority,
          verifyCovers: input.verifyCovers ?? true,
        });
        return {
          books: match ? [match] : [],
        };
      }

      if (input.title) {
        const result = await catalogOrchestrator.searchByQuery(
          {
            title: input.title,
            author: input.author || undefined,
            isbn: input.isbn,
            limit: input.pageSize ?? 10,
          },
          {
            priority,
            verifyCovers: input.verifyCovers ?? true,
          },
        );
        return {books: result.books};
      }

      const result = await catalogOrchestrator.searchByQuery(
        {
          rawQuery: input.query || '',
          limit: input.pageSize ?? 15,
        },
        {
          priority,
          verifyCovers: input.verifyCovers ?? false,
        },
      );
      return {books: result.books};
    }),

  listCoverCandidates: protectedProcedure
    .input(
      z
        .object({
          isbn: z.string().trim().max(64).optional(),
          title: z.string().trim().max(500).optional(),
          author: z.string().trim().max(500).optional(),
        })
        .strict(),
    )
    .query(async ({input}) => {
      const {catalogOrchestrator} = await loadCatalogModule();
      return await catalogOrchestrator.fetchCoverCandidates(
        {
          isbn: input.isbn,
          title: input.title,
          author: input.author,
        },
        {
          priority: 'INTERACTIVE',
          verifyCovers: true,
        },
      );
    }),

  parseShelfImage: aiProtectedProcedure
    .input(
      z
        .object({
          base64Image: z
            .string()
            .min(1)
            .max(15 * 1024 * 1024, 'Image payload exceeds 15MB limit'),
          mimeType: ALLOWED_VISION_MIME_TYPES,
        })
        .strict(),
    )
    .mutation(async ({input}) => {
      const {extractBooksFromImage} = await loadGeminiService();
      const books = await extractBooksFromImage(
        input.base64Image,
        input.mimeType,
      );
      return {books};
    }),

  parseCsv: protectedProcedure
    .input(
      z
        .object({
          csvText: z
            .string()
            .min(1)
            .max(500_000, 'CSV payload exceeds 500KB limit'),
        })
        .strict(),
    )
    .mutation(async ({ctx, input}) => {
      const allowAiFallback = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      const {extractBooksFromCsv} = await loadGeminiService();
      const books = await extractBooksFromCsv(input.csvText, {
        allowAiFallback,
      });
      return {books};
    }),
});
