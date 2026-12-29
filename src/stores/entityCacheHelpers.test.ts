import {beforeEach, describe, expect, it} from 'vitest';
import type {Book, Library, TrackedBookItem} from '../types';
import {
  clearBookEnrichmentFieldOnEntity,
  hydrateEntityStoreFromPersistedQuery,
  makeEntityBookKey,
  normalizeCleanIsbn,
  normalizeStatusValue,
  selectBookWithOverlay,
  selectLibraryBooks,
} from './entityCacheHelpers';
import {useEntityCacheStore} from './entityCacheStore';

function createSampleBook(overrides: Partial<Book> = {}): Book {
  return {
    id: 'book-1',
    title: 'Invisible Cities',
    author: 'Italo Calvino',
    isbn: '978-0-15-645380-6',
    cleanIsbn: '9780156453806',
    addedAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

function createSampleLibrary(overrides: Partial<Library> = {}): Library {
  return {
    id: 'lib-1',
    name: 'Modern Classics',
    ownerId: 'user-1',
    ownerName: 'Test Owner',
    createdAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('entityCacheHelpers', () => {
  beforeEach(() => {
    useEntityCacheStore.getState().clearAllEntities();
  });

  describe('normalizeStatusValue & normalizeCleanIsbn', () => {
    it('normalizes canonical reading status tokens and maps unknown inputs to unset', () => {
      expect(normalizeStatusValue('finished')).toBe('finished');
      expect(normalizeStatusValue('reading')).toBe('reading');
      expect(normalizeStatusValue('want_to_read')).toBe('want_to_read');
      expect(normalizeStatusValue('abandoned')).toBe('abandoned');
      expect(normalizeStatusValue('unset')).toBe('unset');
      expect(normalizeStatusValue(null)).toBe('unset');
      expect(normalizeStatusValue(undefined)).toBe('unset');
      expect(normalizeStatusValue('unknown_legacy_token')).toBe('unset');
    });

    it('strips hyphens and uppercases ISBN-10 check digit X', () => {
      expect(normalizeCleanIsbn('0-19-852663-x')).toBe('019852663X');
      expect(normalizeCleanIsbn('978-0-15-645380-6')).toBe('9780156453806');
      expect(normalizeCleanIsbn(null)).toBe('');
      expect(normalizeCleanIsbn('')).toBe('');
    });

    it('formats composite entity keys consistently', () => {
      expect(makeEntityBookKey('lib-1', 'book-1')).toBe('lib-1:book-1');
    });
  });

  describe('selectBookWithOverlay & selectLibraryBooks', () => {
    it('merges canonical and ISBN-indexed reading state overlays onto hydrated books', () => {
      const store = useEntityCacheStore.getState();
      const bookA = createSampleBook({id: 'book-a'});
      const bookB = createSampleBook({
        id: 'book-b',
        title: 'If on a winter’s night a traveler',
        isbn: '9780156439619',
        cleanIsbn: '9780156439619',
      });
      store.hydrateLibraryBooks('lib-1', [bookA, bookB]);

      // Patch canonical overlay on book-a
      store.patchReadingState({
        libraryId: 'lib-1',
        bookId: 'book-a',
        status: 'reading',
        rating: 5,
        startedAt: '2026-11-01T00:00:00.000Z',
      });

      // Patch external ISBN-indexed overlay matching book-b across libraries
      store.patchReadingState({
        libraryId: 'virtual_external',
        bookId: 'ext-b',
        isbn: '9780156439619',
        cleanIsbn: '9780156439619',
        status: 'finished',
        rating: 4,
        finishedAt: '2026-11-10T00:00:00.000Z',
      });

      const nextState = useEntityCacheStore.getState();
      const hydratedA = selectBookWithOverlay(nextState, 'lib-1', 'book-a');
      expect(hydratedA?.readingStatus).toBe('reading');
      expect(hydratedA?.userRating).toBe(5);
      expect(hydratedA?.startedAt).toBe('2026-11-01T00:00:00.000Z');

      const hydratedB = selectBookWithOverlay(nextState, 'lib-1', 'book-b');
      expect(hydratedB?.readingStatus).toBe('finished');
      expect(hydratedB?.userRating).toBe(4);
      expect(hydratedB?.finishedAt).toBe('2026-11-10T00:00:00.000Z');

      const libraryBooks = selectLibraryBooks(nextState, 'lib-1');
      expect(libraryBooks).toHaveLength(2);
      expect(libraryBooks.map(b => b.readingStatus)).toEqual([
        'reading',
        'finished',
      ]);
      expect(selectLibraryBooks(nextState, 'unknown-lib')).toEqual([]);
    });
  });

  describe('clearBookEnrichmentFieldOnEntity', () => {
    it('clears genre, coverImage, synopsis, authorBio, embedding, geo, temporal, and series metadata and records missingFlags', () => {
      const richBook = createSampleBook({
        primaryGenre: 'Literary Fiction',
        primaryGenreLower: 'literary fiction',
        subgenres: ['Fable'],
        isCustomPrimary: true,
        coverUrl: 'https://covers.example.com/1.jpg',
        coverUrlRaw: 'http://covers.example.com/1.jpg',
        coverCandidates: [
          {
            url: 'https://covers.example.com/1.jpg',
            source: 'open_library',
          },
        ],
        synopsis: 'Marco Polo describes imagined cities.',
        authorBio: 'Italian novelist and journalist.',
        embedding: [0.1, 0.2, 0.3],
        clusterCoordinates: {x: 1, y: 2, clusterId: 1},
        geoMetadata: {
          isNonEarth: false,
          countries: [
            {
              countryCode: 'IT',
              name: 'Italy',
              macroRegion: 'Europe',
              coordinates: {lat: 41.8719, lng: 12.5674},
              sublocations: [
                {
                  name: 'Venice',
                  adminLevel: 'city',
                  coordinates: {lat: 45.44, lng: 12.31},
                },
              ],
            },
          ],
        },
        temporalMetadata: {
          eraName: '13th Century',
          startYear: 1271,
          endYear: 1295,
        },
        series: 'Standalone',
        enrichmentStatus: {
          genre: 'completed',
          coverImage: 'completed',
          synopsis: 'completed',
          authorBio: 'completed',
          embedding: 'completed',
          geo: 'completed',
          temporal: 'completed',
          series: 'completed',
        },
        fieldSources: {
          genre: 'gemini_decision',
          primaryGenre: 'gemini_decision',
          coverImage: 'open_library',
          coverUrl: 'open_library',
          synopsis: 'google_books',
        },
        skippedProviders: ['open_library'],
        missingFlags: [],
        bookDetailsMetadata: {
          hasSynopsis: true,
          hasAuthorBio: true,
          hasEmbedding: true,
          hasClusterCoordinates: true,
        },
      });

      const afterGenre = clearBookEnrichmentFieldOnEntity(richBook, 'genre');
      expect(afterGenre.primaryGenre).toBeUndefined();
      expect(afterGenre.primaryGenreLower).toBeUndefined();
      expect(afterGenre.subgenres).toEqual([]);
      expect(afterGenre.isCustomPrimary).toBe(false);
      expect(afterGenre.enrichmentStatus?.genre).toBeUndefined();
      expect(afterGenre.fieldSources?.genre).toBeUndefined();
      expect(afterGenre.fieldSources?.primaryGenre).toBeUndefined();
      expect(afterGenre.skippedProviders).toBeUndefined();
      expect(afterGenre.missingFlags).toContain('genre');

      const afterCover = clearBookEnrichmentFieldOnEntity(
        afterGenre,
        'coverImage',
      );
      expect(afterCover.coverUrl).toBeUndefined();
      expect(afterCover.coverUrlRaw).toBeUndefined();
      expect(afterCover.coverCandidates).toBeUndefined();
      expect(afterCover.fieldSources?.coverUrl).toBeUndefined();
      expect(afterCover.missingFlags).toContain('coverImage');

      const afterSynopsis = clearBookEnrichmentFieldOnEntity(
        afterCover,
        'synopsis',
      );
      expect(afterSynopsis.synopsis).toBeUndefined();
      expect(afterSynopsis.bookDetailsMetadata?.hasSynopsis).toBe(false);

      const afterBio = clearBookEnrichmentFieldOnEntity(
        afterSynopsis,
        'authorBio',
      );
      expect(afterBio.authorBio).toBeUndefined();
      expect(afterBio.bookDetailsMetadata?.hasAuthorBio).toBe(false);

      const afterEmbedding = clearBookEnrichmentFieldOnEntity(
        afterBio,
        'embedding',
      );
      expect(afterEmbedding.embedding).toBeUndefined();
      expect(afterEmbedding.clusterCoordinates).toBeUndefined();
      expect(afterEmbedding.bookDetailsMetadata?.hasEmbedding).toBe(false);
      expect(afterEmbedding.bookDetailsMetadata?.hasClusterCoordinates).toBe(
        false,
      );

      const afterGeo = clearBookEnrichmentFieldOnEntity(afterEmbedding, 'geo');
      expect(afterGeo.geoMetadata).toBeUndefined();

      const afterTemporal = clearBookEnrichmentFieldOnEntity(
        afterGeo,
        'temporal',
      );
      expect(afterTemporal.temporalMetadata).toBeUndefined();

      const afterSeries = clearBookEnrichmentFieldOnEntity(
        afterTemporal,
        'series',
      );
      expect(afterSeries.series).toBeUndefined();
    });
  });

  describe('hydrateEntityStoreFromPersistedQuery', () => {
    it('hydrates libraries.list, libraries.get, books.list, books.get, and readingStates.list without clobbering optimistic mutations', () => {
      const lib1 = createSampleLibrary({id: 'lib-1'});
      const lib2 = createSampleLibrary({id: 'lib-2', name: 'Poetry'});

      hydrateEntityStoreFromPersistedQuery(
        useEntityCacheStore.getState(),
        'libraries.list',
        undefined,
        [lib1],
      );
      hydrateEntityStoreFromPersistedQuery(
        useEntityCacheStore.getState(),
        'libraries.get',
        {libraryId: 'lib-2'},
        lib2,
      );
      expect(Object.keys(useEntityCacheStore.getState().librariesById)).toEqual(
        ['lib-1', 'lib-2'],
      );

      const book1 = createSampleBook({id: 'book-1'});
      hydrateEntityStoreFromPersistedQuery(
        useEntityCacheStore.getState(),
        'books.list',
        {libraryId: 'lib-1'},
        {books: [book1]},
      );
      expect(
        selectBookWithOverlay(useEntityCacheStore.getState(), 'lib-1', 'book-1')
          ?.title,
      ).toBe('Invisible Cities');

      // Mark book-2 with an in-flight optimistic mutation before books.get persistence arrives
      useEntityCacheStore
        .getState()
        .patchBookOptimistically('lib-2', 'book-2', {title: 'Optimistic Edit'});
      const stalePersistedBook2 = createSampleBook({
        id: 'book-2',
        title: 'Stale Persisted Title',
      });
      hydrateEntityStoreFromPersistedQuery(
        useEntityCacheStore.getState(),
        'books.get',
        {libraryId: 'lib-2', bookId: 'book-2'},
        stalePersistedBook2,
      );
      expect(
        useEntityCacheStore.getState().booksByKey['lib-2:book-2']?.title,
      ).toBe('Optimistic Edit');

      // Even after an optimistic deletion removes booksByKey['lib-2:book-2'], nonzero mutationVersion blocks stale hydration
      useEntityCacheStore.getState().removeBooks('lib-2', ['book-2']);
      hydrateEntityStoreFromPersistedQuery(
        useEntityCacheStore.getState(),
        'books.get',
        {libraryId: 'lib-2', bookId: 'book-2'},
        stalePersistedBook2,
      );
      expect(
        useEntityCacheStore.getState().booksByKey['lib-2:book-2'],
      ).toBeUndefined();

      // Clean book-3 without optimistic mutation hydrates from books.get
      const cleanBook3 = createSampleBook({
        id: 'book-3',
        title: 'The Baron in the Trees',
      });
      hydrateEntityStoreFromPersistedQuery(
        useEntityCacheStore.getState(),
        'books.get',
        {libraryId: 'lib-2', bookId: 'book-3'},
        cleanBook3,
      );
      expect(
        selectBookWithOverlay(useEntityCacheStore.getState(), 'lib-2', 'book-3')
          ?.title,
      ).toBe('The Baron in the Trees');

      const shelfItem: TrackedBookItem = {
        id: 'book-1',
        libraryId: 'lib-1',
        libraryName: 'Modern Classics',
        isVirtual: false,
        ownershipStatus: 'owned',
        title: 'Invisible Cities',
        author: 'Italo Calvino',
        addedAt: '2026-10-01T00:00:00.000Z',
        readingStatus: 'reading',
        updatedAt: '2026-11-15T00:00:00.000Z',
      };
      hydrateEntityStoreFromPersistedQuery(
        useEntityCacheStore.getState(),
        'readingStates.list',
        undefined,
        {items: [shelfItem]},
      );
      expect(
        selectBookWithOverlay(useEntityCacheStore.getState(), 'lib-1', 'book-1')
          ?.readingStatus,
      ).toBe('reading');

      // Also indexes cold Reading Room shelf & unread books into booksByKey for 0ms Cmd+K search
      const coldShelfItem: TrackedBookItem = {
        id: 'book-unvisited',
        libraryId: 'lib-unvisited',
        libraryName: 'Sterling Place',
        isVirtual: false,
        ownershipStatus: 'owned',
        title: 'Psmith, Journalist',
        author: 'P. G. Wodehouse',
        addedAt: '2026-10-01T00:00:00.000Z',
        readingStatus: 'reading',
      };
      hydrateEntityStoreFromPersistedQuery(
        useEntityCacheStore.getState(),
        'readingStates.list',
        undefined,
        {items: [coldShelfItem]},
      );
      hydrateEntityStoreFromPersistedQuery(
        useEntityCacheStore.getState(),
        'books.list',
        {libraryId: '-', filter: {status: 'unread'}},
        {
          books: [
            {
              id: 'book-unread-1',
              libraryId: 'lib-unvisited',
              libraryName: 'Sterling Place',
              title: 'The Curse of Chalion',
              author: 'Lois McMaster Bujold',
              addedAt: '2026-10-02T00:00:00.000Z',
              readingStatus: 'unset',
            },
          ],
          totalCount: 1,
        },
      );
      expect(
        selectBookWithOverlay(
          useEntityCacheStore.getState(),
          'lib-unvisited',
          'book-unvisited',
        )?.title,
      ).toBe('Psmith, Journalist');
      expect(
        selectBookWithOverlay(
          useEntityCacheStore.getState(),
          'lib-unvisited',
          'book-unread-1',
        )?.title,
      ).toBe('The Curse of Chalion');
      expect(
        useEntityCacheStore.getState().bookIdsByLibrary['lib-unvisited'],
      ).toBeUndefined();
    });
  });
});
