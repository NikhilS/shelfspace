import {
  computeAuthorCanonicalKey,
  scoreAuthorSpellingQuality,
} from '../../../lib/authorNormalization';
import type {DismissedRecommendationEntry} from '../../../schemas/user';
import type {
  ReadingShelfSummary,
  TrackedBookItem,
  UnreadLibraryBookItem,
} from '../../../types';
import type {TasteNegativeSignal, TastePositiveAnchor} from '../gemini';

const MS_PER_DAY = 86_400_000;
const RECENCY_HALF_LIFE_DAYS = 75;
const RECENT_MOMENTUM_WINDOW_DAYS = 90;
const MAX_REVIEW_EXCERPT_CHARS = 220;

export interface ActiveSeriesSignal {
  seriesName: string;
  maxVolume: number;
  author: string;
  seedBookTitle: string;
  lastActivityMs: number;
}

export interface ReaderTasteProfile {
  positiveAnchors: TastePositiveAnchor[];
  recentMomentumAnchors: TastePositiveAnchor[];
  allTimeFavoriteAnchors: TastePositiveAnchor[];
  negativeSignals: TasteNegativeSignal[];
  topGenres: string[];
  recentGenres: string[];
  topSubgenres: string[];
  recentSubgenres: string[];
  topAuthors: string[];
  recentAuthors: string[];
  negativeAuthorKeys: Set<string>;
  negativeGenreWeights: Map<string, number>;
  negativeSubgenreWeights: Map<string, number>;
  activeSeries: ActiveSeriesSignal[];
  excludedTitleKeys: Set<string>;
  excludedTitleAuthorKeys: Set<string>;
  excludedIsbns: Set<string>;
  dismissedTitleKeys: Set<string>;
  dismissedTitleAuthorKeys: Set<string>;
  dismissedIsbns: Set<string>;
  excludedTitlesDisplay: string[];
  finishedCount: number;
}

export interface BuildReaderTasteProfileOptions {
  dismissedEntries?: readonly DismissedRecommendationEntry[];
  nowMs?: number;
}

export function normalizeRecommendationText(value?: string | null): string {
  return (value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

export function normalizeRecommendationAuthorKey(
  value?: string | null,
): string {
  return computeAuthorCanonicalKey(value) || normalizeRecommendationText(value);
}

export function normalizeRecommendationIsbn(value?: string | null): string {
  return (value || '').replace(/[^0-9Xx]/g, '').toUpperCase();
}

export function computeDismissedRecommendationKey(
  title: string,
  author?: string,
): string {
  const tKey = normalizeRecommendationText(title);
  const aKey = normalizeRecommendationAuthorKey(author);
  return aKey ? `${tKey}::${aKey}` : tKey;
}

export function parseSeriesVolume(rawSeries?: string | null): {
  seriesName: string;
  volumeNumber: number | null;
} | null {
  if (!rawSeries || !rawSeries.trim()) {
    return null;
  }
  const trimmed = rawSeries.trim();
  const hashMatch = trimmed.match(/^(.+?)\s*(?:#|Book\s+|Vol\.?\s*)(\d+)$/i);
  if (hashMatch) {
    const seriesName = hashMatch[1].replace(/[,-]+$/, '').trim();
    const volumeNumber = Number.parseInt(hashMatch[2], 10);
    if (seriesName) {
      return {
        seriesName,
        volumeNumber: Number.isFinite(volumeNumber) ? volumeNumber : null,
      };
    }
  }
  return {
    seriesName: trimmed,
    volumeNumber: null,
  };
}

function parseTimestampMs(raw: unknown): number | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    if (typeof record.toDate === 'function') {
      const dateVal = (record.toDate as () => unknown)();
      if (dateVal instanceof Date) {
        const ms = dateVal.getTime();
        return Number.isFinite(ms) ? ms : null;
      }
    }
    const seconds =
      typeof record.seconds === 'number'
        ? record.seconds
        : typeof record._seconds === 'number'
          ? record._seconds
          : null;
    if (seconds !== null && Number.isFinite(seconds)) {
      return seconds * 1000;
    }
  }
  return null;
}

function formatShortDate(raw: unknown): string | undefined {
  const ms = parseTimestampMs(raw);
  if (ms === null) {
    return undefined;
  }
  return new Date(ms).toISOString().slice(0, 10);
}

function buildReviewExcerpt(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') {
    return undefined;
  }
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (!collapsed) {
    return undefined;
  }
  if (collapsed.length <= MAX_REVIEW_EXCERPT_CHARS) {
    return collapsed;
  }
  return `${collapsed.slice(0, MAX_REVIEW_EXCERPT_CHARS - 3).trimEnd()}...`;
}

function computeRecencySignal(
  item: TrackedBookItem,
  nowMs: number,
): {
  multiplier: number;
  activityMs: number;
  isRecentMomentum: boolean;
  finishedDate?: string;
} {
  if (item.readingStatus === 'reading') {
    const activityMs =
      parseTimestampMs(item.startedAt) ??
      parseTimestampMs(item.updatedAt) ??
      parseTimestampMs(item.addedAt) ??
      nowMs;
    return {
      multiplier: 1.65,
      activityMs,
      isRecentMomentum: true,
    };
  }

  if (item.readingStatus === 'finished') {
    if (item.readMarker === 'bulk' || item.finishedAt === null) {
      return {
        multiplier: 0.9,
        activityMs: 0,
        isRecentMomentum: false,
      };
    }

    const finishedDate = formatShortDate(item.finishedAt);
    const activityMs =
      parseTimestampMs(item.finishedAt) ??
      parseTimestampMs(item.updatedAt) ??
      parseTimestampMs(item.startedAt) ??
      parseTimestampMs(item.addedAt) ??
      0;

    if (activityMs <= 0) {
      return {
        multiplier: 0.9,
        activityMs: 0,
        isRecentMomentum: false,
        ...(finishedDate ? {finishedDate} : {}),
      };
    }

    const ageDays = Math.max(0, (nowMs - activityMs) / MS_PER_DAY);
    const decay = 0.55 + 1.05 * Math.pow(0.5, ageDays / RECENCY_HALF_LIFE_DAYS);
    return {
      multiplier: decay,
      activityMs,
      isRecentMomentum: ageDays <= RECENT_MOMENTUM_WINDOW_DAYS,
      ...(finishedDate ? {finishedDate} : {}),
    };
  }

  const fallbackMs =
    parseTimestampMs(item.updatedAt) ??
    parseTimestampMs(item.startedAt) ??
    parseTimestampMs(item.addedAt) ??
    0;

  return {
    multiplier: item.readingStatus === 'want_to_read' ? 0.9 : 1.0,
    activityMs: fallbackMs,
    isRecentMomentum: false,
  };
}

export function isCandidateExcluded(
  title: string | undefined,
  author: string | undefined,
  isbn: string | undefined,
  profile: ReaderTasteProfile,
): boolean {
  const tKey = normalizeRecommendationText(title);
  if (!tKey) {
    return true;
  }
  if (profile.excludedTitleKeys.has(tKey)) {
    return true;
  }
  const aKey = normalizeRecommendationAuthorKey(author);
  if (aKey && profile.excludedTitleAuthorKeys.has(`${tKey}::${aKey}`)) {
    return true;
  }
  const cleanIsbn = normalizeRecommendationIsbn(isbn);
  if (cleanIsbn.length >= 10 && profile.excludedIsbns.has(cleanIsbn)) {
    return true;
  }
  return false;
}

export function isCandidateDismissed(
  title: string | undefined,
  author: string | undefined,
  isbn: string | undefined,
  profile: ReaderTasteProfile,
): boolean {
  const tKey = normalizeRecommendationText(title);
  if (!tKey) {
    return true;
  }
  if (profile.dismissedTitleKeys.has(tKey)) {
    return true;
  }
  const aKey = normalizeRecommendationAuthorKey(author);
  if (aKey && profile.dismissedTitleAuthorKeys.has(`${tKey}::${aKey}`)) {
    return true;
  }
  const cleanIsbn = normalizeRecommendationIsbn(isbn);
  if (cleanIsbn.length >= 10 && profile.dismissedIsbns.has(cleanIsbn)) {
    return true;
  }
  return false;
}

/**
 * Synthesizes a recency-aware ReaderTasteProfile from the user's tracked reading ledger,
 * unread library books, personal reviews, and persisted dismissed recommendations.
 */
export function buildReaderTasteProfile(
  shelfSummary: ReadingShelfSummary,
  unreadBooks: UnreadLibraryBookItem[],
  options?: BuildReaderTasteProfileOptions,
): ReaderTasteProfile {
  const nowMs = options?.nowMs ?? Date.now();
  const positiveAnchors: TastePositiveAnchor[] = [];
  const recentMomentumAnchors: TastePositiveAnchor[] = [];
  const allTimeFavoriteAnchors: TastePositiveAnchor[] = [];
  const negativeSignals: TasteNegativeSignal[] = [];

  const excludedTitleKeys = new Set<string>();
  const excludedTitleAuthorKeys = new Set<string>();
  const excludedIsbns = new Set<string>();
  const dismissedTitleKeys = new Set<string>();
  const dismissedTitleAuthorKeys = new Set<string>();
  const dismissedIsbns = new Set<string>();
  const excludedTitlesDisplay: string[] = [];

  const genreWeights = new Map<string, number>();
  const recentGenreWeights = new Map<string, number>();
  const subgenreWeights = new Map<string, number>();
  const recentSubgenreWeights = new Map<string, number>();
  const authorWeights = new Map<string, {display: string; score: number}>();
  const recentAuthorWeights = new Map<
    string,
    {display: string; score: number}
  >();
  const negativeAuthorKeys = new Set<string>();
  const negativeGenreWeights = new Map<string, number>();
  const negativeSubgenreWeights = new Map<string, number>();
  const seriesMap = new Map<string, ActiveSeriesSignal>();

  const registerExclusion = (
    title?: string,
    author?: string,
    isbn?: string,
  ) => {
    const tKey = normalizeRecommendationText(title);
    const aKey = normalizeRecommendationAuthorKey(author);
    if (tKey) {
      excludedTitleKeys.add(tKey);
      if (title && excludedTitlesDisplay.length < 300) {
        excludedTitlesDisplay.push(title.trim());
      }
    }
    if (tKey && aKey) {
      excludedTitleAuthorKeys.add(`${tKey}::${aKey}`);
    }
    const cleanIsbn = normalizeRecommendationIsbn(isbn);
    if (cleanIsbn.length >= 10) {
      excludedIsbns.add(cleanIsbn);
    }
  };

  for (const dismissed of options?.dismissedEntries ?? []) {
    const parts = dismissed.key.split('::');
    const titlePart = normalizeRecommendationText(dismissed.title || parts[0]);
    const authorPart =
      parts.length > 1 ? normalizeRecommendationAuthorKey(parts[1]) : '';
    if (titlePart) {
      if (authorPart) {
        dismissedTitleAuthorKeys.add(`${titlePart}::${authorPart}`);
        excludedTitleAuthorKeys.add(`${titlePart}::${authorPart}`);
      } else {
        dismissedTitleKeys.add(titlePart);
      }
      dismissedTitleKeys.add(titlePart);
      excludedTitleKeys.add(titlePart);
      if (dismissed.title && excludedTitlesDisplay.length < 300) {
        excludedTitlesDisplay.push(dismissed.title.trim());
      }
    }
    const cleanIsbn = normalizeRecommendationIsbn(dismissed.isbn);
    if (cleanIsbn.length >= 10) {
      dismissedIsbns.add(cleanIsbn);
      excludedIsbns.add(cleanIsbn);
    }
  }

  for (const unread of unreadBooks) {
    registerExclusion(unread.title, unread.author, unread.isbn);
  }

  let finishedCount = 0;

  const annotatedItems = shelfSummary.items.map(item => {
    const recency = computeRecencySignal(item, nowMs);
    const basePriority =
      (item.readingStatus === 'finished'
        ? 10
        : item.readingStatus === 'reading'
          ? 9
          : 2) + (item.userRating ?? 3.5);
    const sortScore = basePriority * recency.multiplier;
    return {item, recency, sortScore};
  });

  annotatedItems.sort((a, b) => {
    if (Math.abs(b.sortScore - a.sortScore) > 0.01) {
      return b.sortScore - a.sortScore;
    }
    return b.recency.activityMs - a.recency.activityMs;
  });

  for (const {item, recency} of annotatedItems) {
    registerExclusion(item.title, item.author, item.isbn);

    if (item.readingStatus === 'finished') {
      finishedCount += 1;
    }

    const reviewExcerpt = buildReviewExcerpt(item.userReview);
    const isLowRated =
      typeof item.userRating === 'number' && item.userRating <= 2;

    if (item.readingStatus === 'abandoned' || isLowRated) {
      negativeSignals.push({
        title: item.title,
        author: item.author,
        rating: item.userRating,
        primaryGenre: item.primaryGenre,
        reason: item.readingStatus === 'abandoned' ? 'abandoned' : 'low_rating',
        ...(reviewExcerpt ? {reviewExcerpt} : {}),
      });

      const negWeight = item.readingStatus === 'abandoned' ? 1.5 : 1.0;
      const negAuthorKey = normalizeRecommendationAuthorKey(item.author);
      if (negAuthorKey) {
        negativeAuthorKeys.add(negAuthorKey);
      }
      if (item.primaryGenre && item.primaryGenre !== 'Other') {
        const gKey = item.primaryGenre.toLowerCase();
        negativeGenreWeights.set(
          gKey,
          (negativeGenreWeights.get(gKey) ?? 0) + negWeight,
        );
      }
      if (Array.isArray(item.subgenres)) {
        for (const sub of item.subgenres) {
          if (sub && sub.trim()) {
            const sKey = sub.trim().toLowerCase();
            negativeSubgenreWeights.set(
              sKey,
              (negativeSubgenreWeights.get(sKey) ?? 0) + negWeight,
            );
          }
        }
      }
      continue;
    }

    if (
      item.readingStatus === 'finished' ||
      item.readingStatus === 'reading' ||
      item.readingStatus === 'want_to_read'
    ) {
      const baseWeight =
        item.readingStatus === 'finished'
          ? item.userRating === 5
            ? 5
            : item.userRating === 4
              ? 4
              : 3
          : item.readingStatus === 'reading'
            ? 3.2
            : 1;

      const weightedScore = baseWeight * recency.multiplier;
      const bookKey =
        item.libraryId &&
        !item.isVirtual &&
        !item.libraryId.startsWith('virtual_')
          ? `${item.libraryId}::${item.id}`
          : undefined;

      const anchor: TastePositiveAnchor = {
        title: item.title,
        author: item.author,
        rating: item.userRating,
        primaryGenre: item.primaryGenre,
        subgenres: item.subgenres,
        series: item.series,
        status: item.readingStatus,
        ...(recency.finishedDate ? {finishedAt: recency.finishedDate} : {}),
        ...(reviewExcerpt ? {reviewExcerpt} : {}),
        ...(bookKey ? {bookKey} : {}),
        recencyWeight: Number(weightedScore.toFixed(2)),
        isRecentMomentum: recency.isRecentMomentum,
      };

      positiveAnchors.push(anchor);
      if (recency.isRecentMomentum) {
        recentMomentumAnchors.push(anchor);
      } else if (
        item.readingStatus === 'finished' &&
        (item.userRating ?? 3.5) >= 3.5
      ) {
        allTimeFavoriteAnchors.push(anchor);
      }

      if (item.primaryGenre && item.primaryGenre !== 'Other') {
        genreWeights.set(
          item.primaryGenre,
          (genreWeights.get(item.primaryGenre) ?? 0) + weightedScore,
        );
        if (recency.isRecentMomentum) {
          recentGenreWeights.set(
            item.primaryGenre,
            (recentGenreWeights.get(item.primaryGenre) ?? 0) + weightedScore,
          );
        }
      }

      if (Array.isArray(item.subgenres)) {
        for (const sub of item.subgenres) {
          if (sub && sub.trim()) {
            const cleanSub = sub.trim();
            subgenreWeights.set(
              cleanSub,
              (subgenreWeights.get(cleanSub) ?? 0) + weightedScore,
            );
            if (recency.isRecentMomentum) {
              recentSubgenreWeights.set(
                cleanSub,
                (recentSubgenreWeights.get(cleanSub) ?? 0) + weightedScore,
              );
            }
          }
        }
      }

      const authorNorm = normalizeRecommendationAuthorKey(item.author);
      if (
        authorNorm &&
        authorNorm !== 'unknown author' &&
        (item.readingStatus === 'finished' || item.readingStatus === 'reading')
      ) {
        const candidateDisplay = item.author.trim();
        const existing = authorWeights.get(authorNorm);
        const preferredDisplay =
          existing?.display &&
          scoreAuthorSpellingQuality(existing.display) >=
            scoreAuthorSpellingQuality(candidateDisplay)
            ? existing.display
            : candidateDisplay;
        authorWeights.set(authorNorm, {
          display: preferredDisplay,
          score: (existing?.score ?? 0) + weightedScore,
        });
        if (recency.isRecentMomentum) {
          const existingRecent = recentAuthorWeights.get(authorNorm);
          recentAuthorWeights.set(authorNorm, {
            display: preferredDisplay,
            score: (existingRecent?.score ?? 0) + weightedScore,
          });
        }
      }

      if (
        item.series &&
        (item.readingStatus === 'finished' || item.readingStatus === 'reading')
      ) {
        const parsedSeries = parseSeriesVolume(item.series);
        if (parsedSeries && parsedSeries.volumeNumber !== null) {
          const sKey = normalizeRecommendationText(parsedSeries.seriesName);
          const existingSeries = seriesMap.get(sKey);
          if (!existingSeries) {
            seriesMap.set(sKey, {
              seriesName: parsedSeries.seriesName,
              maxVolume: parsedSeries.volumeNumber,
              author: item.author,
              seedBookTitle: item.title,
              lastActivityMs: recency.activityMs,
            });
          } else {
            const nextMaxVolume = Math.max(
              existingSeries.maxVolume,
              parsedSeries.volumeNumber,
            );
            const useIncomingSeed =
              parsedSeries.volumeNumber > existingSeries.maxVolume ||
              (parsedSeries.volumeNumber === existingSeries.maxVolume &&
                recency.activityMs > existingSeries.lastActivityMs);
            seriesMap.set(sKey, {
              seriesName: existingSeries.seriesName,
              maxVolume: nextMaxVolume,
              author: useIncomingSeed ? item.author : existingSeries.author,
              seedBookTitle: useIncomingSeed
                ? item.title
                : existingSeries.seedBookTitle,
              lastActivityMs: Math.max(
                existingSeries.lastActivityMs,
                recency.activityMs,
              ),
            });
          }
        }
      }
    }
  }

  const topGenres = Array.from(genreWeights.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([genre]) => genre);

  const recentGenres = Array.from(recentGenreWeights.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([genre]) => genre);

  const topSubgenres = Array.from(subgenreWeights.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([sub]) => sub);

  const recentSubgenres = Array.from(recentSubgenreWeights.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([sub]) => sub);

  const topAuthors = Array.from(authorWeights.entries())
    .filter(([key]) => !negativeAuthorKeys.has(key))
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 5)
    .map(([, val]) => val.display);

  const recentAuthors = Array.from(recentAuthorWeights.entries())
    .filter(([key]) => !negativeAuthorKeys.has(key))
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 4)
    .map(([, val]) => val.display);

  const activeSeries = Array.from(seriesMap.values())
    .sort((a, b) => {
      if (b.lastActivityMs !== a.lastActivityMs) {
        return b.lastActivityMs - a.lastActivityMs;
      }
      return b.maxVolume - a.maxVolume;
    })
    .slice(0, 4);

  return {
    positiveAnchors,
    recentMomentumAnchors,
    allTimeFavoriteAnchors,
    negativeSignals,
    topGenres,
    recentGenres,
    topSubgenres,
    recentSubgenres,
    topAuthors,
    recentAuthors,
    negativeAuthorKeys,
    negativeGenreWeights,
    negativeSubgenreWeights,
    activeSeries,
    excludedTitleKeys,
    excludedTitleAuthorKeys,
    excludedIsbns,
    dismissedTitleKeys,
    dismissedTitleAuthorKeys,
    dismissedIsbns,
    excludedTitlesDisplay: Array.from(new Set(excludedTitlesDisplay)),
    finishedCount,
  };
}
