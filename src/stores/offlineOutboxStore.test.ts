import {beforeEach, describe, expect, it} from 'vitest';
import {coalesceOutboxEntry} from '../lib/offline-outbox';
import {useOfflineOutboxStore} from './offlineOutboxStore';

describe('offlineOutboxStore', () => {
  beforeEach(() => {
    useOfflineOutboxStore.getState().reset();
  });

  it('derives pendingCount and failedItems from snapshots', () => {
    const pending = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-1',
        status: 'reading',
      },
      mutationId: 'm1',
    });
    const failed = {
      ...coalesceOutboxEntry(null, {
        uid: 'u1',
        intent: {
          kind: 'book_review',
          libraryId: 'lib-1',
          bookId: 'book-2',
          rating: 4,
          text: 'Draft note',
          userName: 'Ada',
        },
        mutationId: 'm2',
      }),
      status: 'failed' as const,
      lastError: 'Validation failed',
    };

    useOfflineOutboxStore.getState().setSnapshot('u1', [pending, failed]);

    const state = useOfflineOutboxStore.getState();
    expect(state.activeUid).toBe('u1');
    expect(state.pendingCount).toBe(1);
    expect(state.failedItems).toHaveLength(1);
    expect(state.failedItems[0]?.id).toBe('m2');
  });

  it('deduplicates review conflicts by book and clears cleanly by uid', () => {
    useOfflineOutboxStore.getState().addReviewConflict({
      id: 'c1',
      uid: 'u1',
      libraryId: 'lib-1',
      bookId: 'book-1',
      bookTitle: 'Piranesi',
      draftRating: 4,
      draftText: 'First draft',
      userName: 'Ada',
      reason: 'superseded_by_newer_review',
      detectedAt: '2026-05-01T10:00:00.000Z',
    });
    useOfflineOutboxStore.getState().addReviewConflict({
      id: 'c2',
      uid: 'u1',
      libraryId: 'lib-1',
      bookId: 'book-1',
      bookTitle: 'Piranesi',
      draftRating: 5,
      draftText: 'Second draft',
      userName: 'Ada',
      reason: 'book_deleted',
      detectedAt: '2026-05-01T10:05:00.000Z',
    });

    expect(useOfflineOutboxStore.getState().reviewConflicts).toHaveLength(1);
    expect(useOfflineOutboxStore.getState().reviewConflicts[0]?.id).toBe('c2');

    useOfflineOutboxStore.getState().dismissReviewConflict('c2');
    expect(useOfflineOutboxStore.getState().reviewConflicts).toEqual([]);
  });
});
