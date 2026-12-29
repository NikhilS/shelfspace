import type React from 'react';
import {memo, useCallback} from 'react';
import {Link, useInRouterContext} from 'react-router-dom';
import {preloadRouteChunk} from '../../lib/routePreload';
import {getBookDetailPath} from '../../lib/routes';
import {toTitleCase} from '../../lib/utils';
import {useAppStore} from '../../stores/appStore';
import {useAuth} from '../../stores/authStore';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import {type Book, type FirestoreDate} from '../../types';
import {BookEnrichmentIndicator} from '../enrichment';
import {Button} from '../ui/button';
import {ArchivalCoverImage} from './ArchivalCoverImage';
import {SharedCoverFrame} from './SharedCoverFrame';

export interface BookCardProps {
  key?: React.Key;
  book: Book & {
    addedAt: FirestoreDate;
    synopsis?: string;
  };
  fallbackLibraryId?: string;
  onClick?: () => void;
  onNavigateBook?: (bookId: string) => void;
  canEdit: boolean;
  isSelected?: boolean;
  isSelectMode?: boolean;
  onSelect?: (e: React.MouseEvent) => void;
  onSelectBook?: (e: React.MouseEvent, bookId: string) => void;
  coverLoading?: 'eager' | 'lazy';
  coverFetchPriority?: 'high' | 'low' | 'auto';
}

function BookCardComponent({
  book,
  fallbackLibraryId,
  onClick,
  onNavigateBook,
  isSelected,
  isSelectMode,
  onSelect,
  onSelectBook,
  coverLoading = 'lazy',
  coverFetchPriority,
}: BookCardProps) {
  const pubYear =
    book.publishedDate && book.publishedDate.length >= 4
      ? book.publishedDate.slice(0, 4)
      : null;

  const {user} = useAuth() ?? {};
  const claimedUsername = useAppStore(state => state.claimedUsername);
  const hasSelectHandler = Boolean(onSelect || onSelectBook);
  const resolvedLibraryId = book.libraryId || fallbackLibraryId;
  const cachedLibrary = useEntityCacheStore(state =>
    resolvedLibraryId ? state.librariesById[resolvedLibraryId] : undefined,
  );
  const isOwnedLib = Boolean(
    cachedLibrary?.isOwner ||
    (user?.uid && cachedLibrary?.ownerId === user.uid),
  );
  const inRouter = useInRouterContext();
  const bookHref = resolvedLibraryId
    ? getBookDetailPath(resolvedLibraryId, book.id, {
        username: claimedUsername,
        isOwned: isOwnedLib,
      })
    : undefined;

  const readingStatusCue =
    book.readingStatus === 'finished'
      ? {label: 'Read', className: 'text-success font-medium'}
      : book.readingStatus === 'reading'
        ? {label: 'Reading', className: 'text-primary font-medium'}
        : book.readingStatus === 'want_to_read'
          ? {label: 'Want to Read', className: 'text-on-surface-variant'}
          : null;

  const handlePrewarm = useCallback(() => {
    preloadRouteChunk('bookDetails');
  }, []);

  const handleCardClick = () => {
    if (onNavigateBook) {
      onNavigateBook(book.id);
    } else if (onClick) {
      onClick();
    }
  };

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (
      e.defaultPrevented ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey ||
      (typeof e.button === 'number' && e.button !== 0)
    ) {
      e.stopPropagation();
      return;
    }
    if (onNavigateBook || onClick) {
      e.preventDefault();
      e.stopPropagation();
      handleCardClick();
    }
  };

  const handleArticleFallbackClick = (e: React.MouseEvent<HTMLElement>) => {
    if (e.defaultPrevented) {
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest('a, button')) {
      return;
    }
    handleCardClick();
  };

  return (
    <article
      onClick={handleArticleFallbackClick}
      onMouseEnter={handlePrewarm}
      onFocus={handlePrewarm}
      onTouchStart={handlePrewarm}
      className={`relative group cursor-pointer flex flex-col h-full bento-card-interactive p-3 sm:p-3.5 has-[.card-link:focus-visible]:ring-2 has-[.card-link:focus-visible]:ring-primary/50 has-[.card-link:focus-visible]:border-primary ${
        isSelected
          ? 'ring-2 ring-primary border-primary bg-surface-container-low/60'
          : ''
      }`}
    >
      {/* Unobstructed 2:3 Book Cover Showcase */}
      <SharedCoverFrame
        surface="library-grid"
        libraryId={resolvedLibraryId}
        bookId={book.id}
        className="relative aspect-[2/3] mb-3.5 bg-surface-container rounded-lg book-cover-shadow overflow-hidden border border-outline-variant/55"
      >
        {hasSelectHandler && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={isSelected ? 'Deselect book' : 'Select book'}
            className={`absolute top-1.5 left-1.5 z-20 min-w-[44px] min-h-[44px] w-11 h-11 p-0 flex items-center justify-center rounded-lg hover:bg-transparent focus:outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-primary transition-opacity ${
              isSelected || isSelectMode
                ? 'opacity-100'
                : 'opacity-0 group-hover:opacity-100'
            }`}
            onClick={e => {
              e.stopPropagation();
              if (onSelectBook) {
                onSelectBook(e, book.id);
              } else if (onSelect) {
                onSelect(e);
              }
            }}
          >
            <div
              className={`w-6 h-6 rounded-md border flex items-center justify-center shadow-xs transition-all duration-150 active:scale-95 ${
                isSelected
                  ? 'bg-primary border-primary text-on-primary'
                  : 'bg-surface/95 border-outline/80 backdrop-blur-md hover:border-primary'
              }`}
            >
              {isSelected && (
                <span className="text-on-primary text-xs font-bold leading-none select-none">
                  ✓
                </span>
              )}
            </div>
          </Button>
        )}

        <ArchivalCoverImage
          src={book.coverUrl}
          alt={book.title}
          author={book.author}
          publishedYear={pubYear}
          variant="card"
          loading={coverLoading}
          fetchPriority={coverFetchPriority}
          className="w-full h-full"
          imgClassName="group-hover:scale-[1.02] transition-[opacity,transform] duration-300"
          fallbackClassName="absolute inset-0"
        />
        <BookEnrichmentIndicator
          libraryId={resolvedLibraryId}
          bookId={book.id}
          variant="cover-pill"
          className="absolute bottom-2 left-2 right-2 z-20 w-fit"
        />
      </SharedCoverFrame>

      {/* Bento Literary Metadata & Synopsis Preview (Unboxed Metadata Discipline) */}
      <div className="flex flex-col flex-1 justify-between min-w-0 pt-0.5">
        <div>
          <h3 className="font-display font-semibold text-base leading-snug text-on-surface group-hover:text-primary transition-colors line-clamp-2 tracking-tight">
            {bookHref && inRouter ? (
              <Link
                to={bookHref}
                onClick={handleLinkClick}
                className="card-link after:absolute after:inset-0 after:z-[1] focus:outline-none"
              >
                {toTitleCase(book.title)}
              </Link>
            ) : bookHref ? (
              <a
                href={bookHref}
                onClick={handleLinkClick}
                className="card-link after:absolute after:inset-0 after:z-[1] focus:outline-none"
              >
                {toTitleCase(book.title)}
              </a>
            ) : (
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  handleCardClick();
                }}
                className="card-link text-left after:absolute after:inset-0 after:z-[1] focus:outline-none cursor-pointer"
              >
                {toTitleCase(book.title)}
              </button>
            )}
          </h3>
          <div className="flex items-center gap-1.5 text-xs text-on-surface-variant mt-0.5 min-w-0">
            <span className="font-sans font-medium truncate">
              {toTitleCase(book.author)}
            </span>
            {pubYear && (
              <>
                <span aria-hidden="true" className="text-outline/50 shrink-0">
                  ·
                </span>
                <span className="font-mono tabular-nums text-[11px] text-on-surface-variant/85 shrink-0">
                  {pubYear}
                </span>
              </>
            )}
            {book.primaryGenre && (
              <>
                <span aria-hidden="true" className="text-outline/50 shrink-0">
                  ·
                </span>
                <span className="font-sans text-[11px] text-on-surface-variant/85 truncate">
                  {book.primaryGenre}
                </span>
              </>
            )}
            {readingStatusCue && (
              <>
                <span aria-hidden="true" className="text-outline/50 shrink-0">
                  ·
                </span>
                <span
                  className={`font-sans text-[11px] shrink-0 ${readingStatusCue.className}`}
                >
                  {readingStatusCue.label}
                </span>
              </>
            )}
          </div>

          {book.synopsis && (
            <p className="font-sans text-xs text-on-surface-variant/85 line-clamp-2 mt-2 leading-relaxed">
              {book.synopsis}
            </p>
          )}
        </div>
      </div>
    </article>
  );
}

function areBookCardPropsEqual(
  prev: BookCardProps,
  next: BookCardProps,
): boolean {
  return (
    prev.book === next.book &&
    prev.fallbackLibraryId === next.fallbackLibraryId &&
    prev.canEdit === next.canEdit &&
    prev.isSelected === next.isSelected &&
    prev.isSelectMode === next.isSelectMode &&
    prev.onSelectBook === next.onSelectBook &&
    prev.onNavigateBook === next.onNavigateBook &&
    prev.coverLoading === next.coverLoading &&
    prev.coverFetchPriority === next.coverFetchPriority
  );
}

export const BookCard = memo(BookCardComponent, areBookCardPropsEqual);
