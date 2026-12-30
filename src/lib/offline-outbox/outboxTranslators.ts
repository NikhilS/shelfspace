import type {QueryClient} from '@tanstack/react-query';
import {getQueryKey} from '@trpc/react-query';
import {extractProcedureAndInput} from '../idbQueryShardPersister';
import {
  buildBookSnapshotHint,
  commitBookReviewDelta,
  commitReadingStatusDelta,
  commitReadingStatusDeltaInternal,
  removeBookFromReadingCaches,
  type ReadingStatusCacheUtils,
  type TrpcCacheSlot,
} from '../reading-status-cache';
import {trpc, trpcVanilla} from '../trpc';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import type {Book, BookReviewRecord} from '../../types';
import type {
  BookReviewIntent,
  OfflineOutboxEntry,
  ReadingProgressIntent,
  ReviewConflictNotice,
} from './intents';

export type UpsertReadingStateServerResponse = Awaited<
  ReturnType<typeof trpcVanilla.readingStates.upsert.mutate>
>;

export type ReviewUpsertServerResponse = BookReviewRecord & {
  applied?: boolean;
  deduplicated?: boolean;
  conflictOutcome?: 'superseded_by_newer_review';
};

export interface OutboxWireTransport {
  upsertReadingState: (
    input: Parameters<typeof trpcVanilla.readingStates.upsert.mutate>[0],
  ) => Promise<UpsertReadingStateServerResponse>;
  upsertReview: (
    input: Parameters<typeof trpcVanilla.reviews.upsert.mutate>[0],
  ) => Promise<ReviewUpsertServerResponse>;
}

export const defaultOutboxWireTransport: OutboxWireTransport = {
  upsertReadingState: input => trpcVanilla.readingStates.upsert.mutate(input),
  upsertReview: input => trpcVanilla.reviews.upsert.mutate(input),
};

function createQueryClientSlot<Input>(
  queryClient: QueryClient,
  keyBuilder: (input?: Input) => readonly unknown[],
): TrpcCacheSlot<Input, unknown> {
  return {
    getData: (input?: Input) => queryClient.getQueryData(keyBuilder(input)),
    setData: (input, updater) => {
      const key = keyBuilder(input);
      queryClient.setQueryData(key, updater as never);
    },
    cancel: (input?: Input) =>
      queryClient.cancelQueries({queryKey: keyBuilder(input), exact: true}),
    invalidate: (input?: Input) =>
      queryClient.invalidateQueries({queryKey: keyBuilder(input)}),
  };
}

/**
 * Builds a lightweight `ReadingStatusCacheUtils` facade backed directly by a
 * TanStack `QueryClient` so background outbox replay and post-IDB hydration
 * overlays reuse `clientCacheReconciler` without needing React hook context.
 */
export function buildDirectQueryClientCacheUtils(
  queryClient: QueryClient,
): ReadingStatusCacheUtils {
  return {
    books: {
      get: createQueryClientSlot(queryClient, input =>
        getQueryKey(trpc.books.get, input, 'query'),
      ),
      list: createQueryClientSlot(queryClient, input =>
        getQueryKey(trpc.books.list, input, 'query'),
      ),
    },
    reviews: {
      list: createQueryClientSlot(queryClient, input =>
        getQueryKey(trpc.reviews.list, input, 'query'),
      ),
    },
    readingStates: {
      list: createQueryClientSlot(queryClient, input =>
        getQueryKey(trpc.readingStates.list, input, 'query'),
      ),
    },
    recommendations: {
      list: createQueryClientSlot(queryClient, () =>
        getQueryKey(trpc.recommendations.list, undefined, 'query'),
      ),
    },
    libraries: {
      get: createQueryClientSlot(queryClient, input =>
        getQueryKey(trpc.libraries.get, input, 'query'),
      ),
      list: createQueryClientSlot(queryClient, input =>
        getQueryKey(trpc.libraries.list, input, 'query'),
      ),
    },
    constellations: {
      get: createQueryClientSlot(queryClient, input =>
        getQueryKey(trpc.constellations.get, input, 'query'),
      ),
    },
  };
}

function buildHintBookFromIntent(
  intent: ReadingProgressIntent,
): (Partial<Book> & {libraryName?: string}) | undefined {
  if (intent.bookHint) {
    return intent.bookHint;
  }
  if (!intent.bookTitle && !intent.bookAuthor) {
    return undefined;
  }
  return {
    id: intent.bookId,
    libraryId: intent.libraryId,
    ...(intent.bookTitle ? {title: intent.bookTitle} : {}),
    ...(intent.bookAuthor ? {author: intent.bookAuthor} : {}),
  };
}

function resolveBookTitleForNotice(
  intent: Pick<BookReviewIntent, 'libraryId' | 'bookId' | 'bookTitle'>,
  queryClient: QueryClient,
): string {
  if (intent.bookTitle && intent.bookTitle.trim().length > 0) {
    return intent.bookTitle;
  }
  const entityBook =
    useEntityCacheStore.getState().booksByKey[
      `${intent.libraryId}:${intent.bookId}`
    ];
  if (entityBook?.title) {
    return entityBook.title;
  }
  const cachedGet = queryClient.getQueryData<{title?: unknown}>(
    getQueryKey(
      trpc.books.get,
      {libraryId: intent.libraryId, bookId: intent.bookId},
      'query',
    ),
  );
  if (typeof cachedGet?.title === 'string' && cachedGet.title.trim()) {
    return cachedGet.title;
  }
  return 'Untitled Book';
}

/**
 * Translates a persisted domain outbox entry into an optimistic local cache
 * overlay across TanStack Query and `useEntityCacheStore`.
 */
export function applyOutboxEntryToLocalCache(
  entry: OfflineOutboxEntry,
  queryClient: QueryClient,
  utilsOverride?: ReadingStatusCacheUtils,
): void {
  const utils = utilsOverride ?? buildDirectQueryClientCacheUtils(queryClient);

  if (entry.intent.kind === 'reading_progress') {
    const intent = entry.intent;
    const entityKey = `${intent.libraryId}:${intent.bookId}`;
    const existingBook = useEntityCacheStore.getState().booksByKey[entityKey];
    const effectiveStatus =
      intent.swipeSkipOnly && intent.status === undefined
        ? (existingBook?.readingStatus ?? 'unset')
        : (intent.status ?? 'unset');

    commitReadingStatusDeltaInternal(
      utils,
      {
        libraryId: intent.libraryId,
        bookId: intent.bookId,
        status: effectiveStatus,
        userId: entry.uid,
        ...(intent.rating !== undefined ? {rating: intent.rating} : {}),
        ...(intent.reviewedAt !== undefined
          ? {reviewedAt: intent.reviewedAt}
          : {}),
        ...(intent.startedAt !== undefined
          ? {startedAt: intent.startedAt}
          : {}),
        ...(intent.finishedAt !== undefined
          ? {finishedAt: intent.finishedAt}
          : {}),
        ...(intent.readMarker !== undefined
          ? {readMarker: intent.readMarker}
          : {}),
        bookHint: buildHintBookFromIntent(intent),
      },
      {isOptimistic: true, targetQueryClient: queryClient},
    );
    return;
  }

  const intent = entry.intent;
  commitBookReviewDelta(
    utils,
    {
      libraryId: intent.libraryId,
      bookId: intent.bookId,
      review: {
        id: `temp-offline-${entry.id}`,
        userId: entry.uid,
        userName: intent.userName || 'You',
        rating: intent.rating,
        text: intent.text,
        createdAt: entry.clientUpdatedAt,
      },
    },
    queryClient,
  );
}

/**
 * Translates a domain outbox entry into the corresponding Google AIP tRPC wire
 * payload with `clientMutationId` + `clientUpdatedAt` causal metadata.
 */
export async function replayOutboxEntryToServer(
  entry: OfflineOutboxEntry,
  transport: OutboxWireTransport = defaultOutboxWireTransport,
): Promise<
  | {kind: 'reading_progress'; response: UpsertReadingStateServerResponse}
  | {kind: 'book_review'; response: ReviewUpsertServerResponse}
> {
  if (entry.intent.kind === 'reading_progress') {
    const intent = entry.intent;
    const bookSnapshot = intent.bookHint
      ? buildBookSnapshotHint(
          {
            id: intent.bookId,
            libraryId: intent.libraryId,
            title: intent.bookHint.title,
            author: intent.bookHint.author,
            isbn: intent.bookHint.isbn,
            coverUrl: intent.bookHint.coverUrl,
            publishedDate: intent.bookHint.publishedDate,
            primaryGenre: intent.bookHint.primaryGenre,
            series: intent.bookHint.series,
            format: intent.bookHint.format,
            ownershipStatus: intent.bookHint.ownershipStatus,
          },
          {
            libraryId: intent.libraryId,
            bookId: intent.bookId,
            libraryName: intent.bookHint.libraryName,
          },
        )
      : undefined;

    if (intent.swipeSkipOnly && intent.status === undefined) {
      const response = await transport.upsertReadingState({
        libraryId: intent.libraryId,
        bookId: intent.bookId,
        ...(intent.reviewedAt !== undefined
          ? {swipeReviewedAt: intent.reviewedAt}
          : {}),
        ...(bookSnapshot ? {bookSnapshot} : {}),
        clientMutationId: entry.id,
        clientUpdatedAt: entry.clientUpdatedAt,
      });
      return {kind: 'reading_progress', response};
    }

    const response = await transport.upsertReadingState({
      libraryId: intent.libraryId,
      bookId: intent.bookId,
      status: intent.status ?? 'unset',
      ...(intent.rating !== undefined ? {rating: intent.rating} : {}),
      ...(intent.readMarker ? {readMarker: intent.readMarker} : {}),
      ...(intent.startedAt !== undefined ? {startedAt: intent.startedAt} : {}),
      ...(intent.finishedAt !== undefined
        ? {finishedAt: intent.finishedAt}
        : {}),
      ...(intent.isSwipeDecision ? {recordSwipeReview: true} : {}),
      ...(intent.reviewedAt !== undefined
        ? {swipeReviewedAt: intent.reviewedAt}
        : {}),
      ...(bookSnapshot ? {bookSnapshot} : {}),
      clientMutationId: entry.id,
      clientUpdatedAt: entry.clientUpdatedAt,
    });
    return {kind: 'reading_progress', response};
  }

  const intent = entry.intent;
  const response = await transport.upsertReview({
    libraryId: intent.libraryId,
    bookId: intent.bookId,
    rating: intent.rating,
    text: intent.text,
    clientMutationId: entry.id,
    clientUpdatedAt: entry.clientUpdatedAt,
    ...(intent.forceOverwrite ? {forceOverwrite: true} : {}),
  });
  return {kind: 'book_review', response};
}

/**
 * Reconciles the server replay response back into the local TanStack Query +
 * `useEntityCacheStore` projection, surfacing a `ReviewConflictNotice` whenever
 * a written review was superseded by a newer server-side edit.
 */
export function reconcileServerReplayResponse(
  entry: OfflineOutboxEntry,
  result:
    | {kind: 'reading_progress'; response: UpsertReadingStateServerResponse}
    | {kind: 'book_review'; response: ReviewUpsertServerResponse},
  queryClient: QueryClient,
  utilsOverride?: ReadingStatusCacheUtils,
): {reviewConflict?: ReviewConflictNotice} {
  const utils = utilsOverride ?? buildDirectQueryClientCacheUtils(queryClient);

  if (
    result.kind === 'reading_progress' &&
    entry.intent.kind === 'reading_progress'
  ) {
    const response = result.response;
    const intent = entry.intent;
    commitReadingStatusDelta(
      utils,
      {
        libraryId: intent.libraryId,
        bookId: intent.bookId,
        status: response.status ?? intent.status ?? 'unset',
        userId: entry.uid,
        reviewedAt:
          response.reviewedAt !== undefined
            ? response.reviewedAt
            : intent.reviewedAt,
        rating: response.rating ?? intent.rating,
        startedAt:
          response.startedAt !== undefined
            ? response.startedAt
            : intent.startedAt,
        finishedAt:
          response.finishedAt !== undefined
            ? response.finishedAt
            : intent.finishedAt,
        readMarker:
          response.readMarker !== undefined
            ? response.readMarker
            : intent.readMarker,
        bookSnapshot: response.bookSnapshot,
        bookHint: buildHintBookFromIntent(intent),
      },
      queryClient,
    );
    return {};
  }

  if (result.kind === 'book_review' && entry.intent.kind === 'book_review') {
    const response = result.response;
    const intent = entry.intent;
    commitBookReviewDelta(
      utils,
      {
        libraryId: intent.libraryId,
        bookId: intent.bookId,
        review: {
          id: response.id,
          userId: response.userId || entry.uid,
          userName: response.userName || intent.userName || 'You',
          rating: response.rating,
          text: response.text,
          createdAt: response.createdAt ?? entry.clientUpdatedAt,
        },
      },
      queryClient,
    );

    if (
      response.applied === false &&
      response.conflictOutcome === 'superseded_by_newer_review'
    ) {
      return {
        reviewConflict: {
          id: entry.id,
          uid: entry.uid,
          libraryId: intent.libraryId,
          bookId: intent.bookId,
          bookTitle: resolveBookTitleForNotice(intent, queryClient),
          ...(intent.bookAuthor ? {bookAuthor: intent.bookAuthor} : {}),
          draftRating: intent.rating,
          draftText: intent.text,
          userName: intent.userName || 'You',
          reason: 'superseded_by_newer_review',
          detectedAt: new Date().toISOString(),
        },
      };
    }
  }

  return {};
}

/**
 * Reconciles a `NOT_FOUND` replay error (book deleted on server while client was
 * offline): removes the tombstoned book from local reading caches, marks
 * library/sync queries stale so the next sync converges cleanly, and preserves
 * any written review draft as a `ReviewConflictNotice`.
 */
export function reconcileNotFoundReplay(
  entry: OfflineOutboxEntry,
  queryClient: QueryClient,
  utilsOverride?: ReadingStatusCacheUtils,
): {reviewConflict?: ReviewConflictNotice} {
  const utils = utilsOverride ?? buildDirectQueryClientCacheUtils(queryClient);
  const {libraryId, bookId} = entry.intent;

  removeBookFromReadingCaches(utils, {libraryId, bookId}, queryClient);
  void queryClient.invalidateQueries({
    predicate: query => {
      const {procedure, input} = extractProcedureAndInput(query.queryKey);
      return (
        (procedure === 'books.list' || procedure === 'books.sync') &&
        input?.libraryId === libraryId
      );
    },
  });

  if (entry.intent.kind === 'book_review') {
    const intent = entry.intent;
    return {
      reviewConflict: {
        id: entry.id,
        uid: entry.uid,
        libraryId,
        bookId,
        bookTitle: resolveBookTitleForNotice(intent, queryClient),
        ...(intent.bookAuthor ? {bookAuthor: intent.bookAuthor} : {}),
        draftRating: intent.rating,
        draftText: intent.text,
        userName: intent.userName || 'You',
        reason: 'book_deleted',
        detectedAt: new Date().toISOString(),
      },
    };
  }

  return {};
}
