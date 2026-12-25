import {auth} from '../firebase';
import {emitDiagnosticsEvent, isDiagnosticsSinkActive} from './diagnosticsSink';
import {
  applySyncChangesDeltaDetailed,
  reconcileLibraryHeroDelta,
  type ReadingStatusCacheUtils,
} from './readingStatusCache';
import type {trpc} from './trpc';
import {trpcVanilla} from './trpc';
import type {CanonicalEnrichmentType} from '../schemas/libraryApi';
import {
  type ActiveEnrichmentWave,
  applyBookPatchesToCaches,
  type BookJobTelemetry,
  type BulkEnrichmentProgress,
  consumeSseFrames,
  type ParsedSseFrame,
  parseSseJson,
  type ProviderTelemetrySummary,
  type SseBatchCommittedPayload,
  type SseBookProgressPayload,
  type SseJobSnapshotPayload,
  type SseProviderTelemetryPayload,
} from '../hooks/bulkEnrichmentHelpers';

const MAX_SYNC_CHANGES_PAGES = 20;

export interface DrainSyncChangesResult {
  ok: boolean;
  highestCursorMs: number;
  reconciledHero: boolean;
}

/**
 * Drains paginated `book.syncChanges` deltas starting from `sinceUpdatedAtMs`
 * using `exactCursor: true` on continuation pages, applying each page to
 * unified client caches and reconciling `library.get` when background
 * `scheduleLibraryHeroEvolution` updated the library's hero config.
 */
export async function drainSyncChangesPages(params: {
  targetLibId: string;
  lastDeltaSyncMs: number;
  knownCount?: number;
  cursorOverlapMs?: number;
  isStillActiveLibrary: () => boolean;
  utils: ReadingStatusCacheUtils | ReturnType<typeof trpc.useUtils> | null;
  fallbackInvalidateOnFailure?: boolean;
}): Promise<DrainSyncChangesResult> {
  const {
    targetLibId,
    lastDeltaSyncMs,
    knownCount,
    cursorOverlapMs = 5_000,
    isStillActiveLibrary,
    utils,
    fallbackInvalidateOnFailure,
  } = params;

  const syncQuery = trpcVanilla.book?.syncChanges?.query;
  if (typeof syncQuery !== 'function') {
    if (fallbackInvalidateOnFailure) {
      await utils?.book?.list?.invalidate?.({libraryId: targetLibId});
    }
    return {ok: false, highestCursorMs: lastDeltaSyncMs, reconciledHero: false};
  }

  let cursorMs = Math.max(0, lastDeltaSyncMs - Math.max(0, cursorOverlapMs));
  let exactCursor = false;
  let cursorDocId: string | undefined;
  let cursorUpdatedAtSeconds: number | undefined;
  let cursorUpdatedAtNanos: number | undefined;
  let highestCursorMs = lastDeltaSyncMs;
  let shouldReconcileHero = false;

  try {
    for (let page = 0; page < MAX_SYNC_CHANGES_PAGES; page++) {
      if (!isStillActiveLibrary()) {
        return {ok: false, highestCursorMs, reconciledHero: false};
      }
      const delta = await syncQuery({
        libraryId: targetLibId,
        sinceUpdatedAtMs: cursorMs,
        ...(knownCount !== undefined && page === 0 ? {knownCount} : {}),
        ...(exactCursor ? {exactCursor: true} : {}),
        ...(cursorDocId ? {cursorDocId} : {}),
        ...(cursorUpdatedAtSeconds !== undefined
          ? {cursorUpdatedAtSeconds}
          : {}),
        ...(cursorUpdatedAtNanos !== undefined ? {cursorUpdatedAtNanos} : {}),
      });
      if (!delta || !isStillActiveLibrary()) {
        return {ok: false, highestCursorMs, reconciledHero: false};
      }

      const applied = applySyncChangesDeltaDetailed(targetLibId, delta, utils);
      if (applied.shouldReconcileHero) {
        shouldReconcileHero = true;
      }

      const returnedCursor =
        typeof delta.nextCursorMs === 'number' && delta.nextCursorMs > 0
          ? delta.nextCursorMs
          : typeof delta.syncCursorMs === 'number' && delta.syncCursorMs > 0
            ? delta.syncCursorMs
            : 0;
      if (returnedCursor > highestCursorMs) {
        highestCursorMs = returnedCursor;
      }

      if (
        delta.hasMore === true &&
        (delta.nextCursorDocId || returnedCursor > 0)
      ) {
        cursorMs = returnedCursor > 0 ? returnedCursor : cursorMs;
        exactCursor = true;
        cursorDocId = delta.nextCursorDocId;
        cursorUpdatedAtSeconds = delta.nextCursorSeconds;
        cursorUpdatedAtNanos = delta.nextCursorNanos;
        continue;
      }
      break;
    }

    let reconciledHero = false;
    const libraryGetQuery = trpcVanilla.library?.get?.query;
    if (
      shouldReconcileHero &&
      isStillActiveLibrary() &&
      typeof libraryGetQuery === 'function'
    ) {
      const freshLib = await reconcileLibraryHeroDelta({
        libraryId: targetLibId,
        utils,
        fetchLibrary: libId => libraryGetQuery({libraryId: libId}),
      });
      reconciledHero = Boolean(freshLib);
    }

    return {ok: true, highestCursorMs, reconciledHero};
  } catch {
    if (fallbackInvalidateOnFailure) {
      void utils?.book?.list?.invalidate?.({libraryId: targetLibId});
    }
    return {ok: false, highestCursorMs: lastDeltaSyncMs, reconciledHero: false};
  }
}

export async function streamEnrichmentSseConnection(params: {
  targetLibId: string;
  canonicalType: CanonicalEnrichmentType;
  forceRefreshToken: boolean;
  signal: AbortSignal;
  isStillActiveLibrary: () => boolean;
  onConnected: () => void;
  onFrame: (frame: ParsedSseFrame) => boolean;
}): Promise<{
  reachedTerminal: boolean;
  shouldRetry: boolean;
}> {
  const {
    targetLibId,
    canonicalType,
    forceRefreshToken,
    signal,
    isStillActiveLibrary,
    onConnected,
    onFrame,
  } = params;

  const token =
    (await (
      auth as {
        currentUser?: {
          getIdToken?: (forceRefresh?: boolean) => Promise<string>;
        };
      }
    )?.currentUser?.getIdToken?.(forceRefreshToken)) || '';

  if (!token || signal.aborted || !isStillActiveLibrary()) {
    return {reachedTerminal: false, shouldRetry: false};
  }

  const url = `/api/enrichment/stream?libraryId=${encodeURIComponent(
    targetLibId,
  )}`;
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'text/event-stream',
    },
    signal,
  });

  if (!response.ok || !response.body) {
    return {
      reachedTerminal: false,
      shouldRetry: response.status !== 403 && response.status !== 404,
    };
  }

  onConnected();
  if (isDiagnosticsSinkActive()) {
    emitDiagnosticsEvent({
      type: 'sse:event',
      stream: 'enrichment',
      libraryId: targetLibId,
      eventType: `stream:connected:${canonicalType}`,
      timestampMs: Date.now(),
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (!signal.aborted) {
    const {done, value} = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, {stream: true});
    const {frames, remainder} = consumeSseFrames(buffer);
    buffer = remainder;
    for (const frame of frames) {
      if (onFrame(frame)) {
        return {reachedTerminal: true, shouldRetry: false};
      }
    }
  }

  return {reachedTerminal: false, shouldRetry: !signal.aborted};
}

export type EnrichmentTerminalStatus = 'completed' | 'cancelled' | 'failed';

export interface SseFrameDispatchContext {
  targetLibId: string;
  expectedJobId?: string;
  canonicalType: CanonicalEnrichmentType;
  isStillActiveLibrary: () => boolean;
  utils: ReturnType<typeof trpc.useUtils> | null;
  getLastPatchedCompletedCount: () => number;
  setLastPatchedCompletedCount: (count: number) => void;
  getLastSyncedCommitSeq: () => number;
  markRunning: () => void;
  applySnapshotToUiState: (
    snap: SseJobSnapshotPayload,
    options?: {mergePerBookStates?: boolean; updateJobId?: boolean},
  ) => void;
  setPerBookStateEntry: (entry: BookJobTelemetry) => void;
  setPerBookStatesMap: (states: Record<string, BookJobTelemetry>) => void;
  setProviderTelemetry: (telemetry: ProviderTelemetrySummary) => void;
  setInFlightCount: (count: number) => void;
  setActiveWave: (wave: ActiveEnrichmentWave | null) => void;
  setProgress: (
    next:
      | BulkEnrichmentProgress
      | ((prev: BulkEnrichmentProgress) => BulkEnrichmentProgress),
  ) => void;
  pullSyncChangesDelta: (
    targetLibId: string,
    options?: {targetCommitSeq?: number},
  ) => void;
  settleTerminalJob: (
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
  ) => void;
}

export function dispatchEnrichmentSseFrame(
  frame: ParsedSseFrame,
  ctx: SseFrameDispatchContext,
): boolean {
  const {targetLibId, expectedJobId, canonicalType} = ctx;
  if (!ctx.isStillActiveLibrary()) {
    return true;
  }
  if (isDiagnosticsSinkActive()) {
    emitDiagnosticsEvent({
      type: 'sse:event',
      stream: 'enrichment',
      libraryId: targetLibId,
      eventType: frame.event,
      timestampMs: Date.now(),
    });
  }

  if (frame.event === 'server:draining') {
    // Graceful server shutdown signal (e.g. Cloud Run SIGTERM): allow stream close
    // to reconnect with backoff without settling the job as terminal.
    return false;
  }

  if (frame.event === 'job:snapshot') {
    try {
      const snap = parseSseJson<SseJobSnapshotPayload>(frame.data);
      if (!snap) {
        return false;
      }
      if (expectedJobId && snap.jobId && snap.jobId !== expectedJobId) {
        return false;
      }
      ctx.applySnapshotToUiState(snap, {updateJobId: true});
      if (snap.status === 'running' || snap.status === 'cancelling') {
        ctx.markRunning();
        const snapCommitSeq =
          typeof snap.commitSeq === 'number' ? snap.commitSeq : 0;
        const snapCompleted = snap.completedBooks || 0;
        const shouldSyncByCommitSeq =
          snapCommitSeq > 0 && snapCommitSeq > ctx.getLastSyncedCommitSeq();
        const shouldSyncByCompletedCount =
          snapCompleted > ctx.getLastPatchedCompletedCount();
        if (shouldSyncByCommitSeq || shouldSyncByCompletedCount) {
          ctx.setLastPatchedCompletedCount(
            Math.max(ctx.getLastPatchedCompletedCount(), snapCompleted),
          );
          ctx.pullSyncChangesDelta(targetLibId, {
            targetCommitSeq: snapCommitSeq || undefined,
          });
        }
      } else if (
        snap.status === 'completed' ||
        snap.status === 'cancelled' ||
        snap.status === 'failed'
      ) {
        ctx.settleTerminalJob(targetLibId, snap.status, {
          jobId: snap.jobId || expectedJobId || `${targetLibId}:done`,
          enrichmentType: snap.enrichmentType ?? canonicalType,
          completedCount: snap.completedBooks || 0,
          totalCount: snap.totalBooks || 0,
          commitSeq: snap.commitSeq,
          lastError: snap.lastError,
        });
        return true;
      }
    } catch {
      // Ignore malformed SSE payload
    }
    return false;
  }

  if (frame.event === 'book:progress') {
    try {
      const data = parseSseJson<SseBookProgressPayload>(frame.data);
      if (!data) {
        return false;
      }
      if (expectedJobId && data.jobId && data.jobId !== expectedJobId) {
        return false;
      }
      if (data.book?.bookId) {
        ctx.setPerBookStateEntry(data.book);
      }
      if (typeof data.totalBooks === 'number') {
        ctx.setProgress({
          completed: data.completedBooks || 0,
          failed: (data.failedBooks || 0) + (data.skippedBooks || 0),
          total: data.totalBooks,
        });
      }
    } catch {
      // Ignore malformed SSE payload
    }
    return false;
  }

  if (frame.event === 'provider:telemetry') {
    try {
      const data = parseSseJson<SseProviderTelemetryPayload>(frame.data);
      if (data?.telemetry) {
        ctx.setProviderTelemetry(data.telemetry);
        ctx.setInFlightCount(data.telemetry.totalInFlight || 0);
      }
    } catch {
      // Ignore malformed SSE payload
    }
    return false;
  }

  if (frame.event === 'batch:committed') {
    try {
      const data = parseSseJson<SseBatchCommittedPayload>(frame.data);
      if (!data) {
        return false;
      }
      if (expectedJobId && data.jobId && data.jobId !== expectedJobId) {
        return false;
      }
      if (data.activeWave) {
        ctx.setActiveWave(data.activeWave);
      }
      if (typeof data.totalBooks === 'number' && data.totalBooks > 0) {
        ctx.setProgress(prev => ({
          completed:
            typeof data.completedBooks === 'number'
              ? data.completedBooks
              : prev.completed,
          failed:
            typeof data.failedBooks === 'number' ||
            typeof data.skippedBooks === 'number'
              ? (data.failedBooks || 0) + (data.skippedBooks || 0)
              : prev.failed,
          total: data.totalBooks || prev.total,
        }));
      }
      if (typeof data.completedBooks === 'number') {
        ctx.setLastPatchedCompletedCount(
          Math.max(ctx.getLastPatchedCompletedCount(), data.completedBooks),
        );
      }
      const results = Array.isArray(data.results) ? data.results : [];
      const hasRichResultFields = results.some(r => Object.keys(r).length > 1);
      if (hasRichResultFields) {
        applyBookPatchesToCaches(targetLibId, results, ctx.utils);
      }
      const commitSeq = typeof data.commitSeq === 'number' ? data.commitSeq : 0;
      if (commitSeq > ctx.getLastSyncedCommitSeq() || !hasRichResultFields) {
        ctx.pullSyncChangesDelta(targetLibId, {
          targetCommitSeq: commitSeq || undefined,
        });
      }
    } catch {
      // Ignore malformed SSE payload
    }
    return false;
  }

  if (frame.event === 'job:completed') {
    let terminalStatus: EnrichmentTerminalStatus = 'completed';
    let completedJobId = expectedJobId || `${targetLibId}:done`;
    let completedType: CanonicalEnrichmentType = canonicalType;
    let completedBooksCount = 0;
    let totalBooksCount = 0;
    let commitSeq: number | undefined;
    let lastError: string | undefined;
    try {
      const snap = parseSseJson<SseJobSnapshotPayload>(frame.data);
      if (snap) {
        if (expectedJobId && snap.jobId && snap.jobId !== expectedJobId) {
          return false;
        }
        if (
          snap.status === 'completed' ||
          snap.status === 'cancelled' ||
          snap.status === 'failed'
        ) {
          terminalStatus = snap.status;
        }
        if (snap.jobId) {
          completedJobId = snap.jobId;
        }
        if (snap.enrichmentType) {
          completedType = snap.enrichmentType;
        }
        commitSeq = snap.commitSeq;
        lastError = snap.lastError;
        if (snap.perBookStates) {
          ctx.setPerBookStatesMap(snap.perBookStates);
        }
        if (snap.providerTelemetry) {
          ctx.setProviderTelemetry(snap.providerTelemetry);
        }
        if (typeof snap.totalBooks === 'number') {
          completedBooksCount = snap.completedBooks || 0;
          totalBooksCount = snap.totalBooks;
          ctx.setProgress({
            completed: completedBooksCount,
            failed: (snap.failedBooks || 0) + (snap.skippedBooks || 0),
            total: totalBooksCount,
          });
        }
      }
    } catch {
      // Ignore parse error
    }
    ctx.settleTerminalJob(targetLibId, terminalStatus, {
      jobId: completedJobId,
      enrichmentType: completedType,
      completedCount: completedBooksCount,
      totalCount: totalBooksCount,
      commitSeq,
      lastError,
    });
    return true;
  }

  return false;
}
