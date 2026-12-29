import {describe, it, expect, vi} from 'vitest';
import {
  buildBooksCsv,
  buildBooksJson,
  buildExportFilename,
  countMatchedExportReviews,
  escapeCsvField,
  formatExportIsoDate,
  getCsvColumnHeaders,
  resolveExportReviewForBook,
  sanitizeSpreadsheetCell,
  triggerSafeFileDownload,
  type BooksJsonExportEnvelope,
} from './bookExport';
import type {Book, ExportReviewEntry} from '../types';

const sampleBooks: Book[] = [
  {
    id: 'b-owned-1',
    libraryId: 'lib-living',
    libraryName: 'Living Room Shelf',
    isVirtual: false,
    ownershipStatus: 'owned',
    title: 'The Left Hand of Darkness',
    author: 'Ursula K. Le Guin',
    series: 'Hainish Cycle #4',
    isbn: '9780441478125',
    cleanIsbn: '9780441478125',
    publishedDate: '1969',
    primaryGenre: 'Science Fiction',
    subgenres: ['Anthropological Sci-Fi', 'Classic Sci-Fi'],
    format: 'physical',
    readingStatus: 'finished',
    userRating: 5,
    startedAt: '2026-01-10T08:00:00.000Z',
    finishedAt: '2026-01-24T21:30:00.000Z',
    coverUrl: 'https://example.com/gethen.jpg',
    addedAt: '2025-12-01T15:00:00.000Z',
    updatedAt: '2026-01-24T21:30:00.000Z',
    synopsis: 'Third-party synopsis that must not be exported.',
    authorBio: 'Third-party author bio that must not be exported.',
    embedding: [0.12, -0.34, 0.56],
    searchTokens: ['left', 'hand', 'darkness'],
    dedupeKey: 'left hand of darkness::ursula k le guin',
    missingFlags: [],
    primaryGenreLower: 'science fiction',
    temporalMetadata: {
      isNonHistorical: true,
      eraName: null,
      startYear: null,
      endYear: null,
      rationale: 'Set in the Ekumen future calendar on Winter.',
    },
    geoMetadata: {
      isNonEarth: true,
      countries: [],
    },
  },
  {
    id: 'ext_9780140449136',
    libraryId: 'virtual_u1',
    libraryName: 'Personal Reading Shelf',
    isVirtual: true,
    ownershipStatus: 'unowned',
    title: '=CMD("calc")',
    author: 'Marcus Tullius Cicero',
    isbn: '9780140449136',
    cleanIsbn: '9780140449136',
    publishedDate: '-44',
    primaryGenre: 'History',
    subgenres: ['Roman Republic'],
    format: 'digital',
    readingStatus: 'reading',
    startedAt: '2026-11-01',
    addedAt: {seconds: 1761955200, nanoseconds: 0},
    temporalMetadata: {
      isNonHistorical: false,
      eraName: 'Roman Republic',
      startYear: -106,
      endYear: -43,
      rationale: 'Written during the final years of the Roman Republic.',
    },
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
              name: 'Rome',
              adminLevel: 'city',
              coordinates: {lat: 41.9028, lng: 12.4964},
              rationale: 'Primary civic setting.',
            },
          ],
        },
      ],
    },
  },
];

const sampleReviews: Record<string, ExportReviewEntry> = {
  'book:lib-living:b-owned-1': {
    stateKey: 'book:lib-living:b-owned-1',
    reviewText: 'A quiet masterpiece on friendship across estrangement.',
    reviewedAt: '2026-01-25T10:15:00.000Z',
    rating: 5,
    bookId: 'b-owned-1',
    libraryId: 'lib-living',
  },
  'ext:9780140449136': {
    stateKey: 'ext:9780140449136',
    reviewText: '+Sharp rhetorical essays from antiquity.',
    reviewedAt: '2026-11-12T09:00:00.000Z',
    rating: 4,
    cleanIsbn: '9780140449136',
  },
};

describe('bookExport', () => {
  it('neutralizes spreadsheet formula triggers while keeping negative BCE years numeric', () => {
    expect(sanitizeSpreadsheetCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(sanitizeSpreadsheetCell('  +HYPERLINK("x")')).toBe(
      '\'  +HYPERLINK("x")',
    );
    expect(sanitizeSpreadsheetCell('@import')).toBe("'@import");
    expect(sanitizeSpreadsheetCell('-cmd')).toBe("'-cmd");
    expect(sanitizeSpreadsheetCell('-44')).toBe('-44');
    expect(escapeCsvField(-106)).toBe('-106');
    expect(escapeCsvField('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
  });

  it('normalizes ISO strings and Firestore timestamps to YYYY-MM-DD without timezone drift', () => {
    expect(formatExportIsoDate('2026-01-10T00:30:00.000Z')).toBe('2026-01-10');
    expect(formatExportIsoDate('2026-11-27')).toBe('2026-11-27');
    expect(formatExportIsoDate({seconds: 1761955200})).toBe('2025-11-01');
    expect(formatExportIsoDate(null)).toBe('');
  });

  it('builds 19-column Library CSV and strictly excludes review columns even if includeReviews is passed', () => {
    const headers = getCsvColumnHeaders('library', true);
    expect(headers).toHaveLength(19);
    expect(headers).not.toContain('Ownership');
    expect(headers).not.toContain('My Review');

    const csv = buildBooksCsv(sampleBooks, {
      scope: 'library',
      libraryId: 'lib-living',
      libraryName: 'Living Room Shelf',
      includeReviews: true,
      reviewsByKey: sampleReviews,
    });

    const lines = csv.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('"Series"');
    expect(lines[0]).not.toContain('"My Review"');
    expect(lines[1]).toContain('"Hainish Cycle #4"');
    expect(lines[1]).toContain('"Finished"');
    expect(lines[1]).toContain(',5,');
    expect(lines[1]).toContain('"2026-01-10"');
    expect(lines[1]).toContain('"2026-01-24"');
    expect(lines[1]).not.toContain('friendship across estrangement');
    // Negative BCE years stay unquoted numeric values
    expect(lines[2]).toContain(',-106,-43,');
    // Formula injection in title is neutralized
    expect(lines[2]).toContain('"\'=CMD(""calc"")"');
  });

  it('builds Reading Room CSV with Ownership & Library (21 cols) and appends My Review & Review Date (23 cols) when enabled', () => {
    const baseHeaders = getCsvColumnHeaders('reading_room', false);
    expect(baseHeaders).toHaveLength(21);
    expect(baseHeaders).toContain('Ownership');
    expect(baseHeaders).toContain('Library');
    expect(baseHeaders).not.toContain('My Review');

    const reviewHeaders = getCsvColumnHeaders('reading_room', true);
    expect(reviewHeaders).toHaveLength(23);
    expect(reviewHeaders.slice(-2)).toEqual(['My Review', 'Review Date']);

    const csvWithReviews = buildBooksCsv(sampleBooks, {
      scope: 'reading_room',
      includeReviews: true,
      reviewsByKey: sampleReviews,
    });

    const lines = csvWithReviews.split('\n');
    expect(lines).toHaveLength(3);
    // Owned library book includes Owned + Living Room Shelf + canonical review
    expect(lines[1]).toContain('"Owned","Living Room Shelf"');
    expect(lines[1]).toContain(
      '"A quiet masterpiece on friendship across estrangement.","2026-01-25"',
    );
    // Virtual unowned book resolves ext:<isbn> review, omits internal virtual library name, and sanitizes '+' prefix
    expect(lines[2]).toContain('"Un-owned",""');
    expect(lines[2]).not.toContain('Personal Reading Shelf');
    expect(lines[2]).toContain(
      '"\'+Sharp rhetorical essays from antiquity.","2026-11-12"',
    );
  });

  it('resolves reviews across book:<lib>:<id> and standalone ext:<cleanIsbn> keys', () => {
    expect(
      resolveExportReviewForBook(sampleBooks[0], sampleReviews)?.reviewText,
    ).toContain('quiet masterpiece');
    expect(
      resolveExportReviewForBook(sampleBooks[1], sampleReviews)?.reviewText,
    ).toContain('Sharp rhetorical essays');
    expect(countMatchedExportReviews(sampleBooks, sampleReviews)).toBe(2);
  });

  it('builds lossless schemaVersion 1 JSON excluding third-party prose and scoping reviews strictly to Reading Room', () => {
    const libraryJsonStr = buildBooksJson(sampleBooks, {
      scope: 'library',
      libraryId: 'lib-living',
      libraryName: 'Living Room Shelf',
      includeReviews: true,
      reviewsByKey: sampleReviews,
      exportedAtIso: '2026-11-27T18:00:00.000Z',
    });
    const libraryParsed = JSON.parse(libraryJsonStr) as BooksJsonExportEnvelope;

    expect(libraryParsed.exportMetadata).toEqual({
      schemaVersion: 1,
      exportedAt: '2026-11-27T18:00:00.000Z',
      scope: 'library',
      library: {id: 'lib-living', name: 'Living Room Shelf'},
      includesReviews: false,
      bookCount: 2,
    });
    expect(libraryParsed.books[0].readingState.reviewText).toBeUndefined();
    expect(libraryJsonStr).not.toContain('Third-party synopsis');
    expect(libraryJsonStr).not.toContain('Third-party author bio');
    expect(libraryJsonStr).not.toContain('embedding');
    expect(libraryJsonStr).not.toContain('searchTokens');

    const readingRoomJsonStr = buildBooksJson(sampleBooks, {
      scope: 'reading_room',
      slice: 'all',
      includeReviews: true,
      reviewsByKey: sampleReviews,
      exportedAtIso: '2026-11-27T18:00:00.000Z',
    });
    const readingRoomParsed = JSON.parse(
      readingRoomJsonStr,
    ) as BooksJsonExportEnvelope;

    expect(readingRoomParsed.exportMetadata.includesReviews).toBe(true);
    expect(readingRoomParsed.exportMetadata.slice).toBe('all');
    expect(readingRoomParsed.books[0].ownershipStatus).toBe('owned');
    expect(readingRoomParsed.books[0].library).toEqual({
      id: 'lib-living',
      name: 'Living Room Shelf',
    });
    expect(readingRoomParsed.books[0].readingState.reviewText).toBe(
      'A quiet masterpiece on friendship across estrangement.',
    );
    expect(readingRoomParsed.books[1].ownershipStatus).toBe('unowned');
    expect(readingRoomParsed.books[1].library).toBeNull();
    expect(readingRoomParsed.books[1].geoMetadata?.countries[0]).toEqual({
      countryCode: 'IT',
      name: 'Italy',
      macroRegion: 'Europe',
      coordinates: {lat: 41.8719, lng: 12.5674},
      sublocations: [
        {
          name: 'Rome',
          adminLevel: 'city',
          coordinates: {lat: 41.9028, lng: 12.4964},
          rationale: 'Primary civic setting.',
        },
      ],
    });
  });

  it('sanitizes filenames and revokes Blob URLs immediately on download', () => {
    expect(
      buildExportFilename({
        scope: 'library',
        libraryName: 'Living Room / Rare & Signed!',
        format: 'csv',
        dateIso: '2026-11-27',
      }),
    ).toBe('living_room_rare_signed_2026-11-27.csv');

    expect(
      buildExportFilename({
        scope: 'reading_room',
        slice: 'filtered',
        format: 'json',
        dateIso: '2026-11-27',
      }),
    ).toBe('reading_room_filtered_2026-11-27.json');

    const createObjectUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:bookish-export');
    const revokeObjectUrlSpy = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {});
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    try {
      triggerSafeFileDownload('"Title"\n"Dune"', 'shelf_2026-11-27.csv', 'csv');
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:bookish-export');
    } finally {
      createObjectUrlSpy.mockRestore();
      revokeObjectUrlSpy.mockRestore();
      clickSpy.mockRestore();
    }
  });

  it('omits Date Finished in CSV and emits finishedAt: null + readMarker: "bulk" in JSON for bulk-marked reads', () => {
    const bulkBook: Book = {
      ...sampleBooks[0],
      id: 'b-bulk-1',
      readMarker: 'bulk',
      finishedAt: '2026-12-28T12:00:00.000Z',
    };

    const csv = buildBooksCsv([bulkBook], {
      scope: 'library',
      libraryId: 'lib-living',
      libraryName: 'Living Room Shelf',
    });
    expect(csv).not.toContain('2026-12-28');

    const parsed = JSON.parse(
      buildBooksJson([bulkBook], {
        scope: 'library',
        libraryId: 'lib-living',
        libraryName: 'Living Room Shelf',
      }),
    ) as BooksJsonExportEnvelope;
    expect(parsed.books[0].readingState.finishedAt).toBeNull();
    expect(parsed.books[0].readingState.readMarker).toBe('bulk');
  });

  it('preserves Unicode library names in export filenames and Unicode book metadata in CSV/JSON', () => {
    expect(
      buildExportFilename({
        scope: 'library',
        libraryName: '東京の本棚 · Tokyo Shelf',
        format: 'csv',
        dateIso: '2026-12-29T00:00:00.000Z',
      }),
    ).toBe('東京の本棚_tokyo_shelf_2026-12-29.csv');

    const unicodeBook: Book = {
      ...sampleBooks[0],
      id: 'b-unicode-1',
      title: 'ノルウェイの森',
      author: '村上春樹',
    };
    const csv = buildBooksCsv([unicodeBook], {
      scope: 'library',
      libraryId: 'lib-jp',
      libraryName: '東京の本棚',
    });
    expect(csv).toContain('ノルウェイの森');
    expect(csv).toContain('村上春樹');
  });
});
