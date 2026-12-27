import {useCallback, useEffect, useMemo, useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {
  computeReadingStatusCounts,
  parseVisualizerStatusFilter,
  type VisualizerStatusFilter,
} from '../components/visualizer/visualizerFilters';
import type {CanonicalEnrichmentType} from '../schemas/enrichmentJob';
import type {Book} from '../types';
import {useAppPermissions} from './useAppPermissions';
import {
  type ActiveEnrichmentWave,
  type BulkEnrichmentProgress,
  type EnrichmentTerminalStatus,
  useBulkEnrichment,
} from './useBulkEnrichment';
import {
  buildEnrichmentLibraryQueue,
  type CollectionScopeResult,
  useCollectionScope,
} from './useCollectionScope';
import {useOnlineStatus} from './useOnlineStatus';

export interface VisualizerEnrichmentConfig {
  canonicalType: CanonicalEnrichmentType;
  providerKey: 'geo' | 'temporal' | 'embedding' | 'metadata' | 'covers';
  metadataField: 'geo' | 'temporal' | 'embedding' | 'synopsis' | 'covers';
  filterPredicate: (book: Book) => boolean;
  successToastMessage: string;
  errorToastMessage: string;
}

export interface VisualizerEnrichmentState {
  isBackfilling: boolean;
  progress: BulkEnrichmentProgress;
  inFlightCount: number;
  activeWave: ActiveEnrichmentWave | null;
  missingCount: number;
  totalBookCount: number;
  canEdit: boolean;
  hasAiPlan: boolean;
  isOnline: boolean;
  start: () => void;
  cancel: () => void;
}

export interface UseVisualizerCollectionEnrichmentParams {
  books: Book[];
  isBooksLoading: boolean;
  isReadingMode: boolean;
  libraryId: string | undefined;
  canEdit: boolean;
  refetchShelf: () => Promise<void>;
  enrichment: VisualizerEnrichmentConfig;
  onAllEnrichmentComplete?: () => void;
}

/**
 * Shared enrichment queue, multi-library drain orchestration, and live progress state
 * across all exploratory data visualizations (World Map, Timeline, Constellations).
 * Enforces zero mount-time enrichment writes while supporting safe multi-library draining in Reading Mode.
 */
export function useVisualizerCollectionEnrichment({
  books,
  isBooksLoading,
  isReadingMode,
  libraryId,
  canEdit,
  refetchShelf,
  enrichment,
  onAllEnrichmentComplete,
}: UseVisualizerCollectionEnrichmentParams): VisualizerEnrichmentState {
  const {hasAiPlan} = useAppPermissions();
  const isOnline = useOnlineStatus();
  const [drainQueue, setDrainQueue] = useState<string[]>([]);

  const {
    canonicalType,
    providerKey,
    metadataField,
    filterPredicate,
    successToastMessage,
    errorToastMessage,
  } = enrichment;

  const queueSummary = useMemo(
    () =>
      buildEnrichmentLibraryQueue({
        books,
        isReadingMode,
        libraryId,
        canEdit,
        canonicalType,
        filterPredicate,
      }),
    [books, isReadingMode, libraryId, canEdit, canonicalType, filterPredicate],
  );

  const isDrainingQueue = drainQueue.length > 0;
  const targetEnrichmentLibId = libraryId
    ? libraryId
    : drainQueue[0] || queueSummary.librariesQueue[0]?.libraryId;

  const enrichmentScopedBooks = useMemo(() => {
    if (libraryId) {
      return books;
    }
    if (!targetEnrichmentLibId) {
      return [];
    }
    return books.filter(
      b => b.libraryId === targetEnrichmentLibId && b.canEnrichBook === true,
    );
  }, [libraryId, books, targetEnrichmentLibId]);

  const effectiveCanEditEnrichment = isReadingMode
    ? queueSummary.hasEnrichableBooks
    : canEdit;

  const handleEnrichmentComplete = useCallback(
    (status?: EnrichmentTerminalStatus) => {
      if (isReadingMode) {
        void refetchShelf();
      }
      if (status === 'completed') {
        setDrainQueue(prev => {
          const remaining = prev.length > 1 ? prev.slice(1) : [];
          if (remaining.length === 0) {
            onAllEnrichmentComplete?.();
          }
          return remaining;
        });
      } else {
        setDrainQueue([]);
      }
    },
    [isReadingMode, refetchShelf, onAllEnrichmentComplete],
  );

  const handleEnrichmentCancel = useCallback(() => {
    setDrainQueue([]);
  }, []);

  const {
    isBackfilling,
    progress,
    inFlightCount,
    activeWave,
    triggerBackfill,
    cancelEnrichment,
  } = useBulkEnrichment({
    books: enrichmentScopedBooks,
    isBooksLoading,
    libraryId: targetEnrichmentLibId,
    providerKey,
    metadataField,
    filterPredicate,
    autoTrigger: isDrainingQueue,
    autoReattach: true,
    canEdit: Boolean(effectiveCanEditEnrichment && hasAiPlan),
    successToastMessage,
    errorToastMessage,
    onComplete: handleEnrichmentComplete,
    onCancel: handleEnrichmentCancel,
  });

  const start = useCallback(() => {
    if (!effectiveCanEditEnrichment || !hasAiPlan || !isOnline) {
      return;
    }
    if (!isReadingMode) {
      void triggerBackfill();
      return;
    }
    const libIds = queueSummary.librariesQueue.map(entry => entry.libraryId);
    if (libIds.length === 0) {
      return;
    }
    if (libIds.length === 1 && libIds[0] === targetEnrichmentLibId) {
      void triggerBackfill();
      return;
    }
    setDrainQueue(libIds);
  }, [
    effectiveCanEditEnrichment,
    hasAiPlan,
    isOnline,
    isReadingMode,
    queueSummary.librariesQueue,
    targetEnrichmentLibId,
    triggerBackfill,
  ]);

  const cancel = useCallback(() => {
    void cancelEnrichment();
  }, [cancelEnrichment]);

  const missingCount = isBooksLoading ? 0 : queueSummary.totalMissingCount;

  return {
    isBackfilling,
    progress,
    inFlightCount,
    activeWave,
    missingCount,
    totalBookCount: isBooksLoading ? 0 : books.length,
    canEdit: effectiveCanEditEnrichment,
    hasAiPlan,
    isOnline,
    start,
    cancel,
  };
}

export interface UseVisualizerDataOptions {
  libraryId: string | undefined;
  enrichment: VisualizerEnrichmentConfig;
  onAllEnrichmentComplete?: () => void;
}

export interface VisualizerDataResult extends CollectionScopeResult {
  isOnline: boolean;
  hasAiPlan: boolean;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  statusFilter: VisualizerStatusFilter;
  setStatusFilter: (status: VisualizerStatusFilter) => void;
  statusCounts: Record<VisualizerStatusFilter, number>;
  activeCommonFilterCount: number;
  resetCommonFilters: () => void;
  enrichment: VisualizerEnrichmentState;
}

/**
 * Common data + filter + enrichment layer backing exploratory visualization pages.
 * Combines `useCollectionScope`, URL-synced search & reading-status filters, live
 * reading-status counts, and `useVisualizerCollectionEnrichment`.
 */
export function useVisualizerData({
  libraryId,
  enrichment: enrichmentConfig,
  onAllEnrichmentComplete,
}: UseVisualizerDataOptions): VisualizerDataResult {
  const scope = useCollectionScope(libraryId);
  const [searchParams, setSearchParams] = useSearchParams();

  const [searchQuery, setSearchQuery] = useState(
    () => searchParams.get('q') ?? '',
  );
  const [statusFilter, setStatusFilter] = useState<VisualizerStatusFilter>(() =>
    parseVisualizerStatusFilter(searchParams.get('status')),
  );

  // Sync common filter params (`q`, `status`) to URL functionally so sibling params stay intact
  useEffect(() => {
    const nextQ = searchQuery.trim() ? searchQuery.trim() : null;
    const nextStatus = statusFilter === 'all' ? null : statusFilter;

    if (
      searchParams.get('q') === nextQ &&
      searchParams.get('status') === nextStatus
    ) {
      return;
    }

    setSearchParams(
      prev => {
        const updated = new URLSearchParams(prev);
        if (nextQ) {
          updated.set('q', nextQ);
        } else {
          updated.delete('q');
        }
        if (nextStatus) {
          updated.set('status', nextStatus);
        } else {
          updated.delete('status');
        }
        return updated;
      },
      {replace: true},
    );
  }, [searchQuery, statusFilter, searchParams, setSearchParams]);

  const enrichment = useVisualizerCollectionEnrichment({
    books: scope.books,
    isBooksLoading: scope.isBooksLoading,
    isReadingMode: scope.isReadingMode,
    libraryId,
    canEdit: scope.canEdit,
    refetchShelf: scope.refetchShelf,
    enrichment: enrichmentConfig,
    onAllEnrichmentComplete,
  });

  const statusCounts = useMemo(
    () => computeReadingStatusCounts(scope.books),
    [scope.books],
  );

  const activeCommonFilterCount =
    (searchQuery.trim().length > 0 ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0);

  const resetCommonFilters = useCallback(() => {
    setSearchQuery('');
    setStatusFilter('all');
  }, []);

  return {
    ...scope,
    isOnline: enrichment.isOnline,
    hasAiPlan: enrichment.hasAiPlan,
    searchQuery,
    setSearchQuery,
    statusFilter,
    setStatusFilter,
    statusCounts,
    activeCommonFilterCount,
    resetCommonFilters,
    enrichment,
  };
}
