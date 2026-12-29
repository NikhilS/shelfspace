import {useMemo, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {toast} from 'sonner';
import {toTitleCase} from '../../lib/utils';
import {
  useReadingShelf,
  type ShelfFilterTab,
} from '../../pages/reading-room/useReadingShelf';
import {
  CurrentlyReadingCard,
  normalizeToTrackedBookItem,
} from './CurrentlyReadingCard';
import {ReadStackCanvasCard} from '../../pages/reading-room/ReadStackCanvasCard';
import {sortFinishedBooksByRecency} from '../../lib/readingRecency';
import {GenreBreakdownCard} from './GenreBreakdownCard';
import {SuggestedNextReadsCard} from './SuggestedNextReadsCard';
import {ExplorePerspectivesStrip} from './ExplorePerspectivesStrip';
import {
  ReadingOnboardingStudio,
  ReadingOnboardingBanner,
} from './ReadingOnboardingStudio';
import {
  computeEligibleUnreadLibraryBooks,
  ReadingBentoWantToReadCard,
} from './ReadingBentoWantToReadCard';
import {usePickOfTheDay} from '../../hooks/usePickOfTheDay';
import {useBookRecommendations} from '../../hooks/useBookRecommendations';
import type {
  Book,
  TrackedBookItem,
  TrackedShelfStatus,
  UnreadLibraryBookItem,
} from '../../types';
import type {BookRecommendationItem} from '../../schemas/recommendation';

export interface ReadingBentoProps {
  mode?: 'personal-reading';
  books?: Array<Book | TrackedBookItem>;
  unreadLibraryBooks?: UnreadLibraryBookItem[];
  librariesCount?: number;
  primaryLibraryId?: string;
  onCreateLibrary?: () => void;
  onOpenTour?: () => void;
  isLoading?: boolean;
  onStatusChange?: (
    libraryId: string,
    bookId: string,
    newStatus: TrackedShelfStatus | 'unset',
  ) => Promise<void>;
  onTrackBook?: (
    defaultShelf: 'want_to_read' | 'reading' | 'finished' | 'abandoned',
  ) => void;
  onOpenShelf?: (tab: ShelfFilterTab, genre?: string | null) => void;
  showWantToReadStrip?: boolean;
  showExplorePerspectives?: boolean;
}

export function ReadingBento({
  books: externalBooks,
  unreadLibraryBooks: externalUnreadLibraryBooks,
  librariesCount = 0,
  primaryLibraryId,
  onCreateLibrary,
  onOpenTour,
  isLoading: externalIsLoading,
  onStatusChange: externalOnStatusChange,
  onTrackBook,
  onOpenShelf,
  showWantToReadStrip = true,
  showExplorePerspectives = true,
}: ReadingBentoProps) {
  const navigate = useNavigate();

  const shouldFetchShelf = externalBooks === undefined;
  const {
    allItems: fetchedItems,
    unreadLibraryBooks: fetchedUnreadLibraryBooks,
    isLoading: isShelfLoading,
    updateItemStatus: shelfUpdateStatus,
    trackBookItem,
  } = useReadingShelf({enabled: shouldFetchShelf});

  const isLoading = externalIsLoading ?? (shouldFetchShelf && isShelfLoading);
  const handleStatusChange = externalOnStatusChange ?? shelfUpdateStatus;

  const scopedItems = useMemo<TrackedBookItem[]>(() => {
    const sourceList = externalBooks ?? fetchedItems;
    const normalized: TrackedBookItem[] = [];

    for (const item of sourceList) {
      const tracked = normalizeToTrackedBookItem(item);
      if (tracked) {
        normalized.push(tracked);
      }
    }

    return normalized;
  }, [externalBooks, fetchedItems]);

  const readingBooks = useMemo(
    () => scopedItems.filter(item => item.readingStatus === 'reading'),
    [scopedItems],
  );
  const finishedBooks = useMemo(
    () =>
      sortFinishedBooksByRecency(
        scopedItems.filter(item => item.readingStatus === 'finished'),
      ),
    [scopedItems],
  );
  const wantToReadBooks = useMemo(
    () => scopedItems.filter(item => item.readingStatus === 'want_to_read'),
    [scopedItems],
  );

  const readAndCurrentlyReadingBooks = useMemo(
    () => [...finishedBooks, ...readingBooks],
    [finishedBooks, readingBooks],
  );

  const readingHistorySeed = useMemo(() => {
    return readAndCurrentlyReadingBooks.length > 0
      ? readAndCurrentlyReadingBooks
      : scopedItems;
  }, [readAndCurrentlyReadingBooks, scopedItems]);

  const eligibleUnreadLibraryBooks = useMemo<UnreadLibraryBookItem[]>(
    () =>
      computeEligibleUnreadLibraryBooks({
        scopedItems,
        rawUnreadLibraryBooks:
          externalUnreadLibraryBooks ?? fetchedUnreadLibraryBooks ?? [],
        sourceList: externalBooks ?? fetchedItems,
      }),
    [
      scopedItems,
      externalUnreadLibraryBooks,
      fetchedUnreadLibraryBooks,
      externalBooks,
      fetchedItems,
    ],
  );

  const {
    items: hybridRecommendations,
    allItems: allHybridRecommendations,
    activeFilter: recommendationFilter,
    setActiveFilter: setRecommendationFilter,
    activeMood: recommendationMood,
    setActiveMood: setRecommendationMood,
    isLoading: isLoadingRecommendations,
    isRefreshing: isRefreshingRecommendations,
    refreshRecommendations,
    dismissRecommendation,
    isRecommendationDismissed,
  } = useBookRecommendations({
    enabled: true,
    books: scopedItems,
    unreadLibraryBooks: eligibleUnreadLibraryBooks,
  });

  const shouldEnableFallbackPick =
    scopedItems.length > 0 &&
    !isLoadingRecommendations &&
    allHybridRecommendations.length === 0;

  const fallbackPicker = usePickOfTheDay(
    readingHistorySeed,
    shouldEnableFallbackPick,
    'personal-reading-room',
  );

  const [internalSavedTitles, setInternalSavedTitles] = useState<Set<string>>(
    new Set(),
  );

  const mergedRecommendations = useMemo<BookRecommendationItem[]>(() => {
    const base = [...hybridRecommendations];
    const activePick = fallbackPicker.pickOfTheDay;
    if (
      activePick &&
      recommendationMood === 'balanced' &&
      !isRecommendationDismissed(activePick.title) &&
      (recommendationFilter === 'all' || recommendationFilter === 'discover')
    ) {
      const pickKey = activePick.title.toLowerCase().trim();
      const alreadyPresent = base.some(
        item => item.title.toLowerCase().trim() === pickKey,
      );
      if (!alreadyPresent) {
        const fallbackItem: BookRecommendationItem = {
          id: `pick:${pickKey}`,
          title: activePick.title,
          author: activePick.author,
          coverUrl: activePick.coverUrl,
          source: 'ai_curator',
          reason: activePick.reason,
          matchTag: 'Curated for Your Taste',
        };
        if (base.length === 0) {
          base.push(fallbackItem);
        } else {
          base.splice(Math.min(1, base.length), 0, fallbackItem);
        }
      }
    }
    return base;
  }, [
    hybridRecommendations,
    fallbackPicker.pickOfTheDay,
    recommendationFilter,
    recommendationMood,
    isRecommendationDismissed,
  ]);

  const trackedTitleKeys = useMemo(() => {
    const keys = new Set<string>(internalSavedTitles);
    for (const item of scopedItems) {
      keys.add(
        `${item.title.toLowerCase().trim()}::${item.author.toLowerCase().trim()}`,
      );
    }
    return keys;
  }, [scopedItems, internalSavedTitles]);

  const handleAddRecommendationToWantToRead = async (
    item: BookRecommendationItem,
  ) => {
    try {
      await trackBookItem({
        source: 'external',
        status: 'want_to_read',
        bookData: {
          title: item.title,
          author: item.author,
          isbn: item.isbn,
          coverUrl: item.coverUrl,
          publishedDate: item.publishedDate,
          primaryGenre: item.primaryGenre,
          subgenres: item.subgenres,
          synopsis: item.synopsis || item.reason,
          series: item.series,
        },
      });
      const key = `${item.title.toLowerCase().trim()}::${item.author.toLowerCase().trim()}`;
      setInternalSavedTitles(prev => new Set(prev).add(key));
      toast.success(`Added "${toTitleCase(item.title)}" to Want to Read`);
    } catch {
      toast.error('Failed to add recommendation to Want to Read');
    }
  };

  const handleTrackBookTrigger = (
    defaultShelf:
      'want_to_read' | 'reading' | 'finished' | 'abandoned' = 'want_to_read',
  ) => {
    if (onTrackBook) {
      onTrackBook(defaultShelf);
    } else {
      void navigate(`/reading/add?status=${encodeURIComponent(defaultShelf)}`);
    }
  };

  const handleOpenShelfTrigger = (
    tab: ShelfFilterTab,
    genre: string | null = null,
  ) => {
    if (onOpenShelf) {
      onOpenShelf(tab, genre);
    }
  };

  if (isLoading) {
    return (
      <div
        className="grid grid-cols-1 md:grid-cols-12 gap-5 sm:gap-6"
        data-testid="reading-bento-skeleton"
      >
        <div className="md:col-span-7 h-72 rounded-xl bg-surface-container/70 border border-outline-variant/40 animate-pulse" />
        <div className="md:col-span-5 h-72 rounded-xl bg-surface-container/70 border border-outline-variant/40 animate-pulse" />
        <div className="md:col-span-5 h-56 rounded-xl bg-surface-container/70 border border-outline-variant/40 animate-pulse" />
        <div className="md:col-span-7 h-56 rounded-xl bg-surface-container/70 border border-outline-variant/40 animate-pulse" />
      </div>
    );
  }

  if (scopedItems.length === 0) {
    return (
      <div className="space-y-8" data-testid="reading-bento-personal-reading">
        <ReadingOnboardingStudio
          unreadLibraryBooks={eligibleUnreadLibraryBooks}
          librariesCount={librariesCount}
          primaryLibraryId={primaryLibraryId}
          onTrackBook={handleTrackBookTrigger}
          onCreateLibrary={onCreateLibrary}
          onOpenTour={onOpenTour}
          onStatusChange={handleStatusChange}
        />
      </div>
    );
  }

  const nightstandCandidates =
    wantToReadBooks.length > 0 ? wantToReadBooks : eligibleUnreadLibraryBooks;

  return (
    <div className="space-y-8" data-testid="reading-bento-personal-reading">
      <div className="space-y-6">
        {(scopedItems.length < 3 || finishedBooks.length === 0) && (
          <ReadingOnboardingBanner
            totalTrackedCount={scopedItems.length}
            readingCount={readingBooks.length}
            finishedCount={finishedBooks.length}
            unreadLibraryCount={eligibleUnreadLibraryBooks.length}
            primaryLibraryId={
              eligibleUnreadLibraryBooks[0]?.libraryId ?? primaryLibraryId
            }
            onTrackBook={handleTrackBookTrigger}
          />
        )}

        {/* Row 1: Active Reading Spotlight (7 cols) + Bedside Read Stack Canvas (5 cols) */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5 sm:gap-6 items-stretch">
          <div className="md:col-span-7">
            <CurrentlyReadingCard
              readingBooks={readingBooks}
              upNextCandidates={nightstandCandidates}
              showLibraryProvenance={true}
              onStatusChange={handleStatusChange}
              onTrackBook={() => handleTrackBookTrigger('reading')}
              onOpenReadingLists={tab => handleOpenShelfTrigger(tab)}
            />
          </div>
          <div className="md:col-span-5">
            <ReadStackCanvasCard
              finishedBooks={finishedBooks}
              onOpenAllRead={() => handleOpenShelfTrigger('finished')}
              onTrackBook={() => handleTrackBookTrigger('finished')}
            />
          </div>
        </div>

        {/* Row 2: Compact Suggested Next Reads Hybrid Carousel */}
        <SuggestedNextReadsCard
          recommendations={mergedRecommendations}
          allRecommendations={allHybridRecommendations}
          activeFilter={recommendationFilter}
          onFilterChange={setRecommendationFilter}
          activeMood={recommendationMood}
          onMoodChange={setRecommendationMood}
          isLoading={isLoadingRecommendations && !fallbackPicker.pickOfTheDay}
          isRefreshing={
            isRefreshingRecommendations || fallbackPicker.isGeneratingPick
          }
          onRefresh={refreshRecommendations}
          onDismissRecommendation={dismissRecommendation}
          onAddExternalToWantToRead={handleAddRecommendationToWantToRead}
          onUpdateShelfBookStatus={(libId, bId, nextStatus) =>
            handleStatusChange(libId, bId, nextStatus)
          }
          onTrackBook={() => handleTrackBookTrigger('finished')}
          trackedTitleKeys={trackedTitleKeys}
        />

        {/* Row 3: Books Read by Genre (5 cols) + Up Next · Want to Read (7 cols) */}
        {(finishedBooks.length > 0 || wantToReadBooks.length > 0) && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 sm:gap-6 items-stretch">
            <div
              className={
                showWantToReadStrip ? 'md:col-span-5' : 'md:col-span-12'
              }
            >
              <GenreBreakdownCard
                books={finishedBooks}
                eyebrow="Books Read by Genre"
                headerRight={`${finishedBooks.length} ${finishedBooks.length === 1 ? 'book' : 'books'} read`}
                emptyMessage="Finish your first book to see the genres you gravitate toward."
                onSelectGenre={genre =>
                  handleOpenShelfTrigger('finished', genre)
                }
              />
            </div>
            {showWantToReadStrip && (
              <div className="md:col-span-7 flex">
                <ReadingBentoWantToReadCard
                  wantToReadBooks={wantToReadBooks}
                  compactRow={true}
                  onTrackBook={handleTrackBookTrigger}
                  onOpenShelf={handleOpenShelfTrigger}
                  onStatusChange={handleStatusChange}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Row 4: Shared Exploratory Perspectives Strip */}
      {showExplorePerspectives && (
        <ExplorePerspectivesStrip
          books={readingHistorySeed}
          basePath="/reading"
          heading="Explore Your Reading"
          subtitle="Immersive perspectives across history, geography, and theme for the books you read"
          ariaLabel="Explore Reading Visualizers"
        />
      )}
    </div>
  );
}
