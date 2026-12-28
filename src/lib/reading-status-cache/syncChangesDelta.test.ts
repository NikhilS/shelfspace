import {beforeEach, describe, expect, it, vi} from 'vitest';
import {
  selectBookWithOverlay,
  selectLibraryBooks,
  useEntityCacheStore,
} from '../../stores/entityCacheStore';
import type {Book, Library, ReadingShelfSummary} from '../../types';
import {
  applySyncChangesDeltaDetailed,
  reconcileLibraryHeroDelta,
  resetHeroReconciliationsForTests,
} from './syncChangesDelta';
import type {ReadingStatusCacheUtils} from './types';

function makeBook(id: string, overrides: Partial<Book> = {}): Book {
  return {
    id,
    libraryId: 'lib-1',
    title: `Book ${id}`,
    author: 'Author',
    format: 'physical',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeLibrary(overrides: Partial<Library> = {}): Library {
  return {
    id: 'lib-1',
    name: 'Main Archive',
    ownerId: 'u-1',
    ownerName: 'Ada Reader',
    bookCount: 1205,
    createdAt: '2026-01-01T00:00:00.000Z',
    heroConfig: {
      style: 'cover_mosaic',
      seed: 1,
      source: 'rendered',
      renderId: 'r_initial',
      renditions: {
        panorama: 'https://storage.example.com/1-panorama.webp',
        standard: 'https://storage.example.com/1-standard.webp',
        compact: 'https://storage.example.com/1-compact.webp',
      },
      featured: [
        {
          bookId: 'b-1',
          title: 'Book b-1',
          author: 'Author',
          coverUrl: 'https://example.com/1.jpg',
        },
      ],
      renderedAt: '2026-01-01T00:00:00.000Z',
    },
    ...overrides,
  };
}

describe('Unified syncChangesDelta client cache consolidation', () => {
  beforeEach(() => {
    useEntityCacheStore.getState().clearAllEntities();
    resetHeroReconciliationsForTests();
  });

  it('reconciles >1,000 drained book.list entries, preserves book.get heavy fields, syncs readingTracker.getShelf, and signals hero drift', async () => {
    const library = makeLibrary();
    useEntityCacheStore.getState().upsertLibrary(library);

    // Seed 1,205 drained books (> 1,000 first-page cap)
    const drainedBooks: Book[] = [];
    for (let i = 1; i <= 1205; i++) {
      drainedBooks.push(makeBook(`b-${i}`));
    }
    const heavyBook1: Book = makeBook('b-1', {
      title: 'Dune',
      synopsis: 'Full Arrakis synopsis from /bookDetails',
      authorBio: 'Frank Herbert biography',
      embedding: [0.1, 0.2, 0.3],
      clusterCoordinates: {x: 1.5, y: -2.5, clusterId: 2},
    });
    drainedBooks[0] = heavyBook1;
    useEntityCacheStore.getState().hydrateLibraryBooks('lib-1', drainedBooks);

    // In-memory TanStack Query cache slots
    let bookListSlot: {books: Book[]; totalCount?: number} = {
      books: [...drainedBooks],
      totalCount: 1205,
    };
    const bookGetSlots = new Map<string, Book | undefined>([
      ['b-1', {...heavyBook1}],
      ['b-2', makeBook('b-2')],
    ]);
    let shelfSlot: ReadingShelfSummary = {
      items: [
        {
          ...heavyBook1,
          libraryId: 'lib-1',
          libraryName: 'Main Archive',
          isVirtual: false,
          canEnrichBook: true,
          ownershipStatus: 'owned',
          readingStatus: 'reading',
          userRating: 5,
        },
        {
          ...makeBook('b-2'),
          libraryId: 'lib-1',
          libraryName: 'Main Archive',
          isVirtual: false,
          canEnrichBook: true,
          ownershipStatus: 'owned',
          readingStatus: 'want_to_read',
        },
      ],
      counts: {
        all: 2,
        want_to_read: 1,
        reading: 1,
        finished: 0,
        abandoned: 0,
      },
    };
    let libraryGetSlot: Library | undefined = {...library};
    let libraryListSlot: {libraries: Library[]} = {libraries: [{...library}]};

    const applySlotUpdate = <Data>(prev: Data, updater: unknown): Data => {
      if (typeof updater === 'function') {
        const fn = updater as (old: Data) => Data;
        return fn(prev);
      }
      return updater as Data;
    };

    const utils: ReadingStatusCacheUtils = {
      book: {
        list: {
          getData: () => bookListSlot,
          setData: (_input, updater) => {
            bookListSlot = applySlotUpdate(bookListSlot, updater);
          },
        },
        get: {
          getData: input =>
            input ? bookGetSlots.get(input.bookId) : undefined,
          setData: (input, updater) => {
            const prev = bookGetSlots.get(input.bookId);
            bookGetSlots.set(input.bookId, applySlotUpdate(prev, updater));
          },
        },
      },
      readingTracker: {
        getShelf: {
          getData: () => shelfSlot,
          setData: (_input, updater) => {
            shelfSlot = applySlotUpdate(shelfSlot, updater);
          },
        },
      },
      library: {
        get: {
          getData: () => libraryGetSlot,
          setData: (_input, updater) => {
            libraryGetSlot = applySlotUpdate(libraryGetSlot, updater);
          },
        },
        list: {
          getData: () => libraryListSlot,
          setData: (_input, updater) => {
            libraryListSlot = applySlotUpdate(libraryListSlot, updater);
          },
        },
      },
    };

    // Lightweight syncChanges delta updates b-1 (omitting heavy fields), inserts b-1206, deletes b-2,
    // and reports a newer heroConfig.renderedAt from background scheduleHeroRefresh.
    const result = applySyncChangesDeltaDetailed(
      'lib-1',
      {
        upsertedBooks: [
          makeBook('b-1', {
            title: 'Dune (Deluxe Edition)',
            coverUrl: 'https://example.com/dune-deluxe.jpg',
          }),
          makeBook('b-1206', {title: 'Dune Messiah'}),
        ],
        deletedBookIds: ['b-2'],
        totalCount: 1205,
        libraryHeroUpdatedAt: '2026-02-01T12:00:00.000Z',
      },
      utils,
    );

    expect(result.changedCount).toBe(3);
    expect(result.shouldReconcileHero).toBe(true);

    // 1. book.list preserved all >1,000 drained books (1205 - 1 deleted + 1 inserted = 1205)
    expect(bookListSlot.books).toHaveLength(1205);
    expect(bookListSlot.books[0]?.id).toBe('b-1206');
    expect(bookListSlot.books.find(b => b.id === 'b-2')).toBeUndefined();
    expect(bookListSlot.books.find(b => b.id === 'b-1205')).toBeDefined();

    // 2. book.get and entityCacheStore preserved heavy /bookDetails fields on b-1 while applying new metadata
    const cachedDetail = bookGetSlots.get('b-1');
    expect(cachedDetail?.title).toBe('Dune (Deluxe Edition)');
    expect(cachedDetail?.coverUrl).toBe('https://example.com/dune-deluxe.jpg');
    expect(cachedDetail?.synopsis).toBe(
      'Full Arrakis synopsis from /bookDetails',
    );
    expect(cachedDetail?.authorBio).toBe('Frank Herbert biography');
    expect(cachedDetail?.embedding).toEqual([0.1, 0.2, 0.3]);
    expect(cachedDetail?.clusterCoordinates).toEqual({
      x: 1.5,
      y: -2.5,
      clusterId: 2,
    });
    expect(bookGetSlots.get('b-2')).toBeUndefined();

    const entityBook1 = selectBookWithOverlay(
      useEntityCacheStore.getState(),
      'lib-1',
      'b-1',
    );
    expect(entityBook1?.title).toBe('Dune (Deluxe Edition)');
    expect(entityBook1?.synopsis).toBe(
      'Full Arrakis synopsis from /bookDetails',
    );
    expect(entityBook1?.embedding).toEqual([0.1, 0.2, 0.3]);
    expect(
      selectLibraryBooks(useEntityCacheStore.getState(), 'lib-1'),
    ).toHaveLength(1205);

    // 3. readingTracker.getShelf updated b-1 while keeping personal status/rating and removed deleted b-2
    expect(shelfSlot.items).toHaveLength(1);
    expect(shelfSlot.items[0]).toMatchObject({
      id: 'b-1',
      title: 'Dune (Deluxe Edition)',
      coverUrl: 'https://example.com/dune-deluxe.jpg',
      readingStatus: 'reading',
      userRating: 5,
      synopsis: 'Full Arrakis synopsis from /bookDetails',
    });
    expect(shelfSlot.counts).toEqual({
      all: 1,
      want_to_read: 0,
      reading: 1,
      finished: 0,
      abandoned: 0,
    });

    // 4. Reconciling hero evolution via deduplicated library.get updates entityStore, library.get, and library.list
    const evolvedLibrary = makeLibrary({
      heroConfig: {
        style: 'cover_mosaic',
        seed: 2,
        source: 'rendered',
        renderId: 'r_evolved',
        renditions: {
          panorama: 'https://storage.example.com/2-panorama.webp',
          standard: 'https://storage.example.com/2-standard.webp',
          compact: 'https://storage.example.com/2-compact.webp',
        },
        featured: [
          {
            bookId: 'b-1206',
            title: 'Dune Messiah',
            author: 'Author',
            coverUrl: 'https://example.com/messiah.jpg',
          },
        ],
        renderedAt: '2026-02-01T12:00:00.000Z',
      },
    });
    const fetchLibrary = vi.fn(async () => evolvedLibrary);

    const [firstRes, secondRes] = await Promise.all([
      reconcileLibraryHeroDelta({libraryId: 'lib-1', utils, fetchLibrary}),
      reconcileLibraryHeroDelta({libraryId: 'lib-1', utils, fetchLibrary}),
    ]);

    expect(fetchLibrary).toHaveBeenCalledTimes(1);
    expect(firstRes?.heroConfig?.renderedAt).toBe('2026-02-01T12:00:00.000Z');
    expect(secondRes?.heroConfig?.renderedAt).toBe('2026-02-01T12:00:00.000Z');
    expect(libraryGetSlot?.heroConfig?.featured[0]?.bookId).toBe('b-1206');
    expect(libraryListSlot.libraries[0]?.heroConfig?.featured[0]?.bookId).toBe(
      'b-1206',
    );
    expect(
      useEntityCacheStore.getState().librariesById['lib-1']?.heroConfig
        ?.featured[0]?.bookId,
    ).toBe('b-1206');
  });
});
