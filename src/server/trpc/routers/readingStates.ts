import {TRPCError} from '@trpc/server';
import {
  batchUpdateReadingStatesInputSchema,
  listReadingStatesInputSchema,
  upsertReadingStateInputSchema,
  type ReadMarker,
  type UserReadingStateBookSnapshot,
} from '../../../schemas/readingState';
import type {Book, OwnershipStatus, ReadingStatusValue} from '../../../types';
import {
  batchUpdateReadingStates,
  recordReadSwipeReview,
  updateBookStatus,
} from '../../services/book';
import {verifyLibraryAccess} from '../../services/library';
import {
  getExportReviews,
  getPersonalReadingShelf,
  trackBook,
} from '../../services/reading-tracker';
import {libraryProcedure, protectedProcedure, router} from '../trpc';

export interface UpsertReadingStateResponse {
  success: true;
  id?: string;
  stateKey?: string;
  libraryId?: string;
  bookId?: string;
  status?: ReadingStatusValue;
  rating?: number;
  reviewedAt?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  readMarker?: ReadMarker | null;
  ownershipStatus?: OwnershipStatus;
  isVirtual?: boolean;
  book?: Book;
  bookSnapshot?: UserReadingStateBookSnapshot;
  applied?: boolean;
  deduplicated?: boolean;
  conflictOutcome?: 'superseded';
}

export const readingStatesRouter = router({
  list: protectedProcedure
    .input(listReadingStatesInputSchema)
    .query(async ({ctx, input}) => {
      const status = input?.status ?? 'all';
      const view = input?.view ?? 'DEFAULT';
      if (view === 'WITH_REVIEWS') {
        const [shelfRes, reviewsRes] = await Promise.all([
          getPersonalReadingShelf(ctx.user.uid, ctx.user.email, {
            shelf: status,
            ...(ctx.requestLoaders ? {requestLoaders: ctx.requestLoaders} : {}),
          }),
          getExportReviews(ctx.user.uid),
        ]);
        return {
          ...shelfRes,
          reviewsByKey: reviewsRes.reviewsByKey,
        };
      }
      return await getPersonalReadingShelf(ctx.user.uid, ctx.user.email, {
        shelf: status,
        ...(ctx.requestLoaders ? {requestLoaders: ctx.requestLoaders} : {}),
      });
    }),

  upsert: protectedProcedure
    .input(upsertReadingStateInputSchema)
    .mutation(async ({ctx, input}): Promise<UpsertReadingStateResponse> => {
      const hasReviewText = Boolean(
        input.reviewText && input.reviewText.trim().length > 0,
      );
      if (input.externalBook || hasReviewText) {
        const tracked = await trackBook(
          ctx.user.uid,
          ctx.user.email,
          ctx.user.displayName || ctx.user.name,
          {
            source: input.externalBook ? 'external' : 'library',
            status: input.status ?? 'want_to_read',
            libraryId: input.libraryId,
            bookId: input.bookId,
            targetLibraryId: input.targetLibraryId,
            bookData: input.externalBook,
            rating: input.rating,
            reviewText: input.reviewText,
          },
        );
        return tracked as UpsertReadingStateResponse;
      }

      if (!input.libraryId || !input.bookId) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message:
            'libraryId and bookId are required for library reading states.',
        });
      }

      const allowAdminOverride =
        ctx.allowAdminOverride ??
        Boolean(ctx.isAdmin && ctx.authSource !== 'oauth');
      await verifyLibraryAccess(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        'viewer',
        {allowAdminOverride},
      );

      if (input.status === undefined && input.rating === undefined) {
        return await recordReadSwipeReview(
          ctx.user.uid,
          input.libraryId,
          input.bookId,
          input.swipeReviewedAt,
          {
            ...(input.bookSnapshot ? {bookSnapshot: input.bookSnapshot} : {}),
            ...(input.clientMutationId
              ? {clientMutationId: input.clientMutationId}
              : {}),
            ...(input.clientUpdatedAt
              ? {clientUpdatedAt: input.clientUpdatedAt}
              : {}),
          },
        );
      }

      const updated = await updateBookStatus(
        ctx.user.uid,
        input.libraryId,
        input.bookId,
        input.status ?? 'unset',
        {
          skipAccessCheck: true,
          ...(input.rating !== undefined ? {rating: input.rating} : {}),
          ...(input.readMarker !== undefined
            ? {readMarker: input.readMarker}
            : {}),
          ...(input.recordSwipeReview !== undefined
            ? {recordReadStatusReview: input.recordSwipeReview}
            : {}),
          ...(input.swipeReviewedAt !== undefined
            ? {reviewedAtOverride: input.swipeReviewedAt}
            : {}),
          ...(input.startedAt !== undefined
            ? {startedAt: input.startedAt}
            : {}),
          ...(input.finishedAt !== undefined
            ? {finishedAt: input.finishedAt}
            : {}),
          ...(input.clientMutationId
            ? {clientMutationId: input.clientMutationId}
            : {}),
          ...(input.clientUpdatedAt
            ? {clientUpdatedAt: input.clientUpdatedAt}
            : {}),
          ...(input.bookSnapshot ? {bookSnapshot: input.bookSnapshot} : {}),
        },
      );
      return updated as UpsertReadingStateResponse;
    }),

  batchUpdate: libraryProcedure('viewer')
    .input(batchUpdateReadingStatesInputSchema)
    .mutation(async ({ctx, input}) => {
      return await batchUpdateReadingStates(ctx.user.uid, input);
    }),
});
