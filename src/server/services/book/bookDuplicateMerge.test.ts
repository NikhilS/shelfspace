import {beforeEach, describe, expect, it, vi} from 'vitest';
import {TRPCError} from '@trpc/server';
import * as adminModule from '../firebaseAdmin';
import {LibraryMetadataCache} from '../library/libraryMetadataCache';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';
import {mergeDuplicates} from './bookDuplicateMerge';

describe('mergeDuplicates', () => {
  let fake: FakeFirestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    LibraryMetadataCache.invalidate('lib-1');
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);
    fake.seedDoc('libraries/lib-1', {
      name: 'Main Archive',
      ownerId: 'user-1',
      access: {'reader@example.com': 'owner'},
      collaboratorEmails: ['reader@example.com'],
      bookCount: 3,
    });
  });

  it('throws BAD_REQUEST when duplicateBookIds only contains survivorBookId or is empty', async () => {
    await expect(
      mergeDuplicates('user-1', {
        libraryId: 'lib-1',
        survivorBookId: 'book-1',
        duplicateBookIds: ['book-1'],
        mergedFields: {},
      }),
    ).rejects.toThrow(TRPCError);

    try {
      await mergeDuplicates('user-1', {
        libraryId: 'lib-1',
        survivorBookId: 'book-1',
        duplicateBookIds: ['book-1'],
        mergedFields: {},
      });
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(TRPCError);
      expect((err as TRPCError).code).toBe('BAD_REQUEST');
    }
  });

  it('throws NOT_FOUND when survivor book does not exist', async () => {
    try {
      await mergeDuplicates('user-1', {
        libraryId: 'lib-1',
        survivorBookId: 'missing-survivor',
        duplicateBookIds: ['dup-1'],
        mergedFields: {},
      });
      expect.unreachable('Expected NOT_FOUND error');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(TRPCError);
      expect((err as TRPCError).code).toBe('NOT_FOUND');
    }
  });

  it('merges core + heavy fields, migrates reviews from multiple duplicates, consolidates book: and ext: readingStates, stages tombstones, and decrements bookCount', async () => {
    fake.seedDoc('libraries/lib-1/books/book-survivor', {
      id: 'book-survivor',
      title: 'Dune',
      author: 'Frank Herbert',
      isbn: '978-0-441-17271-9',
      cleanIsbn: '9780441172719',
      bookDetailsMetadata: {
        hasSynopsis: false,
        hasAuthorBio: false,
        hasEmbedding: false,
        hasClusterCoordinates: false,
      },
    });
    fake.seedDoc('libraries/lib-1/books/book-dup-1', {
      id: 'book-dup-1',
      title: 'Dune (Paperback)',
      author: 'Frank Herbert',
      isbn: '0441172717',
      cleanIsbn: '0441172717',
    });
    fake.seedDoc('libraries/lib-1/books/book-dup-2', {
      id: 'book-dup-2',
      title: 'Dune Deluxe',
      author: 'Frank Herbert',
    });
    fake.seedDoc('libraries/lib-1/bookDetails/book-dup-1', {
      synopsis: 'Old dup 1 synopsis',
    });
    fake.seedDoc('libraries/lib-1/books/book-dup-1/reviews/rev-alice', {
      userId: 'alice',
      userName: 'Alice',
      rating: 5,
      text: 'Incredible world-building.',
      createdAt: '2026-02-01T10:00:00.000Z',
    });
    fake.seedDoc('libraries/lib-1/books/book-dup-2/reviews/rev-bob', {
      userId: 'bob',
      userName: 'Bob',
      rating: 4,
      text: 'Classic science fiction.',
      createdAt: '2026-02-02T10:00:00.000Z',
    });

    // Multiple readingStates across ext: and book: duplicate keys
    fake.seedDoc('users/user-1/readingStates/book:lib-1:book-dup-1', {
      id: 'book:lib-1:book-dup-1',
      userId: 'user-1',
      keyType: 'book',
      bookId: 'book-dup-1',
      libraryId: 'lib-1',
      status: 'finished',
    });
    fake.seedDoc('users/user-1/readingStates/ext:0441172717', {
      id: 'ext:0441172717',
      userId: 'user-1',
      keyType: 'ext',
      cleanIsbn: '0441172717',
      status: 'unset',
      rating: 5,
      reviewText: 'Unforgettable desert epic.',
      reviewedAt: '2026-03-01T00:00:00.000Z',
    });

    const result = await mergeDuplicates('user-1', {
      libraryId: 'lib-1',
      survivorBookId: 'book-survivor',
      duplicateBookIds: ['book-dup-1', 'book-dup-2', 'book-dup-1'],
      mergedFields: {
        title: 'Dune (Definitive Edition)',
        primaryGenre: 'Science Fiction',
        series: 'Dune Chronicles #1',
        synopsis: 'Paul Atreides journeys to Arrakis.',
        authorBio: 'Frank Herbert was an American science fiction author.',
      },
    });

    expect(result).toEqual({
      success: true,
      survivorBookId: 'book-survivor',
      deletedCount: 2,
    });

    // Survivor core & heavy fields updated
    const survivorDoc = fake.inspectDoc('libraries/lib-1/books/book-survivor');
    expect(survivorDoc).toMatchObject({
      title: 'Dune (Definitive Edition)',
      primaryGenre: 'Science Fiction',
      primaryGenreLower: 'science fiction',
      series: 'Dune Chronicles #1',
      bookDetailsMetadata: {
        hasSynopsis: true,
        hasAuthorBio: true,
      },
    });
    expect(survivorDoc?.synopsis).toBeUndefined();

    const survivorDetails = fake.inspectDoc(
      'libraries/lib-1/bookDetails/book-survivor',
    );
    expect(survivorDetails).toMatchObject({
      synopsis: 'Paul Atreides journeys to Arrakis.',
      authorBio: 'Frank Herbert was an American science fiction author.',
    });

    // Duplicates and their heavy details deleted, tombstones staged
    expect(fake.inspectDoc('libraries/lib-1/books/book-dup-1')).toBeUndefined();
    expect(
      fake.inspectDoc('libraries/lib-1/bookDetails/book-dup-1'),
    ).toBeUndefined();
    expect(fake.inspectDoc('libraries/lib-1/books/book-dup-2')).toBeUndefined();
    expect(
      fake.inspectDoc('libraries/lib-1/tombstones/book-dup-1'),
    ).toBeDefined();
    expect(
      fake.inspectDoc('libraries/lib-1/tombstones/book-dup-2'),
    ).toBeDefined();

    // Reviews migrated to survivor and removed from duplicates
    expect(
      fake.inspectDoc('libraries/lib-1/books/book-survivor/reviews/rev-alice'),
    ).toMatchObject({
      userId: 'alice',
      rating: 5,
      text: 'Incredible world-building.',
    });
    expect(
      fake.inspectDoc('libraries/lib-1/books/book-survivor/reviews/rev-bob'),
    ).toMatchObject({
      userId: 'bob',
      rating: 4,
      text: 'Classic science fiction.',
    });
    expect(
      fake.inspectDoc('libraries/lib-1/books/book-dup-1/reviews/rev-alice'),
    ).toBeUndefined();
    expect(
      fake.inspectDoc('libraries/lib-1/books/book-dup-2/reviews/rev-bob'),
    ).toBeUndefined();

    // Reading state consolidated onto canonical survivor key and duplicate keys deleted
    const consolidatedState = fake.inspectDoc(
      'users/user-1/readingStates/book:lib-1:book-survivor',
    );
    expect(consolidatedState).toMatchObject({
      id: 'book:lib-1:book-survivor',
      status: 'finished',
      rating: 5,
      reviewText: 'Unforgettable desert epic.',
      bookSnapshot: {
        title: 'Dune (Definitive Edition)',
        primaryGenre: 'Science Fiction',
      },
    });
    expect(
      fake.inspectDoc('users/user-1/readingStates/book:lib-1:book-dup-1'),
    ).toBeUndefined();
    expect(
      fake.inspectDoc('users/user-1/readingStates/ext:0441172717'),
    ).toBeUndefined();

    // Library bookCount decremented by 2
    expect(fake.inspectDoc('libraries/lib-1')?.bookCount).toBe(1);
  });
});
