import {describe, it, expect, beforeEach, vi} from 'vitest';
import {
  attachDiagnosticsSink,
  emitDiagnosticsEvent,
  getIdbDiagnosticsSnapshot,
  isDiagnosticsSinkActive,
  parseServerTimingHeader,
  recordIdbFlushCompleted,
  recordIdbHydrationState,
  recordPendingShardFlushCount,
  resetIdbDiagnosticsForTesting,
  subscribeIdbDiagnostics,
  type DiagnosticsEvent,
} from './diagnosticsSink';

describe('diagnosticsSink zero-overhead bus & Server-Timing parser', () => {
  beforeEach(() => {
    resetIdbDiagnosticsForTesting();
  });

  it('remains inactive by default and detaches cleanly on unsubscribe', () => {
    const received: DiagnosticsEvent[] = [];
    expect(isDiagnosticsSinkActive()).toBe(false);

    emitDiagnosticsEvent({
      type: 'cache:access',
      queryKey: '["books","list"]',
      result: 'hit',
      durationMs: 0,
    });
    expect(received).toHaveLength(0);

    const detach = attachDiagnosticsSink(event => {
      received.push(event);
    });
    expect(isDiagnosticsSinkActive()).toBe(true);

    emitDiagnosticsEvent({
      type: 'trpc:span',
      path: 'books.list',
      opType: 'query',
      lane: 'fast',
      startTimeMs: 10,
      durationMs: 24.5,
      status: 'ok',
    });
    expect(received).toHaveLength(1);

    detach();
    expect(isDiagnosticsSinkActive()).toBe(false);

    emitDiagnosticsEvent({
      type: 'cache:access',
      queryKey: '["books","get"]',
      result: 'miss',
      durationMs: 12,
    });
    expect(received).toHaveLength(1);
  });

  it('swallows observer exceptions so production flows never crash', () => {
    attachDiagnosticsSink(() => {
      throw new Error('Observer failure');
    });

    expect(() =>
      emitDiagnosticsEvent({
        type: 'worker:span',
        workerName: 'umap',
        itemCount: 40,
        startTimeMs: 5,
        durationMs: 18,
        status: 'ok',
      }),
    ).not.toThrow();
  });

  it('tracks two-phase IDB hydration and pending flush counts accurately', () => {
    const listener = vi.fn<() => void>();
    const unsubscribe = subscribeIdbDiagnostics(listener);

    recordIdbHydrationState({
      uid: 'user_1',
      phase: 'priority-hydrated',
      shardCountDelta: 2,
      queryCountDelta: 5,
      durationMs: 14.2,
      resetCounts: true,
    });
    recordIdbHydrationState({
      uid: 'user_1',
      phase: 'fully-hydrated',
      shardCountDelta: 3,
      queryCountDelta: 9,
      durationMs: 31.8,
    });
    recordPendingShardFlushCount(2);
    recordIdbFlushCompleted(5);
    recordPendingShardFlushCount(0);

    const snap = getIdbDiagnosticsSnapshot();
    expect(snap.uid).toBe('user_1');
    expect(snap.phase).toBe('fully-hydrated');
    expect(snap.hydratedShardCount).toBe(5);
    expect(snap.hydratedQueryCount).toBe(14);
    expect(snap.priorityDurationMs).toBe(14);
    expect(snap.idleDurationMs).toBe(32);
    expect(snap.pendingFlushShardCount).toBe(0);
    expect(snap.lastFlushedAtMs).toBeTypeOf('number');
    expect(listener).toHaveBeenCalled();

    unsubscribe();
  });

  it('parses W3C Server-Timing headers including quoted descriptions', () => {
    const header =
      'auth;dur=2.4;desc="jwt+allowlist", fs_read;dur=11.8;desc="4 docs (StoredBookDoc:4)", total;dur=16.2;desc="books.list"';
    const metrics = parseServerTimingHeader(header);

    expect(metrics).toEqual([
      {name: 'auth', durationMs: 2.4, description: 'jwt+allowlist'},
      {
        name: 'fs_read',
        durationMs: 11.8,
        description: '4 docs (StoredBookDoc:4)',
      },
      {name: 'total', durationMs: 16.2, description: 'books.list'},
    ]);
    expect(parseServerTimingHeader('')).toEqual([]);
    expect(parseServerTimingHeader(null)).toEqual([]);
  });
});
