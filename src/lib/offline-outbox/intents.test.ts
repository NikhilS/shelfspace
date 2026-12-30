import {describe, expect, it} from 'vitest';
import {
  OFFLINE_OUTBOX_SCHEMA_VERSION,
  coalesceOutboxEntry,
  computeOutboxDedupeKey,
  createClientMutationId,
} from './intents';

describe('offline-outbox intents & coalescing', () => {
  it('generates unique client mutation IDs', () => {
    const a = createClientMutationId();
    const b = createClientMutationId();
    expect(a.length).toBeGreaterThan(8);
    expect(a).not.toBe(b);
  });

  it('isolates dedupe keys by uid, kind, libraryId, and bookId', () => {
    const progressKey = computeOutboxDedupeKey('u1', {
      kind: 'reading_progress',
      libraryId: 'lib-1',
      bookId: 'book-1',
    });
    const reviewKey = computeOutboxDedupeKey('u1', {
      kind: 'book_review',
      libraryId: 'lib-1',
      bookId: 'book-1',
    });
    const otherUserKey = computeOutboxDedupeKey('u2', {
      kind: 'reading_progress',
      libraryId: 'lib-1',
      bookId: 'book-1',
    });

    expect(progressKey).not.toBe(reviewKey);
    expect(progressKey).not.toBe(otherUserKey);
  });

  it('coalesces want_to_read -> reading -> finished while preserving intermediate startedAt', () => {
    const t1 = '2026-05-01T10:00:00.000Z';
    const t2 = '2026-05-01T10:05:00.000Z';
    const t3 = '2026-05-01T10:15:00.000Z';

    const e1 = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-1',
        status: 'want_to_read',
        bookTitle: 'Piranesi',
      },
      nowIso: t1,
      mutationId: 'mut-1',
    });
    expect(e1.schemaVersion).toBe(OFFLINE_OUTBOX_SCHEMA_VERSION);
    expect(e1.createdAt).toBe(t1);

    const e2 = coalesceOutboxEntry(e1, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-1',
        status: 'reading',
        rating: 4,
      },
      nowIso: t2,
      mutationId: 'mut-2',
    });
    expect(e2.id).toBe('mut-2');
    expect(e2.createdAt).toBe(t1);
    expect(e2.clientUpdatedAt).toBe(t2);
    expect(e2.intent.kind).toBe('reading_progress');
    if (e2.intent.kind === 'reading_progress') {
      expect(e2.intent.startedAt).toBe(t2);
      expect(e2.intent.rating).toBe(4);
      expect(e2.intent.bookTitle).toBe('Piranesi');
    }

    const e3 = coalesceOutboxEntry(e2, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-1',
        status: 'finished',
      },
      nowIso: t3,
      mutationId: 'mut-3',
    });
    expect(e3.id).toBe('mut-3');
    expect(e3.createdAt).toBe(t1);
    expect(e3.clientUpdatedAt).toBe(t3);
    if (e3.intent.kind === 'reading_progress') {
      expect(e3.intent.status).toBe('finished');
      expect(e3.intent.startedAt).toBe(t2);
      expect(e3.intent.finishedAt).toBe(t3);
      expect(e3.intent.readMarker).toBe('manual');
      expect(e3.intent.rating).toBe(4);
    }
  });

  it('enforces finishedAt: null for bulk-marked reads and resets dates on unset', () => {
    const t1 = '2026-05-01T10:00:00.000Z';
    const bulkEntry = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-2',
        status: 'finished',
        readMarker: 'bulk',
        isSwipeDecision: true,
      },
      nowIso: t1,
      mutationId: 'mut-bulk',
    });
    if (bulkEntry.intent.kind === 'reading_progress') {
      expect(bulkEntry.intent.readMarker).toBe('bulk');
      expect(bulkEntry.intent.finishedAt).toBeNull();
    }

    const cleared = coalesceOutboxEntry(bulkEntry, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-2',
        status: 'unset',
      },
      nowIso: '2026-05-01T10:01:00.000Z',
      mutationId: 'mut-clear',
    });
    if (cleared.intent.kind === 'reading_progress') {
      expect(cleared.intent.status).toBe('unset');
      expect(cleared.intent.startedAt).toBeNull();
      expect(cleared.intent.finishedAt).toBeNull();
      expect(cleared.intent.readMarker).toBeNull();
    }
  });

  it('coalesces swipe skip intents without clobbering existing status intents', () => {
    const t1 = '2026-05-01T10:00:00.000Z';
    const t2 = '2026-05-01T10:02:00.000Z';
    const skipOnly = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-3',
        swipeSkipOnly: true,
      },
      nowIso: t1,
    });
    if (skipOnly.intent.kind === 'reading_progress') {
      expect(skipOnly.intent.swipeSkipOnly).toBe(true);
      expect(skipOnly.intent.reviewedAt).toBe(t1);
    }

    const withStatus = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-4',
        status: 'want_to_read',
      },
      nowIso: t1,
    });
    const skippedAfterStatus = coalesceOutboxEntry(withStatus, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-4',
        swipeSkipOnly: true,
        reviewedAt: t2,
      },
      nowIso: t2,
    });
    if (skippedAfterStatus.intent.kind === 'reading_progress') {
      expect(skippedAfterStatus.intent.status).toBe('want_to_read');
      expect(skippedAfterStatus.intent.reviewedAt).toBe(t2);
    }
  });

  it('coalesces book_review intents keeping original createdAt and fresh mutationId', () => {
    const first = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'book_review',
        libraryId: 'lib-1',
        bookId: 'book-1',
        rating: 4,
        text: 'First draft',
        userName: 'Ada',
        bookTitle: 'Piranesi',
      },
      nowIso: '2026-05-01T10:00:00.000Z',
      mutationId: 'rev-1',
    });
    const second = coalesceOutboxEntry(first, {
      uid: 'u1',
      intent: {
        kind: 'book_review',
        libraryId: 'lib-1',
        bookId: 'book-1',
        rating: 5,
        text: 'Revised offline draft',
        userName: 'Ada',
      },
      nowIso: '2026-05-01T10:05:00.000Z',
      mutationId: 'rev-2',
    });

    expect(second.id).toBe('rev-2');
    expect(second.createdAt).toBe('2026-05-01T10:00:00.000Z');
    expect(second.clientUpdatedAt).toBe('2026-05-01T10:05:00.000Z');
    if (second.intent.kind === 'book_review') {
      expect(second.intent.rating).toBe(5);
      expect(second.intent.text).toBe('Revised offline draft');
      expect(second.intent.bookTitle).toBe('Piranesi');
    }
  });
});
