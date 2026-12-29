import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {type Library, type Book} from '../types';
import {toast} from 'sonner';
import {trpc, trpcVanilla} from '../lib/trpc';
import {getFirestoreTime} from '../lib/utils';
import {drainSyncChangesPages} from '../lib/enrichmentSseClient';
import {markLibraryVisited} from '../components/layout/SuspenseFallbackRouter';
import {
  isRevokedLibraryError,
  purgeRevokedLibraryCache,
} from '../lib/libraryCacheEviction';
import {
  selectLibraryBooks,
  useEntityCacheStore,
} from '../stores/entityCacheStore';
import {useAuth} from '../stores/authStore';
import {registerClientCacheResetHandler} from '../lib/queryClient';

export interface UseLibraryDataResult {
  library: Library | null;
  books: Book[];
  isLoading: boolean;
  isBooksLoading: boolean;
  isPaginating: boolean;
  isSyncing: boolean;
  isCachedFirstPaint: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<void>;
  syncChangesNow: () => Promise<void>;
}

type CachedBookRecord = NonNullable<
  Awaited<ReturnType<typeof trpcVanilla.books.list.query>>
>['books'][number];

interface InFlightDrainResult {
  extraBooks: CachedBookRecord[];
  latestTotalCount?: number;
}

const activeLibraryDrains = new Map<string, Promise<InFlightDrainResult>>();
const activeWarmSyncs = new Map<string, Promise<void>>();
const lastWarmSyncAtByLibrary = new Map<string, number>();
const WARM_SYNC_COOLDOWN_MS = 45_000;

export function resetWarmSyncStateForTests(): void {
  activeWarmSyncs.clear();
  lastWarmSyncAtByLibrary.clear();
}

registerClientCacheResetHandler(() => {
  resetWarmSyncStateForTests();
});

function computeHighWaterUpdatedAtMs(books: Book[]): number {
  let maxMs = 0;
  for (const book of books) {
    const updatedMs = getFirestoreTime(book.updatedAt) || 0;
    const addedMs = getFirestoreTime(book.addedAt) || 0;
    if (updatedMs > maxMs) {
      maxMs = updatedMs;
    }
    if (addedMs > maxMs) {
      maxMs = addedMs;
    }
  }
  return maxMs;
}

export function useLibraryData(
  libraryId: string | undefined,
  userId: string | undefined,
  navigate?: (path: string) => void | Promise<void>,
): UseLibraryDataResult {
  const {isOptimisticShell = false} = useAuth() ?? {};
  const isEnabled = Boolean(libraryId && userId && !isOptimisticShell);
  const isAwaitingLiveShell = Boolean(libraryId && userId && isOptimisticShell);

  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  utilsRef.current = utils;

  const cachedLibrary = useMemo((): Library | undefined => {
    const currentUtils = utilsRef.current;
    if (!libraryId || !userId) {
      return undefined;
    }
    const fromEntityStore =
      useEntityCacheStore.getState().librariesById[libraryId];
    if (fromEntityStore) {
      return fromEntityStore;
    }
    if (!currentUtils?.libraries) {
      return undefined;
    }
    const getFn = currentUtils.libraries.get?.getData;
    const fromGet = getFn?.({libraryId});
    if (fromGet) {
      return fromGet;
    }

    const listFn = currentUtils.libraries.list?.getData;
    const rawOwned = listFn?.({scopes: ['owned', 'shared']})?.libraries;
    const ownedShared = rawOwned as Library[] | undefined;
    const fromOwnedShared = ownedShared?.find(l => l.id === libraryId);
    if (fromOwnedShared) {
      return fromOwnedShared;
    }

    const rawAll = listFn?.({scopes: ['all']})?.libraries;
    const allLibs = rawAll as Library[] | undefined;
    const fromAll = allLibs?.find(l => l.id === libraryId);
    if (fromAll) {
      return fromAll;
    }

    const defaultLibs = listFn?.()?.libraries as Library[] | undefined;
    return defaultLibs?.find(l => l.id === libraryId);
  }, [libraryId, userId]);

  // 1. Declarative Library Query
  const libraryQuery = trpc.libraries.get.useQuery(
    {libraryId: libraryId || ''},
    {
      enabled: isEnabled,
      ...(cachedLibrary ? {initialData: cachedLibrary} : {}),
      staleTime: 1000 * 60 * 5, // 5 minutes fresh
      gcTime: 1000 * 60 * 60 * 24, // 24 hours in memory
    },
  );

  const hasWarmBookListCache = Boolean(
    libraryId &&
    (utilsRef.current?.books?.list?.getData?.({libraryId}) ||
      (useEntityCacheStore.getState().bookIdsByLibrary[libraryId]?.length ??
        0) > 0),
  );

  // 2. Declarative Books Collection Query (First 1,000 books for instant first paint;
  // warm caches stay fresh for 60m and reconcile deltas via lightweight books.sync)
  const booksQuery = trpc.books.list.useQuery(
    {libraryId: libraryId || ''},
    {
      enabled: isEnabled,
      staleTime: hasWarmBookListCache ? 1000 * 60 * 60 : 1000 * 60 * 5,
      gcTime: 1000 * 60 * 60 * 24 * 7, // 7 days IndexedDB retention
      networkMode: 'offlineFirst',
    },
  );

  const isRevoked = Boolean(
    (libraryQuery.isError && isRevokedLibraryError(libraryQuery.error)) ||
    (booksQuery.isError && isRevokedLibraryError(booksQuery.error)),
  );

  useEffect(() => {
    if (isRevoked && libraryId) {
      purgeRevokedLibraryCache(libraryId, utilsRef.current);
    }
  }, [isRevoked, libraryId]);

  const [completedDrainKey, setCompletedDrainKey] = useState<string>('');
  const [isDrainingCursor, setIsDrainingCursor] = useState(false);
  const [drainEpoch, setDrainEpoch] = useState(0);
  const fallbackOverflowRef = useRef<{key: string; books: Book[]}>({
    key: '',
    books: [],
  });

  const baseBooks = useMemo(() => {
    if (isRevoked) {
      return [];
    }
    if (!booksQuery.data) {
      if (libraryId) {
        return selectLibraryBooks(useEntityCacheStore.getState(), libraryId);
      }
      return [];
    }
    const raw = booksQuery.data;
    if (Array.isArray(raw)) {
      return raw as Book[];
    }
    if ('books' in raw && Array.isArray((raw as {books: unknown}).books)) {
      return (raw as {books: Book[]}).books;
    }
    return [];
  }, [booksQuery.data, isRevoked, libraryId]);

  const initialNextCursor = useMemo(() => {
    const raw = booksQuery.data;
    if (
      raw &&
      typeof raw === 'object' &&
      !Array.isArray(raw) &&
      'nextPageToken' in raw &&
      typeof (raw as {nextPageToken?: unknown}).nextPageToken === 'string' &&
      (raw as {nextPageToken: string}).nextPageToken.length > 0
    ) {
      return (raw as {nextPageToken: string}).nextPageToken;
    }
    return undefined;
  }, [booksQuery.data]);

  const serverTotalCount = useMemo(() => {
    const raw = booksQuery.data;
    if (
      raw &&
      typeof raw === 'object' &&
      !Array.isArray(raw) &&
      'totalCount' in raw &&
      typeof (raw as {totalCount?: unknown}).totalCount === 'number'
    ) {
      return (raw as {totalCount: number}).totalCount;
    }
    return undefined;
  }, [booksQuery.data]);

  // Release fallback ref buffer once canonical TanStack Query cache clears nextCursor
  if (!initialNextCursor && fallbackOverflowRef.current.books.length > 0) {
    fallbackOverflowRef.current = {key: '', books: []};
  }

  // 2b. Background Cursor Drain for Libraries > 1,000 Books (deduplicated per library + cursor)
  useEffect(() => {
    const isOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false;
    if (
      !isEnabled ||
      !libraryId ||
      !initialNextCursor ||
      booksQuery.isLoading ||
      isOffline
    ) {
      setIsDrainingCursor(false);
      return undefined;
    }

    const drainKey = `${libraryId}:${initialNextCursor}`;
    if (completedDrainKey === drainKey) {
      setIsDrainingCursor(false);
      return undefined;
    }

    let cancelled = false;
    setIsDrainingCursor(true);

    const mergeBooksIntoQueryCache = (
      targetLibId: string,
      extraBooks: CachedBookRecord[],
      nextCursor: string | undefined,
      latestTotalCount: number | undefined,
    ) => {
      if (extraBooks.length > 0) {
        useEntityCacheStore
          .getState()
          .hydrateLibraryBooks(targetLibId, extraBooks, {
            replace: false,
          });
      }
      const currentUtils = utilsRef.current;
      if (!currentUtils?.books?.list?.setData) {
        return;
      }
      let finalMergedLength = 0;
      currentUtils.books.list.setData({libraryId: targetLibId}, old => {
        if (!old || !Array.isArray(old.books)) {
          return old;
        }
        const existing = old.books;
        const seen = new Set<string>();
        const merged: CachedBookRecord[] = [];
        for (const b of existing) {
          if (b?.id && !seen.has(b.id)) {
            seen.add(b.id);
            merged.push(b);
          }
        }
        for (const b of extraBooks) {
          if (b?.id && !seen.has(b.id)) {
            seen.add(b.id);
            merged.push(b);
          }
        }
        finalMergedLength = merged.length;
        return {
          ...old,
          books: merged,
          nextPageToken: nextCursor,
          totalCount: latestTotalCount ?? merged.length,
        };
      });

      if (
        !nextCursor &&
        finalMergedLength > 0 &&
        currentUtils.libraries?.get?.setData
      ) {
        currentUtils.libraries.get.setData({libraryId: targetLibId}, oldLib => {
          if (!oldLib) {
            return oldLib;
          }
          return {
            ...oldLib,
            bookCount: finalMergedLength,
          };
        });
      }
    };

    let sharedPromise = activeLibraryDrains.get(drainKey);
    if (!sharedPromise) {
      sharedPromise = (async (): Promise<InFlightDrainResult> => {
        const visitedCursors = new Set<string>();
        let currentCursor: string | undefined = initialNextCursor;
        const accumulatedExtra: CachedBookRecord[] = [];
        let latestTotalCount: number | undefined;

        while (currentCursor && !visitedCursors.has(currentCursor)) {
          visitedCursors.add(currentCursor);
          const page = await trpcVanilla.books.list.query({
            libraryId,
            pageToken: currentCursor,
            pageSize: 1000,
          });

          if (!page) {
            break;
          }

          if (typeof page.totalCount === 'number') {
            latestTotalCount = page.totalCount;
          }

          const pageBooks = Array.isArray(page.books) ? page.books : [];
          if (pageBooks.length === 0) {
            currentCursor = undefined;
          } else {
            accumulatedExtra.push(...pageBooks);
            currentCursor =
              page.nextPageToken && page.nextPageToken !== currentCursor
                ? page.nextPageToken
                : undefined;
          }

          mergeBooksIntoQueryCache(
            libraryId,
            accumulatedExtra,
            currentCursor,
            latestTotalCount,
          );
        }

        return {
          extraBooks: accumulatedExtra,
          latestTotalCount,
        };
      })().finally(() => {
        activeLibraryDrains.delete(drainKey);
      });

      activeLibraryDrains.set(drainKey, sharedPromise);
    }

    void sharedPromise
      .then(({extraBooks, latestTotalCount}) => {
        if (cancelled) {
          return;
        }
        mergeBooksIntoQueryCache(
          libraryId,
          extraBooks,
          undefined,
          latestTotalCount,
        );
        fallbackOverflowRef.current = {
          key: drainKey,
          books: extraBooks,
        };
        setCompletedDrainKey(drainKey);
      })
      .catch(err => {
        console.warn(
          `[useLibraryData] Failed to drain additional book pages for library '${libraryId}':`,
          err,
        );
      })
      .finally(() => {
        if (!cancelled) {
          setIsDrainingCursor(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    isEnabled,
    libraryId,
    initialNextCursor,
    booksQuery.isLoading,
    drainEpoch,
    completedDrainKey,
  ]);

  const runIncrementalDeltaSync = useCallback(
    async (options?: {bypassCooldown?: boolean}) => {
      const isOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false;
      if (
        !isEnabled ||
        !libraryId ||
        libraryId.startsWith('virtual_') ||
        Boolean(initialNextCursor) ||
        booksQuery.isLoading ||
        isOffline
      ) {
        return;
      }

      if (baseBooks.length === 0) {
        if (
          options?.bypassCooldown &&
          typeof booksQuery.refetch === 'function'
        ) {
          await booksQuery.refetch();
        }
        return;
      }

      const lastSyncedAt = lastWarmSyncAtByLibrary.get(libraryId) ?? 0;
      if (
        !options?.bypassCooldown &&
        Date.now() - lastSyncedAt < WARM_SYNC_COOLDOWN_MS
      ) {
        return;
      }

      const sinceUpdatedAtMs = computeHighWaterUpdatedAtMs(baseBooks);
      if (sinceUpdatedAtMs <= 0 && !options?.bypassCooldown) {
        return;
      }

      lastWarmSyncAtByLibrary.set(libraryId, Date.now());
      let sharedSync = activeWarmSyncs.get(libraryId);
      if (!sharedSync) {
        sharedSync = (async () => {
          try {
            const syncQueryFn = trpcVanilla.books?.sync?.query;
            if (!syncQueryFn) {
              if (
                options?.bypassCooldown &&
                typeof booksQuery.refetch === 'function'
              ) {
                await booksQuery.refetch();
              }
              return;
            }
            await drainSyncChangesPages({
              targetLibId: libraryId,
              lastDeltaSyncMs: Math.max(0, sinceUpdatedAtMs),
              knownCount: baseBooks.length,
              cursorOverlapMs: 0,
              isStillActiveLibrary: () => true,
              utils: utilsRef.current,
              fallbackInvalidateOnFailure: false,
            });
          } catch (err) {
            if (isRevokedLibraryError(err)) {
              purgeRevokedLibraryCache(libraryId, utilsRef.current);
              return;
            }
            console.warn(
              `[useLibraryData] Warm delta sync failed for library '${libraryId}':`,
              err,
            );
          }
        })().finally(() => {
          activeWarmSyncs.delete(libraryId);
        });
        activeWarmSyncs.set(libraryId, sharedSync);
      }
      await sharedSync;
    },
    [
      isEnabled,
      libraryId,
      initialNextCursor,
      booksQuery.isLoading,
      booksQuery.refetch,
      baseBooks,
    ],
  );

  // Seed warm sync cooldown when a fresh cold book.list fetch resolves so we do not
  // immediately fire a redundant book.syncChanges call right after an authoritative book.list.
  const wasBooksFetchingRef = useRef(false);
  useEffect(() => {
    const isFetchingNow = Boolean(booksQuery.isFetching);
    if (
      wasBooksFetchingRef.current &&
      !isFetchingNow &&
      libraryId &&
      booksQuery.data
    ) {
      lastWarmSyncAtByLibrary.set(libraryId, Date.now());
    }
    wasBooksFetchingRef.current = isFetchingNow;
  }, [booksQuery.isFetching, booksQuery.data, libraryId]);

  // 2c. Incremental Warm Delta Sync (`book.syncChanges`) for Warm Cached Libraries
  useEffect(() => {
    void runIncrementalDeltaSync({bypassCooldown: false});
    return undefined;
  }, [runIncrementalDeltaSync, drainEpoch]);

  // 3. Normalized Data Derivation (single source of truth in TanStack Query cache)
  const books = useMemo(() => {
    const activeDrainKey =
      libraryId && initialNextCursor ? `${libraryId}:${initialNextCursor}` : '';
    const extra =
      activeDrainKey && fallbackOverflowRef.current.key === activeDrainKey
        ? fallbackOverflowRef.current.books
        : [];
    if (extra.length === 0) {
      return baseBooks;
    }
    const seen = new Set<string>();
    const merged: Book[] = [];
    for (const b of baseBooks) {
      if (b?.id && !seen.has(b.id)) {
        seen.add(b.id);
        merged.push(b);
      }
    }
    for (const b of extra) {
      if (b?.id && !seen.has(b.id)) {
        seen.add(b.id);
        merged.push(b);
      }
    }
    return merged;
  }, [baseBooks, completedDrainKey, libraryId, initialNextCursor]);

  const isCursorExhausted =
    !initialNextCursor ||
    completedDrainKey === `${libraryId}:${initialNextCursor}`;
  const isPaginating = isDrainingCursor || !isCursorExhausted;

  const library = useMemo(() => {
    if (isRevoked) {
      return null;
    }
    const rawLib: Library | null = libraryQuery.data ?? cachedLibrary ?? null;
    if (!rawLib) {
      return null;
    }
    const authoritativeCount =
      !isPaginating && !booksQuery.isLoading && books.length > 0
        ? books.length
        : typeof serverTotalCount === 'number'
          ? serverTotalCount
          : rawLib.bookCount;

    if (
      typeof authoritativeCount === 'number' &&
      rawLib.bookCount !== undefined &&
      rawLib.bookCount !== authoritativeCount
    ) {
      return {
        ...rawLib,
        bookCount: authoritativeCount,
      };
    }
    return rawLib;
  }, [
    isRevoked,
    libraryQuery.data,
    cachedLibrary,
    isPaginating,
    booksQuery.isLoading,
    books.length,
    serverTotalCount,
  ]);

  useEffect(() => {
    if (library && libraryId) {
      markLibraryVisited(libraryId);
      useEntityCacheStore.getState().upsertLibrary(library);
    }
  }, [library, libraryId]);

  useEffect(() => {
    if (libraryId && !booksQuery.isLoading && books.length > 0) {
      useEntityCacheStore
        .getState()
        .hydrateLibraryBooks(libraryId, books, {replace: !isPaginating});
    }
  }, [libraryId, booksQuery.isLoading, books, isPaginating]);

  // 4. Navigation Guard on Fatal Error (only when online and no cached library fallback exists)
  useEffect(() => {
    const isOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false;
    if (libraryQuery.isError && !library && !isOffline) {
      toast.error('Library not found or access denied');
      if (navigate) {
        void navigate('/');
      }
    }
  }, [libraryQuery.isError, library, navigate]);

  // 6. Granular State Derivation directly from TanStack Query + Background Drain
  const isLoading = (libraryQuery.isLoading || isAwaitingLiveShell) && !library;
  const isBooksLoading =
    booksQuery.isLoading || (isAwaitingLiveShell && baseBooks.length === 0);
  const isSyncing =
    (booksQuery.isFetching && !booksQuery.isLoading) || isPaginating;
  const isCachedFirstPaint = !booksQuery.isLoading && books.length > 0;

  const refetch = async () => {
    fallbackOverflowRef.current = {key: '', books: []};
    setCompletedDrainKey('');
    setDrainEpoch(prev => prev + 1);
    await Promise.all([
      typeof libraryQuery.refetch === 'function'
        ? libraryQuery.refetch()
        : Promise.resolve(),
      typeof booksQuery.refetch === 'function'
        ? booksQuery.refetch()
        : Promise.resolve(),
    ]);
  };

  const syncChangesNow = async () => {
    await Promise.all([
      runIncrementalDeltaSync({bypassCooldown: true}),
      typeof libraryQuery.refetch === 'function'
        ? libraryQuery.refetch()
        : Promise.resolve(),
    ]);
  };

  return {
    library,
    books,
    isLoading,
    isBooksLoading,
    isPaginating,
    isSyncing,
    isCachedFirstPaint,
    isError: libraryQuery.isError || booksQuery.isError,
    error: libraryQuery.error || booksQuery.error,
    refetch,
    syncChangesNow,
  };
}
