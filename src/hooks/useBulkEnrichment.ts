import {useState, useRef, useEffect, useCallback, useMemo} from 'react';
import {toast} from 'sonner';
import {type Book} from '../types';
import {trpc, trpcVanilla} from '../lib/trpc';
import {useAuth} from '../stores/authStore';
import {auth} from '../firebase';
import {findEnrichmentDescriptor} from '../constants/enrichmentDescriptors';
import type {CanonicalEnrichmentType} from '../schemas/enrichmentJob';
import {notifyEnrichmentJobCompleted} from '../lib/enrichmentNotifications';
import {
  type ActiveEnrichmentWave,
  applyBookPatchesToCaches,
  type BookJobTelemetry,
  type BulkEnrichmentProgress,
  consumeSseFrames,
  type ParsedSseFrame,
  type PerBookJobStage,
  type ProviderTelemetrySummary,
  type SseJobSnapshotPayload,
} from '../lib/bulkEnrichmentHelpers';
import {
  dispatchEnrichmentSseFrame,
  drainSyncChangesPages,
  type EnrichmentTerminalStatus,
  streamEnrichmentSseConnection,
} from '../lib/bulkEnrichmentSync';

export {
  type ActiveEnrichmentWave,
  type BookJobTelemetry,
  type BulkEnrichmentProgress,
  consumeSseFrames,
  type EnrichmentTerminalStatus,
  type PerBookJobStage,
  type ProviderTelemetrySummary,
};

export interface UseBulkEnrichmentOptions {
  books: Book[];
  isBooksLoading: boolean;
  libraryId?: string | null;
  providerKey: string;
  metadataField: string;
  filterPredicate: (book: Book) => boolean;
  overwrite?: boolean;
  ignoreUnsupportedStatus?: boolean;
  autoTrigger?: boolean;
  autoReattach?: boolean;
  reattachAnyType?: boolean;
  canEdit?: boolean;
  customGenres?: string[];
  successToastMessage?: string;
  errorToastMessage?: string;
  onComplete?: (status?: EnrichmentTerminalStatus) => void;
  onCancel?: () => void;
}

const MAX_SSE_RECONNECT_ATTEMPTS = 5;
const SSE_RECONNECT_BASE_DELAY_MS = 1000;
const SSE_RECONNECT_MAX_DELAY_MS = 15_000;

export function useBulkEnrichment(options: UseBulkEnrichmentOptions) {
  const {
    books,
    isBooksLoading,
    libraryId,
    providerKey,
    metadataField,
    filterPredicate,
    overwrite = false,
    ignoreUnsupportedStatus = false,
    autoTrigger = false,
    autoReattach = true,
    reattachAnyType = false,
    canEdit = true,
    customGenres,
    successToastMessage,
    errorToastMessage,
    onComplete,
    onCancel,
  } = options;

  const {user} = useAuth();
  const userId = user?.uid;
  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  utilsRef.current = utils;

  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  const successToastRef = useRef(successToastMessage);
  successToastRef.current = successToastMessage;

  const errorToastRef = useRef(errorToastMessage);
  errorToastRef.current = errorToastMessage;

  const canonicalType: CanonicalEnrichmentType =
    findEnrichmentDescriptor(metadataField || providerKey)?.statusKey ?? 'geo';

  const booksToBackfill = useMemo(() => {
    if (isBooksLoading || !books) {
      return [];
    }
    return books.filter(book => {
      if (
        !overwrite &&
        !ignoreUnsupportedStatus &&
        book.enrichmentStatus?.[canonicalType] === 'unsupported'
      ) {
        return false;
      }
      return filterPredicate(book);
    });
  }, [
    books,
    isBooksLoading,
    overwrite,
    ignoreUnsupportedStatus,
    canonicalType,
    filterPredicate,
  ]);

  const [isBackfilling, setIsBackfilling] = useState(false);
  const [progress, setProgress] = useState<BulkEnrichmentProgress>({
    completed: 0,
    failed: 0,
    total: 0,
  });
  const [inFlightCount, setInFlightCount] = useState(0);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [activeEnrichmentType, setActiveEnrichmentType] =
    useState<CanonicalEnrichmentType>(canonicalType);
  const [perBookStates, setPerBookStates] = useState<
    Record<string, BookJobTelemetry>
  >({});
  const [providerTelemetry, setProviderTelemetry] =
    useState<ProviderTelemetrySummary | null>(null);
  const [activeWave, setActiveWave] = useState<ActiveEnrichmentWave | null>(
    null,
  );
  // State-backed settlement token avoids the mount-time reattach → autoTrigger ref deadlock
  const [reattachSettledKey, setReattachSettledKey] = useState<string | null>(
    null,
  );

  const isRunningRef = useRef(false);
  const cancelledRef = useRef(false);
  const prevLibraryIdRef = useRef<string | null | undefined>(libraryId);
  const activeLibraryIdRef = useRef<string | null | undefined>(libraryId);
  activeLibraryIdRef.current = libraryId;
  const autoTriggeredForLibRef = useRef<string | null>(null);
  const reattachCheckedKeyRef = useRef<string | null>(null);
  const streamAbortControllerRef = useRef<AbortController | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSseConnectedRef = useRef(false);
  const awaitingQueuedDimensionRef = useRef<CanonicalEnrichmentType | null>(
    null,
  );
  const connectSseStreamRef = useRef<
    (
      targetLibId: string,
      expectedJobId?: string,
      attempt?: number,
    ) => Promise<void>
  >(async () => undefined);
  const lastPatchedCompletedCountRef = useRef(0);
  const lastSyncedCommitSeqRef = useRef(0);
  const lastDeltaSyncMsRef = useRef(0);
  const isPullingDeltaRef = useRef(false);
  const pendingDeltaPullRef = useRef<{
    targetLibId: string;
    targetCommitSeq?: number;
  } | null>(null);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const closeStreamConnection = useCallback(() => {
    clearReconnectTimer();
    isSseConnectedRef.current = false;
    if (streamAbortControllerRef.current) {
      streamAbortControllerRef.current.abort();
      streamAbortControllerRef.current = null;
    }
  }, [clearReconnectTimer]);

  /**
   * Authoritative cursor-loop delta pull from `book.syncChanges`.
   * Drains all pages while `hasMore === true` and advances watermarks ONLY
   * after the query succeeds, avoiding `book.list.invalidate()` storms that
   * would truncate >1,000 drained books.
   */
  const pullSyncChangesDelta = useCallback(
    async (
      targetLibId: string,
      options?: {
        targetCommitSeq?: number;
        fallbackInvalidateOnFailure?: boolean;
      },
    ): Promise<boolean> => {
      if (activeLibraryIdRef.current !== targetLibId) {
        return false;
      }
      if (isPullingDeltaRef.current) {
        pendingDeltaPullRef.current = {
          targetLibId,
          targetCommitSeq: Math.max(
            pendingDeltaPullRef.current?.targetCommitSeq ?? 0,
            options?.targetCommitSeq ?? 0,
          ),
        };
        return false;
      }

      isPullingDeltaRef.current = true;
      try {
        const result = await drainSyncChangesPages({
          targetLibId,
          lastDeltaSyncMs: lastDeltaSyncMsRef.current,
          isStillActiveLibrary: () =>
            activeLibraryIdRef.current === targetLibId,
          utils: utilsRef.current,
          fallbackInvalidateOnFailure: options?.fallbackInvalidateOnFailure,
        });
        if (!result.ok) {
          return false;
        }
        // Advance watermarks strictly AFTER all pages succeed
        if (result.highestCursorMs > lastDeltaSyncMsRef.current) {
          lastDeltaSyncMsRef.current = result.highestCursorMs;
        }
        if (
          typeof options?.targetCommitSeq === 'number' &&
          options.targetCommitSeq > lastSyncedCommitSeqRef.current
        ) {
          lastSyncedCommitSeqRef.current = options.targetCommitSeq;
        }
        return true;
      } finally {
        isPullingDeltaRef.current = false;
        const queued = pendingDeltaPullRef.current;
        pendingDeltaPullRef.current = null;
        if (
          queued &&
          queued.targetLibId === activeLibraryIdRef.current &&
          (!queued.targetCommitSeq ||
            queued.targetCommitSeq > lastSyncedCommitSeqRef.current)
        ) {
          void pullSyncChangesDelta(queued.targetLibId, {
            targetCommitSeq: queued.targetCommitSeq,
          });
        }
      }
    },
    [],
  );

  const applySnapshotToUiState = useCallback(
    (
      snap: SseJobSnapshotPayload,
      options?: {mergePerBookStates?: boolean; updateJobId?: boolean},
    ) => {
      if (options?.updateJobId) {
        setActiveJobId(snap.jobId || null);
      }
      if (snap.enrichmentType) {
        setActiveEnrichmentType(snap.enrichmentType);
      }
      setActiveWave(snap.activeWave ?? null);
      if (snap.perBookStates) {
        if (options?.mergePerBookStates) {
          setPerBookStates(prev => ({...prev, ...snap.perBookStates}));
        } else {
          setPerBookStates(snap.perBookStates);
        }
      }
      if (snap.providerTelemetry) {
        setProviderTelemetry(snap.providerTelemetry);
        setInFlightCount(snap.providerTelemetry.totalInFlight ?? 0);
      }
      if (typeof snap.totalBooks === 'number' && snap.totalBooks > 0) {
        setProgress({
          completed: snap.completedBooks || 0,
          failed: (snap.failedBooks || 0) + (snap.skippedBooks || 0),
          total: snap.totalBooks,
        });
      }
    },
    [],
  );

  const settleTerminalJob = useCallback(
    (
      targetLibId: string,
      status: EnrichmentTerminalStatus,
      meta: {
        jobId: string;
        enrichmentType: CanonicalEnrichmentType;
        completedCount: number;
        totalCount: number;
        commitSeq?: number;
        lastError?: string;
      },
    ) => {
      // If our requested dimension was queued behind an active job of a different dimension,
      // keep running when the predecessor job completes and seamlessly re-attach SSE to track
      // the newly started queued job instead of firing a premature completion toast.
      if (
        status !== 'cancelled' &&
        awaitingQueuedDimensionRef.current &&
        meta.enrichmentType !== awaitingQueuedDimensionRef.current &&
        !cancelledRef.current &&
        activeLibraryIdRef.current === targetLibId
      ) {
        awaitingQueuedDimensionRef.current = null;
        void pullSyncChangesDelta(targetLibId, {
          targetCommitSeq: meta.commitSeq,
        });
        isRunningRef.current = true;
        setIsBackfilling(true);
        setActiveJobId(null);
        closeStreamConnection();
        void connectSseStreamRef.current(targetLibId, undefined, 0);
        return;
      }

      awaitingQueuedDimensionRef.current = null;
      isRunningRef.current = false;
      setIsBackfilling(false);
      setInFlightCount(0);
      setActiveWave(null);
      closeStreamConnection();

      void pullSyncChangesDelta(targetLibId, {
        targetCommitSeq: meta.commitSeq,
        fallbackInvalidateOnFailure: true,
      });

      // Gate success toast and push notification strictly on `status === 'completed'`
      if (status === 'completed') {
        if (successToastRef.current) {
          toast.success(successToastRef.current);
        }
        void notifyEnrichmentJobCompleted({
          jobId: meta.jobId,
          libraryId: targetLibId,
          enrichmentLabel: findEnrichmentDescriptor(meta.enrichmentType)?.label,
          completedCount: meta.completedCount,
          totalCount: meta.totalCount,
        });
      } else if (status === 'failed') {
        const message = meta.lastError || errorToastRef.current;
        if (message) {
          toast.error(message);
        }
      }

      if (status === 'cancelled') {
        onCancelRef.current?.();
      }
      onCompleteRef.current?.(status);
    },
    [closeStreamConnection, pullSyncChangesDelta],
  );

  const handleSseFrame = useCallback(
    (
      frame: ParsedSseFrame,
      targetLibId: string,
      expectedJobId?: string,
    ): boolean =>
      dispatchEnrichmentSseFrame(frame, {
        targetLibId,
        expectedJobId,
        canonicalType,
        isStillActiveLibrary: () => activeLibraryIdRef.current === targetLibId,
        utils: utilsRef.current,
        getLastPatchedCompletedCount: () =>
          lastPatchedCompletedCountRef.current,
        setLastPatchedCompletedCount: count => {
          lastPatchedCompletedCountRef.current = count;
        },
        getLastSyncedCommitSeq: () => lastSyncedCommitSeqRef.current,
        markRunning: () => {
          isRunningRef.current = true;
          setIsBackfilling(true);
        },
        applySnapshotToUiState,
        setPerBookStateEntry: entry => {
          setPerBookStates(prev => ({...prev, [entry.bookId]: entry}));
        },
        setPerBookStatesMap: setPerBookStates,
        setProviderTelemetry,
        setInFlightCount,
        setActiveWave,
        setProgress,
        pullSyncChangesDelta: (libId, opts) => {
          void pullSyncChangesDelta(libId, opts);
        },
        settleTerminalJob,
      }),
    [
      applySnapshotToUiState,
      canonicalType,
      pullSyncChangesDelta,
      settleTerminalJob,
    ],
  );

  const connectSseStream = useCallback(
    async (targetLibId: string, expectedJobId?: string, attempt = 0) => {
      if (typeof fetch !== 'function') {
        isSseConnectedRef.current = false;
        return;
      }
      if (
        cancelledRef.current ||
        activeLibraryIdRef.current !== targetLibId ||
        !isRunningRef.current
      ) {
        return;
      }
      closeStreamConnection();

      const abortController = new AbortController();
      streamAbortControllerRef.current = abortController;

      let didConnect = false;
      const scheduleReconnect = () => {
        const nextAttempt = didConnect ? 0 : attempt + 1;
        if (
          abortController.signal.aborted ||
          cancelledRef.current ||
          !isRunningRef.current ||
          activeLibraryIdRef.current !== targetLibId ||
          nextAttempt > MAX_SSE_RECONNECT_ATTEMPTS
        ) {
          return;
        }
        const delayMs = Math.min(
          SSE_RECONNECT_MAX_DELAY_MS,
          SSE_RECONNECT_BASE_DELAY_MS * Math.pow(2, nextAttempt),
        );
        clearReconnectTimer();
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null;
          void connectSseStream(targetLibId, expectedJobId, nextAttempt);
        }, delayMs);
      };

      try {
        const outcome = await streamEnrichmentSseConnection({
          targetLibId,
          canonicalType,
          forceRefreshToken: attempt > 0,
          signal: abortController.signal,
          isStillActiveLibrary: () =>
            !cancelledRef.current && activeLibraryIdRef.current === targetLibId,
          onConnected: () => {
            didConnect = true;
            isSseConnectedRef.current = true;
          },
          onFrame: frame => handleSseFrame(frame, targetLibId, expectedJobId),
        });
        isSseConnectedRef.current = false;
        if (!outcome.reachedTerminal && outcome.shouldRetry) {
          scheduleReconnect();
        }
      } catch {
        isSseConnectedRef.current = false;
        scheduleReconnect();
      }
    },
    [clearReconnectTimer, closeStreamConnection, canonicalType, handleSseFrame],
  );
  connectSseStreamRef.current = connectSseStream;

  // Clean reset whenever libraryId actually changes so stale job telemetry never leaks across shelves
  useEffect(() => {
    if (prevLibraryIdRef.current === libraryId) {
      return;
    }
    prevLibraryIdRef.current = libraryId;
    closeStreamConnection();
    isRunningRef.current = false;
    cancelledRef.current = false;
    awaitingQueuedDimensionRef.current = null;
    autoTriggeredForLibRef.current = null;
    reattachCheckedKeyRef.current = null;
    lastPatchedCompletedCountRef.current = 0;
    lastSyncedCommitSeqRef.current = 0;
    lastDeltaSyncMsRef.current = 0;
    pendingDeltaPullRef.current = null;
    setIsBackfilling(false);
    setActiveJobId(null);
    setActiveEnrichmentType(canonicalType);
    setActiveWave(null);
    setInFlightCount(0);
    setPerBookStates({});
    setProviderTelemetry(null);
    setProgress({completed: 0, failed: 0, total: 0});
    setReattachSettledKey(null);
  }, [libraryId, closeStreamConnection, canonicalType]);

  const cancelEnrichment = useCallback(async () => {
    cancelledRef.current = true;
    awaitingQueuedDimensionRef.current = null;
    isRunningRef.current = false;
    setIsBackfilling(false);
    setInFlightCount(0);
    setActiveWave(null);
    closeStreamConnection();

    if (libraryId && trpcVanilla.enrichment?.cancelJob?.mutate) {
      try {
        await trpcVanilla.enrichment.cancelJob.mutate({
          libraryId,
          jobId: activeJobId || undefined,
        });
      } catch {
        // Ignore cancellation errors
      }
    }

    if (libraryId) {
      void pullSyncChangesDelta(libraryId);
    }

    onCancelRef.current?.();
    onCompleteRef.current?.('cancelled');
  }, [libraryId, activeJobId, closeStreamConnection, pullSyncChangesDelta]);

  const triggerBackfill = useCallback(async () => {
    if (isRunningRef.current) {
      return;
    }
    if (!userId || !libraryId || !canEdit) {
      return;
    }
    if (booksToBackfill.length === 0) {
      return;
    }

    const bookIds = Array.from(
      new Set(booksToBackfill.map(b => b.id).filter(Boolean)),
    );
    if (bookIds.length === 0) {
      return;
    }

    const now = Date.now();
    cancelledRef.current = false;
    isRunningRef.current = true;
    setActiveEnrichmentType(canonicalType);
    lastPatchedCompletedCountRef.current = 0;
    lastSyncedCommitSeqRef.current = 0;
    lastDeltaSyncMsRef.current = now;
    setIsBackfilling(true);
    setInFlightCount(Math.min(bookIds.length, 5));
    setProgress({
      completed: 0,
      failed: 0,
      total: bookIds.length,
    });

    const initialStates: Record<string, BookJobTelemetry> = {};
    for (const id of bookIds) {
      initialStates[id] = {
        bookId: id,
        stage: 'queued',
        updatedAt: now,
      };
    }
    setPerBookStates(prev => ({...prev, ...initialStates}));

    const enrichmentClient = trpcVanilla.enrichment;

    try {
      const canUseSseJob =
        typeof fetch === 'function' &&
        Boolean(enrichmentClient?.startJob?.mutate) &&
        Boolean(
          (auth as {currentUser?: {getIdToken?: () => Promise<string>}})
            ?.currentUser?.getIdToken,
        );

      if (canUseSseJob && enrichmentClient?.startJob) {
        const snap = await enrichmentClient.startJob.mutate({
          libraryId,
          enrichmentType: canonicalType,
          bookIds,
          overwrite,
          customGenres,
        });

        if (cancelledRef.current || activeLibraryIdRef.current !== libraryId) {
          return;
        }

        isRunningRef.current = true;
        setIsBackfilling(true);
        lastPatchedCompletedCountRef.current = snap.completedBooks || 0;
        // Anchor syncChanges cursor to the server's clock (`snap.startedAt`) rather than
        // relying purely on local browser time, preventing >7s fast client-clock skew from
        // skipping server-timestamped book updates.
        const serverStartedAt = (snap as SseJobSnapshotPayload).startedAt;
        if (typeof serverStartedAt === 'number' && serverStartedAt > 0) {
          lastDeltaSyncMsRef.current = Math.max(0, serverStartedAt - 5_000);
        }
        const isQueuedBehindOtherDimension =
          snap.status === 'running' &&
          Boolean(snap.enrichmentType) &&
          snap.enrichmentType !== canonicalType;
        awaitingQueuedDimensionRef.current = isQueuedBehindOtherDimension
          ? canonicalType
          : null;
        applySnapshotToUiState(snap as SseJobSnapshotPayload, {
          mergePerBookStates: true,
          updateJobId: true,
        });

        if (
          snap.status === 'completed' ||
          snap.status === 'cancelled' ||
          snap.status === 'failed'
        ) {
          settleTerminalJob(libraryId, snap.status, {
            jobId: snap.jobId,
            enrichmentType: snap.enrichmentType ?? canonicalType,
            completedCount: snap.completedBooks || 0,
            totalCount: snap.totalBooks || 0,
            commitSeq: (snap as SseJobSnapshotPayload).commitSeq,
            lastError: (snap as SseJobSnapshotPayload).lastError,
          });
        } else {
          void connectSseStream(libraryId, snap.jobId);
        }
      } else if (enrichmentClient?.trigger?.mutate) {
        const triggerBatchIds = bookIds.slice(0, 100);
        const response = await enrichmentClient.trigger.mutate({
          libraryId,
          enrichmentType: canonicalType,
          bookIds: triggerBatchIds,
          overwrite,
          customGenres,
        });

        if (cancelledRef.current || activeLibraryIdRef.current !== libraryId) {
          return;
        }

        const results = (response?.results || []) as Array<
          Record<string, unknown> & {id: string}
        >;
        const resultsById = new Map(results.map(r => [r.id, r]));

        if (results.length > 0) {
          applyBookPatchesToCaches(libraryId, results, utilsRef.current);
        }

        await pullSyncChangesDelta(libraryId, {
          fallbackInvalidateOnFailure: true,
        });

        const completedCount = response?.processedCount ?? results.length;
        const failedCount = Math.max(0, bookIds.length - completedCount);
        const doneAt = Date.now();

        setPerBookStates(prev => {
          const next = {...prev};
          for (const id of bookIds) {
            next[id] = {
              bookId: id,
              stage: resultsById.has(id) ? 'completed' : 'skipped',
              updatedAt: doneAt,
            };
          }
          return next;
        });

        setProgress({
          completed: completedCount,
          failed: failedCount,
          total: bookIds.length,
        });
        isRunningRef.current = false;
        setIsBackfilling(false);
        setInFlightCount(0);

        if (successToastRef.current) {
          toast.success(successToastRef.current);
        }
        onCompleteRef.current?.('completed');
      }
    } catch {
      closeStreamConnection();
      if (!cancelledRef.current) {
        isRunningRef.current = false;
        setIsBackfilling(false);
        setInFlightCount(0);
        if (errorToastRef.current) {
          toast.error(errorToastRef.current);
        }
        onCompleteRef.current?.('failed');
      }
    }
  }, [
    userId,
    libraryId,
    canEdit,
    booksToBackfill,
    canonicalType,
    overwrite,
    customGenres,
    applySnapshotToUiState,
    connectSseStream,
    closeStreamConnection,
    pullSyncChangesDelta,
    settleTerminalJob,
  ]);

  // Mount-time discovery & automatic reattachment to active server enrichment jobs
  // Emits state (`reattachSettledKey`) upon completion so `autoTrigger` can sequence cleanly without deadlocking.
  useEffect(() => {
    const checkKey = libraryId
      ? `${libraryId}:${reattachAnyType ? '*' : canonicalType}`
      : null;

    if (!libraryId || !userId || !checkKey) {
      return;
    }

    if (!autoReattach) {
      setReattachSettledKey(checkKey);
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setReattachSettledKey(checkKey);
      return;
    }

    if (isRunningRef.current) {
      setReattachSettledKey(checkKey);
      return;
    }

    const enrichmentClient = trpcVanilla.enrichment;
    if (!enrichmentClient?.getJobStatus?.query) {
      setReattachSettledKey(checkKey);
      return;
    }

    if (reattachCheckedKeyRef.current === checkKey) {
      return;
    }
    reattachCheckedKeyRef.current = checkKey;

    let isMounted = true;
    let settled = false;
    void (async () => {
      try {
        const snap = await enrichmentClient.getJobStatus.query({libraryId});
        if (!isMounted || isRunningRef.current || !snap) {
          return;
        }
        const isActive =
          snap.status === 'running' || snap.status === 'cancelling';
        const matchesType =
          reattachAnyType ||
          !snap.enrichmentType ||
          snap.enrichmentType === canonicalType;

        if (!isActive || !matchesType) {
          return;
        }

        cancelledRef.current = false;
        isRunningRef.current = true;
        autoTriggeredForLibRef.current = `${libraryId}:${canonicalType}`;
        lastPatchedCompletedCountRef.current = snap.completedBooks || 0;
        lastSyncedCommitSeqRef.current =
          (snap as SseJobSnapshotPayload).commitSeq || 0;
        lastDeltaSyncMsRef.current =
          typeof (snap as SseJobSnapshotPayload).startedAt === 'number'
            ? Math.max(
                0,
                ((snap as SseJobSnapshotPayload).startedAt as number) - 5_000,
              )
            : Date.now();
        setIsBackfilling(true);
        applySnapshotToUiState(snap as SseJobSnapshotPayload, {
          updateJobId: true,
        });
        void connectSseStream(libraryId, snap.jobId);
      } catch {
        // Ignore transient status lookup failures on mount
      } finally {
        settled = true;
        if (isMounted) {
          setReattachSettledKey(checkKey);
        }
      }
    })();

    return () => {
      isMounted = false;
      if (!settled && reattachCheckedKeyRef.current === checkKey) {
        reattachCheckedKeyRef.current = null;
      }
    };
  }, [
    autoReattach,
    libraryId,
    userId,
    reattachAnyType,
    canonicalType,
    applySnapshotToUiState,
    connectSseStream,
  ]);

  useEffect(() => {
    if (!isBackfilling || !libraryId || !activeJobId) {
      return;
    }

    const enrichmentClient = trpcVanilla.enrichment;
    if (!enrichmentClient?.getJobStatus?.query) {
      return;
    }

    const pollJobStatus = async (forceWhenVisible = false) => {
      if (
        cancelledRef.current ||
        !isRunningRef.current ||
        (isSseConnectedRef.current && !forceWhenVisible)
      ) {
        return;
      }
      try {
        const snap = await enrichmentClient.getJobStatus.query({libraryId});
        if (!snap || (activeJobId && snap.jobId !== activeJobId)) {
          return;
        }
        const typedSnap = snap as SseJobSnapshotPayload;
        applySnapshotToUiState(typedSnap);
        const polledCommitSeq =
          typeof typedSnap.commitSeq === 'number' ? typedSnap.commitSeq : 0;
        const polledCompleted = snap.completedBooks || 0;
        if (
          (snap.status === 'running' || snap.status === 'cancelling') &&
          ((polledCommitSeq > 0 &&
            polledCommitSeq > lastSyncedCommitSeqRef.current) ||
            polledCompleted > lastPatchedCompletedCountRef.current)
        ) {
          lastPatchedCompletedCountRef.current = Math.max(
            lastPatchedCompletedCountRef.current,
            polledCompleted,
          );
          void pullSyncChangesDelta(libraryId, {
            targetCommitSeq: polledCommitSeq || undefined,
          });
        }
        if (
          snap.status === 'completed' ||
          snap.status === 'cancelled' ||
          snap.status === 'failed'
        ) {
          settleTerminalJob(libraryId, snap.status, {
            jobId: snap.jobId || activeJobId,
            enrichmentType: snap.enrichmentType ?? canonicalType,
            completedCount: snap.completedBooks || 0,
            totalCount: snap.totalBooks || 0,
            commitSeq: typedSnap.commitSeq,
            lastError: typedSnap.lastError,
          });
        }
      } catch {
        // Ignore transient poll errors
      }
    };

    const interval = setInterval(() => {
      void pollJobStatus(false);
    }, 1500);

    const handleVisibilityChange = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible'
      ) {
        void pollJobStatus(true);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      clearInterval(interval);
      if (typeof document !== 'undefined') {
        document.removeEventListener(
          'visibilitychange',
          handleVisibilityChange,
        );
      }
    };
  }, [
    isBackfilling,
    libraryId,
    activeJobId,
    canonicalType,
    applySnapshotToUiState,
    pullSyncChangesDelta,
    settleTerminalJob,
  ]);

  // Explicit autoTrigger runs ONLY when opted-in (e.g. Shelf Care EnrichmentRunner or
  // user-initiated Reading Mode queue draining), and ONLY after reattach check settles.
  useEffect(() => {
    if (!autoTrigger) {
      autoTriggeredForLibRef.current = null;
      return;
    }
    if (isBooksLoading || !libraryId || !userId || !canEdit) {
      return;
    }
    const expectedCheckKey = `${libraryId}:${reattachAnyType ? '*' : canonicalType}`;
    if (autoReattach && reattachSettledKey !== expectedCheckKey) {
      return;
    }
    if (isRunningRef.current) {
      return;
    }
    if (booksToBackfill.length === 0) {
      return;
    }

    const autoKey = `${libraryId}:${canonicalType}`;
    if (autoTriggeredForLibRef.current === autoKey) {
      return;
    }
    autoTriggeredForLibRef.current = autoKey;

    void triggerBackfill();
  }, [
    autoTrigger,
    autoReattach,
    reattachAnyType,
    reattachSettledKey,
    isBooksLoading,
    libraryId,
    userId,
    canEdit,
    booksToBackfill.length,
    canonicalType,
    triggerBackfill,
  ]);

  useEffect(() => {
    return () => {
      closeStreamConnection();
      isRunningRef.current = false;
    };
  }, [closeStreamConnection]);

  return {
    booksToBackfill,
    isBackfilling,
    progress,
    inFlightCount,
    triggerBackfill,
    cancelEnrichment,
    activeJobId,
    activeEnrichmentType,
    activeWave,
    perBookStates,
    providerTelemetry,
  };
}
