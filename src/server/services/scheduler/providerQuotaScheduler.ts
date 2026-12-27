export type SchedulePriority = 'INTERACTIVE' | 'BATCH';

export type ExecutionPool =
  'FAST_DECISION' | 'EXTERNAL_CATALOG' | 'GENERATIVE_AI';

export type ProviderCapacityStatus =
  'READY' | 'DELAYED' | 'EXHAUSTED' | 'COOLDOWN';

export type CapacityBottleneckReason =
  'rpm_tokens' | 'concurrency' | 'spacing' | 'http_429_cooldown';

export interface QuotaConfig {
  providerId: string;
  displayName?: string;
  maxConcurrent: number;
  minSpacingMs: number;
  maxRequestsPerMinute: number;
  burstCapacity?: number;
  defaultCooldownMs?: number;
  maxRetries?: number;
  executionPool?: ExecutionPool;
}

export interface CapacitySnapshot {
  providerId: string;
  displayName: string;
  status: ProviderCapacityStatus;
  reason?: CapacityBottleneckReason;
  availableTokens: number;
  activeCount: number;
  maxConcurrent: number;
  interactiveQueueDepth: number;
  batchQueueDepth: number;
  activeTenantCount: number;
  estimatedWaitMs: number;
  cooldownRemainingMs: number;
}

export interface ScheduleTaskOptions {
  id?: string;
  priority?: SchedulePriority;
  tenantKey?: string;
  maxWaitMs?: number;
  signal?: AbortSignal;
}

interface QueuedJob<T> {
  fn: () => Promise<T>;
  tenantKey: string;
  options: Required<Pick<ScheduleTaskOptions, 'priority'>> &
    ScheduleTaskOptions;
  enqueuedAt: number;
  deadlineAt: number | null;
  retryCount: number;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
  abortListener?: () => void;
}

interface CapacityWaiter {
  priority: SchedulePriority;
  signal?: AbortSignal;
  resolve: (snapshot: CapacitySnapshot) => void;
  reject: (reason?: unknown) => void;
  abortListener?: () => void;
}

export class ProviderSkippedError extends Error {
  constructor(
    readonly providerId: string,
    readonly reason: ProviderCapacityStatus,
    readonly estimatedWaitMs: number,
  ) {
    super(
      `Provider '${providerId}' skipped (${reason}, estimatedWaitMs=${estimatedWaitMs}ms)`,
    );
    this.name = 'ProviderSkippedError';
  }
}

export interface GlobalConcurrencyGovernor {
  registerScheduler(scheduler: ProviderQuotaScheduler): void;
  canAcquireSlot(priority: SchedulePriority, pool?: ExecutionPool): boolean;
  acquireSlot(priority: SchedulePriority, pool?: ExecutionPool): void;
  releaseSlot(priority: SchedulePriority, pool?: ExecutionPool): void;
  recordSkippedProvider(providerId: string): void;
  notifyStateChange?(): void;
}

export interface SchedulerTelemetryEvent {
  providerId: string;
  operation: string;
  priority: SchedulePriority;
  durationMs: number;
  queueWaitMs: number;
  status: 'ok' | 'rate_limited' | 'error';
  retryCount?: number;
  tokens?: number;
  error?: string;
}

let attachedGlobalGovernor: GlobalConcurrencyGovernor | null = null;
let attachedTelemetryRecorder:
  ((event: SchedulerTelemetryEvent) => void) | null = null;

export function attachGlobalProviderGovernor(
  governor: GlobalConcurrencyGovernor,
): void {
  attachedGlobalGovernor = governor;
}

export function attachSchedulerTelemetryRecorder(
  recorder: (event: SchedulerTelemetryEvent) => void,
): void {
  attachedTelemetryRecorder = recorder;
}

const DEFAULT_TENANT_KEY = 'default';

function createAbortError(): Error {
  const abortErr = new Error('The operation was aborted.');
  abortErr.name = 'AbortError';
  return abortErr;
}

/**
 * Capacity-aware token-bucket scheduler with dual-lane priority queueing
 * (`INTERACTIVE` preempts `BATCH`), Deficit Round-Robin multi-tenant `BATCH` fairness,
 * continuous sliding token replenishment, pull-based `awaitCapacity` backpressure,
 * and automatic HTTP 429 / Retry-After exponential circuit breaking.
 */
export class ProviderQuotaScheduler {
  readonly providerId: string;
  readonly displayName: string;
  readonly executionPool: ExecutionPool;
  readonly maxConcurrent: number;
  private readonly minSpacingMs: number;
  private readonly maxRequestsPerMinute: number;
  private readonly burstCapacity: number;
  private readonly refillRatePerMs: number;
  private readonly defaultCooldownMs: number;
  private readonly maxRetries: number;

  private tokens: number;
  private lastRefillTimestamp: number;
  private activeCount = 0;
  private nextSpacingAvailableAt = 0;
  private cooldownUntil = 0;
  private consecutiveRateLimits = 0;

  private readonly interactiveQueue: Array<QueuedJob<unknown>> = [];
  private readonly batchBuckets = new Map<string, Array<QueuedJob<unknown>>>();
  private readonly batchTenantRing: string[] = [];
  private totalBatchQueued = 0;
  private readonly capacityWaiters = new Set<CapacityWaiter>();
  private readonly stateListeners = new Set<() => void>();
  private drainTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly retryTimers = new Set<ReturnType<typeof setTimeout>>();

  constructor(config: QuotaConfig) {
    this.providerId = config.providerId;
    this.displayName = config.displayName ?? config.providerId;
    this.executionPool = config.executionPool ?? 'EXTERNAL_CATALOG';
    this.maxConcurrent = Math.max(1, config.maxConcurrent);
    this.minSpacingMs = Math.max(0, config.minSpacingMs);
    this.maxRequestsPerMinute = Math.max(1, config.maxRequestsPerMinute);
    this.burstCapacity = Math.max(
      1,
      config.burstCapacity ??
        Math.min(
          this.maxRequestsPerMinute,
          Math.max(this.maxConcurrent * 2, 4),
        ),
    );
    this.refillRatePerMs = this.maxRequestsPerMinute / 60_000;
    this.defaultCooldownMs = config.defaultCooldownMs ?? 15_000;
    this.maxRetries = config.maxRetries ?? 2;

    this.tokens = this.burstCapacity;
    this.lastRefillTimestamp = Date.now();

    if (attachedGlobalGovernor) {
      attachedGlobalGovernor.registerScheduler(this);
    }
  }

  subscribeState(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private emitStateChange(): void {
    for (const listener of this.stateListeners) {
      try {
        listener();
      } catch {
        // Isolate observer callbacks
      }
    }
    attachedGlobalGovernor?.notifyStateChange?.();
  }

  private normalizeTenantKey(raw?: string): string {
    const trimmed = raw?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : DEFAULT_TENANT_KEY;
  }

  private enqueueBatchJob(job: QueuedJob<unknown>, front = false): void {
    const key = job.tenantKey;
    let bucket = this.batchBuckets.get(key);
    const wasEmpty = !bucket || bucket.length === 0;
    if (!bucket) {
      bucket = [];
      this.batchBuckets.set(key, bucket);
    }
    if (front) {
      bucket.unshift(job);
    } else {
      bucket.push(job);
    }
    this.totalBatchQueued++;
    if (wasEmpty && !this.batchTenantRing.includes(key)) {
      this.batchTenantRing.push(key);
    }
  }

  private dequeueNextBatchJob(): QueuedJob<unknown> | undefined {
    while (this.batchTenantRing.length > 0) {
      const tenantKey = this.batchTenantRing.shift();
      if (!tenantKey) {
        continue;
      }
      const bucket = this.batchBuckets.get(tenantKey);
      if (!bucket || bucket.length === 0) {
        this.batchBuckets.delete(tenantKey);
        continue;
      }
      const job = bucket.shift();
      if (!job) {
        this.batchBuckets.delete(tenantKey);
        continue;
      }
      this.totalBatchQueued = Math.max(0, this.totalBatchQueued - 1);
      if (bucket.length > 0) {
        this.batchTenantRing.push(tenantKey);
      } else {
        this.batchBuckets.delete(tenantKey);
      }
      return job;
    }
    this.totalBatchQueued = 0;
    return undefined;
  }

  private refillTokens(now = Date.now()): void {
    const elapsed = Math.max(0, now - this.lastRefillTimestamp);
    if (elapsed > 0) {
      this.tokens = Math.min(
        this.burstCapacity,
        this.tokens + elapsed * this.refillRatePerMs,
      );
      this.lastRefillTimestamp = now;
    }
    if (this.cooldownUntil > 0 && now >= this.cooldownUntil) {
      this.cooldownUntil = 0;
    }
  }

  /**
   * Computes a real-time capacity, bottleneck reason, and wait-time snapshot
   * for a given priority lane BEFORE committing to schedule or pull a batch.
   */
  inspectCapacity(
    priority: SchedulePriority = 'INTERACTIVE',
  ): CapacitySnapshot {
    const now = Date.now();
    this.refillTokens(now);
    this.evictExpiredJobs(now);

    const cooldownRemainingMs = Math.max(0, this.cooldownUntil - now);
    const jobsAhead =
      priority === 'INTERACTIVE'
        ? this.interactiveQueue.length
        : this.interactiveQueue.length + this.totalBatchQueued;

    const concurrencyOverflow = Math.max(
      0,
      this.activeCount + jobsAhead - this.maxConcurrent + 1,
    );
    const tokensNeeded = Math.max(0, jobsAhead + 1 - this.tokens);
    const tokenWaitMs =
      tokensNeeded > 0 ? Math.ceil(tokensNeeded / this.refillRatePerMs) : 0;

    const spacingWaitMs = Math.max(0, this.nextSpacingAvailableAt - now);
    const queueSpacingMs =
      (jobsAhead + (concurrencyOverflow > 0 ? concurrencyOverflow : 0)) *
      Math.max(this.minSpacingMs, 150);

    const totalSpacingOrConcurrencyMs = spacingWaitMs + queueSpacingMs;
    const estimatedWaitMs = Math.max(
      cooldownRemainingMs,
      tokenWaitMs,
      totalSpacingOrConcurrencyMs,
    );

    let status: ProviderCapacityStatus = 'READY';
    let reason: CapacityBottleneckReason | undefined;

    if (cooldownRemainingMs > 0) {
      status = 'COOLDOWN';
      reason = 'http_429_cooldown';
    } else if (this.tokens < 1 && tokenWaitMs > 2500) {
      status = 'EXHAUSTED';
      reason = 'rpm_tokens';
    } else if (estimatedWaitMs > 0) {
      status = 'DELAYED';
      if (tokenWaitMs >= totalSpacingOrConcurrencyMs && tokenWaitMs > 0) {
        reason = 'rpm_tokens';
      } else if (
        this.activeCount >= this.maxConcurrent ||
        concurrencyOverflow > 0
      ) {
        reason = 'concurrency';
      } else {
        reason = 'spacing';
      }
    }

    return {
      providerId: this.providerId,
      displayName: this.displayName,
      status,
      ...(reason ? {reason} : {}),
      availableTokens: Number(this.tokens.toFixed(2)),
      activeCount: this.activeCount,
      maxConcurrent: this.maxConcurrent,
      interactiveQueueDepth: this.interactiveQueue.length,
      batchQueueDepth: this.totalBatchQueued,
      activeTenantCount: this.batchBuckets.size,
      estimatedWaitMs,
      cooldownRemainingMs,
    };
  }

  private hasImmediateDispatchCapacity(
    priority: SchedulePriority,
    now = Date.now(),
  ): boolean {
    this.refillTokens(now);
    if (this.cooldownUntil > now) {
      return false;
    }
    if (this.activeCount >= this.maxConcurrent) {
      return false;
    }
    if (this.tokens < 1) {
      return false;
    }
    if (this.nextSpacingAvailableAt > now) {
      return false;
    }
    if (
      attachedGlobalGovernor &&
      !attachedGlobalGovernor.canAcquireSlot(priority, this.executionPool)
    ) {
      return false;
    }
    return true;
  }

  /**
   * Pull-based backpressure gate: resolves once this throttler is out of cooldown
   * and has an available concurrency slot, token, and spacing window, without
   * pre-stuffing pending closures into the execution queue.
   */
  async awaitCapacity(options?: {
    priority?: SchedulePriority;
    signal?: AbortSignal;
  }): Promise<CapacitySnapshot> {
    const priority = options?.priority ?? 'BATCH';
    const signal = options?.signal;
    if (signal?.aborted) {
      throw createAbortError();
    }
    const now = Date.now();
    if (this.hasImmediateDispatchCapacity(priority, now)) {
      return this.inspectCapacity(priority);
    }

    return new Promise<CapacitySnapshot>((resolve, reject) => {
      const waiter: CapacityWaiter = {
        priority,
        signal,
        resolve,
        reject,
      };
      if (signal) {
        const onAbort = () => {
          this.capacityWaiters.delete(waiter);
          reject(createAbortError());
        };
        waiter.abortListener = onAbort;
        signal.addEventListener('abort', onAbort, {once: true});
      }
      this.capacityWaiters.add(waiter);
      this.ensureWakeTimerScheduled();
    });
  }

  private flushReadyCapacityWaiters(now = Date.now()): void {
    if (this.capacityWaiters.size === 0) {
      return;
    }
    for (const waiter of Array.from(this.capacityWaiters)) {
      if (waiter.signal?.aborted) {
        this.cleanupWaiter(waiter);
        this.capacityWaiters.delete(waiter);
        waiter.reject(createAbortError());
        continue;
      }
      if (this.hasImmediateDispatchCapacity(waiter.priority, now)) {
        this.cleanupWaiter(waiter);
        this.capacityWaiters.delete(waiter);
        waiter.resolve(this.inspectCapacity(waiter.priority));
      }
    }
  }

  private cleanupWaiter(waiter: CapacityWaiter): void {
    if (waiter.abortListener && waiter.signal) {
      waiter.signal.removeEventListener('abort', waiter.abortListener);
      waiter.abortListener = undefined;
    }
  }

  private ensureWakeTimerScheduled(): void {
    if (this.drainTimer !== null) {
      return;
    }
    const now = Date.now();
    this.refillTokens(now);
    let waitMs = 50;
    if (this.cooldownUntil > now) {
      waitMs = this.cooldownUntil - now;
    } else if (this.tokens < 1) {
      waitMs = Math.max(
        10,
        Math.ceil((1 - this.tokens) / this.refillRatePerMs),
      );
    } else if (this.nextSpacingAvailableAt > now) {
      waitMs = this.nextSpacingAvailableAt - now;
    }
    this.scheduleDrainTimer(waitMs);
  }

  /**
   * Explicitly places this provider into a cooldown state (e.g. after HTTP 429).
   */
  recordCooldown(durationMs?: number): void {
    const now = Date.now();
    this.consecutiveRateLimits++;
    const computedCooldown =
      durationMs ??
      this.defaultCooldownMs *
        Math.pow(2, Math.min(3, this.consecutiveRateLimits - 1));
    this.cooldownUntil = Math.max(this.cooldownUntil, now + computedCooldown);
    this.tokens = 0;
    this.lastRefillTimestamp = now;
    this.emitStateChange();
  }

  private attachQueueAbortListener(job: QueuedJob<unknown>): void {
    const signal = job.options.signal;
    if (!signal) {
      return;
    }
    this.cleanupJobListeners(job);
    const onAbort = () => {
      this.removeJobFromQueues(job);
      this.cleanupJobListeners(job);
      job.reject(createAbortError());
    };
    job.abortListener = onAbort;
    signal.addEventListener('abort', onAbort, {once: true});
  }

  /**
   * Schedules a task with priority queueing, multi-tenant fairness, optional maxWaitMs deadline, and AbortSignal support.
   */
  schedule<T>(fn: () => Promise<T>): Promise<T>;
  schedule<T>(options: ScheduleTaskOptions, fn: () => Promise<T>): Promise<T>;
  schedule<T>(
    optionsOrFn: ScheduleTaskOptions | (() => Promise<T>),
    maybeFn?: () => Promise<T>,
  ): Promise<T> {
    const rawOptions: ScheduleTaskOptions =
      typeof optionsOrFn === 'function' ? {} : optionsOrFn;
    const fn = typeof optionsOrFn === 'function' ? optionsOrFn : maybeFn;
    if (!fn) {
      throw new TypeError(
        'ProviderQuotaScheduler.schedule requires a task callback.',
      );
    }
    const priority: SchedulePriority = rawOptions.priority ?? 'INTERACTIVE';
    const tenantKey = this.normalizeTenantKey(rawOptions.tenantKey);

    if (attachedGlobalGovernor) {
      attachedGlobalGovernor.registerScheduler(this);
    }

    const now = Date.now();
    const snapshot = this.inspectCapacity(priority);

    if (
      typeof rawOptions.maxWaitMs === 'number' &&
      rawOptions.maxWaitMs >= 0 &&
      (snapshot.status === 'COOLDOWN' ||
        snapshot.estimatedWaitMs > rawOptions.maxWaitMs)
    ) {
      attachedGlobalGovernor?.recordSkippedProvider(this.providerId);
      return Promise.reject(
        new ProviderSkippedError(
          this.providerId,
          snapshot.status === 'READY' ? 'DELAYED' : snapshot.status,
          snapshot.estimatedWaitMs,
        ),
      );
    }

    if (rawOptions.signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    return new Promise<T>((resolve, reject) => {
      const job: QueuedJob<unknown> = {
        fn,
        tenantKey,
        options: {
          ...rawOptions,
          priority,
        },
        enqueuedAt: now,
        deadlineAt:
          typeof rawOptions.maxWaitMs === 'number'
            ? now + rawOptions.maxWaitMs
            : null,
        retryCount: 0,
        resolve: resolve as (value: unknown) => void,
        reject,
      };

      this.attachQueueAbortListener(job);

      if (priority === 'INTERACTIVE') {
        this.interactiveQueue.push(job);
      } else {
        this.enqueueBatchJob(job, false);
      }

      this.drain();
    });
  }

  private removeJobFromQueues(target: QueuedJob<unknown>): void {
    const idxInteractive = this.interactiveQueue.indexOf(target);
    if (idxInteractive !== -1) {
      this.interactiveQueue.splice(idxInteractive, 1);
      return;
    }
    const bucket = this.batchBuckets.get(target.tenantKey);
    if (bucket) {
      const idx = bucket.indexOf(target);
      if (idx !== -1) {
        bucket.splice(idx, 1);
        this.totalBatchQueued = Math.max(0, this.totalBatchQueued - 1);
        if (bucket.length === 0) {
          this.batchBuckets.delete(target.tenantKey);
          const ringIdx = this.batchTenantRing.indexOf(target.tenantKey);
          if (ringIdx !== -1) {
            this.batchTenantRing.splice(ringIdx, 1);
          }
        }
      }
    }
  }

  private cleanupJobListeners(job: QueuedJob<unknown>): void {
    if (job.abortListener && job.options.signal) {
      job.options.signal.removeEventListener('abort', job.abortListener);
      job.abortListener = undefined;
    }
  }

  private evictExpiredJobs(now = Date.now()): void {
    const evictFromSlice = (
      queue: Array<QueuedJob<unknown>>,
      onRemoved?: () => void,
    ) => {
      for (let i = queue.length - 1; i >= 0; i--) {
        const job = queue[i];
        if (job.options.signal?.aborted) {
          queue.splice(i, 1);
          onRemoved?.();
          this.cleanupJobListeners(job);
          job.reject(createAbortError());
        } else if (job.deadlineAt !== null && now > job.deadlineAt) {
          queue.splice(i, 1);
          onRemoved?.();
          this.cleanupJobListeners(job);
          attachedGlobalGovernor?.recordSkippedProvider(this.providerId);
          job.reject(
            new ProviderSkippedError(
              this.providerId,
              this.cooldownUntil > now ? 'COOLDOWN' : 'EXHAUSTED',
              now - job.enqueuedAt,
            ),
          );
        }
      }
    };

    evictFromSlice(this.interactiveQueue);

    for (const [tenantKey, bucket] of Array.from(this.batchBuckets.entries())) {
      evictFromSlice(bucket, () => {
        this.totalBatchQueued = Math.max(0, this.totalBatchQueued - 1);
      });
      if (bucket.length === 0) {
        this.batchBuckets.delete(tenantKey);
        const ringIdx = this.batchTenantRing.indexOf(tenantKey);
        if (ringIdx !== -1) {
          this.batchTenantRing.splice(ringIdx, 1);
        }
      }
    }
  }

  drain(): void {
    if (this.drainTimer !== null) {
      clearTimeout(this.drainTimer);
      this.drainTimer = null;
    }

    const now = Date.now();
    this.refillTokens(now);
    this.evictExpiredJobs(now);

    while (this.interactiveQueue.length > 0 || this.totalBatchQueued > 0) {
      if (this.activeCount >= this.maxConcurrent) {
        return;
      }

      const currentNow = Date.now();
      this.refillTokens(currentNow);

      if (this.cooldownUntil > currentNow) {
        this.scheduleDrainTimer(this.cooldownUntil - currentNow);
        return;
      }

      if (this.tokens < 1) {
        const msToOneToken = Math.max(
          10,
          Math.ceil((1 - this.tokens) / this.refillRatePerMs),
        );
        this.scheduleDrainTimer(msToOneToken);
        return;
      }

      if (this.nextSpacingAvailableAt > currentNow) {
        this.scheduleDrainTimer(this.nextSpacingAvailableAt - currentNow);
        return;
      }

      const hasInteractive = this.interactiveQueue.length > 0;
      const candidatePriority: SchedulePriority = hasInteractive
        ? 'INTERACTIVE'
        : 'BATCH';

      if (
        attachedGlobalGovernor &&
        !attachedGlobalGovernor.canAcquireSlot(
          candidatePriority,
          this.executionPool,
        )
      ) {
        this.scheduleDrainTimer(50);
        return;
      }

      const nextJob = hasInteractive
        ? this.interactiveQueue.shift()
        : this.dequeueNextBatchJob();
      if (!nextJob) {
        break;
      }

      this.cleanupJobListeners(nextJob);
      this.tokens = Math.max(0, this.tokens - 1);
      this.activeCount++;
      attachedGlobalGovernor?.acquireSlot(
        nextJob.options.priority,
        this.executionPool,
      );
      this.nextSpacingAvailableAt = Date.now() + this.minSpacingMs;

      void this.executeJob(nextJob);
    }

    this.flushReadyCapacityWaiters(Date.now());
    if (this.capacityWaiters.size > 0) {
      this.ensureWakeTimerScheduled();
    }
  }

  private scheduleDrainTimer(waitMs: number): void {
    if (this.drainTimer !== null) {
      clearTimeout(this.drainTimer);
    }
    this.drainTimer = setTimeout(
      () => {
        this.drainTimer = null;
        this.drain();
      },
      Math.max(5, waitMs),
    );

    if (
      this.drainTimer &&
      typeof (this.drainTimer as {unref?: () => void}).unref === 'function'
    ) {
      (this.drainTimer as {unref: () => void}).unref();
    }
  }

  private formatErrorMessage(error: unknown, fallback = ''): string {
    if (error instanceof Error) {
      return error.message;
    }
    if (typeof error === 'string') {
      return error;
    }
    if (
      typeof error === 'object' &&
      error !== null &&
      typeof (error as {message?: unknown}).message === 'string'
    ) {
      return (error as {message: string}).message;
    }
    return fallback;
  }

  private extractRateLimitCooldownMs(error: unknown): number | null {
    if (!error) {
      return null;
    }
    const status =
      (error as {status?: number; statusCode?: number})?.status ??
      (error as {statusCode?: number})?.statusCode;
    const retryAfterMs = (error as {retryAfterMs?: number})?.retryAfterMs;
    const msg = this.formatErrorMessage(error);

    if (
      status === 429 ||
      /\b429\b|rate limit|too many requests|RESOURCE_EXHAUSTED/i.test(msg)
    ) {
      if (typeof retryAfterMs === 'number' && retryAfterMs > 0) {
        return retryAfterMs;
      }
      return this.defaultCooldownMs;
    }
    return null;
  }

  private isTransientRetryableError(error: unknown): boolean {
    if (!error) {
      return false;
    }
    const name = (error as Error)?.name;
    if (name === 'AbortError' || name === 'ProviderSkippedError') {
      return false;
    }
    const msg = this.formatErrorMessage(error);
    return /\b(429|502|503|504)\b|rate limit|RESOURCE_EXHAUSTED|ECONNRESET|ETIMEDOUT|fetch failed/i.test(
      msg,
    );
  }

  private extractTokenUsage(result: unknown): number | undefined {
    if (!result || typeof result !== 'object') {
      return undefined;
    }
    const usage = (
      result as {
        usageMetadata?: {
          totalTokenCount?: number;
          promptTokenCount?: number;
          candidatesTokenCount?: number;
        };
      }
    ).usageMetadata;
    if (!usage) {
      return undefined;
    }
    if (
      typeof usage.totalTokenCount === 'number' &&
      usage.totalTokenCount > 0
    ) {
      return usage.totalTokenCount;
    }
    const prompt = usage.promptTokenCount ?? 0;
    const candidates = usage.candidatesTokenCount ?? 0;
    return prompt + candidates > 0 ? prompt + candidates : undefined;
  }

  private async executeJob(job: QueuedJob<unknown>): Promise<void> {
    const execStart = Date.now();
    const queueWaitMs = Math.max(0, execStart - job.enqueuedAt);
    try {
      const result = await job.fn();
      const durationMs = Math.max(1, Date.now() - execStart);
      this.activeCount = Math.max(0, this.activeCount - 1);
      attachedGlobalGovernor?.releaseSlot(
        job.options.priority,
        this.executionPool,
      );
      this.consecutiveRateLimits = 0;

      if (attachedTelemetryRecorder) {
        try {
          attachedTelemetryRecorder({
            providerId: this.providerId,
            operation: job.options.id || this.providerId,
            priority: job.options.priority,
            durationMs,
            queueWaitMs,
            status: 'ok',
            retryCount: job.retryCount,
            tokens: this.extractTokenUsage(result),
          });
        } catch {
          // Never allow telemetry hooks to affect execution
        }
      }

      job.resolve(result);
      this.drain();
    } catch (error) {
      const durationMs = Math.max(1, Date.now() - execStart);
      this.activeCount = Math.max(0, this.activeCount - 1);
      attachedGlobalGovernor?.releaseSlot(
        job.options.priority,
        this.executionPool,
      );

      const cooldownMs = this.extractRateLimitCooldownMs(error);
      if (cooldownMs !== null) {
        this.recordCooldown(cooldownMs);
      }

      if (attachedTelemetryRecorder) {
        try {
          const errMsg = this.formatErrorMessage(error, 'Error');
          attachedTelemetryRecorder({
            providerId: this.providerId,
            operation: job.options.id || this.providerId,
            priority: job.options.priority,
            durationMs,
            queueWaitMs,
            status: cooldownMs !== null ? 'rate_limited' : 'error',
            retryCount: job.retryCount,
            error: errMsg,
          });
        } catch {
          // Never allow telemetry hooks to affect execution
        }
      }

      const now = Date.now();
      const canRetry =
        job.retryCount < this.maxRetries &&
        this.isTransientRetryableError(error) &&
        !job.options.signal?.aborted &&
        (job.deadlineAt === null || now + 1000 < job.deadlineAt);

      if (canRetry) {
        job.retryCount++;
        const retryBackoffMs = 500 * Math.pow(2, job.retryCount - 1);
        const signal = job.options.signal;

        const retryTimer = setTimeout(() => {
          this.retryTimers.delete(retryTimer);
          this.cleanupJobListeners(job);
          if (signal?.aborted) {
            job.reject(createAbortError());
            return;
          }
          this.attachQueueAbortListener(job);
          if (job.options.priority === 'INTERACTIVE') {
            this.interactiveQueue.unshift(job);
          } else {
            this.enqueueBatchJob(job, true);
          }
          this.drain();
        }, retryBackoffMs);

        if (
          retryTimer &&
          typeof (retryTimer as {unref?: () => void}).unref === 'function'
        ) {
          (retryTimer as {unref: () => void}).unref();
        }
        this.retryTimers.add(retryTimer);

        if (signal) {
          const onRetryAbort = () => {
            clearTimeout(retryTimer);
            this.retryTimers.delete(retryTimer);
            this.cleanupJobListeners(job);
            job.reject(createAbortError());
          };
          job.abortListener = onRetryAbort;
          signal.addEventListener('abort', onRetryAbort, {once: true});
        }
      } else {
        job.reject(error);
      }

      this.drain();
    }
  }

  /** Resets tokens, cooldowns, and timers cleanly between isolated unit tests. */
  resetForTesting(): void {
    this.stop();
    this.tokens = this.burstCapacity;
    this.lastRefillTimestamp = Date.now();
    this.activeCount = 0;
    this.nextSpacingAvailableAt = 0;
    this.cooldownUntil = 0;
    this.consecutiveRateLimits = 0;
    this.interactiveQueue.length = 0;
    this.batchBuckets.clear();
    this.batchTenantRing.length = 0;
    this.totalBatchQueued = 0;
    for (const waiter of this.capacityWaiters) {
      this.cleanupWaiter(waiter);
    }
    this.capacityWaiters.clear();
  }

  stop(): void {
    if (this.drainTimer !== null) {
      clearTimeout(this.drainTimer);
      this.drainTimer = null;
    }
    for (const timer of this.retryTimers) {
      clearTimeout(timer);
    }
    this.retryTimers.clear();
  }
}
