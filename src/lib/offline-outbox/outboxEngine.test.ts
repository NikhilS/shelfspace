import {QueryClient} from '@tanstack/react-query';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import {useOfflineOutboxStore} from '../../stores/offlineOutboxStore';
import {OutboxCoordinator, isOfflineOrTransientError} from './outboxEngine';
import {InMemoryOutboxStorage} from './outboxStorage';
import type {OutboxWireTransport} from './outboxTranslators';

function createMockTrpcError(
  message: string,
  code: string,
  httpStatus: number,
): Error & {data: {code: string; httpStatus: number}} {
  return Object.assign(new Error(message), {
    data: {code, httpStatus},
  });
}

describe('OutboxCoordinator', () => {
  let storage: InMemoryOutboxStorage;
  let queryClient: QueryClient;

  beforeEach(() => {
    storage = new InMemoryOutboxStorage();
    queryClient = new QueryClient();
    useEntityCacheStore.getState().clearAllEntities();
    useOfflineOutboxStore.getState().reset();
  });

  it('queues offline mutations, coalesces per book, and drains FIFO on reconnect', async () => {
    let online = false;
    const callOrder: string[] = [];
    const transport: OutboxWireTransport = {
      upsertReadingState: vi
        .fn<OutboxWireTransport['upsertReadingState']>()
        .mockImplementation(async input => {
          callOrder.push(`status:${input.bookId}:${input.status}`);
          return {
            success: true as const,
            status: input.status,
            applied: true,
          };
        }),
      upsertReview: vi
        .fn<OutboxWireTransport['upsertReview']>()
        .mockImplementation(async input => {
          callOrder.push(`review:${input.bookId}:${input.text}`);
          return {
            id: 'u1',
            userId: 'u1',
            userName: 'Ada',
            rating: input.rating ?? 5,
            text: input.text,
            createdAt: '2026-05-01T10:10:00.000Z',
            applied: true,
          };
        }),
    };

    let clockMs = Date.parse('2026-05-01T10:00:00.000Z');
    const coordinator = new OutboxCoordinator({
      storage,
      queryClient,
      transport,
      isOnline: () => online,
      getActiveUid: () => 'u1',
      nowMs: () => clockMs,
      random: () => 0,
    });

    await coordinator.enqueueIntent('u1', {
      kind: 'reading_progress',
      libraryId: 'lib-1',
      bookId: 'book-1',
      status: 'reading',
      bookTitle: 'Piranesi',
    });
    clockMs += 1000;
    await coordinator.enqueueIntent('u1', {
      kind: 'reading_progress',
      libraryId: 'lib-1',
      bookId: 'book-1',
      status: 'finished',
      bookTitle: 'Piranesi',
    });
    clockMs += 1000;
    await coordinator.enqueueIntent('u1', {
      kind: 'book_review',
      libraryId: 'lib-1',
      bookId: 'book-1',
      rating: 5,
      text: 'Offline note',
      userName: 'Ada',
      bookTitle: 'Piranesi',
    });

    expect(useOfflineOutboxStore.getState().pendingCount).toBe(2);

    online = true;
    const summary = await coordinator.flush('u1');
    expect(summary).toEqual({replayed: 2, failed: 0, remaining: 0});
    expect(callOrder).toEqual([
      'status:book-1:finished',
      'review:book-1:Offline note',
    ]);
    expect(useOfflineOutboxStore.getState().pendingCount).toBe(0);
  });

  it('retries once on 401 after forced token refresh, backs off on 503, and purges library on 403', async () => {
    const refreshAuthToken = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValue(true);
    let attempts401 = 0;
    const transport: OutboxWireTransport = {
      upsertReadingState: vi
        .fn<OutboxWireTransport['upsertReadingState']>()
        .mockImplementation(async input => {
          if (input.bookId === 'book-401') {
            attempts401 += 1;
            if (attempts401 === 1) {
              throw createMockTrpcError('Expired JWT', 'UNAUTHORIZED', 401);
            }
            return {
              success: true as const,
              status: input.status,
              applied: true,
            };
          }
          if (input.bookId === 'book-403') {
            throw createMockTrpcError('Forbidden', 'FORBIDDEN', 403);
          }
          if (input.bookId === 'book-503') {
            throw createMockTrpcError('Warming up', 'SERVICE_UNAVAILABLE', 503);
          }
          return {
            success: true as const,
            status: input.status,
            applied: true,
          };
        }),
      upsertReview: vi.fn<OutboxWireTransport['upsertReview']>(),
    };

    let clockMs = Date.parse('2026-05-01T10:00:00.000Z');
    const coordinator = new OutboxCoordinator({
      storage,
      queryClient,
      transport,
      isOnline: () => true,
      getActiveUid: () => 'u1',
      refreshAuthToken,
      nowMs: () => clockMs,
      random: () => 0,
    });

    await coordinator.enqueueIntent(
      'u1',
      {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-401',
        status: 'reading',
      },
      {autoFlush: false},
    );
    clockMs += 1000;
    await coordinator.enqueueIntent(
      'u1',
      {
        kind: 'reading_progress',
        libraryId: 'lib-revoked',
        bookId: 'book-403',
        status: 'finished',
      },
      {autoFlush: false},
    );
    clockMs += 1000;
    await coordinator.enqueueIntent(
      'u1',
      {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-503',
        status: 'want_to_read',
      },
      {autoFlush: false},
    );

    const summary = await coordinator.flush('u1');
    expect(refreshAuthToken).toHaveBeenCalledTimes(1);
    expect(summary.replayed).toBe(2);
    expect(summary.remaining).toBe(1);
    const remaining = await storage.listByUid('u1');
    expect(remaining[0]?.intent.bookId).toBe('book-503');
    expect(remaining[0]?.status).toBe('pending');
    expect(remaining[0]?.attempts).toBe(1);
    expect(remaining[0]?.nextRetryAtMs).toBeGreaterThan(
      Date.parse('2026-05-01T10:00:00.000Z'),
    );
  });

  it('marks 400 validation errors as failed and preserves review drafts on 404 NOT_FOUND', async () => {
    const transport: OutboxWireTransport = {
      upsertReadingState: vi
        .fn<OutboxWireTransport['upsertReadingState']>()
        .mockRejectedValue(
          createMockTrpcError('Invalid status payload', 'BAD_REQUEST', 400),
        ),
      upsertReview: vi
        .fn<OutboxWireTransport['upsertReview']>()
        .mockRejectedValue(
          createMockTrpcError('Book not found', 'NOT_FOUND', 404),
        ),
    };

    const coordinator = new OutboxCoordinator({
      storage,
      queryClient,
      transport,
      isOnline: () => true,
      getActiveUid: () => 'u1',
    });

    await coordinator.enqueueIntent(
      'u1',
      {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-bad',
        status: 'reading',
        bookTitle: 'Bad Payload Book',
      },
      {autoFlush: false},
    );
    await coordinator.enqueueIntent(
      'u1',
      {
        kind: 'book_review',
        libraryId: 'lib-1',
        bookId: 'book-gone',
        rating: 5,
        text: 'Long offline review that must not be lost',
        userName: 'Ada',
        bookTitle: 'Gone Book',
      },
      {autoFlush: false},
    );

    const summary = await coordinator.flush('u1');
    expect(summary.failed).toBe(1);
    expect(summary.replayed).toBe(1);
    expect(useOfflineOutboxStore.getState().failedItems).toHaveLength(1);
    expect(useOfflineOutboxStore.getState().reviewConflicts).toHaveLength(1);
    expect(useOfflineOutboxStore.getState().reviewConflicts[0]?.reason).toBe(
      'book_deleted',
    );
  });

  it('supports force-overwrite resolution for superseded reviews and classifies transient errors accurately', async () => {
    const transport: OutboxWireTransport = {
      upsertReadingState: vi.fn<OutboxWireTransport['upsertReadingState']>(),
      upsertReview: vi
        .fn<OutboxWireTransport['upsertReview']>()
        .mockResolvedValue({
          id: 'u1',
          userId: 'u1',
          userName: 'Ada',
          rating: 5,
          text: 'Forced offline version',
          createdAt: '2026-05-01T11:00:00.000Z',
          applied: true,
        }),
    };

    const coordinator = new OutboxCoordinator({
      storage,
      queryClient,
      transport,
      isOnline: () => true,
      getActiveUid: () => 'u1',
    });

    useOfflineOutboxStore.getState().addReviewConflict({
      id: 'notice-1',
      uid: 'u1',
      libraryId: 'lib-1',
      bookId: 'book-1',
      bookTitle: 'Piranesi',
      draftRating: 5,
      draftText: 'Forced offline version',
      userName: 'Ada',
      reason: 'superseded_by_newer_review',
      detectedAt: '2026-05-01T10:30:00.000Z',
    });

    await coordinator.forceOverwriteReviewConflict('notice-1');
    expect(useOfflineOutboxStore.getState().reviewConflicts).toEqual([]);
    expect(transport.upsertReview).toHaveBeenCalledWith(
      expect.objectContaining({
        forceOverwrite: true,
        text: 'Forced offline version',
      }),
    );

    expect(isOfflineOrTransientError(new TypeError('Failed to fetch'))).toBe(
      true,
    );
    expect(isOfflineOrTransientError({data: {httpStatus: 503}})).toBe(true);
    expect(isOfflineOrTransientError({data: {httpStatus: 400}})).toBe(false);
  });
});
