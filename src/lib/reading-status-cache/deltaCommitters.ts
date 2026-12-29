import type {QueryClient} from '@tanstack/react-query';
import {computeAuthorCanonicalKey} from '../authorNormalization';
import {extractProcedureAndInput} from '../idbQueryShardPersister';
import {queryClient as defaultQueryClient} from '../queryClient';
import {evictPreloadedBookDetails} from '../../pages/book-details/useAdjacentBooksPreloader';
import type {BookRecommendationItem} from '../../schemas/recommendation';
import {
  clearBookEnrichmentFieldOnEntity,
  makeEntityBookKey,
  mergeBookPreservingHeavyDetails,
} from '../../stores/entityCacheHelpers';
import {
  useEntityCacheStore,
  type EntityRollbackSnapshot,
} from '../../stores/entityCacheStore';
import type {
  Book,
  Library,
  ReadingShelfSummary,
  TrackedBookItem,
  UnreadLibraryBookItem,
} from '../../types';
import {
  adjustLibraryBookCountInCaches,
  cancelSlotIfWarm,
  DEFAULT_READING_STATES_LIST_INPUT,
  doesBookMatchListFilters,
  markRecommendationQueriesStale,
  normalizeReadingStatus,
  normalizeRecommendationTitleKey,
  patchAllBookListQueriesForLibrary,
  patchAllLibraryListQueries,
  patchAllReadingStateListQueries,
  patchAllRecommendationQueries,
  patchAllUnreadBookListQueries,
  patchAllWarmBookGetQueriesForLibrary,
  patchBookInListCache,
  recalculateShelfCounts,
  resolveBookRecordFromCaches,
  resolveLibraryNameFromCache,
  UNREAD_CROSS_LIBRARY_LIST_INPUT,
} from './snapshotHelpers';
import type {
  CommitAuthorMergeDeltaParams,
  CommitBookDeleteDeltaParams,
  CommitBookReviewDeltaParams,
  CommitBookUpsertDeltaParams,
  CommitLibraryMetadataResetDeltaParams,
  CommitLibraryRenamedDeltaParams,
  CommitPlaceholderCoversClearedDeltaParams,
  CommitReadingStatusDeltaParams,
  CommitRecommendationDismissalTarget,
  ReadingStatusCacheUtils,
} from './types';

function patchRecommendationsContainer(
  old: unknown,
  transformItems: (
    items: BookRecommendationItem[],
  ) => BookRecommendationItem[] | null,
): unknown {
  if (!old || typeof old !== 'object') {
    return old;
  }
  if (Array.isArray(old)) {
    const next = transformItems(old as BookRecommendationItem[]);
    return next ?? old;
  }
  const container = old as {
    items?: unknown;
    [k: string]: unknown;
  };
  if (!Array.isArray(container.items)) {
    return old;
  }
  const next = transformItems(container.items as BookRecommendationItem[]);
  if (!next) {
    return old;
  }
  return {
    ...container,
    items: next,
  };
}

/**
 * Commits an authoritative reading-status mutation response into the normalized
 * `useEntityCacheStore` and coupled TanStack Query views without full-collection refetches.
 */
export function commitReadingStatusDelta(
  utils: ReadingStatusCacheUtils | undefined,
  params: CommitReadingStatusDeltaParams,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  commitReadingStatusDeltaInternal(utils, params, {
    isOptimistic: false,
    targetQueryClient,
  });
}

export function commitReadingStatusDeltaInternal(
  utils: ReadingStatusCacheUtils | undefined,
  params: CommitReadingStatusDeltaParams,
  options?: {
    isOptimistic?: boolean;
    skipEntityPatch?: boolean;
    targetQueryClient?: QueryClient;
  },
): {version: number; snapshot: EntityRollbackSnapshot} | undefined {
  if (!utils || !params.libraryId || !params.bookId) {
    return undefined;
  }
  const targetQueryClient = options?.targetQueryClient ?? defaultQueryClient;

  const {
    libraryId,
    bookId,
    reviewedAt,
    rating,
    userId,
    startedAt,
    finishedAt,
    readMarker,
    bookSnapshot,
    bookHint,
  } = params;
  const normalizedStatus = normalizeReadingStatus(params.status);

  const mergedHint: (Partial<Book> & {libraryName?: string}) | undefined =
    bookSnapshot || bookHint
      ? {
          ...bookHint,
          ...(bookSnapshot
            ? {
                title: bookSnapshot.title ?? bookHint?.title,
                author: bookSnapshot.author ?? bookHint?.author,
                isbn: bookSnapshot.isbn ?? bookHint?.isbn,
                cleanIsbn: bookSnapshot.cleanIsbn ?? bookHint?.cleanIsbn,
                coverUrl: bookSnapshot.coverUrl ?? bookHint?.coverUrl,
                publishedDate:
                  bookSnapshot.publishedDate ?? bookHint?.publishedDate,
                primaryGenre:
                  bookSnapshot.primaryGenre ?? bookHint?.primaryGenre,
                subgenres: bookHint?.subgenres,
                series: bookSnapshot.series ?? bookHint?.series,
                synopsis: bookHint?.synopsis,
                format: bookSnapshot.format ?? bookHint?.format,
                ownershipStatus:
                  bookSnapshot.ownershipStatus ?? bookHint?.ownershipStatus,
                libraryName: bookSnapshot.libraryName ?? bookHint?.libraryName,
              }
            : {}),
        }
      : undefined;

  const resolvedBook = resolveBookRecordFromCaches(
    utils,
    libraryId,
    bookId,
    mergedHint,
  );

  const entityPatch = options?.skipEntityPatch
    ? undefined
    : useEntityCacheStore.getState().patchReadingState({
        libraryId,
        bookId,
        status: normalizedStatus,
        reviewedAt,
        rating,
        startedAt,
        finishedAt,
        readMarker,
        isbn: resolvedBook?.isbn ?? bookSnapshot?.isbn,
        cleanIsbn: resolvedBook?.cleanIsbn ?? bookSnapshot?.cleanIsbn,
        bookHint:
          resolvedBook && resolvedBook.title
            ? {
                title: resolvedBook.title,
                author: resolvedBook.author || 'Unknown Author',
                libraryName: resolvedBook.libraryName,
                coverUrl: resolvedBook.coverUrl,
                coverUrlRaw: resolvedBook.coverUrlRaw,
                isbn: resolvedBook.isbn,
                publishedDate: resolvedBook.publishedDate,
                primaryGenre: resolvedBook.primaryGenre,
                subgenres: resolvedBook.subgenres,
                series: resolvedBook.series,
                synopsis: resolvedBook.synopsis,
                format: resolvedBook.format,
                ownershipStatus: resolvedBook.ownershipStatus,
                addedAt:
                  typeof resolvedBook.addedAt === 'string'
                    ? resolvedBook.addedAt
                    : resolvedBook.addedAt instanceof Date
                      ? resolvedBook.addedAt.toISOString()
                      : typeof resolvedBook.addedAt === 'number'
                        ? new Date(resolvedBook.addedAt).toISOString()
                        : undefined,
              }
            : undefined,
        isOptimistic: Boolean(options?.isOptimistic),
      });

  // Cancel warm in-flight queries synchronously before applying setData so slower
  // stale background refetches (e.g. startup IDB revalidation) cannot clobber the patch.
  cancelSlotIfWarm(utils.books?.get, {libraryId, bookId});
  // 1. Patch `books.get`
  utils.books?.get?.setData?.({libraryId, bookId}, (old: unknown) => {
    if (!old || typeof old !== 'object') {
      return old;
    }
    const next: Record<string, unknown> = {
      ...(old as Record<string, unknown>),
      readingStatus: normalizedStatus,
    };
    if (reviewedAt !== undefined) {
      next.readStatusReviewedAt = reviewedAt;
    }
    if (rating !== undefined) {
      next.userRating = rating;
    }
    if (startedAt !== undefined) {
      next.startedAt = startedAt ?? undefined;
    }
    if (finishedAt !== undefined) {
      next.finishedAt = finishedAt ?? undefined;
    }
    if (readMarker !== undefined) {
      next.readMarker = readMarker ?? undefined;
    }
    return next;
  });

  if (rating !== undefined && userId) {
    cancelSlotIfWarm(utils.reviews?.list, {libraryId, bookId});
    utils.reviews?.list?.setData?.({libraryId, bookId}, (old: unknown) => {
      if (!old) {
        return old;
      }
      const patchReviews = (
        list: Array<{
          id: string;
          userId: string;
          userName: string;
          rating: number;
          text: string;
          createdAt: string;
        }>,
      ) => {
        let changed = false;
        const nextList = list.map(entry => {
          if (entry.userId !== userId) {
            return entry;
          }
          changed = true;
          return {...entry, rating};
        });
        return {changed, nextList};
      };

      if (Array.isArray(old)) {
        const typedOld = old as Array<{
          id: string;
          userId: string;
          userName: string;
          rating: number;
          text: string;
          createdAt: string;
        }>;
        const {changed, nextList} = patchReviews(typedOld);
        return changed ? nextList : typedOld;
      }
      if (
        typeof old === 'object' &&
        Array.isArray((old as {reviews?: unknown}).reviews)
      ) {
        const {changed, nextList} = patchReviews(
          (
            old as {
              reviews: Array<{
                id: string;
                userId: string;
                userName: string;
                rating: number;
                text: string;
                createdAt: string;
              }>;
            }
          ).reviews,
        );
        return changed
          ? {...(old as Record<string, unknown>), reviews: nextList}
          : old;
      }
      return old;
    });
  }

  // 2. Patch all `book.list` permutations for `libraryId` (including filtered author lists)
  patchAllBookListQueriesForLibrary(
    utils,
    libraryId,
    (old: unknown) =>
      patchBookInListCache(old, bookId, existing => {
        const next: Book = {
          ...existing,
          readingStatus: normalizedStatus,
        };
        if (reviewedAt !== undefined) {
          next.readStatusReviewedAt = reviewedAt;
        }
        if (rating !== undefined) {
          next.userRating = rating;
        }
        if (startedAt !== undefined) {
          next.startedAt = startedAt ?? undefined;
        }
        if (finishedAt !== undefined) {
          next.finishedAt = finishedAt ?? undefined;
        }
        if (readMarker !== undefined) {
          next.readMarker = readMarker ?? undefined;
        }
        return next;
      }),
    targetQueryClient,
  );

  // 3. Patch `readingStates.list`
  patchAllReadingStateListQueries(
    utils,
    (old: unknown) => {
      if (!old || typeof old !== 'object') {
        return old;
      }
      const summary = old as ReadingShelfSummary;
      if (!Array.isArray(summary.items)) {
        return old;
      }

      const exactIdx = summary.items.findIndex(
        item => item.id === bookId && item.libraryId === libraryId,
      );
      const existingIdx =
        exactIdx !== -1
          ? exactIdx
          : summary.items.findIndex(item => item.id === bookId);

      let nextItems: TrackedBookItem[];
      if (normalizedStatus === 'unset') {
        if (existingIdx === -1) {
          return old;
        }
        nextItems = summary.items.filter((_, idx) => idx !== existingIdx);
      } else if (existingIdx !== -1) {
        const existingItem = summary.items[existingIdx];
        const updatedItem: TrackedBookItem = {
          ...existingItem,
          ...(resolvedBook
            ? {
                synopsis: resolvedBook.synopsis ?? existingItem.synopsis,
                coverUrl: resolvedBook.coverUrl ?? existingItem.coverUrl,
              }
            : {}),
          readingStatus: normalizedStatus,
          ...(reviewedAt !== undefined
            ? {readStatusReviewedAt: reviewedAt}
            : {}),
          ...(rating !== undefined ? {userRating: rating} : {}),
          ...(startedAt !== undefined
            ? {startedAt: startedAt ?? undefined}
            : {}),
          ...(finishedAt !== undefined
            ? {finishedAt: finishedAt ?? undefined}
            : {}),
          ...(readMarker !== undefined
            ? {readMarker: readMarker ?? undefined}
            : {}),
        };
        nextItems = summary.items.map((item, idx) =>
          idx === existingIdx ? updatedItem : item,
        );
      } else if (resolvedBook && resolvedBook.title) {
        const isVirtual = libraryId.startsWith('virtual_');
        const newItem: TrackedBookItem = {
          id: bookId,
          libraryId,
          libraryName: resolveLibraryNameFromCache(
            utils,
            libraryId,
            resolvedBook.libraryName,
          ),
          isVirtual,
          ownershipStatus:
            resolvedBook.ownershipStatus ?? (isVirtual ? 'unowned' : 'owned'),
          title: resolvedBook.title,
          author: resolvedBook.author || 'Unknown Author',
          coverUrl: resolvedBook.coverUrl,
          coverUrlRaw: resolvedBook.coverUrlRaw,
          isbn: resolvedBook.isbn,
          publishedDate: resolvedBook.publishedDate,
          primaryGenre: resolvedBook.primaryGenre,
          subgenres: resolvedBook.subgenres,
          series: resolvedBook.series,
          synopsis: resolvedBook.synopsis,
          format: resolvedBook.format ?? 'physical',
          addedAt: resolvedBook.addedAt ?? new Date().toISOString(),
          readingStatus: normalizedStatus,
          ...(reviewedAt !== undefined
            ? {readStatusReviewedAt: reviewedAt}
            : {}),
          ...(rating !== undefined ? {userRating: rating} : {}),
          ...(startedAt ? {startedAt} : {}),
          ...(finishedAt ? {finishedAt} : {}),
          ...(readMarker ? {readMarker} : {}),
        };
        nextItems = [newItem, ...summary.items];
      } else {
        return old;
      }

      return {
        ...summary,
        items: nextItems,
        counts: recalculateShelfCounts(nextItems),
      } satisfies ReadingShelfSummary;
    },
    targetQueryClient,
  );

  // 4. Patch cross-library unread `books.list({libraryId: '-'})`
  if (
    normalizedStatus === 'reading' ||
    normalizedStatus === 'finished' ||
    normalizedStatus === 'abandoned'
  ) {
    patchAllUnreadBookListQueries(
      utils,
      (old: unknown) => {
        if (!old) {
          return old;
        }
        if (Array.isArray(old)) {
          return (old as UnreadLibraryBookItem[]).filter(
            item => !(item.id === bookId && item.libraryId === libraryId),
          );
        }
        if (
          typeof old === 'object' &&
          Array.isArray((old as {books?: unknown}).books)
        ) {
          const container = old as {
            books: UnreadLibraryBookItem[];
            totalCount?: number;
            [k: string]: unknown;
          };
          const filtered = container.books.filter(
            item => !(item.id === bookId && item.libraryId === libraryId),
          );
          return {
            ...container,
            books: filtered,
            ...(typeof container.totalCount === 'number'
              ? {
                  totalCount: Math.max(
                    0,
                    container.totalCount -
                      (container.books.length - filtered.length),
                  ),
                }
              : {}),
          };
        }
        return old;
      },
      targetQueryClient,
    );
  } else if (
    !libraryId.startsWith('virtual_') &&
    resolvedBook &&
    resolvedBook.title &&
    resolvedBook.ownershipStatus !== 'unowned'
  ) {
    const unreadStatus: 'unset' | 'want_to_read' =
      normalizedStatus === 'want_to_read' ? 'want_to_read' : 'unset';
    const unreadCandidate: UnreadLibraryBookItem = {
      id: bookId,
      libraryId,
      libraryName: resolveLibraryNameFromCache(
        utils,
        libraryId,
        resolvedBook.libraryName,
      ),
      title: resolvedBook.title,
      author: resolvedBook.author || 'Unknown Author',
      coverUrl: resolvedBook.coverUrl,
      coverUrlRaw: resolvedBook.coverUrlRaw,
      isbn: resolvedBook.isbn,
      publishedDate: resolvedBook.publishedDate,
      primaryGenre: resolvedBook.primaryGenre,
      subgenres: resolvedBook.subgenres,
      series: resolvedBook.series,
      synopsis: resolvedBook.synopsis,
      format: resolvedBook.format ?? 'physical',
      addedAt: resolvedBook.addedAt ?? new Date().toISOString(),
      readingStatus: unreadStatus,
    };

    patchAllUnreadBookListQueries(
      utils,
      (old: unknown) => {
        if (!old) {
          return old;
        }
        const upsertUnreadList = (
          list: UnreadLibraryBookItem[],
        ): {next: UnreadLibraryBookItem[]; delta: number} => {
          const idx = list.findIndex(
            item => item.id === bookId && item.libraryId === libraryId,
          );
          if (idx !== -1) {
            return {
              next: list.map((item, i) =>
                i === idx ? {...item, readingStatus: unreadStatus} : item,
              ),
              delta: 0,
            };
          }
          return {next: [unreadCandidate, ...list], delta: 1};
        };
        if (Array.isArray(old)) {
          return upsertUnreadList(old as UnreadLibraryBookItem[]).next;
        }
        if (
          typeof old === 'object' &&
          Array.isArray((old as {books?: unknown}).books)
        ) {
          const container = old as {
            books: UnreadLibraryBookItem[];
            totalCount?: number;
            [k: string]: unknown;
          };
          const {next, delta} = upsertUnreadList(container.books);
          return {
            ...container,
            books: next,
            ...(typeof container.totalCount === 'number' && delta !== 0
              ? {totalCount: Math.max(0, container.totalCount + delta)}
              : {}),
          };
        }
        return old;
      },
      targetQueryClient,
    );
  }

  // 5. Reconcile `readingTracker.getRecommendations` immediately so suggested books
  // started/finished/abandoned disappear in 0ms and `want_to_read` state stays aligned
  const resolvedTitleKey = normalizeRecommendationTitleKey(resolvedBook?.title);
  patchAllRecommendationQueries(
    utils,
    old =>
      patchRecommendationsContainer(old, items => {
        if (
          normalizedStatus === 'reading' ||
          normalizedStatus === 'finished' ||
          normalizedStatus === 'abandoned'
        ) {
          const filtered = items.filter(item => {
            if (item.libraryId === libraryId && item.bookId === bookId) {
              return false;
            }
            if (
              resolvedTitleKey &&
              normalizeRecommendationTitleKey(item.title) === resolvedTitleKey
            ) {
              return false;
            }
            return true;
          });
          return filtered.length !== items.length ? filtered : null;
        }

        const nextRecStatus: 'unset' | 'want_to_read' =
          normalizedStatus === 'want_to_read' ? 'want_to_read' : 'unset';
        let changed = false;
        const mapped = items.map(item => {
          const matchesShelfBook =
            item.libraryId === libraryId && item.bookId === bookId;
          const matchesExternalTitle =
            !item.bookId &&
            Boolean(resolvedTitleKey) &&
            normalizeRecommendationTitleKey(item.title) === resolvedTitleKey;
          if (
            (matchesShelfBook || matchesExternalTitle) &&
            item.readingStatus !== nextRecStatus
          ) {
            changed = true;
            return {
              ...item,
              readingStatus: nextRecStatus,
            };
          }
          return item;
        });
        return changed ? mapped : null;
      }),
    targetQueryClient,
  );

  if (!options?.isOptimistic) {
    markRecommendationQueriesStale(targetQueryClient);
  }

  return entityPatch;
}

/**
 * Surgically upserts a newly created or edited book into `useEntityCacheStore`,
 * `book.get`, `book.list`, `readingTracker.getShelf`, `readingTracker.getUnreadLibraryBooks`,
 * and library counts.
 */
export function commitBookUpsertDelta(
  utils: ReadingStatusCacheUtils | undefined,
  params: CommitBookUpsertDeltaParams,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  if (!utils || !params.libraryId || !params.book?.id) {
    return;
  }

  const {libraryId, book, libraryName, bookCountDelta = 0} = params;
  const bookId = book.id;
  evictPreloadedBookDetails(libraryId, [bookId]);
  const normalizedBook: Book = {
    format: 'physical',
    addedAt: new Date().toISOString(),
    ...book,
    id: bookId,
    libraryId,
  };

  useEntityCacheStore.getState().upsertBooksDelta(libraryId, [normalizedBook], {
    bookCountDelta,
  });

  // 1. Upsert `books.get` (preserving heavy /bookDetails fields when absent from partial edits)
  cancelSlotIfWarm(utils.books?.get, {libraryId, bookId}, {force: true});
  utils.books?.get?.setData?.({libraryId, bookId}, (old: unknown) => {
    if (!old || typeof old !== 'object') {
      return normalizedBook;
    }
    return mergeBookPreservingHeavyDetails(old as Book, normalizedBook);
  });

  // 2. Upsert all `books.list` permutations for `libraryId` (respecting filtered sub-queries)
  if (!libraryId.startsWith('virtual_')) {
    patchAllBookListQueriesForLibrary(
      utils,
      libraryId,
      (old: unknown, input: Record<string, unknown> | undefined) => {
        if (!old) {
          return old;
        }
        const filters = input?.filter;
        const matchesFilter = doesBookMatchListFilters(normalizedBook, filters);

        const upsertArray = (
          list: Book[],
        ): {next: Book[]; lengthDelta: number} => {
          const idx = list.findIndex(b => b.id === bookId);
          if (idx !== -1) {
            const merged = mergeBookPreservingHeavyDetails(
              list[idx],
              normalizedBook,
            );
            if (!doesBookMatchListFilters(merged, filters)) {
              const filteredOut = list.filter((_, i) => i !== idx);
              return {next: filteredOut, lengthDelta: -1};
            }
            return {
              next: list.map((b, i) => (i === idx ? merged : b)),
              lengthDelta: 0,
            };
          }
          if (!matchesFilter) {
            return {next: list, lengthDelta: 0};
          }
          const pageSize =
            typeof input?.pageSize === 'number' && input.pageSize > 0
              ? input.pageSize
              : undefined;
          const prepended = [normalizedBook, ...list];
          return {
            next: pageSize ? prepended.slice(0, pageSize) : prepended,
            lengthDelta: 1,
          };
        };

        if (Array.isArray(old)) {
          return upsertArray(old as Book[]).next;
        }
        if (
          typeof old === 'object' &&
          Array.isArray((old as {books?: unknown}).books)
        ) {
          const container = old as {
            books: Book[];
            totalCount?: number;
            [k: string]: unknown;
          };
          const {next, lengthDelta} = upsertArray(container.books);
          return {
            ...container,
            books: next,
            ...(lengthDelta !== 0 && typeof container.totalCount === 'number'
              ? {totalCount: Math.max(0, container.totalCount + lengthDelta)}
              : {}),
          };
        }
        return old;
      },
      targetQueryClient,
    );
  }

  // 3. Synchronize reading shelf & unread shelf if status is set or item already tracked
  const effectiveStatus = normalizeReadingStatus(normalizedBook.readingStatus);
  if (effectiveStatus !== 'unset') {
    commitReadingStatusDeltaInternal(
      utils,
      {
        libraryId,
        bookId,
        status: effectiveStatus,
        ...(normalizedBook.startedAt !== undefined
          ? {startedAt: normalizedBook.startedAt}
          : {}),
        ...(normalizedBook.finishedAt !== undefined
          ? {finishedAt: normalizedBook.finishedAt}
          : {}),
        ...(normalizedBook.readMarker !== undefined
          ? {readMarker: normalizedBook.readMarker}
          : {}),
        bookHint: {...normalizedBook, libraryName},
      },
      {isOptimistic: false, targetQueryClient},
    );
  } else {
    patchAllReadingStateListQueries(
      utils,
      (old: unknown) => {
        if (!old || typeof old !== 'object') {
          return old;
        }
        const summary = old as ReadingShelfSummary;
        if (!Array.isArray(summary.items)) {
          return old;
        }
        const idx = summary.items.findIndex(
          item => item.id === bookId && item.libraryId === libraryId,
        );
        if (idx === -1) {
          return old;
        }
        const nextItems = summary.items.map((item, i) =>
          i === idx
            ? {
                ...item,
                title: normalizedBook.title,
                author: normalizedBook.author,
                coverUrl: normalizedBook.coverUrl ?? item.coverUrl,
                isbn: normalizedBook.isbn ?? item.isbn,
                primaryGenre: normalizedBook.primaryGenre ?? item.primaryGenre,
                subgenres: normalizedBook.subgenres ?? item.subgenres,
                series: normalizedBook.series ?? item.series,
                synopsis: normalizedBook.synopsis ?? item.synopsis,
              }
            : item,
        );
        return {
          ...summary,
          items: nextItems,
        };
      },
      targetQueryClient,
    );

    if (
      !libraryId.startsWith('virtual_') &&
      normalizedBook.ownershipStatus !== 'unowned'
    ) {
      commitReadingStatusDeltaInternal(
        utils,
        {
          libraryId,
          bookId,
          status: 'unset',
          bookHint: {...normalizedBook, libraryName},
        },
        {isOptimistic: false, skipEntityPatch: true, targetQueryClient},
      );
    }
  }

  // 4. Adjust library bookCount
  if (bookCountDelta !== 0) {
    adjustLibraryBookCountInCaches(
      utils,
      libraryId,
      bookCountDelta,
      targetQueryClient,
    );
  }
}

/**
 * Commits a book deletion across `useEntityCacheStore`, `book.get`, `book.list`,
 * `readingTracker.getShelf`, `readingTracker.getUnreadLibraryBooks`,
 * `readingTracker.getRecommendations`, and library counts.
 */
export function commitBookDeleteDelta(
  utils: ReadingStatusCacheUtils | undefined,
  params: CommitBookDeleteDeltaParams,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  if (!utils || !params.libraryId || !params.bookId) {
    return;
  }
  const {
    libraryId,
    bookId,
    bookCountDelta = -1,
    alreadyRemovedOptimistically = false,
  } = params;
  evictPreloadedBookDetails(libraryId, [bookId]);
  if (!alreadyRemovedOptimistically) {
    removeBookFromReadingCaches(utils, {libraryId, bookId}, targetQueryClient);
  }
  cancelSlotIfWarm(utils.books?.get, {libraryId, bookId}, {force: true});
  utils.books?.get?.setData?.({libraryId, bookId}, undefined);
  if (bookCountDelta !== 0) {
    useEntityCacheStore
      .getState()
      .adjustLibraryBookCount(libraryId, bookCountDelta);
    adjustLibraryBookCountInCaches(
      utils,
      libraryId,
      bookCountDelta,
      targetQueryClient,
    );
  }

  void utils.duplicateClusters?.getReport?.invalidate?.({libraryId});
  if (
    targetQueryClient.getQueryCache().findAll({
      predicate: q => {
        const {procedure, input} = extractProcedureAndInput(q.queryKey);
        return (
          procedure === 'constellations.get' &&
          (input?.libraryId === libraryId || input?.libraryId === undefined)
        );
      },
    }).length > 0
  ) {
    void targetQueryClient.invalidateQueries({
      predicate: q => {
        const {procedure, input} = extractProcedureAndInput(q.queryKey);
        return (
          procedure === 'constellations.get' &&
          (input?.libraryId === libraryId || input?.libraryId === undefined)
        );
      },
      refetchType: 'none',
    });
  }
}

/**
 * Commits a newly saved book review into `book.listReviews`
 * (replacing any optimistic `temp-*` entry or existing review by the same `userId`)
 * and synchronizes `userRating` across `useEntityCacheStore`, `book.get`, `book.list`,
 * and `readingTracker.getShelf`.
 */
export function commitBookReviewDelta(
  utils: ReadingStatusCacheUtils | undefined,
  params: CommitBookReviewDeltaParams,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  if (!utils || !params.libraryId || !params.bookId) {
    return;
  }
  const {libraryId, bookId, review} = params;
  const entityKey = makeEntityBookKey(libraryId, bookId);
  if (useEntityCacheStore.getState().booksByKey[entityKey]) {
    useEntityCacheStore
      .getState()
      .upsertBooksDelta(libraryId, [{id: bookId, userRating: review.rating}], {
        bookCountDelta: 0,
      });
  }

  cancelSlotIfWarm(utils.reviews?.list, {libraryId, bookId});
  utils.reviews?.list?.setData?.({libraryId, bookId}, (old: unknown) => {
    const existingList: Array<{
      id: string;
      userId: string;
      userName: string;
      rating: number;
      text: string;
      createdAt: string;
    }> = Array.isArray(old)
      ? (old as Array<{
          id: string;
          userId: string;
          userName: string;
          rating: number;
          text: string;
          createdAt: string;
        }>)
      : old &&
          typeof old === 'object' &&
          Array.isArray((old as {reviews?: unknown}).reviews)
        ? (
            old as {
              reviews: Array<{
                id: string;
                userId: string;
                userName: string;
                rating: number;
                text: string;
                createdAt: string;
              }>;
            }
          ).reviews
        : [];

    const filtered = existingList.filter(
      r =>
        r.userId !== review.userId &&
        r.id !== review.id &&
        !String(r.id).startsWith('temp-'),
    );
    return {
      reviews: [review, ...filtered],
    };
  });

  cancelSlotIfWarm(utils.books?.get, {libraryId, bookId});
  utils.books?.get?.setData?.({libraryId, bookId}, (old: unknown) => {
    if (!old || typeof old !== 'object') {
      return old;
    }
    return {
      ...(old as Record<string, unknown>),
      userRating: review.rating,
    };
  });

  patchAllBookListQueriesForLibrary(
    utils,
    libraryId,
    (old: unknown) =>
      patchBookInListCache(old, bookId, existing => ({
        ...existing,
        userRating: review.rating,
      })),
    targetQueryClient,
  );

  patchAllReadingStateListQueries(
    utils,
    (old: unknown) => {
      if (!old || typeof old !== 'object') {
        return old;
      }
      const summary = old as ReadingShelfSummary;
      if (!Array.isArray(summary.items)) {
        return old;
      }
      const idx = summary.items.findIndex(
        item => item.id === bookId && item.libraryId === libraryId,
      );
      if (idx === -1) {
        return old;
      }
      return {
        ...summary,
        items: summary.items.map((item, i) =>
          i === idx ? {...item, userRating: review.rating} : item,
        ),
      };
    },
    targetQueryClient,
  );
}

/**
 * Optimistically removes a deleted book across `useEntityCacheStore`, all `book.list`
 * queries, `readingTracker.getShelf`, `readingTracker.getUnreadLibraryBooks`, and
 * `readingTracker.getRecommendations`, returning a version-guarded rollback function.
 */
export function removeBookFromReadingCaches(
  utils: ReadingStatusCacheUtils | undefined,
  params: {libraryId: string; bookId: string},
  targetQueryClient: QueryClient = defaultQueryClient,
): () => void {
  if (!utils || !params.libraryId || !params.bookId) {
    return () => {};
  }
  const {libraryId, bookId} = params;
  evictPreloadedBookDetails(libraryId, [bookId]);
  const prevBookGet = utils.books?.get?.getData?.({libraryId, bookId});
  const prevBookList = utils.books?.list?.getData?.({libraryId});
  const prevShelfAll = utils.readingStates?.list?.getData?.(
    DEFAULT_READING_STATES_LIST_INPUT,
  );
  const prevUnread = utils.books?.list?.getData?.(
    UNREAD_CROSS_LIBRARY_LIST_INPUT,
  );
  const prevClientBookLists = targetQueryClient
    .getQueryCache()
    .findAll({
      predicate: q => {
        const {procedure, input} = extractProcedureAndInput(q.queryKey);
        return (
          procedure === 'books.list' &&
          (input?.libraryId === libraryId || input?.libraryId === '-')
        );
      },
    })
    .map(q => ({queryKey: q.queryKey, data: q.state.data}));
  const prevClientReadingStates = targetQueryClient
    .getQueryCache()
    .findAll({
      predicate: q =>
        extractProcedureAndInput(q.queryKey).procedure === 'readingStates.list',
    })
    .map(q => ({queryKey: q.queryKey, data: q.state.data}));
  const prevClientRecommendations = targetQueryClient
    .getQueryCache()
    .findAll({
      predicate: q =>
        extractProcedureAndInput(q.queryKey).procedure ===
        'recommendations.list',
    })
    .map(q => ({queryKey: q.queryKey, data: q.state.data}));

  const removeExpectedVersion =
    useEntityCacheStore.getState().nextMutationVersion;
  const [entitySnapshot] = useEntityCacheStore
    .getState()
    .removeBooks(libraryId, [bookId]);

  cancelSlotIfWarm(utils.books?.get, {libraryId, bookId}, {force: true});
  patchAllBookListQueriesForLibrary(
    utils,
    libraryId,
    (old: unknown) => patchBookInListCache(old, bookId, () => null),
    targetQueryClient,
  );

  patchAllReadingStateListQueries(
    utils,
    (old: unknown) => {
      if (!old || typeof old !== 'object') {
        return old;
      }
      const summary = old as ReadingShelfSummary;
      if (!Array.isArray(summary.items)) {
        return old;
      }
      const nextItems = summary.items.filter(
        item => !(item.id === bookId && item.libraryId === libraryId),
      );
      if (nextItems.length === summary.items.length) {
        return old;
      }
      return {
        ...summary,
        items: nextItems,
        counts: recalculateShelfCounts(nextItems),
      } satisfies ReadingShelfSummary;
    },
    targetQueryClient,
  );

  patchAllUnreadBookListQueries(
    utils,
    (old: unknown) => {
      if (!old) {
        return old;
      }
      if (Array.isArray(old)) {
        return (old as UnreadLibraryBookItem[]).filter(
          item => !(item.id === bookId && item.libraryId === libraryId),
        );
      }
      if (
        typeof old === 'object' &&
        Array.isArray((old as {books?: unknown}).books)
      ) {
        const container = old as {
          books: UnreadLibraryBookItem[];
          totalCount?: number;
          [k: string]: unknown;
        };
        const filtered = container.books.filter(
          item => !(item.id === bookId && item.libraryId === libraryId),
        );
        return {
          ...container,
          books: filtered,
          ...(typeof container.totalCount === 'number'
            ? {
                totalCount: Math.max(
                  0,
                  container.totalCount -
                    (container.books.length - filtered.length),
                ),
              }
            : {}),
        };
      }
      return old;
    },
    targetQueryClient,
  );

  patchAllRecommendationQueries(
    utils,
    old =>
      patchRecommendationsContainer(old, items => {
        const filtered = items.filter(
          item => !(item.libraryId === libraryId && item.bookId === bookId),
        );
        return filtered.length !== items.length ? filtered : null;
      }),
    targetQueryClient,
  );

  return () => {
    if (entitySnapshot) {
      const didRollback = useEntityCacheStore
        .getState()
        .rollbackEntitySnapshot(entitySnapshot, removeExpectedVersion);
      if (!didRollback) {
        return;
      }
    }
    if (prevBookGet !== undefined) {
      utils.books?.get?.setData?.({libraryId, bookId}, prevBookGet);
    }
    if (prevClientBookLists.length > 0) {
      for (const snap of prevClientBookLists) {
        if (snap.data !== undefined) {
          targetQueryClient.setQueryData(snap.queryKey, snap.data);
        }
      }
    } else {
      if (prevBookList !== undefined) {
        utils.books?.list?.setData?.({libraryId}, prevBookList);
      }
      if (prevUnread !== undefined) {
        utils.books?.list?.setData?.(
          UNREAD_CROSS_LIBRARY_LIST_INPUT,
          prevUnread,
        );
      }
    }
    if (prevClientReadingStates.length > 0) {
      for (const snap of prevClientReadingStates) {
        if (snap.data !== undefined) {
          targetQueryClient.setQueryData(snap.queryKey, snap.data);
        }
      }
    } else if (prevShelfAll !== undefined) {
      utils.readingStates?.list?.setData?.(
        DEFAULT_READING_STATES_LIST_INPUT,
        prevShelfAll,
      );
    }
    for (const snap of prevClientRecommendations) {
      if (snap.data !== undefined) {
        targetQueryClient.setQueryData(snap.queryKey, snap.data);
      }
    }
  };
}

/**
 * Permanently removes a dismissed recommendation from all cached
 * `readingTracker.getRecommendations` queries so the updated list persists
 * to IndexedDB `editorial-daily` and never reappears on remount or reload.
 */
export function commitRecommendationDismissal(
  utils: ReadingStatusCacheUtils | null | undefined,
  target: CommitRecommendationDismissalTarget | string,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  const title = typeof target === 'string' ? target : target.title;
  const targetBookId = typeof target === 'string' ? undefined : target.bookId;
  const targetLibId = typeof target === 'string' ? undefined : target.libraryId;
  const dismissedKey = normalizeRecommendationTitleKey(title);
  if (!dismissedKey && !targetBookId) {
    return;
  }

  patchAllRecommendationQueries(
    utils,
    old =>
      patchRecommendationsContainer(old, items => {
        const filtered = items.filter(item => {
          if (
            targetBookId &&
            targetLibId &&
            item.bookId === targetBookId &&
            item.libraryId === targetLibId
          ) {
            return false;
          }
          if (
            dismissedKey &&
            normalizeRecommendationTitleKey(item.title) === dismissedKey
          ) {
            return false;
          }
          return true;
        });
        return filtered.length !== items.length ? filtered : null;
      }),
    targetQueryClient,
  );
}

/**
 * Synchronously inserts a newly created library into `useEntityCacheStore`,
 * `library.get({libraryId})`, and all cached `library.list` queries.
 */
export function commitLibraryCreatedDelta(
  utils: ReadingStatusCacheUtils | null | undefined,
  library: Partial<Library> & {id: string; name: string},
  targetQueryClient: QueryClient = defaultQueryClient,
): Library {
  const hydrated: Library = {
    ownerId: library.ownerId ?? '',
    ownerName: library.ownerName ?? '',
    createdAt: library.createdAt ?? new Date().toISOString(),
    bookCount: library.bookCount ?? 0,
    ownershipType: library.ownershipType ?? 'owned',
    callerRole: library.callerRole ?? 'owner',
    isOwner: library.isOwner ?? true,
    canEdit: library.canEdit ?? true,
    ...library,
  };

  useEntityCacheStore.getState().upsertLibrary(hydrated);
  utils?.libraries?.get?.setData?.({libraryId: hydrated.id}, hydrated);

  patchAllLibraryListQueries(
    utils,
    (old, input) => {
      if (!old) {
        return old;
      }
      const scopes = Array.isArray(input?.scopes)
        ? (input.scopes as string[])
        : undefined;
      const isSharedOnly =
        scopes !== undefined &&
        scopes.length > 0 &&
        !scopes.includes('owned') &&
        !scopes.includes('all');
      if (isSharedOnly && hydrated.ownershipType === 'owned') {
        return old;
      }

      const upsertLibList = (list: Library[]): Library[] => {
        const idx = list.findIndex(entry => entry.id === hydrated.id);
        if (idx !== -1) {
          return list.map((entry, i) =>
            i === idx ? {...entry, ...hydrated} : entry,
          );
        }
        return [hydrated, ...list];
      };

      if (Array.isArray(old)) {
        return upsertLibList(old as Library[]);
      }
      if (
        typeof old === 'object' &&
        Array.isArray((old as {libraries?: unknown}).libraries)
      ) {
        const container = old as {libraries: Library[]; [k: string]: unknown};
        return {
          ...container,
          libraries: upsertLibList(container.libraries),
        };
      }
      return old;
    },
    targetQueryClient,
  );

  return hydrated;
}

/**
 * Synchronously propagates a library rename across `useEntityCacheStore`,
 * `library.get`, all `library.list` scopes, `readingTracker.getShelf`,
 * `readingTracker.getUnreadLibraryBooks`, and `readingTracker.getRecommendations`
 * with zero `book.list` network refetches.
 */
export function commitLibraryRenamedDelta(
  utils: ReadingStatusCacheUtils | null | undefined,
  params: CommitLibraryRenamedDeltaParams,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  const trimmedName = params.name.trim();
  const {libraryId} = params;
  if (!libraryId || !trimmedName) {
    return;
  }

  const entityStore = useEntityCacheStore.getState();
  const existingEntityLib = entityStore.librariesById[libraryId];
  if (existingEntityLib) {
    entityStore.upsertLibrary({
      ...existingEntityLib,
      name: trimmedName,
    });
  }

  const prefix = `${libraryId}:`;
  const booksWithLibraryName: Array<Partial<Book> & {id: string}> = [];
  for (const [key, book] of Object.entries(entityStore.booksByKey)) {
    if (key.startsWith(prefix) && book.libraryName !== trimmedName) {
      booksWithLibraryName.push({
        id: book.id,
        libraryName: trimmedName,
      });
    }
  }
  if (booksWithLibraryName.length > 0) {
    entityStore.upsertBooksDelta(libraryId, booksWithLibraryName, {
      bookCountDelta: 0,
    });
  }

  cancelSlotIfWarm(utils?.libraries?.get, {libraryId});
  utils?.libraries?.get?.setData?.({libraryId}, (old: unknown) => {
    if (!old || typeof old !== 'object') {
      return old;
    }
    return {
      ...(old as Library),
      name: trimmedName,
    };
  });

  patchAllLibraryListQueries(
    utils,
    old => {
      if (!old) {
        return old;
      }
      const renameInList = (list: Library[]): Library[] =>
        list.map(entry =>
          entry.id === libraryId ? {...entry, name: trimmedName} : entry,
        );
      if (Array.isArray(old)) {
        return renameInList(old as Library[]);
      }
      if (
        typeof old === 'object' &&
        Array.isArray((old as {libraries?: unknown}).libraries)
      ) {
        const container = old as {libraries: Library[]; [k: string]: unknown};
        return {
          ...container,
          libraries: renameInList(container.libraries),
        };
      }
      return old;
    },
    targetQueryClient,
  );

  patchAllReadingStateListQueries(
    utils,
    (old: unknown) => {
      if (!old || typeof old !== 'object') {
        return old;
      }
      const summary = old as ReadingShelfSummary;
      if (!Array.isArray(summary.items)) {
        return old;
      }
      let changed = false;
      const nextItems = summary.items.map(item => {
        if (item.libraryId === libraryId && item.libraryName !== trimmedName) {
          changed = true;
          return {
            ...item,
            libraryName: trimmedName,
          };
        }
        return item;
      });
      return changed ? {...summary, items: nextItems} : old;
    },
    targetQueryClient,
  );

  patchAllUnreadBookListQueries(
    utils,
    (old: unknown) => {
      if (!old) {
        return old;
      }
      const renameUnread = (
        list: UnreadLibraryBookItem[],
      ): {changed: boolean; next: UnreadLibraryBookItem[]} => {
        let changed = false;
        const next = list.map(item => {
          if (
            item.libraryId === libraryId &&
            item.libraryName !== trimmedName
          ) {
            changed = true;
            return {
              ...item,
              libraryName: trimmedName,
            };
          }
          return item;
        });
        return {changed, next};
      };
      if (Array.isArray(old)) {
        const typed = old as UnreadLibraryBookItem[];
        const {changed, next} = renameUnread(typed);
        return changed ? next : typed;
      }
      if (
        typeof old === 'object' &&
        Array.isArray((old as {books?: unknown}).books)
      ) {
        const container = old as {
          books: UnreadLibraryBookItem[];
          [k: string]: unknown;
        };
        const {changed, next} = renameUnread(container.books);
        return changed ? {...container, books: next} : old;
      }
      return old;
    },
    targetQueryClient,
  );

  patchAllRecommendationQueries(
    utils,
    old =>
      patchRecommendationsContainer(old, items => {
        let changed = false;
        const mapped = items.map(item => {
          if (item.libraryId !== libraryId) {
            return item;
          }
          const nextMatchTag = item.matchTag.startsWith(
            'From Your Libraries · ',
          )
            ? `From Your Libraries · ${trimmedName}`
            : item.matchTag;
          if (
            item.libraryName === trimmedName &&
            item.matchTag === nextMatchTag
          ) {
            return item;
          }
          changed = true;
          return {
            ...item,
            libraryName: trimmedName,
            matchTag: nextMatchTag,
          };
        });
        return changed ? mapped : null;
      }),
    targetQueryClient,
  );
}

/**
 * Synchronously propagates a Shelf Care author standardization across
 * `useEntityCacheStore`, all `book.list` queries (invalidating filtered author
 * sub-queries), all warm `book.get` queries, `readingTracker.getShelf`,
 * `readingTracker.getUnreadLibraryBooks`, and `readingTracker.getRecommendations`
 * without re-downloading 1,000 books.
 */
export function commitAuthorMergeDelta(
  utils: ReadingStatusCacheUtils | null | undefined,
  params: CommitAuthorMergeDeltaParams,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  const {libraryId, canonicalAuthor, updatedBookIds, propagatedAuthorBio} =
    params;
  if (!libraryId || !canonicalAuthor || updatedBookIds.length === 0) {
    return;
  }

  evictPreloadedBookDetails(libraryId, updatedBookIds);
  const updatedSet = new Set(updatedBookIds);
  const nextAuthorKey = computeAuthorCanonicalKey(canonicalAuthor);
  const currentEntityBooks = useEntityCacheStore.getState().booksByKey;

  useEntityCacheStore.getState().upsertBooksDelta(
    libraryId,
    updatedBookIds.map(bookId => {
      const existing = currentEntityBooks[makeEntityBookKey(libraryId, bookId)];
      return {
        id: bookId,
        author: canonicalAuthor,
        ...(nextAuthorKey ? {authorKey: nextAuthorKey} : {}),
        ...(propagatedAuthorBio
          ? {
              authorBio: propagatedAuthorBio,
              bookDetailsMetadata: {
                ...(existing?.bookDetailsMetadata || {}),
                hasAuthorBio: true,
              },
              enrichmentStatus: {
                ...(existing?.enrichmentStatus || {}),
                authorBio: 'completed' as const,
              },
            }
          : {}),
      };
    }),
    {bookCountDelta: 0},
  );

  // Update all `book.list` queries for `libraryId`
  patchAllBookListQueriesForLibrary(
    utils,
    libraryId,
    (old, input) => {
      if (!old) {
        return old;
      }
      const filters = input?.filter;
      const patchArray = (list: Book[]): Book[] =>
        list
          .map(b => {
            if (!updatedSet.has(b.id)) {
              return b;
            }
            const updatedBook: Book = {
              ...b,
              author: canonicalAuthor,
              ...(nextAuthorKey ? {authorKey: nextAuthorKey} : {}),
              ...(propagatedAuthorBio
                ? {
                    authorBio: b.authorBio ?? propagatedAuthorBio,
                    bookDetailsMetadata: {
                      ...(b.bookDetailsMetadata || {}),
                      hasAuthorBio: true,
                    },
                    enrichmentStatus: {
                      ...(b.enrichmentStatus || {}),
                      authorBio: 'completed' as const,
                    },
                  }
                : {}),
            };
            return doesBookMatchListFilters(updatedBook, filters)
              ? updatedBook
              : null;
          })
          .filter((b): b is Book => b !== null);

      if (Array.isArray(old)) {
        return patchArray(old as Book[]);
      }
      if (
        typeof old === 'object' &&
        Array.isArray((old as {books?: unknown}).books)
      ) {
        const container = old as {books: Book[]; [k: string]: unknown};
        return {
          ...container,
          books: patchArray(container.books),
        };
      }
      return old;
    },
    targetQueryClient,
  );

  // Mark any filtered author `books.list` sub-queries stale so "More by this Author" picks up newly unified siblings
  const hasFilteredAuthorQueries = targetQueryClient.getQueryCache().findAll({
    predicate: q => {
      const {procedure, input} = extractProcedureAndInput(q.queryKey);
      return (
        procedure === 'books.list' &&
        input?.libraryId === libraryId &&
        input?.filter !== undefined
      );
    },
  });
  if (hasFilteredAuthorQueries.length > 0) {
    void targetQueryClient.invalidateQueries({
      predicate: q => {
        const {procedure, input} = extractProcedureAndInput(q.queryKey);
        return (
          procedure === 'books.list' &&
          input?.libraryId === libraryId &&
          input?.filter !== undefined
        );
      },
    });
  }

  // Update all warm `books.get` entries for `updatedBookIds`
  for (const bookId of updatedBookIds) {
    cancelSlotIfWarm(utils?.books?.get, {libraryId, bookId});
    utils?.books?.get?.setData?.({libraryId, bookId}, (old: unknown) => {
      if (!old || typeof old !== 'object') {
        return old;
      }
      const b = old as Book;
      return {
        ...b,
        author: canonicalAuthor,
        ...(nextAuthorKey ? {authorKey: nextAuthorKey} : {}),
        ...(propagatedAuthorBio && !b.authorBio
          ? {
              authorBio: propagatedAuthorBio,
              bookDetailsMetadata: {
                ...(b.bookDetailsMetadata || {}),
                hasAuthorBio: true,
              },
              enrichmentStatus: {
                ...(b.enrichmentStatus || {}),
                authorBio: 'completed' as const,
              },
            }
          : {}),
      };
    });
  }

  patchAllWarmBookGetQueriesForLibrary(
    libraryId,
    b => {
      if (!updatedSet.has(b.id)) {
        return b;
      }
      return {
        ...b,
        author: canonicalAuthor,
        ...(nextAuthorKey ? {authorKey: nextAuthorKey} : {}),
        ...(propagatedAuthorBio && !b.authorBio
          ? {
              authorBio: propagatedAuthorBio,
              bookDetailsMetadata: {
                ...(b.bookDetailsMetadata || {}),
                hasAuthorBio: true,
              },
              enrichmentStatus: {
                ...(b.enrichmentStatus || {}),
                authorBio: 'completed' as const,
              },
            }
          : {}),
      };
    },
    targetQueryClient,
  );

  // Update Reading Room `readingStates.list`
  patchAllReadingStateListQueries(
    utils,
    (old: unknown) => {
      if (!old || typeof old !== 'object') {
        return old;
      }
      const summary = old as ReadingShelfSummary;
      if (!Array.isArray(summary.items)) {
        return old;
      }
      let changed = false;
      const nextItems = summary.items.map(item => {
        if (item.libraryId === libraryId && updatedSet.has(item.id)) {
          changed = true;
          return {
            ...item,
            author: canonicalAuthor,
          };
        }
        return item;
      });
      return changed ? {...summary, items: nextItems} : old;
    },
    targetQueryClient,
  );

  // Update cross-library unread `books.list({libraryId: '-'})`
  patchAllUnreadBookListQueries(
    utils,
    (old: unknown) => {
      if (!old) {
        return old;
      }
      const patchUnread = (
        list: UnreadLibraryBookItem[],
      ): {changed: boolean; next: UnreadLibraryBookItem[]} => {
        let changed = false;
        const next = list.map(item => {
          if (item.libraryId === libraryId && updatedSet.has(item.id)) {
            changed = true;
            return {
              ...item,
              author: canonicalAuthor,
            };
          }
          return item;
        });
        return {changed, next};
      };
      if (Array.isArray(old)) {
        const typed = old as UnreadLibraryBookItem[];
        const {changed, next} = patchUnread(typed);
        return changed ? next : typed;
      }
      if (
        typeof old === 'object' &&
        Array.isArray((old as {books?: unknown}).books)
      ) {
        const container = old as {
          books: UnreadLibraryBookItem[];
          [k: string]: unknown;
        };
        const {changed, next} = patchUnread(container.books);
        return changed ? {...container, books: next} : old;
      }
      return old;
    },
    targetQueryClient,
  );

  patchAllRecommendationQueries(
    utils,
    old =>
      patchRecommendationsContainer(old, items => {
        let changed = false;
        const mapped = items.map(item => {
          if (
            item.libraryId === libraryId &&
            item.bookId &&
            updatedSet.has(item.bookId) &&
            item.author !== canonicalAuthor
          ) {
            changed = true;
            return {
              ...item,
              author: canonicalAuthor,
            };
          }
          return item;
        });
        return changed ? mapped : null;
      }),
    targetQueryClient,
  );
}

/**
 * Synchronously clears a reset enrichment field across `useEntityCacheStore`,
 * all `book.list` queries, all warm `book.get` queries, `hydratedDetailEntityKeys`,
 * `readingTracker.getShelf` / `getUnreadLibraryBooks`, and `book.getConstellationTopology`.
 */
export function commitLibraryMetadataResetDelta(
  utils: ReadingStatusCacheUtils | null | undefined,
  params: CommitLibraryMetadataResetDeltaParams,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  const {libraryId, metadataType} = params;
  if (!libraryId) {
    return;
  }

  evictPreloadedBookDetails(libraryId);
  useEntityCacheStore
    .getState()
    .clearLibraryEnrichmentField(libraryId, metadataType);

  patchAllBookListQueriesForLibrary(
    utils,
    libraryId,
    old => {
      if (!old) {
        return old;
      }
      if (Array.isArray(old)) {
        return (old as Book[]).map(b =>
          clearBookEnrichmentFieldOnEntity(b, metadataType),
        );
      }
      if (
        typeof old === 'object' &&
        Array.isArray((old as {books?: unknown}).books)
      ) {
        const container = old as {books: Book[]; [k: string]: unknown};
        return {
          ...container,
          books: container.books.map(b =>
            clearBookEnrichmentFieldOnEntity(b, metadataType),
          ),
        };
      }
      return old;
    },
    targetQueryClient,
  );

  patchAllWarmBookGetQueriesForLibrary(
    libraryId,
    b => clearBookEnrichmentFieldOnEntity(b, metadataType),
    targetQueryClient,
  );

  if (
    metadataType === 'coverImage' ||
    metadataType === 'genre' ||
    metadataType === 'series' ||
    metadataType === 'synopsis'
  ) {
    const clearReadingItemField = <
      T extends {
        libraryId: string;
        coverUrl?: string;
        coverUrlRaw?: string;
        primaryGenre?: string;
        subgenres?: string[];
        series?: string;
        synopsis?: string;
      },
    >(
      item: T,
    ): T => {
      if (item.libraryId !== libraryId) {
        return item;
      }
      const clone = {...item};
      if (metadataType === 'coverImage') {
        delete clone.coverUrl;
        delete clone.coverUrlRaw;
      } else if (metadataType === 'genre') {
        delete clone.primaryGenre;
        clone.subgenres = [];
      } else if (metadataType === 'series') {
        delete clone.series;
      } else if (metadataType === 'synopsis') {
        delete clone.synopsis;
      }
      return clone;
    };

    patchAllReadingStateListQueries(
      utils,
      (old: unknown) => {
        if (!old || typeof old !== 'object') {
          return old;
        }
        const summary = old as ReadingShelfSummary;
        if (!Array.isArray(summary.items)) {
          return old;
        }
        if (!summary.items.some(item => item.libraryId === libraryId)) {
          return old;
        }
        return {
          ...summary,
          items: summary.items.map(clearReadingItemField),
        };
      },
      targetQueryClient,
    );

    patchAllUnreadBookListQueries(
      utils,
      (old: unknown) => {
        if (!old) {
          return old;
        }
        if (Array.isArray(old)) {
          const typed = old as UnreadLibraryBookItem[];
          return typed.some(item => item.libraryId === libraryId)
            ? typed.map(clearReadingItemField)
            : typed;
        }
        if (
          typeof old === 'object' &&
          Array.isArray((old as {books?: unknown}).books)
        ) {
          const container = old as {
            books: UnreadLibraryBookItem[];
            [k: string]: unknown;
          };
          return container.books.some(item => item.libraryId === libraryId)
            ? {...container, books: container.books.map(clearReadingItemField)}
            : old;
        }
        return old;
      },
      targetQueryClient,
    );
  }

  if (metadataType === 'embedding') {
    targetQueryClient.removeQueries({
      predicate: q => {
        const {procedure, input} = extractProcedureAndInput(q.queryKey);
        return (
          procedure === 'constellations.get' &&
          (input?.libraryId === libraryId || input?.libraryId === undefined)
        );
      },
    });
    void utils?.constellations?.get?.invalidate?.({libraryId});
  }
}

/**
 * Synchronously clears audited placeholder cover URLs across `useEntityCacheStore`,
 * all `book.list` queries, warm `book.get` entries, and Reading Room items without
 * re-downloading 1,000 books.
 */
export function commitPlaceholderCoversClearedDelta(
  utils: ReadingStatusCacheUtils | null | undefined,
  params: CommitPlaceholderCoversClearedDeltaParams,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  const {libraryId, clearedBookIds} = params;
  if (!libraryId || clearedBookIds.length === 0) {
    return;
  }

  evictPreloadedBookDetails(libraryId, clearedBookIds);
  const clearedSet = new Set(clearedBookIds);
  const currentEntityBooks = useEntityCacheStore.getState().booksByKey;

  useEntityCacheStore.getState().upsertBooksDelta(
    libraryId,
    clearedBookIds.map(clearedId => {
      const existing =
        currentEntityBooks[makeEntityBookKey(libraryId, clearedId)];
      const nextStatus = {...(existing?.enrichmentStatus || {})};
      delete nextStatus.coverImage;
      return {
        id: clearedId,
        coverUrl: undefined,
        coverUrlRaw: undefined,
        enrichmentStatus: nextStatus,
      };
    }),
    {bookCountDelta: 0},
  );

  patchAllBookListQueriesForLibrary(
    utils,
    libraryId,
    old => {
      if (!old) {
        return old;
      }
      const stripCovers = (list: Book[]): Book[] =>
        list.map(b => {
          if (!clearedSet.has(b.id)) {
            return b;
          }
          const nextStatus = {...(b.enrichmentStatus || {})};
          delete nextStatus.coverImage;
          const clone: Book = {...b, enrichmentStatus: nextStatus};
          delete clone.coverUrl;
          delete clone.coverUrlRaw;
          return clone;
        });

      if (Array.isArray(old)) {
        return stripCovers(old as Book[]);
      }
      if (
        typeof old === 'object' &&
        Array.isArray((old as {books?: unknown}).books)
      ) {
        const container = old as {books: Book[]; [k: string]: unknown};
        return {
          ...container,
          books: stripCovers(container.books),
        };
      }
      return old;
    },
    targetQueryClient,
  );

  patchAllWarmBookGetQueriesForLibrary(
    libraryId,
    b => {
      if (!clearedSet.has(b.id)) {
        return b;
      }
      const nextStatus = {...(b.enrichmentStatus || {})};
      delete nextStatus.coverImage;
      const clone: Book = {...b, enrichmentStatus: nextStatus};
      delete clone.coverUrl;
      delete clone.coverUrlRaw;
      return clone;
    },
    targetQueryClient,
  );
}

/**
 * Invalidates reading-status-dependent queries when bulk mutations (`batchUpsert`,
 * `resolveDuplicate`, or background enrichment) modify multiple books simultaneously.
 */
export async function invalidateReadingStatusQueries(
  utils: ReadingStatusCacheUtils | undefined,
  options?: {
    libraryId?: string;
    bookId?: string;
    includeLibraries?: boolean;
    includeRecommendations?: boolean;
  },
): Promise<void> {
  if (!utils) {
    return;
  }

  const tasks: unknown[] = [];

  if (utils.readingStates?.list?.invalidate) {
    tasks.push(utils.readingStates.list.invalidate());
  }
  if (utils.books?.list?.invalidate) {
    tasks.push(utils.books.list.invalidate(UNREAD_CROSS_LIBRARY_LIST_INPUT));
  }
  if (
    options?.includeRecommendations !== false &&
    utils.recommendations?.list?.invalidate
  ) {
    tasks.push(utils.recommendations.list.invalidate());
  }

  if (options?.libraryId) {
    if (utils.books?.list?.invalidate) {
      tasks.push(utils.books.list.invalidate({libraryId: options.libraryId}));
    }
    if (options.bookId && utils.books?.get?.invalidate) {
      tasks.push(
        utils.books.get.invalidate({
          libraryId: options.libraryId,
          bookId: options.bookId,
        }),
      );
    }
    if (options.includeLibraries && utils.libraries?.get?.invalidate) {
      tasks.push(
        utils.libraries.get.invalidate({libraryId: options.libraryId}),
      );
    }
  } else if (utils.books?.list?.invalidate) {
    tasks.push(utils.books.list.invalidate());
  }

  if (options?.includeLibraries && utils.libraries?.list?.invalidate) {
    tasks.push(utils.libraries.list.invalidate());
  }

  await Promise.allSettled(tasks);
}
