import {TRPCError} from '@trpc/server';
import {requiresAiPlanForEnrichment} from '../../../constants/enrichmentDescriptors';
import {
  enrichmentAdjudicateDuplicatesSchema,
  enrichmentAuditCoversSchema,
  enrichmentCancelJobSchema,
  enrichmentJobStatusSchema,
  enrichmentStartJobSchema,
  enrichmentTriggerSchema,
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

export const enrichmentRouter = router({
  trigger: libraryProcedure('editor')
    .input(enrichmentTriggerSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiFallback = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      assertEnrichmentAiPlanAccess(input.enrichmentTypes, allowAiFallback);
      const {enrichmentJobCoordinator} =
        await import('../../services/enrichment-job-coordinator');
      return await enrichmentJobCoordinator.runAndWait(
        ctx.user.uid,
        ctx.user.email,
        {
          libraryId: input.libraryId,
          enrichmentTypes: input.enrichmentTypes,
          bookIds: input.bookIds,
          overwrite: input.overwrite ?? false,
          customGenres: input.customGenres,
          allowAiFallback,
        },
        {skipAccessCheck: true},
      );
    }),

  startJob: libraryProcedure('editor')
    .input(enrichmentStartJobSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiFallback = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      assertEnrichmentAiPlanAccess(input.enrichmentTypes, allowAiFallback);
      const {enrichmentJobCoordinator} =
        await import('../../services/enrichment-job-coordinator');
      return await enrichmentJobCoordinator.startJob(
        ctx.user.uid,
        ctx.user.email,
        {
          libraryId: input.libraryId,
          enrichmentTypes: input.enrichmentTypes,
          bookIds: input.bookIds,
          overwrite: input.overwrite ?? false,
          customGenres: input.customGenres,
          allowAiFallback,
        },
        {skipAccessCheck: true},
      );
    }),

  cancelJob: libraryProcedure('editor')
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

  getJobStatus: libraryProcedure('viewer')
    .input(enrichmentJobStatusSchema)
    .query(async ({input}) => {
      const {enrichmentJobCoordinator} =
        await import('../../services/enrichment-job-coordinator');
      return await enrichmentJobCoordinator.getJobStatus(input.libraryId);
    }),

  auditPlaceholderCovers: libraryProcedure('editor')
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

  adjudicateDuplicates: libraryProcedure('editor')
    .input(enrichmentAdjudicateDuplicatesSchema)
    .mutation(async ({ctx, input}) => {
      const allowAi = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      if (!allowAi) {
        return {
          results: input.groups.map(group => ({
            groupKey: group.groupKey,
            isDuplicate: true,
            calibratedConfidence: 88,
            preferredSurvivorId: group.books[0]?.id,
          })),
        };
      }
      const {adjudicateDuplicateGroups, geminiDecisionProvider} =
        await import('../../services/gemini');
      if (!geminiDecisionProvider.isAvailable()) {
        return {
          results: input.groups.map(group => ({
            groupKey: group.groupKey,
            isDuplicate: true,
            calibratedConfidence: 88,
            preferredSurvivorId: group.books[0]?.id,
          })),
        };
      }
      const results = await adjudicateDuplicateGroups(input.groups, {
        priority: 'INTERACTIVE',
      });
      return {results};
    }),
});
