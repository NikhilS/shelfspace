import {beforeEach, describe, expect, it, vi} from 'vitest';
import * as adminModule from '../firebaseAdmin';
import {libraryMetadataCache} from '../library/libraryMetadataCache';
import {metadataRegistry} from '../metadata';
import {
  createFakeFirestore,
  type FakeFirestore,
} from '../../testing/fakeFirestore';
import {batchUpsert} from './bookBatchUpsert';

describe('batchUpsert', () => {
  let fake: FakeFirestore;

  beforeEach(() => {
    vi.restoreAllMocks();
    libraryMetadataCache.invalidate('lib-1');
    libraryMetadataCache.invalidate('virtual_user-1');
    const created = createFakeFirestore();
    fake = created.fake;
    vi.spyOn(adminModule, 'getAdminDb').mockReturnValue(created.db);
    fake.seedDoc('libraries/lib-1', {
      name: 'Archive',
      ownerId: 'user-1',
      bookCount: 2,
    });
    fake.seedDoc('libraries/virtual_user-1', {
      name: 'Personal Reading Shelf',
      ownerId: 'user-1',
      bookCount: 0,
    });
  });

  it('handles mixed create, set(merge), update, and delete operations with review cleanup, tombstones, and net bookCount delta', async () => {
    fake.seedDoc('libraries/lib-1/books/existing-1', {
      id: 'existing-1',
      title: 'Existing Book',
      author: 'Author One',
      isbn: '9780140449136',
      cleanIsbn: '9780140449136',
    });
    fake.seedDoc('libraries/lib-1/books/doomed-1', {
      id: 'doomed-1',
      title: 'Doomed Book',
      author: 'Author Two',
    });
    fake.seedDoc('libraries/lib-1/bookDetails/doomed-1', {
      synopsis: 'Will be deleted',
    });
    fake.seedDoc('libraries/lib-1/books/doomed-1/reviews/r1', {
      userId: 'user-1',
      rating: 3,
      text: 'Removing review too',
    });
    fake.seedDoc('libraries/lib-1/tombstones/reborn-1', {
      id: 'reborn-1',
      libraryId: 'lib-1',
      deletedAtMs: Date.now() - 10_000,
    });

    const result = await batchUpsert('user-1', {
      libraryId: 'lib-1',
      operations: [
        {
          type: 'create',
          bookId: 'reborn-1',
          data: {
            title: 'Reborn Book',
            author: 'Author Reborn',
            synopsis: 'Partitioned into bookDetails',
            readingStatus: 'reading',
          },
        },
        {
          type: 'set',
          bookId: 'existing-1',
          merge: true,
          data: {
            primaryGenre: 'Classics',
            authorBio: 'Ancient Greek epic poet.',
            readingStatus: 'finished',
          },
        },
        {
          type: 'delete',
          bookId: 'doomed-1',
        },
      ],
    });

    expect(result).toMatchObject({
      success: true,
      count: 3,
      added: 1,
      updated: 1,
      deleted: 1,
    });
    expect(result.createdBooks).toHaveLength(1);
    expect(result.createdBooks?.[0]?.id).toBe('reborn-1');

    // Reborn book created and old tombstone cleared
    const reborn = fake.inspectDoc('libraries/lib-1/books/reborn-1');
    expect(reborn).toMatchObject({
      id: 'reborn-1',
      title: 'Reborn Book',
      ownershipStatus: 'owned',
      bookDetailsMetadata: {hasSynopsis: true},
    });
    expect(
      fake.inspectDoc('libraries/lib-1/bookDetails/reborn-1'),
    ).toMatchObject({
      synopsis: 'Partitioned into bookDetails',
    });
    expect(
      fake.inspectDoc('libraries/lib-1/tombstones/reborn-1'),
    ).toBeUndefined();

    // Existing book merged with nested bookDetailsMetadata and reading state hydrated from existing core doc
    const existing = fake.inspectDoc('libraries/lib-1/books/existing-1');
    expect(existing).toMatchObject({
      title: 'Existing Book',
      primaryGenre: 'Classics',
      primaryGenreLower: 'classics',
      bookDetailsMetadata: {hasAuthorBio: true},
    });
    expect(
      fake.inspectDoc('libraries/lib-1/bookDetails/existing-1'),
    ).toMatchObject({
      authorBio: 'Ancient Greek epic poet.',
    });
    expect(
      fake.inspectDoc('users/user-1/readingStates/book:lib-1:existing-1'),
    ).toMatchObject({
      status: 'finished',
      cleanIsbn: '9780140449136',
      bookSnapshot: {
        title: 'Existing Book',
        author: 'Author One',
      },
    });

    // Deleted book, details, and reviews removed + tombstone staged
    expect(fake.inspectDoc('libraries/lib-1/books/doomed-1')).toBeUndefined();
    expect(
      fake.inspectDoc('libraries/lib-1/bookDetails/doomed-1'),
    ).toBeUndefined();
    expect(
      fake.inspectDoc('libraries/lib-1/books/doomed-1/reviews/r1'),
    ).toBeUndefined();
    expect(
      fake.inspectDoc('libraries/lib-1/tombstones/doomed-1'),
    ).toBeDefined();

    // Net count delta = +1 added -1 deleted = 0 -> stays 2
    expect(fake.inspectDoc('libraries/lib-1')?.bookCount).toBe(2);
  });

  it('defaults virtual library creates to unowned ownershipStatus and want_to_read readingState', async () => {
    const res = await batchUpsert('user-1', {
      libraryId: 'virtual_user-1',
      operations: [
        {
          type: 'create',
          bookId: 'v-book-1',
          data: {
            title: 'Piranesi',
            author: 'Susanna Clarke',
          },
        },
      ],
    });

    expect(res.added).toBe(1);
    expect(
      fake.inspectDoc('libraries/virtual_user-1/books/v-book-1'),
    ).toMatchObject({
      ownershipStatus: 'unowned',
    });
    expect(
      fake.inspectDoc(
        'users/user-1/readingStates/book:virtual_user-1:v-book-1',
      ),
    ).toMatchObject({
      status: 'want_to_read',
      bookSnapshot: {
        title: 'Piranesi',
        author: 'Susanna Clarke',
      },
    });
  });

  it('applies fast-tier enrichOnCreate updates synchronously and persists slow-tier updates in background', async () => {
    const fastSpy = vi
      .spyOn(metadataRegistry, 'enrichBooksOnCreateFastTier')
      .mockResolvedValue({
        workingBooks: [
          {id: 'enrich-1', title: 'Dune', author: 'Frank Herbert'},
        ],
        updatesByBookId: new Map<string, Record<string, unknown>>([
          ['enrich-1', {primaryGenre: 'Science Fiction'}],
        ]),
        standaloneSeriesBookIds: new Set(),
        lowConfidenceGenreBookIds: new Set(),
      });

    const slowSpy = vi
      .spyOn(metadataRegistry, 'enrichBooksOnCreateSlowTier')
      .mockResolvedValue(
        new Map<string, Record<string, unknown>>([
          ['enrich-1', {synopsis: 'Background enriched synopsis.'}],
        ]),
      );

    const res = await batchUpsert('user-1', {
      libraryId: 'lib-1',
      enrichOnCreate: true,
      operations: [
        {
          type: 'create',
          bookId: 'enrich-1',
          data: {
            title: 'Dune',
            author: 'Frank Herbert',
          },
        },
      ],
    });

    expect(res.added).toBe(1);
    expect(fastSpy).toHaveBeenCalledTimes(1);
    expect(
      fake.inspectDoc('libraries/lib-1/books/enrich-1')?.primaryGenre,
    ).toBe('Science Fiction');

    // Allow deferred background slow-tier persistence microtasks to flush
    await new Promise<void>(resolve => {
      setTimeout(resolve, 25);
    });

    expect(slowSpy).toHaveBeenCalledTimes(1);
    expect(
      fake.inspectDoc('libraries/lib-1/bookDetails/enrich-1')?.synopsis,
    ).toBe('Background enriched synopsis.');
  });

  it('supports legacy input.books format with upsert/create/update/delete actions', async () => {
    fake.seedDoc('libraries/lib-1/books/b-upsert', {
      id: 'b-upsert',
      title: 'Original',
      author: 'Author',
    });

    const res = await batchUpsert('user-1', {
      libraryId: 'lib-1',
      books: [
        {id: 'b-upsert', title: 'Upserted Title', author: 'Author'},
        {title: 'Brand New Legacy Book', author: 'New Author'},
      ],
    });

    expect(res).toMatchObject({
      success: true,
      count: 2,
      added: 1,
      updated: 1,
      deleted: 0,
    });
    expect(fake.inspectDoc('libraries/lib-1/books/b-upsert')?.title).toBe(
      'Upserted Title',
    );
    expect(fake.inspectDoc('libraries/lib-1')?.bookCount).toBe(3);
  });
});
