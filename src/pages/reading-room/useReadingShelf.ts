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
  buildBookSnapshotHint,
  commitBookUpsertDelta,
  commitReadingStatusDelta,
} from '../../lib/reading-status-cache';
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

  const localReadingMutations = useEntityCacheStore(
    state => state.localReadingMutationsByEntityKey,
  );

  const shelfFetchTrackerRef = useRef<FetchOriginTracker>(
    createFetchOriginTracker(),
  );
  const unreadFetchTrackerRef = useRef<FetchOriginTracker>(
    createFetchOriginTracker(),
  );

  const shelfQuery = trpc.readingTracker.getShelf.useQuery(
    {shelf: 'all'},
    {
      enabled: canFetch,
      staleTime: 1000 * 60 * 5,
    },
  );

  const unreadQuery = trpc.readingTracker.getUnreadLibraryBooks.useQuery(
    undefined,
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
        readingStatesByBookKey: entityState.readingStatesByBookKey,
        isbnReadingStateIndex: entityState.isbnReadingStateIndex,
        localReadingMutationsByEntityKey: localReadingMutations,
      },
      shelfDataOriginStartedAtMs,
    );
  }, [shelfQuery?.data, localReadingMutations, shelfDataOriginStartedAtMs]);

  const summary = reconciledShelf.summary;

  useEffect(() => {
    if (summary.items.length > 0) {
      useEntityCacheStore.getState().hydrateTrackedShelfItems(summary.items);
    }
    if (reconciledShelf.hasCommittedDrift) {
      utilsRef.current?.readingTracker?.getShelf?.setData?.(
        {shelf: 'all'},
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
    const baseList = Array.isArray(raw) ? raw : [];
    return reconcileUnreadBooksWithLocalMutations(
      baseList,
      localReadingMutations,
      unreadDataOriginStartedAtMs,
    );
  }, [unreadQuery?.data, localReadingMutations, unreadDataOriginStartedAtMs]);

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
      const snapshotHint = buildBookSnapshotHint(existingItem, {
        libraryId,
        bookId,
        libraryName: existingItem?.libraryName,
      });

      const rollback = applyOptimisticReadingStatusPatch(utils, {
        libraryId,
        bookId,
        status: nextStatus,
        bookHint: existingItem,
      });
      try {
        const response = await trpcVanilla.book.updateStatus.mutate({
          libraryId,
          bookId,
          status: nextStatus,
          ...(snapshotHint ? {bookSnapshot: snapshotHint} : {}),
        });
        commitReadingStatusDelta(utils, {
          libraryId,
          bookId,
          status: response?.status ?? nextStatus,
          reviewedAt: response?.reviewedAt,
          rating: response?.rating,
          startedAt: response?.startedAt,
          finishedAt: response?.finishedAt,
          readMarker: response?.readMarker,
          bookSnapshot: response?.bookSnapshot,
          bookHint: existingItem,
        });
        toast.success(
          nextStatus === 'unset'
            ? 'Removed from reading list'
            : 'Reading status updated',
        );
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
        const result = await trpcVanilla.readingTracker.trackBook.mutate(input);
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
    error: shelfQuery?.error,
    refetch: shelfQuery?.refetch,
    updateItemStatus,
    trackBookItem,
  };
}
