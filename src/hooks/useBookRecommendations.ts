import {useState, useMemo, useCallback} from 'react';
import {toast} from 'sonner';
import {useAuth} from '../stores/authStore';
import {commitRecommendationDismissal} from '../lib/reading-status-cache';
import {trpc} from '../lib/trpc';
import {useAppPermissions} from './useAppPermissions';
import {useOnlineStatus} from './useOnlineStatus';
import type {
  BookRecommendationItem,
  GetRecommendationsOutput,
  RecommendationCategoryFilter,
  RecommendationMood,
} from '../schemas/recommendation';
import type {TrackedBookItem, UnreadLibraryBookItem} from '../types';

export interface UseBookRecommendationsOptions {
  enabled?: boolean;
  books?: TrackedBookItem[];
  unreadLibraryBooks?: UnreadLibraryBookItem[];
  limit?: number;
}

const EMPTY_TASTE_SUMMARY: GetRecommendationsOutput['tasteSummary'] = {
  topGenres: [],
  topAuthors: [],
  activeSeries: [],
  recentMomentumTitles: [],
  finishedCount: 0,
  unreadShelfCount: 0,
};

function normalizeClientKey(value?: string | null): string {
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

function buildLocalFallbackRecommendations(
  books: TrackedBookItem[],
  unreadLibraryBooks: UnreadLibraryBookItem[],
  refreshSeed: number,
  mood: RecommendationMood,
  dismissedTitleKeys: ReadonlySet<string>,
): BookRecommendationItem[] {
  const excludedIds = new Set<string>();
  const excludedTitles = new Set<string>();
  const topGenres = new Set<string>();
  const topAuthors = new Set<string>();
  const negativeAuthors = new Set<string>();

  for (const item of books) {
    if (
      item.readingStatus === 'reading' ||
      item.readingStatus === 'finished' ||
      item.readingStatus === 'abandoned'
    ) {
      excludedIds.add(`${item.libraryId}::${item.id}`);
      excludedTitles.add(normalizeClientKey(item.title));
    }
    const isLowRated =
      typeof item.userRating === 'number' && item.userRating <= 2;
    if (item.readingStatus === 'abandoned' || isLowRated) {
      if (item.author) {
        negativeAuthors.add(normalizeClientKey(item.author));
      }
      continue;
    }
    if (item.readingStatus === 'finished' || item.readingStatus === 'reading') {
      if (item.primaryGenre) {
        topGenres.add(item.primaryGenre.toLowerCase());
      }
      if ((item.userRating ?? 4) >= 4 && item.author) {
        topAuthors.add(normalizeClientKey(item.author));
      }
    }
  }

  const candidates: Array<{item: BookRecommendationItem; score: number}> = [];
  const seen = new Set<string>();

  for (let i = 0; i < unreadLibraryBooks.length; i++) {
    const unread = unreadLibraryBooks[i];
    const idKey = `${unread.libraryId}::${unread.id}`;
    const tKey = normalizeClientKey(unread.title);
    if (
      !tKey ||
      excludedIds.has(idKey) ||
      excludedTitles.has(tKey) ||
      dismissedTitleKeys.has(tKey) ||
      seen.has(tKey)
    ) {
      continue;
    }
    seen.add(tKey);

    const authorKey = normalizeClientKey(unread.author);
    const isNegativeAuthor = Boolean(
      authorKey && negativeAuthors.has(authorKey),
    );
    const isFavAuthor = Boolean(
      !isNegativeAuthor && authorKey && topAuthors.has(authorKey),
    );
    const isFavGenre = Boolean(
      unread.primaryGenre && topGenres.has(unread.primaryGenre.toLowerCase()),
    );

    let score = 10 + ((i + refreshSeed * 5) % 9);
    let matchTag = unread.libraryName
      ? `From Your Libraries · ${unread.libraryName}`
      : 'From Your Libraries';
    let reason =
      unread.synopsis && unread.synopsis.trim().length > 0
        ? unread.synopsis.trim().slice(0, 210)
        : `Waiting on the shelves of ${unread.libraryName || 'your library'}, ready for your next read.`;

    if (isNegativeAuthor) {
      score -= 40;
    } else if (mood === 'something_different') {
      if (unread.primaryGenre && !isFavGenre) {
        score += 24;
        if (!unread.synopsis) {
          reason = `A change of pace in ${unread.primaryGenre}, waiting unread in ${unread.libraryName || 'your library'}.`;
        }
      }
    } else if (isFavAuthor) {
      score += 35;
      matchTag = unread.libraryName
        ? `From Your Libraries · ${unread.libraryName}`
        : 'Favorite Author · Your Shelf';
      if (!unread.synopsis) {
        reason = `Another book by ${unread.author}, waiting unread in ${unread.libraryName || 'your library'}.`;
      }
    } else if (isFavGenre && unread.primaryGenre) {
      score += 20;
      if (!unread.synopsis) {
        reason = `Matches your interest in ${unread.primaryGenre}, waiting on the shelves of ${unread.libraryName || 'your library'}.`;
      }
    }

    if (unread.readingStatus === 'want_to_read' && !isNegativeAuthor) {
      score += 14;
    }

    if (
      mood === 'short_read' &&
      typeof unread.pageCount === 'number' &&
      unread.pageCount > 0
    ) {
      if (unread.pageCount <= 280) {
        score += 32;
      } else if (unread.pageCount > 450) {
        score -= 20;
      }
    }

    candidates.push({
      score,
      item: {
        id: `shelf:${unread.libraryId}:${unread.id}`,
        title: unread.title,
        author: unread.author || 'Unknown Author',
        isbn: unread.isbn,
        coverUrl: unread.coverUrl,
        publishedDate: unread.publishedDate,
        primaryGenre: unread.primaryGenre,
        subgenres: unread.subgenres,
        synopsis: unread.synopsis,
        series: unread.series,
        source: 'shelf',
        reason,
        matchTag,
        libraryId: unread.libraryId,
        libraryName: unread.libraryName,
        bookId: unread.id,
        readingStatus:
          unread.readingStatus === 'want_to_read' ? 'want_to_read' : 'unset',
      },
    });
  }

  return candidates
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(c => c.item);
}

export function useBookRecommendations(
  options?: UseBookRecommendationsOptions,
) {
  const {user, isOptimisticShell = false} = useAuth() ?? {};
  const {hasAiPlan} = useAppPermissions();
  const isOnline = useOnlineStatus();
  const utils = trpc.useUtils?.();
  const [activeFilter, setActiveFilter] =
    useState<RecommendationCategoryFilter>('all');
  const [activeMood, setActiveMood] = useState<RecommendationMood>('balanced');
  const [refreshSeed, setRefreshSeed] = useState(0);
  const [dismissedTitleKeys, setDismissedTitleKeys] = useState<Set<string>>(
    () => new Set(),
  );

  const isEnabled =
    (options?.enabled ?? true) &&
    Boolean(user && !isOptimisticShell) &&
    isOnline;
  const books = options?.books ?? [];
  const unreadLibraryBooks = options?.unreadLibraryBooks ?? [];
  const limit = options?.limit ?? 12;

  const queryResult = trpc.recommendations.list.useQuery(
    {
      filter: 'all',
      mood: activeMood,
      limit,
      includeAi: Boolean(hasAiPlan),
      refreshSeed,
    },
    {
      enabled: isEnabled && (books.length > 0 || unreadLibraryBooks.length > 0),
      staleTime: 1000 * 60 * 60 * 6, // 6 hours aligned with server recommendation cache TTL
      refetchOnWindowFocus: false,
    },
  );

  const dismissMutation = trpc.recommendations.dismiss.useMutation();

  const localFallbackItems = useMemo(
    () =>
      buildLocalFallbackRecommendations(
        books,
        unreadLibraryBooks,
        refreshSeed,
        activeMood,
        dismissedTitleKeys,
      ),
    [books, unreadLibraryBooks, refreshSeed, activeMood, dismissedTitleKeys],
  );

  const allItems = useMemo<BookRecommendationItem[]>(() => {
    const data = queryResult?.data;
    const rawItems =
      data && Array.isArray(data.items) && data.items.length > 0
        ? data.items
        : localFallbackItems;
    if (dismissedTitleKeys.size === 0) {
      return rawItems;
    }
    return rawItems.filter(
      item => !dismissedTitleKeys.has(normalizeClientKey(item.title)),
    );
  }, [queryResult?.data, localFallbackItems, dismissedTitleKeys]);

  const filteredItems = useMemo<BookRecommendationItem[]>(() => {
    if (activeFilter === 'all') {
      return allItems;
    }
    if (activeFilter === 'from_shelves') {
      return allItems.filter(item => item.source === 'shelf');
    }
    if (activeFilter === 'discover') {
      return allItems.filter(
        item => item.source === 'ai_curator' || item.source === 'catalog_graph',
      );
    }
    if (activeFilter === 'series_and_authors') {
      return allItems.filter(
        item =>
          item.source === 'catalog_graph' ||
          item.matchTag.startsWith('Next in ') ||
          item.matchTag.startsWith('Favorite Author'),
      );
    }
    return allItems;
  }, [allItems, activeFilter]);

  const tasteSummary = useMemo(() => {
    const data = queryResult?.data;
    return data?.tasteSummary ?? EMPTY_TASTE_SUMMARY;
  }, [queryResult?.data]);

  const refreshRecommendations = useCallback(() => {
    setRefreshSeed(prev => prev + 1);
  }, []);

  const dismissRecommendation = useCallback(
    async (item: BookRecommendationItem) => {
      const tKey = normalizeClientKey(item.title);
      if (tKey) {
        setDismissedTitleKeys(prev => {
          const next = new Set(prev);
          next.add(tKey);
          return next;
        });
      }
      commitRecommendationDismissal(utils, {
        title: item.title,
        bookId: item.bookId,
        libraryId: item.libraryId,
      });
      toast.success("Got it — we'll hide that suggestion.");

      if (!user || isOptimisticShell || !isOnline) {
        return;
      }

      try {
        await dismissMutation.mutateAsync({
          title: item.title,
          author: item.author,
          ...(item.isbn ? {isbn: item.isbn} : {}),
        });
      } catch {
        // Keep dismissed locally for this session if network hiccups
      }
    },
    [dismissMutation, isOnline, isOptimisticShell, user, utils],
  );

  const isRecommendationDismissed = useCallback(
    (title: string) => dismissedTitleKeys.has(normalizeClientKey(title)),
    [dismissedTitleKeys],
  );

  return {
    items: filteredItems,
    allItems,
    tasteSummary,
    activeFilter,
    setActiveFilter,
    activeMood,
    setActiveMood,
    isLoading: Boolean(queryResult?.isLoading) && allItems.length === 0,
    isRefreshing: Boolean(queryResult?.isFetching),
    error:
      queryResult?.error instanceof Error ? queryResult.error.message : null,
    refreshRecommendations,
    dismissRecommendation,
    isRecommendationDismissed,
  };
}
