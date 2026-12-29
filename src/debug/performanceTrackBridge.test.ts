import {describe, it, expect, vi, afterEach} from 'vitest';
import {createPerformanceTrackBridge} from './performanceTrackBridge';

describe('createPerformanceTrackBridge DevTools custom track suite', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('emits DevTools track-entry measures, caps buffer at 400 entries, and clears all on dispose()', () => {
    const measureSpy = vi
      .spyOn(performance, 'measure')
      .mockImplementation(() => ({}) as PerformanceMeasure);
    const clearSpy = vi
      .spyOn(performance, 'clearMeasures')
      .mockImplementation(() => {});

    const bridge = createPerformanceTrackBridge();

    for (let i = 0; i < 405; i++) {
      bridge.handleEvent({
        type: 'trpc:span',
        path: `books.list.${i}`,
        opType: 'query',
        lane: 'fast',
        startTimeMs: 10,
        durationMs: 12,
        status: 'ok',
      });
    }

    expect(measureSpy).toHaveBeenCalledTimes(405);
    expect(bridge.getRecordedMeasureCount()).toBe(400);
    // 5 oldest entries evicted once 400 cap was reached
    expect(clearSpy).toHaveBeenCalledTimes(5);

    const firstCallOptions = measureSpy.mock.calls[0]?.[1] as {
      detail?: {devtools?: {trackGroup?: string; track?: string}};
    };
    expect(firstCallOptions?.detail?.devtools?.trackGroup).toBe(
      'book(ish) Diagnostics',
    );
    expect(firstCallOptions?.detail?.devtools?.track).toBe('tRPC Procedures');

    bridge.dispose();
    expect(bridge.getRecordedMeasureCount()).toBe(0);
    expect(clearSpy).toHaveBeenCalledTimes(405);
  });
});
