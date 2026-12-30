import type {QueryClient} from '@tanstack/react-query';
import {auth} from '../../firebase';
import {useAuthStore} from '../../stores/authStore';
import {useOfflineOutboxStore} from '../../stores/offlineOutboxStore';
import {
  getActivePersistenceUid,
  queryClient as defaultQueryClient,
} from '../queryClient';
import type {ReadingStatusCacheUtils} from '../reading-status-cache';
import {
  createClientMutationId,
  type BookReviewIntent,
  type OfflineOutboxEntry,
  type ReadingProgressIntent,
  type ReviewConflictNotice,
} from './intents';
import {
  isOfflineOrTransientError,
  offlineOutboxCoordinator,
  type OutboxCoordinator,
} from './outboxEngine';
import {
  defaultOutboxWireTransport,
  reconcileServerReplayResponse,
  replayOutboxEntryToServer,
  type OutboxWireTransport,
  type ReviewUpsertServerResponse,
  type UpsertReadingStateServerResponse,
} from './outboxTranslators';

function resolveCurrentUid(explicitUid?: string): string | null {
  if (explicitUid) {
    return explicitUid;
  }
  const authUid = auth?.currentUser?.uid ?? useAuthStore.getState().user?.uid;
  if (authUid) {
    return authUid;
  }
  const persistenceUid = getActivePersistenceUid();
  return persistenceUid && persistenceUid !== 'anon' ? persistenceUid : null;
}

export interface OfflineReadingProgressResult {
  queuedOffline: boolean;
  mutationId: string;
  response?: UpsertReadingStateServerResponse;
}

export interface OfflineBookReviewResult {
  queuedOffline: boolean;
  mutationId: string;
  response?: ReviewUpsertServerResponse;
  reviewConflict?: ReviewConflictNotice;
}

export interface OfflineMutationContext {
  uid?: string;
  utils?: ReadingStatusCacheUtils;
  coordinator?: OutboxCoordinator;
  transport?: OutboxWireTransport;
  queryClient?: QueryClient;
  skipLocalOverlay?: boolean;
}

/**
 * Executes a single-book personal reading-state mutation (`status`, `rating`,
 * `readMarker`, or swipe skip) with transparent offline outbox durability:
 * - Offline (or when an earlier outbox entry for the same book is still pending):
 *   coalesces into IndexedDB outbox + applies local cache overlay immediately.
 * - Online: dispatches directly with causal `clientMutationId` + `clientUpdatedAt`,
 *   falling back seamlessly into the outbox on mid-flight network/gateway drops.
 */
export async function mutateReadingProgressOfflineAware(
  intent: Omit<ReadingProgressIntent, 'kind'>,
  context?: OfflineMutationContext,
): Promise<OfflineReadingProgressResult> {
  const coordinator = context?.coordinator ?? offlineOutboxCoordinator;
  const transport = context?.transport ?? defaultOutboxWireTransport;
  const queryClient = context?.queryClient ?? defaultQueryClient;
  const uid = resolveCurrentUid(context?.uid);
  const fullIntent: ReadingProgressIntent = {
    kind: 'reading_progress',
    ...intent,
  };
  const mutationId = createClientMutationId();
  const clientUpdatedAt = new Date().toISOString();

  const shouldQueueFirst =
    !coordinator.isOnline() ||
    (uid !== null &&
      (await coordinator.hasPendingForDedupeKey(uid, fullIntent)));

  if (shouldQueueFirst && uid) {
    const entry = await coordinator.enqueueIntent(uid, fullIntent, {
      utils: context?.utils,
      clientMutationId: mutationId,
      clientUpdatedAt,
      skipLocalOverlay: context?.skipLocalOverlay,
      autoFlush: coordinator.isOnline(),
    });
    return {queuedOffline: true, mutationId: entry.id};
  }

  const syntheticEntry: OfflineOutboxEntry = {
    schemaVersion: 1,
    id: mutationId,
    uid: uid ?? 'anon',
    dedupeKey: `${uid ?? 'anon'}::reading_progress::${fullIntent.libraryId}::${fullIntent.bookId}`,
    intent: fullIntent,
    createdAt: clientUpdatedAt,
    clientUpdatedAt,
    attempts: 0,
    status: 'syncing',
  };

  try {
    const result = await replayOutboxEntryToServer(syntheticEntry, transport);
    if (result.kind !== 'reading_progress') {
      throw new Error('Unexpected reading progress response shape');
    }
    reconcileServerReplayResponse(
      syntheticEntry,
      result,
      queryClient,
      context?.utils,
    );
    return {
      queuedOffline: false,
      mutationId,
      response: result.response,
    };
  } catch (error) {
    if (uid && isOfflineOrTransientError(error)) {
      const entry = await coordinator.enqueueIntent(uid, fullIntent, {
        utils: context?.utils,
        clientMutationId: mutationId,
        clientUpdatedAt,
        skipLocalOverlay: context?.skipLocalOverlay,
        autoFlush: false,
      });
      return {queuedOffline: true, mutationId: entry.id};
    }
    throw error;
  }
}

/**
 * Executes a single-book personal review upsert (`reviews.upsert`) with
 * transparent offline outbox durability and conflict detection.
 */
export async function mutateBookReviewOfflineAware(
  intent: Omit<BookReviewIntent, 'kind'>,
  context?: OfflineMutationContext,
): Promise<OfflineBookReviewResult> {
  const coordinator = context?.coordinator ?? offlineOutboxCoordinator;
  const transport = context?.transport ?? defaultOutboxWireTransport;
  const queryClient = context?.queryClient ?? defaultQueryClient;
  const uid = resolveCurrentUid(context?.uid);
  const fullIntent: BookReviewIntent = {
    kind: 'book_review',
    ...intent,
  };
  const mutationId = createClientMutationId();
  const clientUpdatedAt = new Date().toISOString();

  const shouldQueueFirst =
    !coordinator.isOnline() ||
    (uid !== null &&
      (await coordinator.hasPendingForDedupeKey(uid, fullIntent)));

  if (shouldQueueFirst && uid) {
    const entry = await coordinator.enqueueIntent(uid, fullIntent, {
      utils: context?.utils,
      clientMutationId: mutationId,
      clientUpdatedAt,
      skipLocalOverlay: context?.skipLocalOverlay,
      autoFlush: coordinator.isOnline(),
    });
    return {queuedOffline: true, mutationId: entry.id};
  }

  const syntheticEntry: OfflineOutboxEntry = {
    schemaVersion: 1,
    id: mutationId,
    uid: uid ?? 'anon',
    dedupeKey: `${uid ?? 'anon'}::book_review::${fullIntent.libraryId}::${fullIntent.bookId}`,
    intent: fullIntent,
    createdAt: clientUpdatedAt,
    clientUpdatedAt,
    attempts: 0,
    status: 'syncing',
  };

  try {
    const result = await replayOutboxEntryToServer(syntheticEntry, transport);
    if (result.kind !== 'book_review') {
      throw new Error('Unexpected book review response shape');
    }
    const reconciled = reconcileServerReplayResponse(
      syntheticEntry,
      result,
      queryClient,
      context?.utils,
    );
    if (reconciled.reviewConflict) {
      useOfflineOutboxStore
        .getState()
        .addReviewConflict(reconciled.reviewConflict);
    }
    return {
      queuedOffline: false,
      mutationId,
      response: result.response,
      ...(reconciled.reviewConflict
        ? {reviewConflict: reconciled.reviewConflict}
        : {}),
    };
  } catch (error) {
    if (uid && isOfflineOrTransientError(error)) {
      const entry = await coordinator.enqueueIntent(uid, fullIntent, {
        utils: context?.utils,
        clientMutationId: mutationId,
        clientUpdatedAt,
        skipLocalOverlay: context?.skipLocalOverlay,
        autoFlush: false,
      });
      return {queuedOffline: true, mutationId: entry.id};
    }
    throw error;
  }
}
