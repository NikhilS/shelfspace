import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {toast} from 'sonner';
import {
  computeReadingStatusCounts,
  parseVisualizerStatusFilter,
  type VisualizerStatusFilter,
} from '../components/visualizer/visualizerFilters';
import type {CanonicalEnrichmentType} from '../schemas/enrichmentJob';
import type {LibraryEnrichmentState} from '../stores/enrichmentLiveStore';
import type {Book} from '../types';
import {useAppPermissions} from './useAppPermissions';
import {
  buildEnrichmentLibraryQueue,
  type CollectionScopeResult,
  useCollectionScope,
} from './useCollectionScope';
import {useLibraryEnrichment} from './useLibraryEnrichment';
import {useOnlineStatus} from './useOnlineStatus';

export interface VisualizerEnrichmentConfig {
  canonicalType: CanonicalEnrichmentType;
  providerKey?: 'geo' | 'temporal' | 'embedding' | 'metadata' | 'covers';
  metadataField?: 'geo' | 'temporal' | 'embedding' | 'synopsis' | 'covers';
  filterPredicate: (book: Book) => boolean;
  successToastMessage: string;
  errorToastMessage: string;
}

export interface VisualizerEnrichmentState {
  isBackfilling: boolean;
  progress: {
    completed: number;
    failed: number;
    total: number;
  };
  liveState: LibraryEnrichmentState;
  missingCount: number;
  totalBookCount: number;
  canEdit: boolean;
  hasAiPlan: boolean;
  isOnline: boolean;
  start: () => void;
  cancel: () => void;
  dismiss: () => void;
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
 * Shared enrichment queue, multi-library drain orchestration, and live DAG progress state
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
  const handledTerminalJobsRef = useRef<Set<string>>(new Set());
  const launchedDrainLibRef = useRef<string | null>(null);

  const {
    canonicalType,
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

  const missingBooksInActiveLib = useMemo(
    () => enrichmentScopedBooks.filter(filterPredicate),
    [enrichmentScopedBooks, filterPredicate],
  );

  const effectiveCanEditEnrichment = isReadingMode
    ? queueSummary.hasEnrichableBooks
    : canEdit;

  const liveEnrichment = useLibraryEnrichment(targetEnrichmentLibId);

  const triggerTargetLibraryJob = useCallback(
    async (targetLib: string, targetBookIds: string[]) => {
      if (!targetLib || targetBookIds.length === 0) {
        return;
      }
      try {
        await liveEnrichment.startEnrichment({
          enrichmentTypes: [canonicalType],
          bookIds: targetBookIds,
          overwrite: false,
        });
      } catch {
        toast.error(errorToastMessage);
      }
    },
    [canonicalType, errorToastMessage, liveEnrichment],
  );

  // Auto-advance multi-library drain queue in Reading Mode
  useEffect(() => {
    const activeDrainLib = drainQueue[0];
    if (
      !activeDrainLib ||
      activeDrainLib !== targetEnrichmentLibId ||
      liveEnrichment.isRunning ||
      launchedDrainLibRef.current === activeDrainLib
    ) {
      return;
    }
    const targetEntry = queueSummary.librariesQueue.find(
      entry => entry.libraryId === activeDrainLib,
    );
    const ids = targetEntry
      ? targetEntry.books.map(b => b.id)
      : missingBooksInActiveLib.map(b => b.id);
    if (ids.length === 0) {
      setDrainQueue(prev => prev.slice(1));
      return;
    }
    launchedDrainLibRef.current = activeDrainLib;
    void triggerTargetLibraryJob(activeDrainLib, ids);
  }, [
    drainQueue,
    liveEnrichment.isRunning,
    missingBooksInActiveLib,
    queueSummary.librariesQueue,
    targetEnrichmentLibId,
    triggerTargetLibraryJob,
  ]);

  // Handle terminal completion notifications and Reading Mode queue advancement
  useEffect(() => {
    const jobId = liveEnrichment.jobId;
    const status = liveEnrichment.status;
    if (
      !jobId ||
      (status !== 'completed' && status !== 'failed' && status !== 'cancelled')
    ) {
      return;
    }
    if (handledTerminalJobsRef.current.has(jobId)) {
      return;
    }
    handledTerminalJobsRef.current.add(jobId);
    launchedDrainLibRef.current = null;

    if (isReadingMode) {
      void refetchShelf();
    }

    if (status === 'completed') {
      if (drainQueue.length <= 1) {
        if (liveEnrichment.metrics.updatedBooks > 0) {
          toast.success(successToastMessage);
        }
        onAllEnrichmentComplete?.();
      }
      if (drainQueue.length > 0) {
        setDrainQueue(prev => (prev.length > 1 ? prev.slice(1) : []));
      }
    } else if (status === 'failed') {
      setDrainQueue([]);
      toast.error(errorToastMessage);
    } else {
      setDrainQueue([]);
    }
  }, [
    drainQueue.length,
    errorToastMessage,
    isReadingMode,
    liveEnrichment.jobId,
    liveEnrichment.metrics.updatedBooks,
    liveEnrichment.status,
    onAllEnrichmentComplete,
    refetchShelf,
    successToastMessage,
  ]);

  const start = useCallback(() => {
    if (!effectiveCanEditEnrichment || !hasAiPlan || !isOnline) {
      return;
    }
    if (!isReadingMode) {
      if (targetEnrichmentLibId && missingBooksInActiveLib.length > 0) {
        void triggerTargetLibraryJob(
          targetEnrichmentLibId,
          missingBooksInActiveLib.map(b => b.id),
        );
      }
      return;
    }
    const libIds = queueSummary.librariesQueue.map(entry => entry.libraryId);
    if (libIds.length === 0) {
      return;
    }
    if (libIds.length === 1 && libIds[0] === targetEnrichmentLibId) {
      void triggerTargetLibraryJob(
        targetEnrichmentLibId,
        queueSummary.librariesQueue[0].books.map(b => b.id),
      );
      return;
    }
    launchedDrainLibRef.current = null;
    setDrainQueue(libIds);
  }, [
    effectiveCanEditEnrichment,
    hasAiPlan,
    isOnline,
    isReadingMode,
    missingBooksInActiveLib,
    queueSummary.librariesQueue,
    targetEnrichmentLibId,
    triggerTargetLibraryJob,
  ]);

  const cancel = useCallback(() => {
    setDrainQueue([]);
    launchedDrainLibRef.current = null;
    void liveEnrichment.cancelEnrichment();
  }, [liveEnrichment]);

  const dismiss = useCallback(() => {
    liveEnrichment.dismissBanner();
  }, [liveEnrichment]);

  const missingCount = isBooksLoading ? 0 : queueSummary.totalMissingCount;

  return {
    isBackfilling: liveEnrichment.isRunning,
    progress: {
      completed: liveEnrichment.metrics.updatedBooks,
      failed: liveEnrichment.metrics.failedBooks,
      total: liveEnrichment.metrics.totalBooks,
    },
    liveState: liveEnrichment,
    missingCount,
    totalBookCount: isBooksLoading ? 0 : books.length,
    canEdit: effectiveCanEditEnrichment,
    hasAiPlan,
    isOnline,
    start,
    cancel,
    dismiss,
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
        const next = new URLSearchParams(prev);
        if (nextQ) {
          next.set('q', nextQ);
        } else {
          next.delete('q');
        }
        if (nextStatus) {
          next.set('status', nextStatus);
        } else {
          next.delete('status');
        }
        return next;
      },
      {replace: true},
    );
  }, [searchQuery, statusFilter, searchParams, setSearchParams]);

  const statusCounts = useMemo(
    () => computeReadingStatusCounts(scope.books),
    [scope.books],
  );

  const activeCommonFilterCount = useMemo(() => {
    let count = 0;
    if (searchQuery.trim().length > 0) {
      count++;
    }
    if (statusFilter !== 'all') {
      count++;
    }
    return count;
  }, [searchQuery, statusFilter]);

  const resetCommonFilters = useCallback(() => {
    setSearchQuery('');
    setStatusFilter('all');
  }, []);

  const enrichment = useVisualizerCollectionEnrichment({
    books: scope.books,
    isBooksLoading: scope.isBooksLoading,
    isReadingMode: scope.isReadingMode,
    libraryId: scope.libraryId,
    canEdit: scope.canEdit,
    refetchShelf: scope.refetchShelf,
    enrichment: enrichmentConfig,
    onAllEnrichmentComplete,
  });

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
