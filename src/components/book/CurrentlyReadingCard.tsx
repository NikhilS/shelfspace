import {useState, useRef, useMemo, useLayoutEffect} from 'react';
import {Link, useNavigate} from 'react-router-dom';
import {
  CheckCircle2,
  Plus,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Play,
} from 'lucide-react';
import {getFirestoreTime, toTitleCase} from '../../lib/utils';
import {Button} from '../ui/button';
import {Badge} from '../ui/badge';
import {NightstandBookIllustration} from '../ui/empty-state-illustrations';
import {ArchivalCoverImage} from './ArchivalCoverImage';
import {SharedCoverFrame} from './SharedCoverFrame';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {preloadRouteChunk} from '../../lib/routePreload';
import {navigateWithCoverTransition} from '../../lib/bookCoverTransition';
import {useCoverTransitionStore} from '../../stores/coverTransitionStore';
import {BookSwipeDeck, type BookSwipeDeckHandle} from './BookSwipeDeck';
import type {
  Book,
  TrackedBookItem,
  TrackedShelfStatus,
  UnreadLibraryBookItem,
} from '../../types';

export interface DefaultLibraryContext {
  id: string;
  name?: string;
}

/**
 * Shared adapter that normalizes either a raw library `Book` or a `TrackedBookItem`
 * into the canonical `TrackedBookItem` contract used across the Reading Room and Library Overview.
 */
export function normalizeToTrackedBookItem(
  item: Book | TrackedBookItem,
  defaultLibrary?: DefaultLibraryContext,
): TrackedBookItem | null {
  const rawStatus = item.readingStatus;
  let readingStatus: TrackedShelfStatus | 'unset' = 'unset';
  if (
    rawStatus === 'finished' ||
    rawStatus === 'reading' ||
    rawStatus === 'want_to_read' ||
    rawStatus === 'abandoned'
  ) {
    readingStatus = rawStatus;
  }

  if (readingStatus === 'unset') {
    return null;
  }

  const resolvedLibId = item.libraryId || defaultLibrary?.id || 'unknown';
  const isVirtual =
    ('isVirtual' in item && Boolean(item.isVirtual)) ||
    resolvedLibId.startsWith('virtual_');

  return {
    ...item,
    libraryId: resolvedLibId,
    libraryName:
      ('libraryName' in item && item.libraryName) ||
      defaultLibrary?.name ||
      (isVirtual ? 'Personal Reading Shelf' : 'Library'),
    isVirtual,
    ownershipStatus:
      item.ownershipStatus === 'unowned' || isVirtual ? 'unowned' : 'owned',
    readingStatus,
    ...(typeof item.userRating === 'number'
      ? {userRating: item.userRating}
      : {}),
  };
}

function formatStartedShortDate(raw?: string | null): string | null {
  if (!raw) {
    return null;
  }
  const ms = getFirestoreTime(raw);
  if (!Number.isFinite(ms) || ms <= 0) {
    return null;
  }
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(new Date(ms));
}

export interface CurrentlyReadingCardProps {
  readingBooks: Array<Book | TrackedBookItem>;
  /**
   * Optional candidate books (from Want to Read or unread shelves) surfaced as 1-tap
   * "Pick Up Next" choices when nothing is currently open on the nightstand.
   */
  upNextCandidates?: Array<Book | TrackedBookItem | UnreadLibraryBookItem>;
  defaultLibrary?: DefaultLibraryContext;
  showLibraryProvenance?: boolean;
  onStatusChange?: (
    libraryId: string,
    bookId: string,
    status: TrackedShelfStatus | 'unset',
  ) => Promise<void>;
  onTrackBook?: () => void;
  onOpenReadingLists?: (initialTab: TrackedShelfStatus) => void;
  fromPath?: string;
}

export function CurrentlyReadingCard({
  readingBooks,
  upNextCandidates = [],
  defaultLibrary,
  showLibraryProvenance = true,
  onStatusChange,
  onTrackBook,
  onOpenReadingLists,
  fromPath = '/',
}: CurrentlyReadingCardProps) {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();
  const deckRef = useRef<BookSwipeDeckHandle | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);

  const normalizedBooks = useMemo<TrackedBookItem[]>(() => {
    const result: TrackedBookItem[] = [];
    for (const raw of readingBooks) {
      const normalized = normalizeToTrackedBookItem(raw, defaultLibrary);
      if (normalized && normalized.readingStatus === 'reading') {
        result.push(normalized);
      }
    }
    return result;
  }, [readingBooks, defaultLibrary]);

  const returnMatchedIndex = useCoverTransitionStore(state => {
    const active = state.activeTransition;
    if (
      !active ||
      active.phase !== 'to-shelf' ||
      active.originSurface !== 'currently-reading'
    ) {
      return -1;
    }
    return normalizedBooks.findIndex(
      b => b.libraryId === active.libraryId && b.id === active.bookId,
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
    effectiveSelectedIndex < normalizedBooks.length
      ? effectiveSelectedIndex
      : 0;
  const displayedIndex =
    previewIndex !== null && previewIndex < normalizedBooks.length
      ? previewIndex
      : safeIndex;
  const activeBook = normalizedBooks[safeIndex] || null;
  const auraBook = normalizedBooks[displayedIndex] || activeBook;

  const compositeBookIds = useMemo(
    () => normalizedBooks.map(book => `${book.libraryId}:${book.id}`),
    [normalizedBooks],
  );

  const openBookDetails = (book: TrackedBookItem) => {
    const sameLibraryBookIds = normalizedBooks
      .filter(b => b.libraryId === book.libraryId)
      .map(b => b.id);
    navigateWithCoverTransition({
      navigate,
      libraryId: book.libraryId,
      bookId: book.id,
      originSurface: 'currently-reading',
      fromRouteKey: fromPath,
      bookList: sameLibraryBookIds.length > 0 ? sameLibraryBookIds : undefined,
      coverPreview: {
        title: book.title,
        author: book.author,
        coverUrl: book.coverUrl,
        publishedDate: book.publishedDate,
        primaryGenre: book.primaryGenre,
        subgenres: book.subgenres,
        series: book.series,
        synopsis: book.synopsis,
        readingStatus: book.readingStatus,
        ownershipStatus: book.ownershipStatus,
        format: book.format,
        isbn: book.isbn,
      },
    });
  };

  const renderBookSlide = (book: TrackedBookItem, isSlideActive = true) => {
    const isOwnedShelfBook =
      book.ownershipStatus !== 'unowned' &&
      !book.isVirtual &&
      !book.libraryId.startsWith('virtual_');
    const provenanceLabel = showLibraryProvenance
      ? isOwnedShelfBook
        ? `In ${toTitleCase(book.libraryName)}`
        : 'Un-owned Book'
      : null;

    const startedLabel = formatStartedShortDate(book.startedAt);
    const pageCount =
      typeof book.pageCount === 'number' && book.pageCount > 0
        ? book.pageCount
        : null;
    const estHours = pageCount ? Math.max(1, Math.round(pageCount / 40)) : null;

    return (
      <div
        onMouseEnter={() => preloadRouteChunk('bookDetails')}
        onTouchStart={() => preloadRouteChunk('bookDetails')}
        className="flex flex-col sm:flex-row gap-5 items-center sm:items-start my-auto py-0.5"
      >
        {/* Unobstructed 2:3 Cover */}
        <SharedCoverFrame
          surface="currently-reading"
          libraryId={isSlideActive ? book.libraryId : undefined}
          bookId={isSlideActive ? book.id : undefined}
          onClick={() => openBookDetails(book)}
          className="w-28 sm:w-32 aspect-[2/3] shrink-0 rounded-lg book-cover-shadow border border-outline-variant/60 overflow-hidden relative cursor-pointer group"
        >
          <ArchivalCoverImage
            src={book.coverUrl}
            alt={book.title}
            author={book.author}
            variant="compact"
            loading={isSlideActive ? 'eager' : 'lazy'}
            fetchPriority={isSlideActive ? 'high' : undefined}
            draggable={false}
            showSpineHighlight={true}
            className="w-full h-full"
            imgClassName="group-hover:scale-[1.03] transition-transform duration-300 select-none"
          />
        </SharedCoverFrame>

        {/* Book Editorial Callout */}
        <div className="flex-1 min-w-0 text-center sm:text-left">
          {(provenanceLabel ||
            book.primaryGenre ||
            startedLabel ||
            pageCount) && (
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1 text-xs text-on-surface-variant mb-1.5">
              {provenanceLabel &&
                (isOwnedShelfBook ? (
                  <Link
                    to={`/library/${encodeURIComponent(book.libraryId)}`}
                    className="font-sans font-medium hover:text-primary transition-colors"
                  >
                    {provenanceLabel}
                  </Link>
                ) : (
                  <span className="font-sans font-medium">
                    {provenanceLabel}
                  </span>
                ))}
              {provenanceLabel && book.primaryGenre && (
                <span aria-hidden="true">·</span>
              )}
              {book.primaryGenre && <span>{book.primaryGenre}</span>}
              {startedLabel && (
                <>
                  {(provenanceLabel || book.primaryGenre) && (
                    <span aria-hidden="true">·</span>
                  )}
                  <span className="font-mono tabular-nums text-[11px]">
                    Started {startedLabel}
                  </span>
                </>
              )}
              {pageCount && (
                <>
                  {(provenanceLabel || book.primaryGenre || startedLabel) && (
                    <span aria-hidden="true">·</span>
                  )}
                  <span className="font-mono tabular-nums text-[11px]">
                    {pageCount} pp{estHours ? ` (~${estHours}h)` : ''}
                  </span>
                </>
              )}
            </div>
          )}

          <h3
            onClick={() => openBookDetails(book)}
            className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-primary hover:underline cursor-pointer line-clamp-2 leading-snug text-balance"
          >
            {toTitleCase(book.title)}
          </h3>
          <p className="font-sans text-sm text-on-surface-variant mt-1">
            {toTitleCase(book.author || 'Unknown Author')}
          </p>

          {book.synopsis && (
            <p className="font-sans text-xs text-on-surface-variant/90 line-clamp-2 mt-2.5 leading-relaxed max-w-xl text-pretty">
              {book.synopsis}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 mt-4">
            <Button
              type="button"
              size="sm"
              onFocus={() => preloadRouteChunk('bookDetails')}
              onClick={() => openBookDetails(book)}
              className="min-h-[36px] px-4 rounded-lg font-sans text-xs font-semibold"
            >
              Book Details &amp; Notes
            </Button>
            {onStatusChange && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                title={
                  !isOnline ? 'Saves locally and syncs when online' : undefined
                }
                onClick={() =>
                  void onStatusChange(book.libraryId, book.id, 'finished')
                }
                className="min-h-[36px] px-3.5 rounded-lg font-sans text-xs font-semibold gap-1.5 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-primary" />
                <span>Mark Finished</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const quickNextBooks = useMemo(() => {
    const items: Array<{
      id: string;
      libraryId: string;
      title: string;
      author: string;
      coverUrl?: string;
    }> = [];
    for (const candidate of upNextCandidates) {
      const libId = candidate.libraryId;
      if (!libId || !candidate.id) {
        continue;
      }
      items.push({
        id: candidate.id,
        libraryId: libId,
        title: candidate.title,
        author: candidate.author,
        coverUrl: candidate.coverUrl,
      });
      if (items.length >= 2) {
        break;
      }
    }
    return items;
  }, [upNextCandidates]);

  return (
    <div
      data-testid="currently-reading-card"
      className="bento-card p-5 sm:p-6 flex flex-col justify-between h-full min-w-0 relative overflow-hidden"
    >
      {/* Subtle GPU Cover Aura mirroring Book Details */}
      {auraBook?.coverUrl && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-12 -left-10 w-56 h-56 opacity-[0.10] dark:opacity-[0.17] blur-2xl select-none"
        >
          <ArchivalCoverImage
            src={auraBook.coverUrl}
            alt=""
            variant="micro"
            className="w-full h-full rounded-full"
          />
        </div>
      )}

      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <span className="metadata-eyebrow">Currently Reading</span>
          {normalizedBooks.length > 0 && (
            <Badge variant="status-reading" size="sm">
              {normalizedBooks.length} Active
            </Badge>
          )}
        </div>

        {normalizedBooks.length > 1 && (
          <div className="flex items-center gap-3">
            <div
              data-testid="currently-reading-stepper"
              className="inline-flex items-center gap-1 rounded-lg border border-outline-variant/60 bg-surface-container-low px-1 py-0.5"
            >
              <button
                type="button"
                data-testid="currently-reading-prev"
                aria-label="Previous currently reading book"
                disabled={displayedIndex <= 0}
                onClick={() => deckRef.current?.slidePrev()}
                className="w-7 h-7 rounded flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span
                data-testid="currently-reading-step-indicator"
                className="font-mono text-[11px] font-semibold text-on-surface tabular-nums px-1 select-none"
              >
                {displayedIndex + 1} / {normalizedBooks.length}
              </span>
              <button
                type="button"
                data-testid="currently-reading-next"
                aria-label="Next currently reading book"
                disabled={displayedIndex >= normalizedBooks.length - 1}
                onClick={() => deckRef.current?.slideNext()}
                className="w-7 h-7 rounded flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {onOpenReadingLists && (
              <button
                type="button"
                data-testid="currently-reading-view-all"
                onClick={() => onOpenReadingLists('reading')}
                className="text-xs font-sans font-semibold text-primary hover:underline flex items-center gap-1 cursor-pointer min-h-[32px]"
              >
                <span>View All ({normalizedBooks.length})</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {!activeBook ? (
        <div className="relative z-10 flex-1 flex flex-col items-center justify-center text-center py-4 px-2">
          <NightstandBookIllustration className="mb-2.5" />
          <h3 className="font-display text-lg font-semibold text-on-surface mb-1">
            Nothing Open on the Nightstand
          </h3>
          <p className="font-sans text-xs sm:text-sm text-on-surface-variant max-w-md mb-4 leading-relaxed text-pretty">
            {quickNextBooks.length > 0
              ? 'Open a queued volume below in one tap, or search for whatever you just started.'
              : "Track what you're reading right now to keep it front and center."}
          </p>

          {quickNextBooks.length > 0 && onStatusChange && (
            <div
              data-testid="nightstand-pick-up-next"
              className="w-full max-w-md grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-4 text-left"
            >
              {quickNextBooks.map(candidate => (
                <div
                  key={`${candidate.libraryId}:${candidate.id}`}
                  className="flex items-center gap-2.5 p-2 rounded-xl bg-surface-container-low/80 border border-outline-variant/50"
                >
                  <div className="w-8 aspect-[2/3] rounded overflow-hidden shrink-0 border border-outline-variant/50 book-cover-shadow">
                    <ArchivalCoverImage
                      src={candidate.coverUrl}
                      alt={candidate.title}
                      author={candidate.author}
                      variant="micro"
                      className="w-full h-full"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-display text-xs font-semibold text-on-surface truncate">
                      {toTitleCase(candidate.title)}
                    </p>
                    <p className="font-sans text-[11px] text-on-surface-variant truncate">
                      {toTitleCase(candidate.author)}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Start reading ${candidate.title}`}
                    title={
                      !isOnline
                        ? 'Saves locally and syncs when online'
                        : undefined
                    }
                    onClick={() =>
                      void onStatusChange(
                        candidate.libraryId,
                        candidate.id,
                        'reading',
                      )
                    }
                    className="px-2.5 min-h-[30px] rounded-md bg-primary text-on-primary font-sans text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 hover:bg-primary/90 transition-colors cursor-pointer disabled:opacity-45"
                  >
                    <Play className="w-2.5 h-2.5 fill-current" />
                    <span>Start</span>
                  </button>
                </div>
              ))}
            </div>
          )}

          {onTrackBook && (
            <Button
              type="button"
              variant={quickNextBooks.length > 0 ? 'outline' : 'default'}
              disabled={!isOnline}
              title={!isOnline ? 'Unavailable while offline' : undefined}
              onClick={onTrackBook}
              className="gap-2 rounded-lg font-sans font-semibold min-h-[36px] px-4 text-xs disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              <span>Start Reading a Book</span>
            </Button>
          )}
        </div>
      ) : (
        <div className="relative z-10 flex flex-col justify-between flex-1 gap-5">
          {normalizedBooks.length > 1 ? (
            <BookSwipeDeck
              ref={deckRef}
              bookIds={compositeBookIds}
              activeIndex={safeIndex}
              autoHeight
              enablePointerDrag
              onIndexPreview={nextIdx => setPreviewIndex(nextIdx)}
              onIndexCommit={committedIdx => {
                setPreviewIndex(null);
                setSelectedIndex(committedIdx);
              }}
              renderSlide={({index, isActive}) => {
                const slideBook = normalizedBooks[index] || activeBook;
                return renderBookSlide(slideBook, isActive);
              }}
            />
          ) : (
            renderBookSlide(activeBook, true)
          )}
        </div>
      )}
    </div>
  );
}
