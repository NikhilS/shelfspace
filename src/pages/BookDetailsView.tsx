import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useLocation, useNavigate, useParams} from 'react-router-dom';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import {ArchivalCoverImage} from '../components/book/ArchivalCoverImage';
import {
  BookSwipeDeck,
  type BookSwipeDeckHandle,
} from '../components/book/BookSwipeDeck';
import {BackToLibrary} from '../components/layout/BackToLibrary';
import {Button} from '../components/ui/button';
import {MagnifyingBookmarkIllustration} from '../components/ui/empty-state-illustrations';
import {useLibraryPermissions} from '../hooks/useLibraryPermissions';
import {useAppStore} from '../stores/appStore';
import {
  getBookDetailPath,
  getLibraryPath,
  getReadingRoomPath,
} from '../lib/routes';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {prepareReturnWithCoverTransition} from '../lib/bookCoverTransition';
import {shouldSkipBackgroundPreload} from '../lib/routePreload';
import {trpc} from '../lib/trpc';
import {cn, toTitleCase} from '../lib/utils';
import {useAuth} from '../stores/authStore';
import {useCoverTransitionStore} from '../stores/coverTransitionStore';
import {
  selectBookWithOverlay,
  selectLibraryBooks,
  useEntityCacheStore,
} from '../stores/entityCacheStore';
import type {Book} from '../types';
import {BookContent} from './book-details/BookContent';
import {useAdjacentBooksPreloader} from './book-details/useAdjacentBooksPreloader';

interface BookDetailsLocationState {
  from?: string;
  bookList?: string[];
}

const DESKTOP_MONOGRAPH_MEDIA_QUERY = '(min-width: 768px)';

function readIsDesktopMonograph(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return Boolean(window.matchMedia(DESKTOP_MONOGRAPH_MEDIA_QUERY).matches);
}

function useIsDesktopMonograph(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(readIsDesktopMonograph);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return undefined;
    }
    const mql = window.matchMedia(DESKTOP_MONOGRAPH_MEDIA_QUERY);
    const handleChange = () => {
      setIsDesktop(Boolean(mql.matches));
    };
    handleChange();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleChange);
      return () => mql.removeEventListener('change', handleChange);
    }
    return undefined;
  }, []);

  return isDesktop;
}

export function BookDetailsView() {
  const {libraryId: routeLibraryId, bookId} = useParams<{
    handle?: string;
    libraryId?: string;
    bookId: string;
  }>();
  const navigate = useNavigate();
  const location = useLocation();
  const locationState =
    location.state && typeof location.state === 'object'
      ? (location.state as BookDetailsLocationState)
      : null;
  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  utilsRef.current = utils;
  const {user, isOptimisticShell = false} = useAuth();
  const username = useAppStore(state => state.claimedUsername);
  const libraryId =
    routeLibraryId || (user?.uid ? `virtual_${user.uid}` : undefined);
  const isOnline = useOnlineStatus();
  const isDesktopMonograph = useIsDesktopMonograph();

  const {canEdit, isOwner} = useLibraryPermissions(libraryId, user?.uid);

  const backUrl =
    (typeof locationState?.from === 'string' && locationState.from) ||
    (libraryId?.startsWith('virtual_')
      ? getReadingRoomPath(username)
      : getLibraryPath(libraryId ?? '', {username, isOwned: isOwner}));

  const entityBookIds = useEntityCacheStore(state =>
    libraryId ? state.bookIdsByLibrary[libraryId] : undefined,
  );

  const cachedData = libraryId
    ? utils.books.list.getData({libraryId})
    : undefined;

  const cachedBooks = useMemo<Book[] | undefined>(() => {
    if (Array.isArray(cachedData)) {
      return cachedData as Book[];
    }
    const fromQuery = (cachedData as {books?: Book[]} | undefined)?.books;
    if (fromQuery && fromQuery.length > 0) {
      return fromQuery;
    }
    if (libraryId && entityBookIds && entityBookIds.length > 0) {
      return selectLibraryBooks(useEntityCacheStore.getState(), libraryId);
    }
    return undefined;
  }, [cachedData, entityBookIds, libraryId]);

  const stateBookList = Array.isArray(locationState?.bookList)
    ? locationState.bookList.filter(
        (id): id is string => typeof id === 'string',
      )
    : undefined;

  // On mobile folio (<768px), if opened cold without a neighbor list, defer warming
  // book.list to idle time AFTER the active book has settled so LCP never contends with 1,000 books.
  useEffect(() => {
    if (
      isDesktopMonograph ||
      !isOnline ||
      !libraryId ||
      libraryId.startsWith('virtual_') ||
      !user?.uid ||
      isOptimisticShell ||
      shouldSkipBackgroundPreload()
    ) {
      return undefined;
    }
    if (
      (stateBookList && stateBookList.length > 1) ||
      (cachedBooks && cachedBooks.length > 0)
    ) {
      return undefined;
    }

    let cancelled = false;
    let idleHandle: number | null = null;
    const timer = window.setTimeout(() => {
      if (cancelled || shouldSkipBackgroundPreload()) {
        return;
      }
      const runWarm = () => {
        if (cancelled || !utilsRef.current.books?.list?.prefetch) {
          return;
        }
        void utilsRef.current.books.list
          .prefetch({libraryId}, {staleTime: 1000 * 60 * 5})
          .then(() => {
            if (cancelled) {
              return;
            }
            const warmed = utilsRef.current.books?.list?.getData?.({libraryId});
            const warmedBooks = Array.isArray(warmed)
              ? (warmed as Book[])
              : (warmed as {books?: Book[]} | undefined)?.books;
            if (warmedBooks && warmedBooks.length > 0) {
              useEntityCacheStore
                .getState()
                .hydrateLibraryBooks(libraryId, warmedBooks, {replace: false});
            }
          })
          .catch(() => {});
      };

      if ('requestIdleCallback' in window) {
        idleHandle = window.requestIdleCallback(runWarm, {timeout: 2500});
      } else {
        runWarm();
      }
    }, 900);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (idleHandle !== null && 'cancelIdleCallback' in window) {
        window.cancelIdleCallback(idleHandle);
      }
    };
  }, [
    cachedBooks,
    isDesktopMonograph,
    isOnline,
    isOptimisticShell,
    libraryId,
    stateBookList,
    user?.uid,
  ]);

  const bookList: string[] = useMemo(() => {
    if (stateBookList && stateBookList.length > 0) {
      return stateBookList;
    }
    if (cachedBooks && cachedBooks.length > 0) {
      return cachedBooks.map(b => b.id);
    }
    return bookId ? [bookId] : [];
  }, [bookId, cachedBooks, stateBookList]);

  const computedIndex = bookList.findIndex(id => id === bookId);
  const activeIndex = computedIndex >= 0 ? computedIndex : 0;

  const deckRef = useRef<BookSwipeDeckHandle | null>(null);
  const [committedIndex, setCommittedIndex] = useState(activeIndex);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [hoveredStepDir, setHoveredStepDir] = useState<'prev' | 'next' | null>(
    null,
  );

  const displayedIndex =
    previewIndex !== null && previewIndex >= 0 && previewIndex < bookList.length
      ? previewIndex
      : committedIndex;

  // Directional sliding-window preloader (proxy cover bitmaps + batched bookDetails chunks)
  useAdjacentBooksPreloader({
    libraryId,
    bookList,
    activeIndex: committedIndex,
    previewIndex,
    cachedBooks,
  });

  const resolveBookSummary = useCallback(
    (targetBookId: string | undefined): Book | undefined => {
      if (!libraryId || !targetBookId) {
        return undefined;
      }
      const fromDetail = utilsRef.current.books?.get?.getData?.({
        libraryId,
        bookId: targetBookId,
      }) as Book | undefined;
      if (fromDetail) {
        return fromDetail;
      }
      const fromList = cachedBooks?.find(b => b.id === targetBookId);
      if (fromList) {
        return fromList;
      }
      return selectBookWithOverlay(
        useEntityCacheStore.getState(),
        libraryId,
        targetBookId,
      );
    },
    [cachedBooks, libraryId],
  );

  useEffect(() => {
    setCommittedIndex(activeIndex);
    setPreviewIndex(null);
    setHoveredStepDir(null);
    if (libraryId && bookId) {
      const matched = resolveBookSummary(bookId);
      useCoverTransitionStore.getState().syncActiveDetailBook(
        libraryId,
        bookId,
        matched
          ? {
              title: matched.title,
              author: matched.author,
              coverUrl: matched.coverUrl,
              publishedDate: matched.publishedDate,
              primaryGenre: matched.primaryGenre,
              subgenres: matched.subgenres,
              series: matched.series,
              synopsis: matched.synopsis,
              readingStatus: matched.readingStatus,
              ownershipStatus: matched.ownershipStatus,
              format: matched.format,
              isbn: matched.isbn,
            }
          : undefined,
      );
    }
  }, [activeIndex, bookId, libraryId, resolveBookSummary]);

  const handleDeckDragStateChange = useCallback((isDragging: boolean) => {
    useCoverTransitionStore.getState().setDeckDragging(isDragging);
    if (!isDragging) {
      setPreviewIndex(null);
    }
  }, []);

  const handleIndexCommit = useCallback(
    (newIndex: number) => {
      setPreviewIndex(null);
      setCommittedIndex(newIndex);
      setHoveredStepDir(null);

      if (newIndex >= 0 && newIndex < bookList.length && libraryId) {
        const nextBookId = bookList[newIndex];
        if (nextBookId) {
          const matched = resolveBookSummary(nextBookId);
          useCoverTransitionStore.getState().syncActiveDetailBook(
            libraryId,
            nextBookId,
            matched
              ? {
                  title: matched.title,
                  author: matched.author,
                  coverUrl: matched.coverUrl,
                  publishedDate: matched.publishedDate,
                  primaryGenre: matched.primaryGenre,
                  subgenres: matched.subgenres,
                  series: matched.series,
                  synopsis: matched.synopsis,
                  readingStatus: matched.readingStatus,
                  ownershipStatus: matched.ownershipStatus,
                  format: matched.format,
                  isbn: matched.isbn,
                }
              : undefined,
          );
        }
        if (nextBookId && nextBookId !== bookId && libraryId) {
          void navigate(
            getBookDetailPath(libraryId, nextBookId, {
              username,
              isOwned: isOwner,
            }),
            {
              state: {from: backUrl, bookList},
              replace: true,
            },
          );
        }
      }
    },
    [
      backUrl,
      bookId,
      bookList,
      isOwner,
      libraryId,
      navigate,
      resolveBookSummary,
      username,
    ],
  );

  const stepBy = useCallback(
    (delta: -1 | 1) => {
      if (!isDesktopMonograph && deckRef.current) {
        if (delta === -1) {
          deckRef.current.slidePrev();
        } else {
          deckRef.current.slideNext();
        }
        return;
      }

      const targetIndex = committedIndex + delta;
      if (targetIndex < 0 || targetIndex >= bookList.length) {
        return;
      }
      handleIndexCommit(targetIndex);
      if (typeof window !== 'undefined') {
        window.scrollTo(0, 0);
      }
    },
    [bookList.length, committedIndex, handleIndexCommit, isDesktopMonograph],
  );

  const handleNavigateBack = useCallback(() => {
    prepareReturnWithCoverTransition();
    void navigate(backUrl, {replace: true});
  }, [backUrl, navigate]);

  // Desktop & Mobile keyboard navigation (ArrowLeft / ArrowRight)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable ||
        (typeof target?.closest === 'function' &&
          Boolean(target.closest('[role="dialog"]')))
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepBy(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepBy(1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [stepBy]);

  if (!libraryId || bookList.length === 0) {
    const isVirtualShelf = Boolean(libraryId?.startsWith('virtual_'));
    return (
      <div className="min-h-[calc(100dvh-4rem)] w-full bg-background flex flex-col">
        <div className="w-full bg-background/90 backdrop-blur-md border-b border-outline-variant/60 z-20 shrink-0">
          <div className="layout-container py-2 flex items-center justify-between">
            <BackToLibrary
              libraryId={libraryId}
              customTo={backUrl}
              onClick={prepareReturnWithCoverTransition}
            />
          </div>
        </div>
        <div className="layout-page-content flex flex-col items-center justify-center min-h-[40vh] text-center">
          <MagnifyingBookmarkIllustration className="mb-3" />
          <p className="font-display font-semibold text-xl text-on-surface mb-1.5">
            We Couldn&apos;t Find That Book
          </p>
          <p className="text-sm text-on-surface-variant mb-6 max-w-sm">
            {isVirtualShelf
              ? 'It may have been removed from your reading shelf.'
              : 'It may have been moved or removed from this library.'}
          </p>
          <BackToLibrary
            libraryId={libraryId}
            customTo={backUrl}
            onClick={prepareReturnWithCoverTransition}
          />
        </div>
      </div>
    );
  }

  const activeBookId = bookList[committedIndex] || bookId || bookList[0];
  const adjacentPreviewId =
    hoveredStepDir === 'prev' && displayedIndex > 0
      ? bookList[displayedIndex - 1]
      : hoveredStepDir === 'next' && displayedIndex < bookList.length - 1
        ? bookList[displayedIndex + 1]
        : undefined;
  const adjacentPreviewBook = resolveBookSummary(adjacentPreviewId);

  const topNavigationBar = (
    <div
      className={cn(
        'w-full bg-background/90 backdrop-blur-md border-b border-outline-variant/60 z-20 shrink-0',
        isDesktopMonograph && 'sticky top-16',
      )}
    >
      <div className="layout-container py-1.5 flex items-center justify-between gap-3">
        <BackToLibrary
          libraryId={libraryId}
          customTo={backUrl}
          onClick={prepareReturnWithCoverTransition}
        />

        {bookList.length > 1 && (
          <div
            className="relative flex items-center gap-2.5"
            onMouseLeave={() => setHoveredStepDir(null)}
          >
            <span
              data-testid="book-deck-counter"
              className="text-xs font-mono tabular-nums text-on-surface-variant font-medium select-none"
            >
              {displayedIndex + 1} of {bookList.length}
            </span>

            <div className="flex items-center gap-0.5 border border-outline-variant/65 rounded-xl p-0.5 bg-surface shadow-2xs">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => stepBy(-1)}
                onMouseEnter={() => setHoveredStepDir('prev')}
                onPointerEnter={() => setHoveredStepDir('prev')}
                onFocus={() => setHoveredStepDir('prev')}
                onBlur={() => setHoveredStepDir(null)}
                disabled={displayedIndex <= 0}
                className="w-8 h-8 min-w-[34px] min-h-[34px] rounded-lg flex items-center justify-center text-on-surface-variant hover:text-primary disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                aria-label="Previous Book"
                title="Previous Book (Left Arrow)"
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => stepBy(1)}
                onMouseEnter={() => setHoveredStepDir('next')}
                onPointerEnter={() => setHoveredStepDir('next')}
                onFocus={() => setHoveredStepDir('next')}
                onBlur={() => setHoveredStepDir(null)}
                disabled={displayedIndex >= bookList.length - 1}
                className="w-8 h-8 min-w-[34px] min-h-[34px] rounded-lg flex items-center justify-center text-on-surface-variant hover:text-primary disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                aria-label="Next Book"
                title="Next Book (Right Arrow)"
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>

            {/* Desktop Adjacent Book Micro-Preview Popover */}
            {isDesktopMonograph && adjacentPreviewBook && (
              <div
                data-testid="adjacent-book-preview"
                aria-hidden="true"
                className="pointer-events-none hidden md:flex items-center gap-2.5 absolute right-0 top-full mt-2 w-64 rounded-xl border border-outline-variant/75 bg-surface p-2.5 shadow-lg z-30"
              >
                <div className="w-9 aspect-[2/3] rounded-md overflow-hidden border border-outline-variant/50 bg-surface-container shrink-0">
                  <ArchivalCoverImage
                    src={adjacentPreviewBook.coverUrl}
                    alt={adjacentPreviewBook.title}
                    author={adjacentPreviewBook.author}
                    variant="micro"
                    loading="lazy"
                    className="w-full h-full"
                    showSpineHighlight={false}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="metadata-eyebrow text-[9px] text-tertiary">
                    {hoveredStepDir === 'prev' ? 'Previous' : 'Next'}
                  </p>
                  <p className="font-display text-xs font-semibold text-on-surface truncate">
                    {toTitleCase(adjacentPreviewBook.title)}
                  </p>
                  <p className="font-sans text-[11px] text-on-surface-variant truncate">
                    {toTitleCase(adjacentPreviewBook.author)}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  // Desktop (>= 768px): Native window-scroll single-slot Exhibition Monograph (zero swipe deck)
  if (isDesktopMonograph) {
    return (
      <div
        data-testid="book-details-desktop-monograph"
        className="min-h-[calc(100dvh-4rem)] w-full bg-background flex flex-col"
      >
        {topNavigationBar}
        <div className="flex-1 w-full">
          <BookContent
            key={activeBookId}
            libraryId={libraryId}
            bookId={activeBookId}
            isActive={true}
            isMobileFolio={false}
            backUrl={backUrl}
            bookList={bookList}
            cachedBooks={cachedBooks}
            onNavigateBack={handleNavigateBack}
            canEdit={canEdit}
          />
        </div>
      </div>
    );
  }

  // Mobile (< 768px): Full-Viewport 60/120fps Touch Folio Swipe Deck
  return (
    <div
      data-testid="book-details-mobile-folio"
      className="h-[calc(100dvh-52px)] sm:h-[calc(100dvh-4rem)] w-full bg-background overflow-hidden relative flex flex-col"
    >
      {topNavigationBar}

      <div className="flex-1 min-h-0 w-full relative">
        <BookSwipeDeck
          ref={deckRef}
          variant="folio"
          bookIds={bookList}
          activeIndex={activeIndex}
          onIndexPreview={setPreviewIndex}
          onIndexCommit={handleIndexCommit}
          onDragStateChange={handleDeckDragStateChange}
          renderSlide={({bookId: slideBookId, isActive}) => (
            <BookContent
              libraryId={libraryId}
              bookId={slideBookId}
              isActive={isActive}
              isMobileFolio={true}
              backUrl={backUrl}
              bookList={bookList}
              cachedBooks={cachedBooks}
              onNavigateBack={handleNavigateBack}
              canEdit={canEdit}
            />
          )}
        />
      </div>
    </div>
  );
}
