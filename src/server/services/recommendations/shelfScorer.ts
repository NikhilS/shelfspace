import type {
  BookRecommendationItem,
  RecommendationMood,
} from '../../../schemas/recommendation';
import type {TrackedBookItem, UnreadLibraryBookItem} from '../../../types';
import {
  buildWeightedTasteCentroid,
  scoreCandidateEmbedding,
  type WeightedEmbeddingAnchor,
} from './embeddingScorer';
import {
  isCandidateDismissed,
  normalizeRecommendationAuthorKey,
  normalizeRecommendationText,
  parseSeriesVolume,
  type ReaderTasteProfile,
} from './tasteProfile';

export interface ScoreUnreadShelfOptions {
  mood?: RecommendationMood;
  embeddingsByBookKey?: ReadonlyMap<string, number[]>;
}

/**
 * Pillar 1: Scores and ranks unread books already in the user's accessible libraries
 * against their recency-weighted ReaderTasteProfile, semantic book embeddings,
 * negative taste signals, Want-to-Read intent, and active reading mood.
 */
export function scoreUnreadShelfCandidates(
  unreadBooks: UnreadLibraryBookItem[],
  shelfItems: TrackedBookItem[],
  profile: ReaderTasteProfile,
  refreshSeed = 0,
  options?: ScoreUnreadShelfOptions,
): BookRecommendationItem[] {
  const mood: RecommendationMood = options?.mood ?? 'balanced';
  const embeddingsByBookKey = options?.embeddingsByBookKey;

  const activeOrFinishedKeys = new Set<string>();
  for (const item of shelfItems) {
    if (
      item.readingStatus === 'reading' ||
      item.readingStatus === 'finished' ||
      item.readingStatus === 'abandoned'
    ) {
      activeOrFinishedKeys.add(`${item.libraryId}::${item.id}`);
      const tKey = normalizeRecommendationText(item.title);
      if (tKey) {
        activeOrFinishedKeys.add(tKey);
      }
    }
  }

  const topAuthorsNorm = new Set(
    profile.topAuthors.map(a => normalizeRecommendationAuthorKey(a)),
  );
  const recentAuthorsNorm = new Set(
    profile.recentAuthors.map(a => normalizeRecommendationAuthorKey(a)),
  );
  const topGenresSet = new Set(profile.topGenres.map(g => g.toLowerCase()));
  const recentGenresSet = new Set(
    profile.recentGenres.map(g => g.toLowerCase()),
  );
  const topSubgenresSet = new Set(
    profile.topSubgenres.map(s => s.toLowerCase()),
  );
  const recentSubgenresSet = new Set(
    profile.recentSubgenres.map(s => s.toLowerCase()),
  );
  const activeSeriesNorm = new Map(
    profile.activeSeries.map(s => [
      normalizeRecommendationText(s.seriesName),
      s,
    ]),
  );

  // Build weighted semantic taste centroid from positive library anchor embeddings
  const weightedEmbeddingAnchors: WeightedEmbeddingAnchor[] = [];
  if (embeddingsByBookKey && embeddingsByBookKey.size > 0) {
    for (const anchor of profile.positiveAnchors) {
      if (
        !anchor.bookKey ||
        (anchor.status !== 'finished' && anchor.status !== 'reading')
      ) {
        continue;
      }
      const vec = embeddingsByBookKey.get(anchor.bookKey);
      if (!vec || vec.length === 0) {
        continue;
      }
      const baseWeight = anchor.recencyWeight ?? 3;
      const moodWeightMultiplier =
        mood === 'recent_streak' && anchor.isRecentMomentum ? 1.75 : 1.0;
      weightedEmbeddingAnchors.push({
        title: anchor.title,
        embedding: vec,
        weight: baseWeight * moodWeightMultiplier,
        isRecentMomentum: Boolean(anchor.isRecentMomentum),
      });
    }
  }
  const tasteCentroid = buildWeightedTasteCentroid(weightedEmbeddingAnchors);

  const scored: Array<{item: BookRecommendationItem; score: number}> = [];
  const seenTitleKeys = new Set<string>();

  for (let i = 0; i < unreadBooks.length; i++) {
    const book = unreadBooks[i];
    const idKey = `${book.libraryId}::${book.id}`;
    const titleKey = normalizeRecommendationText(book.title);
    if (
      !titleKey ||
      activeOrFinishedKeys.has(idKey) ||
      activeOrFinishedKeys.has(titleKey) ||
      seenTitleKeys.has(titleKey) ||
      isCandidateDismissed(book.title, book.author, book.isbn, profile)
    ) {
      continue;
    }
    seenTitleKeys.add(titleKey);

    let score = 10;
    let matchTag = book.libraryName
      ? `On Your Shelf · ${book.libraryName}`
      : 'On Your Shelf';
    const reasons: string[] = [];

    const parsedSeries = parseSeriesVolume(book.series);
    if (parsedSeries) {
      const matchedSeries = activeSeriesNorm.get(
        normalizeRecommendationText(parsedSeries.seriesName),
      );
      if (matchedSeries) {
        score +=
          mood === 'something_different'
            ? 18
            : mood === 'recent_streak'
              ? 58
              : 50;
        matchTag = `Next in ${matchedSeries.seriesName} · ${book.libraryName || 'Your Shelf'}`;
        reasons.push(
          `Continues ${matchedSeries.seriesName} after "${matchedSeries.seedBookTitle}", already waiting in ${book.libraryName || 'your library'}.`,
        );
      }
    }

    const authorKey = normalizeRecommendationAuthorKey(book.author);
    const isNegativeAuthor =
      Boolean(authorKey) && profile.negativeAuthorKeys.has(authorKey);

    if (isNegativeAuthor) {
      score -= 45;
    } else if (authorKey && topAuthorsNorm.has(authorKey)) {
      const isRecentAuthor = recentAuthorsNorm.has(authorKey);
      score +=
        mood === 'something_different'
          ? 10
          : mood === 'recent_streak' && isRecentAuthor
            ? 44
            : 35;
      if (reasons.length === 0) {
        matchTag = `Favorite Author · ${book.libraryName || 'Your Shelf'}`;
        reasons.push(
          `Another work by ${book.author}, one of your highest-rated authors, sitting unread in ${book.libraryName || 'your library'}.`,
        );
      }
    }

    const genreLower = book.primaryGenre?.toLowerCase();
    const negGenreWeight = genreLower
      ? (profile.negativeGenreWeights.get(genreLower) ?? 0)
      : 0;
    const isTopGenre = Boolean(genreLower && topGenresSet.has(genreLower));
    const isRecentGenre = Boolean(
      genreLower && recentGenresSet.has(genreLower),
    );

    if (mood === 'something_different') {
      if (
        book.primaryGenre &&
        book.primaryGenre !== 'Other' &&
        !isTopGenre &&
        negGenreWeight === 0
      ) {
        score += 28;
        if (reasons.length === 0) {
          matchTag = `Fresh Horizon · ${book.libraryName || 'Your Shelf'}`;
          reasons.push(
            `A change of pace in ${book.primaryGenre} waiting unread in ${book.libraryName || 'your library'}.`,
          );
        }
      }
    } else if (isTopGenre && book.primaryGenre) {
      score += 20;
      if (isRecentGenre) {
        score += mood === 'recent_streak' ? 18 : 10;
      }
      if (reasons.length === 0) {
        reasons.push(
          isRecentGenre
            ? `Fits your recent ${book.primaryGenre} streak and is waiting on the shelves of ${book.libraryName || 'your library'}.`
            : `Matches your affinity for ${book.primaryGenre} and is ready to read on the shelves of ${book.libraryName || 'your library'}.`,
        );
      }
    } else if (isRecentGenre && book.primaryGenre) {
      score += mood === 'recent_streak' ? 24 : 14;
      if (reasons.length === 0) {
        reasons.push(
          `Aligns with your recent ${book.primaryGenre} reads and is ready in ${book.libraryName || 'your library'}.`,
        );
      }
    }

    if (negGenreWeight > 0 && !isTopGenre && !isRecentGenre) {
      score -= Math.min(32, Math.round(negGenreWeight * 16));
    }

    if (Array.isArray(book.subgenres)) {
      let subgenrePositiveBoost = 0;
      let subgenreNegativePenalty = 0;
      for (const sub of book.subgenres) {
        const subLower = sub.toLowerCase();
        const isTopSub = topSubgenresSet.has(subLower);
        const isRecentSub = recentSubgenresSet.has(subLower);
        if (mood !== 'something_different') {
          if (isTopSub) {
            subgenrePositiveBoost += 10;
          }
          if (isRecentSub) {
            subgenrePositiveBoost += mood === 'recent_streak' ? 8 : 4;
          }
        }
        const negSubWeight = profile.negativeSubgenreWeights.get(subLower) ?? 0;
        if (negSubWeight > 0 && !isTopSub && !isRecentSub) {
          subgenreNegativePenalty += Math.round(negSubWeight * 10);
        }
      }
      score += Math.min(28, subgenrePositiveBoost);
      score -= Math.min(20, subgenreNegativePenalty);
    }

    // Semantic embedding similarity boost from bookDetails.embedding
    const candidateEmbedding = embeddingsByBookKey?.get(idKey);
    let hasStrongSemanticMatch = false;
    if (
      candidateEmbedding &&
      candidateEmbedding.length > 0 &&
      weightedEmbeddingAnchors.length > 0 &&
      !isNegativeAuthor
    ) {
      const semantic = scoreCandidateEmbedding(
        candidateEmbedding,
        tasteCentroid,
        weightedEmbeddingAnchors,
      );
      if (semantic.blendedSimilarity >= 0.42) {
        const normalizedStrength = Math.min(
          1,
          Math.max(0, (semantic.blendedSimilarity - 0.35) / 0.55),
        );
        const maxSemanticPoints =
          mood === 'recent_streak'
            ? 46
            : mood === 'something_different'
              ? 24
              : 40;
        score += Math.round(normalizedStrength * maxSemanticPoints);
        if (semantic.bestAnchorSimilarity >= 0.6 && semantic.bestAnchorTitle) {
          hasStrongSemanticMatch = true;
          if (reasons.length === 0) {
            matchTag = `Kindred Spirit · ${book.libraryName || 'Your Shelf'}`;
            reasons.push(
              `Shares deep thematic kinship with "${semantic.bestAnchorTitle}", waiting unread in ${book.libraryName || 'your library'}.`,
            );
          }
        }
      }
    }

    // Want-to-Read intent boost (amplified when aligned with current taste)
    if (book.readingStatus === 'want_to_read' && !isNegativeAuthor) {
      const alignsWithMomentum =
        isRecentGenre || hasStrongSemanticMatch || isTopGenre;
      score += alignsWithMomentum ? 18 : 12;
      if (reasons.length === 0) {
        matchTag = book.libraryName
          ? `Want to Read · ${book.libraryName}`
          : 'On Your Want-to-Read Shelf';
        reasons.push(
          `Already on your Want-to-Read list and ready to pick up from ${book.libraryName || 'your library'}.`,
        );
      }
    }

    // Short Read mood calibration using pageCount
    if (
      mood === 'short_read' &&
      typeof book.pageCount === 'number' &&
      book.pageCount > 0
    ) {
      if (book.pageCount <= 220) {
        score += 42;
        if (reasons.length === 0) {
          matchTag = `Short Read · ${book.pageCount} pp.`;
          reasons.push(
            `A brisk ${book.pageCount}-page read waiting on the shelves of ${book.libraryName || 'your library'}.`,
          );
        }
      } else if (book.pageCount <= 280) {
        score += 30;
        if (reasons.length === 0) {
          matchTag = `Short Read · ${book.pageCount} pp.`;
          reasons.push(
            `A concise ${book.pageCount}-page volume ready in ${book.libraryName || 'your library'}.`,
          );
        }
      } else if (book.pageCount > 450) {
        score -= 24;
      }
    }

    if (refreshSeed > 0) {
      score += ((i + refreshSeed * 7) % 13) * 1.5;
    }

    const defaultSynopsis = book.synopsis?.trim();
    const fallbackReason =
      reasons[0] ||
      (defaultSynopsis
        ? defaultSynopsis.length > 200
          ? `${defaultSynopsis.slice(0, 197).trimEnd()}...`
          : defaultSynopsis
        : `Waiting unread on the shelves of ${book.libraryName || 'your library'}.`);

    scored.push({
      score,
      item: {
        id: `shelf:${book.libraryId}:${book.id}`,
        title: book.title,
        author: book.author || 'Unknown Author',
        isbn: book.isbn,
        coverUrl: book.coverUrl,
        publishedDate: book.publishedDate,
        primaryGenre: book.primaryGenre,
        subgenres: book.subgenres,
        synopsis: book.synopsis,
        series: book.series,
        source: 'shelf',
        reason: fallbackReason,
        matchTag,
        libraryId: book.libraryId,
        libraryName: book.libraryName,
        bookId: book.id,
        readingStatus:
          book.readingStatus === 'want_to_read' ? 'want_to_read' : 'unset',
      },
    });
  }

  const nonPenalized = scored.filter(entry => entry.score > -10);
  const pool = nonPenalized.length > 0 ? nonPenalized : scored;

  return pool
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(entry => entry.item);
}
