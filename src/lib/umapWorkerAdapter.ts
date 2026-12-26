import type {MutableRefObject} from 'react';
import type {
  Point2D,
  SemanticNeighborIndex,
  SoftClusterMembership,
} from './clustering';
import {emitDiagnosticsEvent, isDiagnosticsSinkActive} from './diagnosticsSink';

export interface UmapWorkerTopologyResponse {
  reduced?: number[][];
  labels?: number[];
  relaxedCoords?: Point2D[];
  neighborIndexLists?: SemanticNeighborIndex[][];
  softMemberships?: SoftClusterMembership[];
  error?: string;
}

/**
 * Choke Point #4 Web Worker adapter for Constellation geometry-only relaxation.
 */
export async function runUmapWorkerGeometryOnly(params: {
  rawCoords: Point2D[];
  clusterIds: number[];
  embeddings: Array<number[] | undefined>;
  activeWorkerRef: MutableRefObject<Worker | null>;
}): Promise<UmapWorkerTopologyResponse | null> {
  if (typeof Worker === 'undefined') {
    return null;
  }

  const {rawCoords, clusterIds, embeddings, activeWorkerRef} = params;
  const workerStart = performance.now();

  return new Promise<UmapWorkerTopologyResponse>((resolve, reject) => {
    const worker = new Worker(
      new URL('../workers/umap.worker.ts', import.meta.url),
      {type: 'module'},
    );
    activeWorkerRef.current = worker;
    worker.onmessage = (e: MessageEvent<UmapWorkerTopologyResponse>) => {
      worker.terminate();
      activeWorkerRef.current = null;
      if (isDiagnosticsSinkActive()) {
        emitDiagnosticsEvent({
          type: 'worker:span',
          workerName: 'umap',
          itemCount: rawCoords.length,
          startTimeMs: workerStart,
          durationMs: Math.round(performance.now() - workerStart),
          status: e.data.error ? 'error' : 'ok',
        });
      }
      if (e.data.error) {
        reject(new Error(e.data.error));
      } else {
        resolve(e.data);
      }
    };
    worker.onerror = err => {
      worker.terminate();
      activeWorkerRef.current = null;
      if (isDiagnosticsSinkActive()) {
        emitDiagnosticsEvent({
          type: 'worker:span',
          workerName: 'umap',
          itemCount: rawCoords.length,
          startTimeMs: workerStart,
          durationMs: Math.round(performance.now() - workerStart),
          status: 'error',
        });
      }
      reject(new Error(err.message || 'UMAP geometry worker failed'));
    };
    worker.postMessage({
      mode: 'geometryOnly',
      rawCoords,
      clusterIds,
      embeddings,
    });
  });
}

/**
 * Choke Point #4 Web Worker adapter for full Constellation UMAP dimensionality
 * reduction, with zero-overhead `worker:span` diagnostics and main-thread fallback.
 */
export async function runUmapWorkerFullTopology(params: {
  embeddingData: number[][];
  nNeighbors: number;
  umapSeed: number;
  activeWorkerRef: MutableRefObject<Worker | null>;
}): Promise<UmapWorkerTopologyResponse> {
  const {embeddingData, nNeighbors, umapSeed, activeWorkerRef} = params;

  const runMainThreadFallback =
    async (): Promise<UmapWorkerTopologyResponse> => {
      const {UMAP} = await import('umap-js');
      const umap = new UMAP({
        nNeighbors,
        minDist: 0.62,
        spread: 1.75,
        nComponents: 2,
        nEpochs: 420,
      });
      return {reduced: umap.fit(embeddingData)};
    };

  if (typeof Worker === 'undefined') {
    return runMainThreadFallback();
  }

  return new Promise<UmapWorkerTopologyResponse>((resolve, reject) => {
    try {
      const workerStart = performance.now();
      const worker = new Worker(
        new URL('../workers/umap.worker.ts', import.meta.url),
        {type: 'module'},
      );
      activeWorkerRef.current = worker;
      worker.onmessage = (e: MessageEvent<UmapWorkerTopologyResponse>) => {
        worker.terminate();
        activeWorkerRef.current = null;
        const durationMs = Math.round(performance.now() - workerStart);
        if (isDiagnosticsSinkActive()) {
          emitDiagnosticsEvent({
            type: 'worker:span',
            workerName: 'umap',
            itemCount: embeddingData.length,
            startTimeMs: workerStart,
            durationMs,
            status: e.data.error ? 'error' : 'ok',
          });
        }
        if (e.data.error) {
          reject(new Error(e.data.error));
        } else if (e.data.reduced) {
          resolve(e.data);
        } else {
          reject(new Error('Invalid response from UMAP worker'));
        }
      };
      worker.onerror = err => {
        worker.terminate();
        activeWorkerRef.current = null;
        if (isDiagnosticsSinkActive()) {
          emitDiagnosticsEvent({
            type: 'worker:span',
            workerName: 'umap',
            itemCount: embeddingData.length,
            startTimeMs: workerStart,
            durationMs: Math.round(performance.now() - workerStart),
            status: 'error',
          });
        }
        reject(new Error(err.message || 'UMAP Web Worker error'));
      };
      worker.postMessage({
        mode: 'full',
        embeddings: embeddingData,
        nNeighbors,
        seed: umapSeed,
      });
    } catch {
      runMainThreadFallback().then(resolve).catch(reject);
    }
  });
}
