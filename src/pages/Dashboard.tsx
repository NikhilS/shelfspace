import {Suspense, lazy, useCallback, useEffect, useMemo, useState} from 'react';
import {motion} from 'motion/react';
import {useAuth} from '../stores/authStore';
import {useAppStore} from '../stores/appStore';
import {Navigate, useNavigate, useSearchParams} from 'react-router-dom';
import {Plus, RefreshCw, Search, LayoutDashboard, BookOpen} from 'lucide-react';
import {trpc} from '../lib/trpc';
import {PullToSyncContainer} from '../components/layout/PullToSyncContainer';
import {
  BookshelfBookendsIllustration,
  FallenBookendIllustration,
} from '@/components/ui/empty-state-illustrations';
import {formatCompactNumber} from '../lib/utils';
import {ErrorBoundary} from '../components/layout/ErrorBoundary';
import {useLibraries} from './dashboard/useLibraries';
import {
  useReadingShelf,
  type ShelfFilterTab,
} from './dashboard/useReadingShelf';
import {LibraryCard} from './dashboard/LibraryCard';
import {LibrarySkeleton} from './dashboard/LibrarySkeleton';
import {LibraryFilterControls} from './dashboard/LibraryFilterControls';
import {ReadingBento} from '../components/book/ReadingBento';
import {useBookFilters} from '../hooks/useBookFilters';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {useAppPermissions} from '../hooks/useAppPermissions';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {
  getTabAriaProps,
  getTabPanelAriaProps,
  handleTablistKeyDown,
} from '../lib/tablistA11y';
import {
  prefersReducedMotion,
  useCoverTransitionStore,
} from '../stores/coverTransitionStore';

type OwnershipFilter = 'all' | 'owned' | 'unowned';
type DashboardWorkspaceTab = 'overview' | 'collection';

const READING_SHELF_TABS: Array<{id: ShelfFilterTab; label: string}> = [
  {id: 'all', label: 'All Tracked'},
  {id: 'reading', label: 'Currently Reading'},
  {id: 'want_to_read', label: 'Want to Read'},
  {id: 'finished', label: 'Read'},
  {id: 'abandoned', label: 'Abandoned'},
];
const READING_SHELF_TAB_IDS: readonly ShelfFilterTab[] = READING_SHELF_TABS.map(
  tab => tab.id,
);
const DASHBOARD_SHELF_TAB_PREFIX = 'dashboard-shelf-status';
const DASHBOARD_WORKSPACE_TAB_IDS: readonly DashboardWorkspaceTab[] = [
  'overview',
  'collection',
];
const DASHBOARD_WORKSPACE_TAB_PREFIX = 'reading-room-workspace';

const EMPTY_SELECTED_BOOKS = new Set<string>();
const NOOP = () => {};
const TAB_SPRING = {type: 'spring' as const, stiffness: 500, damping: 38};
const RETURN_SETTLE_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

function loadLibraryCollectionModule() {
  return import('./library/LibraryCollection');
}

const LazyLibraryCollection = lazy(() =>
  loadLibraryCollectionModule().then(m => ({default: m.LibraryCollection})),
);
const LazyCreateLibraryDialog = lazy(() =>
  import('./dashboard/CreateLibraryDialog').then(m => ({
    default: m.CreateLibraryDialog,
  })),
);
const LazyQuickAddBookDialog = lazy(() =>
  import('../components/book/QuickAddBookDialog').then(m => ({
    default: m.QuickAddBookDialog,
  })),
);
const LazyReadingListsDialog = lazy(() =>
  import('./dashboard/ReadingListsDialog').then(m => ({
    default: m.ReadingListsDialog,
  })),
);

export function Dashboard() {
  const {user} = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const utils = trpc.useUtils();
  const {isAdmin} = useAppPermissions();
  const isOnline = useOnlineStatus();
  const isReturningFromLibrary = useCoverTransitionStore(
    state => state.activeLibraryTransition?.phase === 'to-home',
  );
  const shouldAnimateReturn = isReturningFromLibrary && !prefersReducedMotion();
  const {
    libraries,
    isLoading,
    error,
    refetch,
    isSubmitting,
    createLibrary,
    scopes,
    toggleScope,
  } = useLibraries();
  const {
    allItems,
    unreadLibraryBooks,
    counts: shelfCounts,
    isLoading: isLoadingShelf,
    updateItemStatus,
  } = useReadingShelf();

  const setReadingRoomFilteredBooks = useAppStore(
    state => state.setReadingRoomFilteredBooks,
  );
  const [isCreating, setIsCreating] = useState(false);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [quickAddStatus, setQuickAddStatus] = useState<
    'want_to_read' | 'reading' | 'finished' | 'abandoned'
  >('want_to_read');

  // Reading Shelf status & ownership filters for the shared "All Books" workspace tab
  const [collectionShelfTab, setCollectionShelfTab] =
    useState<ShelfFilterTab>('all');
  const [ownershipFilter, setOwnershipFilter] =
    useState<OwnershipFilter>('all');

  const [listsModalState, setListsModalState] = useState<{
    isOpen: boolean;
    initialTab: ShelfFilterTab;
    initialGenre: string | null;
  }>({
    isOpen: false,
    initialTab: 'all',
    initialGenre: null,
  });

  // Scoped books for the shared "All Books" collection view
  const shelfFilteredBooks = useMemo(() => {
    return allItems.filter(item => {
      if (
        collectionShelfTab !== 'all' &&
        item.readingStatus !== collectionShelfTab
      ) {
        return false;
      }
      if (ownershipFilter === 'owned') {
        return item.ownershipStatus === 'owned' && !item.isVirtual;
      }
      if (ownershipFilter === 'unowned') {
        return item.ownershipStatus === 'unowned' || item.isVirtual;
      }
      return true;
    });
  }, [allItems, collectionShelfTab, ownershipFilter]);

  // Shared collection filter/sort/viewMode hook (powers Overview | All Books tabs)
  const filters = useBookFilters(shelfFilteredBooks);

  // Sync active filtered collection slice into appStore so opening Export from Profile offers "Current Filter"
  useEffect(() => {
    if (
      filters.currentTab === 'collection' &&
      filters.sortedBooks.length > 0 &&
      filters.sortedBooks.length !== allItems.length
    ) {
      setReadingRoomFilteredBooks(filters.sortedBooks);
    } else {
      setReadingRoomFilteredBooks(null);
    }
  }, [
    filters.currentTab,
    filters.sortedBooks,
    allItems.length,
    setReadingRoomFilteredBooks,
  ]);

  useEffect(() => {
    return () => {
      setReadingRoomFilteredBooks(null);
    };
  }, [setReadingRoomFilteredBooks]);

  const openAllBooksOnShelf = useCallback(
    (
      initialTab: ShelfFilterTab = 'all',
      initialGenre: string | null = null,
    ) => {
      setCollectionShelfTab(initialTab);
      if (initialGenre !== null) {
        filters.selectGenreAndGoToCollection(initialGenre);
      } else {
        filters.setFilterGenre('');
        filters.setCurrentTab('collection');
      }
    },
    [filters],
  );

  const shelfParam = searchParams.get('shelf');
  useEffect(() => {
    if (!shelfParam) {
      return;
    }
    const validTabs: ShelfFilterTab[] = [
      'all',
      'reading',
      'want_to_read',
      'finished',
      'abandoned',
    ];
    if (validTabs.includes(shelfParam as ShelfFilterTab)) {
      openAllBooksOnShelf(shelfParam as ShelfFilterTab);
    }
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('shelf');
    setSearchParams(nextParams, {replace: true});
  }, [shelfParam, searchParams, setSearchParams, openAllBooksOnShelf]);

  const handlePullSync = useCallback(async () => {
    await Promise.all([
      Promise.resolve(refetch?.()),
      Promise.resolve(utils?.library?.list?.invalidate?.()),
      Promise.resolve(utils?.readingTracker?.getShelf?.invalidate?.()),
      Promise.resolve(
        utils?.readingTracker?.getUnreadLibraryBooks?.invalidate?.(),
      ),
    ]);
  }, [refetch, utils]);

  const openTrackBookDialog = (
    defaultShelf:
      'want_to_read' | 'reading' | 'finished' | 'abandoned' = 'want_to_read',
  ) => {
    setQuickAddStatus(defaultShelf);
    setIsQuickAddOpen(true);
  };

  const libraryList = Array.isArray(libraries)
    ? libraries
    : libraries &&
        typeof libraries === 'object' &&
        'libraries' in libraries &&
        Array.isArray((libraries as {libraries: unknown}).libraries)
      ? (libraries as {libraries: typeof libraries}).libraries
      : [];

  if (!user) {
    return <Navigate to="/login" />;
  }

  const readerName =
    user.displayName?.split(' ')[0] || user.email?.split('@')[0] || 'Reader';

  // Reading Status + Ownership filter bar injected into the top of the shared LibraryCollection card
  const readingCollectionHeaderSlot = (
    <div className="pb-2.5 border-b border-outline-variant/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <div
        className="flex items-center gap-1 p-1 bg-surface-container rounded-lg border border-outline-variant/50 overflow-x-auto hide-scrollbar"
        role="tablist"
        aria-label="Filter tracked books by reading status"
      >
        {READING_SHELF_TABS.map(tab => {
          const isActive = collectionShelfTab === tab.id;
          const count = shelfCounts[tab.id] ?? 0;
          return (
            <button
              key={tab.id}
              type="button"
              {...getTabAriaProps(DASHBOARD_SHELF_TAB_PREFIX, tab.id, isActive)}
              onClick={() => setCollectionShelfTab(tab.id)}
              onKeyDown={e =>
                handleTablistKeyDown(
                  e,
                  READING_SHELF_TAB_IDS,
                  collectionShelfTab,
                  setCollectionShelfTab,
                  {prefix: DASHBOARD_SHELF_TAB_PREFIX},
                )
              }
              className={`relative px-3 py-1.5 rounded-md text-xs font-sans font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 cursor-pointer ${
                isActive
                  ? 'text-primary font-semibold'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId="dashboard-shelf-status-pill"
                  transition={TAB_SPRING}
                  className="absolute inset-0 rounded-md bg-surface shadow-2xs border border-outline-variant/50"
                  aria-hidden="true"
                />
              )}
              <span className="relative z-10">{tab.label}</span>
              <span
                className={`relative z-10 font-mono tabular-nums text-[11px] ${
                  isActive ? 'text-tertiary' : 'text-on-surface-variant/80'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <div
        className="flex items-center gap-1 p-1 bg-surface-container rounded-lg border border-outline-variant/50 self-start sm:self-auto shrink-0"
        role="group"
        aria-label="Filter by book ownership"
      >
        {(
          [
            {id: 'all', label: 'All'},
            {id: 'owned', label: 'In Libraries'},
            {id: 'unowned', label: 'Un-owned'},
          ] as Array<{id: OwnershipFilter; label: string}>
        ).map(opt => {
          const isActive = ownershipFilter === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setOwnershipFilter(opt.id)}
              className={`relative px-2.5 py-1 rounded-md text-xs font-sans font-medium transition-colors cursor-pointer ${
                isActive
                  ? 'text-on-surface font-semibold'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId="dashboard-ownership-pill"
                  transition={TAB_SPRING}
                  className="absolute inset-0 rounded-md bg-surface shadow-2xs border border-outline-variant/50"
                />
              )}
              <span className="relative z-10">{opt.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <motion.div
      initial={shouldAnimateReturn ? {opacity: 0.92} : false}
      animate={{opacity: 1}}
      transition={{duration: 0.14, ease: RETURN_SETTLE_EASE}}
      onAnimationComplete={() => {
        if (
          useCoverTransitionStore.getState().activeLibraryTransition?.phase ===
          'to-home'
        ) {
          useCoverTransitionStore.getState().completeLibraryTransition();
        }
      }}
      className="flex-1 flex flex-col min-w-0 h-full w-full"
    >
      <PullToSyncContainer disabled={!isOnline} onSync={handlePullSync}>
        <div className="layout-page-content space-y-12">
          {/* Tier 1: Personal Reading Room (Curated Bento Experience + Shared Workspace Tabs) */}
          <section aria-labelledby="reading-room-heading" className="space-y-6">
            <div className="layout-header border-none pb-0 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
              <div>
                <span className="metadata-eyebrow block mb-1">
                  Your Reading Life
                </span>
                <h1 id="reading-room-heading" className="layout-header-title">
                  {readerName}&apos;s Reading Room
                </h1>
                <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-on-surface-variant mt-1.5 font-sans">
                  <button
                    type="button"
                    onClick={() => openAllBooksOnShelf('reading')}
                    className="hover:text-primary transition-colors cursor-pointer"
                  >
                    <strong className="font-mono tabular-nums text-on-surface">
                      {shelfCounts.reading}
                    </strong>{' '}
                    Currently Reading
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => openAllBooksOnShelf('want_to_read')}
                    className="hover:text-primary transition-colors cursor-pointer"
                  >
                    <strong className="font-mono tabular-nums text-on-surface">
                      {shelfCounts.want_to_read}
                    </strong>{' '}
                    Want to Read
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => openAllBooksOnShelf('finished')}
                    className="hover:text-primary transition-colors cursor-pointer"
                  >
                    <strong className="font-mono tabular-nums text-on-surface">
                      {shelfCounts.finished}
                    </strong>{' '}
                    Read
                  </button>
                </div>
              </div>

              {/* Shared Workspace Mode Switcher (Overview | All Books — No Shelf Care) + Track a Book CTA */}
              <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto shrink-0">
                <div
                  className="flex items-center gap-1 p-1 bg-surface-container rounded-lg border border-outline-variant/60 text-xs font-sans font-medium shrink-0"
                  role="tablist"
                  aria-label="Reading Room Workspace View"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    {...getTabAriaProps(
                      DASHBOARD_WORKSPACE_TAB_PREFIX,
                      'overview',
                      filters.currentTab === 'overview',
                    )}
                    onClick={() => filters.setCurrentTab('overview')}
                    onKeyDown={e =>
                      handleTablistKeyDown(
                        e,
                        DASHBOARD_WORKSPACE_TAB_IDS,
                        filters.currentTab === 'collection'
                          ? 'collection'
                          : 'overview',
                        filters.setCurrentTab,
                        {prefix: DASHBOARD_WORKSPACE_TAB_PREFIX},
                      )
                    }
                    className={`relative flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 h-8 rounded-md transition-colors hover:bg-transparent ${
                      filters.currentTab === 'overview'
                        ? 'text-primary font-semibold'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {filters.currentTab === 'overview' && (
                      <motion.span
                        layoutId="dashboard-workspace-tab-pill"
                        transition={TAB_SPRING}
                        className="absolute inset-0 rounded-md bg-surface shadow-2xs border border-outline-variant/50"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-1.5 sm:gap-2">
                      <LayoutDashboard
                        className="w-3.5 h-3.5 shrink-0"
                        strokeWidth={1.75}
                      />
                      <span>Overview</span>
                    </span>
                  </Button>

                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    {...getTabAriaProps(
                      DASHBOARD_WORKSPACE_TAB_PREFIX,
                      'collection',
                      filters.currentTab === 'collection',
                    )}
                    onMouseEnter={() => {
                      void loadLibraryCollectionModule();
                    }}
                    onFocus={() => {
                      void loadLibraryCollectionModule();
                    }}
                    onClick={() => filters.setCurrentTab('collection')}
                    onKeyDown={e =>
                      handleTablistKeyDown(
                        e,
                        DASHBOARD_WORKSPACE_TAB_IDS,
                        filters.currentTab === 'collection'
                          ? 'collection'
                          : 'overview',
                        filters.setCurrentTab,
                        {prefix: DASHBOARD_WORKSPACE_TAB_PREFIX},
                      )
                    }
                    className={`relative flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 h-8 rounded-md transition-colors hover:bg-transparent ${
                      filters.currentTab === 'collection'
                        ? 'text-primary font-semibold'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {filters.currentTab === 'collection' && (
                      <motion.span
                        layoutId="dashboard-workspace-tab-pill"
                        transition={TAB_SPRING}
                        className="absolute inset-0 rounded-md bg-surface shadow-2xs border border-outline-variant/50"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-1.5 sm:gap-2">
                      <BookOpen
                        className="w-3.5 h-3.5 shrink-0"
                        strokeWidth={1.75}
                      />
                      <span>All Books</span>
                      <Badge
                        variant="outline"
                        size="sm"
                        className="ml-0.5 px-1.5 py-0 font-mono tabular-nums text-[10px] font-semibold bg-surface-container-high/80 text-on-surface border-transparent rounded-sm"
                      >
                        {formatCompactNumber(shelfCounts.all)}
                      </Badge>
                    </span>
                  </Button>
                </div>

                <Button
                  type="button"
                  disabled={!isOnline}
                  title={!isOnline ? 'Unavailable while offline' : undefined}
                  onClick={() => openTrackBookDialog('want_to_read')}
                  className="flex items-center gap-2 min-h-[40px] px-4 sm:px-5 bg-primary text-on-primary font-sans font-semibold rounded-lg hover:bg-primary/90 shadow-xs transition-all whitespace-nowrap disabled:opacity-50"
                >
                  <Search className="w-4 h-4 stroke-[2.25]" />
                  <span>Find a Book</span>
                </Button>
              </div>
            </div>

            <div
              {...getTabPanelAriaProps(
                DASHBOARD_WORKSPACE_TAB_PREFIX,
                filters.currentTab === 'collection' ? 'collection' : 'overview',
              )}
            >
              {isLoadingShelf ? (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-5 sm:gap-6">
                  <div className="md:col-span-7 h-72 rounded-xl bg-surface-container/70 border border-outline-variant/40 animate-pulse" />
                  <div className="md:col-span-5 h-72 rounded-xl bg-surface-container/70 border border-outline-variant/40 animate-pulse" />
                  <div className="md:col-span-5 h-56 rounded-xl bg-surface-container/70 border border-outline-variant/40 animate-pulse" />
                  <div className="md:col-span-7 h-56 rounded-xl bg-surface-container/70 border border-outline-variant/40 animate-pulse" />
                </div>
              ) : filters.currentTab === 'collection' ? (
                /* Shared All Books Tab (LibraryCollection + LibraryShelf with Reading Status & Ownership filters) */
                <div className="pt-1">
                  <Suspense
                    fallback={
                      <div className="h-96 rounded-xl bg-surface-container/60 border border-outline-variant/40 animate-pulse" />
                    }
                  >
                    <LazyLibraryCollection
                      libraryId={`virtual_${user.uid}`}
                      books={shelfFilteredBooks}
                      sortedBooks={filters.sortedBooks}
                      searchQuery={filters.searchQuery}
                      setSearchQuery={filters.setSearchQuery}
                      sortBy={filters.sortBy}
                      setSortBy={filters.setSortBy}
                      sortOrder={filters.sortOrder}
                      setSortOrder={filters.setSortOrder}
                      viewMode={filters.viewMode}
                      setViewMode={filters.setViewMode}
                      isFiltersOpen={filters.isFiltersOpen}
                      setIsFiltersOpen={filters.setIsFiltersOpen}
                      filterGenre={filters.filterGenre}
                      setFilterGenre={filters.setFilterGenre}
                      filterSubgenre={filters.filterSubgenre}
                      setFilterSubgenre={filters.setFilterSubgenre}
                      activeSubgenres={filters.activeSubgenres}
                      filterAuthor={filters.filterAuthor}
                      setFilterAuthor={filters.setFilterAuthor}
                      filterYearMin={filters.filterYearMin}
                      setFilterYearMin={filters.setFilterYearMin}
                      filterYearMax={filters.filterYearMax}
                      setFilterYearMax={filters.setFilterYearMax}
                      availableGenres={filters.availableGenres}
                      availableAuthors={filters.availableAuthors}
                      clearFilters={() => {
                        filters.clearFilters();
                        setCollectionShelfTab('all');
                        setOwnershipFilter('all');
                      }}
                      canEdit={false}
                      selectedBooks={EMPTY_SELECTED_BOOKS}
                      toggleBookSelection={NOOP}
                      toggleAllBooks={NOOP}
                      handleSort={filters.setSortBy}
                      user={user}
                      navigate={navigate}
                      headerSlot={readingCollectionHeaderSlot}
                      resultsPanelProps={getTabPanelAriaProps(
                        DASHBOARD_SHELF_TAB_PREFIX,
                        collectionShelfTab,
                      )}
                      emptyTitle="No Books on This Shelf Yet"
                      emptyDescription="Search for a title or pick one from your libraries to start tracking your reading."
                      onEmptyAction={
                        isOnline
                          ? () => openTrackBookDialog('want_to_read')
                          : undefined
                      }
                      emptyActionLabel="Find a Book"
                      disablePaddingTop
                    />
                  </Suspense>
                </div>
              ) : (
                <ReadingBento
                  mode="personal-reading"
                  books={allItems}
                  unreadLibraryBooks={unreadLibraryBooks}
                  librariesCount={libraryList.length}
                  primaryLibraryId={libraryList[0]?.id}
                  onCreateLibrary={() => setIsCreating(true)}
                  isLoading={isLoadingShelf}
                  onStatusChange={updateItemStatus}
                  onTrackBook={openTrackBookDialog}
                  onOpenShelf={openAllBooksOnShelf}
                />
              )}
            </div>
          </section>

          {/* Tier 2: Compact Libraries Section (On the Overview Tab) */}
          {filters.currentTab === 'overview' && (
            <section
              aria-labelledby="libraries-section-heading"
              className="pt-10 border-t border-outline-variant/60 space-y-5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <span className="metadata-eyebrow block mb-0.5">
                    Owned &amp; Shared Collections
                  </span>
                  <h2
                    id="libraries-section-heading"
                    className="font-serif text-2xl font-semibold tracking-tight text-on-surface"
                  >
                    Libraries
                  </h2>
                  <p className="font-sans text-xs sm:text-sm text-on-surface-variant mt-0.5">
                    Your home bookshelves and collections shared with friends
                    and family.
                  </p>
                </div>
                {isLoading ? (
                  <div className="h-[40px] w-36 bg-surface-variant/40 rounded-lg self-start sm:self-auto animate-pulse shrink-0" />
                ) : (
                  <Button
                    variant="outline"
                    disabled={!isOnline}
                    title={!isOnline ? 'Unavailable while offline' : undefined}
                    onClick={() => setIsCreating(true)}
                    className="flex items-center gap-2 min-h-[40px] px-4 font-sans font-semibold rounded-lg self-start sm:self-auto transition-all whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create Library</span>
                  </Button>
                )}
              </div>

              {/* 3-State Filter Controls for User & Admin Scopes */}
              <LibraryFilterControls
                scopes={scopes}
                onToggleScope={toggleScope}
                isAdmin={isAdmin}
                totalCount={libraryList.length}
              />

              <ErrorBoundary name="Dashboard Libraries">
                {isLoading ? (
                  <LibrarySkeleton />
                ) : error ? (
                  <div
                    role="alert"
                    className="py-12 px-6 bg-surface-container-low rounded-lg border border-error/30 shadow-elevation-1 text-center max-w-2xl mx-auto"
                  >
                    <FallenBookendIllustration className="mx-auto mb-3" />
                    <h3 className="font-serif text-lg font-semibold text-on-surface mb-2">
                      {!isOnline
                        ? 'Libraries Not Cached Offline Yet'
                        : 'Unable to Load Libraries'}
                    </h3>
                    <p className="font-sans text-sm text-on-surface-variant leading-relaxed mb-6 break-words">
                      {!isOnline
                        ? 'Connect to the internet once to sync your libraries for offline browsing.'
                        : error instanceof Error
                          ? error.message
                          : 'An unexpected server error occurred while fetching your libraries.'}
                    </p>
                    <Button
                      disabled={!isOnline}
                      title={
                        !isOnline ? 'Unavailable while offline' : undefined
                      }
                      onClick={() => void refetch?.()}
                      variant="outline"
                      className="mx-auto flex items-center gap-2 rounded-lg font-sans font-semibold disabled:opacity-50"
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span>Retry</span>
                    </Button>
                  </div>
                ) : libraryList.length === 0 && !isCreating ? (
                  <div
                    data-testid="empty-libraries-guide"
                    className="py-10 px-6 sm:px-8 bg-surface-container-low rounded-xl border border-outline-variant/40 space-y-6"
                  >
                    <div className="text-center max-w-lg mx-auto">
                      <BookshelfBookendsIllustration className="mx-auto mb-3" />
                      <h3 className="empty-state-title">
                        {scopes.includes('all')
                          ? 'No Libraries Created Yet'
                          : scopes.length === 1 && scopes[0] === 'shared'
                            ? 'No Shared Libraries Yet'
                            : scopes.length === 1 && scopes[0] === 'owned'
                              ? 'No Personal Libraries Yet'
                              : 'No Libraries Yet'}
                      </h3>
                      <p className="empty-state-description mt-1">
                        {scopes.includes('all')
                          ? 'No libraries have been set up across the workspace yet.'
                          : scopes.length === 1 && scopes[0] === 'shared'
                            ? 'When friends or family share a library with you, it will appear here.'
                            : scopes.length === 1 && scopes[0] === 'owned'
                              ? 'Create a library to organize the physical or digital books you own.'
                              : 'Create a library to catalog the physical or digital books on your shelves.'}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-3xl mx-auto text-left">
                      <div className="p-4 rounded-xl bg-surface border border-outline-variant/50 flex flex-col justify-between gap-3">
                        <div className="space-y-1">
                          <span className="font-mono text-[10px] uppercase tracking-wider text-tertiary font-semibold">
                            Personal Collection
                          </span>
                          <h4 className="font-serif text-sm sm:text-base font-semibold text-on-surface">
                            Catalog Your Home Bookshelves
                          </h4>
                          <p className="font-sans text-xs text-on-surface-variant leading-relaxed">
                            Create a library and add books by snapping a photo
                            of your shelf, scanning ISBN barcodes, or searching
                            by title.
                          </p>
                        </div>
                        {(!scopes.includes('shared') ||
                          scopes.includes('owned')) && (
                          <div>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!isOnline}
                              title={
                                !isOnline
                                  ? 'Unavailable while offline'
                                  : undefined
                              }
                              onClick={() => setIsCreating(true)}
                              className="flex items-center gap-2 h-9 px-4 rounded-lg font-sans text-xs font-semibold disabled:opacity-50"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Create Your First Library</span>
                            </Button>
                          </div>
                        )}
                      </div>

                      <div className="p-4 rounded-xl bg-surface border border-outline-variant/50 flex flex-col justify-between gap-3">
                        <div className="space-y-1">
                          <span className="font-mono text-[10px] uppercase tracking-wider text-tertiary font-semibold">
                            Shared Shelves
                          </span>
                          <h4 className="font-serif text-sm sm:text-base font-semibold text-on-surface">
                            Browse Friends &amp; Family Libraries
                          </h4>
                          <p className="font-sans text-xs text-on-surface-variant leading-relaxed">
                            When someone shares their library with{' '}
                            <span className="font-mono text-on-surface">
                              {user.email || 'your email'}
                            </span>
                            , it appears here automatically and feeds your{' '}
                            <em>Have You Read It?</em> swipe deck.
                          </p>
                        </div>
                        <span className="font-sans text-[11px] text-on-surface-variant">
                          You can also share any library you create with
                          collaborators or viewers.
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    className={
                      libraryList.length === 1
                        ? 'grid grid-cols-1 max-w-3xl gap-6 sm:gap-7'
                        : libraryList.length === 2 || libraryList.length === 4
                          ? 'grid grid-cols-1 md:grid-cols-2 gap-6 sm:gap-7'
                          : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 sm:gap-7'
                    }
                  >
                    {libraryList.map((lib, index) => (
                      <LibraryCard key={lib.id} lib={lib} index={index} />
                    ))}
                  </div>
                )}
              </ErrorBoundary>
            </section>
          )}

          {/* Shared Dialogs available on both Overview and All Books tabs (lazy-loaded on open) */}
          <ErrorBoundary name="Dashboard Modals">
            {isCreating && (
              <Suspense fallback={null}>
                <LazyCreateLibraryDialog
                  isOpen={isCreating}
                  isSubmitting={isSubmitting}
                  onClose={() => setIsCreating(false)}
                  onCreate={createLibrary}
                />
              </Suspense>
            )}

            {isQuickAddOpen && (
              <Suspense fallback={null}>
                <LazyQuickAddBookDialog
                  isOpen={isQuickAddOpen}
                  onClose={() => setIsQuickAddOpen(false)}
                  mode="reading"
                  initialStatus={quickAddStatus}
                />
              </Suspense>
            )}

            {listsModalState.isOpen && (
              <Suspense fallback={null}>
                <LazyReadingListsDialog
                  isOpen={listsModalState.isOpen}
                  onClose={() =>
                    setListsModalState(prev => ({...prev, isOpen: false}))
                  }
                  allItems={allItems}
                  counts={shelfCounts}
                  initialTab={listsModalState.initialTab}
                  initialGenre={listsModalState.initialGenre}
                  onStatusChange={updateItemStatus}
                  onOpenTrackBook={() => openTrackBookDialog('want_to_read')}
                />
              </Suspense>
            )}
          </ErrorBoundary>
        </div>
      </PullToSyncContainer>
    </motion.div>
  );
}
