import {QueryClient} from '@tanstack/react-query';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import {useOfflineOutboxStore} from '../../stores/offlineOutboxStore';
import {
  mutateBookReviewOfflineAware,
  mutateReadingProgressOfflineAware,
} from './offlineReadingMutations';
import {OutboxCoordinator} from './outboxEngine';
import {InMemoryOutboxStorage} from './outboxStorage';
import type {OutboxWireTransport} from './outboxTranslators';

describe('offlineReadingMutations', () => {
  let storage: InMemoryOutboxStorage;
  let queryClient: QueryClient;

  beforeEach(() => {
    storage = new InMemoryOutboxStorage();
    queryClient = new QueryClient();
    useEntityCacheStore.getState().clearAllEntities();
    useOfflineOutboxStore.getState().reset();
  });

  it('queues directly when offline without invoking network transport', async () => {
    const transport: OutboxWireTransport = {
      upsertReadingState: vi.fn(),
      upsertReview: vi.fn(),
    };
    const coordinator = new OutboxCoordinator({
      storage,
      queryClient,
      transport,
      isOnline: () => false,
      getActiveUid: () => 'u1',
    });

    const res = await mutateReadingProgressOfflineAware(
      {
        libraryId: 'lib-1',
        bookId: 'book-1',
        status: 'reading',
        bookTitle: 'Piranesi',
      },
      {uid: 'u1', coordinator, transport, queryClient},
    );

    expect(res.queuedOffline).toBe(true);
    expect(transport.upsertReadingState).not.toHaveBeenCalled();
    expect(await storage.listByUid('u1')).toHaveLength(1);
  });

  it('falls back to outbox transparently on mid-flight network drop and rethrows 400 errors', async () => {
    const transport: OutboxWireTransport = {
      upsertReadingState: vi
        .fn()
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValueOnce({
          data: {code: 'BAD_REQUEST', httpStatus: 400},
          message: 'Bad input',
        }),
      upsertReview: vi.fn().mockRejectedValueOnce({
        data: {code: 'SERVICE_UNAVAILABLE', httpStatus: 503},
      }),
    };
    const coordinator = new OutboxCoordinator({
      storage,
      queryClient,
      transport,
      isOnline: () => true,
      getActiveUid: () => 'u1',
    });

    const droppedStatus = await mutateReadingProgressOfflineAware(
      {
        libraryId: 'lib-1',
        bookId: 'book-1',
        status: 'finished',
      },
      {uid: 'u1', coordinator, transport, queryClient},
    );
    expect(droppedStatus.queuedOffline).toBe(true);

    const droppedReview = await mutateBookReviewOfflineAware(
      {
        libraryId: 'lib-1',
        bookId: 'book-1',
        rating: 5,
        text: 'Saved during drop',
        userName: 'Ada',
      },
      {uid: 'u1', coordinator, transport, queryClient},
    );
    expect(droppedReview.queuedOffline).toBe(true);
    expect(await storage.listByUid('u1')).toHaveLength(2);

    await expect(
      mutateReadingProgressOfflineAware(
        {
          libraryId: 'lib-1',
          bookId: 'book-other',
          status: 'reading',
        },
        {uid: 'u1', coordinator, transport, queryClient},
      ),
    ).rejects.toMatchObject({
      data: {code: 'BAD_REQUEST', httpStatus: 400},
    });
  });
});
