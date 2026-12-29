import {
  adminProcedure,
  listAllowlistUsers,
  removeAllowlistUser,
  router,
  upsertAllowlistUser,
} from '../../auth';
import {
  allowlistDeleteInputSchema,
  allowlistUpsertInputSchema,
} from '../../../schemas/waitlist';

export const allowlistRouter = router({
  list: adminProcedure.query(async () => {
    const entries = await listAllowlistUsers();
    return {entries};
  }),

  upsert: adminProcedure
    .input(allowlistUpsertInputSchema)
    .mutation(async ({input}) => {
      return await upsertAllowlistUser({
        email: input.email,
        role: input.role,
        hasAiPlan: input.hasAiPlan,
        updateMask: input.updateMask,
      });
    }),

  delete: adminProcedure
    .input(allowlistDeleteInputSchema)
    .mutation(async ({ctx, input}) => {
      const normalized = input.email.trim().toLowerCase();
      await removeAllowlistUser(normalized, ctx.user.email);
      return {
        id: normalized,
        deleted: true as const,
      };
    }),
});
