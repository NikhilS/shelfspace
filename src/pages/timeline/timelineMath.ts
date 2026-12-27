import {
  CANONICAL_TIMELINE_ERAS,
  findOverlappingCanonicalEras,
  resolveCanonicalEraForYearRange,
  type CanonicalTimelineEra,
} from '../../constants/temporalCatalog';
import {type VisualizerStatusFilter} from '../../components/visualizer/visualizerFilters';
import {type Book} from '../../types';
import {
  formatYear,
  type TimelineCluster,
  type TimelineFocusPreset,
  type TimelineGroupingScale,
} from './valleyTypes';

export type TimelineMode = 'setting' | 'published';

export type TimelineStatusFilter = VisualizerStatusFilter;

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

const MAX_FIXED_BUCKETS_PER_BOOK = 12;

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
  const rawEnd =
    typeof book.temporalMetadata.endYear === 'number' &&
    Number.isFinite(book.temporalMetadata.endYear)
      ? book.temporalMetadata.endYear
      : startYear;
  const lo = Math.min(startYear, rawEnd);
  const hi = Math.max(startYear, rawEnd);
  return {
    startYear: lo,
    endYear: hi,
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

/**
 * Computes an adaptive historical bucket start year matching the canonical era
 * taxonomy for `'setting'` mode and decade/half-century windows for `'published'` mode.
 */
export function getAdaptiveClusterKey(
  startYear: number,
  preset: TimelineFocusPreset,
  mode: TimelineMode = 'setting',
): number {
  if (mode === 'published') {
    if (startYear < 1800) {
      return Math.floor(startYear / 50) * 50;
    }
    return Math.floor(startYear / 10) * 10;
  }
  if (preset === 'modern') {
    const matched = findOverlappingCanonicalEras(startYear, startYear)[0];
    return matched.startYear;
  }
  const matched = findOverlappingCanonicalEras(startYear, startYear)[0];
  return matched.startYear;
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
 * Sorts books inside an era bucket so works focused specifically inside that era
 * lead the curated gallery, followed by wider multi-era spanning works.
 */
function sortBooksForBucket(
  books: readonly Book[],
  bucketMin: number,
  bucketMax: number,
  mode: TimelineMode,
): Book[] {
  const seen = new Set<string>();
  const uniqueBooks: Book[] = [];
  for (const b of books) {
    if (!seen.has(b.id)) {
      seen.add(b.id);
      uniqueBooks.push(b);
    }
  }

  return uniqueBooks.sort((a, b) => {
    const ya = getBookTimelineYears(a, mode);
    const yb = getBookTimelineYears(b, mode);
    const sa = ya?.startYear ?? bucketMin;
    const ea = ya?.endYear ?? sa;
    const sb = yb?.startYear ?? bucketMin;
    const eb = yb?.endYear ?? sb;

    const aNative = sa >= bucketMin && ea <= bucketMax ? 0 : 1;
    const bNative = sb >= bucketMin && eb <= bucketMax ? 0 : 1;
    if (aNative !== bNative) {
      return aNative - bNative;
    }

    const aSpan = ea - sa;
    const bSpan = eb - sb;
    if (aNative === 1 && bNative === 1 && aSpan !== bSpan) {
      return aSpan - bSpan;
    }

    if (sa !== sb) {
      return sa - sb;
    }
    return a.title.localeCompare(b.title);
  });
}

function buildClusterObject(
  key: number,
  label: string,
  minYear: number,
  maxYear: number,
  rawBooks: readonly Book[],
  mode: TimelineMode,
): TimelineCluster {
  const cBooks = sortBooksForBucket(rawBooks, minYear, maxYear, mode);

  const channelWidth = Math.min(
    96,
    Math.max(36, Math.round(32 + Math.log2(cBooks.length + 1) * 18)),
  );

  const spanningBooks =
    mode === 'setting'
      ? cBooks.filter(b => {
          const years = getBookTimelineYears(b, mode);
          return years !== null && years.endYear - years.startYear >= 15;
        })
      : [];

  return {
    key,
    label,
    books: cBooks,
    minYear,
    maxYear,
    channelWidth,
    spanningBooks,
  };
}

function formatOrdinalCentury(centuryStart: number): string {
  if (centuryStart < 0) {
    const num = Math.abs(centuryStart) / 100;
    const mod100 = num % 100;
    const mod10 = num % 10;
    const suffix =
      mod100 >= 11 && mod100 <= 13
        ? 'th'
        : mod10 === 1
          ? 'st'
          : mod10 === 2
            ? 'nd'
            : mod10 === 3
              ? 'rd'
              : 'th';
    return `${num}${suffix} Century BCE`;
  }
  const num = centuryStart / 100 + 1;
  const mod100 = num % 100;
  const mod10 = num % 10;
  const suffix =
    mod100 >= 11 && mod100 <= 13
      ? 'th'
      : mod10 === 1
        ? 'st'
        : mod10 === 2
          ? 'nd'
          : mod10 === 3
            ? 'rd'
            : 'th';
  return `${num}${suffix} Century CE`;
}

function formatFixedBucketLabel(
  bucketStart: number,
  bucketEnd: number,
  zoomLevel: 1 | 5 | 20,
  mode: TimelineMode,
): string {
  if (mode === 'published') {
    if (zoomLevel === 20) {
      return `${bucketStart}s Publications`;
    }
    if (zoomLevel === 5) {
      return `${formatOrdinalCentury(bucketStart)} Publications`;
    }
    return `${formatYear(bucketStart)} – ${formatYear(bucketEnd)} Publications`;
  }

  const canonicalMid = resolveCanonicalEraForYearRange(
    bucketStart,
    bucketEnd,
  ).eraName;

  if (zoomLevel === 20) {
    const decadePrefix =
      bucketStart < 0 ? `${Math.abs(bucketStart)}s BCE` : `${bucketStart}s`;
    return `${decadePrefix} · ${canonicalMid}`;
  }
  if (zoomLevel === 5) {
    return `${formatOrdinalCentury(bucketStart)} · ${canonicalMid}`;
  }
  return `${formatYear(bucketStart)} – ${formatYear(bucketEnd)} · ${canonicalMid}`;
}

/**
 * Guarantees every cluster on the timeline carries a 100% unique, distinct label.
 */
function ensureUniqueClusterLabels(
  clusters: TimelineCluster[],
): TimelineCluster[] {
  const counts = new Map<string, number>();
  for (const c of clusters) {
    counts.set(c.label, (counts.get(c.label) ?? 0) + 1);
  }
  return clusters.map(c => {
    if ((counts.get(c.label) ?? 0) <= 1) {
      return c;
    }
    const rangeTag =
      c.maxYear > c.minYear
        ? `${formatYear(c.minYear)}–${formatYear(c.maxYear)}`
        : formatYear(c.minYear);
    return {
      ...c,
      label: `${c.label} (${rangeTag})`,
    };
  });
}

function bookMatchesPreset(
  startYear: number,
  endYear: number,
  preset: string,
): boolean {
  if (preset === 'bce') {
    return startYear <= 0;
  }
  if (preset === 'modern') {
    return endYear >= 1800;
  }
  return true;
}

function eraMatchesPreset(era: CanonicalTimelineEra, preset: string): boolean {
  if (preset === 'bce') {
    return era.startYear < 0;
  }
  if (preset === 'modern') {
    return era.endYear >= 1800;
  }
  return true;
}

/**
 * Groups chartable books into fixed-width chronological buckets (500y / Century / Decade),
 * slotting multi-period books into every bucket they overlap while keeping every bucket's
 * year window factually exact and every cluster label 100% unique.
 */
export function buildTimelineClusters(
  historicalBooks: Book[],
  zoomLevel: 1 | 5 | 20,
  selectedPreset: string,
  mode: TimelineMode = 'setting',
): TimelineCluster[] {
  const interval = getZoomBucketInterval(zoomLevel);
  const map = new Map<number, Book[]>();

  for (const b of historicalBooks) {
    const years = getBookTimelineYears(b, mode);
    if (!years) {
      continue;
    }
    if (!bookMatchesPreset(years.startYear, years.endYear, selectedPreset)) {
      continue;
    }

    const firstKey = getClusterKey(years.startYear, zoomLevel);
    const lastKey =
      mode === 'setting' ? getClusterKey(years.endYear, zoomLevel) : firstKey;

    const bucketKeys: number[] = [];
    for (let k = firstKey; k <= lastKey; k += interval) {
      if (selectedPreset === 'bce' && k >= 0) {
        continue;
      }
      if (selectedPreset === 'modern' && k + interval - 1 < 1800) {
        continue;
      }
      bucketKeys.push(k);
      if (bucketKeys.length > MAX_FIXED_BUCKETS_PER_BOOK) {
        break;
      }
    }

    const targetKeys =
      bucketKeys.length > MAX_FIXED_BUCKETS_PER_BOOK
        ? [bucketKeys[0]]
        : bucketKeys;

    for (const k of targetKeys) {
      const existing = map.get(k);
      if (existing) {
        existing.push(b);
      } else {
        map.set(k, [b]);
      }
    }
  }

  const list: TimelineCluster[] = Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([key, bucketBooks]) => {
      const bucketEnd = key + interval - 1;
      const label = formatFixedBucketLabel(key, bucketEnd, zoomLevel, mode);
      return buildClusterObject(key, label, key, bucketEnd, bucketBooks, mode);
    });

  return ensureUniqueClusterLabels(list);
}

/**
 * Slots books into our strictly non-overlapping, factually accurate canonical historical eras
 * (`CANONICAL_TIMELINE_ERAS`), allowing multi-era books to appear in every era they span while
 * keeping every era window exact and every era label 100% unique.
 */
export function buildAdaptiveValleyClusters(
  historicalBooks: Book[],
  preset: TimelineFocusPreset,
  mode: TimelineMode = 'setting',
  grouping: TimelineGroupingScale = 'adaptive',
): TimelineCluster[] {
  if (grouping !== 'adaptive') {
    const fixedZoom: 1 | 5 | 20 =
      grouping === '1' ? 1 : grouping === '5' ? 5 : 20;
    return buildTimelineClusters(historicalBooks, fixedZoom, preset, mode);
  }

  // Publication Year mode uses clean non-overlapping decade/half-century publication buckets
  if (mode === 'published') {
    const pubMap = new Map<number, {books: Book[]; span: number}>();
    for (const b of historicalBooks) {
      const years = getBookTimelineYears(b, 'published');
      if (!years) {
        continue;
      }
      if (!bookMatchesPreset(years.startYear, years.endYear, preset)) {
        continue;
      }
      const span = years.startYear < 1800 ? 50 : 10;
      const key = Math.floor(years.startYear / span) * span;
      const entry = pubMap.get(key);
      if (entry) {
        entry.books.push(b);
      } else {
        pubMap.set(key, {books: [b], span});
      }
    }

    const clusters = Array.from(pubMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([key, {books, span}]) => {
        const endYear = key + span - 1;
        const label =
          span === 10
            ? `${key}s Publications`
            : `${key}–${endYear} Publications`;
        return buildClusterObject(key, label, key, endYear, books, 'published');
      });
    return ensureUniqueClusterLabels(clusters);
  }

  // Story Setting Era mode: slot every book into all overlapping canonical eras
  const eraBuckets = new Map<
    string,
    {
      era: CanonicalTimelineEra;
      books: Book[];
      earliestBookStart: number;
      latestBookEnd: number;
    }
  >();

  for (const b of historicalBooks) {
    const years = getBookTimelineYears(b, 'setting');
    if (!years) {
      continue;
    }
    if (!bookMatchesPreset(years.startYear, years.endYear, preset)) {
      continue;
    }

    const overlappingEras = findOverlappingCanonicalEras(
      years.startYear,
      years.endYear,
    );
    for (const era of overlappingEras) {
      if (!eraMatchesPreset(era, preset)) {
        continue;
      }
      const existing = eraBuckets.get(era.id);
      if (existing) {
        existing.books.push(b);
        if (years.startYear < existing.earliestBookStart) {
          existing.earliestBookStart = years.startYear;
        }
        if (years.endYear > existing.latestBookEnd) {
          existing.latestBookEnd = years.endYear;
        }
      } else {
        eraBuckets.set(era.id, {
          era,
          books: [b],
          earliestBookStart: years.startYear,
          latestBookEnd: years.endYear,
        });
      }
    }
  }

  const ordered: TimelineCluster[] = [];
  for (const era of CANONICAL_TIMELINE_ERAS) {
    const bucket = eraBuckets.get(era.id);
    if (!bucket || bucket.books.length === 0) {
      continue;
    }
    // Keep exact factual boundaries for every era; clamp open-ended Deep Prehistory & Near Future to actual books
    const displayMin = era.isOpenStart
      ? Math.min(era.endYear, bucket.earliestBookStart)
      : era.startYear;
    const displayMax = era.isOpenEnd
      ? Math.max(era.startYear + 9, bucket.latestBookEnd)
      : era.endYear;

    ordered.push(
      buildClusterObject(
        era.startYear,
        era.label,
        displayMin,
        displayMax,
        bucket.books,
        'setting',
      ),
    );
  }

  return ensureUniqueClusterLabels(ordered);
}

/**
 * Detects significant chronological jumps between consecutive river bends so readers
 * see honest time-scale discontinuities rather than assuming uniform spacing.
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
 * Computes summary chronological statistics across all active clusters, counting
 * each unique book once even when multi-era works span multiple era buckets.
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
  const uniqueBookIds = new Set<string>();
  const uniqueSpanningIds = new Set<string>();

  for (const cluster of clusters) {
    if (cluster.minYear < earliestYear) {
      earliestYear = cluster.minYear;
    }
    if (cluster.maxYear > latestYear) {
      latestYear = cluster.maxYear;
    }
    for (const b of cluster.books) {
      uniqueBookIds.add(b.id);
    }
    for (const b of cluster.spanningBooks) {
      uniqueSpanningIds.add(b.id);
    }
  }

  return {
    totalHistorical: uniqueBookIds.size,
    earliestYear,
    latestYear,
    totalSpanning: uniqueSpanningIds.size,
  };
}
