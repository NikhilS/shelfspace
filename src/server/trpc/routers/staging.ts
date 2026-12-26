import {
  approveStagedBooksInputSchema,
  clearResolvedStagedBooksInputSchema,
  listStagedBooksInputSchema,
  rejectStagedBooksInputSchema,
  restoreStagedBooksInputSchema,
  stageBooksInputSchema,
  updateStagedBookInputSchema,
} from '../../../schemas/staging';
import {
  stageBooks,
  listStagedBooks,
  updateStagedBook,
  approveStagedBooks,
  rejectStagedBooks,
  restoreStagedBooks,
  clearResolvedStagedBooks,
} from '../../services/staging';
import {libraryProcedure, router} from '../trpc';

export const stagingRouter = router({
  stageBooks: libraryProcedure('editor')
    .input(stageBooksInputSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiFallback = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      const userName =
        ctx.user.displayName || ctx.user.name || ctx.user.email || undefined;
      return await stageBooks(
        ctx.user.uid,
        userName,
        input,
        input.autoEnrich ? {allowAiFallback} : undefined,
      );
    }),

  list: libraryProcedure('editor')
    .input(listStagedBooksInputSchema)
    .query(async ({input}) => {
      return await listStagedBooks(input);
    }),

  update: libraryProcedure('editor')
    .input(updateStagedBookInputSchema)
    .mutation(async ({input}) => {
      return await updateStagedBook(input);
    }),

  approve: libraryProcedure('editor')
    .input(approveStagedBooksInputSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiFallback = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      return await approveStagedBooks(ctx.user.uid, input, {
        allowAiFallback,
      });
    }),

  reject: libraryProcedure('editor')
    .input(rejectStagedBooksInputSchema)
    .mutation(async ({ctx, input}) => {
      return await rejectStagedBooks(ctx.user.uid, input);
    }),

  restore: libraryProcedure('editor')
    .input(restoreStagedBooksInputSchema)
    .mutation(async ({input}) => {
      return await restoreStagedBooks(input);
    }),

  clearResolved: libraryProcedure('editor')
    .input(clearResolvedStagedBooksInputSchema)
    .mutation(async ({input}) => {
      return await clearResolvedStagedBooks(input);
    }),
});
