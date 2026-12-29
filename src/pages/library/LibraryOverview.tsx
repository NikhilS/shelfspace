import {useMemo, useCallback} from 'react';
import {type Book, type Library, type TrackedShelfStatus} from '../../types';
import {
  Plus,
  ArrowRight,
  Camera,
  Search,
  FileSpreadsheet,
  Compass,
} from 'lucide-react';
import {toTitleCase, getFirestoreTime} from '../../lib/utils';
import {useNavigate, useLocation} from 'react-router-dom';
import {Button} from '../../components/ui/button';
import {
  BookshelfBookendsIllustration,
  MagnifyingBookmarkIllustration,
} from '../../components/ui/empty-state-illustrations';
import {
  ArchivalLedgerImportIllustration,
  ShelfViewfinderIllustration,
} from '../../components/ui/workbench-spot-illustrations';
import {GenreBreakdownCard} from '../../components/book/GenreBreakdownCard';
import {ExplorePerspectivesStrip} from '../../components/book/ExplorePerspectivesStrip';
import {ArchivalCoverImage} from '../../components/book/ArchivalCoverImage';
import {SharedCoverFrame} from '../../components/book/SharedCoverFrame';
import {CurrentlyReadingCard} from '../../components/book/CurrentlyReadingCard';
import {ShelfReadingProgressCard} from './ShelfReadingProgressCard';
import {ShelfUnreadSpotlightCard} from './ShelfUnreadSpotlightCard';
import {TopAuthorsCard} from './TopAuthorsCard';
import {preloadRouteChunk} from '../../lib/routePreload';
import {navigateWithCoverTransition} from '../../lib/bookCoverTransition';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {formatShortDate} from '../../lib/date';
import {trpc, trpcVanilla} from '../../lib/trpc';
import {
  applyOptimisticReadingStatusPatch,
  buildBookSnapshotHint,
  commitReadingStatusDelta,
} from '../../lib/reading-status-cache';
import type {BookStatusFilter} from '../../hooks/useBookFilters';
import {toast} from 'sonner';
import {type User} from 'firebase/auth';

export interface LibraryOverviewProps {
  books: Book[];
  library: Library;
  user: User | null;
  canEdit?: boolean;
  setCurrentTab: (tab: 'overview' | 'collection') => void;
  setFilterGenre: (genre: string) => void;
  setIsFiltersOpen?: (open: boolean) => void;
  selectGenreAndGoToCollection?: (genre: string) => void;
  selectStatusAndGoToCollection?: (status: BookStatusFilter) => void;
  selectAuthorAndGoToCollection?: (author: string) => void;
  onAddBook?: () => void;
}

export function LibraryOverview({
  books,
  library,
  user,
  canEdit = true,
  setCurrentTab,
  setFilterGenre,
  selectGenreAndGoToCollection,
  selectStatusAndGoToCollection,
  selectAuthorAndGoToCollection,
  onAddBook,
}: LibraryOverviewProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const isOnline = useOnlineStatus();

  const utils = trpc.useUtils();

  const handlePrewarmBookDetails = useCallback(() => {
    preloadRouteChunk('bookDetails');
  }, []);

  const readingBooks = useMemo<Book[]>(() => {
    if (!user) {
      return [];
    }
    return books.filter(b => b.readingStatus === 'reading');
  }, [books, user]);

  const handleReadingStatusChange = useCallback(
    async (
      targetLibraryId: string,
      bookId: string,
      nextStatus: TrackedShelfStatus | 'unset',
    ) => {
      if (!user) {
        return;
      }
      const existingBook = books.find(b => b.id === bookId);
      const bookHint = existingBook
        ? {...existingBook, libraryName: library.name}
        : undefined;
      const snapshotHint = buildBookSnapshotHint(bookHint, {
        libraryId: targetLibraryId,
        bookId,
        libraryName: library.name,
      });
      const rollback = applyOptimisticReadingStatusPatch(utils, {
        libraryId: targetLibraryId,
        bookId,
        status: nextStatus,
        bookHint,
      });
      try {
        const response = await trpcVanilla.readingStates.upsert.mutate({
          libraryId: targetLibraryId,
          bookId,
          status: nextStatus,
          ...(snapshotHint ? {bookSnapshot: snapshotHint} : {}),
        });
        commitReadingStatusDelta(utils, {
          libraryId: targetLibraryId,
          bookId,
          status: response?.status ?? nextStatus,
          readMarker: response?.readMarker,
          reviewedAt: response?.reviewedAt,
          rating: response?.rating,
          startedAt: response?.startedAt,
          finishedAt: response?.finishedAt,
          bookSnapshot: response?.bookSnapshot,
          bookHint,
        });
        toast.success(
          nextStatus === 'unset'
            ? 'Removed from reading list'
            : 'Reading status updated',
        );
      } catch (err) {
        rollback();
        console.error('Failed to update reading status:', err);
        toast.error('Failed to update reading status');
      }
    },
    [books, library.name, user, utils],
  );

  const handleSelectGenre = useCallback(
    (genreName: string) => {
      if (selectGenreAndGoToCollection) {
        selectGenreAndGoToCollection(genreName);
      } else {
        setFilterGenre(genreName);
        setCurrentTab('collection');
      }
    },
    [selectGenreAndGoToCollection, setFilterGenre, setCurrentTab],
  );

  const handleSelectStatus = useCallback(
    (status: BookStatusFilter) => {
      if (selectStatusAndGoToCollection) {
        selectStatusAndGoToCollection(status);
      } else {
        setCurrentTab('collection');
      }
    },
    [selectStatusAndGoToCollection, setCurrentTab],
  );

  const handleSelectAuthor = useCallback(
    (authorName: string) => {
      if (selectAuthorAndGoToCollection) {
        selectAuthorAndGoToCollection(authorName);
      } else {
        setCurrentTab('collection');
      }
    },
    [selectAuthorAndGoToCollection, setCurrentTab],
  );

  const {recentEntries, lastCatalogedDate, orderedBookIds} = useMemo(() => {
    if (books.length === 0) {
      return {
        recentEntries: [] as Array<{book: Book; addedLabel: string | null}>,
        lastCatalogedDate: 'Never',
        orderedBookIds: [] as string[],
      };
    }

    let latestTime = 0;
    const withTimestamps = books.map(book => {
      const addedAtMs = getFirestoreTime(book.addedAt) || 0;
      if (addedAtMs > latestTime) {
        latestTime = addedAtMs;
      }
      return {book, addedAtMs};
    });

    withTimestamps.sort((a, b) => b.addedAtMs - a.addedAtMs);

    return {
      recentEntries: withTimestamps.slice(0, 6).map(entry => ({
        book: entry.book,
        addedLabel:
          entry.addedAtMs > 0
            ? new Intl.DateTimeFormat('en-US', {
                month: 'short',
                day: 'numeric',
              }).format(new Date(entry.addedAtMs))
            : null,
      })),
      lastCatalogedDate:
        latestTime > 0 ? formatShortDate(latestTime) : 'Unknown',
      orderedBookIds: books.map(b => b.id),
    };
  }, [books]);

  return (
    <div className="layout-page-content space-y-8 sm:space-y-10">
      {books.length === 0 ? (
        canEdit ? (
          /* 3-Path Empty Library Cataloging Atelier */
          <section
            aria-label="Catalog your first books"
            data-testid="empty-library-atelier"
            className="bento-card p-6 sm:p-8 space-y-7 bg-gradient-to-br from-surface-container-low/80 via-surface to-surface mt-2"
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-5 pb-6 border-b border-outline-variant/50">
              <div className="flex items-start gap-4">
                <div className="hidden sm:flex w-16 h-16 rounded-xl bg-surface-container border border-outline-variant/50 items-center justify-center shrink-0">
                  <BookshelfBookendsIllustration className="w-14 h-12" />
                </div>
                <div className="space-y-1.5">
                  <span className="metadata-eyebrow text-tertiary">
                    New Collection · 0 Books
                  </span>
                  <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-on-surface text-balance">
                    Ready for Its First Books
                  </h2>
                  <p className="font-sans text-xs sm:text-sm text-on-surface-variant max-w-2xl leading-relaxed text-pretty">
                    Add books by photographing a shelf, scanning ISBN barcodes,
                    searching global catalogs, or importing a
                    spreadsheet—covers, story places, and historical eras enrich
                    automatically.
                  </p>
                </div>
              </div>

              <Button
                type="button"
                disabled={!isOnline}
                title={!isOnline ? 'Unavailable while offline' : undefined}
                onClick={() =>
                  onAddBook
                    ? onAddBook()
                    : void navigate(
                        `/library/${encodeURIComponent(library.id)}/add`,
                      )
                }
                className="min-h-[42px] px-5 font-sans text-xs sm:text-sm font-semibold rounded-lg shadow-xs shrink-0 self-start md:self-center gap-1.5 disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                <span>Add Your First Book</span>
              </Button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5 items-stretch">
              <article className="flex flex-col justify-between p-5 rounded-xl bg-surface border border-outline-variant/50 space-y-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] uppercase tracking-wider text-tertiary font-semibold tabular-nums">
                      01 · Optical Shelf Scan
                    </span>
                    <ShelfViewfinderIllustration className="w-12 h-10 shrink-0" />
                  </div>
                  <h3 className="font-display text-base sm:text-lg font-semibold text-on-surface">
                    Snap a Bookshelf Photo
                  </h3>
                  <p className="font-sans text-xs text-on-surface-variant leading-relaxed text-pretty">
                    Photograph an entire physical shelf at once and let optical
                    spine detection extract every title and author in seconds.
                  </p>
                </div>
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!isOnline}
                    onClick={() =>
                      void navigate(
                        `/library/${encodeURIComponent(library.id)}/add?tab=camera`,
                      )
                    }
                    className="min-h-[36px] px-3.5 rounded-lg font-sans text-xs font-semibold gap-1.5 disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5 text-tertiary" />
                    <span>Capture Shelf Photo</span>
                  </Button>
                </div>
              </article>

              <article className="flex flex-col justify-between p-5 rounded-xl bg-surface border border-outline-variant/50 space-y-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] uppercase tracking-wider text-tertiary font-semibold tabular-nums">
                      02 · Search &amp; Barcode
                    </span>
                    <MagnifyingBookmarkIllustration className="w-12 h-10 shrink-0" />
                  </div>
                  <h3 className="font-display text-base sm:text-lg font-semibold text-on-surface">
                    Search or Scan ISBN
                  </h3>
                  <p className="font-sans text-xs text-on-surface-variant leading-relaxed text-pretty">
                    Look up any edition by title, author, or live camera ISBN
                    barcode scanner with instant jacket previews.
                  </p>
                </div>
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!isOnline}
                    onClick={() =>
                      onAddBook
                        ? onAddBook()
                        : void navigate(
                            `/library/${encodeURIComponent(library.id)}/add?tab=search`,
                          )
                    }
                    className="min-h-[36px] px-3.5 rounded-lg font-sans text-xs font-semibold gap-1.5 disabled:opacity-50"
                  >
                    <Search className="w-3.5 h-3.5 text-primary" />
                    <span>Search or Scan</span>
                  </Button>
                </div>
              </article>

              <article className="flex flex-col justify-between p-5 rounded-xl bg-surface border border-outline-variant/50 space-y-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] uppercase tracking-wider text-tertiary font-semibold tabular-nums">
                      03 · Archive Upload
                    </span>
                    <ArchivalLedgerImportIllustration className="w-12 h-10 shrink-0" />
                  </div>
                  <h3 className="font-display text-base sm:text-lg font-semibold text-on-surface">
                    Import CSV or Goodreads
                  </h3>
                  <p className="font-sans text-xs text-on-surface-variant leading-relaxed text-pretty">
                    Bring over an existing Goodreads export, StoryGraph archive,
                    or custom CSV spreadsheet in one clean batch.
                  </p>
                </div>
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!isOnline}
                    onClick={() =>
                      void navigate(
                        `/library/${encodeURIComponent(library.id)}/add?tab=csv`,
                      )
                    }
                    className="min-h-[36px] px-3.5 rounded-lg font-sans text-xs font-semibold gap-1.5 disabled:opacity-50"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-primary" />
                    <span>Import CSV</span>
                  </Button>
                </div>
              </article>
            </div>

            <div className="pt-5 border-t border-outline-variant/50 flex flex-wrap items-center justify-between gap-3 text-xs text-on-surface-variant">
              <span className="metadata-eyebrow flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-tertiary" />
                <span>Unlocks Automatically With Your Books</span>
              </span>
              <span className="font-sans text-xs text-on-surface-variant">
                World Map · Historical Timeline · Thematic Constellations ·
                Daily Shelf Spotlight
              </span>
            </div>
          </section>
        ) : (
          <div className="max-w-xl mx-auto py-14 px-8 text-center flex flex-col items-center gap-5 bg-surface border border-outline-variant/50 rounded-2xl mt-4">
            <BookshelfBookendsIllustration className="w-20 h-16" />
            <div className="space-y-1.5">
              <h2 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-on-surface">
                No Books Shelved Here Yet
              </h2>
              <p className="font-sans text-sm text-on-surface-variant max-w-md mx-auto leading-relaxed">
                Once {toTitleCase(library.ownerName || 'the owner')} adds books
                to {toTitleCase(library.name)}, they will appear here.
              </p>
            </div>
          </div>
        )
      ) : (
        <div className="space-y-9 sm:space-y-10">
          {/* 1. Active Nightstand (when reading from this shelf) + Waiting on This Shelf Spotlight + Shelf Reading Ledger */}
          <section aria-label="Shelf reading pulse and spotlight">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="section-heading">
                  {readingBooks.length > 0
                    ? 'Reading Pulse & Shelf Spotlight'
                    : 'Shelf Spotlight'}
                </h2>
                <p className="section-subheading">
                  {readingBooks.length > 0
                    ? 'Open on your nightstand now alongside an unread gem waiting on this shelf'
                    : 'An unread edition waiting on this shelf, chosen fresh each day'}
                </p>
              </div>
            </div>

            <div className="space-y-5 sm:space-y-6">
              {readingBooks.length > 0 ? (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-stretch">
                  <div className="lg:col-span-6 flex flex-col">
                    <CurrentlyReadingCard
                      readingBooks={readingBooks}
                      defaultLibrary={{id: library.id, name: library.name}}
                      showLibraryProvenance={false}
                      onStatusChange={handleReadingStatusChange}
                      onOpenReadingLists={() => handleSelectStatus('reading')}
                      fromPath={location.pathname + location.search}
                    />
                  </div>
                  <div className="lg:col-span-6 flex flex-col">
                    <ShelfUnreadSpotlightCard
                      books={books}
                      libraryId={library.id}
                      libraryName={library.name}
                      orderedBookIds={orderedBookIds}
                      onStatusChange={
                        user ? handleReadingStatusChange : undefined
                      }
                      onSelectAuthor={handleSelectAuthor}
                    />
                  </div>
                </div>
              ) : (
                <ShelfUnreadSpotlightCard
                  books={books}
                  libraryId={library.id}
                  libraryName={library.name}
                  orderedBookIds={orderedBookIds}
                  onStatusChange={user ? handleReadingStatusChange : undefined}
                  onSelectAuthor={handleSelectAuthor}
                />
              )}

              {/* 2. Shelf Reading Ledger & Progress Bar */}
              {user && (
                <ShelfReadingProgressCard
                  books={books}
                  libraryId={library.id}
                  onSelectStatus={handleSelectStatus}
                />
              )}
            </div>
          </section>

          {/* 3. Shelf Signature Grid: Books by Genre (6 cols) + Most-Collected Authors (6 cols) */}
          <section aria-label="Collection signature">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="section-heading">Collection Signature</h2>
                <p className="section-subheading">
                  The genres and voices that define {toTitleCase(library.name)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-5 sm:gap-6 items-stretch">
              <div className="md:col-span-6 flex flex-col">
                <GenreBreakdownCard
                  books={books}
                  eyebrow="Books by Genre"
                  headerRight={`Last added: ${lastCatalogedDate}`}
                  onSelectGenre={handleSelectGenre}
                />
              </div>
              <div className="md:col-span-6 flex flex-col">
                <TopAuthorsCard
                  books={books}
                  onSelectAuthor={handleSelectAuthor}
                />
              </div>
            </div>
          </section>

          {/* 4. Unboxed "Recently Added" Cover Plinth Row */}
          {recentEntries.length > 0 && (
            <section aria-label="Recent Acquisitions">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="section-heading">Recently Shelved</h2>
                  <p className="section-subheading">
                    Latest editions added to this collection
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setCurrentTab('collection')}
                  className="text-xs font-sans font-semibold text-primary hover:text-primary/80 flex items-center gap-1 group min-h-[34px] px-2.5 py-1.5"
                >
                  <span>
                    Browse All{' '}
                    {typeof library.bookCount === 'number'
                      ? Math.max(books.length, library.bookCount)
                      : books.length}{' '}
                    Books
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                </Button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-4 sm:gap-5">
                {recentEntries.map(({book, addedLabel}) => (
                  <article
                    key={book.id}
                    onMouseEnter={handlePrewarmBookDetails}
                    onFocus={handlePrewarmBookDetails}
                    onTouchStart={handlePrewarmBookDetails}
                    onClick={() =>
                      navigateWithCoverTransition({
                        navigate,
                        libraryId: library.id,
                        bookId: book.id,
                        originSurface: 'library-recent',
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
                      })
                    }
                    className="group flex flex-col cursor-pointer min-w-0"
                  >
                    <SharedCoverFrame
                      surface="library-recent"
                      libraryId={library.id}
                      bookId={book.id}
                      className="relative aspect-[2/3] w-full rounded-lg overflow-hidden bg-surface-container mb-2.5 border border-outline-variant/55 book-cover-shadow"
                    >
                      <ArchivalCoverImage
                        src={book.coverUrl}
                        alt={book.title}
                        author={book.author}
                        variant="compact"
                        showSpineHighlight={true}
                        className="w-full h-full"
                        imgClassName="group-hover:scale-[1.03] transition-transform duration-300"
                      />
                    </SharedCoverFrame>
                    <h4 className="card-title-editorial truncate group-hover:text-primary transition-colors">
                      {toTitleCase(book.title)}
                    </h4>
                    <p className="font-sans text-xs text-on-surface-variant truncate mt-0.5">
                      {toTitleCase(book.author)}
                    </p>
                    {addedLabel && (
                      <span className="font-mono tabular-nums text-[11px] text-on-surface-variant mt-0.5">
                        Added {addedLabel}
                      </span>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* 5. Spatial & Thematic Perspectives */}
          <ExplorePerspectivesStrip
            books={books}
            basePath={`/library/${library.id}`}
            heading="Explore The Collection"
            subtitle="Explore your books across history, geography, and theme"
            ariaLabel="Explore Collection Visualizers"
            showReadSwipe={true}
            currentUserId={user?.uid}
          />
        </div>
      )}
    </div>
  );
}
