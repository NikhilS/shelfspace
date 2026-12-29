import type {UserReadingState} from '../../types';
import type {LibraryApiRecord} from './library';

const DEFAULT_BOOTSTRAP_TTL_MS = 2_500;
const MAX_CACHED_USERS = 250;

interface TimedEntry<T> {
  value: T;
  expiresAtMs: number;
}

function cloneReadingStatesMap(
  source: Map<string, Partial<UserReadingState>>,
): Map<string, Partial<UserReadingState>> {
  return new Map(source);
}

function cloneLibrariesPayload(source: {
  libraries: LibraryApiRecord[];
  pendingInvites?: LibraryApiRecord[];
}): {
  libraries: LibraryApiRecord[];
  pendingInvites?: LibraryApiRecord[];
} {
  return {
    libraries: source.libraries.map(lib => ({...lib})),
    ...(source.pendingInvites
      ? {pendingInvites: source.pendingInvites.map(lib => ({...lib}))}
      : {}),
  };
}

/**
 * Short-window cross-request coalescer and micro-TTL cache for user bootstrap reads
 * (`getUserLibraries` and `/users/{uid}/readingStates`).
 *
 * Eliminates duplicate Firestore scans when parallel initial tRPC requests
 * (`library.list`, `readingTracker.getShelf`, `readingTracker.getUnreadLibraryBooks`,
 * `readingTracker.getRecommendations`, `book.list`) arrive across split HTTP links
 * within milliseconds of each other, while guaranteeing immediate write invalidation
 * via monotonic generation counters.
 */
export class UserBootstrapCache {
  private readonly librariesCache = new Map<
    string,
    TimedEntry<{
      libraries: LibraryApiRecord[];
      pendingInvites?: LibraryApiRecord[];
    }>
  >();
  private readonly inFlightLibraries = new Map<
    string,
    Promise<{
      libraries: LibraryApiRecord[];
      pendingInvites?: LibraryApiRecord[];
    }>
  >();
  private librariesGeneration = 0;

  private readonly fullReadingStatesCache = new Map<
    string,
    TimedEntry<Map<string, Partial<UserReadingState>>>
  >();
  private readonly inFlightFullReadingStates = new Map<
    string,
    Promise<Map<string, Partial<UserReadingState>>>
  >();

  private readonly overlayReadingStatesCache = new Map<
    string,
    TimedEntry<Map<string, Partial<UserReadingState>>>
  >();
  private readonly inFlightOverlayReadingStates = new Map<
    string,
    Promise<Map<string, Partial<UserReadingState>>>
  >();

  private readonly readingStateGenerationByUid = new Map<string, number>();
  private globalReadingStateGeneration = 0;
  private enabledForTests: boolean | null = null;

  isTtlCacheEnabled(): boolean {
    if (this.enabledForTests !== null) {
      return this.enabledForTests;
    }
    const isTestRuntime =
      process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
    return !isTestRuntime;
  }

  setEnabledForTests(enabled: boolean | null): void {
    this.enabledForTests = enabled;
    if (!enabled) {
      this.clear();
    }
  }

  private getReadingStateGen(userId: string): number {
    return (
      this.globalReadingStateGeneration +
      (this.readingStateGenerationByUid.get(userId) ?? 0)
    );
  }

  private setBoundedEntry<T>(
    map: Map<string, TimedEntry<T>>,
    key: string,
    entry: TimedEntry<T>,
  ): void {
    if (map.has(key)) {
      map.delete(key);
    } else if (map.size >= MAX_CACHED_USERS) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) {
        map.delete(oldestKey);
      }
    }
    map.set(key, entry);
  }

  async getOrLoadUserLibraries(
    cacheKey: string,
    loader: () => Promise<{
      libraries: LibraryApiRecord[];
      pendingInvites?: LibraryApiRecord[];
    }>,
    ttlMs: number = DEFAULT_BOOTSTRAP_TTL_MS,
  ): Promise<{
    libraries: LibraryApiRecord[];
    pendingInvites?: LibraryApiRecord[];
  }> {
    if (!cacheKey) {
      return loader();
    }

    const now = Date.now();
    if (this.isTtlCacheEnabled()) {
      const cached = this.librariesCache.get(cacheKey);
      if (cached && cached.expiresAtMs > now) {
        this.librariesCache.delete(cacheKey);
        this.librariesCache.set(cacheKey, cached);
        return cloneLibrariesPayload(cached.value);
      }
      if (cached) {
        this.librariesCache.delete(cacheKey);
      }
    }

    const existingInFlight = this.inFlightLibraries.get(cacheKey);
    if (existingInFlight) {
      const shared = await existingInFlight;
      return cloneLibrariesPayload(shared);
    }

    const startGen = this.librariesGeneration;
    const promise = loader()
      .then(result => {
        if (this.isTtlCacheEnabled() && this.librariesGeneration === startGen) {
          this.setBoundedEntry(this.librariesCache, cacheKey, {
            value: cloneLibrariesPayload(result),
            expiresAtMs: Date.now() + ttlMs,
          });
        }
        return result;
      })
      .finally(() => {
        if (this.inFlightLibraries.get(cacheKey) === promise) {
          this.inFlightLibraries.delete(cacheKey);
        }
      });

    this.inFlightLibraries.set(cacheKey, promise);
    const loaded = await promise;
    return cloneLibrariesPayload(loaded);
  }

  async getOrLoadReadingStatesMap(
    userId: string,
    loader: () => Promise<Map<string, Partial<UserReadingState>>>,
    ttlMs: number = DEFAULT_BOOTSTRAP_TTL_MS,
  ): Promise<Map<string, Partial<UserReadingState>>> {
    if (!userId) {
      return loader();
    }

    const now = Date.now();
    if (this.isTtlCacheEnabled()) {
      const cached = this.fullReadingStatesCache.get(userId);
      if (cached && cached.expiresAtMs > now) {
        this.fullReadingStatesCache.delete(userId);
        this.fullReadingStatesCache.set(userId, cached);
        return cloneReadingStatesMap(cached.value);
      }
      if (cached) {
        this.fullReadingStatesCache.delete(userId);
      }
    }

    const existingInFlight = this.inFlightFullReadingStates.get(userId);
    if (existingInFlight) {
      const shared = await existingInFlight;
      return cloneReadingStatesMap(shared);
    }

    const startGen = this.getReadingStateGen(userId);
    const promise = loader()
      .then(result => {
        if (
          this.isTtlCacheEnabled() &&
          this.getReadingStateGen(userId) === startGen
        ) {
          this.setBoundedEntry(this.fullReadingStatesCache, userId, {
            value: cloneReadingStatesMap(result),
            expiresAtMs: Date.now() + ttlMs,
          });
        }
        return result;
      })
      .finally(() => {
        if (this.inFlightFullReadingStates.get(userId) === promise) {
          this.inFlightFullReadingStates.delete(userId);
        }
      });

    this.inFlightFullReadingStates.set(userId, promise);
    const loaded = await promise;
    return cloneReadingStatesMap(loaded);
  }

  async getOrLoadReadingStatesOverlayMap(
    userId: string,
    loader: () => Promise<Map<string, Partial<UserReadingState>>>,
    ttlMs: number = DEFAULT_BOOTSTRAP_TTL_MS,
  ): Promise<Map<string, Partial<UserReadingState>>> {
    if (!userId) {
      return loader();
    }

    const now = Date.now();
    // Reuse full readingStates map if already warm or currently in flight (superset of overlay fields)
    if (this.isTtlCacheEnabled()) {
      const cachedFull = this.fullReadingStatesCache.get(userId);
      if (cachedFull && cachedFull.expiresAtMs > now) {
        return cloneReadingStatesMap(cachedFull.value);
      }
      const cachedOverlay = this.overlayReadingStatesCache.get(userId);
      if (cachedOverlay && cachedOverlay.expiresAtMs > now) {
        this.overlayReadingStatesCache.delete(userId);
        this.overlayReadingStatesCache.set(userId, cachedOverlay);
        return cloneReadingStatesMap(cachedOverlay.value);
      }
      if (cachedOverlay) {
        this.overlayReadingStatesCache.delete(userId);
      }
    }

    const inFlightFull = this.inFlightFullReadingStates.get(userId);
    if (inFlightFull) {
      const sharedFull = await inFlightFull;
      return cloneReadingStatesMap(sharedFull);
    }

    const inFlightOverlay = this.inFlightOverlayReadingStates.get(userId);
    if (inFlightOverlay) {
      const sharedOverlay = await inFlightOverlay;
      return cloneReadingStatesMap(sharedOverlay);
    }

    const startGen = this.getReadingStateGen(userId);
    const promise = loader()
      .then(result => {
        if (
          this.isTtlCacheEnabled() &&
          this.getReadingStateGen(userId) === startGen
        ) {
          this.setBoundedEntry(this.overlayReadingStatesCache, userId, {
            value: cloneReadingStatesMap(result),
            expiresAtMs: Date.now() + ttlMs,
          });
        }
        return result;
      })
      .finally(() => {
        if (this.inFlightOverlayReadingStates.get(userId) === promise) {
          this.inFlightOverlayReadingStates.delete(userId);
        }
      });

    this.inFlightOverlayReadingStates.set(userId, promise);
    const loaded = await promise;
    return cloneReadingStatesMap(loaded);
  }

  invalidateUserReadingStates(userId?: string): void {
    if (!userId) {
      this.globalReadingStateGeneration += 1;
      this.fullReadingStatesCache.clear();
      this.overlayReadingStatesCache.clear();
      this.inFlightFullReadingStates.clear();
      this.inFlightOverlayReadingStates.clear();
      return;
    }
    this.readingStateGenerationByUid.set(
      userId,
      (this.readingStateGenerationByUid.get(userId) ?? 0) + 1,
    );
    this.fullReadingStatesCache.delete(userId);
    this.overlayReadingStatesCache.delete(userId);
    this.inFlightFullReadingStates.delete(userId);
    this.inFlightOverlayReadingStates.delete(userId);
  }

  invalidateAllLibraries(): void {
    this.librariesGeneration += 1;
    this.librariesCache.clear();
    this.inFlightLibraries.clear();
  }

  invalidateForMutation(procedurePath: string, userId?: string): void {
    if (
      procedurePath.startsWith('libraries.') ||
      procedurePath.startsWith('collaborators.') ||
      procedurePath.startsWith('stagedBooks.') ||
      procedurePath.startsWith('enrichmentJobs.') ||
      procedurePath === 'books.batchCreate' ||
      procedurePath === 'books.batchDelete' ||
      procedurePath === 'duplicateClusters.resolve'
    ) {
      this.invalidateAllLibraries();
    }

    if (
      procedurePath === 'libraries.delete' ||
      procedurePath === 'duplicateClusters.resolve'
    ) {
      this.invalidateUserReadingStates();
      return;
    }

    if (
      userId &&
      (procedurePath.startsWith('books.') ||
        procedurePath.startsWith('reviews.') ||
        procedurePath.startsWith('readingStates.') ||
        procedurePath.startsWith('stagedBooks.'))
    ) {
      this.invalidateUserReadingStates(userId);
    }
  }

  clear(): void {
    this.librariesGeneration += 1;
    this.globalReadingStateGeneration += 1;
    this.librariesCache.clear();
    this.inFlightLibraries.clear();
    this.fullReadingStatesCache.clear();
    this.inFlightFullReadingStates.clear();
    this.overlayReadingStatesCache.clear();
    this.inFlightOverlayReadingStates.clear();
    this.readingStateGenerationByUid.clear();
  }
}

export const userBootstrapCache = new UserBootstrapCache();
