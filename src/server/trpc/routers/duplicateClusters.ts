import {
  dismissDuplicateInputSchema,
  getDuplicatesInputSchema,
  resolveDuplicatesInputSchema,
  undoDismissDuplicateInputSchema,
} from '../../../schemas/deduplication';
import {
  batchResolveDuplicatesWithProgress,
  dismissDuplicateCluster,
  getLibraryDuplicates,
  undoDismissDuplicateCluster,
} from '../../services/deduplication';
import {libraryProcedure, router} from '../trpc';

export const duplicateClustersRouter = router({
  getReport: libraryProcedure('viewer')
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

  resolve: libraryProcedure('editor')
    .input(resolveDuplicatesInputSchema)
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

  dismiss: libraryProcedure('editor')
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

  undismiss: libraryProcedure('editor')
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
});
