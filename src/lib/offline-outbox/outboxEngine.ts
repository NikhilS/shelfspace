import type {QueryClient} from '@tanstack/react-query';
import {auth} from '../../firebase';
import {useAuthStore} from '../../stores/authStore';
import {useOfflineOutboxStore} from '../../stores/offlineOutboxStore';
import {primeCachedIdToken} from '../authTokenCache';
import {
  purgeRevokedLibraryCache,
  registerLibraryCacheEvictionHandler,
} from '../libraryCacheEviction';
import {
  extractHttpStatusFromError,
  getActivePersistenceUid,
  queryClient as defaultQueryClient,
  registerClientCacheResetHandler,
  registerPostHydrationOverlayHandler,
} from '../queryClient';
import type {ReadingStatusCacheUtils} from '../reading-status-cache';
import {hasPendingIncomingSharePayload} from '../shareTargetStore';
import {
  coalesceOutboxEntry,
  computeOutboxDedupeKey,
  createClientMutationId,
  type OfflineDomainIntent,
  type OfflineOutboxEntry,
} from './intents';
import {
  createDefaultOutboxStorage,
  type OfflineOutboxStorage,
} from './outboxStorage';
import {
  applyOutboxEntryToLocalCache,
  defaultOutboxWireTransport,
  reconcileNotFoundReplay,
  reconcileServerReplayResponse,
  replayOutboxEntryToServer,
  type OutboxWireTransport,
} from './outboxTranslators';

const BASE_BACKOFF_MS = 1500;
const MAX_BACKOFF_MS = 60_000;

export interface OutboxCoordinatorDeps {
  storage?: OfflineOutboxStorage;
  queryClient?: QueryClient;
  transport?: OutboxWireTransport;
  isOnline?: () => boolean;
  getActiveUid?: () => string | null;
  refreshAuthToken?: () => Promise<boolean>;
  nowMs?: () => number;
  random?: () => number;
}

function defaultIsOnline(): boolean {
  if (typeof navigator === 'undefined') {
    return true;
  }
  return navigator.onLine !== false;
}

function defaultGetActiveUid(): string | null {
  const authUid = auth?.currentUser?.uid ?? useAuthStore.getState().user?.uid;
  if (authUid) {
    return authUid;
  }
  const persistenceUid = getActivePersistenceUid();
  return persistenceUid && persistenceUid !== 'anon' ? persistenceUid : null;
}

async function defaultRefreshAuthToken(): Promise<boolean> {
  try {
    const currentUser = auth?.currentUser;
    if (!currentUser || typeof currentUser.getIdToken !== 'function') {
      return false;
    }
    const freshToken = await currentUser.getIdToken(true);
    if (freshToken) {
      primeCachedIdToken(freshToken, currentUser.uid);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function extractTrpcErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const obj = error as {
    data?: {code?: unknown};
    shape?: {data?: {code?: unknown}};
    code?: unknown;
  };
  const candidate = obj.data?.code ?? obj.shape?.data?.code ?? obj.code;
  return typeof candidate === 'string' ? candidate : undefined;
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const msg = (error as {message?: unknown}).message;
    if (typeof msg === 'string' && msg.trim()) {
      return msg;
    }
  }
  return 'Could not sync offline change';
}

/**
 * Classifies whether an error represents an offline / transient network or
 * gateway failure (eligible for offline outbox queueing or retry backoff) vs
 * an authoritative permanent 4xx server rejection.
 */
export function isOfflineOrTransientError(error: unknown): boolean {
  if (!defaultIsOnline()) {
    return true;
  }
  const httpStatus = extractHttpStatusFromError(error);
  const trpcCode = extractTrpcErrorCode(error);

  if (
    httpStatus === 408 ||
    httpStatus === 429 ||
    httpStatus === 500 ||
    httpStatus === 502 ||
    httpStatus === 503 ||
    httpStatus === 504
  ) {
    return true;
  }
  if (
    trpcCode === 'TIMEOUT' ||
    trpcCode === 'TOO_MANY_REQUESTS' ||
    trpcCode === 'INTERNAL_SERVER_ERROR' ||
    trpcCode === 'SERVICE_UNAVAILABLE' ||
    trpcCode === 'BAD_GATEWAY' ||
    trpcCode === 'GATEWAY_TIMEOUT'
  ) {
    return true;
  }
  if (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500) {
    return false;
  }

  const msg = extractErrorMessage(error).toLowerCase();
  if (
    msg.includes('network unavailable while offline') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('warming up') ||
    msg.includes('service unavailable') ||
    msg.includes('connection') ||
    msg.includes('timeout') ||
    msg.includes('abort')
  ) {
    return true;
  }

  // Raw TypeError from fetch() has no HTTP status
  if (error instanceof TypeError && httpStatus === undefined) {
    return true;
  }

  return false;
}

async function withCrossTabLock<T>(
  lockName: string,
  fn: () => Promise<T>,
): Promise<{acquired: boolean; result?: T}> {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & {
          locks?: {
            request: <R>(
              name: string,
              options: {ifAvailable?: boolean},
              callback: (lock: unknown) => Promise<R>,
            ) => Promise<R>;
          };
        })
      : undefined;

  if (nav?.locks && typeof nav.locks.request === 'function') {
    let acquired = false;
    const result = await nav.locks.request(
      lockName,
      {ifAvailable: true},
      async lock => {
        if (!lock) {
          return undefined;
        }
        acquired = true;
        return await fn();
      },
    );
    return {acquired, result};
  }

  const result = await fn();
  return {acquired: true, result};
}

export class OutboxCoordinator {
  private readonly storage: OfflineOutboxStorage;
  private readonly queryClient: QueryClient;
  private readonly transport: OutboxWireTransport;
  private readonly isOnlineFn: () => boolean;
  private readonly getActiveUidFn: () => string | null;
  private readonly refreshAuthTokenFn: () => Promise<boolean>;
  private readonly nowMsFn: () => number;
  private readonly randomFn: () => number;

  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private inMemoryFlushActive = false;
  private flushAgainRequested = false;

  constructor(deps?: OutboxCoordinatorDeps) {
    this.storage = deps?.storage ?? createDefaultOutboxStorage();
    this.queryClient = deps?.queryClient ?? defaultQueryClient;
    this.transport = deps?.transport ?? defaultOutboxWireTransport;
    this.isOnlineFn = deps?.isOnline ?? defaultIsOnline;
    this.getActiveUidFn = deps?.getActiveUid ?? defaultGetActiveUid;
    this.refreshAuthTokenFn = deps?.refreshAuthToken ?? defaultRefreshAuthToken;
    this.nowMsFn = deps?.nowMs ?? (() => Date.now());
    this.randomFn = deps?.random ?? (() => Math.random());
  }

  isOnline(): boolean {
    return this.isOnlineFn();
  }

  getStorage(): OfflineOutboxStorage {
    return this.storage;
  }

  async refreshSnapshot(uid?: string | null): Promise<OfflineOutboxEntry[]> {
    const resolvedUid = uid ?? this.getActiveUidFn();
    if (!resolvedUid) {
      useOfflineOutboxStore.getState().setSnapshot(null, []);
      return [];
    }
    const entries = await this.storage.listByUid(resolvedUid);
    useOfflineOutboxStore.getState().setSnapshot(resolvedUid, entries);
    return entries;
  }

  async refreshShareTargetIndicator(): Promise<boolean> {
    const hasPending = await hasPendingIncomingSharePayload();
    useOfflineOutboxStore.getState().setHasPendingShareTarget(hasPending);
    return hasPending;
  }

  async hasPendingForDedupeKey(
    uid: string,
    intent: Pick<OfflineDomainIntent, 'kind' | 'libraryId' | 'bookId'>,
  ): Promise<boolean> {
    const key = computeOutboxDedupeKey(uid, intent);
    const existing = await this.storage.getByDedupeKey(key);
    return Boolean(existing && existing.status !== 'failed');
  }

  /**
   * Enqueues (or coalesces) a pure domain intent into persistent outbox storage,
   * immediately applies the local cache overlay, and schedules a flush if online.
   */
  async enqueueIntent(
    uid: string,
    intent: OfflineDomainIntent,
    options?: {
      utils?: ReadingStatusCacheUtils;
      clientMutationId?: string;
      clientUpdatedAt?: string;
      skipLocalOverlay?: boolean;
      autoFlush?: boolean;
    },
  ): Promise<OfflineOutboxEntry> {
    const dedupeKey = computeOutboxDedupeKey(uid, intent);
    const existing = await this.storage.getByDedupeKey(dedupeKey);
    const nowIso =
      options?.clientUpdatedAt ?? new Date(this.nowMsFn()).toISOString();
    const entry = coalesceOutboxEntry(existing, {
      uid,
      intent,
      nowIso,
      mutationId: options?.clientMutationId ?? createClientMutationId(),
    });

    await this.storage.put(entry);

    if (!options?.skipLocalOverlay) {
      applyOutboxEntryToLocalCache(entry, this.queryClient, options?.utils);
    }

    await this.refreshSnapshot(uid);

    if (options?.autoFlush !== false && this.isOnlineFn()) {
      void this.flush(uid);
    }

    return entry;
  }

  /**
   * Cancels a pending reading-progress entry if present (used by swipe Undo when
   * reverting to the original pre-swipe state while offline).
   */
  async cancelPendingReadingIntent(
    uid: string,
    libraryId: string,
    bookId: string,
  ): Promise<boolean> {
    const dedupeKey = computeOutboxDedupeKey(uid, {
      kind: 'reading_progress',
      libraryId,
      bookId,
    });
    const existing = await this.storage.getByDedupeKey(dedupeKey);
    if (!existing) {
      return false;
    }
    await this.storage.delete(existing.id);
    await this.refreshSnapshot(uid);
    return true;
  }

  /**
   * Re-applies every queued/failed outbox entry on top of the restored TanStack
   * Query + `useEntityCacheStore` state so offline changes survive fast reloads
   * (even when the tab closed inside the 250ms IDB shard debounce window).
   */
  async reapplyPendingOverlays(
    uid?: string | null,
    utils?: ReadingStatusCacheUtils,
  ): Promise<number> {
    const resolvedUid = uid ?? this.getActiveUidFn();
    if (!resolvedUid) {
      return 0;
    }
    const entries = await this.refreshSnapshot(resolvedUid);
    for (const entry of entries) {
      applyOutboxEntryToLocalCache(entry, this.queryClient, utils);
    }
    return entries.length;
  }

  async hydrateForUid(uid?: string | null): Promise<void> {
    const resolvedUid = uid ?? this.getActiveUidFn();
    if (!resolvedUid) {
      useOfflineOutboxStore.getState().setSnapshot(null, []);
      return;
    }
    await this.reapplyPendingOverlays(resolvedUid);
    void this.refreshShareTargetIndicator();
    if (this.isOnlineFn()) {
      void this.flush(resolvedUid);
    }
  }

  /**
   * Drains pending outbox entries sequentially (FIFO) under a per-user Web Lock
   * so multiple open tabs never race on replay.
   */
  async flush(
    uid?: string | null,
    options?: {ignoreBackoff?: boolean},
  ): Promise<{replayed: number; failed: number; remaining: number}> {
    const resolvedUid = uid ?? this.getActiveUidFn();
    if (!resolvedUid || !this.isOnlineFn()) {
      return {replayed: 0, failed: 0, remaining: 0};
    }

    if (this.inMemoryFlushActive) {
      this.flushAgainRequested = true;
      return {replayed: 0, failed: 0, remaining: 0};
    }

    const lockResult = await withCrossTabLock(
      `bookish-outbox:${resolvedUid}`,
      async () => {
        this.inMemoryFlushActive = true;
        useOfflineOutboxStore.getState().setIsSyncing(true);
        let replayed = 0;
        let failed = 0;

        try {
          if (this.retryTimer !== null) {
            clearTimeout(this.retryTimer);
            this.retryTimer = null;
          }

          const entries = await this.storage.listByUid(resolvedUid);
          const nowMs = this.nowMsFn();
          let earliestDeferredRetryMs: number | null = null;

          for (const entry of entries) {
            if (entry.status === 'failed') {
              continue;
            }
            if (
              !options?.ignoreBackoff &&
              entry.nextRetryAtMs &&
              entry.nextRetryAtMs > nowMs
            ) {
              if (
                earliestDeferredRetryMs === null ||
                entry.nextRetryAtMs < earliestDeferredRetryMs
              ) {
                earliestDeferredRetryMs = entry.nextRetryAtMs;
              }
              continue;
            }
            if (!this.isOnlineFn()) {
              break;
            }

            const outcome = await this.processSingleEntry(entry);
            if (outcome === 'replayed') {
              replayed += 1;
            } else if (outcome === 'failed') {
              failed += 1;
            } else if (outcome === 'deferred') {
              // Preserve FIFO order on transient errors; stop this pass and wait for backoff
              break;
            }
          }

          const remainingEntries = await this.refreshSnapshot(resolvedUid);
          if (replayed > 0) {
            useOfflineOutboxStore.getState().markSynced(this.nowMsFn());
          }

          const pendingWithRetry = remainingEntries
            .filter(
              e =>
                e.status === 'pending' && typeof e.nextRetryAtMs === 'number',
            )
            .map(e => e.nextRetryAtMs as number);
          const nextScheduled =
            pendingWithRetry.length > 0
              ? Math.min(...pendingWithRetry)
              : earliestDeferredRetryMs;
          if (nextScheduled !== null && this.isOnlineFn()) {
            this.scheduleRetryTimer(resolvedUid, nextScheduled);
          }

          return {
            replayed,
            failed,
            remaining: remainingEntries.filter(e => e.status !== 'failed')
              .length,
          };
        } finally {
          this.inMemoryFlushActive = false;
          useOfflineOutboxStore.getState().setIsSyncing(false);
        }
      },
    );

    if (this.flushAgainRequested) {
      this.flushAgainRequested = false;
      if (this.isOnlineFn()) {
        return await this.flush(resolvedUid);
      }
    }

    return (
      lockResult.result ?? {
        replayed: 0,
        failed: 0,
        remaining: useOfflineOutboxStore.getState().pendingCount,
      }
    );
  }

  private scheduleRetryTimer(uid: string, targetMs: number): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
    }
    const delayMs = Math.max(250, targetMs - this.nowMsFn());
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.isOnlineFn()) {
        void this.flush(uid);
      }
    }, delayMs);
  }

  private computeNextRetryAtMs(attempts: number): number {
    const expDelay = Math.min(
      MAX_BACKOFF_MS,
      BASE_BACKOFF_MS * Math.pow(2, Math.max(0, attempts - 1)),
    );
    const jitter = Math.round(expDelay * 0.25 * this.randomFn());
    return this.nowMsFn() + expDelay + jitter;
  }

  private async processSingleEntry(
    entry: OfflineOutboxEntry,
  ): Promise<'replayed' | 'failed' | 'deferred'> {
    const syncingEntry: OfflineOutboxEntry = {
      ...entry,
      status: 'syncing',
    };
    await this.storage.put(syncingEntry);

    try {
      const result = await replayOutboxEntryToServer(
        syncingEntry,
        this.transport,
      );
      await this.storage.delete(syncingEntry.id);
      const reconciled = reconcileServerReplayResponse(
        syncingEntry,
        result,
        this.queryClient,
      );
      if (reconciled.reviewConflict) {
        useOfflineOutboxStore
          .getState()
          .addReviewConflict(reconciled.reviewConflict);
      }
      return 'replayed';
    } catch (error) {
      const httpStatus = extractHttpStatusFromError(error);
      const code = extractTrpcErrorCode(error);
      const message = extractErrorMessage(error);

      // Single silent token refresh + immediate retry on 401 UNAUTHORIZED
      if (httpStatus === 401 || code === 'UNAUTHORIZED') {
        const refreshed = await this.refreshAuthTokenFn();
        if (refreshed) {
          try {
            const retriedResult = await replayOutboxEntryToServer(
              syncingEntry,
              this.transport,
            );
            await this.storage.delete(syncingEntry.id);
            const reconciled = reconcileServerReplayResponse(
              syncingEntry,
              retriedResult,
              this.queryClient,
            );
            if (reconciled.reviewConflict) {
              useOfflineOutboxStore
                .getState()
                .addReviewConflict(reconciled.reviewConflict);
            }
            return 'replayed';
          } catch (retryErr) {
            const retryMsg = extractErrorMessage(retryErr);
            await this.storage.put({
              ...syncingEntry,
              attempts: syncingEntry.attempts + 1,
              status: 'failed',
              lastError: retryMsg,
              lastErrorCode: extractTrpcErrorCode(retryErr) ?? 'UNAUTHORIZED',
            });
            return 'failed';
          }
        }
        await this.storage.put({
          ...syncingEntry,
          attempts: syncingEntry.attempts + 1,
          status: 'failed',
          lastError: 'Please sign in again to sync this change.',
          lastErrorCode: 'UNAUTHORIZED',
        });
        return 'failed';
      }

      // Revoked library access (403 FORBIDDEN): purge all queued entries & cached library data
      if (httpStatus === 403 || code === 'FORBIDDEN') {
        await this.storage.deleteByLibraryId(
          syncingEntry.uid,
          syncingEntry.intent.libraryId,
        );
        purgeRevokedLibraryCache(
          syncingEntry.intent.libraryId,
          undefined,
          this.queryClient,
        );
        return 'replayed';
      }

      // Deleted book while offline (404 NOT_FOUND): discard dead entry, evict local book,
      // and preserve written review drafts so the user never loses prose
      if (httpStatus === 404 || code === 'NOT_FOUND') {
        await this.storage.delete(syncingEntry.id);
        const reconciled = reconcileNotFoundReplay(
          syncingEntry,
          this.queryClient,
        );
        if (reconciled.reviewConflict) {
          useOfflineOutboxStore
            .getState()
            .addReviewConflict(reconciled.reviewConflict);
        }
        return 'replayed';
      }

      // Transient network / rate-limit / gateway error: backoff + preserve FIFO
      if (isOfflineOrTransientError(error)) {
        const nextAttempts = syncingEntry.attempts + 1;
        await this.storage.put({
          ...syncingEntry,
          attempts: nextAttempts,
          status: 'pending',
          lastError: message,
          ...(code ? {lastErrorCode: code} : {}),
          nextRetryAtMs: this.computeNextRetryAtMs(nextAttempts),
        });
        return 'deferred';
      }

      // Permanent validation / precondition error (400 / 412 / 422)
      await this.storage.put({
        ...syncingEntry,
        attempts: syncingEntry.attempts + 1,
        status: 'failed',
        lastError: message,
        ...(code ? {lastErrorCode: code} : {}),
      });
      return 'failed';
    }
  }

  async retryFailedEntry(entryId: string): Promise<void> {
    const uid = this.getActiveUidFn();
    if (!uid) {
      return;
    }
    const entries = await this.storage.listByUid(uid);
    const target = entries.find(e => e.id === entryId);
    if (!target) {
      return;
    }
    const resetEntry: OfflineOutboxEntry = {
      ...target,
      status: 'pending',
      lastError: undefined,
      lastErrorCode: undefined,
      nextRetryAtMs: undefined,
    };
    await this.storage.put(resetEntry);
    await this.refreshSnapshot(uid);
    if (this.isOnlineFn()) {
      await this.flush(uid, {ignoreBackoff: true});
    }
  }

  async retryAllFailed(): Promise<void> {
    const uid = this.getActiveUidFn();
    if (!uid) {
      return;
    }
    const entries = await this.storage.listByUid(uid);
    const failed = entries.filter(e => e.status === 'failed');
    for (const entry of failed) {
      await this.storage.put({
        ...entry,
        status: 'pending',
        lastError: undefined,
        lastErrorCode: undefined,
        nextRetryAtMs: undefined,
      });
    }
    await this.refreshSnapshot(uid);
    if (this.isOnlineFn()) {
      await this.flush(uid, {ignoreBackoff: true});
    }
  }

  async discardEntry(entryId: string): Promise<void> {
    const uid = this.getActiveUidFn();
    await this.storage.delete(entryId);
    await this.refreshSnapshot(uid);
  }

  /**
   * Re-enqueues a superseded written review draft with `forceOverwrite: true`
   * when the user explicitly chooses "Keep My Offline Version" in the conflict dialog.
   */
  async forceOverwriteReviewConflict(noticeId: string): Promise<void> {
    const state = useOfflineOutboxStore.getState();
    const notice = state.reviewConflicts.find(n => n.id === noticeId);
    if (!notice || notice.reason !== 'superseded_by_newer_review') {
      return;
    }
    state.dismissReviewConflict(noticeId);
    await this.enqueueIntent(
      notice.uid,
      {
        kind: 'book_review',
        libraryId: notice.libraryId,
        bookId: notice.bookId,
        rating: notice.draftRating,
        text: notice.draftText,
        userName: notice.userName,
        bookTitle: notice.bookTitle,
        ...(notice.bookAuthor ? {bookAuthor: notice.bookAuthor} : {}),
        forceOverwrite: true,
      },
      {autoFlush: false},
    );
    if (this.isOnlineFn()) {
      await this.flush(notice.uid, {ignoreBackoff: true});
    }
  }

  async purgeLibraryEntries(uid: string, libraryId: string): Promise<number> {
    const removed = await this.storage.deleteByLibraryId(uid, libraryId);
    if (removed > 0) {
      await this.refreshSnapshot(uid);
    }
    return removed;
  }

  async clearForUid(uid?: string): Promise<void> {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    await this.storage.clearByUid(uid);
    const store = useOfflineOutboxStore.getState();
    if (!uid || store.activeUid === uid) {
      store.reset();
    } else {
      store.clearReviewConflicts(uid);
    }
  }
}

export const offlineOutboxCoordinator = new OutboxCoordinator();

let lifecycleInitialized = false;

/**
 * Wires global offline outbox triggers idempotently:
 * - Sign-out / account-switch atomic teardown via `registerClientCacheResetHandler`
 * - Library revocation / deletion cleanup via `registerLibraryCacheEvictionHandler`
 * - Post-IDB shard restore overlay re-application via `subscribeToQueryCacheRestore`
 * - Auth resolution, `window` `online`, and `visibilitychange` replay triggers
 */
export function initOfflineOutboxLifecycle(): () => void {
  if (lifecycleInitialized) {
    return () => {};
  }
  lifecycleInitialized = true;

  const unsubReset = registerClientCacheResetHandler(uid => {
    void offlineOutboxCoordinator.clearForUid(uid);
  });

  const unsubEvict = registerLibraryCacheEvictionHandler(libraryId => {
    const uid = defaultGetActiveUid();
    if (uid) {
      void offlineOutboxCoordinator.purgeLibraryEntries(uid, libraryId);
    }
  });

  const unsubRestore = registerPostHydrationOverlayHandler(() => {
    const uid = defaultGetActiveUid();
    if (uid) {
      void offlineOutboxCoordinator.reapplyPendingOverlays(uid);
      void offlineOutboxCoordinator.refreshShareTargetIndicator();
    }
  });

  let lastHydratedUid: string | null = null;
  const unsubAuth =
    typeof useAuthStore.subscribe === 'function'
      ? useAuthStore.subscribe(state => {
          const uid = state.user?.uid ?? null;
          if (!uid) {
            lastHydratedUid = null;
            return;
          }
          if (uid !== lastHydratedUid) {
            lastHydratedUid = uid;
            void offlineOutboxCoordinator.hydrateForUid(uid);
          } else if (!state.isOptimisticShell && state.isLiveAuthVerified) {
            // Live Firebase JWT just became ready after optimistic shell boot -> flush now
            void offlineOutboxCoordinator.flush(uid);
          }
        })
      : () => {};

  const handleOnline = () => {
    const uid = defaultGetActiveUid();
    if (uid) {
      void offlineOutboxCoordinator.flush(uid, {ignoreBackoff: true});
    }
  };

  const handleVisibilityChange = () => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      defaultIsOnline()
    ) {
      const uid = defaultGetActiveUid();
      if (uid) {
        void offlineOutboxCoordinator.flush(uid);
      }
      void offlineOutboxCoordinator.refreshShareTargetIndicator();
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  // Kick off initial hydration if a snapshot UID is already present
  const initialUid = defaultGetActiveUid();
  if (initialUid) {
    lastHydratedUid = initialUid;
    void offlineOutboxCoordinator.hydrateForUid(initialUid);
  }

  return () => {
    lifecycleInitialized = false;
    unsubReset();
    unsubEvict();
    unsubRestore();
    unsubAuth();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };
}
