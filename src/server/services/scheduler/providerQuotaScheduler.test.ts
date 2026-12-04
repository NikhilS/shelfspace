// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  ProviderQuotaScheduler,
  ProviderSkippedError,
  attachSchedulerTelemetryRecorder,
  type SchedulerTelemetryEvent,
} from './providerQuotaScheduler';

describe('ProviderQuotaScheduler', () => {
  const schedulers: ProviderQuotaScheduler[] = [];

  function createScheduler(
    overrides: Partial<
      ConstructorParameters<typeof ProviderQuotaScheduler>[0]
    > = {},
  ): ProviderQuotaScheduler {
    const s = new ProviderQuotaScheduler({
      providerId: 'test-provider',
      maxConcurrent: 1,
      minSpacingMs: 0,
      maxRequestsPerMinute: 600,
      burstCapacity: 20,
      defaultCooldownMs: 200,
      maxRetries: 2,
      ...overrides,
    });
    schedulers.push(s);
    return s;
  }

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    for (const s of schedulers.splice(0)) {
      s.stop();
    }
    vi.useRealTimers();
  });

  it('preempts BATCH lane with INTERACTIVE lane while honoring maxConcurrent cap', async () => {
    const scheduler = createScheduler({maxConcurrent: 1});
    const order: string[] = [];

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>(resolve => {
      releaseFirst = resolve;
    });

    const p1 = scheduler.schedule({priority: 'BATCH'}, async () => {
      order.push('first-batch');
      await firstGate;
      return 'one';
    });

    const pBatch = scheduler.schedule({priority: 'BATCH'}, async () => {
      order.push('second-batch');
      return 'two';
    });

    const pInteractive = scheduler.schedule(
      {priority: 'INTERACTIVE'},
      async () => {
        order.push('interactive-preempt');
        return 'three';
      },
    );

    // Wait a tick for p1 to become active
    await Promise.resolve();
    expect(scheduler.inspectCapacity('BATCH').activeCount).toBe(1);
    expect(scheduler.inspectCapacity('BATCH').interactiveQueueDepth).toBe(1);
    expect(scheduler.inspectCapacity('BATCH').batchQueueDepth).toBe(1);

    releaseFirst();
    const results = await Promise.all([p1, pBatch, pInteractive]);
    expect(results).toEqual(['one', 'two', 'three']);
    expect(order).toEqual([
      'first-batch',
      'interactive-preempt',
      'second-batch',
    ]);
  });

  it('enters COOLDOWN on HTTP 429 with retryAfterMs and fails fast for tight maxWaitMs callers', async () => {
    const scheduler = createScheduler({
      maxRetries: 0,
      defaultCooldownMs: 5000,
    });
    const telemetryEvents: SchedulerTelemetryEvent[] = [];
    attachSchedulerTelemetryRecorder(evt => telemetryEvents.push(evt));

    const rateLimitErr = Object.assign(
      new Error('HTTP 429 Too Many Requests'),
      {
        status: 429,
        retryAfterMs: 3000,
      },
    );

    await expect(
      scheduler.schedule({id: 'lookup'}, async () => {
        throw rateLimitErr;
      }),
    ).rejects.toThrow('429');

    const snapshot = scheduler.inspectCapacity('INTERACTIVE');
    expect(snapshot.status).toBe('COOLDOWN');
    expect(snapshot.cooldownRemainingMs).toBeGreaterThan(2000);
    expect(telemetryEvents[0]).toMatchObject({
      providerId: 'test-provider',
      operation: 'lookup',
      status: 'rate_limited',
    });

    await expect(
      scheduler.schedule({maxWaitMs: 500}, async () => 'never'),
    ).rejects.toBeInstanceOf(ProviderSkippedError);
  });

  it('retries transient 503 errors with backoff and records token usage from successful responses', async () => {
    vi.useFakeTimers();
    const scheduler = createScheduler({maxRetries: 2});
    const events: SchedulerTelemetryEvent[] = [];
    attachSchedulerTelemetryRecorder(evt => events.push(evt));

    let attempts = 0;
    const promise = scheduler.schedule({id: 'gemini-call'}, async () => {
      attempts++;
      if (attempts === 1) {
        throw new Error('503 Service Unavailable');
      }
      return {
        text: 'ok',
        usageMetadata: {totalTokenCount: 420},
      };
    });

    await vi.advanceTimersByTimeAsync(600);
    const res = await promise;
    expect(res.text).toBe('ok');
    expect(attempts).toBe(2);
    expect(events.map(e => e.status)).toEqual(['error', 'ok']);
    expect(events[1].tokens).toBe(420);
    expect(events[1].retryCount).toBe(1);
  });

  it('never retries AbortError and rejects pre-aborted or queued-aborted tasks immediately', async () => {
    const scheduler = createScheduler({maxConcurrent: 1, maxRetries: 2});

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      scheduler.schedule({signal: preAborted.signal}, async () => 'nope'),
    ).rejects.toMatchObject({name: 'AbortError'});

    let releaseBlocker!: () => void;
    const blocker = scheduler.schedule(
      () =>
        new Promise<string>(resolve => {
          releaseBlocker = () => resolve('done');
        }),
    );

    const queuedAbort = new AbortController();
    const queuedPromise = scheduler.schedule(
      {signal: queuedAbort.signal},
      async () => 'should-not-run',
    );
    queuedAbort.abort();

    await expect(queuedPromise).rejects.toMatchObject({name: 'AbortError'});
    releaseBlocker();
    expect(await blocker).toBe('done');
  });
});
