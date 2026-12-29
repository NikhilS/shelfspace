import {useCallback, useEffect, useRef, useSyncExternalStore} from 'react';
import {trpc} from '../lib/trpc';
import {
  enrichmentLiveStore,
  type EnrichmentLiveStore,
  type LibraryEnrichmentState,
} from '../stores/enrichmentLiveStore';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import type {EnrichmentKind} from '../types';

export interface UseLibraryEnrichmentOptions {
  readonly store?: EnrichmentLiveStore;
  /**
   * When true (used by `LibraryView` where `library.get` is already running), defers
   * probing `enrichment.getJobStatus` until `library.activeJobId` is known to be non-null.
   */
  readonly deferUntilLibraryLoaded?: boolean;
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

  const deferUntilLibraryLoaded = Boolean(options?.deferUntilLibraryLoaded);

  useEffect(() => {
    if (!targetLibraryId) {
      return;
    }
    return store.retainLibrary(targetLibraryId, utilsRef.current, {
      ...(hasKnownActiveJobField ? {knownActiveJobId} : {}),
      skipIdleBootstrap:
        isVirtualShelf || (deferUntilLibraryLoaded && !hasKnownActiveJobField),
    });
  }, [
    deferUntilLibraryLoaded,
    hasKnownActiveJobField,
    isVirtualShelf,
    knownActiveJobId,
    store,
    targetLibraryId,
  ]);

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
