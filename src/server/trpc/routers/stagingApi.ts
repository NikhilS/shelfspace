import {
  approveStagedBooksInputSchema,
  clearResolvedStagedBooksInputSchema,
  listStagedBooksInputSchema,
  rejectStagedBooksInputSchema,
  restoreStagedBooksInputSchema,
  stageBooksInputSchema,
  updateStagedBookInputSchema,
} from '../../../schemas/staging';
import {StagingService} from '../../services/staging';
import {libraryProcedure, router} from '../trpc';

export const stagingApiRouter = router({
  stageBooks: libraryProcedure('editor')
    .input(stageBooksInputSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiFallback = Boolean(ctx.isAdmin || ctx.hasAiPlan !== false);
      const userName =
        ctx.user.displayName || ctx.user.name || ctx.user.email || undefined;
      return await StagingService.stageBooks(
        ctx.user.uid,
        userName,
        input,
        input.autoEnrich ? {allowAiFallback} : undefined,
      );
    }),

  list: libraryProcedure('editor')
    .input(listStagedBooksInputSchema)
    .query(async ({ctx, input}) => {
      return await StagingService.listStagedBooks(ctx.user.uid, input);
    }),

  update: libraryProcedure('editor')
    .input(updateStagedBookInputSchema)
    .mutation(async ({ctx, input}) => {
      return await StagingService.updateStagedBook(ctx.user.uid, input);
    }),

  approve: libraryProcedure('editor')
    .input(approveStagedBooksInputSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiFallback = Boolean(ctx.isAdmin || ctx.hasAiPlan !== false);
      return await StagingService.approveStagedBooks(ctx.user.uid, input, {
        allowAiFallback,
      });
    }),

  reject: libraryProcedure('editor')
    .input(rejectStagedBooksInputSchema)
    .mutation(async ({ctx, input}) => {
      return await StagingService.rejectStagedBooks(ctx.user.uid, input);
    }),

  restore: libraryProcedure('editor')
    .input(restoreStagedBooksInputSchema)
    .mutation(async ({ctx, input}) => {
      return await StagingService.restoreStagedBooks(ctx.user.uid, input);
    }),

  clearResolved: libraryProcedure('editor')
    .input(clearResolvedStagedBooksInputSchema)
    .mutation(async ({ctx, input}) => {
      return await StagingService.clearResolvedStagedBooks(ctx.user.uid, input);
    }),
});
