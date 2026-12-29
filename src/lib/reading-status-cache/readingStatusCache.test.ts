import {QueryClient} from '@tanstack/react-query';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {
  applyOptimisticBookEditPatch,
  applyOptimisticReadingStatusPatch,
  buildBookSnapshotHint,
  commitAuthorMergeDelta,
  commitBookDeleteDelta,
  commitBookReviewDelta,
  commitBookUpsertDelta,
  commitLibraryCreatedDelta,
  commitLibraryMetadataResetDelta,
  commitLibraryRenamedDelta,
  commitReadingStatusDelta,
  commitRecommendationDismissal,
  invalidateReadingStatusQueries,
  normalizeReadingStatus,
  recalculateShelfCounts,
  removeBookFromReadingCaches,
  type ReadingStatusCacheUtils,
} from './index';
import {purgeLibraryFromClientCaches} from '../libraryCacheEviction';
import {queryClient as defaultQueryClient} from '../queryClient';
import {
  selectBookWithOverlay,
  useEntityCacheStore,
} from '../../stores/entityCacheStore';
import type {
  Book,
  Library,
  ReadingShelfSummary,
  TrackedBookItem,
  UnreadLibraryBookItem,
} from '../../types';

function createMockCacheUtils(initialState?: {
  bookGet?: Book;
  bookList?: {books: Book[]; totalCount?: number};
  reviews?: {
    reviews: Array<{
      id: string;
      userId: string;
      userName: string;
      rating: number;
      text: string;
      createdAt: string;
    }>;
  };
  shelfAll?: ReadingShelfSummary;
  unread?: UnreadLibraryBookItem[];
  libraryName?: string;
  libraryBookCount?: number;
}) {
  const store = {
    bookGet: initialState?.bookGet,
    bookList: initialState?.bookList,
    reviews: initialState?.reviews,
    shelfAll: initialState?.shelfAll,
    unread: initialState?.unread,
    libraryGet: initialState?.libraryName
      ? ({
          id: 'lib-1',
          name: initialState.libraryName,
          ownerId: 'u-1',
          bookCount: initialState.libraryBookCount ?? 1,
        } as Library)
      : undefined,
  };

  const cancels = {
    bookGet: vi.fn().mockResolvedValue(undefined),
    bookList: vi.fn().mockResolvedValue(undefined),
    reviews: vi.fn().mockResolvedValue(undefined),
    shelf: vi.fn().mockResolvedValue(undefined),
    unread: vi.fn().mockResolvedValue(undefined),
    libraryGet: vi.fn().mockResolvedValue(undefined),
    libraryList: vi.fn().mockResolvedValue(undefined),
  };

  const invalidations = {
    bookGet: vi.fn().mockResolvedValue(undefined),
    bookList: vi.fn().mockResolvedValue(undefined),
    shelf: vi.fn().mockResolvedValue(undefined),
    unread: vi.fn().mockResolvedValue(undefined),
    libraryGet: vi.fn().mockResolvedValue(undefined),
    libraryList: vi.fn().mockResolvedValue(undefined),
  };

  const utils: ReadingStatusCacheUtils = {
    books: {
      get: {
        getData: () => store.bookGet,
        setData: (_input, updater) => {
          store.bookGet =
            typeof updater === 'function'
              ? ((updater as (old: unknown) => unknown)(store.bookGet) as
                  Book | undefined)
              : (updater as Book | undefined);
        },
        cancel: cancels.bookGet,
        invalidate: invalidations.bookGet,
      },
      list: {
        getData: input =>
          input?.libraryId === '-' ? store.unread : store.bookList,
        setData: (input, updater) => {
          if (input?.libraryId === '-') {
            const nextVal =
              typeof updater === 'function'
                ? (updater as (old: unknown) => unknown)(store.unread)
                : updater;
            store.unread = Array.isArray(nextVal)
              ? (nextVal as UnreadLibraryBookItem[])
              : Array.isArray((nextVal as {books?: unknown} | undefined)?.books)
                ? (nextVal as {books: UnreadLibraryBookItem[]}).books
                : (nextVal as UnreadLibraryBookItem[] | undefined);
            return;
          }
          store.bookList =
            typeof updater === 'function'
              ? ((updater as (old: unknown) => unknown)(store.bookList) as
                  {books: Book[]; totalCount?: number} | undefined)
              : (updater as {books: Book[]; totalCount?: number} | undefined);
        },
        cancel: (input): Promise<void> => {
          if (input?.libraryId === '-') {
            cancels.unread(input);
          } else {
            cancels.bookList(input);
          }
          return Promise.resolve();
        },
        invalidate: (input): Promise<void> => {
          if (input?.libraryId === '-') {
            invalidations.unread(input);
          } else {
            invalidations.bookList(input);
          }
          return Promise.resolve();
        },
      },
    },
    reviews: {
      list: {
        getData: () => store.reviews,
        setData: (_input, updater) => {
          store.reviews =
            typeof updater === 'function'
              ? ((updater as (old: unknown) => unknown)(store.reviews) as
                  typeof store.reviews | undefined)
              : (updater as typeof store.reviews | undefined);
        },
        cancel: cancels.reviews,
      },
    },
    readingStates: {
      list: {
        getData: () => store.shelfAll,
        setData: (_input, updater) => {
          store.shelfAll =
            typeof updater === 'function'
              ? ((updater as (old: unknown) => unknown)(store.shelfAll) as
                  ReadingShelfSummary | undefined)
              : (updater as ReadingShelfSummary | undefined);
        },
        cancel: cancels.shelf,
        invalidate: invalidations.shelf,
      },
    },
    libraries: {
      get: {
        getData: () => store.libraryGet,
        setData: (_input, updater) => {
          store.libraryGet =
            typeof updater === 'function'
              ? ((updater as (old: unknown) => unknown)(store.libraryGet) as
                  Library | undefined)
              : (updater as Library | undefined);
        },
        cancel: cancels.libraryGet,
        invalidate: invalidations.libraryGet,
      },
      list: {
        getData: () => (store.libraryGet ? [store.libraryGet] : []),
        setData: () => {},
        cancel: cancels.libraryList,
        invalidate: invalidations.libraryList,
      },
    },
  };

  return {store, utils, cancels, invalidations};
}

describe('readingStatusCache', () => {
  beforeEach(() => {
    defaultQueryClient.clear();
    useEntityCacheStore.getState().clearAllEntities();
  });

  it('normalizes canonical reading status values and maps unrecognized tokens to unset', () => {
    expect(normalizeReadingStatus('finished')).toBe('finished');
    expect(normalizeReadingStatus('reading')).toBe('reading');
    expect(normalizeReadingStatus('want_to_read')).toBe('want_to_read');
    expect(normalizeReadingStatus('abandoned')).toBe('abandoned');
    expect(normalizeReadingStatus('unset')).toBe('unset');
    expect(normalizeReadingStatus('completed')).toBe('unset');
    expect(normalizeReadingStatus(undefined)).toBe('unset');
  });

  it('builds strict-schema-validated <2KB MinimalBookStub hints stripping heavy prose and oversized data URLs', () => {
    const oversizedDataUrl = `data:image/png;base64,${'A'.repeat(2000)}`;
    const snapshot = buildBookSnapshotHint(
      {
        id: 'book-42',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        isbn: '978-1-63557-563-7',
        coverUrl: oversizedDataUrl,
        format: 'physical',
        synopsis: 'Long archival synopsis '.repeat(400),
        authorBio: 'Long author biography '.repeat(400),
        subgenres: ['Mythic Fantasy', 'Labyrinthine Fiction'],
        primaryGenre: 'Fantasy',
      },
      {libraryId: 'lib-1', libraryName: 'Home Study'},
    );

    expect(snapshot).toEqual({
      title: 'Piranesi',
      author: 'Susanna Clarke',
      isbn: '978-1-63557-563-7',
      cleanIsbn: '9781635575637',
      format: 'physical',
      primaryGenre: 'Fantasy',
      libraryId: 'lib-1',
      libraryName: 'Home Study',
      bookId: 'book-42',
    });
    expect('synopsis' in (snapshot || {})).toBe(false);
    expect('authorBio' in (snapshot || {})).toBe(false);
    expect('subgenres' in (snapshot || {})).toBe(false);
    expect('coverUrl' in (snapshot || {})).toBe(false);
  });

  it('inserts an untracked library book into readingTracker.getShelf immediately when marked as reading', () => {
    const sampleBook: Book = {
      id: 'book-1',
      libraryId: 'lib-1',
      title: 'Piranesi',
      author: 'Susanna Clarke',
      format: 'physical',
      addedAt: '2026-01-01T00:00:00.000Z',
      readingStatus: 'unset',
      coverUrl: 'https://example.com/piranesi.jpg',
    };

    const {store, utils} = createMockCacheUtils({
      bookGet: sampleBook,
      bookList: {books: [sampleBook]},
      shelfAll: {
        items: [],
        counts: {
          all: 0,
          want_to_read: 0,
          reading: 0,
          finished: 0,
          abandoned: 0,
        },
      },
      unread: [
        {
          ...sampleBook,
          libraryId: 'lib-1',
          libraryName: 'Home Library',
          readingStatus: 'unset',
        },
      ],
      libraryName: 'Home Library',
    });

    const rollback = applyOptimisticReadingStatusPatch(utils, {
      libraryId: 'lib-1',
      bookId: 'book-1',
      status: 'reading',
    });

    expect(store.bookGet?.readingStatus).toBe('reading');
    expect(store.bookList?.books[0]?.readingStatus).toBe('reading');
    expect(store.shelfAll?.items).toHaveLength(1);
    expect(store.shelfAll?.items[0]?.id).toBe('book-1');
    expect(store.shelfAll?.items[0]?.readingStatus).toBe('reading');
    expect(store.shelfAll?.items[0]?.libraryName).toBe('Home Library');
    expect(store.shelfAll?.counts).toEqual({
      all: 1,
      want_to_read: 0,
      reading: 1,
      finished: 0,
      abandoned: 0,
    });
    expect(store.unread).toHaveLength(0);
    expect(
      useEntityCacheStore.getState().readingStatesByBookKey['book:lib-1:book-1']
        ?.status,
    ).toBe('reading');

    rollback();
    expect(store.bookGet?.readingStatus).toBe('unset');
    expect(store.bookList?.books[0]?.readingStatus).toBe('unset');
    expect(store.shelfAll?.items).toHaveLength(0);
    expect(store.unread).toHaveLength(1);
    expect(
      useEntityCacheStore.getState().readingStatesByBookKey[
        'book:lib-1:book-1'
      ],
    ).toBeUndefined();
  });

  it('prevents stale optimistic rollbacks from clobbering newer committed reading-state mutations', () => {
    const sampleBook: Book = {
      id: 'book-race',
      libraryId: 'lib-1',
      title: 'Solaris',
      author: 'Stanislaw Lem',
      format: 'physical',
      addedAt: '2026-01-01T00:00:00.000Z',
      readingStatus: 'unset',
    };
    useEntityCacheStore.getState().hydrateLibraryBooks('lib-1', [sampleBook]);

    const {store, utils} = createMockCacheUtils({
      bookGet: sampleBook,
      bookList: {books: [sampleBook]},
      shelfAll: {
        items: [],
        counts: {
          all: 0,
          want_to_read: 0,
          reading: 0,
          finished: 0,
          abandoned: 0,
        },
      },
      libraryName: 'Home Library',
    });

    const staleRollback = applyOptimisticReadingStatusPatch(utils, {
      libraryId: 'lib-1',
      bookId: 'book-race',
      status: 'reading',
    });

    // Newer mutation succeeds and commits 'finished'
    commitReadingStatusDelta(utils, {
      libraryId: 'lib-1',
      bookId: 'book-race',
      status: 'finished',
    });

    // Earlier in-flight mutation errors out and attempts rollback
    staleRollback();

    expect(store.bookGet?.readingStatus).toBe('finished');
    expect(store.bookList?.books[0]?.readingStatus).toBe('finished');
    expect(
      selectBookWithOverlay(
        useEntityCacheStore.getState(),
        'lib-1',
        'book-race',
      )?.readingStatus,
    ).toBe('finished');
  });

  it('patches single-book edits optimistically across entity store and query caches with version-guarded rollback', () => {
    const sampleBook: Book = {
      id: 'book-edit',
      libraryId: 'lib-1',
      title: 'The Tombs of Atuan',
      author: 'Ursula K. Le Guin',
      format: 'physical',
      addedAt: '2026-01-01T00:00:00.000Z',
      readingStatus: 'reading',
    };
    const trackedItem: TrackedBookItem = {
      ...sampleBook,
      libraryId: 'lib-1',
      libraryName: 'Main Study',
      isVirtual: false,
      ownershipStatus: 'owned',
      readingStatus: 'reading',
    };
    useEntityCacheStore.getState().hydrateLibraryBooks('lib-1', [sampleBook]);

    const {store, utils} = createMockCacheUtils({
      bookGet: sampleBook,
      bookList: {books: [sampleBook]},
      shelfAll: {
        items: [trackedItem],
        counts: recalculateShelfCounts([trackedItem]),
      },
      libraryName: 'Main Study',
    });

    const rollbackEdit = applyOptimisticBookEditPatch(utils, {
      libraryId: 'lib-1',
      bookId: 'book-edit',
      patch: {
        title: 'The Tombs of Atuan (Illustrated)',
        series: 'Earthsea Cycle',
      },
      bookHint: sampleBook,
    });

    expect(store.bookGet?.title).toBe('The Tombs of Atuan (Illustrated)');
    expect(store.bookList?.books[0]?.series).toBe('Earthsea Cycle');
    expect(store.shelfAll?.items[0]?.title).toBe(
      'The Tombs of Atuan (Illustrated)',
    );
    expect(
      selectBookWithOverlay(
        useEntityCacheStore.getState(),
        'lib-1',
        'book-edit',
      )?.title,
    ).toBe('The Tombs of Atuan (Illustrated)');

    // Supersede with authoritative server upsert
    commitBookUpsertDelta(utils, {
      libraryId: 'lib-1',
      book: {
        id: 'book-edit',
        title: 'The Tombs of Atuan (Restored Edition)',
        author: 'Ursula K. Le Guin',
        series: 'Earthsea Cycle',
        readingStatus: 'reading',
      },
      libraryName: 'Main Study',
    });

    // Stale rollback must not overwrite authoritative upsert
    rollbackEdit();
    expect(store.bookGet?.title).toBe('The Tombs of Atuan (Restored Edition)');
    expect(
      selectBookWithOverlay(
        useEntityCacheStore.getState(),
        'lib-1',
        'book-edit',
      )?.title,
    ).toBe('The Tombs of Atuan (Restored Edition)');
  });

  it('commits authoritative status, book upsert, review, and delete deltas with zero invalidations', () => {
    const {store, utils, invalidations} = createMockCacheUtils({
      bookList: {books: [], totalCount: 0},
      reviews: {
        reviews: [
          {
            id: 'temp-1',
            userId: 'u-1',
            userName: 'Reader',
            rating: 5,
            text: 'Draft',
            createdAt: '2026-11-15T00:00:00.000Z',
          },
        ],
      },
      shelfAll: {
        items: [],
        counts: {
          all: 0,
          want_to_read: 0,
          reading: 0,
          finished: 0,
          abandoned: 0,
        },
      },
      unread: [],
      libraryName: 'Main Study',
      libraryBookCount: 0,
    });

    commitBookUpsertDelta(utils, {
      libraryId: 'lib-1',
      book: {
        id: 'book-10',
        title: 'Exhalation',
        author: 'Ted Chiang',
        readingStatus: 'reading',
      },
      libraryName: 'Main Study',
      bookCountDelta: 1,
    });

    expect(store.bookList?.books).toHaveLength(1);
    expect(store.bookList?.totalCount).toBe(1);
    expect(store.libraryGet?.bookCount).toBe(1);
    expect(store.shelfAll?.counts.reading).toBe(1);
    expect(
      selectBookWithOverlay(useEntityCacheStore.getState(), 'lib-1', 'book-10')
        ?.title,
    ).toBe('Exhalation');

    commitReadingStatusDelta(utils, {
      libraryId: 'lib-1',
      bookId: 'book-10',
      status: 'finished',
      finishedAt: '2026-11-15T12:00:00.000Z',
    });
    expect(store.shelfAll?.counts.finished).toBe(1);
    expect(store.shelfAll?.items[0]?.finishedAt).toBe(
      '2026-11-15T12:00:00.000Z',
    );

    commitBookReviewDelta(utils, {
      libraryId: 'lib-1',
      bookId: 'book-10',
      review: {
        id: 'u-1',
        userId: 'u-1',
        userName: 'Reader',
        rating: 5,
        text: 'Masterpiece.',
        createdAt: '2026-11-15T12:05:00.000Z',
      },
    });
    expect(store.reviews?.reviews).toHaveLength(1);
    expect(store.reviews?.reviews[0]?.id).toBe('u-1');
    expect(store.bookList?.books[0]?.userRating).toBe(5);
    expect(store.shelfAll?.items[0]?.userRating).toBe(5);
    expect(
      selectBookWithOverlay(useEntityCacheStore.getState(), 'lib-1', 'book-10')
        ?.userRating,
    ).toBe(5);

    commitBookDeleteDelta(utils, {
      libraryId: 'lib-1',
      bookId: 'book-10',
    });
    expect(store.bookList?.books).toHaveLength(0);
    expect(store.bookList?.totalCount).toBe(0);
    expect(store.libraryGet?.bookCount).toBe(0);
    expect(store.shelfAll?.items).toHaveLength(0);
    expect(
      selectBookWithOverlay(useEntityCacheStore.getState(), 'lib-1', 'book-10'),
    ).toBeUndefined();

    expect(invalidations.bookList).not.toHaveBeenCalled();
    expect(invalidations.shelf).not.toHaveBeenCalled();
  });

  it('updates an existing shelf book from reading to finished and recalculates counts', () => {
    const trackedItem: TrackedBookItem = {
      id: 'book-2',
      libraryId: 'lib-1',
      libraryName: 'Main Study',
      isVirtual: false,
      ownershipStatus: 'owned',
      title: 'The Left Hand of Darkness',
      author: 'Ursula K. Le Guin',
      format: 'physical',
      addedAt: '2026-01-01T00:00:00.000Z',
      readingStatus: 'reading',
    };

    const {store, utils} = createMockCacheUtils({
      bookList: {books: [trackedItem]},
      shelfAll: {
        items: [trackedItem],
        counts: recalculateShelfCounts([trackedItem]),
      },
    });

    applyOptimisticReadingStatusPatch(utils, {
      libraryId: 'lib-1',
      bookId: 'book-2',
      status: 'finished',
    });

    expect(store.bookList?.books[0]?.readingStatus).toBe('finished');
    expect(store.shelfAll?.items[0]?.readingStatus).toBe('finished');
    expect(store.shelfAll?.counts.reading).toBe(0);
    expect(store.shelfAll?.counts.finished).toBe(1);
  });

  it('removes a book from readingTracker.getShelf when status is set to unset', () => {
    const trackedItem: TrackedBookItem = {
      id: 'book-3',
      libraryId: 'lib-1',
      libraryName: 'Main Study',
      isVirtual: false,
      ownershipStatus: 'owned',
      title: 'Invisible Cities',
      author: 'Italo Calvino',
      format: 'physical',
      addedAt: '2026-01-01T00:00:00.000Z',
      readingStatus: 'want_to_read',
    };

    const {store, utils} = createMockCacheUtils({
      shelfAll: {
        items: [trackedItem],
        counts: recalculateShelfCounts([trackedItem]),
      },
    });

    applyOptimisticReadingStatusPatch(utils, {
      libraryId: 'lib-1',
      bookId: 'book-3',
      status: 'unset',
    });

    expect(store.shelfAll?.items).toHaveLength(0);
    expect(store.shelfAll?.counts.all).toBe(0);
    expect(store.shelfAll?.counts.want_to_read).toBe(0);
  });

  it('removes deleted books from book.list, getShelf, and getUnreadLibraryBooks', () => {
    const trackedItem: TrackedBookItem = {
      id: 'book-4',
      libraryId: 'lib-1',
      libraryName: 'Main Study',
      isVirtual: false,
      ownershipStatus: 'owned',
      title: 'Ficciones',
      author: 'Jorge Luis Borges',
      format: 'physical',
      addedAt: '2026-01-01T00:00:00.000Z',
      readingStatus: 'reading',
    };

    const {store, utils} = createMockCacheUtils({
      bookList: {books: [trackedItem]},
      shelfAll: {
        items: [trackedItem],
        counts: recalculateShelfCounts([trackedItem]),
      },
    });

    removeBookFromReadingCaches(utils, {
      libraryId: 'lib-1',
      bookId: 'book-4',
    });

    expect(store.bookList?.books).toHaveLength(0);
    expect(store.shelfAll?.items).toHaveLength(0);
    expect(store.shelfAll?.counts.reading).toBe(0);
  });

  it('invalidates all reading-status-dependent queries via invalidateReadingStatusQueries', async () => {
    const {utils, invalidations} = createMockCacheUtils();

    await invalidateReadingStatusQueries(utils, {
      libraryId: 'lib-1',
      bookId: 'book-1',
      includeLibraries: true,
    });

    expect(invalidations.shelf).toHaveBeenCalledTimes(1);
    expect(invalidations.unread).toHaveBeenCalledTimes(1);
    expect(invalidations.bookList).toHaveBeenCalledWith({libraryId: 'lib-1'});
    expect(invalidations.bookGet).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      bookId: 'book-1',
    });
    expect(invalidations.libraryGet).toHaveBeenCalledWith({
      libraryId: 'lib-1',
    });
    expect(invalidations.libraryList).toHaveBeenCalledTimes(1);
  });

  it('cancels in-flight warm shelf and book queries synchronously before patching so stale refetches cannot revert status', () => {
    const readingItem: TrackedBookItem = {
      id: 'book-home',
      libraryId: 'lib-1',
      libraryName: 'Home Study',
      isVirtual: false,
      ownershipStatus: 'owned',
      title: 'The Dispossessed',
      author: 'Ursula K. Le Guin',
      format: 'physical',
      addedAt: '2026-01-01T00:00:00.000Z',
      readingStatus: 'reading',
    };
    const stalePreMutationShelf: ReadingShelfSummary = {
      items: [readingItem],
      counts: recalculateShelfCounts([readingItem]),
    };

    const {store, utils, cancels} = createMockCacheUtils({
      bookGet: readingItem,
      bookList: {books: [readingItem]},
      shelfAll: stalePreMutationShelf,
      unread: [],
    });

    let shelfFetchCancelled = false;
    cancels.shelf.mockImplementation(() => {
      shelfFetchCancelled = true;
      return Promise.resolve();
    });

    applyOptimisticReadingStatusPatch(utils, {
      libraryId: 'lib-1',
      bookId: 'book-home',
      status: 'finished',
      bookHint: readingItem,
    });

    expect(cancels.shelf).toHaveBeenCalledWith({status: 'all'});
    expect(cancels.unread).toHaveBeenCalledWith({
      libraryId: '-',
      filter: {status: 'unread'},
    });
    expect(cancels.bookGet).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      bookId: 'book-home',
    });
    expect(cancels.bookList).toHaveBeenCalledWith({libraryId: 'lib-1'});

    commitReadingStatusDelta(utils, {
      libraryId: 'lib-1',
      bookId: 'book-home',
      status: 'finished',
      finishedAt: '2026-12-15T15:00:00.000Z',
      bookHint: readingItem,
    });

    // Simulate the slower in-flight background getShelf batch completing after toast:
    // TanStack Query skips setData when query.cancel() aborted the retryer.
    if (!shelfFetchCancelled) {
      store.shelfAll = stalePreMutationShelf;
    }

    expect(shelfFetchCancelled).toBe(true);
    expect(store.shelfAll?.items[0]?.readingStatus).toBe('finished');
    expect(store.shelfAll?.counts.reading).toBe(0);
    expect(store.shelfAll?.counts.finished).toBe(1);
  });

  it('does not abort cold queries with undefined cache data during partial reading-status patches', () => {
    const {utils, cancels} = createMockCacheUtils();

    applyOptimisticReadingStatusPatch(utils, {
      libraryId: 'lib-1',
      bookId: 'book-cold',
      status: 'finished',
    });

    expect(cancels.shelf).not.toHaveBeenCalled();
    expect(cancels.unread).not.toHaveBeenCalled();
    expect(cancels.bookGet).not.toHaveBeenCalled();
    expect(cancels.bookList).not.toHaveBeenCalled();

    // Full book upsert writes a standalone record to book.get and must force-cancel book.get
    commitBookUpsertDelta(utils, {
      libraryId: 'lib-1',
      book: {
        id: 'book-cold',
        title: 'Always Coming Home',
        author: 'Ursula K. Le Guin',
      },
    });
    expect(cancels.bookGet).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      bookId: 'book-cold',
    });
  });

  it('reconciles readingTracker.getRecommendations and filtered author book.list queries immediately on status changes and dismissals', () => {
    const qc = new QueryClient();
    const {utils} = createMockCacheUtils();

    const wodehouseBook: Book = {
      id: 'b-psmith',
      libraryId: 'lib-sterling',
      title: 'Psmith in the City',
      author: 'P. G. Wodehouse',
      format: 'physical',
      addedAt: '2026-01-01T00:00:00.000Z',
      readingStatus: 'unset',
    };
    const filteredAuthorKey = [
      ['books', 'list'],
      {
        input: {
          libraryId: 'lib-sterling',
          filter: {author: 'P. G. Wodehouse'},
          pageSize: 25,
        },
        type: 'query',
      },
    ] as const;
    const canonicalListKey = [
      ['books', 'list'],
      {input: {libraryId: 'lib-sterling'}, type: 'query'},
    ] as const;
    const recsBalancedKey = [
      ['recommendations', 'list'],
      {input: {filter: 'all', mood: 'balanced'}, type: 'query'},
    ] as const;

    qc.setQueryData(canonicalListKey, {books: [wodehouseBook], totalCount: 1});
    qc.setQueryData(filteredAuthorKey, {books: [wodehouseBook], totalCount: 1});
    qc.setQueryData(recsBalancedKey, {
      items: [
        {
          id: 'shelf:lib-sterling:b-psmith',
          title: 'Psmith in the City',
          author: 'P. G. Wodehouse',
          source: 'shelf',
          reason: 'Comedy classic',
          matchTag: 'From Your Libraries · Sterling Place',
          libraryId: 'lib-sterling',
          libraryName: 'Sterling Place',
          bookId: 'b-psmith',
          readingStatus: 'unset',
        },
        {
          id: 'ai:chalion',
          title: 'The Curse of Chalion',
          author: 'Lois McMaster Bujold',
          source: 'ai_curator',
          reason: 'Echoes Robin Hobb',
          matchTag: 'Curated Discovery',
          readingStatus: 'unset',
        },
      ],
    });

    // 1. Marking Want to Read updates readingStatus on both book.list permutations and getRecommendations
    commitReadingStatusDelta(
      utils,
      {
        libraryId: 'lib-sterling',
        bookId: 'b-psmith',
        status: 'want_to_read',
        bookHint: wodehouseBook,
      },
      qc,
    );
    expect(
      (qc.getQueryData(filteredAuthorKey) as {books: Book[]}).books[0]
        ?.readingStatus,
    ).toBe('want_to_read');
    expect(
      (
        qc.getQueryData(recsBalancedKey) as {
          items: Array<{bookId?: string; readingStatus?: string}>;
        }
      ).items[0]?.readingStatus,
    ).toBe('want_to_read');

    // 2. Starting to read ('reading') removes the book from Suggested Next Reads immediately
    commitReadingStatusDelta(
      utils,
      {
        libraryId: 'lib-sterling',
        bookId: 'b-psmith',
        status: 'reading',
        bookHint: wodehouseBook,
      },
      qc,
    );
    const afterStartRecs = qc.getQueryData(recsBalancedKey) as {
      items: Array<{title: string}>;
    };
    expect(afterStartRecs.items.map(i => i.title)).toEqual([
      'The Curse of Chalion',
    ]);

    // 3. Dismissing a recommendation removes it permanently from cached query data
    commitRecommendationDismissal(utils, {title: 'The Curse of Chalion'}, qc);
    const afterDismissRecs = qc.getQueryData(recsBalancedKey) as {
      items: Array<{title: string}>;
    };
    expect(afterDismissRecs.items).toHaveLength(0);
  });

  it('propagates library creation, rename, and purge across all scopes and Reading Room shelves with zero book.list refetches', () => {
    const qc = new QueryClient();
    const {store, utils, invalidations} = createMockCacheUtils({
      libraryName: 'Old Name',
      shelfAll: {
        items: [
          {
            id: 'b-1',
            libraryId: 'lib-1',
            libraryName: 'Old Name',
            isVirtual: false,
            ownershipStatus: 'owned',
            title: 'Dune',
            author: 'Frank Herbert',
            format: 'physical',
            addedAt: '2026-01-01T00:00:00.000Z',
            readingStatus: 'reading',
          },
          {
            id: 'b-keep',
            libraryId: 'lib-keep',
            libraryName: 'Keep Shelf',
            isVirtual: false,
            ownershipStatus: 'owned',
            title: 'Foundation',
            author: 'Isaac Asimov',
            format: 'physical',
            addedAt: '2026-01-02T00:00:00.000Z',
            readingStatus: 'finished',
          },
        ],
        counts: {
          all: 2,
          want_to_read: 0,
          reading: 1,
          finished: 1,
          abandoned: 0,
        },
      },
      unread: [
        {
          id: 'b-unread',
          libraryId: 'lib-1',
          libraryName: 'Old Name',
          title: 'Hyperion',
          author: 'Dan Simmons',
          format: 'physical',
          addedAt: '2026-01-03T00:00:00.000Z',
          readingStatus: 'unset',
        },
      ],
    });

    const ownedSharedKey = [
      ['libraries', 'list'],
      {input: {scopes: ['owned', 'shared']}, type: 'query'},
    ] as const;
    const recsKey = [
      ['recommendations', 'list'],
      {input: {filter: 'all'}, type: 'query'},
    ] as const;

    qc.setQueryData(ownedSharedKey, {
      libraries: [
        {id: 'lib-1', name: 'Old Name', ownerId: 'u-1', bookCount: 2},
      ],
      pendingInvites: [{id: 'lib-invite', name: 'Invited Shelf'}],
    });
    qc.setQueryData(recsKey, {
      items: [
        {
          id: 'shelf:lib-1:b-unread',
          title: 'Hyperion',
          author: 'Dan Simmons',
          source: 'shelf',
          reason: 'Space opera',
          matchTag: 'From Your Libraries · Old Name',
          libraryId: 'lib-1',
          libraryName: 'Old Name',
          bookId: 'b-unread',
        },
      ],
    });

    commitLibraryCreatedDelta(
      utils,
      {id: 'lib-new', name: 'New Archive', ownerId: 'u-1'},
      qc,
    );
    expect(
      (qc.getQueryData(ownedSharedKey) as {libraries: Library[]}).libraries.map(
        l => l.id,
      ),
    ).toEqual(['lib-new', 'lib-1']);

    commitLibraryRenamedDelta(
      utils,
      {libraryId: 'lib-1', name: 'Sterling Place'},
      qc,
    );
    expect(store.libraryGet?.name).toBe('Sterling Place');
    expect(
      (
        qc.getQueryData(ownedSharedKey) as {libraries: Library[]}
      ).libraries.find(l => l.id === 'lib-1')?.name,
    ).toBe('Sterling Place');
    expect(store.shelfAll?.items[0]?.libraryName).toBe('Sterling Place');
    expect(store.unread?.[0]?.libraryName).toBe('Sterling Place');
    expect(
      (
        qc.getQueryData(recsKey) as {
          items: Array<{libraryName?: string; matchTag: string}>;
        }
      ).items[0],
    ).toMatchObject({
      libraryName: 'Sterling Place',
      matchTag: 'From Your Libraries · Sterling Place',
    });
    expect(invalidations.bookList).not.toHaveBeenCalled();

    // Purging lib-1 evicts its library entry AND removes ghost books from shelf, unread, and recommendations
    qc.setQueryData(
      [['books', 'list'], {input: {libraryId: 'lib-1'}, type: 'query'}],
      {books: [{id: 'b-1', title: 'Dune'}]},
    );
    purgeLibraryFromClientCaches('lib-1', utils, qc);

    expect(
      qc.getQueryData([
        ['books', 'list'],
        {input: {libraryId: 'lib-1'}, type: 'query'},
      ]),
    ).toBeUndefined();
    expect(
      (qc.getQueryData(ownedSharedKey) as {libraries: Library[]}).libraries.map(
        l => l.id,
      ),
    ).toEqual(['lib-new']);
    expect(store.shelfAll?.items.map(i => i.id)).toEqual(['b-keep']);
    expect(store.shelfAll?.counts).toMatchObject({
      all: 1,
      reading: 0,
      finished: 1,
    });
    expect(store.unread).toEqual([]);
    expect((qc.getQueryData(recsKey) as {items: unknown[]}).items).toEqual([]);
  });

  it('propagates author standardization and metadata resets across book.list, warm book.get, Reading Room, and constellations', () => {
    const qc = new QueryClient();
    const {store, utils} = createMockCacheUtils({
      bookGet: {
        id: 'b-1',
        libraryId: 'lib-1',
        title: 'Carry On, Jeeves',
        author: 'PG Wodehouse',
        synopsis: 'Jeeves solves problems.',
        embedding: [0.1, 0.2],
        clusterCoordinates: {x: 1, y: 2, clusterId: 0},
        format: 'physical',
        addedAt: '2026-01-01T00:00:00.000Z',
      },
      shelfAll: {
        items: [
          {
            id: 'b-1',
            libraryId: 'lib-1',
            libraryName: 'Study',
            isVirtual: false,
            ownershipStatus: 'owned',
            title: 'Carry On, Jeeves',
            author: 'PG Wodehouse',
            synopsis: 'Jeeves solves problems.',
            format: 'physical',
            addedAt: '2026-01-01T00:00:00.000Z',
            readingStatus: 'reading',
          },
        ],
        counts: {
          all: 1,
          want_to_read: 0,
          reading: 1,
          finished: 0,
          abandoned: 0,
        },
      },
      unread: [
        {
          id: 'b-2',
          libraryId: 'lib-1',
          libraryName: 'Study',
          title: 'Right Ho, Jeeves',
          author: 'PG Wodehouse',
          synopsis: 'Gussie Fink-Nottle.',
          format: 'physical',
          addedAt: '2026-01-02T00:00:00.000Z',
          readingStatus: 'unset',
        },
      ],
    });

    const bookListKey = [
      ['books', 'list'],
      {input: {libraryId: 'lib-1'}, type: 'query'},
    ] as const;
    const bookGetKey = [
      ['books', 'get'],
      {input: {libraryId: 'lib-1', bookId: 'b-1'}, type: 'query'},
    ] as const;
    const constellationKey = [
      ['constellations', 'get'],
      {input: {libraryId: 'lib-1'}, type: 'query'},
    ] as const;

    qc.setQueryData(bookListKey, {
      books: [
        store.bookGet!,
        {
          id: 'b-2',
          libraryId: 'lib-1',
          title: 'Right Ho, Jeeves',
          author: 'PG Wodehouse',
          synopsis: 'Gussie Fink-Nottle.',
          format: 'physical',
          addedAt: '2026-01-02T00:00:00.000Z',
        },
      ],
    });
    qc.setQueryData(bookGetKey, store.bookGet!);
    qc.setQueryData(constellationKey, {clusters: [{id: 0}]});

    commitAuthorMergeDelta(
      utils,
      {
        libraryId: 'lib-1',
        canonicalAuthor: 'P. G. Wodehouse',
        updatedBookIds: ['b-1', 'b-2'],
        propagatedAuthorBio: 'English humorist.',
      },
      qc,
    );

    expect(store.bookGet?.author).toBe('P. G. Wodehouse');
    expect(store.bookGet?.authorBio).toBe('English humorist.');
    expect((qc.getQueryData(bookGetKey) as Book).author).toBe(
      'P. G. Wodehouse',
    );
    expect((qc.getQueryData(bookGetKey) as Book).authorBio).toBe(
      'English humorist.',
    );
    expect(
      (qc.getQueryData(bookListKey) as {books: Book[]}).books.map(
        b => b.author,
      ),
    ).toEqual(['P. G. Wodehouse', 'P. G. Wodehouse']);
    expect(store.shelfAll?.items[0]?.author).toBe('P. G. Wodehouse');
    expect(store.unread?.[0]?.author).toBe('P. G. Wodehouse');

    // Reset synopsis clears warm book.get, book.list, and Reading Room synopses
    commitLibraryMetadataResetDelta(
      utils,
      {libraryId: 'lib-1', metadataType: 'synopsis'},
      qc,
    );
    expect((qc.getQueryData(bookGetKey) as Book).synopsis).toBeUndefined();
    expect(store.shelfAll?.items[0]?.synopsis).toBeUndefined();
    expect(store.unread?.[0]?.synopsis).toBeUndefined();

    // Reset embedding evicts cached constellation topology
    commitLibraryMetadataResetDelta(
      utils,
      {libraryId: 'lib-1', metadataType: 'embedding'},
      qc,
    );
    expect(qc.getQueryData(constellationKey)).toBeUndefined();
  });
});
