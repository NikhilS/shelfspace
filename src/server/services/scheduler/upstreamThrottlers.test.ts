// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ALL_ENRICHMENT_KINDS} from '../../../constants/enrichment';
import {createDefaultCatalogProviders, wikipediaProvider} from '../catalog';
import {metadataRegistry} from '../metadata';
import {
  geminiDecisionLimiter,
  geminiEmbeddingLimiter,
  geminiLimiter,
  getAllUpstreamThrottlers,
  getUpstreamThrottler,
  ProviderQuotaScheduler,
  resetAllUpstreamThrottlersForTesting,
  wikipediaThrottler,
} from './index';

describe('Suite 3 — Centralized Upstream Throttler Singletons, Deficit Round-Robin Fairness & Backpressure', () => {
  const localSchedulers: ProviderQuotaScheduler[] = [];

  beforeEach(() => {
    resetAllUpstreamThrottlersForTesting();
  });

  afterEach(() => {
    for (const s of localSchedulers.splice(0)) {
      s.stop();
    }
    resetAllUpstreamThrottlersForTesting();
    vi.useRealTimers();
  });

  it('shares the exact same process-global ProviderQuotaScheduler singletons across CatalogOrchestrator, Wikipedia, Gemini, and all 8 MetadataProviders', () => {
    const allSingletons = new Set(getAllUpstreamThrottlers());
    expect(allSingletons.size).toBe(12);

    // Every default CatalogSourceProvider binds directly to getUpstreamThrottler(id)
    for (const catalogProvider of createDefaultCatalogProviders()) {
      expect(catalogProvider.scheduler).toBe(
        getUpstreamThrottler(
          catalogProvider.id as Parameters<typeof getUpstreamThrottler>[0],
        ),
      );
      expect(allSingletons.has(catalogProvider.scheduler)).toBe(true);
    }

    expect(wikipediaProvider.scheduler).toBe(wikipediaThrottler);
    expect(allSingletons.has(geminiLimiter)).toBe(true);
    expect(allSingletons.has(geminiEmbeddingLimiter)).toBe(true);
    expect(allSingletons.has(geminiDecisionLimiter)).toBe(true);

    // Every AbstractEnrichmentProvider references only centralized upstream singletons
    for (const kind of ALL_ENRICHMENT_KINDS) {
      const provider = metadataRegistry.getProviderByKind(kind);
      expect(provider.throttlers.length).toBeGreaterThan(0);
      for (const throttler of provider.throttlers) {
        expect(allSingletons.has(throttler)).toBe(true);
      }
    }
  });

  it('enforces Deficit Round-Robin tenantKey fairness so a 30-batch library job never starves a second library enqueuing 5 batches', async () => {
    vi.useFakeTimers();
    const scheduler = new ProviderQuotaScheduler({
      providerId: 'fair-test',
      displayName: 'Fairness Test',
      maxConcurrent: 1,
      minSpacingMs: 100,
      maxRequestsPerMinute: 1_200,
      burstCapacity: 50,
    });
    localSchedulers.push(scheduler);

    const executionLog: string[] = [];
    const promises: Array<Promise<string>> = [];

    for (let i = 1; i <= 30; i++) {
      promises.push(
        scheduler.schedule(
          {priority: 'BATCH', tenantKey: 'lib-A'},
          async () => {
            const tag = `A-${i}`;
            executionLog.push(tag);
            return tag;
          },
        ),
      );
    }

    // 50ms later (while A-1 spacing window is active), lib-B enqueues 5 tasks
    await vi.advanceTimersByTimeAsync(50);
    for (let j = 1; j <= 5; j++) {
      promises.push(
        scheduler.schedule(
          {priority: 'BATCH', tenantKey: 'lib-B'},
          async () => {
            const tag = `B-${j}`;
            executionLog.push(tag);
            return tag;
          },
        ),
      );
    }

    await vi.advanceTimersByTimeAsync(4_000);
    await Promise.all(promises);

    expect(executionLog).toHaveLength(35);
    const lastLibBIndex = executionLog.findIndex(tag => tag === 'B-5');
    // Without tenant fairness B-5 would run at index 34 (35th); with Round-Robin it finishes by index <= 11!
    expect(lastLibBIndex).toBeGreaterThanOrEqual(5);
    expect(lastLibBIndex).toBeLessThanOrEqual(11);
  });

  it('zeroes burst tokens on HTTP 429 Retry-After, pauses pull-based awaitCapacity waiters, and resumes deterministically when fake clock advances', async () => {
    vi.useFakeTimers();
    const scheduler = new ProviderQuotaScheduler({
      providerId: 'google-books-sim',
      displayName: 'Google Books',
      maxConcurrent: 2,
      minSpacingMs: 200,
      maxRequestsPerMinute: 60,
      burstCapacity: 8,
      maxRetries: 0,
    });
    localSchedulers.push(scheduler);

    const err429 = Object.assign(new Error('HTTP 429 Quota Exceeded'), {
      status: 429,
      retryAfterMs: 12_000,
    });

    await expect(
      scheduler.schedule({priority: 'BATCH', tenantKey: 'lib-1'}, async () => {
        throw err429;
      }),
    ).rejects.toThrow('429');

    const duringCooldown = scheduler.inspectCapacity('BATCH');
    expect(duringCooldown.status).toBe('COOLDOWN');
    expect(duringCooldown.availableTokens).toBe(0);
    expect(duringCooldown.cooldownRemainingMs).toBe(12_000);
    expect(duringCooldown.reason).toBe('http_429_cooldown');

    let capacityResolved = false;
    const waiterPromise = scheduler
      .awaitCapacity({priority: 'BATCH'})
      .then(snap => {
        capacityResolved = true;
        return snap;
      });

    // Halfway through cooldown (6s): waiter MUST still be paused!
    await vi.advanceTimersByTimeAsync(6_000);
    expect(capacityResolved).toBe(false);
    expect(scheduler.inspectCapacity('BATCH').cooldownRemainingMs).toBe(6_000);

    // Advance past 12s cooldown + 1 token refill (1s at 60 RPM): waiter wakes cleanly!
    await vi.advanceTimersByTimeAsync(7_000);
    const resumedSnap = await waiterPromise;
    expect(capacityResolved).toBe(true);
    expect(resumedSnap.status).toBe('READY');
    expect(resumedSnap.cooldownRemainingMs).toBe(0);
  });
});
