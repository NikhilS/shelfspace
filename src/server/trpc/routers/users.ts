import {authenticatedProcedure, protectedProcedure, router} from '../trpc';
import {
  completeUserOnboarding,
  getUserProfile,
  syncUserProfile,
} from '../../services/userService';
import {applyUpdateMask} from '../../../schemas/aip';
import {updateMeInputSchema} from '../../../schemas/user';

export const usersRouter = router({
  getMe: authenticatedProcedure.query(async ({ctx}) => {
    const hasAiPlan = Boolean(ctx.isAdmin || ctx.hasAiPlan);
    if (!ctx.isAppAllowed) {
      return {
        user: ctx.user,
        isAppAllowed: false,
        isAdmin: false,
        hasAiPlan: false,
        displayName: ctx.user.displayName || '',
        onboardingCompletedAt: null,
      };
    }

    const profile = await getUserProfile(ctx.user.uid);
    return {
      user: ctx.user,
      isAppAllowed: ctx.isAppAllowed,
      isAdmin: ctx.isAdmin,
      hasAiPlan,
      displayName: profile?.displayName || ctx.user.displayName || '',
      onboardingCompletedAt: profile?.onboardingCompletedAt ?? null,
    };
  }),

  updateMe: protectedProcedure
    .input(updateMeInputSchema)
    .mutation(async ({ctx, input}) => {
      const masked = input
        ? applyUpdateMask(
            {
              ...(input.displayName !== undefined
                ? {displayName: input.displayName}
                : {}),
              ...(input.photoURL !== undefined
                ? {photoURL: input.photoURL}
                : {}),
              ...(input.completeOnboarding !== undefined
                ? {completeOnboarding: input.completeOnboarding}
                : {}),
            },
            input.updateMask,
          )
        : {};

      const shouldSyncProfile =
        !input ||
        masked.displayName !== undefined ||
        masked.photoURL !== undefined ||
        !masked.completeOnboarding;

      if (shouldSyncProfile) {
        await syncUserProfile({
          uid: ctx.user.uid,
          email: ctx.user.email,
          displayName: masked.displayName || ctx.user.displayName,
          photoURL: masked.photoURL || ctx.user.photoURL,
        });
      }

      if (masked.completeOnboarding) {
        await completeUserOnboarding({
          uid: ctx.user.uid,
          email: ctx.user.email,
          displayName: masked.displayName || ctx.user.displayName,
          photoURL: masked.photoURL || ctx.user.photoURL,
        });
      }

      const profile = await getUserProfile(ctx.user.uid);
      return {
        user: ctx.user,
        isAppAllowed: ctx.isAppAllowed,
        isAdmin: ctx.isAdmin,
        hasAiPlan: Boolean(ctx.isAdmin || ctx.hasAiPlan),
        displayName:
          profile?.displayName ||
          masked.displayName ||
          ctx.user.displayName ||
          '',
        onboardingCompletedAt: profile?.onboardingCompletedAt ?? null,
      };
    }),
});
