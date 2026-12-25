import {z} from 'zod';
import {router, libraryProcedure, protectedProcedure} from '../trpc';
import {BookService} from '../../services/book';
import {LibraryService} from '../../services/library';
import {
  bookCreateSchema,
  bookUpdateSchema,
  bookDeleteSchema,
  bookBatchUpsertSchema,
  bookListSchema,
  bookMergeDuplicatesSchema,
} from '../../../schemas/libraryApi';
import {bookStatusEnum, safeBookOrStateIdSchema} from '../../../schemas/book';
import {
  saveClusterCoordinatesInputSchema,
  saveConstellationTopologyInputSchema,
} from '../../../schemas/constellation';
import {safeIdSchema} from '../../../schemas/common';
import {userReadingStateBookSnapshotSchema} from '../../../schemas/readingState';

export const bookApiRouter = router({
  create: libraryProcedure('editor')
    .input(bookCreateSchema)
    .mutation(async ({ctx, input}) => {
      return await BookService.createBook(ctx.user.uid, input);
    }),

  update: libraryProcedure('editor')
    .input(bookUpdateSchema)
    .mutation(async ({ctx, input}) => {
      return await BookService.updateBook(ctx.user.uid, input);
    }),

  updateStatus: libraryProcedure('viewer')
    .input(
      z.object({
        libraryId: safeIdSchema,
        bookId: safeBookOrStateIdSchema,
        status: bookStatusEnum,
        rating: z.number().min(1).max(5).optional(),
        recordReadStatusReview: z.boolean().optional(),
        reviewedAtOverride: z.string().max(100).nullable().optional(),
        bookSnapshot: userReadingStateBookSnapshotSchema.optional(),
      }),
    )
    .mutation(async ({ctx, input}) => {
      return await BookService.updateBookStatus(
        ctx.user.uid,
        input.libraryId,
        input.bookId,
        input.status,
        {
          skipAccessCheck: true,
          ...(input.rating !== undefined ? {rating: input.rating} : {}),
          ...(input.recordReadStatusReview !== undefined
            ? {recordReadStatusReview: input.recordReadStatusReview}
            : {}),
          ...(input.reviewedAtOverride !== undefined
            ? {reviewedAtOverride: input.reviewedAtOverride}
            : {}),
          ...(input.bookSnapshot ? {bookSnapshot: input.bookSnapshot} : {}),
        },
      );
    }),

  recordReadSwipeReview: libraryProcedure('viewer')
    .input(
      z.object({
        libraryId: safeIdSchema,
        bookId: safeBookOrStateIdSchema,
        reviewedAt: z.string().max(100).nullable().optional(),
        bookSnapshot: userReadingStateBookSnapshotSchema.optional(),
      }),
    )
    .mutation(async ({ctx, input}) => {
      if (input.bookSnapshot) {
        return await BookService.recordReadSwipeReview(
          ctx.user.uid,
          input.libraryId,
          input.bookId,
          input.reviewedAt,
          {bookSnapshot: input.bookSnapshot},
        );
      }
      return await BookService.recordReadSwipeReview(
        ctx.user.uid,
        input.libraryId,
        input.bookId,
        input.reviewedAt,
      );
    }),

  delete: libraryProcedure('editor')
    .input(bookDeleteSchema)
    .mutation(async ({ctx, input}) => {
      return await BookService.deleteBook(ctx.user.uid, input);
    }),

  batchUpsert: libraryProcedure('editor')
    .input(bookBatchUpsertSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiFallback = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      return await BookService.batchUpsert(
        ctx.user.uid,
        input,
        input.enrichOnCreate ? {allowAiFallback} : undefined,
      );
    }),

  mergeDuplicates: libraryProcedure('editor')
    .input(bookMergeDuplicatesSchema)
    .mutation(async ({ctx, input}) => {
      return await BookService.mergeDuplicates(ctx.user.uid, input);
    }),

  get: libraryProcedure('viewer')
    .input(
      z.object({
        libraryId: safeIdSchema,
        bookId: safeBookOrStateIdSchema,
        cleanIsbn: z.string().max(64).optional(),
      }),
    )
    .query(async ({ctx, input}) => {
      if (input.cleanIsbn !== undefined) {
        return await BookService.getBook(
          ctx.user.uid,
          input.libraryId,
          input.bookId,
          {cleanIsbn: input.cleanIsbn},
        );
      }
      return await BookService.getBook(
        ctx.user.uid,
        input.libraryId,
        input.bookId,
      );
    }),

  list: libraryProcedure('viewer')
    .input(
      bookListSchema.extend({
        limit: z.number().int().min(1).max(2000).optional().default(1000),
      }),
    )
    .query(async ({ctx, input}) => {
      return await BookService.listBooks(
        ctx.user.uid,
        input.libraryId,
        ctx.libraryData
          ? {...input, prefetchedLibraryData: ctx.libraryData}
          : input,
      );
    }),

  syncChanges: libraryProcedure('viewer')
    .input(
      z.object({
        libraryId: safeIdSchema,
        sinceUpdatedAtMs: z.number().int().min(0),
        knownCount: z.number().int().min(0).optional(),
        exactCursor: z.boolean().optional(),
        cursorDocId: safeIdSchema.optional(),
        cursorUpdatedAtSeconds: z.number().int().min(0).optional(),
        cursorUpdatedAtNanos: z
          .number()
          .int()
          .min(0)
          .max(999_999_999)
          .optional(),
      }),
    )
    .query(async ({ctx, input}) => {
      return await BookService.syncChanges(ctx.user.uid, input.libraryId, {
        sinceUpdatedAtMs: input.sinceUpdatedAtMs,
        ...(input.knownCount !== undefined
          ? {knownCount: input.knownCount}
          : {}),
        ...(input.exactCursor !== undefined
          ? {exactCursor: input.exactCursor}
          : {}),
        ...(input.cursorDocId !== undefined
          ? {cursorDocId: input.cursorDocId}
          : {}),
        ...(input.cursorUpdatedAtSeconds !== undefined
          ? {cursorUpdatedAtSeconds: input.cursorUpdatedAtSeconds}
          : {}),
        ...(input.cursorUpdatedAtNanos !== undefined
          ? {cursorUpdatedAtNanos: input.cursorUpdatedAtNanos}
          : {}),
        ...(ctx.libraryData ? {prefetchedLibraryData: ctx.libraryData} : {}),
      });
    }),

  getBookDetailsChunk: libraryProcedure('viewer')
    .input(
      z.object({
        libraryId: safeIdSchema,
        bookIds: z.array(safeIdSchema).max(250),
        fields: z
          .array(
            z.enum([
              'synopsis',
              'authorBio',
              'embedding',
              'clusterCoordinates',
            ]),
          )
          .min(1)
          .max(4)
          .optional(),
      }),
    )
    .mutation(async ({ctx, input}) => {
      return await BookService.getBookDetailsChunk(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        input.bookIds,
        {
          skipAccessCheck: true,
          ...(input.fields ? {fields: input.fields} : {}),
        },
      );
    }),

  getConstellationTopology: protectedProcedure
    .input(
      z
        .object({
          libraryId: safeIdSchema.optional(),
        })
        .optional(),
    )
    .query(async ({ctx, input}) => {
      const libraryId = input?.libraryId;
      if (libraryId) {
        await LibraryService.verifyLibraryAccess(
          ctx.user.uid,
          ctx.user.email,
          libraryId,
          'viewer',
          {allowAdminOverride: ctx.allowAdminOverride},
        );
      }
      return await BookService.getConstellationTopology(
        ctx.user.uid,
        libraryId ? {libraryId} : undefined,
      );
    }),

  saveConstellationTopology: protectedProcedure
    .input(saveConstellationTopologyInputSchema)
    .mutation(async ({ctx, input}) => {
      if (input.libraryId) {
        await LibraryService.verifyLibraryAccess(
          ctx.user.uid,
          ctx.user.email,
          input.libraryId,
          'editor',
          {allowAdminOverride: ctx.allowAdminOverride},
        );
      }
      return await BookService.saveConstellationTopology(ctx.user.uid, input);
    }),

  saveClusterCoordinates: libraryProcedure('editor')
    .input(saveClusterCoordinatesInputSchema)
    .mutation(async ({ctx, input}) => {
      return await BookService.saveClusterCoordinates(
        ctx.user.uid,
        input.libraryId,
        input.entries,
      );
    }),

  listReviews: libraryProcedure('viewer')
    .input(
      z.object({
        libraryId: safeIdSchema,
        bookId: safeBookOrStateIdSchema,
      }),
    )
    .query(async ({ctx, input}) => {
      return await BookService.listReviews(
        ctx.user.uid,
        ctx.user.email,
        input.libraryId,
        input.bookId,
        {skipAccessCheck: true},
      );
    }),

  addReview: libraryProcedure('viewer')
    .input(
      z
        .object({
          libraryId: safeIdSchema,
          bookId: safeBookOrStateIdSchema,
          rating: z.number().min(1).max(5).optional(),
          text: z.string().min(1).max(5000).optional(),
          reviewText: z.string().min(1).max(5000).optional(),
        })
        .refine(data => Boolean(data.text || data.reviewText), {
          message: 'Review text is required',
        }),
    )
    .mutation(async ({ctx, input}) => {
      return await BookService.addReview(
        ctx.user.uid,
        ctx.user.email,
        ctx.user.displayName || ctx.user.name,
        input.libraryId,
        input.bookId,
        {
          rating: input.rating ?? 5,
          text: (input.text || input.reviewText || '').trim(),
        },
        {skipAccessCheck: true},
      );
    }),
});
