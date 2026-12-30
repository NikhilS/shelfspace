import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useLibraryData} from '../../hooks/useLibraryData';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {applyOptimisticReadingStatusPatch} from '../../lib/reading-status-cache';
import {
  mutateReadingProgressOfflineAware,
  offlineOutboxCoordinator,
} from '../../lib/offline-outbox';
import {trpc, trpcVanilla} from '../../lib/trpc';
import {useAuth} from '../../stores/authStore';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import type {Book, Library, ReadMarker} from '../../types';
import type {LastSwipeRecord} from './ReadSwipeCardDeck';
import {
  formatFriendlyReturnTime,
  getBookReadingStatusForUser,
  partitionUnreadSwipeBooks,
  reconcileSwipeQueue,
  shuffleEligibleBooks,
} from '../../lib/readSwipeMath';

const UNDO_BANNER_DURATION_MS = 4000;

export interface ReadSwipeSessionState {
  library: Library | null;
  books: Book[];
  loading: boolean;
  isOnline: boolean;
  currentBook: Book | null;
  nextBook: Book | null;
  synopsisByBookId: Record<string, string>;
  remainingInQueueCount: number;
  reviewedCount: number;
  markedReadCount: number;
  allUnreadCount: number;
  recentlyCheckedCount: number;
  friendlyReturnTime: string;
  lastSwipe: LastSwipeRecord | null;
  exitDirection: 'left' | 'right' | null;
  transitionMode: 'swipe' | 'undo';
  rewindFromDirection: 'left' | 'right' | null;
  mutationError: string | null;
  handleSwipeDecision: (action: 'read' | 'want_to_read' | 'skip') => void;
  handleUndoLastSwipe: () => void;
  handleBrowseRecentlyCheckedAgain: () => void;
}

export function useReadSwipeSession(
  libraryId: string | undefined,
): ReadSwipeSessionState {
  const {user} = useAuth();
  const isOnline = useOnlineStatus();
  const utils = trpc.useUtils();
  const {library, books, isLoading, isBooksLoading} = useLibraryData(
    libraryId,
    user?.uid,
  );

  const loading = isLoading || (isBooksLoading && books.length === 0);

  const booksById = useMemo(() => {
    const map = new Map<string, Book>();
    for (const book of books) {
      map.set(book.id, book);
    }
    return map;
  }, [books]);

  const [includeRecentlyChecked, setIncludeRecentlyChecked] = useState(false);

  const {readyBooks, recentlyCheckedBooks, allUnreadBooks, nextReadyAtMs} =
    useMemo(() => partitionUnreadSwipeBooks(books), [books]);

  const activePoolBooks = useMemo(
    () => (includeRecentlyChecked ? allUnreadBooks : readyBooks),
    [allUnreadBooks, includeRecentlyChecked, readyBooks],
  );

  const activePoolIdsSet = useMemo(
    () => new Set(activePoolBooks.map(book => book.id)),
    [activePoolBooks],
  );

  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [markedReadCount, setMarkedReadCount] = useState(0);
  const [lastSwipe, setLastSwipe] = useState<LastSwipeRecord | null>(null);
  const [exitDirection, setExitDirection] = useState<'left' | 'right' | null>(
    null,
  );
  const [transitionMode, setTransitionMode] = useState<'swipe' | 'undo'>(
    'swipe',
  );
  const [rewindFromDirection, setRewindFromDirection] = useState<
    'left' | 'right' | null
  >(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [synopsisByBookId, setSynopsisByBookId] = useState<
    Record<string, string>
  >({});

  const reviewedIdsRef = useRef<Set<string>>(new Set());
  const restoredIdsRef = useRef<Set<string>>(new Set());
  const fetchedDetailsIdsRef = useRef<Set<string>>(new Set());
  const isInitializedRef = useRef(false);
  const lastLibraryIdRef = useRef<string | undefined>(libraryId);
  const confirmationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  useEffect(() => {
    if (lastLibraryIdRef.current !== libraryId) {
      lastLibraryIdRef.current = libraryId;
      isInitializedRef.current = false;
      reviewedIdsRef.current = new Set();
      restoredIdsRef.current = new Set();
      fetchedDetailsIdsRef.current = new Set();
      setIncludeRecentlyChecked(false);
      setQueueIds([]);
      setReviewedCount(0);
      setMarkedReadCount(0);
      setLastSwipe(null);
      setExitDirection(null);
      setTransitionMode('swipe');
      setRewindFromDirection(null);
      setMutationError(null);
      setSynopsisByBookId({});
    }
  }, [libraryId]);

  useEffect(() => {
    if (loading) {
      return;
    }

    if (!isInitializedRef.current) {
      if (activePoolBooks.length > 0) {
        isInitializedRef.current = true;
        setQueueIds(shuffleEligibleBooks(activePoolBooks.map(b => b.id)));
      }
      return;
    }

    const eligibleWithRestored = new Set<string>(activePoolIdsSet);
    for (const restoredId of restoredIdsRef.current) {
      if (booksById.has(restoredId)) {
        eligibleWithRestored.add(restoredId);
      }
    }

    setQueueIds(prev =>
      reconcileSwipeQueue(prev, eligibleWithRestored, reviewedIdsRef.current),
    );
  }, [loading, activePoolBooks, activePoolIdsSet, booksById]);

  useEffect(() => {
    return () => {
      if (confirmationTimerRef.current) {
        clearTimeout(confirmationTimerRef.current);
      }
    };
  }, []);

  const currentBookId = queueIds[0] ?? null;
  const nextBookId = queueIds[1] ?? null;
  const currentBook = currentBookId
    ? (booksById.get(currentBookId) ?? null)
    : null;
  const nextBook = nextBookId ? (booksById.get(nextBookId) ?? null) : null;

  useEffect(() => {
    if (!libraryId || queueIds.length === 0) {
      return undefined;
    }

    const upcomingWindow = queueIds.slice(0, 8);
    const runLookahead = () => {
      for (const id of upcomingWindow.slice(1, 4)) {
        const b = booksById.get(id);
        const url = b?.coverUrl || b?.coverUrlRaw;
        if (url && typeof Image !== 'undefined') {
          const img = new Image();
          img.referrerPolicy = 'no-referrer';
          img.src = url;
          if (typeof img.decode === 'function') {
            void img.decode().catch(() => {});
          }
        }
      }

      if (!isOnline || !trpcVanilla.books?.batchGetDetails?.query) {
        return;
      }
      const missingDetailIds = upcomingWindow.filter(id => {
        const b = booksById.get(id);
        return (
          b &&
          !b.synopsis &&
          !synopsisByBookId[id] &&
          !fetchedDetailsIdsRef.current.has(id)
        );
      });

      if (missingDetailIds.length === 0) {
        return;
      }

      for (const id of missingDetailIds) {
        fetchedDetailsIdsRef.current.add(id);
      }

      void trpcVanilla.books.batchGetDetails
        .query({
          libraryId,
          bookIds: missingDetailIds,
          fields: ['synopsis'],
        })
        .then(res => {
          const detailsMap = res?.details;
          if (!detailsMap) {
            return;
          }
          const nextSynopses: Record<string, string> = {};
          const entityPatches: Array<{id: string; synopsis: string}> = [];
          for (const [id, payload] of Object.entries(detailsMap)) {
            if (payload?.synopsis) {
              nextSynopses[id] = payload.synopsis;
              entityPatches.push({id, synopsis: payload.synopsis});
              if (utils.books?.get?.getData?.({libraryId, bookId: id})) {
                utils.books.get.setData({libraryId, bookId: id}, old =>
                  old ? {...old, synopsis: payload.synopsis ?? undefined} : old,
                );
              }
            }
          }
          if (entityPatches.length > 0) {
            useEntityCacheStore
              .getState()
              .upsertBooksDelta(libraryId, entityPatches, {
                bookCountDelta: 0,
              });
            setSynopsisByBookId(prev => ({...prev, ...nextSynopses}));
          }
        })
        .catch(() => {});
    };

    let idleId: number | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      idleId = window.requestIdleCallback(runLookahead);
    } else {
      fallbackTimer = setTimeout(runLookahead, 16);
    }

    return () => {
      if (
        idleId !== null &&
        typeof window !== 'undefined' &&
        'cancelIdleCallback' in window
      ) {
        window.cancelIdleCallback(idleId);
      }
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
      }
    };
  }, [booksById, isOnline, libraryId, queueIds, synopsisByBookId, utils.books]);

  const applyOptimisticBookPatch = useCallback(
    (
      bookId: string,
      options: {
        nextStatus?: string | null;
        reviewedAtIso?: string | null;
        readMarker?: ReadMarker | null;
        finishedAt?: string | null;
      },
    ) => {
      if (!libraryId) {
        return;
      }
      const existingBook = booksById.get(bookId);
      const resolvedStatus =
        options.nextStatus !== undefined
          ? options.nextStatus
          : existingBook
            ? getBookReadingStatusForUser(existingBook)
            : 'unset';

      applyOptimisticReadingStatusPatch(utils, {
        libraryId,
        bookId,
        status: resolvedStatus,
        ...(options.reviewedAtIso !== undefined
          ? {reviewedAtIso: options.reviewedAtIso}
          : {}),
        ...(options.readMarker !== undefined
          ? {readMarker: options.readMarker}
          : {}),
        ...(options.finishedAt !== undefined
          ? {finishedAt: options.finishedAt}
          : {}),
        bookHint: existingBook
          ? {...existingBook, libraryName: library?.name}
          : undefined,
      });
    },
    [booksById, library?.name, libraryId, utils],
  );

  const persistBookStatus = useCallback(
    async (
      bookId: string,
      statusToSave:
        'unset' | 'want_to_read' | 'reading' | 'finished' | 'abandoned',
      fallbackStatus: string | null,
      fallbackReviewedAt: string | null,
      reviewedAtOverride?: string | null,
      options?: {
        readMarker?: ReadMarker;
        fallbackReadMarker?: ReadMarker | null;
        fallbackFinishedAt?: string | null;
      },
    ) => {
      if (!libraryId) {
        return;
      }
      const existingBook = booksById.get(bookId);
      const effectiveReviewedAt =
        reviewedAtOverride !== undefined
          ? reviewedAtOverride
          : new Date().toISOString();

      try {
        setMutationError(null);
        await mutateReadingProgressOfflineAware(
          {
            libraryId,
            bookId,
            status: statusToSave,
            isSwipeDecision: true,
            reviewedAt: effectiveReviewedAt,
            ...(options?.readMarker ? {readMarker: options.readMarker} : {}),
            ...(options?.readMarker === 'bulk' ? {finishedAt: null} : {}),
            bookTitle: existingBook?.title,
            bookAuthor: existingBook?.author,
            ...(existingBook?.title
              ? {
                  bookHint: {
                    title: existingBook.title,
                    author: existingBook.author || 'Unknown Author',
                    libraryName: library?.name,
                    coverUrl: existingBook.coverUrl,
                    coverUrlRaw: existingBook.coverUrlRaw,
                    isbn: existingBook.isbn,
                    publishedDate: existingBook.publishedDate,
                    primaryGenre: existingBook.primaryGenre,
                    subgenres: existingBook.subgenres,
                    series: existingBook.series,
                    synopsis: existingBook.synopsis,
                    format: existingBook.format,
                    ownershipStatus: existingBook.ownershipStatus,
                  },
                }
              : {}),
          },
          {
            uid: user?.uid,
            utils,
            skipLocalOverlay: true,
          },
        );
      } catch (err) {
        console.warn('Failed to update reading status during swipe:', err);
        applyOptimisticBookPatch(bookId, {
          nextStatus: fallbackStatus,
          reviewedAtIso: fallbackReviewedAt,
          readMarker: options?.fallbackReadMarker ?? null,
          finishedAt: options?.fallbackFinishedAt ?? null,
        });
        setMutationError(
          'Could not save status change. Your last action was restored.',
        );
      }
    },
    [
      applyOptimisticBookPatch,
      booksById,
      library?.name,
      libraryId,
      user?.uid,
      utils,
    ],
  );

  const persistReadSwipeSkip = useCallback(
    async (
      bookId: string,
      fallbackReviewedAt: string | null,
      reviewedAtOverride?: string | null,
    ) => {
      if (!libraryId) {
        return;
      }
      const existingBook = booksById.get(bookId);
      const effectiveReviewedAt =
        reviewedAtOverride !== undefined
          ? reviewedAtOverride
          : new Date().toISOString();

      try {
        await mutateReadingProgressOfflineAware(
          {
            libraryId,
            bookId,
            swipeSkipOnly: true,
            isSwipeDecision: true,
            reviewedAt: effectiveReviewedAt,
            bookTitle: existingBook?.title,
            bookAuthor: existingBook?.author,
            ...(existingBook?.title
              ? {
                  bookHint: {
                    title: existingBook.title,
                    author: existingBook.author || 'Unknown Author',
                    libraryName: library?.name,
                    coverUrl: existingBook.coverUrl,
                    coverUrlRaw: existingBook.coverUrlRaw,
                    isbn: existingBook.isbn,
                    publishedDate: existingBook.publishedDate,
                    primaryGenre: existingBook.primaryGenre,
                    subgenres: existingBook.subgenres,
                    series: existingBook.series,
                    synopsis: existingBook.synopsis,
                    format: existingBook.format,
                    ownershipStatus: existingBook.ownershipStatus,
                  },
                }
              : {}),
          },
          {
            uid: user?.uid,
            utils,
            skipLocalOverlay: true,
          },
        );
      } catch (err) {
        console.warn('Failed to record swipe review timestamp:', err);
        applyOptimisticBookPatch(bookId, {
          reviewedAtIso: fallbackReviewedAt,
        });
      }
    },
    [
      applyOptimisticBookPatch,
      booksById,
      library?.name,
      libraryId,
      user?.uid,
      utils,
    ],
  );

  const scheduleUndoBanner = useCallback((record: LastSwipeRecord) => {
    if (confirmationTimerRef.current) {
      clearTimeout(confirmationTimerRef.current);
    }
    setLastSwipe(record);
    confirmationTimerRef.current = setTimeout(() => {
      setLastSwipe(current =>
        current?.bookId === record.bookId ? null : current,
      );
    }, UNDO_BANNER_DURATION_MS);
  }, []);

  const handleSwipeDecision = useCallback(
    (action: 'read' | 'want_to_read' | 'skip') => {
      if (!currentBook) {
        return;
      }

      const targetBook = currentBook;
      const previousStatus = getBookReadingStatusForUser(targetBook);
      const previousReviewedAt = targetBook.readStatusReviewedAt ?? null;
      const previousReadMarker = targetBook.readMarker ?? null;
      const previousFinishedAt = targetBook.finishedAt ?? null;
      const nowIso = new Date().toISOString();

      const direction = action === 'skip' ? 'left' : 'right';
      setTransitionMode('swipe');
      setRewindFromDirection(null);
      setExitDirection(direction);
      restoredIdsRef.current.delete(targetBook.id);
      reviewedIdsRef.current.add(targetBook.id);

      setQueueIds(prev => prev.filter(id => id !== targetBook.id));
      setReviewedCount(count => count + 1);

      scheduleUndoBanner({
        bookId: targetBook.id,
        title: targetBook.title,
        action,
        previousStatus,
        previousReviewedAt,
        previousReadMarker,
        previousFinishedAt,
      });

      if (action === 'read' || action === 'want_to_read') {
        const nextStatus = action === 'read' ? 'finished' : 'want_to_read';
        const isBulkRead = action === 'read';
        if (isBulkRead) {
          setMarkedReadCount(count => count + 1);
        }
        applyOptimisticBookPatch(targetBook.id, {
          nextStatus,
          reviewedAtIso: nowIso,
          readMarker: isBulkRead ? 'bulk' : null,
          ...(isBulkRead ? {finishedAt: null} : {}),
        });
        void persistBookStatus(
          targetBook.id,
          nextStatus,
          previousStatus,
          previousReviewedAt,
          undefined,
          {
            ...(isBulkRead ? {readMarker: 'bulk'} : {}),
            fallbackReadMarker: previousReadMarker,
            fallbackFinishedAt: previousFinishedAt,
          },
        );
      } else {
        applyOptimisticBookPatch(targetBook.id, {
          reviewedAtIso: nowIso,
        });
        void persistReadSwipeSkip(targetBook.id, previousReviewedAt);
      }
    },
    [
      applyOptimisticBookPatch,
      currentBook,
      isOnline,
      persistBookStatus,
      persistReadSwipeSkip,
      scheduleUndoBanner,
    ],
  );

  const handleUndoLastSwipe = useCallback(() => {
    if (!lastSwipe) {
      return;
    }
    if (confirmationTimerRef.current) {
      clearTimeout(confirmationTimerRef.current);
      confirmationTimerRef.current = null;
    }

    const {
      bookId,
      action,
      previousStatus,
      previousReviewedAt,
      previousReadMarker = null,
      previousFinishedAt = null,
    } = lastSwipe;
    setLastSwipe(null);
    setTransitionMode('undo');
    setRewindFromDirection(action === 'skip' ? 'left' : 'right');

    reviewedIdsRef.current.delete(bookId);
    restoredIdsRef.current.add(bookId);
    setQueueIds(prev => [bookId, ...prev.filter(id => id !== bookId)]);
    setReviewedCount(count => Math.max(0, count - 1));

    if (action === 'read' || action === 'want_to_read') {
      if (action === 'read') {
        setMarkedReadCount(count => Math.max(0, count - 1));
      }
      const restoredStatus:
        'unset' | 'want_to_read' | 'reading' | 'finished' | 'abandoned' =
        previousStatus === 'reading' ||
        previousStatus === 'want_to_read' ||
        previousStatus === 'finished' ||
        previousStatus === 'abandoned'
          ? previousStatus
          : 'unset';

      applyOptimisticBookPatch(bookId, {
        nextStatus: restoredStatus,
        reviewedAtIso: previousReviewedAt,
        readMarker: previousReadMarker,
        finishedAt: previousFinishedAt,
      });
      if (
        !isOnline &&
        user?.uid &&
        libraryId &&
        restoredStatus === 'unset' &&
        previousReviewedAt === null
      ) {
        void offlineOutboxCoordinator.cancelPendingReadingIntent(
          user.uid,
          libraryId,
          bookId,
        );
      } else {
        void persistBookStatus(
          bookId,
          restoredStatus,
          action === 'read' ? 'finished' : 'want_to_read',
          new Date().toISOString(),
          previousReviewedAt,
          {
            ...(restoredStatus === 'finished' && previousReadMarker
              ? {readMarker: previousReadMarker}
              : {}),
            fallbackReadMarker: action === 'read' ? 'bulk' : null,
            fallbackFinishedAt: null,
          },
        );
      }
    } else {
      applyOptimisticBookPatch(bookId, {
        reviewedAtIso: previousReviewedAt,
      });
      if (!isOnline && user?.uid && libraryId && previousReviewedAt === null) {
        void offlineOutboxCoordinator.cancelPendingReadingIntent(
          user.uid,
          libraryId,
          bookId,
        );
      } else {
        void persistReadSwipeSkip(
          bookId,
          new Date().toISOString(),
          previousReviewedAt,
        );
      }
    }
  }, [
    applyOptimisticBookPatch,
    isOnline,
    lastSwipe,
    libraryId,
    persistBookStatus,
    persistReadSwipeSkip,
    user?.uid,
  ]);

  const handleBrowseRecentlyCheckedAgain = useCallback(() => {
    reviewedIdsRef.current = new Set();
    restoredIdsRef.current = new Set();
    isInitializedRef.current = true;
    setTransitionMode('swipe');
    setRewindFromDirection(null);
    setIncludeRecentlyChecked(true);
    const allUnreadIds = allUnreadBooks.map(b => b.id);
    setQueueIds(shuffleEligibleBooks(allUnreadIds));
  }, [allUnreadBooks]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'z'
      ) {
        if (lastSwipe) {
          event.preventDefault();
          handleUndoLastSwipe();
        }
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handleSwipeDecision('skip');
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleSwipeDecision('read');
      } else if (event.key.toLowerCase() === 'w') {
        event.preventDefault();
        handleSwipeDecision('want_to_read');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSwipeDecision, handleUndoLastSwipe, lastSwipe]);

  const remainingInQueueCount = queueIds.length;
  const friendlyReturnTime = useMemo(
    () => formatFriendlyReturnTime(nextReadyAtMs),
    [nextReadyAtMs],
  );

  return {
    library,
    books,
    loading,
    isOnline,
    currentBook,
    nextBook,
    synopsisByBookId,
    remainingInQueueCount,
    reviewedCount,
    markedReadCount,
    allUnreadCount: allUnreadBooks.length,
    recentlyCheckedCount: recentlyCheckedBooks.length,
    friendlyReturnTime,
    lastSwipe,
    exitDirection,
    transitionMode,
    rewindFromDirection,
    mutationError,
    handleSwipeDecision,
    handleUndoLastSwipe,
    handleBrowseRecentlyCheckedAgain,
  };
}
