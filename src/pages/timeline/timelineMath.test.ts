import {describe, it, expect} from 'vitest';
import {CANONICAL_TIMELINE_ERAS} from '../../constants/temporalCatalog';
import {type Book} from '../../types';
import {
  getClusterKey,
  getAdaptiveClusterKey,
  partitionHistoricalBooks,
  buildTimelineClusters,
  buildAdaptiveValleyClusters,
  computeChronologicalGaps,
  computeTimelineStats,
  filterTimelineBooks,
  parsePublicationYear,
} from './timelineMath';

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
  it('defines strictly contiguous, non-overlapping CANONICAL_TIMELINE_ERAS with 100% unique labels and IDs', () => {
    const ids = new Set<string>();
    const labels = new Set<string>();

    for (let i = 0; i < CANONICAL_TIMELINE_ERAS.length; i++) {
      const era = CANONICAL_TIMELINE_ERAS[i];
      expect(ids.has(era.id)).toBe(false);
      expect(labels.has(era.label)).toBe(false);
      ids.add(era.id);
      labels.add(era.label);
      expect(era.startYear).toBeLessThan(era.endYear);

      if (i > 0) {
        const prev = CANONICAL_TIMELINE_ERAS[i - 1];
        expect(era.startYear).toBe(prev.endYear + 1);
      }
    }
  });

  it('computes accurate bucket start years across zoom levels (1, 5, 20) for BCE and CE', () => {
    expect(getClusterKey(1925, 1)).toBe(1500);
    expect(getClusterKey(1925, 5)).toBe(1900);
    expect(getClusterKey(1925, 20)).toBe(1920);

    // Negative BCE floor bucketing
    expect(getClusterKey(-44, 1)).toBe(-500);
    expect(getClusterKey(-44, 5)).toBe(-100);
    expect(getClusterKey(-44, 20)).toBe(-50);
  });

  it('maps adaptive chronological bucket keys directly onto canonical era boundaries and publication decades', () => {
    expect(getAdaptiveClusterKey(-2400, 'all')).toBe(-3000);
    expect(getAdaptiveClusterKey(-420, 'all')).toBe(-510);
    expect(getAdaptiveClusterKey(1530, 'all')).toBe(1450);
    expect(getAdaptiveClusterKey(1885, 'all')).toBe(1877);
    expect(getAdaptiveClusterKey(1925, 'all')).toBe(1920);
    expect(getAdaptiveClusterKey(1984, 'all', 'published')).toBe(1980);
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

  it('builds fixed-scale clusters with BCE filtering, unique labels, logarithmic width, and spanning books', () => {
    const books: Book[] = [
      makeBook('b1', 'Republic', {
        isNonHistorical: false,
        startYear: -380,
        endYear: -360,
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

    const bceOnly = buildTimelineClusters(books, 5, 'bce');
    expect(bceOnly).toHaveLength(1);
    expect(bceOnly[0].key).toBe(-400);
    expect(bceOnly[0].label).toContain('4th Century BCE');
    expect(bceOnly[0].books.map(b => b.id)).toEqual(['b2', 'b1']);
    expect(bceOnly[0].spanningBooks.map(b => b.id)).toEqual(['b1']);
    expect(bceOnly[0].channelWidth).toBeGreaterThanOrEqual(36);
    expect(bceOnly[0].channelWidth).toBeLessThanOrEqual(96);

    const allDecades = buildTimelineClusters(books, 20, 'all');
    expect(allDecades.length).toBeGreaterThanOrEqual(3);
    const twenties = allDecades.find(c => c.key === 1920);
    expect(twenties?.label).toContain('1920s');
    // Every fixed-scale cluster label must be distinct
    expect(new Set(allDecades.map(c => c.label)).size).toBe(allDecades.length);
  });

  it('builds canonical adaptive valley clusters across All History, Ancient & BCE, and Modern Decades', () => {
    const books: Book[] = [
      makeBook('b1', 'Iliad', {
        isNonHistorical: false,
        startYear: -750,
        endYear: -730,
        eraName: 'Iron Age & Homeric Antiquity',
      }),
      makeBook('b2', 'Wolf Hall', {
        isNonHistorical: false,
        startYear: 1529,
        endYear: 1535,
        eraName: 'Italian & Northern Renaissance',
      }),
      makeBook('b3', 'Gatsby', {
        isNonHistorical: false,
        startYear: 1922,
        endYear: 1922,
        eraName: 'Jazz Age & Roaring Twenties',
      }),
      makeBook('b4', 'All the Light', {
        isNonHistorical: false,
        startYear: 1944,
        endYear: 1945,
        eraName: 'World War II',
      }),
    ];

    const all = buildAdaptiveValleyClusters(books, 'all');
    expect(all).toHaveLength(4);
    expect(all.map(c => c.label)).toEqual([
      'Iron Age & Homeric World',
      'Renaissance & Age of Sail',
      'Jazz Age & Roaring Twenties',
      'World War II',
    ]);

    const bce = buildAdaptiveValleyClusters(books, 'bce');
    expect(bce).toHaveLength(1);
    expect(bce[0].label).toBe('Iron Age & Homeric World');

    const modern = buildAdaptiveValleyClusters(books, 'modern');
    expect(modern).toHaveLength(2);
    expect(modern.map(c => c.key)).toEqual([1920, 1939]);
  });

  it('slots multi-era spanning books into every overlapping canonical era without stretching era boundaries or double-counting totals', () => {
    const books: Book[] = [
      makeBook('span-1', 'A Century of Empires', {
        isNonHistorical: false,
        startYear: 1880,
        endYear: 1980,
        eraName: 'Victorian & Gilded Age',
      }),
      makeBook('vic-1', 'Middlemarch', {
        isNonHistorical: false,
        startYear: 1882,
        endYear: 1884,
        eraName: 'Victorian & Gilded Age',
      }),
      makeBook('ww2-1', 'The Winds of War', {
        isNonHistorical: false,
        startYear: 1939,
        endYear: 1941,
        eraName: 'World War II',
      }),
    ];

    const clusters = buildAdaptiveValleyClusters(books, 'all', 'setting');
    // 1880..1980 spans 10 canonical eras: 1877–1899 through 1980–1991
    expect(clusters).toHaveLength(10);

    // Every single era label is strictly unique
    expect(new Set(clusters.map(c => c.label)).size).toBe(clusters.length);

    // Victorian & Gilded Age stays factually exact (1877..1899), never stretched to 1980
    const victorian = clusters.find(c => c.label === 'Victorian & Gilded Age');
    expect(victorian).toBeDefined();
    expect(victorian?.minYear).toBe(1877);
    expect(victorian?.maxYear).toBe(1899);
    // Native Victorian book leads the shelf ahead of the 100-year spanning book
    expect(victorian?.books.map(b => b.id)).toEqual(['vic-1', 'span-1']);

    // Belle Epoque & Edwardian Era is distinct and exact (1900..1913)
    const belle = clusters.find(
      c => c.label === 'Belle Époque & Edwardian Era',
    );
    expect(belle?.minYear).toBe(1900);
    expect(belle?.maxYear).toBe(1913);
    expect(belle?.books.map(b => b.id)).toEqual(['span-1']);

    // World War II stays 1939..1945 and places the native WWII book first
    const ww2 = clusters.find(c => c.label === 'World War II');
    expect(ww2?.minYear).toBe(1939);
    expect(ww2?.maxYear).toBe(1945);
    expect(ww2?.books.map(b => b.id)).toEqual(['ww2-1', 'span-1']);

    // Stats count unique books (3 total, 1 spanning) rather than inflated slot occurrences
    const stats = computeTimelineStats(clusters);
    expect(stats.totalHistorical).toBe(3);
    expect(stats.totalSpanning).toBe(1);
    expect(stats.earliestYear).toBe(1877);
    expect(stats.latestYear).toBe(1991);
  });

  it('unifies Neolithic books across millennia into one distinct era and rejects anachronistic CE labels on BCE ranges', () => {
    const books: Book[] = [
      makeBook('neo-1', 'Early Settlements', {
        isNonHistorical: false,
        startYear: -10000,
        endYear: -9500,
        eraName: 'Prehistory & Neolithic Era',
      }),
      makeBook('neo-2', 'Dawn of Everything', {
        isNonHistorical: false,
        startYear: -7500,
        endYear: -7400,
        eraName: 'Hellenistic & Warring States Era',
      }),
      makeBook('neo-3', 'Neolithic Horizons', {
        isNonHistorical: false,
        startYear: -5000,
        endYear: -4900,
        eraName: 'Prehistory & Neolithic Era',
      }),
      makeBook('bronze-1', 'Epic of Gilgamesh', {
        isNonHistorical: false,
        startYear: -2000,
        endYear: -1500,
        eraName: 'Victorian & Gilded Age',
      }),
      makeBook('bronze-2', 'Code of Hammurabi', {
        isNonHistorical: false,
        startYear: -1754,
        endYear: -1750,
        eraName: 'Victorian & Gilded Age',
      }),
    ];

    const clusters = buildAdaptiveValleyClusters(books, 'all', 'setting');
    expect(clusters).toHaveLength(2);
    expect(clusters[0].label).toBe('Neolithic & Early Settlements');
    expect(clusters[0].minYear).toBe(-10000);
    expect(clusters[0].maxYear).toBe(-3001);
    expect(clusters[0].books).toHaveLength(3);

    expect(clusters[1].label).toBe('Bronze Age & Ancient Near East');
    expect(clusters[1].minYear).toBe(-3000);
    expect(clusters[1].maxYear).toBe(-1201);
    expect(clusters[1].books).toHaveLength(2);
  });

  it('computes aggregate chronological statistics and handles empty clusters', () => {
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
      earliestYear: -1000,
      latestYear: 1999,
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

    const modernOnly = buildTimelineClusters(books, 20, 'modern', 'setting');
    expect(modernOnly).toHaveLength(1);
    expect(modernOnly[0].books.map(b => b.id)).toEqual(['modern']);

    expect(parsePublicationYear('1925-04-10')).toBe(1925);
    const {historicalBooks: pubBooks, nonHistoricalBooks: undatedBooks} =
      partitionHistoricalBooks(books, 'published');
    expect(pubBooks.map(b => b.id)).toEqual(['modern', 'unenriched']);
    expect(undatedBooks.map(b => b.id)).toEqual(['ancient']);

    expect(filterTimelineBooks(books, 'gatsby', 'reading')).toHaveLength(1);
    expect(filterTimelineBooks(books, 'gatsby', 'finished')).toHaveLength(0);

    const allClusters = buildTimelineClusters(books, 5, 'all', 'setting');
    const gaps = computeChronologicalGaps(allClusters, 5);
    expect(gaps).toHaveLength(1);
    expect(gaps[0].gapYears).toBe(1701);
  });
});
