import {z} from 'zod';
import {router, protectedProcedure} from '../trpc';
import {
  completeUserOnboarding,
  getUserProfile,
  syncUserProfile,
} from '../../services/userService';
import {
  safeIdSchema,
  safeEmailSchema,
  safeUrlSchema,
} from '../../../schemas/common';

export const userRouter = router({
  getProfile: protectedProcedure.query(async ({ctx}) => {
    const profile = await getUserProfile(ctx.user.uid);
    return {
      uid: ctx.user.uid,
      displayName: profile?.displayName || ctx.user.displayName || '',
      onboardingCompletedAt: profile?.onboardingCompletedAt ?? null,
    };
  }),

  completeOnboarding: protectedProcedure.mutation(async ({ctx}) => {
    return await completeUserOnboarding({
      uid: ctx.user.uid,
      email: ctx.user.email,
      displayName: ctx.user.displayName,
      photoURL: ctx.user.photoURL,
    });
  }),

  syncProfile: protectedProcedure
    .input(
      z
        .object({
          uid: safeIdSchema.optional(),
          email: safeEmailSchema.optional(),
          displayName: z.string().trim().max(120).optional(),
          photoURL: safeUrlSchema.optional(),
        })
        .strict()
        .optional(),
    )
    .mutation(async ({ctx, input}) => {
      return await syncUserProfile({
        uid: ctx.user.uid,
        email: ctx.user.email,
        displayName: input?.displayName || ctx.user.displayName,
        photoURL: input?.photoURL || ctx.user.photoURL,
      });
    }),
});
