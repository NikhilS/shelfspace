import type {DiagnosticsEvent} from '../lib/diagnosticsSink';

const TRACK_GROUP = 'book(ish) Diagnostics';
const MAX_RECORDED_MEASURES = 400;

interface DevToolsTrackDetail {
  devtools: {
    dataType: 'track-entry';
    track: string;
    trackGroup: string;
    color?:
      | 'primary'
      | 'primary-light'
      | 'primary-dark'
      | 'secondary'
      | 'tertiary'
      | 'tertiary-dark'
      | 'error';
    properties?: Array<[string, string]>;
    tooltipText?: string;
  };
}

export interface PerformanceTrackBridge {
  handleEvent: (event: DiagnosticsEvent) => void;
  getRecordedMeasureCount: () => number;
  dispose: () => void;
}

/**
 * Bridges `DiagnosticsEvent` spans into Chrome DevTools' native Performance panel
 * using the Performance Extensibility API (`detail.devtools` custom tracks).
 * Caps retained `PerformanceMeasure` entries at 400 to prevent memory growth.
 */
export function createPerformanceTrackBridge(): PerformanceTrackBridge {
  const recordedMeasureNames: string[] = [];
  let sequence = 0;

  const emitMeasure = (params: {
    label: string;
    startMs: number;
    durationMs: number;
    track: string;
    color: DevToolsTrackDetail['devtools']['color'];
    properties?: Array<[string, string]>;
  }) => {
    if (
      typeof performance === 'undefined' ||
      typeof performance.measure !== 'function'
    ) {
      return;
    }

    const start = Math.max(0, params.startMs);
    const end = Math.max(start + 0.1, start + Math.max(0, params.durationMs));
    const uniqueName = `bookish:${++sequence}:${params.label}`;
    const detail: DevToolsTrackDetail = {
      devtools: {
        dataType: 'track-entry',
        track: params.track,
        trackGroup: TRACK_GROUP,
        color: params.color,
        properties: params.properties,
        tooltipText: params.label,
      },
    };

    try {
      performance.measure(uniqueName, {
        start,
        end,
        detail,
      });
      recordedMeasureNames.push(uniqueName);

      if (
        recordedMeasureNames.length > MAX_RECORDED_MEASURES &&
        typeof performance.clearMeasures === 'function'
      ) {
        const evicted = recordedMeasureNames.shift();
        if (evicted) {
          performance.clearMeasures(evicted);
        }
      }
    } catch {
      // Older browsers or synthetic test timers may reject out-of-range timestamps
    }
  };

  const handleEvent = (event: DiagnosticsEvent): void => {
    switch (event.type) {
      case 'trpc:span': {
        emitMeasure({
          label: `${event.path} (${event.lane})`,
          startMs: event.startTimeMs,
          durationMs: event.durationMs,
          track: 'tRPC Procedures',
          color: event.status === 'error' ? 'error' : 'primary',
          properties: [
            ['Procedure', event.path],
            ['Operation', event.opType],
            ['Lane', event.lane],
            ['Status', event.status],
          ],
        });
        break;
      }

      case 'http:server-timing': {
        let cursorMs = event.startTimeMs;
        for (const metric of event.metrics) {
          const spanDur = metric.durationMs > 0 ? metric.durationMs : 0.5;
          emitMeasure({
            label: metric.description
              ? `${metric.name}: ${metric.description}`
              : metric.name,
            startMs: metric.name === 'total' ? event.startTimeMs : cursorMs,
            durationMs: spanDur,
            track: 'Server-Timing',
            color: metric.name === 'gemini' ? 'tertiary' : 'secondary',
            properties: [
              ['Procedures', event.url],
              ['Metric', metric.name],
              ...(metric.description
                ? ([['Detail', metric.description]] as Array<[string, string]>)
                : []),
            ],
          });
          if (metric.name !== 'total') {
            cursorMs += spanDur;
          }
        }
        break;
      }

      case 'cache:shard-hydrate': {
        const endNow = performance.now();
        emitMeasure({
          label: `Hydrate (${event.phase}): ${event.shardCount} shards`,
          startMs: Math.max(0, endNow - event.durationMs),
          durationMs: event.durationMs,
          track: 'Local-First Cache & IDB',
          color: 'tertiary-dark',
          properties: [
            ['Phase', event.phase],
            ['Shards', String(event.shardCount)],
            ['Queries', String(event.queryCount)],
          ],
        });
        break;
      }

      case 'cache:shard-flush': {
        const endNow = performance.now();
        emitMeasure({
          label: `Flush IDB: ${event.shardCount} shards`,
          startMs: Math.max(0, endNow - event.durationMs),
          durationMs: event.durationMs,
          track: 'Local-First Cache & IDB',
          color: 'primary-light',
          properties: [['Shards', String(event.shardCount)]],
        });
        break;
      }

      case 'cache:error': {
        const now = performance.now();
        emitMeasure({
          label: `Cache Error (${event.scope}): ${event.key}`,
          startMs: now,
          durationMs: 1,
          track: 'Local-First Cache & IDB',
          color: 'error',
          properties: [
            ['Scope', event.scope],
            ['Key', event.key],
            ['Error', event.message],
          ],
        });
        break;
      }

      case 'worker:span': {
        emitMeasure({
          label: `Worker ${event.workerName} (${event.itemCount} items)`,
          startMs: event.startTimeMs,
          durationMs: event.durationMs,
          track: 'Workers & SSE',
          color: event.status === 'error' ? 'error' : 'primary-dark',
          properties: [
            ['Worker', event.workerName],
            ['Items', String(event.itemCount)],
            ['Status', event.status],
          ],
        });
        break;
      }

      case 'sse:event': {
        const now = performance.now();
        emitMeasure({
          label: `SSE ${event.eventType}`,
          startMs: now,
          durationMs: 0.5,
          track: 'Workers & SSE',
          color: 'secondary',
          properties: [
            ['Library', event.libraryId],
            ['Event', event.eventType],
          ],
        });
        break;
      }

      case 'cache:access': {
        // Skip individual 0ms cache hits on the flamechart to keep tracks legible
        break;
      }

      default:
        break;
    }
  };

  const dispose = (): void => {
    if (
      typeof performance !== 'undefined' &&
      typeof performance.clearMeasures === 'function'
    ) {
      for (const name of recordedMeasureNames) {
        performance.clearMeasures(name);
      }
    }
    recordedMeasureNames.length = 0;
  };

  return {
    handleEvent,
    getRecordedMeasureCount: () => recordedMeasureNames.length,
    dispose,
  };
}
