import {describe, it, expect} from 'vitest';
import {
  getClusterKey,
  partitionHistoricalBooks,
  buildTimelineClusters,
  computeChronologicalGaps,
  computeTimelineStats,
  filterTimelineBooks,
  parsePublicationYear,
} from './timelineMath';
import {type Book} from '../../types';

function makeBook(
  id: string,
  title: string,
  temporalMetadata?: Book['temporalMetadata'],
): Book {
  return {
    id,
    title,
    author: 'Author',
    addedAt: 1000,
    temporalMetadata,
  };
}

describe('timelineMath chronological engine', () => {
  it('computes accurate bucket start years across zoom levels (1, 5, 20) for BCE and CE', () => {
    expect(getClusterKey(1925, 1)).toBe(1500);
    expect(getClusterKey(1925, 5)).toBe(1900);
    expect(getClusterKey(1925, 20)).toBe(1920);

    // Negative BCE floor bucketing
    expect(getClusterKey(-44, 1)).toBe(-500);
    expect(getClusterKey(-44, 5)).toBe(-100);
    expect(getClusterKey(-44, 20)).toBe(-50);
  });

  it('partitions historical and non-historical books while ignoring unenriched books', () => {
    const bHistorical = makeBook('h1', 'Rome', {
      isNonHistorical: false,
      startYear: -44,
    });
    const bNonHistorical = makeBook('nh1', 'Dune', {
      isNonHistorical: true,
    });
    const bUnenriched = makeBook('u1', 'Unknown');

    const {historicalBooks, nonHistoricalBooks} = partitionHistoricalBooks([
      bHistorical,
      bNonHistorical,
      bUnenriched,
    ]);

    expect(historicalBooks).toEqual([bHistorical]);
    expect(nonHistoricalBooks).toEqual([bNonHistorical]);
  });

  it('builds river bend clusters with BCE filtering, dominant era label, fallback era label, logarithmic width, and spanning books', () => {
    const books: Book[] = [
      makeBook('b1', 'Republic', {
        isNonHistorical: false,
        startYear: -380,
        endYear: -360, // 20-year span (>= 15)
        eraName: 'Classical Greece',
      }),
      makeBook('b2', 'Symposium', {
        isNonHistorical: false,
        startYear: -385,
        endYear: -385,
        eraName: 'Classical Greece',
      }),
      makeBook('b3', 'Gatsby', {
        isNonHistorical: false,
        startYear: 1922,
        endYear: 1922,
      }),
    ];

    // Preset 'bce' filters out positive years
    const bceOnly = buildTimelineClusters(books, 5, 'bce');
    expect(bceOnly).toHaveLength(1);
    expect(bceOnly[0].key).toBe(-400);
    expect(bceOnly[0].label).toBe('Classical Greece');
    expect(bceOnly[0].books.map(b => b.id)).toEqual(['b2', 'b1']);
    expect(bceOnly[0].spanningBooks.map(b => b.id)).toEqual(['b1']);
    expect(bceOnly[0].channelWidth).toBeGreaterThanOrEqual(36);
    expect(bceOnly[0].channelWidth).toBeLessThanOrEqual(96);

    // Preset 'all' at zoom 20 generates decade fallback label when eraName is absent (-390, -380, 1920)
    const allDecades = buildTimelineClusters(books, 20, 'all');
    expect(allDecades).toHaveLength(3);
    expect(allDecades[2].key).toBe(1920);
    expect(allDecades[2].label).toContain('1920');
    expect(allDecades[2].label).toContain('Era');
  });

  it('computes aggregate hydrographic statistics and handles empty clusters', () => {
    expect(computeTimelineStats([])).toEqual({
      totalHistorical: 0,
      earliestYear: null,
      latestYear: null,
      totalSpanning: 0,
    });

    const clusters = buildTimelineClusters(
      [
        makeBook('b1', 'Iliad', {
          isNonHistorical: false,
          startYear: -750,
          endYear: -730,
        }),
        makeBook('b2', '1984', {
          isNonHistorical: false,
          startYear: 1949,
          endYear: 1950,
        }),
      ],
      1,
      'all',
    );

    const stats = computeTimelineStats(clusters);
    expect(stats).toEqual({
      totalHistorical: 2,
      earliestYear: -750,
      latestYear: 1950,
      totalSpanning: 1,
    });
  });

  it('enforces >= 1800 bounds for the modern preset, supports Publication Year mode, and detects chronological gaps', () => {
    const books: Book[] = [
      {
        ...makeBook('ancient', 'Meditations', {
          isNonHistorical: false,
          startYear: 170,
          endYear: 180,
          eraName: 'Roman Empire',
        }),
        publishedDate: '180',
        readingStatus: 'finished',
      },
      {
        ...makeBook('modern', 'Gatsby', {
          isNonHistorical: false,
          startYear: 1922,
          endYear: 1922,
          eraName: 'Jazz Age',
        }),
        publishedDate: '1925-04-10',
        readingStatus: 'reading',
      },
      {
        ...makeBook('unenriched', 'Neuromancer'),
        publishedDate: '1984',
        readingStatus: 'want_to_read',
      },
    ];

    // Fixed 'modern' preset filters out pre-1800 books
    const modernOnly = buildTimelineClusters(books, 20, 'modern', 'setting');
    expect(modernOnly).toHaveLength(1);
    expect(modernOnly[0].books.map(b => b.id)).toEqual(['modern']);

    // Publication Year mode charts unenriched books immediately via publishedDate
    expect(parsePublicationYear('1925-04-10')).toBe(1925);
    const {historicalBooks: pubBooks, nonHistoricalBooks: undatedBooks} =
      partitionHistoricalBooks(books, 'published');
    expect(pubBooks.map(b => b.id)).toEqual(['modern', 'unenriched']);
    expect(undatedBooks.map(b => b.id)).toEqual(['ancient']);

    // Status & search filtering
    expect(filterTimelineBooks(books, 'gatsby', 'reading')).toHaveLength(1);
    expect(filterTimelineBooks(books, 'gatsby', 'finished')).toHaveLength(0);

    // Chronological gap marker between Roman Empire (180 CE) and Jazz Age (1922 CE)
    const allClusters = buildTimelineClusters(books, 5, 'all', 'setting');
    const gaps = computeChronologicalGaps(allClusters, 5);
    expect(gaps).toHaveLength(1);
    expect(gaps[0].gapYears).toBe(1742);
  });
});
