import {TRPCError} from '@trpc/server';
import {z} from 'zod';
import {safeIdSchema} from '../../../schemas/common';
import {
  collaboratorDeleteSchema,
  collaboratorListSchema,
  collaboratorUpsertSchema,
} from '../../../schemas/library';
import type {Library} from '../../../types';
import {
  acceptLibraryInvite,
  getCollaboratorStatuses,
  getLibrary,
  leaveLibrary,
  listKnownCollaborators,
  removeCollaborator,
  upsertCollaborator,
} from '../../services/library';
import {libraryProcedure, protectedProcedure, router} from '../trpc';

export const collaboratorsRouter = router({
  list: libraryProcedure('viewer', {allowWildcard: true})
    .input(collaboratorListSchema)
    .query(async ({ctx, input}) => {
      if (input.libraryId === '-') {
        const res = await listKnownCollaborators(ctx.user.uid, ctx.user.email, {
          excludeLibraryId: input.excludeLibraryId,
        });
        return {collaborators: res.contacts};
      }

      if (ctx.callerRole !== 'owner' && !ctx.isAdmin) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Only the library owner can list library collaborators.',
        });
      }

      return await getCollaboratorStatuses(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        {skipAccessCheck: true, prefetchedData: ctx.libraryData},
      );
    }),

  upsert: libraryProcedure('owner')
    .input(collaboratorUpsertSchema)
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

  delete: protectedProcedure
    .input(collaboratorDeleteSchema)
    .mutation(async ({ctx, input}) => {
      if (!input.email || input.email === 'me') {
        await leaveLibrary(ctx.user.uid, ctx.user.email, input.libraryId);
        return {
          id: 'me',
          deleted: true as const,
        };
      }

      const normalized = input.email.trim().toLowerCase();
      await removeCollaborator(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        normalized,
      );
      return {
        id: normalized,
        deleted: true as const,
      };
    }),

  acceptInvite: protectedProcedure
    .input(z.object({libraryId: safeIdSchema}).strict())
    .mutation(async ({ctx, input}): Promise<Library> => {
      await acceptLibraryInvite(ctx.user.uid, ctx.user.email, input.libraryId);
      return await getLibrary(ctx.user.uid, ctx.user.email, input.libraryId);
    }),
});
