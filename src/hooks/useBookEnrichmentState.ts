import {useCallback, useEffect, useSyncExternalStore} from 'react';
import {trpc} from '../lib/trpc';
import {
  type BookLiveEnrichmentState,
  enrichmentLiveStore,
  type EnrichmentLiveStore,
} from '../stores/enrichmentLiveStore';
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
  const bookState = useBookEnrichmentState(targetLibraryId, targetBookId, {
    store,
  });

  useEffect(() => {
    if (!targetLibraryId || !targetBookId) {
      return;
    }
    const releaseLib = store.retainLibrary(targetLibraryId, utils);
    const releaseViewed = store.registerViewedBookDetails(
      targetLibraryId,
      targetBookId,
      utils,
    );
    return () => {
      releaseViewed();
      releaseLib();
    };
  }, [store, targetBookId, targetLibraryId, utils]);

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
