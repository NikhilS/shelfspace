import {describe, it, expect} from 'vitest';
import type {Book} from '../types';
import {buildEnrichmentLibraryQueue} from './useCollectionScope';

function makeBook(overrides: Partial<Book> & {id: string}): Book {
  return {
    title: `Book ${overrides.id}`,
    author: 'Author',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('buildEnrichmentLibraryQueue (Reading Mode & Library Mode)', () => {
  it('excludes viewer-only shared libraries and external/deleted stubs in Reading Mode, grouping editable libraries for sequential draining', () => {
    const books: Book[] = [
      // Owned library A: missing geo, editable -> INCLUDED
      makeBook({id: 'a1', libraryId: 'lib-a', canEnrichBook: true}),
      makeBook({id: 'a2', libraryId: 'lib-a', canEnrichBook: true}),
      // Owned library A: already enriched -> EXCLUDED by predicate
      makeBook({
        id: 'a3',
        libraryId: 'lib-a',
        canEnrichBook: true,
        geoMetadata: {isNonEarth: true, locations: []},
      }),
      // Owned library A: unsupported -> EXCLUDED
      makeBook({
        id: 'a4',
        libraryId: 'lib-a',
        canEnrichBook: true,
        enrichmentStatus: {geo: 'unsupported'},
      }),
      // Viewer-only shared library B (`canEnrichBook: false`) -> EXCLUDED (prevents 403!)
      makeBook({id: 'b1', libraryId: 'lib-viewer', canEnrichBook: false}),
      // External/deleted stub (`canEnrichBook: false`) -> EXCLUDED (prevents infinite retry!)
      makeBook({id: 'ext1', libraryId: 'virtual_u1', canEnrichBook: false}),
      // User's own live virtual shelf book (`canEnrichBook: true`) -> INCLUDED
      makeBook({id: 'v1', libraryId: 'virtual_u1', canEnrichBook: true}),
    ];

    const summary = buildEnrichmentLibraryQueue({
      books,
      isReadingMode: true,
      canEdit: true,
      canonicalType: 'geo',
      filterPredicate: b => !b.geoMetadata,
    });

    expect(summary.hasEnrichableBooks).toBe(true);
    expect(summary.totalMissingCount).toBe(3);
    expect(
      summary.librariesQueue.map(entry => ({
        libraryId: entry.libraryId,
        ids: entry.books.map(b => b.id),
      })),
    ).toEqual([
      {libraryId: 'lib-a', ids: ['a1', 'a2']},
      {libraryId: 'virtual_u1', ids: ['v1']},
    ]);
  });

  it('returns empty queue in Library Mode when canEdit is false (viewer)', () => {
    const books: Book[] = [makeBook({id: 'b1', libraryId: 'lib-1'})];

    const viewerSummary = buildEnrichmentLibraryQueue({
      books,
      isReadingMode: false,
      libraryId: 'lib-1',
      canEdit: false,
      canonicalType: 'temporal',
      filterPredicate: b => !b.temporalMetadata,
    });

    expect(viewerSummary.totalMissingCount).toBe(0);
    expect(viewerSummary.librariesQueue).toEqual([]);
    expect(viewerSummary.hasEnrichableBooks).toBe(false);
  });
});
