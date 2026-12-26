import {z} from 'zod';
import {router} from '../trpc';
import {
  authenticatedProcedure,
  adminProcedure,
  publicProcedure,
  listAllowlistUsers,
  addAllowlistUser,
  updateAllowlistUserAiPlan,
  removeAllowlistUser,
  getWaitlistStatus,
  joinWaitlist,
  listWaitlistEntries,
  reviewWaitlistEntry,
} from '../../auth';
import {
  joinWaitlistInputSchema,
  listWaitlistInputSchema,
  reviewWaitlistInputSchema,
} from '../../../schemas/waitlist';
import {safeEmailSchema} from '../../../schemas/common';

export const authRouter = router({
  publicStatus: publicProcedure.query(() => {
    return {
      ok: true as const,
      service: 'bookish' as const,
    };
  }),

  getPermissions: authenticatedProcedure.query(async ({ctx}) => {
    return {
      isAppAllowed: ctx.isAppAllowed,
      isAdmin: ctx.isAdmin,
      hasAiPlan: Boolean(ctx.isAdmin || ctx.hasAiPlan),
      user: ctx.user,
    };
  }),

  listAllowlist: adminProcedure.query(async () => {
    const users = await listAllowlistUsers();
    return {users};
  }),

  addAllowlistUser: adminProcedure
    .input(
      z.object({
        email: safeEmailSchema,
        role: z.enum(['user', 'admin']).optional().default('user'),
        hasAiPlan: z.boolean().optional(),
      }),
    )
    .mutation(async ({input}) => {
      await addAllowlistUser(input.email, input.role, input.hasAiPlan);
      return {success: true};
    }),

  updateAllowlistAiPlan: adminProcedure
    .input(
      z.object({
        email: safeEmailSchema,
        hasAiPlan: z.boolean(),
      }),
    )
    .mutation(async ({input}) => {
      const updated = await updateAllowlistUserAiPlan(
        input.email,
        input.hasAiPlan,
      );
      return {success: true, ...updated};
    }),

  removeAllowlistUser: adminProcedure
    .input(z.object({email: safeEmailSchema}))
    .mutation(async ({ctx, input}) => {
      await removeAllowlistUser(input.email, ctx.user.email);
      return {success: true};
    }),

  getWaitlistStatus: authenticatedProcedure.query(async ({ctx}) => {
    return getWaitlistStatus(ctx.user.email);
  }),

  joinWaitlist: authenticatedProcedure
    .input(joinWaitlistInputSchema)
    .mutation(async ({ctx, input}) => {
      const entry = await joinWaitlist({
        email: ctx.user.email,
        displayName: input?.displayName || ctx.user.displayName,
        photoURL:
          input?.photoURL !== undefined ? input.photoURL : ctx.user.photoURL,
      });
      return {success: true, entry};
    }),

  listWaitlist: adminProcedure
    .input(listWaitlistInputSchema)
    .query(async ({input}) => {
      const entries = await listWaitlistEntries(input?.status);
      return {entries};
    }),

  reviewWaitlistEntry: adminProcedure
    .input(reviewWaitlistInputSchema)
    .mutation(async ({ctx, input}) => {
      return reviewWaitlistEntry({
        email: input.email,
        action: input.action,
        adminEmail: ctx.user.email,
        hasAiPlan: input.hasAiPlan,
      });
    }),
});
