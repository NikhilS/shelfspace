import {TRPCError} from '@trpc/server';
import {authenticatedProcedure, protectedProcedure, router} from '../trpc';
import {
  checkUsernameAvailability,
  claimUsername,
  completeUserOnboarding,
  getUserProfile,
  syncUserProfile,
} from '../../services/userService';
import {createMemoryRateLimitStore} from '../../middleware/securityGateway';
import {applyUpdateMask} from '../../../schemas/aip';
import {
  checkUsernameAvailabilityInputSchema,
  claimUsernameInputSchema,
  updateMeInputSchema,
} from '../../../schemas/user';

const usernameAvailabilityRateStore = createMemoryRateLimitStore();
const usernameClaimRateStore = createMemoryRateLimitStore();
const USERNAME_CHECK_WINDOW_MS = 60_000;
const USERNAME_CHECK_MAX_PER_UID = 40;
const USERNAME_CLAIM_WINDOW_MS = 60_000;
const USERNAME_CLAIM_MAX_PER_UID = 8;

function assertWithinRateLimit(
  store: ReturnType<typeof createMemoryRateLimitStore>,
  key: string,
  windowMs: number,
  maxRequests: number,
  message: string,
): void {
  const result = store.consume(key, windowMs, maxRequests);
  if ('allowed' in result && !result.allowed) {
    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message,
    });
  }
}

export const usersRouter = router({
  getMe: authenticatedProcedure.query(
    async ({
      ctx,
    }): Promise<{
      user: typeof ctx.user;
      isAppAllowed: boolean;
      isAdmin: boolean;
      hasAiPlan: boolean;
      displayName: string;
      username: string | null;
      usernameKey: string | null;
      usernameClaimedAt: string | null;
      onboardingCompletedAt: string | null;
    }> => {
      const hasAiPlan = Boolean(ctx.isAdmin || ctx.hasAiPlan);
      if (!ctx.isAppAllowed) {
        return {
          user: ctx.user,
          isAppAllowed: false,
          isAdmin: false,
          hasAiPlan: false,
          displayName: ctx.user.displayName || '',
          username: null,
          usernameKey: null,
          usernameClaimedAt: null,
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
        username: profile?.username ?? null,
        usernameKey: profile?.usernameKey ?? null,
        usernameClaimedAt: profile?.usernameClaimedAt ?? null,
        onboardingCompletedAt: profile?.onboardingCompletedAt ?? null,
      };
    },
  ),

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
        username: profile?.username ?? null,
        usernameKey: profile?.usernameKey ?? null,
        usernameClaimedAt: profile?.usernameClaimedAt ?? null,
        onboardingCompletedAt: profile?.onboardingCompletedAt ?? null,
      };
    }),

  checkUsernameAvailability: protectedProcedure
    .input(checkUsernameAvailabilityInputSchema)
    .query(async ({ctx, input}) => {
      assertWithinRateLimit(
        usernameAvailabilityRateStore,
        `username_check:${ctx.user.uid}`,
        USERNAME_CHECK_WINDOW_MS,
        USERNAME_CHECK_MAX_PER_UID,
        'Too many username availability checks. Please pause a moment and try again.',
      );
      return await checkUsernameAvailability(input.username);
    }),

  claimUsername: protectedProcedure
    .input(claimUsernameInputSchema)
    .mutation(async ({ctx, input}) => {
      assertWithinRateLimit(
        usernameClaimRateStore,
        `username_claim:${ctx.user.uid}`,
        USERNAME_CLAIM_WINDOW_MS,
        USERNAME_CLAIM_MAX_PER_UID,
        'Too many username claim attempts. Please pause a moment and try again.',
      );
      return await claimUsername({
        uid: ctx.user.uid,
        email: ctx.user.email,
        displayName: ctx.user.displayName,
        photoURL: ctx.user.photoURL,
        username: input.username,
      });
    }),
});
