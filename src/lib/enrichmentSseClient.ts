import {auth} from '../firebase';
import type {
  EnrichmentBookStage,
  EnrichmentTaskCounters,
  ProviderBackpressureSummary,
  StoredDagStageTelemetry,
} from '../schemas/enrichmentJob';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import type {Book, EnrichmentKind} from '../types';
import {emitDiagnosticsEvent, isDiagnosticsSinkActive} from './diagnosticsSink';
import {
  applySyncChangesDeltaDetailed,
  type ReadingStatusCacheUtils,
  reconcileLibraryHeroDelta,
} from './reading-status-cache';
import {type trpc, trpcVanilla} from './trpc';

const MAX_SYNC_CHANGES_PAGES = 20;

export type EnrichmentCacheUtils =
  ReadingStatusCacheUtils | ReturnType<typeof trpc.useUtils> | null;

export interface SseBookTelemetryEntry {
  bookId: string;
  stage: EnrichmentBookStage;
  locked?: boolean;
  activeKinds?: EnrichmentKind[];
  completedKinds?: EnrichmentKind[];
  winningProviders?: Record<string, string>;
  updatedFields?: string[];
  error?: string;
  updatedAt: number;
}

export interface SseProviderTelemetrySummary {
  activeProviders: string[];
  delayedProviders: string[];
  cooldownProviders: Array<{providerId: string; cooldownRemainingMs: number}>;
  exhaustedProviders: string[];
  totalInFlight: number;
  maxGlobalConcurrent: number;
}

export interface SseJobSnapshotPayload {
  jobId: string;
  libraryId: string;
  status:
    'idle' | 'running' | 'cancelling' | 'completed' | 'cancelled' | 'failed';
  enrichmentTypes: EnrichmentKind[];
  totalBooks: number;
  completedBooks: number;
  checkedBooks?: number;
  failedBooks: number;
  settledBooks?: number;
  taskCounters?: EnrichmentTaskCounters;
  dagStages?: StoredDagStageTelemetry[];
  lockedBookIds?: string[];
  skippedLockedBookIds?: string[];
  backpressure?: ProviderBackpressureSummary[];
  overwrite?: boolean;
  cancelRequested?: boolean;
  commitSeq?: number;
  stageIndex?: number;
  lastError?: string;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  perBookStates?: Record<string, SseBookTelemetryEntry>;
  providerTelemetry?: SseProviderTelemetrySummary;
}

export interface SseBatchCommittedPayload {
  jobId: string;
  libraryId: string;
  kind: EnrichmentKind;
  stageIndex: number;
  commitSeq: number;
  previewPatches?: Array<Record<string, unknown>>;
  releasedBookIds?: string[];
  bookUpdates?: SseBookTelemetryEntry[];
  totalBooks: number;
  completedBooks: number;
  checkedBooks?: number;
  failedBooks: number;
  settledBooks?: number;
  taskCounters?: EnrichmentTaskCounters;
  dagStages?: StoredDagStageTelemetry[];
  backpressure?: ProviderBackpressureSummary[];
}

export interface SseJobTelemetryPayload {
  jobId: string;
  libraryId: string;
  backpressure?: ProviderBackpressureSummary[];
  providerTelemetry?: SseProviderTelemetrySummary;
}

export interface ParsedSseFrame {
  event: string;
  data: string;
}

export function parseSseJson<Payload>(raw: unknown): Payload | null {
  if (typeof raw !== 'string') {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Payload;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Parses Server-Sent Event frames from an incremental text buffer, returning
 * complete frames and any trailing incomplete remainder.
 */
export function consumeSseFrames(buffer: string): {
  frames: ParsedSseFrame[];
  remainder: string;
} {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';
  const frames: ParsedSseFrame[] = [];

  for (const block of blocks) {
    const trimmedBlock = block.trim();
    if (!trimmedBlock) {
      continue;
    }
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) {
        continue;
      }
      if (line.startsWith('event:')) {
        eventName = line.slice('event:'.length).trim() || 'message';
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trimStart());
      }
    }
    if (dataLines.length > 0) {
      frames.push({
        event: eventName,
        data: dataLines.join('\n'),
      });
    }
  }

  return {frames, remainder};
}

function mergePartialBookPatchPreservingMaps<T extends Partial<Book>>(
  existing: T,
  patch: Partial<Book>,
): T {
  const existingRecord = existing as Partial<Book>;
  const mergedEnrichmentStatus =
    existingRecord.enrichmentStatus || patch.enrichmentStatus
      ? {
          ...(existingRecord.enrichmentStatus || {}),
          ...(patch.enrichmentStatus || {}),
        }
      : undefined;
  const mergedDetailsMeta =
    existingRecord.bookDetailsMetadata || patch.bookDetailsMetadata
      ? {
          ...(existingRecord.bookDetailsMetadata || {}),
          ...(patch.bookDetailsMetadata || {}),
        }
      : undefined;
  return {
    ...existing,
    ...patch,
    ...(mergedEnrichmentStatus
      ? {enrichmentStatus: mergedEnrichmentStatus}
      : {}),
    ...(mergedDetailsMeta ? {bookDetailsMetadata: mergedDetailsMeta} : {}),
  };
}

export function applyBookPatchesToCaches(
  targetLibId: string,
  patches: ReadonlyArray<Record<string, unknown>>,
  utils: EnrichmentCacheUtils,
): boolean {
  const validPatches = patches.filter(
    (p): p is Record<string, unknown> & {id: string} =>
      typeof p.id === 'string' && p.id.length > 0 && Object.keys(p).length > 1,
  );
  if (validPatches.length === 0) {
    return false;
  }

  const entityStore = useEntityCacheStore.getState();
  const mergedForStore: Book[] = [];
  for (const patch of validPatches) {
    const existing = entityStore.booksByKey[`${targetLibId}:${patch.id}`];
    if (existing) {
      mergedForStore.push({
        ...mergePartialBookPatchPreservingMaps(
          existing,
          patch as Partial<Book>,
        ),
        libraryId: targetLibId,
      });
    }
  }
  if (mergedForStore.length > 0) {
    entityStore.upsertBooksDelta(targetLibId, mergedForStore);
  }

  const fullUtils = utils as ReturnType<typeof trpc.useUtils> | null;
  if (fullUtils?.book?.list?.setData) {
    const patchesById = new Map(validPatches.map(r => [r.id, r]));
    fullUtils.book.list.setData({libraryId: targetLibId}, old => {
      if (!old || !Array.isArray(old.books)) {
        return old;
      }
      return {
        ...old,
        books: old.books.map(b => {
          const patch = patchesById.get(b.id);
          return patch
            ? mergePartialBookPatchPreservingMaps(b, patch as Partial<Book>)
            : b;
        }),
      };
    });

    if (fullUtils.book.get?.setData) {
      for (const patch of validPatches) {
        fullUtils.book.get.setData(
          {libraryId: targetLibId, bookId: patch.id},
          old =>
            old
              ? mergePartialBookPatchPreservingMaps(old, patch as Partial<Book>)
              : old,
        );
      }
    }
    return true;
  }

  return mergedForStore.length > 0;
}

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
  utils: EnrichmentCacheUtils;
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

  const fullUtils = utils as ReturnType<typeof trpc.useUtils> | null;
  const syncQuery = trpcVanilla.book?.syncChanges?.query;
  if (typeof syncQuery !== 'function') {
    if (fallbackInvalidateOnFailure) {
      await fullUtils?.book?.list?.invalidate?.({libraryId: targetLibId});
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
      void fullUtils?.book?.list?.invalidate?.({libraryId: targetLibId});
    }
    return {ok: false, highestCursorMs: lastDeltaSyncMs, reconciledHero: false};
  }
}

export async function openEnrichmentSseStream(params: {
  libraryId: string;
  forceRefreshToken: boolean;
  signal: AbortSignal;
  onConnected: () => void;
  onFrame: (frame: ParsedSseFrame) => boolean;
  getToken?: (forceRefresh: boolean) => Promise<string>;
  fetchFn?: typeof fetch;
}): Promise<{
  reachedTerminal: boolean;
  shouldRetry: boolean;
  statusCode?: number;
}> {
  const {
    libraryId,
    forceRefreshToken,
    signal,
    onConnected,
    onFrame,
    getToken,
    fetchFn = fetch,
  } = params;

  const token = getToken
    ? await getToken(forceRefreshToken)
    : (await (
        auth as {
          currentUser?: {
            getIdToken?: (forceRefresh?: boolean) => Promise<string>;
          };
        }
      )?.currentUser?.getIdToken?.(forceRefreshToken)) || '';

  if (!token || signal.aborted) {
    return {reachedTerminal: false, shouldRetry: false};
  }

  const url = `/api/enrichment/stream?libraryId=${encodeURIComponent(libraryId)}`;
  const response = await fetchFn(url, {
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
      statusCode: response.status,
    };
  }

  onConnected();
  if (isDiagnosticsSinkActive()) {
    emitDiagnosticsEvent({
      type: 'sse:event',
      stream: 'enrichment',
      libraryId,
      eventType: 'stream:connected',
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
      if (isDiagnosticsSinkActive()) {
        emitDiagnosticsEvent({
          type: 'sse:event',
          stream: 'enrichment',
          libraryId,
          eventType: frame.event,
          timestampMs: Date.now(),
        });
      }
      if (onFrame(frame)) {
        return {reachedTerminal: true, shouldRetry: false};
      }
    }
  }

  return {reachedTerminal: false, shouldRetry: !signal.aborted};
}
