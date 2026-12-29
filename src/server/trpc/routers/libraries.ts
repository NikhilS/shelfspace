import {z} from 'zod';
import {applyUpdateMask} from '../../../schemas/aip';
import {safeIdSchema} from '../../../schemas/common';
import {
  libraryListSchema,
  libraryRenderHeroSchema,
  libraryResetMetadataSchema,
  libraryUpdateSchema,
  libraryUploadMediaSchema,
} from '../../../schemas/library';
import type {Library} from '../../../types';
import {
  createLibrary,
  deleteLibrary,
  getLibrary,
  getUserLibraries,
  renderLibraryHero,
  resetMetadata,
  updateLibrary,
  uploadImage,
} from '../../services/library';
import {libraryProcedure, protectedProcedure, router} from '../trpc';

export const librariesRouter = router({
  list: protectedProcedure
    .input(libraryListSchema)
    .query(async ({ctx, input}) => {
      const scopes = input?.scopes ?? ['owned', 'shared'];
      const isDefaultOwnedShared =
        scopes.length === 2 &&
        scopes.includes('owned') &&
        scopes.includes('shared') &&
        !scopes.includes('all');
      const allowAdminOverride =
        ctx.allowAdminOverride ??
        Boolean(ctx.isAdmin && ctx.authSource !== 'oauth');
      if (ctx.requestLoaders && isDefaultOwnedShared) {
        return await ctx.requestLoaders.getUserLibraries(
          ctx.user.uid,
          ctx.user.email,
          allowAdminOverride,
        );
      }
      return await getUserLibraries(
        ctx.user.uid,
        ctx.user.email,
        scopes,
        allowAdminOverride,
      );
    }),

  get: libraryProcedure('viewer')
    .input(z.object({libraryId: safeIdSchema}).strict())
    .query(async ({ctx, input}): Promise<Library> => {
      return await getLibrary(ctx.user.uid, ctx.user.email, input.libraryId, {
        skipAccessCheck: true,
        prefetchedData: ctx.libraryData,
        callerRole: ctx.callerRole,
      });
    }),

  create: protectedProcedure
    .input(
      z
        .object({
          name: z.string().trim().min(1).max(120),
        })
        .strict(),
    )
    .mutation(async ({ctx, input}): Promise<Library> => {
      const created = await createLibrary(
        ctx.user.uid,
        ctx.user.email,
        ctx.user.displayName || ctx.user.name,
        input,
      );
      return await getLibrary(ctx.user.uid, ctx.user.email, created.id, {
        skipAccessCheck: true,
        callerRole: 'owner',
      });
    }),

  update: libraryProcedure('editor')
    .input(libraryUpdateSchema)
    .mutation(async ({ctx, input}): Promise<Library> => {
      const rawPatch: {
        name?: string;
        heroConfig?: typeof input.heroConfig;
      } = {
        ...(input.name !== undefined ? {name: input.name} : {}),
        ...(input.heroConfig !== undefined
          ? {heroConfig: input.heroConfig}
          : {}),
      };
      const maskedUpdates = applyUpdateMask(rawPatch, input.updateMask);
      await updateLibrary(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        maskedUpdates,
        {skipAccessCheck: true, callerRole: ctx.callerRole},
      );
      return await getLibrary(ctx.user.uid, ctx.user.email, input.libraryId, {
        skipAccessCheck: true,
        callerRole: ctx.callerRole,
      });
    }),

  delete: libraryProcedure('owner')
    .input(z.object({libraryId: safeIdSchema}).strict())
    .mutation(async ({ctx, input}) => {
      await deleteLibrary(ctx.user.uid, ctx.user.email, input.libraryId, {
        skipAccessCheck: true,
      });
      return {
        id: input.libraryId,
        deleted: true as const,
      };
    }),

  renderHero: libraryProcedure('editor')
    .input(libraryRenderHeroSchema)
    .mutation(async ({ctx, input}): Promise<Library> => {
      const hasAiPlan = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      const rendered = await renderLibraryHero(input.libraryId, {
        style: input.style,
        reshuffle: input.reshuffle,
        hasAiPlan,
      });
      const updated = await getLibrary(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        {
          skipAccessCheck: true,
          callerRole: ctx.callerRole,
        },
      );
      return {
        ...updated,
        heroConfig: rendered.heroConfig,
      };
    }),

  resetMetadata: libraryProcedure('editor')
    .input(libraryResetMetadataSchema)
    .mutation(async ({ctx, input}) => {
      return await resetMetadata(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        input.metadataType,
        {skipAccessCheck: true},
      );
    }),

  uploadMedia: libraryProcedure('editor')
    .input(libraryUploadMediaSchema)
    .mutation(async ({ctx, input}) => {
      return await uploadImage(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        input.path,
        input.base64Data,
        {skipAccessCheck: true},
      );
    }),
});
