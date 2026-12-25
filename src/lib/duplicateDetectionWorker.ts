import type {Book} from '../types';
import {emitDiagnosticsEvent, isDiagnosticsSinkActive} from './diagnosticsSink';
import {
  detectDuplicatesWithConfidence,
  type DuplicateGroupMetadata,
} from './duplicateDetection';

export interface DuplicateDetectionWorkerCallbacks {
  onResult: (groups: DuplicateGroupMetadata[]) => void;
}

export interface DuplicateDetectionWorkerHandle {
  cancel: () => void;
}

/**
 * Choke Point #4 Web Worker adapter for duplicate detection.
 * Runs `duplicateDetection.worker.ts` off the main thread with zero-overhead
 * `worker:span` diagnostics instrumentation and falls back cleanly when
 * `Worker` is unavailable.
 */
export function runDuplicateDetectionWorker(
  books: Book[],
  callbacks: DuplicateDetectionWorkerCallbacks,
): DuplicateDetectionWorkerHandle {
  let cancelled = false;
  let worker: Worker | null = null;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

  const runAsyncFallback = () => {
    fallbackTimer = setTimeout(() => {
      fallbackTimer = null;
      if (cancelled) {
        return;
      }
      const computed = detectDuplicatesWithConfidence(books);
      if (!cancelled) {
        callbacks.onResult(computed);
      }
    }, 0);
  };

  if (typeof Worker !== 'undefined') {
    try {
      const workerStart = performance.now();
      const activeWorker = new Worker(
        new URL('../workers/duplicateDetection.worker.ts', import.meta.url),
        {type: 'module'},
      );
      worker = activeWorker;

      activeWorker.onmessage = (
        e: MessageEvent<{groups: DuplicateGroupMetadata[]; error?: string}>,
      ) => {
        if (isDiagnosticsSinkActive()) {
          emitDiagnosticsEvent({
            type: 'worker:span',
            workerName: 'duplicate-detection',
            itemCount: books.length,
            startTimeMs: workerStart,
            durationMs: Math.round(performance.now() - workerStart),
            status: cancelled ? 'aborted' : e.data.error ? 'error' : 'ok',
          });
        }
        if (!cancelled) {
          if (!e.data.error && Array.isArray(e.data.groups)) {
            callbacks.onResult(e.data.groups);
          } else {
            callbacks.onResult(detectDuplicatesWithConfidence(books));
          }
        }
        activeWorker.terminate();
        if (worker === activeWorker) {
          worker = null;
        }
      };

      activeWorker.onerror = () => {
        if (isDiagnosticsSinkActive()) {
          emitDiagnosticsEvent({
            type: 'worker:span',
            workerName: 'duplicate-detection',
            itemCount: books.length,
            startTimeMs: workerStart,
            durationMs: Math.round(performance.now() - workerStart),
            status: 'error',
          });
        }
        activeWorker.terminate();
        if (worker === activeWorker) {
          worker = null;
        }
        if (!cancelled) {
          runAsyncFallback();
        }
      };

      activeWorker.postMessage({books});
    } catch {
      runAsyncFallback();
    }
  } else {
    runAsyncFallback();
  }

  return {
    cancel: () => {
      cancelled = true;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      worker?.terminate();
      worker = null;
    },
  };
}
