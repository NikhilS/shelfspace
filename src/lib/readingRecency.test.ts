import {describe, it, expect} from 'vitest';
import {
  getEffectiveFinishedTimestampMs,
  isBulkReadBook,
  sortFinishedBooksByRecency,
} from './readingRecency';
import type {Book} from '../types';

function makeBook(
  overrides: Partial<Book> & {id: string; title: string},
): Book {
  return {
    author: 'Test Author',
    addedAt: '2025-01-01T00:00:00.000Z',
    readingStatus: 'finished',
    ...overrides,
  };
}

describe('readingRecency', () => {
  it('identifies bulk-marked reads and suppresses their effective finish timestamp', () => {
    const manualBook = makeBook({
      id: 'b-manual',
      title: 'Manual Read',
      readMarker: 'manual',
      finishedAt: '2026-06-15T10:00:00.000Z',
    });
    const bulkBook = makeBook({
      id: 'b-bulk',
      title: 'Bulk Read',
      readMarker: 'bulk',
      finishedAt: '2026-12-28T10:00:00.000Z',
    });

    expect(isBulkReadBook(manualBook)).toBe(false);
    expect(isBulkReadBook(bulkBook)).toBe(true);
    expect(getEffectiveFinishedTimestampMs(manualBook)).toBe(
      Date.parse('2026-06-15T10:00:00.000Z'),
    );
    expect(getEffectiveFinishedTimestampMs(bulkBook)).toBe(0);
  });

  it('ranks dated manual finished books ahead of bulk-marked and undated backlog reads', () => {
    const bulkFresh = makeBook({
      id: 'b-bulk-fresh',
      title: 'Swiped Backlog Book',
      readMarker: 'bulk',
      finishedAt: null,
      updatedAt: '2026-12-28T23:00:00.000Z',
    });
    const manualOlder = makeBook({
      id: 'b-manual-older',
      title: 'Finished Earlier This Year',
      readMarker: 'manual',
      finishedAt: '2026-03-10T00:00:00.000Z',
      updatedAt: '2026-03-10T00:00:00.000Z',
    });
    const manualRecent = makeBook({
      id: 'b-manual-recent',
      title: 'Finished Yesterday',
      readMarker: 'manual',
      finishedAt: '2026-12-27T00:00:00.000Z',
      updatedAt: '2026-12-27T00:00:00.000Z',
    });
    const bulkOlder = makeBook({
      id: 'b-bulk-older',
      title: 'Imported Last Year',
      readMarker: 'bulk',
      finishedAt: null,
      updatedAt: '2025-11-01T00:00:00.000Z',
    });

    const input = [bulkOlder, bulkFresh, manualOlder, manualRecent];
    const sorted = sortFinishedBooksByRecency(input);

    expect(sorted.map(b => b.id)).toEqual([
      'b-manual-recent',
      'b-manual-older',
      'b-bulk-fresh',
      'b-bulk-older',
    ]);
    // Pure sort: original array untouched
    expect(input.map(b => b.id)).toEqual([
      'b-bulk-older',
      'b-bulk-fresh',
      'b-manual-older',
      'b-manual-recent',
    ]);
  });
});
