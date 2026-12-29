import {TRPCError} from '@trpc/server';
import {z} from 'zod';
import {
  applyUpdateMask,
  type BooksSyncTokenPayload,
  decodeBooksSyncToken,
  decodeDocIdPageToken,
  encodeBooksSyncToken,
  encodeDocIdPageToken,
} from '../../../schemas/aip';
import {
  bookAipListSchema,
  bookAipUpdateSchema,
  bookBatchCreateSchema,
  bookBatchDeleteSchema,
  bookBatchGetDetailsSchema,
  bookSyncSchema,
  safeBookOrStateIdSchema,
} from '../../../schemas/book';
import {safeIdSchema} from '../../../schemas/common';
import type {Book} from '../../../types';
import {
  batchUpsert,
  getBook,
  getBookDetailsChunk,
  listBooks,
  syncChanges,
  updateBook,
} from '../../services/book';
import {getUnreadLibraryBooks} from '../../services/reading-tracker';
import {libraryProcedure, router} from '../trpc';

export const booksRouter = router({
  get: libraryProcedure('viewer')
    .input(
      z
        .object({
          libraryId: safeIdSchema,
          bookId: safeBookOrStateIdSchema,
          cleanIsbn: z.string().max(64).optional(),
        })
        .strict(),
    )
    .query(async ({ctx, input}): Promise<Book> => {
      if (input.cleanIsbn !== undefined) {
        return await getBook(ctx.user.uid, input.libraryId, input.bookId, {
          cleanIsbn: input.cleanIsbn,
        });
      }
      return await getBook(ctx.user.uid, input.libraryId, input.bookId);
    }),

  list: libraryProcedure('viewer', {allowWildcard: true})
    .input(bookAipListSchema)
    .query(async ({ctx, input}) => {
      if (input.libraryId === '-') {
        const unreadBooks = await getUnreadLibraryBooks(
          ctx.user.uid,
          ctx.user.email,
          {
            limit: Math.min(input.pageSize, 500),
            ...(ctx.requestLoaders ? {requestLoaders: ctx.requestLoaders} : {}),
          },
        );
        return {
          books: unreadBooks,
          totalCount: unreadBooks.length,
        };
      }

      const decodedCursor = input.pageToken
        ? decodeDocIdPageToken(input.pageToken)
        : undefined;
      if (input.pageToken && decodedCursor === null) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Invalid pageToken',
        });
      }
      const cursor = decodedCursor ?? undefined;
      const statusFilter =
        input.filter?.status && input.filter.status !== 'unread'
          ? input.filter.status
          : input.filter?.status === 'unread'
            ? ('unset' as const)
            : undefined;
      const filters = input.filter
        ? {
            ...(input.filter.missingMetadata
              ? {missingMetadata: input.filter.missingMetadata}
              : {}),
            ...(input.filter.primaryGenre
              ? {primaryGenre: input.filter.primaryGenre}
              : {}),
            ...(input.filter.author ? {author: input.filter.author} : {}),
            ...(statusFilter ? {status: statusFilter} : {}),
          }
        : undefined;

      const res = await listBooks(ctx.user.uid, input.libraryId, {
        ...(filters && Object.keys(filters).length > 0 ? {filters} : {}),
        limit: input.pageSize,
        ...(cursor ? {cursor} : {}),
        ...(ctx.libraryData ? {prefetchedLibraryData: ctx.libraryData} : {}),
      });

      const nextPageToken = res.nextCursor
        ? encodeDocIdPageToken(res.nextCursor)
        : undefined;

      return {
        books: res.books,
        ...(nextPageToken ? {nextPageToken} : {}),
        ...(res.totalCount !== undefined ? {totalCount: res.totalCount} : {}),
      };
    }),

  update: libraryProcedure('editor')
    .input(bookAipUpdateSchema)
    .mutation(async ({ctx, input}): Promise<Book> => {
      const maskedUpdates = applyUpdateMask(input.book, input.updateMask);
      await updateBook(ctx.user.uid, {
        libraryId: input.libraryId,
        bookId: input.bookId,
        updates: maskedUpdates,
      });
      return await getBook(ctx.user.uid, input.libraryId, input.bookId);
    }),

  batchGetDetails: libraryProcedure('viewer')
    .input(bookBatchGetDetailsSchema)
    .query(async ({ctx, input}) => {
      return await getBookDetailsChunk(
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

  batchCreate: libraryProcedure('editor')
    .input(bookBatchCreateSchema)
    .mutation(async ({ctx, input}) => {
      const allowAiFallback = Boolean(ctx.isAdmin || ctx.hasAiPlan === true);
      const res = await batchUpsert(
        ctx.user.uid,
        {
          libraryId: input.libraryId,
          enrichOnCreate: input.enrichOnCreate,
          operations: input.books.map(book => ({
            type: 'create' as const,
            ...(book.id ? {bookId: book.id} : {}),
            data: book,
          })),
        },
        input.enrichOnCreate ? {allowAiFallback} : undefined,
      );
      return {
        books: res.createdBooks ?? [],
        addedCount: res.added,
        ...(res.enrichmentJob ? {enrichmentJob: res.enrichmentJob} : {}),
      };
    }),

  batchDelete: libraryProcedure('editor')
    .input(bookBatchDeleteSchema)
    .mutation(async ({ctx, input}) => {
      const res = await batchUpsert(ctx.user.uid, {
        libraryId: input.libraryId,
        operations: input.bookIds.map(bookId => ({
          type: 'delete' as const,
          bookId,
        })),
      });
      return {
        deletedIds: input.bookIds,
        deletedCount: res.deleted,
      };
    }),

  sync: libraryProcedure('viewer')
    .input(bookSyncSchema)
    .query(async ({ctx, input}) => {
      const activeToken = input.pageToken ?? input.syncToken;
      const decodedCursor = activeToken
        ? decodeBooksSyncToken(activeToken)
        : null;
      if (activeToken && decodedCursor === null) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Invalid syncToken or pageToken',
        });
      }
      const cursor: BooksSyncTokenPayload = decodedCursor ?? {
        v: 1,
        sinceMs: 0,
      };

      const res = await syncChanges(ctx.user.uid, input.libraryId, {
        sinceUpdatedAtMs: cursor.sinceMs,
        ...(input.knownCount !== undefined
          ? {knownCount: input.knownCount}
          : {}),
        ...(cursor.exact !== undefined ? {exactCursor: cursor.exact} : {}),
        ...(cursor.docId !== undefined ? {cursorDocId: cursor.docId} : {}),
        ...(cursor.sec !== undefined
          ? {cursorUpdatedAtSeconds: cursor.sec}
          : {}),
        ...(cursor.nanos !== undefined
          ? {cursorUpdatedAtNanos: cursor.nanos}
          : {}),
        ...(ctx.libraryData ? {prefetchedLibraryData: ctx.libraryData} : {}),
      });

      const nextPageToken = res.hasMore
        ? encodeBooksSyncToken({
            sinceMs: res.nextCursorMs ?? cursor.sinceMs,
            exact: true,
            ...(res.nextCursorDocId ? {docId: res.nextCursorDocId} : {}),
            ...(res.nextCursorSeconds !== undefined
              ? {sec: res.nextCursorSeconds}
              : {}),
            ...(res.nextCursorNanos !== undefined
              ? {nanos: res.nextCursorNanos}
              : {}),
          })
        : undefined;

      const nextSyncToken = encodeBooksSyncToken({
        sinceMs: res.syncCursorMs,
      });

      return {
        upsertedBooks: res.upsertedBooks,
        deletedBookIds: res.deletedBookIds,
        ...(res.activeBookIds ? {activeBookIds: res.activeBookIds} : {}),
        readingStates: res.readingStates,
        ...(nextPageToken ? {nextPageToken} : {}),
        nextSyncToken,
        syncCursorMs: res.syncCursorMs,
        ...(res.totalCount !== undefined ? {totalCount: res.totalCount} : {}),
        ...(res.libraryHeroUpdatedAt
          ? {libraryHeroUpdatedAt: res.libraryHeroUpdatedAt}
          : {}),
      };
    }),
});
