import {z} from 'zod';
import {
  reviewUpsertSchema,
  safeBookOrStateIdSchema,
} from '../../../schemas/book';
import {safeIdSchema} from '../../../schemas/common';
import type {BookReviewRecord} from '../../../types';
import {addReview, listReviews} from '../../services/book';
import {libraryProcedure, router} from '../trpc';

export const reviewsRouter = router({
  list: libraryProcedure('viewer')
    .input(
      z
        .object({
          libraryId: safeIdSchema,
          bookId: safeBookOrStateIdSchema,
        })
        .strict(),
    )
    .query(async ({ctx, input}) => {
      return await listReviews(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        input.bookId,
        {skipAccessCheck: true},
      );
    }),

  upsert: libraryProcedure('viewer')
    .input(reviewUpsertSchema)
    .mutation(async ({ctx, input}): Promise<BookReviewRecord> => {
      const res = await addReview(
        ctx.user.uid,
        ctx.user.email,
        ctx.user.displayName || ctx.user.name,
        input.libraryId,
        input.bookId,
        {
          rating: input.rating ?? 5,
          text: input.text.trim(),
        },
        {skipAccessCheck: true},
      );
      return {
        id: res.id,
        userId: ctx.user.uid,
        userName: res.userName,
        rating: res.rating,
        text: res.reviewText,
        createdAt: res.reviewedAt,
        updatedAt: res.reviewedAt,
      };
    }),
});
