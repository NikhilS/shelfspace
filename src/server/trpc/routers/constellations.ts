import {z} from 'zod';
import {
  getConstellationInputSchema,
  saveConstellationTopologyInputSchema,
} from '../../../schemas/constellation';
import {
  getConstellationTopology,
  saveConstellationTopology,
} from '../../services/book';
import type * as geminiServiceModule from '../../services/gemini';
import {verifyLibraryAccess} from '../../services/library';
import {aiProtectedProcedure, protectedProcedure, router} from '../trpc';

type GeminiServiceModule = typeof geminiServiceModule;
let geminiServicePromise: Promise<GeminiServiceModule> | null = null;

function loadGeminiService(): Promise<GeminiServiceModule> {
  if (!geminiServicePromise) {
    geminiServicePromise = import('../../services/gemini');
  }
  return geminiServicePromise;
}

const clusterInputSchema = z
  .array(
    z
      .object({
        id: z.number(),
        totalCount: z.number().int().min(0).max(50000).optional(),
        books: z
          .array(
            z
              .object({
                title: z.string().max(500),
                author: z.string().max(500).optional(),
                primaryGenre: z.string().max(200).optional(),
                synopsis: z.string().max(2000).optional(),
              })
              .strict(),
          )
          .max(2000),
      })
      .strict(),
  )
  .max(50);

export const constellationsRouter = router({
  get: protectedProcedure
    .input(getConstellationInputSchema)
    .query(async ({ctx, input}) => {
      const libraryId = input?.libraryId;
      if (libraryId) {
        const allowAdminOverride =
          ctx.allowAdminOverride ??
          Boolean(ctx.isAdmin && ctx.authSource !== 'oauth');
        await verifyLibraryAccess(
          ctx.user.uid,
          ctx.user.email,
          libraryId,
          'viewer',
          {allowAdminOverride},
        );
      }
      return await getConstellationTopology(
        ctx.user.uid,
        libraryId ? {libraryId} : undefined,
      );
    }),

  save: protectedProcedure
    .input(saveConstellationTopologyInputSchema)
    .mutation(async ({ctx, input}) => {
      if (input.libraryId) {
        const allowAdminOverride =
          ctx.allowAdminOverride ??
          Boolean(ctx.isAdmin && ctx.authSource !== 'oauth');
        await verifyLibraryAccess(
          ctx.user.uid,
          ctx.user.email,
          input.libraryId,
          'editor',
          {allowAdminOverride},
        );
      }
      return await saveConstellationTopology(ctx.user.uid, input);
    }),

  generateThemes: aiProtectedProcedure
    .input(
      z
        .object({
          clusters: clusterInputSchema,
        })
        .strict(),
    )
    .mutation(async ({input}) => {
      const {generateClusterThemes} = await loadGeminiService();
      const themes = await generateClusterThemes(input.clusters);
      return {themes};
    }),
});
