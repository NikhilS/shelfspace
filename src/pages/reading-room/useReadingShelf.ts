import {useState, useMemo, useCallback, useEffect, useRef} from 'react';
import {useAuth} from '../../stores/authStore';
import {
  reconcileShelfSummaryWithLocalMutations,
  reconcileUnreadBooksWithLocalMutations,
  useEntityCacheStore,
} from '../../stores/entityCacheStore';
import {trpc, trpcVanilla} from '../../lib/trpc';
import {toast} from 'sonner';
import {
  applyOptimisticReadingStatusPatch,
  commitBookUpsertDelta,
  commitReadingStatusDelta,
} from '../../lib/reading-status-cache';
import {mutateReadingProgressOfflineAware} from '../../lib/offline-outbox';
import type {
  Book,
  TrackedBookItem,
  TrackedShelfStatus,
  ReadingShelfSummary,
  UnreadLibraryBookItem,
  TrackBookInput,
} from '../../types';

export type ShelfFilterTab = 'all' | TrackedShelfStatus;

const EMPTY_SUMMARY: ReadingShelfSummary = {
  items: [],
  counts: {
    all: 0,
    want_to_read: 0,
    reading: 0,
    finished: 0,
    abandoned: 0,
  },
};

interface FetchOriginTracker {
  wasFetching: boolean;
  activeFetchStartedAtMs: number;
  dataOriginStartedAtMs: number;
  lastData: unknown;
}

function createFetchOriginTracker(): FetchOriginTracker {
  return {
    wasFetching: false,
    activeFetchStartedAtMs: 0,
    dataOriginStartedAtMs: 0,
    lastData: undefined,
  };
}

function updateFetchOriginTracker(
  tracker: FetchOriginTracker,
  isFetching: boolean,
  data: unknown,
  dataUpdatedAt: number | undefined,
): number {
  if (isFetching && !tracker.wasFetching) {
    tracker.wasFetching = true;
    tracker.activeFetchStartedAtMs = Date.now();
  } else if (!isFetching && tracker.wasFetching) {
    tracker.wasFetching = false;
    if (data !== undefined && data !== tracker.lastData) {
      tracker.dataOriginStartedAtMs = tracker.activeFetchStartedAtMs;
      tracker.lastData = data;
    }
  }

  if (data !== undefined && data !== tracker.lastData) {
    if (typeof dataUpdatedAt === 'number' && dataUpdatedAt > 0) {
      tracker.dataOriginStartedAtMs = dataUpdatedAt;
    }
    tracker.lastData = data;
  }

  return tracker.dataOriginStartedAtMs;
}

export function useReadingShelf(options?: {enabled?: boolean}) {
  const {user, isOptimisticShell = false} = useAuth() ?? {};
  const [activeShelf, setActiveShelf] = useState<ShelfFilterTab>('all');
  const isEnabled = options?.enabled ?? true;
  const canFetch = Boolean(user && !isOptimisticShell) && isEnabled;

  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  utilsRef.current = utils;

  const readingStatesByBookKey = useEntityCacheStore(
    state => state.readingStatesByBookKey,
  );

  const shelfFetchTrackerRef = useRef<FetchOriginTracker>(
    createFetchOriginTracker(),
  );
  const unreadFetchTrackerRef = useRef<FetchOriginTracker>(
    createFetchOriginTracker(),
  );

  const shelfQuery = trpc.readingStates.list.useQuery(
    {status: 'all'},
    {
      enabled: canFetch,
      staleTime: 1000 * 60 * 5,
    },
  );

  const unreadQuery = trpc.books.list.useQuery(
    {libraryId: '-', filter: {status: 'unread'}},
    {
      enabled: canFetch,
      staleTime: 1000 * 60 * 5,
    },
  );

  const shelfDataOriginStartedAtMs = updateFetchOriginTracker(
    shelfFetchTrackerRef.current,
    Boolean(shelfQuery?.isFetching),
    shelfQuery?.data,
    shelfQuery?.dataUpdatedAt,
  );

  const unreadDataOriginStartedAtMs = updateFetchOriginTracker(
    unreadFetchTrackerRef.current,
    Boolean(unreadQuery?.isFetching),
    unreadQuery?.data,
    unreadQuery?.dataUpdatedAt,
  );

  const reconciledShelf = useMemo(() => {
    const data = shelfQuery?.data as ReadingShelfSummary | undefined;
    if (!data || !Array.isArray(data.items)) {
      return {summary: EMPTY_SUMMARY, hasCommittedDrift: false};
    }
    const entityState = useEntityCacheStore.getState();
    return reconcileShelfSummaryWithLocalMutations(
      data,
      {
        booksByKey: entityState.booksByKey,
        librariesById: entityState.librariesById,
        readingStatesByBookKey,
        isbnReadingStateIndex: entityState.isbnReadingStateIndex,
      },
      shelfDataOriginStartedAtMs,
    );
  }, [shelfQuery?.data, readingStatesByBookKey, shelfDataOriginStartedAtMs]);

  const summary = reconciledShelf.summary;

  useEffect(() => {
    if (reconciledShelf.hasCommittedDrift) {
      utilsRef.current?.readingStates?.list?.setData?.(
        {status: 'all'},
        {
          ...summary,
          items: summary.items.map(item => ({
            ...item,
            addedAt:
              item.addedAt instanceof Date
                ? item.addedAt.toISOString()
                : item.addedAt,
            updatedAt:
              item.updatedAt instanceof Date
                ? item.updatedAt.toISOString()
                : item.updatedAt,
          })),
        },
      );
    }
  }, [summary, reconciledShelf.hasCommittedDrift]);

  const unreadLibraryBooks = useMemo<UnreadLibraryBookItem[]>(() => {
    const raw = unreadQuery?.data;
    const baseList = Array.isArray(raw)
      ? (raw as UnreadLibraryBookItem[])
      : Array.isArray((raw as {books?: unknown} | undefined)?.books)
        ? ((raw as {books: UnreadLibraryBookItem[]}).books ?? [])
        : [];
    return reconcileUnreadBooksWithLocalMutations(
      baseList,
      readingStatesByBookKey,
      unreadDataOriginStartedAtMs,
    );
  }, [unreadQuery?.data, readingStatesByBookKey, unreadDataOriginStartedAtMs]);

  const filteredItems = useMemo<TrackedBookItem[]>(() => {
    if (activeShelf === 'all') {
      return summary.items;
    }
    return summary.items.filter(item => item.readingStatus === activeShelf);
  }, [summary.items, activeShelf]);

  const updateItemStatus = useCallback(
    async (
      libraryId: string,
      bookId: string,
      nextStatus: TrackedShelfStatus | 'unset',
    ) => {
      if (!user) {
        return;
      }
      const existingItem =
        summary.items.find(
          item => item.id === bookId && item.libraryId === libraryId,
        ) ??
        unreadLibraryBooks.find(
          item => item.id === bookId && item.libraryId === libraryId,
        );

      const rollback = applyOptimisticReadingStatusPatch(utils, {
        libraryId,
        bookId,
        status: nextStatus,
        bookHint: existingItem,
      });
      try {
        const result = await mutateReadingProgressOfflineAware(
          {
            libraryId,
            bookId,
            status: nextStatus,
            bookTitle: existingItem?.title,
            bookAuthor: existingItem?.author,
            ...(existingItem?.title
              ? {
                  bookHint: {
                    title: existingItem.title,
                    author: existingItem.author || 'Unknown Author',
                    libraryName: existingItem.libraryName,
                    coverUrl: existingItem.coverUrl,
                    isbn: existingItem.isbn,
                    publishedDate: existingItem.publishedDate,
                    primaryGenre: existingItem.primaryGenre,
                    subgenres: existingItem.subgenres,
                    series: existingItem.series,
                    synopsis: existingItem.synopsis,
                    format: existingItem.format,
                    ownershipStatus: existingItem.ownershipStatus,
                  },
                }
              : {}),
          },
          {
            uid: user.uid,
            utils,
            skipLocalOverlay: true,
          },
        );
        if (result.queuedOffline) {
          toast.success(
            nextStatus === 'unset'
              ? 'Removed locally · will sync online'
              : 'Saved offline · will sync when online',
          );
        } else {
          toast.success(
            nextStatus === 'unset'
              ? 'Removed from reading list'
              : 'Reading status updated',
          );
        }
      } catch (err) {
        rollback();
        console.error('Failed to update reading status:', err);
        toast.error('Failed to update reading status');
      }
    },
    [user, summary.items, unreadLibraryBooks, utils],
  );

  const trackBookItem = useCallback(
    async (input: TrackBookInput) => {
      if (!user) {
        return undefined;
      }
      const rollback =
        input.source === 'library' && input.libraryId && input.bookId
          ? applyOptimisticReadingStatusPatch(utils, {
              libraryId: input.libraryId,
              bookId: input.bookId,
              status: input.status,
            })
          : () => {};
      try {
        const upsertPayload =
          input.source === 'external'
            ? {
                status: input.status,
                ...(input.targetLibraryId
                  ? {targetLibraryId: input.targetLibraryId}
                  : {}),
                ...(input.bookData ? {externalBook: input.bookData} : {}),
                ...(typeof input.rating === 'number'
                  ? {rating: input.rating}
                  : {}),
                ...(input.reviewText ? {reviewText: input.reviewText} : {}),
              }
            : {
                libraryId: input.libraryId,
                bookId: input.bookId,
                status: input.status,
                ...(typeof input.rating === 'number'
                  ? {rating: input.rating}
                  : {}),
                ...(input.reviewText ? {reviewText: input.reviewText} : {}),
              };
        const result =
          await trpcVanilla.readingStates.upsert.mutate(upsertPayload);
        const resolvedLibraryId =
          input.source === 'library'
            ? input.libraryId
            : (result as {libraryId?: string} | undefined)?.libraryId;
        const resolvedBookId =
          input.source === 'library'
            ? input.bookId
            : (result as {bookId?: string} | undefined)?.bookId;

        if (resolvedLibraryId && resolvedBookId) {
          const returnedBook = (
            result as {
              book?: Partial<Book> & {
                id: string;
                title: string;
                author: string;
                libraryName?: string;
              };
            }
          )?.book;
          if (returnedBook?.id && returnedBook.title) {
            commitBookUpsertDelta(utils, {
              libraryId: resolvedLibraryId,
              book: {
                ...returnedBook,
                readingStatus: result?.status ?? input.status,
              },
              libraryName: returnedBook.libraryName,
            });
          } else {
            commitReadingStatusDelta(utils, {
              libraryId: resolvedLibraryId,
              bookId: resolvedBookId,
              status: result?.status ?? input.status,
              rating: result?.rating,
            });
          }
        }
        return result;
      } catch (err) {
        rollback();
        throw err;
      }
    },
    [user, utils],
  );

  return {
    items: filteredItems,
    allItems: summary.items,
    unreadLibraryBooks,
    counts: summary.counts,
    activeShelf,
    setActiveShelf,
    isLoading:
      Boolean(shelfQuery?.isLoading) ||
      (Boolean(user && isOptimisticShell && isEnabled) && !shelfQuery?.data),
    isLoadingUnread:
      Boolean(unreadQuery?.isLoading) ||
      (Boolean(user && isOptimisticShell && isEnabled) && !unreadQuery?.data),
    error: shelfQuery?.error,
    refetch: shelfQuery?.refetch,
    updateItemStatus,
    trackBookItem,
  };
}
