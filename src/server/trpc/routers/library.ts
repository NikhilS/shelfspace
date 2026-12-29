import {z} from 'zod';
import {
  batchResolveDuplicatesInputSchema,
  dismissDuplicateInputSchema,
  getDuplicatesInputSchema,
  resolveDuplicateInputSchema,
  undoDismissDuplicateInputSchema,
} from '../../../schemas/deduplication';
import {
  libraryHeroConfigSchema,
  libraryListSchema,
  libraryRenderHeroSchema,
  libraryResetMetadataSchema,
  libraryUploadImageSchema,
} from '../../../schemas/library';
import {safeEmailSchema, safeIdSchema} from '../../../schemas/common';
import {
  batchResolveDuplicatesWithProgress,
  dismissDuplicateCluster,
  getLibraryDuplicates,
  resolveDuplicateCluster,
  undoDismissDuplicateCluster,
} from '../../services/deduplication';
import {
  acceptLibraryInvite,
  createLibrary,
  deleteLibrary,
  getCollaboratorStatuses,
  getLibrary,
  getUserLibraries,
  leaveLibrary,
  listKnownCollaborators,
  removeCollaborator,
  renderLibraryHero,
  resetMetadata,
  updateLibrary,
  uploadImage,
  upsertCollaborator,
} from '../../services/library';
import {libraryProcedure, protectedProcedure, router} from '../trpc';

export const libraryRouter = router({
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
        heroConfig: libraryHeroConfigSchema.nullable().optional(),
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

  renderHero: libraryProcedure('editor')
    .input(libraryRenderHeroSchema)
    .mutation(async ({ctx, input}) => {
      const hasAiPlan = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      return await renderLibraryHero(input.libraryId, {
        style: input.style,
        reshuffle: input.reshuffle,
        hasAiPlan,
      });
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
        {
          skipAccessCheck: true,
          callerIsAdmin: Boolean(ctx.isAdmin),
          callerDisplayName: ctx.user.displayName || ctx.user.name,
        },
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

  acceptInvite: protectedProcedure
    .input(z.object({libraryId: safeIdSchema}))
    .mutation(async ({ctx, input}) => {
      return await acceptLibraryInvite(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
      );
    }),

  leave: protectedProcedure
    .input(z.object({libraryId: safeIdSchema}))
    .mutation(async ({ctx, input}) => {
      return await leaveLibrary(ctx.user.uid, ctx.user.email, input.libraryId);
    }),

  listKnownCollaborators: protectedProcedure
    .input(
      z
        .object({
          excludeLibraryId: safeIdSchema.optional(),
        })
        .optional(),
    )
    .query(async ({ctx, input}) => {
      return await listKnownCollaborators(ctx.user.uid, ctx.user.email, {
        excludeLibraryId: input?.excludeLibraryId,
      });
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

  getDuplicates: libraryProcedure('viewer')
    .input(getDuplicatesInputSchema)
    .query(async ({ctx, input}) => {
      const allowAiAdjudication = Boolean(
        ctx.isAdmin || ctx.hasAiPlan === true,
      );
      return await getLibraryDuplicates({
        userId: ctx.user.uid,
        libraryId: input.libraryId,
        allowAiAdjudication,
        forceRefresh: input.forceRefresh,
      });
    }),

  resolveDuplicate: libraryProcedure('editor')
    .input(resolveDuplicateInputSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiAdjudication = Boolean(
        ctx.isAdmin || ctx.hasAiPlan === true,
      );
      return await resolveDuplicateCluster({
        userId: ctx.user.uid,
        allowAiAdjudication,
        input,
      });
    }),

  batchResolveDuplicates: libraryProcedure('editor')
    .input(batchResolveDuplicatesInputSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiAdjudication = Boolean(
        ctx.isAdmin || ctx.hasAiPlan === true,
      );
      return await batchResolveDuplicatesWithProgress({
        userId: ctx.user.uid,
        allowAiAdjudication,
        input,
      });
    }),

  dismissDuplicate: libraryProcedure('editor')
    .input(dismissDuplicateInputSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiAdjudication = Boolean(
        ctx.isAdmin || ctx.hasAiPlan === true,
      );
      return await dismissDuplicateCluster({
        userId: ctx.user.uid,
        allowAiAdjudication,
        input,
      });
    }),

  undoDismissDuplicate: libraryProcedure('editor')
    .input(undoDismissDuplicateInputSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiAdjudication = Boolean(
        ctx.isAdmin || ctx.hasAiPlan === true,
      );
      return await undoDismissDuplicateCluster({
        userId: ctx.user.uid,
        allowAiAdjudication,
        libraryId: input.libraryId,
        allowedId: input.allowedId,
      });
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
