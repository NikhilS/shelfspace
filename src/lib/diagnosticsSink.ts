export interface ParsedServerTimingMetric {
  name: string;
  durationMs: number;
  description?: string;
}

export type DiagnosticsEvent =
  | {
      type: 'trpc:span';
      path: string;
      opType: 'query' | 'mutation' | 'subscription';
      lane: 'fast' | 'bulk' | 'slow' | 'vanilla';
      startTimeMs: number;
      durationMs: number;
      status: 'ok' | 'error';
    }
  | {
      type: 'http:server-timing';
      url: string;
      metrics: ParsedServerTimingMetric[];
      startTimeMs: number;
      durationMs: number;
    }
  | {
      type: 'cache:access';
      queryKey: string;
      result: 'hit' | 'miss' | 'stale-hit';
      durationMs: number;
    }
  | {
      type: 'cache:shard-hydrate';
      phase: 'priority' | 'idle';
      uid: string;
      shardCount: number;
      queryCount: number;
      durationMs: number;
    }
  | {
      type: 'cache:shard-flush';
      uid: string;
      shardCount: number;
      durationMs: number;
    }
  | {
      type: 'cache:error';
      scope: 'query' | 'mutation' | 'idb';
      key: string;
      message: string;
    }
  | {
      type: 'worker:span';
      workerName: 'umap' | 'duplicate-detection';
      itemCount: number;
      startTimeMs: number;
      durationMs: number;
      status: 'ok' | 'error' | 'aborted';
    }
  | {
      type: 'sse:event';
      stream: 'enrichment';
      libraryId: string;
      eventType: string;
      timestampMs: number;
    };

export type DiagnosticsObserver = (event: DiagnosticsEvent) => void;

export interface IdbDiagnosticsSnapshot {
  uid: string;
  phase: 'cold' | 'priority-hydrated' | 'fully-hydrated';
  hydratedShardCount: number;
  hydratedQueryCount: number;
  priorityDurationMs: number;
  idleDurationMs: number;
  pendingFlushShardCount: number;
  lastFlushedAtMs: number | null;
}

let activeSink: DiagnosticsObserver | null = null;

let idbSnapshot: IdbDiagnosticsSnapshot = {
  uid: 'anon',
  phase: 'cold',
  hydratedShardCount: 0,
  hydratedQueryCount: 0,
  priorityDurationMs: 0,
  idleDurationMs: 0,
  pendingFlushShardCount: 0,
  lastFlushedAtMs: null,
};

const idbListeners = new Set<() => void>();

function notifyIdbListeners(): void {
  for (const listener of idbListeners) {
    try {
      listener();
    } catch {
      // Never allow an observer failure to impact persistence paths
    }
  }
}

export function isDiagnosticsSinkActive(): boolean {
  return activeSink !== null;
}

export function attachDiagnosticsSink(
  observer: DiagnosticsObserver,
): () => void {
  activeSink = observer;
  return () => {
    if (activeSink === observer) {
      activeSink = null;
    }
  };
}

export function emitDiagnosticsEvent(event: DiagnosticsEvent): void {
  if (!activeSink) {
    return;
  }
  try {
    activeSink(event);
  } catch {
    // Never let debug telemetry disrupt production execution
  }
}

export function recordIdbHydrationState(input: {
  uid: string;
  phase: 'cold' | 'priority-hydrated' | 'fully-hydrated';
  shardCountDelta?: number;
  queryCountDelta?: number;
  durationMs?: number;
  resetCounts?: boolean;
}): void {
  const reset = Boolean(input.resetCounts || input.uid !== idbSnapshot.uid);
  const baseShardCount = reset ? 0 : idbSnapshot.hydratedShardCount;
  const baseQueryCount = reset ? 0 : idbSnapshot.hydratedQueryCount;

  idbSnapshot = {
    ...idbSnapshot,
    uid: input.uid,
    phase: input.phase,
    hydratedShardCount: Math.max(
      0,
      baseShardCount + (input.shardCountDelta ?? 0),
    ),
    hydratedQueryCount: Math.max(
      0,
      baseQueryCount + (input.queryCountDelta ?? 0),
    ),
    priorityDurationMs:
      input.phase === 'priority-hydrated'
        ? Math.max(0, Math.round(input.durationMs ?? 0))
        : reset
          ? 0
          : idbSnapshot.priorityDurationMs,
    idleDurationMs:
      input.phase === 'fully-hydrated'
        ? Math.max(0, Math.round(input.durationMs ?? 0))
        : reset
          ? 0
          : idbSnapshot.idleDurationMs,
  };
  notifyIdbListeners();
}

export function recordPendingShardFlushCount(count: number): void {
  const normalized = Math.max(0, Math.floor(count));
  if (idbSnapshot.pendingFlushShardCount === normalized) {
    return;
  }
  idbSnapshot = {
    ...idbSnapshot,
    pendingFlushShardCount: normalized,
  };
  notifyIdbListeners();
}

export function recordIdbFlushCompleted(shardCount: number): void {
  idbSnapshot = {
    ...idbSnapshot,
    hydratedShardCount: Math.max(idbSnapshot.hydratedShardCount, shardCount),
    lastFlushedAtMs: Date.now(),
  };
  notifyIdbListeners();
}

export function getIdbDiagnosticsSnapshot(): IdbDiagnosticsSnapshot {
  return idbSnapshot;
}

export function subscribeIdbDiagnostics(listener: () => void): () => void {
  idbListeners.add(listener);
  return () => {
    idbListeners.delete(listener);
  };
}

export function resetIdbDiagnosticsForTesting(): void {
  activeSink = null;
  idbSnapshot = {
    uid: 'anon',
    phase: 'cold',
    hydratedShardCount: 0,
    hydratedQueryCount: 0,
    priorityDurationMs: 0,
    idleDurationMs: 0,
    pendingFlushShardCount: 0,
    lastFlushedAtMs: null,
  };
  idbListeners.clear();
}

function splitTopLevelCommas(raw: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"' && raw[i - 1] !== '\\') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (ch === ',' && !inQuotes) {
      if (current.trim().length > 0) {
        parts.push(current.trim());
      }
      current = '';
      continue;
    }
    current += ch;
  }

  if (current.trim().length > 0) {
    parts.push(current.trim());
  }
  return parts;
}

/**
 * Parses a W3C `Server-Timing` header into structured numeric metrics.
 * Handles quoted `desc="..."` parameters safely even when multiple procedures append headers.
 */
export function parseServerTimingHeader(
  rawHeader: string | null | undefined,
): ParsedServerTimingMetric[] {
  if (!rawHeader || rawHeader.trim().length === 0) {
    return [];
  }

  const entries = splitTopLevelCommas(rawHeader);
  const parsed: ParsedServerTimingMetric[] = [];

  for (const entry of entries) {
    const segments = entry.split(';').map(seg => seg.trim());
    const name = segments[0];
    if (!name) {
      continue;
    }

    let durationMs = 0;
    let description: string | undefined;

    for (let i = 1; i < segments.length; i++) {
      const seg = segments[i];
      const eqIdx = seg.indexOf('=');
      if (eqIdx <= 0) {
        continue;
      }
      const paramKey = seg.slice(0, eqIdx).trim().toLowerCase();
      let paramVal = seg.slice(eqIdx + 1).trim();
      if (
        paramVal.length >= 2 &&
        paramVal.startsWith('"') &&
        paramVal.endsWith('"')
      ) {
        paramVal = paramVal.slice(1, -1);
      }

      if (paramKey === 'dur') {
        const numeric = Number(paramVal);
        if (Number.isFinite(numeric) && numeric >= 0) {
          durationMs = numeric;
        }
      } else if (paramKey === 'desc' && paramVal.length > 0) {
        description = paramVal;
      }
    }

    parsed.push({
      name,
      durationMs,
      ...(description ? {description} : {}),
    });
  }

  return parsed;
}
