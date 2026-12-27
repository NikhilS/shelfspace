// @vitest-environment node
import {describe, expect, it} from 'vitest';
import {
  buildStageStepperItems,
  computeEnrichmentProgressMetrics,
  computeSmoothedEtaSeconds,
  formatBackpressureNotice,
  formatEtaShort,
  formatStageKindsHeadline,
} from './enrichmentProgress';

describe('Suite 6a — Pure Deterministic DAG Progress, Stage Stepper, EWMA ETA & Backpressure Math', () => {
  it('computes monotonic 0..100% task progress, indeterminate startup state, and neutral checked vs updated vs failed counts', () => {
    const startup = computeEnrichmentProgressMetrics({
      status: 'running',
      totalBooks: 20,
      taskCounters: {
        totalTasks: 60,
        settledTasks: 0,
        enrichedTasks: 0,
        notApplicableTasks: 0,
        unresolvedTasks: 0,
        failedTasks: 0,
      },
    });
    expect(startup.isIndeterminate).toBe(true);
    expect(startup.percent).toBe(0);

    const midRun = computeEnrichmentProgressMetrics({
      status: 'running',
      totalBooks: 20,
      completedBooks: 8,
      checkedBooks: 3,
      failedBooks: 1,
      settledBooks: 12,
      taskCounters: {
        totalTasks: 60,
        settledTasks: 30,
        enrichedTasks: 22,
        notApplicableTasks: 5,
        unresolvedTasks: 2,
        failedTasks: 1,
      },
    });
    expect(midRun.isIndeterminate).toBe(false);
    expect(midRun.percent).toBe(50);
    expect(midRun.neutralTasks).toBe(7);
    expect(midRun.updatedBooks).toBe(8);
    expect(midRun.checkedBooks).toBe(3);
    expect(midRun.failedBooks).toBe(1);

    const completed = computeEnrichmentProgressMetrics({
      status: 'completed',
      totalBooks: 20,
      completedBooks: 16,
      checkedBooks: 4,
      failedBooks: 0,
      taskCounters: {
        totalTasks: 60,
        settledTasks: 58,
        enrichedTasks: 48,
        notApplicableTasks: 10,
        unresolvedTasks: 0,
        failedTasks: 0,
      },
    });
    expect(completed.percent).toBe(100);
    expect(completed.fraction).toBe(1);
    expect(completed.isIndeterminate).toBe(false);
  });

  it('builds ordered DAG stage stepper items and concise editorial stage headlines', () => {
    expect(formatStageKindsHeadline([])).toBe('Book Details');
    expect(formatStageKindsHeadline(['geo'])).toBe('Settings & Places');
    expect(formatStageKindsHeadline(['synopsis', 'coverImage'])).toBe(
      'Summaries & Covers',
    );
    expect(
      formatStageKindsHeadline(['synopsis', 'coverImage', 'authorBio']),
    ).toBe('Summaries, Covers & Author Bios');

    const items = buildStageStepperItems([
      {
        stageIndex: 2,
        kinds: ['embedding'],
        status: 'pending',
        totalTasks: 10,
        settledTasks: 0,
        enrichedTasks: 0,
      },
      {
        stageIndex: 0,
        kinds: ['synopsis', 'coverImage', 'authorBio'],
        status: 'completed',
        totalTasks: 30,
        settledTasks: 30,
        enrichedTasks: 28,
      },
      {
        stageIndex: 1,
        kinds: ['series', 'genre', 'temporal', 'geo'],
        status: 'running',
        totalTasks: 40,
        settledTasks: 20,
        enrichedTasks: 18,
      },
    ]);

    expect(items.map(s => s.stageIndex)).toEqual([0, 1, 2]);
    expect(items[0]?.percent).toBe(100);
    expect(items[1]?.percent).toBe(50);
    expect(items[1]?.stageNumber).toBe(2);
    expect(items[1]?.totalStages).toBe(3);
    expect(items[2]?.percent).toBe(0);
  });

  it('smooths remaining ETA via EWMA and honors upstream throttler cooldown floors', () => {
    // Returns null until >= 2 tasks have settled
    expect(
      computeSmoothedEtaSeconds({
        startedAtMs: 1_000,
        nowMs: 3_000,
        settledTasks: 1,
        totalTasks: 20,
      }),
    ).toBeNull();

    // 10 of 20 tasks done in 10s -> ~10s raw
    const firstEstimate = computeSmoothedEtaSeconds({
      startedAtMs: 0,
      nowMs: 10_000,
      settledTasks: 10,
      totalTasks: 20,
    });
    expect(firstEstimate).toBe(10);

    // EWMA smoothing dampens sudden spike (prev=10s, raw=30s -> round(10*0.65 + 30*0.35) = 17s)
    const smoothed = computeSmoothedEtaSeconds({
      startedAtMs: 0,
      nowMs: 30_000,
      settledTasks: 15,
      totalTasks: 30,
      previousEtaSeconds: firstEstimate,
    });
    expect(smoothed).toBe(17);

    // Explicit 25s HTTP 429 cooldown wait acts as lower bound on raw remaining ms
    const withCooldownFloor = computeSmoothedEtaSeconds({
      startedAtMs: 0,
      nowMs: 2_000,
      settledTasks: 18,
      totalTasks: 20,
      maxBackpressureWaitMs: 25_000,
    });
    expect(withCooldownFloor).toBe(25);

    expect(formatEtaShort(null)).toBeNull();
    expect(formatEtaShort(14)).toBe('~14s left');
    expect(formatEtaShort(85)).toBe('~1m 25s left');
    expect(formatEtaShort(720)).toBe('~12m left');
  });

  it('prioritizes HTTP 429 cooldown notices over normal pacing and suppresses sub-second waits', () => {
    expect(
      formatBackpressureNotice([
        {
          providerKind: 'synopsis',
          state: 'paced',
          estimatedWaitMs: 400,
          cooldownRemainingMs: 0,
          upstreamName: 'Google Books',
        },
      ]),
    ).toBeNull();

    const paced = formatBackpressureNotice([
      {
        providerKind: 'authorBio',
        state: 'paced',
        estimatedWaitMs: 3_400,
        cooldownRemainingMs: 0,
        upstreamName: 'Wikipedia',
      },
    ]);
    expect(paced).toEqual({
      severity: 'paced',
      waitSeconds: 4,
      headline:
        'Fetching steadily from Wikipedia (~4s) so nothing gets skipped',
    });

    const cooldown = formatBackpressureNotice([
      {
        providerKind: 'authorBio',
        state: 'paced',
        estimatedWaitMs: 3_400,
        cooldownRemainingMs: 0,
        upstreamName: 'Wikipedia',
      },
      {
        providerKind: 'synopsis',
        state: 'cooldown',
        estimatedWaitMs: 14_200,
        cooldownRemainingMs: 14_200,
        upstreamName: 'Google Books',
      },
    ]);
    expect(cooldown).toEqual({
      severity: 'cooldown',
      waitSeconds: 15,
      headline:
        'Google Books is catching up — pausing 15s, then continuing automatically',
    });
  });
});
