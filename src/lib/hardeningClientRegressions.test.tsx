import {describe, it, expect, vi, beforeEach} from 'vitest';
import {commitBookUpsertDelta} from './readingStatusCache/deltaCommitters';
import {applyBookPatchesToCaches} from '../hooks/bulkEnrichmentHelpers';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import {handleTablistKeyDown} from './tablistA11y';
import type {Book, Library} from '../types';
import type {ReadingStatusCacheUtils} from './readingStatusCache/types';

describe('Post-Audit Hardening Regressions (Client Cache, Enrichment & A11y)', () => {
  beforeEach(() => {
    useEntityCacheStore.getState().clearAllEntities();
  });

  it('P1-2: commitBookUpsertDelta preserves synopsis, authorBio, embedding, and clusterCoordinates on partial book edits', () => {
    const existingBook: Book = {
      id: 'b-heavy',
      libraryId: 'lib-1',
      title: 'The Left Hand of Darkness',
      author: 'Ursula K. Le Guin',
      format: 'physical',
      addedAt: '2026-06-01T00:00:00.000Z',
      synopsis: 'An envoy visits the winter planet Gethen.',
      authorBio: 'Celebrated American author of speculative fiction.',
      embedding: [0.12, 0.34, 0.56],
      clusterCoordinates: {
        x: 1.5,
        y: -2.2,
        clusterId: 3,
        clusterName: 'Sci-Fi',
      },
    };

    useEntityCacheStore.getState().hydrateLibraryBooks('lib-1', [existingBook]);

    let bookGetCache: unknown = existingBook;
    let bookListCache: {books: Book[]; totalCount: number} = {
      books: [existingBook],
      totalCount: 1,
    };

    const utils = {
      book: {
        get: {
          setData: (_input: unknown, updater: (old: unknown) => unknown) => {
            bookGetCache = updater(bookGetCache);
          },
          getData: () => bookGetCache,
        },
        list: {
          setData: (_input: unknown, updater: (old: unknown) => unknown) => {
            bookListCache = updater(bookListCache) as typeof bookListCache;
          },
          getData: () => bookListCache,
        },
      },
    } as unknown as ReadingStatusCacheUtils;

    // Simulate EditBookForm save with omitted heavy fields (and even accidental undefined keys)
    commitBookUpsertDelta(utils, {
      libraryId: 'lib-1',
      book: {
        id: 'b-heavy',
        libraryId: 'lib-1',
        title: 'The Left Hand of Darkness (50th Anniversary)',
        author: 'Ursula K. Le Guin',
        format: 'physical',
        synopsis: undefined,
        authorBio: undefined,
        embedding: undefined,
        clusterCoordinates: undefined,
      },
      bookCountDelta: 0,
    });

    const updatedGet = bookGetCache as Book;
    expect(updatedGet.title).toBe(
      'The Left Hand of Darkness (50th Anniversary)',
    );
    expect(updatedGet.synopsis).toBe(
      'An envoy visits the winter planet Gethen.',
    );
    expect(updatedGet.authorBio).toBe(
      'Celebrated American author of speculative fiction.',
    );
    expect(updatedGet.embedding).toEqual([0.12, 0.34, 0.56]);
    expect(updatedGet.clusterCoordinates).toEqual({
      x: 1.5,
      y: -2.2,
      clusterId: 3,
      clusterName: 'Sci-Fi',
    });

    const updatedListBook = bookListCache.books[0];
    expect(updatedListBook.synopsis).toBe(
      'An envoy visits the winter planet Gethen.',
    );
    expect(updatedListBook.authorBio).toBe(
      'Celebrated American author of speculative fiction.',
    );
  });

  it('P2: applyBookPatchesToCaches deep-merges enrichmentStatus and bookDetailsMetadata without clobbering sibling keys', () => {
    const initial: Book = {
      id: 'b-maps',
      libraryId: 'lib-1',
      title: 'Dune',
      author: 'Frank Herbert',
      format: 'physical',
      addedAt: '2026-06-01T00:00:00.000Z',
      enrichmentStatus: {genre: 'completed', geo: 'completed'},
      bookDetailsMetadata: {hasSynopsis: true, hasAuthorBio: false},
    };
    useEntityCacheStore.getState().hydrateLibraryBooks('lib-1', [initial]);

    applyBookPatchesToCaches(
      'lib-1',
      [
        {
          id: 'b-maps',
          enrichmentStatus: {temporal: 'completed'},
          bookDetailsMetadata: {hasEmbedding: true},
        },
      ],
      null,
    );

    const stored = useEntityCacheStore.getState().booksByKey['lib-1:b-maps'];
    expect(stored.enrichmentStatus).toEqual({
      genre: 'completed',
      geo: 'completed',
      temporal: 'completed',
    });
    expect(stored.bookDetailsMetadata).toEqual({
      hasSynopsis: true,
      hasAuthorBio: false,
      hasEmbedding: true,
    });
  });

  it('P2: useEntityCacheStore.removeLibrary evicts deleted library and all its books', () => {
    const lib: Library = {
      id: 'lib-rm',
      name: 'Temporary Shelf',
      ownerId: 'u1',
      ownerName: 'Reader',
      createdAt: '2026-06-01T00:00:00.000Z',
      bookCount: 1,
    };
    useEntityCacheStore.getState().upsertLibrary(lib);
    useEntityCacheStore.getState().hydrateLibraryBooks('lib-rm', [
      {
        id: 'b1',
        libraryId: 'lib-rm',
        title: 'Book One',
        author: 'Author',
        format: 'physical',
        addedAt: '2026-06-01T00:00:00.000Z',
      },
    ]);

    expect(
      useEntityCacheStore.getState().librariesById['lib-rm'],
    ).toBeDefined();
    expect(
      useEntityCacheStore.getState().booksByKey['lib-rm:b1'],
    ).toBeDefined();

    useEntityCacheStore.getState().removeLibrary('lib-rm');
    expect(
      useEntityCacheStore.getState().librariesById['lib-rm'],
    ).toBeUndefined();
    expect(
      useEntityCacheStore.getState().booksByKey['lib-rm:b1'],
    ).toBeUndefined();
    expect(
      useEntityCacheStore.getState().bookIdsByLibrary['lib-rm'],
    ).toBeUndefined();
  });

  it('P2: handleTablistKeyDown ignores modifier-key browser shortcuts (Cmd/Ctrl/Alt + Arrow)', () => {
    const onSelect = vi.fn();
    for (const modifier of [
      {metaKey: true, ctrlKey: false, altKey: false},
      {metaKey: false, ctrlKey: true, altKey: false},
      {metaKey: false, ctrlKey: false, altKey: true},
    ]) {
      const preventDefault = vi.fn();
      handleTablistKeyDown(
        {
          key: 'ArrowLeft',
          ...modifier,
          preventDefault,
          currentTarget: {closest: () => null},
        } as unknown as React.KeyboardEvent<HTMLElement>,
        ['one', 'two'],
        'two',
        onSelect,
      );
      expect(preventDefault).not.toHaveBeenCalled();
    }
    expect(onSelect).not.toHaveBeenCalled();
  });
});
