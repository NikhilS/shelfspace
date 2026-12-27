import {useCallback, useEffect, useSyncExternalStore} from 'react';
import {trpc} from '../lib/trpc';
import {
  enrichmentLiveStore,
  type EnrichmentLiveStore,
  type LibraryEnrichmentState,
} from '../stores/enrichmentLiveStore';
import type {EnrichmentKind} from '../types';

export interface UseLibraryEnrichmentOptions {
  readonly store?: EnrichmentLiveStore;
}

/**
 * Subscribes a surface (`LibraryView`, `WorldMapView`, `TimelineView`,
 * `ConstellationView`, `ShelfCareView`) to the shared reference-counted
 * `enrichmentLiveStore` for `libraryId`.
 */
export function useLibraryEnrichment(
  libraryId: string | undefined | null,
  options?: UseLibraryEnrichmentOptions,
) {
  const store = options?.store ?? enrichmentLiveStore;
  const targetLibraryId = libraryId?.trim() || '';
  const utils = trpc.useUtils();

  useEffect(() => {
    if (!targetLibraryId) {
      return;
    }
    return store.retainLibrary(targetLibraryId, utils);
  }, [store, targetLibraryId, utils]);

  const subscribe = useCallback(
    (listener: () => void) => store.subscribeLibrary(targetLibraryId, listener),
    [store, targetLibraryId],
  );
  const getSnapshot = useCallback(
    (): LibraryEnrichmentState => store.getLibraryState(targetLibraryId),
    [store, targetLibraryId],
  );

  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const startEnrichment = useCallback(
    async (params: {
      enrichmentTypes: EnrichmentKind[];
      bookIds: string[];
      overwrite?: boolean;
      customGenres?: string[];
    }) => {
      if (!targetLibraryId || params.bookIds.length === 0) {
        return null;
      }
      return store.startJob({
        libraryId: targetLibraryId,
        ...params,
      });
    },
    [store, targetLibraryId],
  );

  const triggerEnrichment = useCallback(
    async (params: {
      enrichmentTypes: EnrichmentKind[];
      bookIds: string[];
      overwrite?: boolean;
      customGenres?: string[];
    }) => {
      if (!targetLibraryId || params.bookIds.length === 0) {
        return null;
      }
      return store.triggerAndWait({
        libraryId: targetLibraryId,
        ...params,
      });
    },
    [store, targetLibraryId],
  );

  const cancelEnrichment = useCallback(async () => {
    if (!targetLibraryId) {
      return null;
    }
    return store.cancelJob(targetLibraryId);
  }, [store, targetLibraryId]);

  const dismissBanner = useCallback(() => {
    if (!targetLibraryId) {
      return;
    }
    store.dismissBanner(targetLibraryId);
  }, [store, targetLibraryId]);

  return {
    ...state,
    startEnrichment,
    triggerEnrichment,
    cancelEnrichment,
    dismissBanner,
  };
}
