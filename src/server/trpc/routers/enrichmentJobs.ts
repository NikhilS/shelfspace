import {TRPCError} from '@trpc/server';
import {requiresAiPlanForEnrichment} from '../../../constants/enrichmentDescriptors';
import {
  enrichmentAuditCoversSchema,
  enrichmentCancelJobSchema,
  enrichmentJobCreateSchema,
  enrichmentJobGetSchema,
} from '../../../schemas/enrichmentJob';
import {libraryProcedure, router} from '../trpc';

function assertEnrichmentAiPlanAccess(
  enrichmentTypes: readonly string[],
  allowAiFallback: boolean,
): void {
  if (
    !allowAiFallback &&
    enrichmentTypes.some(type => requiresAiPlanForEnrichment(type))
  ) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message:
        'AI Plan required: Your account does not have an active AI Plan for AI metadata enrichment.',
    });
  }
}

export const enrichmentJobsRouter = router({
  get: libraryProcedure('viewer')
    .input(enrichmentJobGetSchema)
    .query(async ({input}) => {
      const {enrichmentJobCoordinator} =
        await import('../../services/enrichment-job-coordinator');
      return await enrichmentJobCoordinator.getJobStatus(input.libraryId);
    }),

  create: libraryProcedure('editor')
    .input(enrichmentJobCreateSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiFallback = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      assertEnrichmentAiPlanAccess(input.enrichmentTypes, allowAiFallback);
      const {enrichmentJobCoordinator} =
        await import('../../services/enrichment-job-coordinator');
      const params = {
        libraryId: input.libraryId,
        enrichmentTypes: input.enrichmentTypes,
        bookIds: input.bookIds,
        overwrite: input.overwrite ?? false,
        customGenres: input.customGenres,
        allowAiFallback,
      };
      if (input.wait) {
        const result = await enrichmentJobCoordinator.runAndWait(
          ctx.user.uid,
          ctx.user.email,
          params,
          {skipAccessCheck: true},
        );
        return {
          mode: 'completed' as const,
          result,
        };
      }
      const job = await enrichmentJobCoordinator.startJob(
        ctx.user.uid,
        ctx.user.email,
        params,
        {skipAccessCheck: true},
      );
      return {
        mode: 'running' as const,
        job,
      };
    }),

  cancel: libraryProcedure('editor')
    .input(enrichmentCancelJobSchema)
    .mutation(async ({ctx, input}) => {
      const {enrichmentJobCoordinator} =
        await import('../../services/enrichment-job-coordinator');
      return await enrichmentJobCoordinator.cancelJob(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        input.jobId,
        {skipAccessCheck: true},
      );
    }),

  auditCovers: libraryProcedure('editor')
    .input(enrichmentAuditCoversSchema)
    .mutation(async ({ctx, input}) => {
      const allowVisualAudit =
        Boolean(input.enableVisualAudit) &&
        Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      const {auditPlaceholderCovers} = await import('../../services/library');
      return await auditPlaceholderCovers(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        {
          skipAccessCheck: true,
          enableVisualAudit: allowVisualAudit,
        },
      );
    }),
});
