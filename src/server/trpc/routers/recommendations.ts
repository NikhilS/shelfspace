import {
  dismissRecommendationInputSchema,
  getRecommendationsInputSchema,
} from '../../../schemas/recommendation';
import type * as recommendationsModule from '../../services/recommendations';
import {protectedProcedure, router} from '../trpc';

type RecommendationsModule = typeof recommendationsModule;
let recommendationsModulePromise: Promise<RecommendationsModule> | null = null;

function loadRecommendationsModule(): Promise<RecommendationsModule> {
  if (!recommendationsModulePromise) {
    recommendationsModulePromise = import('../../services/recommendations');
  }
  return recommendationsModulePromise;
}

export const recommendationsRouter = router({
  list: protectedProcedure
    .input(getRecommendationsInputSchema)
    .query(async ({ctx, input}) => {
      const allowAi = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      const {RecommendationService} = await loadRecommendationsModule();
      return await RecommendationService.getRecommendationsForUser(
        ctx.user.uid,
        ctx.user.email,
        {
          filter: input?.filter ?? 'all',
          mood: input?.mood ?? 'balanced',
          limit: input?.limit ?? 12,
          includeAi: Boolean(input?.includeAi ?? true) && allowAi,
          refreshSeed: input?.refreshSeed ?? 0,
          ...(ctx.requestLoaders ? {requestLoaders: ctx.requestLoaders} : {}),
        },
      );
    }),

  dismiss: protectedProcedure
    .input(dismissRecommendationInputSchema)
    .mutation(async ({ctx, input}) => {
      const {RecommendationService} = await loadRecommendationsModule();
      return await RecommendationService.dismissRecommendationForUser(
        ctx.user.uid,
        input,
      );
    }),
});
