import {Timestamp} from 'firebase-admin/firestore';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {BookService} from './index';
import * as adminModule from '../firebaseAdmin';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';

describe('Firestore Read-Count & Projection CI Budgets', () => {
  let fake: FakeFirestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);

    fake.seedDoc('libraries/lib-budget', {
      name: 'Archival Study',
      ownerId: 'user-budget',
      access: {'reader@example.com': 'owner'},
      collaboratorEmails: ['reader@example.com'],
      bookCount: 2,
    });

    const olderTs = Timestamp.fromMillis(
      Date.parse('2026-01-10T00:00:00.000Z'),
    );
    const newerTs = Timestamp.fromMillis(
      Date.parse('2026-01-20T00:00:00.000Z'),
    );

    fake.seedDoc('libraries/lib-budget/books/book-no-isbn', {
      id: 'book-no-isbn',
      title: 'Invisible Cities',
      author: 'Italo Calvino',
      primaryGenre: 'Literary Fiction',
      primaryGenreLower: 'literary fiction',
      addedAt: '2026-01-10T00:00:00.000Z',
      updatedAt: olderTs,
      synopsis: 'Should never be projected in listBooks',
      authorBio: 'Should never be projected in listBooks',
      embedding: [0.11, 0.22, 0.33],
      clusterCoordinates: {x: 1, y: 2},
      bookDetailsMetadata: {
        hasSynopsis: true,
        hasAuthorBio: true,
        hasEmbedding: true,
        hasClusterCoordinates: true,
      },
    });
    fake.seedDoc('libraries/lib-budget/bookDetails/book-no-isbn', {
      synopsis: 'Marco Polo describes fifty-five cities to Kublai Khan.',
      authorBio: 'Italian journalist and fiction writer.',
      embedding: [0.11, 0.22, 0.33],
      clusterCoordinates: {x: 1, y: 2},
      updatedAt: olderTs,
    });

    fake.seedDoc('libraries/lib-budget/books/book-2', {
      id: 'book-2',
      title: 'Piranesi',
      author: 'Susanna Clarke',
      primaryGenre: 'Fantasy',
      primaryGenreLower: 'fantasy',
      addedAt: '2026-01-20T00:00:00.000Z',
      updatedAt: newerTs,
      bookDetailsMetadata: {
        hasSynopsis: false,
        hasAuthorBio: false,
        hasEmbedding: false,
        hasClusterCoordinates: false,
      },
    });
  });

  it('keeps book.get for an unread ISBN-less book within <= 2 Firestore RPCs and 0 collection queries', async () => {
    const getAllSpy = vi.spyOn(fake, 'getAll');
    const querySpy = vi.spyOn(fake, 'executeQuery');
    const docReadSpy = vi.spyOn(fake, 'readDocSnapshot');

    const book = await BookService.getBook(
      'user-budget',
      'lib-budget',
      'book-no-isbn',
    );

    expect(book.id).toBe('book-no-isbn');
    expect(book.title).toBe('Invisible Cities');
    expect(book.synopsis).toContain('fifty-five cities');
    // 1 getAll(book + predicted readingState) + 1 masked getAll(bookDetails) = 2 RPCs (3 docs total, 0 fallback reads)
    expect(getAllSpy.mock.calls.length).toBeLessThanOrEqual(2);
    expect(docReadSpy.mock.calls.length).toBeLessThanOrEqual(3);
    expect(querySpy).not.toHaveBeenCalled();
  });

  it('keeps steady-state and single-edit book.syncChanges within <= 3 Firestore queries with zero full-collection scans', async () => {
    const querySpy = vi.spyOn(fake, 'executeQuery');
    const docReadSpy = vi.spyOn(fake, 'readDocSnapshot');

    // 1. Steady-state delta sync (nothing modified after cutoff)
    const steadyResult = await BookService.syncChanges(
      'user-budget',
      'lib-budget',
      {
        sinceUpdatedAtMs: Date.parse('2026-02-01T00:00:00.000Z'),
        exactCursor: true,
        prefetchedLibraryData: {bookCount: 2},
      },
    );

    expect(steadyResult.upsertedBooks).toHaveLength(0);
    expect(steadyResult.deletedBookIds).toHaveLength(0);
    expect(steadyResult.activeBookIds).toBeUndefined();
    expect(querySpy.mock.calls.length).toBeLessThanOrEqual(3);
    expect(docReadSpy).not.toHaveBeenCalled();

    // 2. Single-book edit delta sync (1 book modified after 2026-01-15)
    querySpy.mockClear();
    docReadSpy.mockClear();
    const editResult = await BookService.syncChanges(
      'user-budget',
      'lib-budget',
      {
        sinceUpdatedAtMs: Date.parse('2026-01-15T00:00:00.000Z'),
        exactCursor: true,
        prefetchedLibraryData: {bookCount: 2},
      },
    );

    expect(editResult.upsertedBooks.map(b => b.id)).toEqual(['book-2']);
    expect(editResult.activeBookIds).toBeUndefined();
    expect(querySpy.mock.calls.length).toBeLessThanOrEqual(3);
    expect(docReadSpy).not.toHaveBeenCalled();
  });

  it('projects book.list to exclude heavy fields (embedding, synopsis, authorBio, clusterCoordinates) and skips count().get() when prefetched bookCount matches', async () => {
    const querySpy = vi.spyOn(fake, 'executeQuery');

    const result = await BookService.listBooks('user-budget', 'lib-budget', {
      prefetchedLibraryData: {bookCount: 2},
    });

    expect(result.books).toHaveLength(2);
    const bookListQueryCall = querySpy.mock.calls.find(
      ([colPath]) => colPath === 'libraries/lib-budget/books',
    );
    expect(bookListQueryCall).toBeDefined();
    const selectedSegments = bookListQueryCall?.[1].selectedFields ?? [];
    const selectedFieldNames = selectedSegments.map(segs => segs.join('.'));
    expect(selectedFieldNames.length).toBeGreaterThan(0);
    expect(selectedFieldNames).not.toContain('embedding');
    expect(selectedFieldNames).not.toContain('synopsis');
    expect(selectedFieldNames).not.toContain('authorBio');
    expect(selectedFieldNames).not.toContain('clusterCoordinates');

    const invisible = result.books.find(b => b.id === 'book-no-isbn');
    expect(invisible).toBeDefined();
    expect(invisible?.embedding).toBeUndefined();
    expect(invisible?.synopsis).toBeUndefined();
    expect(invisible?.authorBio).toBeUndefined();
    expect(invisible?.clusterCoordinates).toBeUndefined();

    // Only 2 queries total: projected books list + readingStates projection (no extra count() or fallback scan)
    expect(querySpy.mock.calls.length).toBeLessThanOrEqual(2);
  });
});
