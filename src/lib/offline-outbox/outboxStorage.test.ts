import {describe, expect, it} from 'vitest';
import {coalesceOutboxEntry} from './intents';
import {InMemoryOutboxStorage} from './outboxStorage';

describe('InMemoryOutboxStorage', () => {
  it('persists, replaces by dedupeKey, sorts chronologically, and isolates by uid & libraryId', async () => {
    const storage = new InMemoryOutboxStorage();

    const first = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-1',
        status: 'want_to_read',
      },
      nowIso: '2026-05-01T10:00:00.000Z',
      mutationId: 'm1',
    });
    const second = coalesceOutboxEntry(null, {
      uid: 'u1',
      intent: {
        kind: 'book_review',
        libraryId: 'lib-2',
        bookId: 'book-2',
        rating: 5,
        text: 'Wonderful',
        userName: 'Ada',
      },
      nowIso: '2026-05-01T09:50:00.000Z',
      mutationId: 'm2',
    });
    const otherUser = coalesceOutboxEntry(null, {
      uid: 'u2',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-1',
        status: 'finished',
      },
      nowIso: '2026-05-01T10:05:00.000Z',
      mutationId: 'm3',
    });

    await storage.put(first);
    await storage.put(second);
    await storage.put(otherUser);

    const u1List = await storage.listByUid('u1');
    expect(u1List.map(e => e.id)).toEqual(['m2', 'm1']);

    // Putting a coalesced replacement with the same dedupeKey removes the superseded ID
    const replacement = coalesceOutboxEntry(first, {
      uid: 'u1',
      intent: {
        kind: 'reading_progress',
        libraryId: 'lib-1',
        bookId: 'book-1',
        status: 'finished',
      },
      nowIso: '2026-05-01T10:10:00.000Z',
      mutationId: 'm1-next',
    });
    await storage.put(replacement);

    const updatedU1 = await storage.listByUid('u1');
    expect(updatedU1.map(e => e.id)).toEqual(['m2', 'm1-next']);
    const byDedupe = await storage.getByDedupeKey(replacement.dedupeKey);
    expect(byDedupe?.id).toBe('m1-next');

    // deleteByLibraryId removes only matching uid + libraryId entries
    const removedCount = await storage.deleteByLibraryId('u1', 'lib-1');
    expect(removedCount).toBe(1);
    expect((await storage.listByUid('u1')).map(e => e.id)).toEqual(['m2']);
    expect((await storage.listByUid('u2')).map(e => e.id)).toEqual(['m3']);

    // clearByUid isolates cleanup to target uid
    await storage.clearByUid('u1');
    expect(await storage.listByUid('u1')).toEqual([]);
    expect(await storage.listByUid('u2')).toHaveLength(1);
  });
});
