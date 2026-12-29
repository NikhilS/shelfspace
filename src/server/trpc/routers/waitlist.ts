import {TRPCError} from '@trpc/server';
import {
  adminProcedure,
  authenticatedProcedure,
  getWaitlistStatus,
  joinWaitlist,
  listWaitlistEntries,
  reviewWaitlistEntry,
  router,
} from '../../auth';
import {
  decodeOffsetPageToken,
  encodeOffsetPageToken,
} from '../../../schemas/aip';
import {
  joinWaitlistInputSchema,
  listWaitlistInputSchema,
  reviewWaitlistInputSchema,
} from '../../../schemas/waitlist';

export const waitlistRouter = router({
  getMyStatus: authenticatedProcedure.query(async ({ctx}) => {
    return await getWaitlistStatus(ctx.user.email);
  }),

  create: authenticatedProcedure
    .input(joinWaitlistInputSchema)
    .mutation(async ({ctx, input}) => {
      return await joinWaitlist({
        email: ctx.user.email,
        displayName: input?.displayName || ctx.user.displayName,
        photoURL:
          input?.photoURL !== undefined ? input.photoURL : ctx.user.photoURL,
      });
    }),

  list: adminProcedure.input(listWaitlistInputSchema).query(async ({input}) => {
    const allEntries = await listWaitlistEntries(input?.status);
    const pageSize = input?.pageSize ?? 200;
    const decodedOffset = input?.pageToken
      ? decodeOffsetPageToken(input.pageToken)
      : 0;
    if (decodedOffset === null) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'Invalid pageToken',
      });
    }
    const startOffset = decodedOffset;
    const entries = allEntries.slice(startOffset, startOffset + pageSize);
    const nextOffset = startOffset + entries.length;
    const nextPageToken =
      nextOffset < allEntries.length
        ? encodeOffsetPageToken(nextOffset)
        : undefined;

    return {
      entries,
      ...(nextPageToken ? {nextPageToken} : {}),
    };
  }),

  review: adminProcedure
    .input(reviewWaitlistInputSchema)
    .mutation(async ({ctx, input}) => {
      return await reviewWaitlistEntry({
        email: input.email,
        action: input.action,
        adminEmail: ctx.user.email,
        hasAiPlan: input.hasAiPlan,
      });
    }),
});
