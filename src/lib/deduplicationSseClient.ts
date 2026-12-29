import {auth} from '../firebase';
import type {
  DedupeAiProgressEvent,
  DedupeBatchResolveProgressEvent,
  DedupeDeterministicReadyEvent,
  DedupeScanCompleteEvent,
  DedupeScanProgressEvent,
  ResolveDuplicateItem,
  StoredDeduplicationReportDoc,
} from '../schemas/deduplication';
import {emitDiagnosticsEvent, isDiagnosticsSinkActive} from './diagnosticsSink';
import {consumeSseFrames, parseSseJson} from './enrichmentSseClient';
import {trpcVanilla} from './trpc';

export interface StreamLibraryDuplicatesCallbacks {
  onStage?: (payload: DedupeScanProgressEvent) => void;
  onDeterministicReady?: (payload: DedupeDeterministicReadyEvent) => void;
  onAiProgress?: (payload: DedupeAiProgressEvent) => void;
  onComplete: (payload: DedupeScanCompleteEvent) => void;
  onError?: (error: Error) => void;
}

export interface BatchResolveStreamCompletePayload {
  resolvedCount: number;
  failedClusters: Array<{clusterId?: string; error: string}>;
  totalBooksUpdated: number;
  totalBiosPropagated: number;
  authorResolutions: Array<{
    canonicalAuthor: string;
    updatedBookIds: string[];
    propagatedAuthorBioCount: number;
    propagatedAuthorBio?: string;
  }>;
  bookResolutions: Array<{
    survivorBookId: string;
    deletedCount: number;
    deletedBookIds: string[];
    coalescedCoreFields: Record<string, unknown>;
    coalescedHeavyFields: Record<string, unknown>;
  }>;
  report: StoredDeduplicationReportDoc;
}

async function resolveBearerToken(): Promise<string | null> {
  try {
    if (auth.currentUser && typeof auth.currentUser.getIdToken === 'function') {
      return await auth.currentUser.getIdToken();
    }
  } catch {
    // Ignore in test environments
  }
  return null;
}

function recordDedupeSseEvent(libraryId: string, eventType: string): void {
  if (!isDiagnosticsSinkActive()) {
    return;
  }
  emitDiagnosticsEvent({
    type: 'sse:event',
    stream: 'deduplication',
    libraryId,
    eventType,
    timestampMs: Date.now(),
  });
}

/**
 * Connects to `GET /api/internal/libraries/:libraryId/duplicateClusters:stream` to receive live
 * progressive stage updates, `< 120ms` deterministic clusters, and Gemini AI
 * calibration ticks. Automatically falls back to `trpcVanilla.duplicateClusters.getReport.query`
 * when streaming `fetch` is unavailable (e.g. unit test mocks).
 */
export async function streamLibraryDuplicates(params: {
  libraryId: string;
  forceRefresh?: boolean;
  signal?: AbortSignal;
  callbacks: StreamLibraryDuplicatesCallbacks;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const {libraryId, forceRefresh = false, signal, callbacks} = params;
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const startedMs = Date.now();

  const runTrpcFallback = async () => {
    if (signal?.aborted) {
      return;
    }
    const report = await trpcVanilla.duplicateClusters.getReport.query({
      libraryId,
      ...(forceRefresh ? {forceRefresh: true} : {}),
    });
    if (signal?.aborted || !report) {
      return;
    }
    callbacks.onComplete({
      percent: 100,
      fromCache: !forceRefresh,
      durationMs: Math.max(1, Date.now() - startedMs),
      report,
    });
  };

  const token = await resolveBearerToken();
  if (typeof fetchFn !== 'function' || (!token && !params.fetchImpl)) {
    try {
      await runTrpcFallback();
    } catch (err) {
      if (!signal?.aborted) {
        callbacks.onError?.(
          err instanceof Error ? err : new Error(String(err)),
        );
      }
    }
    return;
  }

  try {
    const query = forceRefresh ? '?forceRefresh=true' : '';
    const response = await fetchFn(
      `/api/internal/libraries/${encodeURIComponent(libraryId)}/duplicateClusters:stream${query}`,
      {
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          ...(token ? {Authorization: `Bearer ${token}`} : {}),
        },
        signal,
      },
    );

    const contentType = response.headers.get('content-type') || '';
    if (
      !response.ok ||
      !response.body ||
      !contentType.includes('text/event-stream')
    ) {
      await runTrpcFallback();
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let completed = false;

    while (!signal?.aborted) {
      const {done, value} = await reader.read();
      if (done) {
        buffer += decoder.decode();
      } else if (value) {
        buffer += decoder.decode(value, {stream: true});
      }

      const consumed = consumeSseFrames(buffer);
      buffer = consumed.remainder;

      for (const frame of consumed.frames) {
        recordDedupeSseEvent(libraryId, frame.event);
        if (frame.event === 'scan:stage') {
          const payload = parseSseJson<DedupeScanProgressEvent>(frame.data);
          if (payload) {
            callbacks.onStage?.(payload);
          }
        } else if (frame.event === 'scan:deterministic_ready') {
          const payload = parseSseJson<DedupeDeterministicReadyEvent>(
            frame.data,
          );
          if (payload) {
            callbacks.onDeterministicReady?.(payload);
          }
        } else if (frame.event === 'scan:ai_progress') {
          const payload = parseSseJson<DedupeAiProgressEvent>(frame.data);
          if (payload) {
            callbacks.onAiProgress?.(payload);
          }
        } else if (frame.event === 'scan:complete') {
          const payload = parseSseJson<DedupeScanCompleteEvent>(frame.data);
          if (payload) {
            completed = true;
            callbacks.onComplete(payload);
          }
        } else if (frame.event === 'scan:error') {
          const payload = parseSseJson<{error?: string}>(frame.data);
          throw new Error(payload?.error || 'Failed to scan duplicates');
        }
      }

      if (done) {
        break;
      }
    }

    if (!completed && !signal?.aborted) {
      await runTrpcFallback();
    }
  } catch (err) {
    if (signal?.aborted || (err as Error)?.name === 'AbortError') {
      return;
    }
    try {
      await runTrpcFallback();
    } catch (fallbackErr) {
      if (!signal?.aborted) {
        callbacks.onError?.(
          fallbackErr instanceof Error
            ? fallbackErr
            : new Error(String(fallbackErr)),
        );
      }
    }
  }
}

/**
 * Streams per-cluster batch resolution progress over
 * `POST /api/internal/libraries/:libraryId/duplicateClusters:batchResolveStream`, falling back cleanly
 * to `trpcVanilla.duplicateClusters.resolve.mutate`.
 */
export async function streamBatchDuplicateResolution(params: {
  libraryId: string;
  items: ResolveDuplicateItem[];
  onProgress?: (payload: DedupeBatchResolveProgressEvent) => void;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<BatchResolveStreamCompletePayload> {
  const {libraryId, items, onProgress, signal} = params;
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const token = await resolveBearerToken();

  const runTrpcFallback =
    async (): Promise<BatchResolveStreamCompletePayload> => {
      return await trpcVanilla.duplicateClusters.resolve.mutate({
        libraryId,
        items,
      });
    };

  if (typeof fetchFn !== 'function' || (!token && !params.fetchImpl)) {
    return await runTrpcFallback();
  }

  const response = await fetchFn(
    `/api/internal/libraries/${encodeURIComponent(libraryId)}/duplicateClusters:batchResolveStream`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(token ? {Authorization: `Bearer ${token}`} : {}),
      },
      body: JSON.stringify({items}),
      signal,
    },
  );

  const contentType = response.headers.get('content-type') || '';
  if (
    !response.ok ||
    !response.body ||
    !contentType.includes('text/event-stream')
  ) {
    return await runTrpcFallback();
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalOutcome: BatchResolveStreamCompletePayload | null = null;

  while (!signal?.aborted) {
    const {done, value} = await reader.read();
    if (done) {
      buffer += decoder.decode();
    } else if (value) {
      buffer += decoder.decode(value, {stream: true});
    }

    const consumed = consumeSseFrames(buffer);
    buffer = consumed.remainder;

    for (const frame of consumed.frames) {
      recordDedupeSseEvent(libraryId, frame.event);
      if (frame.event === 'resolve:progress') {
        const payload = parseSseJson<DedupeBatchResolveProgressEvent>(
          frame.data,
        );
        if (payload) {
          onProgress?.(payload);
        }
      } else if (frame.event === 'resolve:complete') {
        const payload = parseSseJson<BatchResolveStreamCompletePayload>(
          frame.data,
        );
        if (payload) {
          finalOutcome = payload;
        }
      } else if (frame.event === 'resolve:error') {
        const payload = parseSseJson<{error?: string}>(frame.data);
        throw new Error(payload?.error || 'Batch duplicate merge failed');
      }
    }

    if (done) {
      break;
    }
  }

  if (finalOutcome) {
    return finalOutcome;
  }
  return await runTrpcFallback();
}
