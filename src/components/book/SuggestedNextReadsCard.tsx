import {useState, useRef, useMemo, useLayoutEffect} from 'react';
import {useNavigate} from 'react-router-dom';
import {
  Sparkles,
  RefreshCw,
  Plus,
  Check,
  Loader2,
  ChevronLeft,
  ChevronRight,
  BookOpen,
  Play,
  Library as LibraryIcon,
  ThumbsDown,
} from 'lucide-react';
import {toTitleCase} from '../../lib/utils';
import {Button} from '../ui/button';
import {SegmentedControl} from '../ui/segmented-control';
import {ArchivalCoverImage} from './ArchivalCoverImage';
import {SharedCoverFrame} from './SharedCoverFrame';
import {ExLibrisStampIllustration} from '../ui/empty-state-illustrations';
import {BookSwipeDeck, type BookSwipeDeckHandle} from './BookSwipeDeck';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {navigateWithCoverTransition} from '../../lib/bookCoverTransition';
import {getTabPanelAriaProps} from '../../lib/tablistA11y';
import {useCoverTransitionStore} from '../../stores/coverTransitionStore';
import type {
  BookRecommendationItem,
  RecommendationCategoryFilter,
  RecommendationMood,
} from '../../schemas/recommendation';
import type {TrackedShelfStatus} from '../../types';

export interface SuggestedNextReadsCardProps {
  recommendations: BookRecommendationItem[];
  allRecommendations?: BookRecommendationItem[];
  activeFilter: RecommendationCategoryFilter;
  onFilterChange: (filter: RecommendationCategoryFilter) => void;
  activeMood?: RecommendationMood;
  onMoodChange?: (mood: RecommendationMood) => void;
  isLoading?: boolean;
  isRefreshing?: boolean;
  onRefresh: () => void;
  onDismissRecommendation?: (
    item: BookRecommendationItem,
  ) => Promise<void> | void;
  onAddExternalToWantToRead?: (
    item: BookRecommendationItem,
  ) => Promise<void> | void;
  onUpdateShelfBookStatus?: (
    libraryId: string,
    bookId: string,
    status: TrackedShelfStatus,
  ) => Promise<void> | void;
  onTrackBook?: () => void;
  trackedTitleKeys?: Set<string>;
  className?: string;
}

const FILTER_TABS: ReadonlyArray<{
  id: RecommendationCategoryFilter;
  label: string;
  shortLabel: string;
}> = [
  {id: 'all', label: 'All Suggestions', shortLabel: 'All'},
  {id: 'discover', label: 'New Discoveries', shortLabel: 'Discoveries'},
  {id: 'from_shelves', label: 'On Your Shelves', shortLabel: 'Shelves'},
  {id: 'series_and_authors', label: 'Series & Authors', shortLabel: 'Series'},
];

const MOOD_OPTIONS: ReadonlyArray<{
  id: RecommendationMood;
  label: string;
}> = [
  {id: 'balanced', label: 'Balanced'},
  {id: 'recent_streak', label: 'Recent Streak'},
  {id: 'short_read', label: 'Short Read'},
  {id: 'something_different', label: 'Something New'},
];

function getSourceBadgeLabel(item: BookRecommendationItem): string {
  if (item.source === 'ai_curator') {
    return 'Curated Discovery';
  }
  if (item.source === 'catalog_graph') {
    return item.matchTag.startsWith('Next in ')
      ? 'Series Continuation'
      : 'Author Backlist';
  }
  return 'In Your Library';
}

export function SuggestedNextReadsCard({
  recommendations,
  allRecommendations,
  activeFilter,
  onFilterChange,
  activeMood = 'balanced',
  onMoodChange,
  isLoading = false,
  isRefreshing = false,
  onRefresh,
  onDismissRecommendation,
  onAddExternalToWantToRead,
  onUpdateShelfBookStatus,
  onTrackBook,
  trackedTitleKeys,
  className = '',
}: SuggestedNextReadsCardProps) {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();
  const deckRef = useRef<BookSwipeDeckHandle | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [savingItemIds, setSavingItemIds] = useState<Set<string>>(new Set());
  const [savedWantToReadIds, setSavedWantToReadIds] = useState<Set<string>>(
    new Set(),
  );
  const [startedReadingIds, setStartedReadingIds] = useState<Set<string>>(
    new Set(),
  );

  const returnMatchedIndex = useCoverTransitionStore(state => {
    const active = state.activeTransition;
    if (
      !active ||
      active.phase !== 'to-shelf' ||
      active.originSurface !== 'suggested-reads'
    ) {
      return -1;
    }
    return recommendations.findIndex(
      item =>
        item.libraryId === active.libraryId && item.bookId === active.bookId,
    );
  });

  useLayoutEffect(() => {
    if (returnMatchedIndex >= 0 && returnMatchedIndex !== selectedIndex) {
      setSelectedIndex(returnMatchedIndex);
      setPreviewIndex(null);
    }
  }, [returnMatchedIndex, selectedIndex]);

  const effectiveSelectedIndex =
    returnMatchedIndex >= 0 ? returnMatchedIndex : selectedIndex;
  const safeIndex =
    effectiveSelectedIndex < recommendations.length
      ? effectiveSelectedIndex
      : 0;
  const displayedIndex =
    previewIndex !== null && previewIndex < recommendations.length
      ? previewIndex
      : safeIndex;
  const activeItem = recommendations[safeIndex] || null;

  const itemIds = useMemo(
    () => recommendations.map(item => item.id),
    [recommendations],
  );

  const totalCount = (allRecommendations ?? recommendations).length;

  const isItemAlreadyWantToRead = (item: BookRecommendationItem): boolean => {
    if (
      savedWantToReadIds.has(item.id) ||
      item.readingStatus === 'want_to_read'
    ) {
      return true;
    }
    const key = `${item.title.toLowerCase().trim()}::${item.author.toLowerCase().trim()}`;
    return Boolean(trackedTitleKeys?.has(key));
  };

  const handleFilterSelect = (filter: RecommendationCategoryFilter) => {
    setSelectedIndex(0);
    setPreviewIndex(null);
    onFilterChange(filter);
  };

  const handleMoodSelect = (mood: RecommendationMood) => {
    if (!onMoodChange || mood === activeMood) {
      return;
    }
    setSelectedIndex(0);
    setPreviewIndex(null);
    onMoodChange(mood);
  };

  const handleDismissItem = (item: BookRecommendationItem) => {
    if (!onDismissRecommendation) {
      return;
    }
    setPreviewIndex(null);
    setSelectedIndex(prev => {
      const nextLen = Math.max(0, recommendations.length - 1);
      return nextLen === 0 ? 0 : Math.min(prev, nextLen - 1);
    });
    void onDismissRecommendation(item);
  };

  const handleSaveWantToRead = async (item: BookRecommendationItem) => {
    if (savingItemIds.has(item.id) || isItemAlreadyWantToRead(item)) {
      return;
    }
    setSavingItemIds(prev => new Set(prev).add(item.id));
    try {
      if (
        item.source === 'shelf' &&
        item.libraryId &&
        item.bookId &&
        onUpdateShelfBookStatus
      ) {
        await onUpdateShelfBookStatus(
          item.libraryId,
          item.bookId,
          'want_to_read',
        );
      } else if (onAddExternalToWantToRead) {
        await onAddExternalToWantToRead(item);
      }
      setSavedWantToReadIds(prev => new Set(prev).add(item.id));
    } finally {
      setSavingItemIds(prev => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  };

  const handleStartReadingShelfBook = async (item: BookRecommendationItem) => {
    if (
      !item.libraryId ||
      !item.bookId ||
      !onUpdateShelfBookStatus ||
      savingItemIds.has(item.id) ||
      startedReadingIds.has(item.id)
    ) {
      return;
    }
    setSavingItemIds(prev => new Set(prev).add(item.id));
    try {
      await onUpdateShelfBookStatus(item.libraryId, item.bookId, 'reading');
      setStartedReadingIds(prev => new Set(prev).add(item.id));
    } finally {
      setSavingItemIds(prev => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  };

  const openLibraryBook = (item: BookRecommendationItem) => {
    if (!item.libraryId || !item.bookId) {
      return;
    }
    navigateWithCoverTransition({
      navigate,
      libraryId: item.libraryId,
      bookId: item.bookId,
      originSurface: 'suggested-reads',
      fromRouteKey: '/',
      coverPreview: {
        title: item.title,
        author: item.author,
        coverUrl: item.coverUrl,
        publishedDate: item.publishedDate,
        primaryGenre: item.primaryGenre,
        subgenres: item.subgenres,
        series: item.series,
        synopsis: item.synopsis || item.reason,
        readingStatus: item.readingStatus,
        isbn: item.isbn,
      },
    });
  };

  const renderRecommendationSlide = (
    item: BookRecommendationItem,
    isSlideActive = true,
  ) => {
    const isShelfBook =
      item.source === 'shelf' && Boolean(item.libraryId && item.bookId);
    const isSaving = savingItemIds.has(item.id);
    const isSavedTbr = isItemAlreadyWantToRead(item);
    const isStartedReading = startedReadingIds.has(item.id);
    const metadataLine = [getSourceBadgeLabel(item), item.primaryGenre]
      .filter(Boolean)
      .join(' · ');
    const authorByline = [
      toTitleCase(item.author),
      item.series,
      item.libraryName ? toTitleCase(item.libraryName) : null,
    ]
      .filter(Boolean)
      .join(' · ');

    return (
      <article className="rounded-2xl bg-surface-container-low/55 border border-outline-variant/50 p-3.5 sm:p-5">
        <div className="grid grid-cols-[88px_minmax(0,1fr)] sm:grid-cols-[112px_minmax(0,1fr)] gap-x-3.5 sm:gap-x-5 gap-y-3 items-start">
          {/* Book Cover Plinth + Ambient Cover Aura */}
          <div className="relative sm:row-span-2">
            {item.coverUrl && (
              <img
                src={item.coverUrl}
                alt=""
                aria-hidden="true"
                className="pointer-events-none select-none absolute -inset-1.5 w-[calc(100%+0.75rem)] h-[calc(100%+0.75rem)] object-cover blur-xl opacity-22 dark:opacity-20 scale-105 rounded-2xl"
              />
            )}
            <SharedCoverFrame
              surface="suggested-reads"
              libraryId={
                isShelfBook && isSlideActive ? item.libraryId : undefined
              }
              bookId={isShelfBook && isSlideActive ? item.bookId : undefined}
              onClick={isShelfBook ? () => openLibraryBook(item) : undefined}
              className={`w-[88px] sm:w-28 aspect-[2/3] shrink-0 rounded-lg book-cover-shadow border border-outline-variant/60 overflow-hidden relative bg-surface ${
                isShelfBook ? 'cursor-pointer group' : ''
              }`}
            >
              <ArchivalCoverImage
                src={item.coverUrl}
                alt={item.title}
                author={item.author}
                variant="compact"
                draggable={false}
                showSpineHighlight={true}
                className="w-full h-full"
                imgClassName="group-hover:scale-[1.03] transition-transform duration-300 select-none"
              />
            </SharedCoverFrame>
          </div>

          {/* Primary Book Identity Header */}
          <div className="col-start-2 min-w-0 text-left">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center max-w-full px-2 py-0.5 rounded-md bg-tertiary/10 text-tertiary border border-tertiary/25 text-[11px] font-sans font-semibold">
                <span className="truncate">{item.matchTag}</span>
              </span>
            </div>

            {metadataLine && (
              <p className="font-sans text-[11px] font-medium text-on-surface-variant mt-1.5 truncate">
                {metadataLine}
              </p>
            )}

            <h3
              onClick={isShelfBook ? () => openLibraryBook(item) : undefined}
              className={`font-display text-base sm:text-xl font-bold tracking-tight text-on-surface leading-snug line-clamp-2 mt-1 ${
                isShelfBook
                  ? 'hover:text-primary hover:underline cursor-pointer transition-colors'
                  : ''
              }`}
            >
              {toTitleCase(item.title)}
            </h3>

            <p className="font-sans text-xs sm:text-sm text-on-surface-variant mt-0.5 line-clamp-1">
              {authorByline}
            </p>
          </div>

          {/* Curator Pull-Quote & Tactile Action Row */}
          <div className="col-span-2 sm:col-span-1 sm:col-start-2 min-w-0 text-left pt-0.5 sm:pt-0">
            <blockquote className="pl-3 border-l-2 border-tertiary/45">
              <p className="font-sans text-xs sm:text-sm text-on-surface leading-relaxed line-clamp-3 sm:line-clamp-2 text-pretty">
                &ldquo;{item.reason}&rdquo;
              </p>
            </blockquote>

            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              {isShelfBook && onUpdateShelfBookStatus && (
                <Button
                  type="button"
                  size="sm"
                  disabled={isSaving || isStartedReading}
                  title={
                    !isOnline
                      ? 'Saves locally and syncs when online'
                      : undefined
                  }
                  onClick={() => void handleStartReadingShelfBook(item)}
                  className="h-8 px-3.5 rounded-lg font-sans text-xs font-semibold gap-1.5 disabled:opacity-50"
                >
                  {isStartedReading ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Reading Now</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3 fill-current" />
                      <span>Start Reading</span>
                    </>
                  )}
                </Button>
              )}

              <Button
                type="button"
                size="sm"
                variant={isSavedTbr || isShelfBook ? 'outline' : 'default'}
                disabled={(!isOnline && !isShelfBook) || isSaving || isSavedTbr}
                title={
                  !isOnline
                    ? isShelfBook
                      ? 'Saves locally and syncs when online'
                      : 'Unavailable while offline'
                    : undefined
                }
                onClick={() => void handleSaveWantToRead(item)}
                className="h-8 px-3.5 rounded-lg font-sans text-xs font-semibold gap-1.5 disabled:opacity-50"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : isSavedTbr ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-primary" />
                    <span>On Want-to-Read Shelf</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-3.5 h-3.5" />
                    <span>Want to Read</span>
                  </>
                )}
              </Button>

              {isShelfBook && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => openLibraryBook(item)}
                  className="h-8 px-3 rounded-lg font-sans text-xs font-semibold text-on-surface-variant hover:text-primary gap-1.5"
                >
                  <LibraryIcon className="w-3.5 h-3.5" />
                  <span>View in Library</span>
                </Button>
              )}

              {onDismissRecommendation && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!isOnline || isSaving}
                  title={
                    !isOnline
                      ? 'Unavailable while offline'
                      : 'Hide this suggestion and tune future picks'
                  }
                  aria-label={`Not for me — dismiss ${item.title}`}
                  data-testid="dismiss-recommendation-btn"
                  onClick={() => handleDismissItem(item)}
                  className="h-8 px-2.5 rounded-lg font-sans text-xs font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container gap-1.5 disabled:opacity-45"
                >
                  <ThumbsDown className="w-3.5 h-3.5" />
                  <span>Not for me</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div
      data-testid="suggested-next-reads-card"
      className={`bento-card bg-surface p-4 sm:p-6 relative overflow-hidden flex flex-col justify-between gap-3.5 ${className}`}
    >
      {/* Top Controls Well: Eyebrow + Pinned Refresh Action + Balanced Category Nav + Moods */}
      <div className="flex flex-col gap-3">
        {/* Row 1: Eyebrow & Count on Left, Refresh Button Pinned Cleanly Top-Right */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="metadata-eyebrow flex items-center gap-1.5 truncate">
              <Sparkles
                className="w-3.5 h-3.5 text-tertiary shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">Suggested Next Reads</span>
            </span>
            {totalCount > 0 && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-surface-container border border-outline-variant/55 font-mono tabular-nums text-[11px] font-semibold text-on-surface-variant shrink-0">
                {recommendations.length}
              </span>
            )}
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!isOnline || isRefreshing}
            onClick={onRefresh}
            title={
              !isOnline
                ? 'Unavailable while offline'
                : 'Refresh book suggestions'
            }
            aria-label="Refresh book suggestions"
            className="h-8 px-2.5 rounded-lg border border-outline-variant/60 bg-surface-container-low/75 hover:bg-surface-container text-xs font-sans font-medium text-on-surface-variant hover:text-on-surface gap-1.5 shrink-0 disabled:opacity-40"
          >
            <RefreshCw
              size={14}
              strokeWidth={1.75}
              className={isRefreshing ? 'animate-spin' : ''}
            />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        </div>

        {/* Row 2: Balanced Single-Row Category Switcher + Optional Desktop-Inline / Mobile-Row Moods */}
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2.5">
          <SegmentedControl<RecommendationCategoryFilter>
            ariaLabel="Filter book suggestions"
            tabPrefix="suggestions-filter"
            layoutId="suggestions-filter-pill"
            value={activeFilter}
            onChange={handleFilterSelect}
            className="w-full sm:w-auto"
            itemClassName="flex-1 sm:flex-initial px-2.5 sm:px-3.5 py-1.5 min-h-[34px] [@media(pointer:coarse)]:min-h-[36px] text-xs"
            options={FILTER_TABS.map(tab => ({
              value: tab.id,
              label: (
                <>
                  <span className="sr-only sm:not-sr-only">{tab.label}</span>
                  <span aria-hidden="true" className="sm:hidden">
                    {tab.shortLabel}
                  </span>
                </>
              ),
            }))}
          />

          {onMoodChange && (
            <div
              data-testid="suggestions-mood-bar"
              className="flex items-center gap-2 overflow-x-auto hide-scrollbar py-0.5"
              role="group"
              aria-label="Choose reading mood"
            >
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-on-surface-variant shrink-0">
                Mood
              </span>
              <div className="flex items-center gap-1.5 pr-1">
                {MOOD_OPTIONS.map(option => {
                  const isSelected = activeMood === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={isSelected}
                      disabled={!isOnline && option.id !== activeMood}
                      onClick={() => handleMoodSelect(option.id)}
                      className={`px-2.5 py-1 min-h-[28px] [@media(pointer:coarse)]:min-h-[32px] rounded-full text-[11px] font-sans whitespace-nowrap transition-colors border cursor-pointer disabled:opacity-45 ${
                        isSelected
                          ? 'bg-tertiary/12 text-tertiary font-semibold border-tertiary/35 shadow-2xs'
                          : 'bg-surface-container-low/75 text-on-surface-variant hover:text-on-surface hover:bg-surface-container border-outline-variant/50'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Body */}
      <div {...getTabPanelAriaProps('suggestions-filter', activeFilter)}>
        {isLoading ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Curating next reads from your reading history and shelves"
            data-testid="suggested-next-reads-loading-slide"
            className="rounded-2xl bg-surface-container-low/55 border border-outline-variant/50 p-3.5 sm:p-5"
          >
            <div className="grid grid-cols-[88px_minmax(0,1fr)] sm:grid-cols-[112px_minmax(0,1fr)] gap-x-3.5 sm:gap-x-5 gap-y-3 items-start">
              <div className="w-[88px] sm:w-28 aspect-[2/3] rounded-lg archival-skeleton border border-outline-variant/45 sm:row-span-2" />
              <div className="col-start-2 space-y-2 pt-0.5">
                <div className="h-5 w-36 archival-skeleton rounded-md" />
                <div className="h-6 sm:h-7 w-3/4 archival-skeleton rounded" />
                <div className="h-3.5 w-2/5 archival-skeleton rounded opacity-75" />
              </div>
              <div className="col-span-2 sm:col-span-1 sm:col-start-2 space-y-3">
                <div className="border-l-2 border-tertiary/30 pl-3 space-y-2 py-0.5">
                  <div className="h-3.5 w-11/12 archival-skeleton rounded opacity-75" />
                  <div className="h-3.5 w-4/5 archival-skeleton rounded opacity-65" />
                </div>
                <div className="flex items-center gap-2 pt-0.5">
                  <div className="h-9 w-36 archival-skeleton rounded-xl" />
                  <div className="h-9 w-24 archival-skeleton rounded-xl opacity-70" />
                </div>
              </div>
            </div>
          </div>
        ) : !activeItem ? (
          <div className="w-full rounded-2xl bg-surface-container-low/45 border border-outline-variant/45 flex flex-col items-center justify-center gap-2 py-7 px-4 text-center">
            <ExLibrisStampIllustration className="w-14 h-12 mb-0.5" />
            <p className="font-display text-base sm:text-lg font-semibold text-on-surface">
              {activeFilter === 'from_shelves'
                ? 'No Unread Books Waiting on Your Shelves'
                : activeFilter === 'series_and_authors'
                  ? 'No Unfinished Series or Author Backlists Found Yet'
                  : 'Ready to Curate Your Next Read'}
            </p>
            <p className="font-sans text-xs text-on-surface-variant max-w-md leading-relaxed">
              {activeFilter !== 'all' && totalCount > 0
                ? 'Switch back to All Suggestions to browse every curated recommendation.'
                : 'Track a few books you have read or enjoyed, and we will weave together new discoveries, series continuations, and unread gems from your shelves.'}
            </p>
            <div className="mt-2 flex items-center gap-2">
              {activeFilter !== 'all' && totalCount > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleFilterSelect('all')}
                  className="h-8 px-3.5 rounded-lg text-xs font-semibold"
                >
                  Show All Suggestions ({totalCount})
                </Button>
              ) : (
                onTrackBook && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!isOnline}
                    onClick={onTrackBook}
                    className="h-8 px-3.5 rounded-lg text-xs font-semibold gap-1.5"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Track Books You&apos;ve Read</span>
                  </Button>
                )
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {recommendations.length > 1 ? (
              <>
                <BookSwipeDeck
                  ref={deckRef}
                  bookIds={itemIds}
                  activeIndex={safeIndex}
                  autoHeight
                  enablePointerDrag
                  onIndexPreview={nextIdx => setPreviewIndex(nextIdx)}
                  onIndexCommit={committedIdx => {
                    setPreviewIndex(null);
                    setSelectedIndex(committedIdx);
                  }}
                  renderSlide={({index, isActive}) => {
                    const slideItem = recommendations[index] || activeItem;
                    return renderRecommendationSlide(slideItem, isActive);
                  }}
                />

                {/* Balanced Non-Wrapping Editorial Folio Footer */}
                <div className="flex items-center justify-between gap-3 pt-1">
                  <div
                    className="min-w-0 flex-1 flex items-center gap-0.5 sm:gap-1 overflow-x-auto hide-scrollbar"
                    role="group"
                    aria-label="Select recommendation slide"
                  >
                    {recommendations.map((rec, idx) => {
                      const isActive = idx === displayedIndex;
                      return (
                        <button
                          key={rec.id}
                          type="button"
                          aria-label={`Recommendation ${idx + 1} of ${recommendations.length}: ${toTitleCase(rec.title)}`}
                          aria-current={isActive ? 'true' : undefined}
                          onClick={() => {
                            setPreviewIndex(null);
                            setSelectedIndex(idx);
                          }}
                          className="py-2 px-0.5 shrink-0 flex items-center justify-center cursor-pointer"
                        >
                          <span
                            className={`block h-1.5 rounded-full transition-all ${
                              isActive
                                ? 'w-4 sm:w-5 bg-tertiary'
                                : 'w-1.5 bg-outline-variant hover:bg-on-surface-variant/65'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>

                  <div
                    data-testid="suggestions-stepper"
                    className="shrink-0 inline-flex items-center gap-0.5 rounded-xl border border-outline-variant/65 bg-surface-container-low/85 px-1 py-0.5 shadow-2xs"
                  >
                    <button
                      type="button"
                      data-testid="suggestions-prev"
                      aria-label="Previous book suggestion"
                      disabled={displayedIndex <= 0}
                      onClick={() => deckRef.current?.slidePrev()}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span
                      data-testid="suggestions-step-indicator"
                      className="whitespace-nowrap shrink-0 min-w-[3.25rem] text-center font-mono text-xs font-semibold text-on-surface tabular-nums px-1.5 select-none"
                    >
                      {displayedIndex + 1} / {recommendations.length}
                    </span>
                    <button
                      type="button"
                      data-testid="suggestions-next"
                      aria-label="Next book suggestion"
                      disabled={displayedIndex >= recommendations.length - 1}
                      onClick={() => deckRef.current?.slideNext()}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              renderRecommendationSlide(activeItem, true)
            )}
          </div>
        )}
      </div>
    </div>
  );
}
