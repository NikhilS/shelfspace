import {describe, expect, it} from 'vitest';
import {coalesceOutboxEntry} from './intents';
import {decodeOutboxEntry, encodeOutboxEntry} from './outboxCodec';

describe('offline-outbox codec', () => {
  it('encodes and decodes valid reading_progress and book_review entries', () => {
    const progress = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-1',
        status: 'reading',
        rating: 5,
      },
      nowIso: '2026-05-01T10:00:00.000Z',
      mutationId: 'mut-1',
    });
    const encodedProgress = encodeOutboxEntry(progress);
    expect(decodeOutboxEntry(encodedProgress)).toEqual(encodedProgress);

    const review = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'book_review',
        libraryId: 'lib-1',
        bookId: 'book-1',
        rating: 5,
        text: 'Luminous prose',
        userName: 'Ada',
      },
      nowIso: '2026-05-01T10:01:00.000Z',
      mutationId: 'mut-2',
    });
    const encodedReview = encodeOutboxEntry(review);
    expect(decodeOutboxEntry(encodedReview)).toEqual(encodedReview);
  });

  it('returns null for corrupted, future-version, or drift-contaminated records', () => {
    expect(decodeOutboxEntry(null)).toBeNull();
    expect(decodeOutboxEntry({schemaVersion: 99, id: 'bad'})).toBeNull();
    expect(
      decodeOutboxEntry({
        schemaVersion: 1,
        id: 'mut-1',
        uid: 'u1',
        dedupeKey: 'u1::book_review::lib-1::book-1',
        intent: {
          kind: 'book_review',
          libraryId: 'lib-1',
          bookId: 'book-1',
          rating: 7,
          text: 'Out of bounds rating',
          userName: 'Ada',
        },
        createdAt: '2026-05-01T10:00:00.000Z',
        clientUpdatedAt: '2026-05-01T10:00:00.000Z',
        attempts: 0,
        status: 'pending',
      }),
    ).toBeNull();
    expect(
      decodeOutboxEntry({
        schemaVersion: 1,
        id: 'mut-2',
        uid: 'u1',
        dedupeKey: 'u1::reading_progress::lib-1::book-1',
        intent: {
          kind: 'reading_progress',
          libraryId: 'lib-1',
          bookId: 'book-1',
          status: 'reading',
        },
        createdAt: '2026-05-01T10:00:00.000Z',
        clientUpdatedAt: '2026-05-01T10:00:00.000Z',
        attempts: 0,
        status: 'pending',
        unexpectedShadowField: true,
      }),
    ).toBeNull();
  });
});
