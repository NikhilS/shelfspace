import {
  dismissRecommendationOutputSchema,
  getRecommendationsOutputSchema,
  type DismissRecommendationInput,
  type DismissRecommendationOutput,
  type GetRecommendationsOutput,
  type RecommendationCategoryFilter,
  type RecommendationMood,
} from '../../../schemas/recommendation';
import type {RequestScopedLoaders} from '../../auth/types';
import {rerankCandidatesWithDecisions} from '../gemini/recommendations';
import {ReadingTrackerService} from '../readingTracker';
import {UserService} from '../userService';
import {
  discoverAiCuratorCandidates,
  discoverCatalogGraphCandidates,
  mergeAndFilterRecommendations,
} from './catalogGraphRerank';
import {fetchBookEmbeddingsMap} from './embeddingScorer';
import {scoreUnreadShelfCandidates} from './shelfScorer';
import {
  buildRecommendationCacheKey,
  computeRecommendationFingerprint,
  getCachedRecommendationsForUser,
  invalidateCachedRecommendationsForUser,
  setCachedRecommendationsForUser,
} from './recommendationCache';
import {
  buildReaderTasteProfile,
  computeDismissedRecommendationKey,
  normalizeRecommendationIsbn,
  parseSeriesVolume,
  type ActiveSeriesSignal,
  type ReaderTasteProfile,
} from './tasteProfile';

const RECOMMENDATION_UNREAD_POOL_LIMIT = 350;
const MAX_ANCHOR_EMBEDDING_TARGETS = 30;
const MAX_UNREAD_EMBEDDING_TARGETS = 220;

export {
  buildReaderTasteProfile,
  computeDismissedRecommendationKey,
  discoverAiCuratorCandidates,
  discoverCatalogGraphCandidates,
  mergeAndFilterRecommendations,
  parseSeriesVolume,
  scoreUnreadShelfCandidates,
  type ActiveSeriesSignal,
  type ReaderTasteProfile,
};

export async function dismissRecommendationForUser(
  userId: string,
  input: DismissRecommendationInput,
): Promise<DismissRecommendationOutput> {
  const dismissedKey = computeDismissedRecommendationKey(
    input.title,
    input.author,
  );
  const cleanIsbn = normalizeRecommendationIsbn(input.isbn);

  await UserService.addDismissedRecommendation(userId, {
    key: dismissedKey,
    title: input.title.trim().slice(0, 300),
    ...(cleanIsbn.length >= 10 ? {isbn: cleanIsbn} : {}),
    dismissedAt: new Date().toISOString(),
  });
  await invalidateCachedRecommendationsForUser(userId);

  return dismissRecommendationOutputSchema.parse({
    success: true,
    dismissedKey,
  });
}

export async function getRecommendationsForUser(
  userId: string,
  userEmail: string | undefined,
  options?: {
    filter?: RecommendationCategoryFilter;
    mood?: RecommendationMood;
    limit?: number;
    includeAi?: boolean;
    refreshSeed?: number;
    requestLoaders?: RequestScopedLoaders;
  },
): Promise<GetRecommendationsOutput> {
  const filter = options?.filter ?? 'all';
  const mood = options?.mood ?? 'balanced';
  const limit = options?.limit ?? 12;
  const includeAi = options?.includeAi ?? true;
  const refreshSeed = options?.refreshSeed ?? 0;

  const [shelfSummary, unreadBooks, dismissedEntries] = await Promise.all([
    ReadingTrackerService.getPersonalReadingShelf(userId, userEmail, {
      shelf: 'all',
      includeReviewText: true,
      ...(options?.requestLoaders
        ? {requestLoaders: options.requestLoaders}
        : {}),
    }),
    ReadingTrackerService.getUnreadLibraryBooks(userId, userEmail, {
      limit: RECOMMENDATION_UNREAD_POOL_LIMIT,
      ...(options?.requestLoaders
        ? {requestLoaders: options.requestLoaders}
        : {}),
    }),
    UserService.getDismissedRecommendations(userId).catch(() => []),
  ]);

  const profile = buildReaderTasteProfile(shelfSummary, unreadBooks, {
    dismissedEntries,
  });

  const anchorFingerprint = computeRecommendationFingerprint(
    profile.positiveAnchors
      .slice(0, 12)
      .map(a => `${a.bookKey ?? a.title}:${a.rating ?? 0}`),
  );
  const cacheKey = buildRecommendationCacheKey({
    filter,
    mood,
    limit,
    includeAi,
    shelfCount: shelfSummary.items.length,
    unreadCount: unreadBooks.length,
    dismissedCount: dismissedEntries.length,
    anchorFingerprint,
  });

  if (refreshSeed === 0) {
    const cached = await getCachedRecommendationsForUser(userId, cacheKey);
    if (cached) {
      return cached;
    }
  }

  const shouldRunShelf =
    filter === 'all' ||
    filter === 'from_shelves' ||
    filter === 'series_and_authors';
  const shouldRunGraph =
    filter === 'all' ||
    filter === 'discover' ||
    filter === 'series_and_authors';
  const shouldRunAi = includeAi && (filter === 'all' || filter === 'discover');

  const computeShelfCandidates = async () => {
    if (!shouldRunShelf) {
      return [];
    }
    let embeddingsByBookKey: Map<string, number[]> | undefined;
    if (unreadBooks.length > 0 && profile.positiveAnchors.length > 0) {
      const embeddingTargets: Array<{libraryId: string; bookId: string}> = [];
      for (const anchor of profile.positiveAnchors.slice(
        0,
        MAX_ANCHOR_EMBEDDING_TARGETS,
      )) {
        if (anchor.bookKey) {
          const [libraryId, bookId] = anchor.bookKey.split('::');
          if (libraryId && bookId) {
            embeddingTargets.push({libraryId, bookId});
          }
        }
      }
      for (const unread of unreadBooks.slice(0, MAX_UNREAD_EMBEDDING_TARGETS)) {
        embeddingTargets.push({libraryId: unread.libraryId, bookId: unread.id});
      }
      if (embeddingTargets.length > 0) {
        embeddingsByBookKey = await fetchBookEmbeddingsMap(embeddingTargets);
      }
    }
    return scoreUnreadShelfCandidates(
      unreadBooks,
      shelfSummary.items,
      profile,
      refreshSeed,
      {mood, embeddingsByBookKey},
    );
  };

  // Run embedding fetch + shelf scoring IN PARALLEL with catalog graph and AI curator discovery
  const [rawShelfCandidates, rawGraphCandidates, aiCandidates] =
    await Promise.all([
      computeShelfCandidates(),
      shouldRunGraph
        ? discoverCatalogGraphCandidates(profile, refreshSeed, mood)
        : Promise.resolve([]),
      shouldRunAi
        ? discoverAiCuratorCandidates(profile, {limit: 6, refreshSeed, mood})
        : Promise.resolve([]),
    ]);

  let shelfCandidates = rawShelfCandidates;
  let graphCandidates = rawGraphCandidates;

  if (
    includeAi &&
    profile.positiveAnchors.length > 0 &&
    typeof rerankCandidatesWithDecisions === 'function'
  ) {
    const [rerankedShelf, rerankedGraph] = await Promise.all([
      shelfCandidates.length > 1
        ? rerankCandidatesWithDecisions(shelfCandidates, profile, {
            priority: 'INTERACTIVE',
            mood,
          })
        : Promise.resolve(shelfCandidates),
      graphCandidates.length > 1
        ? rerankCandidatesWithDecisions(graphCandidates, profile, {
            priority: 'INTERACTIVE',
            mood,
          })
        : Promise.resolve(graphCandidates),
    ]);
    shelfCandidates = rerankedShelf;
    graphCandidates = rerankedGraph;
  }

  const merged = mergeAndFilterRecommendations(
    aiCandidates,
    shelfCandidates,
    graphCandidates,
    filter,
    limit,
  );

  const output = getRecommendationsOutputSchema.parse({
    items: merged,
    tasteSummary: {
      topGenres: profile.topGenres,
      topAuthors: profile.topAuthors,
      activeSeries: profile.activeSeries.map(s => s.seriesName),
      recentMomentumTitles: profile.recentMomentumAnchors
        .slice(0, 5)
        .map(a => a.title),
      finishedCount: profile.finishedCount,
      unreadShelfCount: shelfCandidates.length,
    },
  });

  if (refreshSeed === 0) {
    await setCachedRecommendationsForUser(userId, cacheKey, output);
  }

  return output;
}

export const RecommendationService = {
  parseSeriesVolume,
  buildReaderTasteProfile,
  computeDismissedRecommendationKey,
  scoreUnreadShelfCandidates,
  discoverCatalogGraphCandidates,
  discoverAiCuratorCandidates,
  mergeAndFilterRecommendations,
  dismissRecommendationForUser,
  getRecommendationsForUser,
};
