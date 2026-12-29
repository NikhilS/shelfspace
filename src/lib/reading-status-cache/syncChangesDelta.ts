import type {QueryClient} from '@tanstack/react-query';
import {computeReadingStateKey} from '../../schemas/readingState';
import {
  mergeBookPreservingHeavyDetails,
  normalizeCleanIsbn,
} from '../../stores/entityCacheHelpers';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import type {
  Book,
  Library,
  ReadMarker,
  ReadingShelfSummary,
  UnreadLibraryBookItem,
} from '../../types';
import {queryClient as defaultQueryClient} from '../queryClient';
import {
  doesBookMatchListFilters,
  normalizeReadingStatus,
  patchAllBookListQueriesForLibrary,
  patchAllLibraryListQueries,
  patchAllReadingStateListQueries,
  patchAllUnreadBookListQueries,
  recalculateShelfCounts,
} from './snapshotHelpers';
import type {ReadingStatusCacheUtils} from './types';

export interface SyncReadingStateOverlay {
  bookId?: string;
  libraryId?: string;
  cleanIsbn?: string;
  status?: string;
  rating?: number;
  readStatusReviewedAt?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  readMarker?: ReadMarker | null;
}

export interface SyncChangesDeltaPayload {
  upsertedBooks?: Book[];
  deletedBookIds?: string[];
  activeBookIds?: string[];
  readingStates?: Record<string, SyncReadingStateOverlay | undefined>;
  syncCursorMs?: number;
  nextCursorMs?: number;
  nextCursorDocId?: string;
  nextCursorSeconds?: number;
  nextCursorNanos?: number;
  hasMore?: boolean;
  totalCount?: number;
  libraryHeroUpdatedAt?: string;
}

export interface ApplySyncChangesDeltaResult {
  changedCount: number;
  shouldReconcileHero: boolean;
}

function resolveReadingOverlayForBook(
  libraryId: string,
  bookRecord: Book,
  statesMap: Record<string, SyncReadingStateOverlay | undefined>,
): SyncReadingStateOverlay | undefined {
  const canonicalKey = computeReadingStateKey({
    libraryId,
    isbn: bookRecord.isbn,
    cleanIsbn: bookRecord.cleanIsbn,
    bookId: bookRecord.id,
  });
  const cleanIsbn = normalizeCleanIsbn(bookRecord.cleanIsbn || bookRecord.isbn);
  return (
    statesMap[canonicalKey] ??
    (cleanIsbn ? statesMap[`ext:${cleanIsbn}`] : undefined)
  );
}

function applyReadingOverlayToBook(
  libraryId: string,
  bookRecord: Book,
  statesMap: Record<string, SyncReadingStateOverlay | undefined>,
): Book {
  const overlay = resolveReadingOverlayForBook(
    libraryId,
    bookRecord,
    statesMap,
  );
  if (!overlay) {
    return bookRecord;
  }
  return {
    ...bookRecord,
    ...(overlay.status !== undefined
      ? {readingStatus: normalizeReadingStatus(overlay.status)}
      : {}),
    ...(overlay.rating !== undefined ? {userRating: overlay.rating} : {}),
    ...(overlay.readStatusReviewedAt !== undefined
      ? {readStatusReviewedAt: overlay.readStatusReviewedAt}
      : {}),
    ...(overlay.startedAt !== undefined
      ? {startedAt: overlay.startedAt ?? undefined}
      : {}),
    ...(overlay.finishedAt !== undefined
      ? {finishedAt: overlay.finishedAt ?? undefined}
      : {}),
    ...(overlay.readMarker !== undefined
      ? {readMarker: overlay.readMarker ?? undefined}
      : {}),
  };
}

/**
 * Determines whether a `book.syncChanges` response indicates that background
 * `scheduleHeroRefresh` mutated `heroConfig` on the server,
 * warranting a lightweight `library.get` delta reconciliation.
 */
export function shouldReconcileLibraryHero(
  targetLibId: string,
  delta: SyncChangesDeltaPayload,
  utils: ReadingStatusCacheUtils | null | undefined,
): boolean {
  if (!targetLibId || targetLibId.startsWith('virtual_')) {
    return false;
  }
  const cachedLib =
    useEntityCacheStore.getState().librariesById[targetLibId] ??
    (utils?.libraries?.get?.getData?.({libraryId: targetLibId}) as
      Library | undefined);

  if (delta.libraryHeroUpdatedAt) {
    const cachedHeroRenderedAt = cachedLib?.heroConfig?.renderedAt;
    if (
      !cachedHeroRenderedAt ||
      cachedHeroRenderedAt !== delta.libraryHeroUpdatedAt
    ) {
      return true;
    }
  }

  const deletedIds = delta.deletedBookIds ?? [];
  if (deletedIds.length > 0 && cachedLib?.heroConfig?.featured?.length) {
    const deletedSet = new Set(deletedIds);
    if (
      cachedLib.heroConfig.featured.some(item => deletedSet.has(item.bookId))
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Commits a fresh `library.get` payload (e.g. after background `scheduleHeroRefresh`)
 * into `useEntityCacheStore`, `library.get`, and all warm `library.list` projections without
 * triggering `book.list` invalidation storms.
 */
export function commitLibraryMetadataDelta(
  utils: ReadingStatusCacheUtils | null | undefined,
  library: Library,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  if (!library?.id) {
    return;
  }
  const libraryId = library.id;
  useEntityCacheStore.getState().upsertLibrary(library);

  utils?.libraries?.get?.setData?.({libraryId}, (old: unknown) => {
    if (!old || typeof old !== 'object') {
      return library;
    }
    return {
      ...(old as Record<string, unknown>),
      ...library,
    };
  });

  patchAllLibraryListQueries(
    utils,
    old => {
      if (!old) {
        return old;
      }
      const mergeLib = (entry: Library): Library =>
        entry.id === libraryId
          ? {
              ...entry,
              name: library.name ?? entry.name,
              bookCount: library.bookCount ?? entry.bookCount,
              heroConfig:
                library.heroConfig !== undefined
                  ? library.heroConfig
                  : entry.heroConfig,
              pendingStagedCount:
                library.pendingStagedCount !== undefined
                  ? library.pendingStagedCount
                  : entry.pendingStagedCount,
            }
          : entry;

      if (Array.isArray(old)) {
        return (old as Library[]).map(mergeLib);
      }
      if (
        typeof old === 'object' &&
        Array.isArray((old as {libraries?: unknown}).libraries)
      ) {
        const container = old as {libraries: Library[]; [k: string]: unknown};
        return {
          ...container,
          libraries: container.libraries.map(mergeLib),
        };
      }
      return old;
    },
    targetQueryClient,
  );
}

const activeHeroReconciliations = new Map<string, Promise<Library | null>>();

export function resetHeroReconciliationsForTests(): void {
  activeHeroReconciliations.clear();
}

/**
 * Reconciles background `scheduleHeroRefresh` updates by fetching `library.get`
 * once (deduplicated per library) and projecting updated `heroConfig`
 * into the normalized client cache.
 */
export async function reconcileLibraryHeroDelta(params: {
  libraryId: string;
  utils: ReadingStatusCacheUtils | null | undefined;
  fetchLibrary: (libraryId: string) => Promise<Library | null | undefined>;
}): Promise<Library | null> {
  const {libraryId, utils, fetchLibrary} = params;
  if (!libraryId || libraryId.startsWith('virtual_')) {
    return null;
  }

  let pending = activeHeroReconciliations.get(libraryId);
  if (!pending) {
    pending = (async () => {
      try {
        const fresh = await fetchLibrary(libraryId);
        if (fresh && fresh.id) {
          commitLibraryMetadataDelta(utils, fresh);
          return fresh;
        }
        return null;
      } catch {
        return null;
      }
    })().finally(() => {
      activeHeroReconciliations.delete(libraryId);
    });
    activeHeroReconciliations.set(libraryId, pending);
  }

  return pending;
}

/**
 * Single authoritative `book.syncChanges` client delta committer.
 *
 * Projects incremental server deltas atomically into:
 *   1. `useEntityCacheStore` (preserving heavy `/bookDetails` fields and active optimistic locks)
 *   2. `book.list({libraryId})` (in-place without truncating >1,000 drained books)
 *   3. `book.get({libraryId, bookId})` (preserving heavy `/bookDetails` fields)
 *   4. `readingTracker.getShelf({shelf: 'all'})` & `readingTracker.getUnreadLibraryBooks`
 *   5. `library.get({libraryId})` & `library.list` (`bookCount` + hero drift signal)
 */
export function applySyncChangesDeltaDetailed(
  targetLibId: string,
  delta: SyncChangesDeltaPayload,
  utils: ReadingStatusCacheUtils | null | undefined,
): ApplySyncChangesDeltaResult {
  const upserted = Array.isArray(delta.upsertedBooks)
    ? delta.upsertedBooks
    : [];
  const deletedIds = Array.isArray(delta.deletedBookIds)
    ? delta.deletedBookIds
    : [];
  const activeSet = Array.isArray(delta.activeBookIds)
    ? new Set<string>(delta.activeBookIds)
    : null;
  const statesMap = delta.readingStates ?? {};
  const hasReadingStates = Object.keys(statesMap).length > 0;
  const heroNeedsReconcile = shouldReconcileLibraryHero(
    targetLibId,
    delta,
    utils,
  );

  if (
    upserted.length === 0 &&
    deletedIds.length === 0 &&
    !activeSet &&
    !hasReadingStates &&
    typeof delta.totalCount !== 'number'
  ) {
    return {
      changedCount: 0,
      shouldReconcileHero: heroNeedsReconcile,
    };
  }

  const deletedSet = new Set<string>(deletedIds);
  const normalizedUpserted = upserted
    .filter((book): book is Book =>
      Boolean(book?.id && !deletedSet.has(book.id)),
    )
    .map(book =>
      applyReadingOverlayToBook(
        targetLibId,
        {
          ...book,
          libraryId: book.libraryId || targetLibId,
        },
        statesMap,
      ),
    );
  const upsertedById = new Map<string, Book>(
    normalizedUpserted.map(book => [book.id, book]),
  );

  // 1. Update normalized entity store first (single canonical entity graph)
  const entityStore = useEntityCacheStore.getState();
  const prunedIdsFromActiveSet: string[] = [];
  if (activeSet) {
    const existingEntityIds = entityStore.bookIdsByLibrary[targetLibId] || [];
    for (const id of existingEntityIds) {
      if (!activeSet.has(id) && !deletedSet.has(id)) {
        prunedIdsFromActiveSet.push(id);
      }
    }
  }
  const allRemovedIds =
    prunedIdsFromActiveSet.length > 0
      ? [...deletedIds, ...prunedIdsFromActiveSet]
      : deletedIds;
  const allRemovedSet = new Set<string>(allRemovedIds);

  if (allRemovedIds.length > 0) {
    entityStore.removeBooks(targetLibId, allRemovedIds);
  }
  if (normalizedUpserted.length > 0) {
    entityStore.upsertBooksDelta(targetLibId, normalizedUpserted);
  }

  // Re-overlay reading states for existing cached library books not in `upsertedBooks`
  if (hasReadingStates) {
    const currentEntityState = useEntityCacheStore.getState();
    const existingIds = currentEntityState.bookIdsByLibrary[targetLibId] || [];
    const readingOverlayPatches: Book[] = [];
    for (const bookId of existingIds) {
      if (upsertedById.has(bookId) || allRemovedSet.has(bookId)) {
        continue;
      }
      const existing =
        currentEntityState.booksByKey[`${targetLibId}:${bookId}`];
      if (!existing) {
        continue;
      }
      const overlay = resolveReadingOverlayForBook(
        targetLibId,
        existing,
        statesMap,
      );
      if (!overlay) {
        continue;
      }
      const canonicalKey = computeReadingStateKey({
        libraryId: targetLibId,
        isbn: existing.isbn,
        cleanIsbn: existing.cleanIsbn,
        bookId,
      });
      if (
        currentEntityState.readingStatesByBookKey[canonicalKey]?.isOptimistic
      ) {
        continue;
      }
      const patched = applyReadingOverlayToBook(
        targetLibId,
        existing,
        statesMap,
      );
      if (
        patched.readingStatus !== existing.readingStatus ||
        patched.userRating !== existing.userRating ||
        patched.readStatusReviewedAt !== existing.readStatusReviewedAt ||
        patched.startedAt !== existing.startedAt ||
        patched.finishedAt !== existing.finishedAt ||
        patched.readMarker !== existing.readMarker
      ) {
        readingOverlayPatches.push(patched);
      }
    }
    if (readingOverlayPatches.length > 0) {
      useEntityCacheStore
        .getState()
        .upsertBooksDelta(targetLibId, readingOverlayPatches);
    }
  }

  // 2. Patch all `book.list` permutations in-place (preserving >1,000 drained books, heavy fields, and filtered sub-queries)
  patchAllBookListQueriesForLibrary(
    utils,
    targetLibId,
    (old: unknown, input: Record<string, unknown> | undefined) => {
      if (!old || typeof old !== 'object') {
        return old;
      }
      const container = old as {
        books?: Book[];
        totalCount?: number;
        [k: string]: unknown;
      };
      if (!Array.isArray(container.books)) {
        return old;
      }
      const filters = input?.filter;
      const isCanonicalUnfilteredList =
        filters === undefined &&
        input?.pageToken === undefined &&
        input?.pageSize === undefined;

      const existingIdsInList = new Set<string>(
        container.books
          .map(b => b?.id)
          .filter((id): id is string => Boolean(id)),
      );
      const seen = new Set<string>();
      const nextBooks: Book[] = [];

      // Prepend newly created books matching any active query filters
      for (const incoming of normalizedUpserted) {
        if (
          !existingIdsInList.has(incoming.id) &&
          !allRemovedSet.has(incoming.id) &&
          !seen.has(incoming.id) &&
          doesBookMatchListFilters(incoming, filters)
        ) {
          seen.add(incoming.id);
          nextBooks.push(incoming);
        }
      }

      for (const existing of container.books) {
        if (!existing?.id || seen.has(existing.id)) {
          continue;
        }
        if (allRemovedSet.has(existing.id)) {
          continue;
        }
        if (activeSet && !activeSet.has(existing.id)) {
          continue;
        }
        seen.add(existing.id);

        const incoming = upsertedById.get(existing.id);
        const mergedBase = incoming
          ? mergeBookPreservingHeavyDetails(existing, incoming)
          : existing;
        const overlaid = hasReadingStates
          ? applyReadingOverlayToBook(targetLibId, mergedBase, statesMap)
          : mergedBase;
        if (doesBookMatchListFilters(overlaid, filters)) {
          nextBooks.push(overlaid);
        }
      }

      return {
        ...container,
        books: nextBooks,
        ...(isCanonicalUnfilteredList && typeof delta.totalCount === 'number'
          ? {totalCount: delta.totalCount}
          : container.totalCount !== undefined
            ? {totalCount: nextBooks.length}
            : {}),
      };
    },
  );

  // 3. Patch warm `books.get` entries while preserving heavy `/bookDetails` fields
  if (utils?.books?.get?.setData) {
    for (const incoming of normalizedUpserted) {
      utils.books.get.setData(
        {libraryId: targetLibId, bookId: incoming.id},
        (old: unknown) => {
          if (!old || typeof old !== 'object') {
            return old;
          }
          return mergeBookPreservingHeavyDetails(
            old as Partial<Book>,
            incoming,
          );
        },
      );
    }
    for (const removedId of allRemovedIds) {
      utils.books.get.setData(
        {libraryId: targetLibId, bookId: removedId},
        undefined,
      );
    }
  }

  // 4. Patch `readingStates.list`
  if (normalizedUpserted.length > 0 || allRemovedIds.length > 0) {
    patchAllReadingStateListQueries(utils, (old: unknown) => {
      if (!old || typeof old !== 'object') {
        return old;
      }
      const summary = old as ReadingShelfSummary;
      if (!Array.isArray(summary.items)) {
        return old;
      }

      let touched = false;
      const nextItems = summary.items
        .filter(item => {
          if (item.libraryId === targetLibId && allRemovedSet.has(item.id)) {
            touched = true;
            return false;
          }
          return true;
        })
        .map(item => {
          if (item.libraryId !== targetLibId) {
            return item;
          }
          const incoming = upsertedById.get(item.id);
          if (!incoming) {
            return item;
          }
          touched = true;
          return {
            ...item,
            ...mergeBookPreservingHeavyDetails(item, incoming),
            // Preserve personal reading-tracker fields stamped by readingShelfHydrator
            libraryId: item.libraryId,
            libraryName: item.libraryName,
            isVirtual: item.isVirtual,
            canEnrichBook: item.canEnrichBook,
            ownershipStatus: item.ownershipStatus,
            readingStatus: item.readingStatus,
            ...(item.userRating !== undefined
              ? {userRating: item.userRating}
              : {}),
            ...(item.userReview !== undefined
              ? {userReview: item.userReview}
              : {}),
          };
        });

      if (!touched) {
        return old;
      }
      return {
        ...summary,
        items: nextItems,
        counts: recalculateShelfCounts(nextItems),
      };
    });
  }

  // 5. Patch cross-library unread `books.list({libraryId: '-'})`
  if (normalizedUpserted.length > 0 || allRemovedIds.length > 0) {
    patchAllUnreadBookListQueries(utils, (old: unknown) => {
      if (!old) {
        return old;
      }
      const updateUnreadList = (
        list: UnreadLibraryBookItem[],
      ): {changed: boolean; next: UnreadLibraryBookItem[]} => {
        let changed = false;
        const next = list
          .filter(item => {
            if (item.libraryId === targetLibId && allRemovedSet.has(item.id)) {
              changed = true;
              return false;
            }
            return true;
          })
          .map(item => {
            if (item.libraryId !== targetLibId) {
              return item;
            }
            const incoming = upsertedById.get(item.id);
            if (!incoming) {
              return item;
            }
            changed = true;
            return {
              ...item,
              title: incoming.title ?? item.title,
              author: incoming.author ?? item.author,
              coverUrl: incoming.coverUrl ?? item.coverUrl,
              coverUrlRaw: incoming.coverUrlRaw ?? item.coverUrlRaw,
              isbn: incoming.isbn ?? item.isbn,
              publishedDate: incoming.publishedDate ?? item.publishedDate,
              primaryGenre: incoming.primaryGenre ?? item.primaryGenre,
              subgenres: incoming.subgenres ?? item.subgenres,
              series: incoming.series ?? item.series,
              synopsis: incoming.synopsis ?? item.synopsis,
            };
          });
        return {changed, next};
      };

      if (Array.isArray(old)) {
        const typedList = old as UnreadLibraryBookItem[];
        const {changed, next} = updateUnreadList(typedList);
        return changed ? next : typedList;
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
        const {changed, next} = updateUnreadList(container.books);
        return changed
          ? {
              ...container,
              books: next,
              ...(typeof container.totalCount === 'number'
                ? {
                    totalCount: Math.max(
                      0,
                      container.totalCount -
                        (container.books.length - next.length),
                    ),
                  }
                : {}),
            }
          : old;
      }
      return old;
    });
  }

  // 6. Keep `libraries.get` and `useEntityCacheStore` bookCount aligned
  if (
    typeof delta.totalCount === 'number' &&
    !targetLibId.startsWith('virtual_')
  ) {
    const existingLib =
      useEntityCacheStore.getState().librariesById[targetLibId];
    if (existingLib && existingLib.bookCount !== delta.totalCount) {
      useEntityCacheStore.getState().upsertLibrary({
        ...existingLib,
        bookCount: delta.totalCount,
      });
    }
    if (utils?.libraries?.get?.setData) {
      utils.libraries.get.setData(
        {libraryId: targetLibId},
        (oldLib: unknown) => {
          if (!oldLib || typeof oldLib !== 'object') {
            return oldLib;
          }
          return {
            ...(oldLib as Record<string, unknown>),
            bookCount: delta.totalCount,
          };
        },
      );
    }
  }

  return {
    changedCount: normalizedUpserted.length + allRemovedIds.length,
    shouldReconcileHero: heroNeedsReconcile,
  };
}

export function applySyncChangesDeltaToCaches(
  targetLibId: string,
  delta: SyncChangesDeltaPayload,
  utils: ReadingStatusCacheUtils | null | undefined,
): number {
  return applySyncChangesDeltaDetailed(targetLibId, delta, utils).changedCount;
}
