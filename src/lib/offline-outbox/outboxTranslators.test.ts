import {QueryClient} from '@tanstack/react-query';
import {getQueryKey} from '@trpc/react-query';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import {trpc} from '../trpc';
import {coalesceOutboxEntry} from './intents';
import {
  applyOutboxEntryToLocalCache,
  reconcileNotFoundReplay,
  reconcileServerReplayResponse,
  replayOutboxEntryToServer,
  type OutboxWireTransport,
} from './outboxTranslators';

describe('offline-outbox translators', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient();
    useEntityCacheStore.getState().clearAllEntities();
  });

  it('applies reading_progress and book_review entries to QueryClient & EntityCacheStore', () => {
    const bookKey = getQueryKey(
      trpc.books.get,
      {libraryId: 'lib-1', bookId: 'book-1'},
      'query',
    );
    queryClient.setQueryData(bookKey, {
      id: 'book-1',
      libraryId: 'lib-1',
      title: 'Piranesi',
      author: 'Susanna Clarke',
      readingStatus: 'unset',
      format: 'physical',
      addedAt: '2026-01-01T00:00:00.000Z',
    });

    const progressEntry = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-1',
        status: 'reading',
        bookTitle: 'Piranesi',
        bookAuthor: 'Susanna Clarke',
      },
      nowIso: '2026-05-01T10:00:00.000Z',
      mutationId: 'm-prog-1',
    });
    applyOutboxEntryToLocalCache(progressEntry, queryClient);

    const patchedBook = queryClient.getQueryData(bookKey) as {
      readingStatus?: string;
    };
    expect(patchedBook.readingStatus).toBe('reading');

    const reviewEntry = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'book_review',
        libraryId: 'lib-1',
        bookId: 'book-1',
        rating: 5,
        text: 'Stunning architecture of solitude.',
        userName: 'Ada',
        bookTitle: 'Piranesi',
      },
      nowIso: '2026-05-01T10:02:00.000Z',
      mutationId: 'm-rev-1',
    });
    applyOutboxEntryToLocalCache(reviewEntry, queryClient);

    const reviewsKey = getQueryKey(
      trpc.reviews.list,
      {libraryId: 'lib-1', bookId: 'book-1'},
      'query',
    );
    const cachedReviews = queryClient.getQueryData(reviewsKey) as {
      reviews: Array<{text: string; rating: number}>;
    };
    expect(cachedReviews.reviews[0]?.text).toBe(
      'Stunning architecture of solitude.',
    );
    expect(cachedReviews.reviews[0]?.rating).toBe(5);
  });

  it('forwards causal metadata to wire transport and emits review conflict notice on superseded review', async () => {
    const transport: OutboxWireTransport = {
      upsertReadingState: vi.fn().mockResolvedValue({
        success: true,
        status: 'finished',
        applied: false,
        conflictOutcome: 'superseded',
      }),
      upsertReview: vi.fn().mockResolvedValue({
        id: 'u1',
        userId: 'u1',
        userName: 'Ada',
        rating: 4,
        text: 'Newer server review from phone',
        createdAt: '2026-05-01T12:00:00.000Z',
        applied: false,
        conflictOutcome: 'superseded_by_newer_review',
      }),
    };

    const reviewEntry = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'book_review',
        libraryId: 'lib-1',
        bookId: 'book-1',
        rating: 5,
        text: 'My offline tablet draft',
        userName: 'Ada',
        bookTitle: 'Piranesi',
      },
      nowIso: '2026-05-01T10:00:00.000Z',
      mutationId: 'm-rev-conflict',
    });

    const wireRes = await replayOutboxEntryToServer(reviewEntry, transport);
    expect(transport.upsertReview).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      bookId: 'book-1',
      rating: 5,
      text: 'My offline tablet draft',
      clientMutationId: 'm-rev-conflict',
      clientUpdatedAt: '2026-05-01T10:00:00.000Z',
    });

    const reconciled = reconcileServerReplayResponse(
      reviewEntry,
      wireRes,
      queryClient,
    );
    expect(reconciled.reviewConflict).toMatchObject({
      libraryId: 'lib-1',
      bookId: 'book-1',
      bookTitle: 'Piranesi',
      draftText: 'My offline tablet draft',
      draftRating: 5,
      reason: 'superseded_by_newer_review',
    });
  });

  it('evicts deleted book on NOT_FOUND and preserves written review draft', () => {
    const reviewEntry = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'book_review',
        libraryId: 'lib-1',
        bookId: 'book-deleted',
        rating: 5,
        text: 'Preserved notes on deleted book',
        userName: 'Ada',
        bookTitle: 'Deleted Monograph',
      },
      nowIso: '2026-05-01T10:00:00.000Z',
      mutationId: 'm-rev-del',
    });

    const result = reconcileNotFoundReplay(reviewEntry, queryClient);
    expect(result.reviewConflict).toMatchObject({
      bookId: 'book-deleted',
      bookTitle: 'Deleted Monograph',
      draftText: 'Preserved notes on deleted book',
      reason: 'book_deleted',
    });

    const statusEntry = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-deleted',
        status: 'finished',
      },
      mutationId: 'm-stat-del',
    });
    expect(
      reconcileNotFoundReplay(statusEntry, queryClient).reviewConflict,
    ).toBeUndefined();
  });
});
