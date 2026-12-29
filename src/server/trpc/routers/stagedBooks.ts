import {
  batchApproveStagedBooksInputSchema,
  batchCreateStagedBooksInputSchema,
  batchUpdateStagedBooksInputSchema,
  listStagedBooksInputSchema,
  purgeStagedBooksInputSchema,
} from '../../../schemas/staging';
import {
  approveStagedBooks,
  batchUpdateStagedBooks,
  clearResolvedStagedBooks,
  listStagedBooks,
  stageBooks,
} from '../../services/staging';
import {libraryProcedure, router} from '../trpc';

export const stagedBooksRouter = router({
  list: libraryProcedure('editor')
    .input(listStagedBooksInputSchema)
    .query(async ({input}) => {
      const res = await listStagedBooks(input);
      return {
        stagedBooks: res.items,
        counts: res.counts,
        pendingStagedCount: res.pendingStagedCount,
        ...(res.nextPageToken ? {nextPageToken: res.nextPageToken} : {}),
      };
    }),

  batchCreate: libraryProcedure('editor')
    .input(batchCreateStagedBooksInputSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiFallback = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      const userName =
        ctx.user.displayName || ctx.user.name || ctx.user.email || undefined;
      const res = await stageBooks(
        ctx.user.uid,
        userName,
        input,
        input.autoEnrich ? {allowAiFallback} : undefined,
      );
      return {
        stagedBooks: res.staged,
        deduplicatedCount: res.deduplicatedCount,
        pendingStagedCount: res.pendingStagedCount,
      };
    }),

  batchUpdate: libraryProcedure('editor')
    .input(batchUpdateStagedBooksInputSchema)
    .mutation(async ({ctx, input}) => {
      return await batchUpdateStagedBooks(ctx.user.uid, input);
    }),

  batchApprove: libraryProcedure('editor')
    .input(batchApproveStagedBooksInputSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiFallback = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      const res = await approveStagedBooks(ctx.user.uid, input, {
        allowAiFallback,
      });
      return {
        approvedIds: res.approvedIds,
        promotedBooks: res.promotedBooks,
        ...(res.enrichmentJob ? {enrichmentJob: res.enrichmentJob} : {}),
        pendingStagedCount: res.pendingStagedCount,
      };
    }),

  purge: libraryProcedure('editor')
    .input(purgeStagedBooksInputSchema)
    .mutation(async ({input}) => {
      const res = await clearResolvedStagedBooks(input);
      return {
        purgedCount: res.deletedCount,
        pendingStagedCount: res.pendingStagedCount ?? 0,
      };
    }),
});
