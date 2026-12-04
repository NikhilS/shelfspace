import {beforeEach, describe, expect, it, vi} from 'vitest';
import * as adminModule from '../firebaseAdmin';
import {LibraryMetadataCache} from '../library/libraryMetadataCache';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';
import {normalizeFirestoreTimestamp} from './bookPartitioner';
import {listBooks} from './bookReadService';
import {getPersonalReadingShelf} from '../readingTracker/readingShelfHydrator';

describe('Firestore timestamp normalization & mixed-format sorting', () => {
  let fake: FakeFirestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    LibraryMetadataCache.invalidate('lib-1');
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);
    fake.seedDoc('libraries/lib-1', {
      name: 'Mixed Timestamps Library',
      ownerId: 'user-1',
      access: {'reader@example.com': 'owner'},
      collaboratorEmails: ['reader@example.com'],
      bookCount: 4,
    });
  });

  describe('normalizeFirestoreTimestamp', () => {
    it('normalizes ISO strings, Date objects, epoch milliseconds, Timestamp-like toDate(), {seconds}, and {_seconds}', () => {
      const iso = '2026-06-15T12:00:00.000Z';
      const ms = Date.parse(iso);
      const sec = Math.floor(ms / 1000);

      expect(normalizeFirestoreTimestamp(iso)).toBe(iso);
      expect(normalizeFirestoreTimestamp(new Date(iso))).toBe(iso);
      expect(normalizeFirestoreTimestamp(ms)).toBe(iso);
      expect(normalizeFirestoreTimestamp({toDate: () => new Date(iso)})).toBe(
        iso,
      );
      expect(normalizeFirestoreTimestamp({seconds: sec})).toBe(iso);
      expect(normalizeFirestoreTimestamp({_seconds: sec})).toBe(iso);
    });

    it('returns undefined for empty, nullish, non-finite, or unrecognized shapes', () => {
      expect(normalizeFirestoreTimestamp(undefined)).toBeUndefined();
      expect(normalizeFirestoreTimestamp(null)).toBeUndefined();
      expect(normalizeFirestoreTimestamp('')).toBeUndefined();
      expect(normalizeFirestoreTimestamp(Number.NaN)).toBeUndefined();
      expect(normalizeFirestoreTimestamp({})).toBeUndefined();
    });
  });

  describe('listBooks native where filter + mixed addedAt timestamp sorting & cursor pagination', () => {
    it('sorts books descending across ISO string, {toDate()}, {_seconds}, and Date formats without crashing', async () => {
      fake.seedDoc('libraries/lib-1/books/b-oldest', {
        id: 'b-oldest',
        title: 'Oldest Sci-Fi',
        author: 'Author 1',
        primaryGenre: 'Science Fiction',
        primaryGenreLower: 'science fiction',
        addedAt: {
          _seconds: Math.floor(Date.parse('2026-01-01T00:00:00Z') / 1000),
        },
      });
      fake.seedDoc('libraries/lib-1/books/b-middle', {
        id: 'b-middle',
        title: 'Middle Sci-Fi',
        author: 'Author 2',
        primaryGenre: 'Science Fiction',
        primaryGenreLower: 'science fiction',
        addedAt: '2026-02-01T00:00:00.000Z',
      });
      fake.seedDoc('libraries/lib-1/books/b-newest', {
        id: 'b-newest',
        title: 'Newest Sci-Fi',
        author: 'Author 3',
        primaryGenre: 'Science Fiction',
        primaryGenreLower: 'science fiction',
        addedAt: {
          toDate: () => new Date('2026-03-01T00:00:00.000Z'),
        },
      });
      fake.seedDoc('libraries/lib-1/books/b-other-genre', {
        id: 'b-other-genre',
        title: 'Fantasy Book',
        author: 'Author 4',
        primaryGenre: 'Fantasy',
        primaryGenreLower: 'fantasy',
        addedAt: '2026-04-01T00:00:00.000Z',
      });

      const page1 = await listBooks('user-1', 'lib-1', {
        filters: {primaryGenre: 'Science Fiction'},
        limit: 2,
      });

      expect(page1.books.map(b => b.id)).toEqual(['b-newest', 'b-middle']);
      expect(page1.nextCursor).toBe('b-middle');

      const page2 = await listBooks('user-1', 'lib-1', {
        filters: {primaryGenre: 'Science Fiction'},
        limit: 2,
        cursor: page1.nextCursor,
      });

      expect(page2.books.map(b => b.id)).toEqual(['b-oldest']);
      expect(page2.nextCursor).toBeUndefined();
    });
  });

  describe('getPersonalReadingShelf mixed updatedAt/addedAt sorting', () => {
    it('sorts shelf items descending across Timestamp objects, {_seconds}, and ISO strings', async () => {
      fake.seedDoc('libraries/lib-1/books/b-1', {
        id: 'b-1',
        title: 'Early Book',
        author: 'Author A',
        addedAt: '2026-01-10T00:00:00.000Z',
      });
      fake.seedDoc('libraries/lib-1/books/b-2', {
        id: 'b-2',
        title: 'Recent Book',
        author: 'Author B',
        addedAt: '2026-01-05T00:00:00.000Z',
      });
      fake.seedDoc('users/user-1/readingStates/book:lib-1:b-1', {
        id: 'book:lib-1:b-1',
        userId: 'user-1',
        keyType: 'book',
        bookId: 'b-1',
        libraryId: 'lib-1',
        status: 'reading',
        updatedAt: {
          _seconds: Math.floor(Date.parse('2026-02-01T00:00:00Z') / 1000),
        },
      });
      fake.seedDoc('users/user-1/readingStates/book:lib-1:b-2', {
        id: 'book:lib-1:b-2',
        userId: 'user-1',
        keyType: 'book',
        bookId: 'b-2',
        libraryId: 'lib-1',
        status: 'finished',
        updatedAt: {toDate: () => new Date('2026-05-01T00:00:00.000Z')},
      });
      fake.seedDoc('users/user-1/readingStates/ext:9780000000001', {
        id: 'ext:9780000000001',
        userId: 'user-1',
        keyType: 'ext',
        cleanIsbn: '9780000000001',
        status: 'want_to_read',
        updatedAt: '2026-03-15T00:00:00.000Z',
        bookSnapshot: {
          title: 'External Middle Book',
          author: 'Author C',
        },
      });

      const shelf = await getPersonalReadingShelf(
        'user-1',
        'reader@example.com',
      );

      expect(shelf.counts).toEqual({
        all: 3,
        want_to_read: 1,
        reading: 1,
        finished: 1,
        abandoned: 0,
      });
      expect(shelf.items.map(item => item.title)).toEqual([
        'Recent Book',
        'External Middle Book',
        'Early Book',
      ]);
    });
  });
});
