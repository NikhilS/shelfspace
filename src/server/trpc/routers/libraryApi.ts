import {z} from 'zod';
import {
  router,
  protectedProcedure,
  aiProtectedProcedure,
  libraryProcedure,
} from '../trpc';
import {assertLibraryAccess} from '../../auth';
import {
  getUserLibraries,
  getLibrary,
  createLibrary,
  updateLibrary,
  curateLibraryHero,
  generateAndSaveAiHero,
  upsertCollaborator,
  removeCollaborator,
  getCollaboratorStatuses,
  deleteLibrary,
  listAllowedDuplicates,
  allowDuplicateGroup,
  resetMetadata,
  uploadImage,
} from '../../services/library';
import {
  libraryCurateHeroSchema,
  libraryHeroConfigSchema,
  libraryHeroStyleEnum,
  libraryListSchema,
  libraryResetMetadataSchema,
  libraryUploadImageSchema,
} from '../../../schemas/libraryApi';
import {
  safeIdSchema,
  safeEmailSchema,
  safeImageUrlSchema,
} from '../../../schemas/common';

export const libraryApiRouter = router({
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
    .input(z.object({libraryId: safeIdSchema}))
    .query(async ({ctx, input}) => {
      return await getLibrary(ctx.user.uid, ctx.user.email, input.libraryId, {
        skipAccessCheck: true,
        prefetchedData: ctx.libraryData,
        callerRole: ctx.callerRole,
      });
    }),

  create: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(120),
        heroImageUrl: safeImageUrlSchema.nullable().optional(),
      }),
    )
    .mutation(async ({ctx, input}) => {
      return await createLibrary(
        ctx.user.uid,
        ctx.user.email,
        ctx.user.displayName || ctx.user.name,
        input,
      );
    }),

  update: libraryProcedure('editor')
    .input(
      z.object({
        libraryId: safeIdSchema,
        name: z.string().trim().min(1).max(120).optional(),
        heroImageUrl: safeImageUrlSchema.nullable().optional(),
        heroConfig: libraryHeroConfigSchema.nullable().optional(),
        access: z
          .record(safeEmailSchema, z.enum(['owner', 'editor', 'viewer']))
          .optional(),
      }),
    )
    .mutation(async ({ctx, input}) => {
      const {libraryId, ...updates} = input;
      return await updateLibrary(
        ctx.user.uid,
        ctx.user.email,
        libraryId,
        updates,
        {skipAccessCheck: true, callerRole: ctx.callerRole},
      );
    }),

  curateHero: libraryProcedure('editor')
    .input(libraryCurateHeroSchema)
    .mutation(async ({input}) => {
      return await curateLibraryHero(input.libraryId, {
        style: input.style,
        reshuffle: input.reshuffle,
      });
    }),

  generateAndSaveAiHero: aiProtectedProcedure
    .input(
      z.object({
        libraryId: safeIdSchema,
        sampledThemes: z.array(z.string().trim().max(120)).max(8).optional(),
        style: libraryHeroStyleEnum.optional(),
      }),
    )
    .mutation(async ({ctx, input}) => {
      await assertLibraryAccess(ctx.user, input.libraryId, 'editor', {
        allowAdminOverride: ctx.allowAdminOverride,
      });
      return await generateAndSaveAiHero(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        {
          sampledThemes: input.sampledThemes,
          style: input.style,
        },
      );
    }),

  upsertCollaborator: libraryProcedure('owner')
    .input(
      z.object({
        libraryId: safeIdSchema,
        email: safeEmailSchema,
        role: z.enum(['editor', 'viewer']),
      }),
    )
    .mutation(async ({ctx, input}) => {
      return await upsertCollaborator(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        input.email,
        input.role,
        {skipAccessCheck: true},
      );
    }),

  removeCollaborator: libraryProcedure('owner')
    .input(
      z.object({
        libraryId: safeIdSchema,
        email: safeEmailSchema,
      }),
    )
    .mutation(async ({ctx, input}) => {
      return await removeCollaborator(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        input.email,
        {skipAccessCheck: true},
      );
    }),

  getCollaborators: libraryProcedure('owner')
    .input(z.object({libraryId: safeIdSchema}))
    .query(async ({ctx, input}) => {
      return await getCollaboratorStatuses(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        {skipAccessCheck: true, prefetchedData: ctx.libraryData},
      );
    }),

  delete: libraryProcedure('owner')
    .input(z.object({libraryId: safeIdSchema}))
    .mutation(async ({ctx, input}) => {
      return await deleteLibrary(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        {skipAccessCheck: true},
      );
    }),

  listAllowedDuplicates: libraryProcedure('viewer')
    .input(z.object({libraryId: safeIdSchema}))
    .query(async ({input}) => {
      return await listAllowedDuplicates(input.libraryId);
    }),

  allowDuplicateGroup: libraryProcedure('editor')
    .input(
      z.object({
        libraryId: safeIdSchema,
        bookIds: z.array(safeIdSchema).min(2).max(100),
      }),
    )
    .mutation(async ({input}) => {
      return await allowDuplicateGroup(input.libraryId, input.bookIds);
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

  uploadImage: libraryProcedure('editor')
    .input(libraryUploadImageSchema)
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
