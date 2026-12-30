import {useMemo, useState} from 'react';
import {useLocation, useNavigate} from 'react-router-dom';
import {
  ArrowRight,
  Check,
  Loader2,
  Play,
  Plus,
  Shuffle,
  Sparkles,
} from 'lucide-react';
import {toTitleCase} from '../../lib/utils';
import {Button} from '../../components/ui/button';
import {Badge} from '../../components/ui/badge';
import {ArchivalCoverImage} from '../../components/book/ArchivalCoverImage';
import {SharedCoverFrame} from '../../components/book/SharedCoverFrame';
import {ExLibrisStampIllustration} from '../../components/ui/empty-state-illustrations';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {preloadRouteChunk} from '../../lib/routePreload';
import {navigateWithCoverTransition} from '../../lib/bookCoverTransition';
import type {Book, TrackedShelfStatus} from '../../types';

export interface ShelfUnreadSpotlightCardProps {
  books: Book[];
  libraryId: string;
  libraryName: string;
  orderedBookIds?: string[];
  onStatusChange?: (
    libraryId: string,
    bookId: string,
    status: TrackedShelfStatus | 'unset',
  ) => Promise<void>;
  onSelectAuthor?: (author: string) => void;
}

function computeDailyHash(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function scoreSpotlightRichness(book: Book): number {
  let score = 0;
  if (book.coverUrl && book.coverUrl.trim().length > 0) {
    score += 4;
  }
  if (book.synopsis && book.synopsis.trim().length >= 40) {
    score += 3;
  }
  if (book.primaryGenre) {
    score += 1;
  }
  if (book.publishedDate) {
    score += 1;
  }
  return score;
}

export function ShelfUnreadSpotlightCard({
  books,
  libraryId,
  libraryName,
  orderedBookIds,
  onStatusChange,
  onSelectAuthor,
}: ShelfUnreadSpotlightCardProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const isOnline = useOnlineStatus();
  const [shuffleOffset, setShuffleOffset] = useState(0);
  const [pendingAction, setPendingAction] = useState<
    'want_to_read' | 'reading' | null
  >(null);

  const unreadCandidates = useMemo(() => {
    const unread = books.filter(
      b => !b.readingStatus || b.readingStatus === 'unset',
    );
    if (unread.length === 0) {
      return [];
    }

    // Prefer rich candidates (with cover + synopsis) when available so the spotlight shines
    const rich = unread.filter(b => scoreSpotlightRichness(b) >= 4);
    const pool = rich.length > 0 ? rich : unread;
    return [...pool].sort((a, b) => a.id.localeCompare(b.id));
  }, [books]);

  const featuredBook = useMemo<Book | null>(() => {
    if (unreadCandidates.length === 0) {
      return null;
    }
    const now = new Date();
    const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const baseIndex =
      computeDailyHash(`${dateKey}::${libraryId}`) % unreadCandidates.length;
    const resolvedIndex = (baseIndex + shuffleOffset) % unreadCandidates.length;
    return unreadCandidates[resolvedIndex] ?? unreadCandidates[0] ?? null;
  }, [unreadCandidates, libraryId, shuffleOffset]);

  const fallbackFavoriteBook = useMemo<Book | null>(() => {
    if (unreadCandidates.length > 0 || books.length === 0) {
      return null;
    }
    const ranked = [...books].sort(
      (a, b) =>
        (b.userRating ?? 0) - (a.userRating ?? 0) ||
        scoreSpotlightRichness(b) - scoreSpotlightRichness(a) ||
        a.title.localeCompare(b.title),
    );
    return ranked[0] ?? null;
  }, [books, unreadCandidates.length]);

  const openBook = (book: Book) => {
    navigateWithCoverTransition({
      navigate,
      libraryId,
      bookId: book.id,
      originSurface: 'curator-pick',
      fromRouteKey: location.pathname + location.search,
      bookList: orderedBookIds,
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

  const handleStatusAction = async (
    book: Book,
    status: 'want_to_read' | 'reading',
  ) => {
    if (!onStatusChange || pendingAction) {
      return;
    }
    setPendingAction(status);
    try {
      await onStatusChange(libraryId, book.id, status);
    } finally {
      setPendingAction(null);
    }
  };

  // All books on this shelf are already tracked or read!
  if (!featuredBook) {
    return (
      <section
        aria-label="Shelf reading milestone"
        data-testid="shelf-unread-spotlight-complete"
        className="bento-card p-5 sm:p-6 flex flex-col justify-between relative overflow-hidden bg-gradient-to-br from-surface-container-low/80 via-surface to-surface"
      >
        <div className="flex items-center justify-between gap-2 mb-4">
          <span className="metadata-eyebrow flex items-center gap-1.5 text-tertiary">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Every Volume Charted</span>
          </span>
          <Badge variant="outline" size="sm" className="font-mono tabular-nums">
            100% Tracked
          </Badge>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-4 my-auto py-2">
          <ExLibrisStampIllustration className="w-16 h-14 shrink-0" />
          <div className="space-y-1 text-center sm:text-left min-w-0">
            <h3 className="font-display text-lg sm:text-xl font-semibold text-on-surface">
              Nothing Left Unread on {toTitleCase(libraryName)}
            </h3>
            <p className="font-sans text-xs sm:text-sm text-on-surface-variant leading-relaxed text-pretty">
              Every book in this collection is already on your reading list or
              marked as read.
              {fallbackFavoriteBook
                ? ` Revisit "${toTitleCase(fallbackFavoriteBook.title)}" anytime.`
                : ''}
            </p>
            {fallbackFavoriteBook && (
              <div className="pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => openBook(fallbackFavoriteBook)}
                  className="min-h-[36px] px-3.5 rounded-lg text-xs font-semibold gap-1.5"
                >
                  <span>Revisit {toTitleCase(fallbackFavoriteBook.title)}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  const yearMatch = featuredBook.publishedDate?.match(/\d{4}/)?.[0] ?? null;
  const pageCount =
    typeof featuredBook.pageCount === 'number' && featuredBook.pageCount > 0
      ? featuredBook.pageCount
      : null;
  const synopsisText = featuredBook.synopsis?.trim();

  return (
    <section
      aria-label="Waiting on this shelf spotlight"
      data-testid="shelf-unread-spotlight-card"
      onMouseEnter={() => preloadRouteChunk('bookDetails')}
      onTouchStart={() => preloadRouteChunk('bookDetails')}
      className="bento-card p-5 sm:p-6 flex flex-col justify-between relative overflow-hidden bg-gradient-to-br from-surface-container-low/75 via-surface to-surface h-full"
    >
      {/* Subtle GPU Cover Aura */}
      {featuredBook.coverUrl && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-12 -left-10 w-56 h-56 opacity-[0.10] dark:opacity-[0.16] blur-2xl select-none"
        >
          <ArchivalCoverImage
            src={featuredBook.coverUrl}
            alt=""
            variant="micro"
            className="w-full h-full rounded-full"
          />
        </div>
      )}

      {/* Header Row */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <span className="metadata-eyebrow flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-tertiary" />
            <span>Waiting on This Shelf</span>
          </span>
          <Badge
            variant="outline"
            size="sm"
            className="font-mono tabular-nums text-[10px] bg-surface-container-low border-outline-variant/60 text-on-surface-variant"
          >
            {unreadCandidates.length} Unread
          </Badge>
        </div>

        {unreadCandidates.length > 1 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="shelf-spotlight-shuffle"
            aria-label="Shuffle unread book from this shelf"
            title="Shuffle unread book from this shelf"
            onClick={() => setShuffleOffset(prev => prev + 1)}
            className="min-h-[32px] px-2.5 rounded-lg font-sans text-xs font-semibold text-on-surface-variant hover:text-primary hover:bg-surface-container gap-1.5"
          >
            <Shuffle className="w-3.5 h-3.5" />
            <span>Shuffle</span>
          </Button>
        )}
      </div>

      {/* Main Book Spotlight Body */}
      <div className="relative z-10 flex flex-col sm:flex-row gap-5 items-center sm:items-start my-auto">
        <SharedCoverFrame
          surface="curator-pick"
          libraryId={libraryId}
          bookId={featuredBook.id}
          onClick={() => openBook(featuredBook)}
          className="w-28 sm:w-32 aspect-[2/3] shrink-0 rounded-lg book-cover-shadow border border-outline-variant/60 overflow-hidden relative cursor-pointer group"
        >
          <ArchivalCoverImage
            src={featuredBook.coverUrl}
            alt={featuredBook.title}
            author={featuredBook.author}
            variant="compact"
            showSpineHighlight={true}
            className="w-full h-full"
            imgClassName="group-hover:scale-[1.03] transition-transform duration-300 select-none"
          />
        </SharedCoverFrame>

        <div className="flex-1 min-w-0 text-center sm:text-left">
          {(featuredBook.primaryGenre || yearMatch || pageCount) && (
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-xs text-on-surface-variant mb-1.5">
              {featuredBook.primaryGenre && (
                <span className="font-sans font-medium text-tertiary">
                  {featuredBook.primaryGenre}
                </span>
              )}
              {featuredBook.primaryGenre && (yearMatch || pageCount) && (
                <span aria-hidden="true">·</span>
              )}
              {yearMatch && (
                <span className="font-mono tabular-nums">{yearMatch}</span>
              )}
              {yearMatch && pageCount && <span aria-hidden="true">·</span>}
              {pageCount && (
                <span className="font-mono tabular-nums">{pageCount} pp</span>
              )}
            </div>
          )}

          <h3
            onClick={() => openBook(featuredBook)}
            className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-primary hover:underline cursor-pointer line-clamp-2 leading-snug text-balance"
          >
            {toTitleCase(featuredBook.title)}
          </h3>

          {onSelectAuthor && featuredBook.author ? (
            <button
              type="button"
              onClick={() => onSelectAuthor(featuredBook.author)}
              className="font-sans text-sm text-on-surface-variant hover:text-primary transition-colors mt-1 cursor-pointer"
            >
              {toTitleCase(featuredBook.author)}
            </button>
          ) : (
            <p className="font-sans text-sm text-on-surface-variant mt-1">
              {toTitleCase(featuredBook.author || 'Unknown Author')}
            </p>
          )}

          <p className="font-sans text-xs sm:text-sm text-on-surface-variant/95 line-clamp-3 mt-2.5 leading-relaxed max-w-2xl text-pretty">
            {synopsisText ||
              `An unread ${
                featuredBook.primaryGenre
                  ? `${featuredBook.primaryGenre.toLowerCase()} volume`
                  : 'edition'
              } waiting on ${toTitleCase(libraryName)}—open the monograph to inspect its story world and notes.`}
          </p>

          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 mt-4">
            {onStatusChange && (
              <>
                <Button
                  type="button"
                  size="sm"
                  data-testid="shelf-spotlight-start-reading"
                  disabled={Boolean(pendingAction)}
                  title={
                    !isOnline
                      ? 'Saves locally and syncs when online'
                      : undefined
                  }
                  onClick={() =>
                    void handleStatusAction(featuredBook, 'reading')
                  }
                  className="min-h-[36px] px-3.5 rounded-lg font-sans text-xs font-semibold gap-1.5 disabled:opacity-50"
                >
                  {pendingAction === 'reading' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3 h-3 fill-current" />
                  )}
                  <span>Start Reading</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="shelf-spotlight-want-to-read"
                  disabled={Boolean(pendingAction)}
                  title={
                    !isOnline
                      ? 'Saves locally and syncs when online'
                      : undefined
                  }
                  onClick={() =>
                    void handleStatusAction(featuredBook, 'want_to_read')
                  }
                  className="min-h-[36px] px-3.5 rounded-lg font-sans text-xs font-semibold gap-1.5 disabled:opacity-50"
                >
                  {pendingAction === 'want_to_read' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : featuredBook.readingStatus === 'want_to_read' ? (
                    <Check className="w-3.5 h-3.5 text-primary" />
                  ) : (
                    <Plus className="w-3.5 h-3.5 text-primary" />
                  )}
                  <span>Want to Read</span>
                </Button>
              </>
            )}

            <Button
              type="button"
              variant={onStatusChange ? 'ghost' : 'default'}
              size="sm"
              onClick={() => openBook(featuredBook)}
              className="min-h-[36px] px-3 rounded-lg font-sans text-xs font-semibold gap-1 text-on-surface-variant hover:text-primary"
            >
              <span>Book Details</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
