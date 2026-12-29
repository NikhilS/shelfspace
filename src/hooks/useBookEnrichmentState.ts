import {useCallback, useEffect, useRef, useSyncExternalStore} from 'react';
import {trpc} from '../lib/trpc';
import {
  type BookLiveEnrichmentState,
  enrichmentLiveStore,
  type EnrichmentLiveStore,
} from '../stores/enrichmentLiveStore';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import type {EnrichmentKind} from '../types';

export interface UseBookEnrichmentStateOptions {
  readonly store?: EnrichmentLiveStore;
}

/**
 * Lightweight `O(1)` per-book subscription hook for `BookCard`, `CompactBookRow`,
 * and Shelf Care table cells. Re-renders ONLY when this specific book's lock or
 * enrichment stage changes, with zero tRPC context overhead per card.
 */
export function useBookEnrichmentState(
  libraryId: string | undefined | null,
  bookId: string | undefined | null,
  options?: UseBookEnrichmentStateOptions,
): BookLiveEnrichmentState {
  const store = options?.store ?? enrichmentLiveStore;
  const targetLibraryId = libraryId?.trim() || '';
  const targetBookId = bookId?.trim() || '';

  const subscribe = useCallback(
    (listener: () => void) =>
      store.subscribeBook(targetLibraryId, targetBookId, listener),
    [store, targetBookId, targetLibraryId],
  );
  const getSnapshot = useCallback(
    (): BookLiveEnrichmentState =>
      store.getBookState(targetLibraryId, targetBookId),
    [store, targetBookId, targetLibraryId],
  );

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Detail-page subscription hook for `BookDetailsView` (`BookContent` / `useBookInsights`):
 * retains the library SSE stream, registers the book as actively viewed so
 * `synopsis` and `authorBio` prose completions invalidate `book.get` live, and
 * exposes per-book locked `triggerBookEnrichment`.
 */
export function useBookDetailsEnrichment(
  libraryId: string | undefined | null,
  bookId: string | undefined | null,
  options?: UseBookEnrichmentStateOptions,
) {
  const store = options?.store ?? enrichmentLiveStore;
  const targetLibraryId = libraryId?.trim() || '';
  const targetBookId = bookId?.trim() || '';
  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  utilsRef.current = utils;

  const hasEntityActiveJobField = useEntityCacheStore(state =>
    Boolean(
      targetLibraryId &&
      state.librariesById[targetLibraryId] &&
      'activeJobId' in state.librariesById[targetLibraryId],
    ),
  );
  const entityActiveJobId = useEntityCacheStore(state =>
    targetLibraryId
      ? state.librariesById[targetLibraryId]?.activeJobId
      : undefined,
  );
  const cachedFromQuery =
    !hasEntityActiveJobField && targetLibraryId
      ? utilsRef.current?.libraries?.get?.getData?.({
          libraryId: targetLibraryId,
        })
      : undefined;
  const hasQueryActiveJobField = Boolean(
    cachedFromQuery && 'activeJobId' in cachedFromQuery,
  );
  const hasKnownActiveJobField =
    hasEntityActiveJobField || hasQueryActiveJobField;
  const knownActiveJobId = hasEntityActiveJobField
    ? (entityActiveJobId ?? null)
    : hasQueryActiveJobField
      ? (cachedFromQuery?.activeJobId ?? null)
      : undefined;
  const isVirtualShelf = targetLibraryId.startsWith('virtual_');
  const bookState = useBookEnrichmentState(targetLibraryId, targetBookId, {
    store,
  });

  useEffect(() => {
    if (!targetLibraryId || !targetBookId) {
      return;
    }
    const releaseLib = store.retainLibrary(targetLibraryId, utilsRef.current, {
      ...(hasKnownActiveJobField ? {knownActiveJobId} : {}),
      skipIdleBootstrap: isVirtualShelf || !hasKnownActiveJobField,
    });
    const releaseViewed = store.registerViewedBookDetails(
      targetLibraryId,
      targetBookId,
      utilsRef.current,
    );
    return () => {
      releaseViewed();
      releaseLib();
    };
  }, [
    hasKnownActiveJobField,
    isVirtualShelf,
    knownActiveJobId,
    store,
    targetBookId,
    targetLibraryId,
  ]);

  const triggerBookEnrichment = useCallback(
    async (params: {
      enrichmentTypes: EnrichmentKind[];
      overwrite?: boolean;
      customGenres?: string[];
    }) => {
      if (!targetLibraryId || !targetBookId) {
        return null;
      }
      return store.triggerAndWait({
        libraryId: targetLibraryId,
        bookIds: [targetBookId],
        ...params,
      });
    },
    [store, targetBookId, targetLibraryId],
  );

  return {
    ...bookState,
    triggerBookEnrichment,
  };
}
