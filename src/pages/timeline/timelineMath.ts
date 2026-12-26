import {type Book} from '../../types';
import {formatYear, type TimelineCluster} from './TimelineControls';

export type TimelineMode = 'setting' | 'published';

export type TimelineStatusFilter =
  'all' | 'reading' | 'finished' | 'want_to_read' | 'unread';

export interface TimelineStats {
  totalHistorical: number;
  earliestYear: number | null;
  latestYear: number | null;
  totalSpanning: number;
}

export interface ChronologicalGapMarker {
  afterClusterKey: number;
  beforeClusterKey: number;
  fromYear: number;
  toYear: number;
  gapYears: number;
}

/**
 * Extracts a 4-digit publication year from free-form publication date strings
 * (e.g. "1925", "1925-04-10", "April 1847").
 */
export function parsePublicationYear(publishedDate?: string): number | null {
  if (!publishedDate) {
    return null;
  }
  const match = publishedDate.match(/\b(1[0-9]{3}|20[0-9]{2}|2100)\b/);
  if (!match) {
    return null;
  }
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getBookTimelineYears(
  book: Book,
  mode: TimelineMode = 'setting',
): {startYear: number; endYear: number; eraName?: string} | null {
  if (mode === 'published') {
    const pubYear = parsePublicationYear(book.publishedDate);
    if (pubYear === null) {
      return null;
    }
    return {startYear: pubYear, endYear: pubYear};
  }

  if (!book.temporalMetadata || book.temporalMetadata.isNonHistorical) {
    return null;
  }
  const startYear = book.temporalMetadata.startYear;
  if (typeof startYear !== 'number' || !Number.isFinite(startYear)) {
    return null;
  }
  const endYear =
    typeof book.temporalMetadata.endYear === 'number' &&
    Number.isFinite(book.temporalMetadata.endYear)
      ? book.temporalMetadata.endYear
      : startYear;
  return {
    startYear,
    endYear,
    eraName: book.temporalMetadata.eraName ?? undefined,
  };
}

/**
 * Computes the bucket start year for a given historical year and zoom scale.
 */
export function getClusterKey(startYear: number, zoom: 1 | 5 | 20): number {
  let interval = 500;
  if (zoom === 5) {
    interval = 100;
  }
  if (zoom === 20) {
    interval = 10;
  }
  return Math.floor(startYear / interval) * interval;
}

export function getZoomBucketInterval(zoom: 1 | 5 | 20): number {
  return zoom === 1 ? 500 : zoom === 5 ? 100 : 10;
}

/**
 * Filters timeline books by search query (title, author, genre, era name, rationale)
 * and optional reading status.
 */
export function filterTimelineBooks(
  books: Book[],
  searchQuery: string,
  statusFilter: TimelineStatusFilter = 'all',
): Book[] {
  const query = searchQuery.trim().toLowerCase();
  if (!query && statusFilter === 'all') {
    return books;
  }

  return books.filter(book => {
    if (statusFilter !== 'all') {
      const normalizedStatus = book.readingStatus || 'unread';
      if (normalizedStatus !== statusFilter) {
        return false;
      }
    }

    if (!query) {
      return true;
    }

    const title = (book.title || '').toLowerCase();
    const author = (book.author || '').toLowerCase();
    const genre = (book.primaryGenre || '').toLowerCase();
    const era = (book.temporalMetadata?.eraName || '').toLowerCase();
    const rationale = (book.temporalMetadata?.rationale || '').toLowerCase();
    const pubDate = (book.publishedDate || '').toLowerCase();

    return (
      title.includes(query) ||
      author.includes(query) ||
      genre.includes(query) ||
      era.includes(query) ||
      rationale.includes(query) ||
      pubDate.includes(query)
    );
  });
}

/**
 * Partitions books into chartable timeline books and non-historical / undated books
 * according to the active mode (`'setting'` vs. `'published'`).
 */
export function partitionHistoricalBooks(
  books: Book[],
  mode: TimelineMode = 'setting',
): {
  historicalBooks: Book[];
  nonHistoricalBooks: Book[];
} {
  const historicalBooks: Book[] = [];
  const nonHistoricalBooks: Book[] = [];

  if (mode === 'published') {
    for (const b of books) {
      if (parsePublicationYear(b.publishedDate) !== null) {
        historicalBooks.push(b);
      } else {
        nonHistoricalBooks.push(b);
      }
    }
    return {historicalBooks, nonHistoricalBooks};
  }

  for (const b of books) {
    if (b.temporalMetadata?.isNonHistorical === true) {
      nonHistoricalBooks.push(b);
    } else if (b.temporalMetadata && !b.temporalMetadata.isNonHistorical) {
      historicalBooks.push(b);
    }
  }

  return {historicalBooks, nonHistoricalBooks};
}

/**
 * Groups chartable books into chronological river bend clusters with inferred era labels
 * and logarithmic channel widths.
 */
export function buildTimelineClusters(
  historicalBooks: Book[],
  zoomLevel: 1 | 5 | 20,
  selectedPreset: string,
  mode: TimelineMode = 'setting',
): TimelineCluster[] {
  const map: Record<number, Book[]> = {};

  historicalBooks.forEach(b => {
    const years = getBookTimelineYears(b, mode);
    if (!years) {
      return;
    }
    const year = years.startYear;

    if (selectedPreset === 'bce' && year > 0) {
      return;
    }
    if (selectedPreset === 'modern' && year < 1800) {
      return;
    }

    const k = getClusterKey(year, zoomLevel);
    if (!map[k]) {
      map[k] = [];
    }
    map[k].push(b);
  });

  const list: TimelineCluster[] = Object.keys(map)
    .map(Number)
    .map(key => {
      const cBooks = [...map[key]].sort(
        (a, b) =>
          (getBookTimelineYears(a, mode)?.startYear ?? 0) -
          (getBookTimelineYears(b, mode)?.startYear ?? 0),
      );

      const eraNames =
        mode === 'setting'
          ? cBooks
              .map(b => b.temporalMetadata?.eraName)
              .filter((name): name is string => Boolean(name))
          : [];

      let clusterLabel = '';
      if (eraNames.length > 0) {
        const counts: Record<string, number> = {};
        let maxCount = 0;
        eraNames.forEach(n => {
          counts[n] = (counts[n] || 0) + 1;
          if (counts[n] > maxCount) {
            maxCount = counts[n];
            clusterLabel = n;
          }
        });
      }

      if (!clusterLabel) {
        const interval = getZoomBucketInterval(zoomLevel);
        if (zoomLevel === 20) {
          clusterLabel =
            mode === 'published'
              ? `${key}s Publications`
              : `${formatYear(key)}s Era`;
        } else {
          clusterLabel = `${formatYear(key)} – ${formatYear(key + interval - 1)}`;
        }
      }

      let minYear = Infinity;
      let maxYear = -Infinity;
      for (const b of cBooks) {
        const years = getBookTimelineYears(b, mode);
        const start = years?.startYear ?? key;
        const end = years?.endYear ?? start;
        if (start < minYear) {
          minYear = start;
        }
        if (end > maxYear) {
          maxYear = end;
        }
      }

      const channelWidth = Math.min(
        96,
        Math.max(36, Math.round(32 + Math.log2(cBooks.length + 1) * 18)),
      );

      const spanningBooks =
        mode === 'setting'
          ? cBooks.filter(b => {
              const s = b.temporalMetadata?.startYear;
              const e = b.temporalMetadata?.endYear;
              return (
                typeof s === 'number' && typeof e === 'number' && e - s >= 15
              );
            })
          : [];

      return {
        key,
        label: clusterLabel,
        books: cBooks,
        minYear,
        maxYear,
        channelWidth,
        spanningBooks,
      };
    });

  return list.sort((a, b) => a.key - b.key);
}

/**
 * Detects significant chronological jumps between consecutive river bends so readers
 * see honest time-scale discontinuities rather than assuming uniform vertical time.
 */
export function computeChronologicalGaps(
  clusters: TimelineCluster[],
  zoomLevel: 1 | 5 | 20,
): ChronologicalGapMarker[] {
  if (clusters.length < 2) {
    return [];
  }
  const interval = getZoomBucketInterval(zoomLevel);
  const minSignificantGap = Math.max(25, interval);
  const gaps: ChronologicalGapMarker[] = [];

  for (let i = 0; i < clusters.length - 1; i++) {
    const current = clusters[i];
    const next = clusters[i + 1];
    const gapYears = next.minYear - current.maxYear;
    if (gapYears >= minSignificantGap) {
      gaps.push({
        afterClusterKey: current.key,
        beforeClusterKey: next.key,
        fromYear: current.maxYear,
        toYear: next.minYear,
        gapYears,
      });
    }
  }
  return gaps;
}

/**
 * Computes summary hydrographic statistics across all active chronological clusters.
 */
export function computeTimelineStats(
  clusters: TimelineCluster[],
): TimelineStats {
  if (clusters.length === 0) {
    return {
      totalHistorical: 0,
      earliestYear: null,
      latestYear: null,
      totalSpanning: 0,
    };
  }
  let earliestYear = clusters[0].minYear;
  let latestYear = clusters[0].maxYear;
  for (let i = 1; i < clusters.length; i++) {
    if (clusters[i].minYear < earliestYear) {
      earliestYear = clusters[i].minYear;
    }
    if (clusters[i].maxYear > latestYear) {
      latestYear = clusters[i].maxYear;
    }
  }
  const totalHistorical = clusters.reduce((acc, c) => acc + c.books.length, 0);
  const totalSpanning = clusters.reduce(
    (acc, c) => acc + c.spanningBooks.length,
    0,
  );
  return {
    totalHistorical,
    earliestYear,
    latestYear,
    totalSpanning,
  };
}
