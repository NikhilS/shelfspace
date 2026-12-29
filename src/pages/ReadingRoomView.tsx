import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {m} from 'motion/react';
import {useQuery} from '@tanstack/react-query';
import {useAuth} from '../stores/authStore';
import {useAppStore} from '../stores/appStore';
import {Navigate, useNavigate, useSearchParams} from 'react-router-dom';
import {Plus, RefreshCw, Search, LayoutDashboard, BookOpen} from 'lucide-react';
import {trpc, trpcVanilla} from '../lib/trpc';
import {PullToSyncContainer} from '../components/layout/PullToSyncContainer';
import {
  BookshelfBookendsIllustration,
  FallenBookendIllustration,
} from '../components/ui/empty-state-illustrations';
import {formatCompactNumber} from '../lib/utils';
import {getEffectiveFinishedTimestampMs} from '../lib/readingRecency';
import {ErrorBoundary} from '../components/layout/ErrorBoundary';
import {useLibraries} from './reading-room/useLibraries';
import {
  useReadingShelf,
  type ShelfFilterTab,
} from './reading-room/useReadingShelf';
import {LibraryCard} from './reading-room/LibraryCard';
import {LibrarySkeleton} from './reading-room/LibrarySkeleton';
import {LibraryFilterControls} from './reading-room/LibraryFilterControls';
import {PendingLibraryInvitesBanner} from './reading-room/PendingLibraryInvitesBanner';
import {ReadingBento} from '../components/book/ReadingBento';
import {useBookFilters} from '../hooks/useBookFilters';
import {Button} from '../components/ui/button';
import {Badge} from '../components/ui/badge';
import {SegmentedControl} from '../components/ui/segmented-control';
import {useAppPermissions} from '../hooks/useAppPermissions';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {getTabPanelAriaProps} from '../lib/tablistA11y';
import {EDITORIAL_EASE, usePrefersReducedMotion} from '../lib/motion';
import {useCoverTransitionStore} from '../stores/coverTransitionStore';

type OwnershipFilter = 'all' | 'owned' | 'unowned';
type DashboardWorkspaceTab = 'overview' | 'collection';

const READING_SHELF_TABS: Array<{id: ShelfFilterTab; label: string}> = [
  {id: 'all', label: 'All Tracked'},
  {id: 'reading', label: 'Currently Reading'},
  {id: 'want_to_read', label: 'Want to Read'},
  {id: 'finished', label: 'Read'},
  {id: 'abandoned', label: 'Abandoned'},
];
const DASHBOARD_SHELF_TAB_PREFIX = 'dashboard-shelf-status';
const DASHBOARD_WORKSPACE_TAB_PREFIX = 'reading-room-workspace';

const EMPTY_SELECTED_BOOKS = new Set<string>();
function noop(): void {}

function getOnboardingStorageKey(uid: string): string {
  return `bookish:onboarding-completed:${uid}`;
}

function readLocalOnboardingCompleted(uid?: string): boolean {
  if (!uid) {
    return false;
  }
  try {
    return localStorage.getItem(getOnboardingStorageKey(uid)) === 'true';
  } catch {
    return false;
  }
}

function writeLocalOnboardingCompleted(uid?: string): void {
  if (!uid) {
    return;
  }
  try {
    localStorage.setItem(getOnboardingStorageKey(uid), 'true');
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}

function loadLibraryCollectionModule() {
  return import('./library/LibraryCollection');
}

const LazyLibraryCollection = lazy(() =>
  loadLibraryCollectionModule().then(m => ({default: m.LibraryCollection})),
);
const LazyCreateLibraryDialog = lazy(() =>
  import('./reading-room/CreateLibraryDialog').then(m => ({
    default: m.CreateLibraryDialog,
  })),
);
const LazyQuickAddBookDialog = lazy(() =>
  import('../components/book/QuickAddBookDialog').then(m => ({
    default: m.QuickAddBookDialog,
  })),
);
const LazyWelcomeOnboardingDialog = lazy(() =>
  import('./reading-room/WelcomeOnboardingDialog').then(m => ({
    default: m.WelcomeOnboardingDialog,
  })),
);

export function ReadingRoomView() {
  const {user} = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const utils = trpc.useUtils();
  const {isAdmin} = useAppPermissions();
  const isOnline = useOnlineStatus();
  const isReturningFromLibrary = useCoverTransitionStore(
    state => state.activeLibraryTransition?.phase === 'to-home',
  );
  const reducedMotion = usePrefersReducedMotion();
  const shouldAnimateReturn = isReturningFromLibrary && !reducedMotion;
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

  // First-time Welcome Showcase onboarding tour state
  const [isTourOpen, setIsTourOpen] = useState(false);
  const [hasCompletedOnboardingLocal, setHasCompletedOnboardingLocal] =
    useState(() => readLocalOnboardingCompleted(user?.uid));
  const autoOpenedTourUidRef = useRef<string | null>(null);
  const autoSyncedExistingUidRef = useRef<string | null>(null);

  useEffect(() => {
    setHasCompletedOnboardingLocal(readLocalOnboardingCompleted(user?.uid));
  }, [user?.uid]);

  const canQueryOnboardingProfile = Boolean(
    user?.uid &&
    isOnline &&
    !hasCompletedOnboardingLocal &&
    typeof trpcVanilla?.user?.getProfile?.query === 'function',
  );

  const onboardingProfileQuery = useQuery({
    queryKey: ['userOnboardingProfile', user?.uid ?? 'anon'],
    enabled: canQueryOnboardingProfile,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      return await trpcVanilla.user.getProfile.query();
    },
  });

  const markOnboardingComplete = useCallback(() => {
    if (!user?.uid) {
      return;
    }
    writeLocalOnboardingCompleted(user.uid);
    setHasCompletedOnboardingLocal(true);
    if (
      isOnline &&
      typeof trpcVanilla?.user?.completeOnboarding?.mutate === 'function'
    ) {
      void trpcVanilla.user.completeOnboarding.mutate().catch(() => {
        // Local storage mirror already prevents repeat auto-open
      });
    }
  }, [isOnline, user?.uid]);

  // Reading Shelf status & ownership filters for the shared "All Books" workspace tab
  const [collectionShelfTab, setCollectionShelfTab] =
    useState<ShelfFilterTab>('all');
  const [ownershipFilter, setOwnershipFilter] =
    useState<OwnershipFilter>('all');

  const libraryList = useMemo(() => {
    if (Array.isArray(libraries)) {
      return libraries;
    }
    if (
      libraries &&
      typeof libraries === 'object' &&
      'libraries' in libraries &&
      Array.isArray((libraries as {libraries: unknown}).libraries)
    ) {
      return (libraries as {libraries: typeof libraries}).libraries;
    }
    return [];
  }, [libraries]);

  // Auto-mark existing readers complete or auto-open the Welcome Showcase once for brand-new readers
  useEffect(() => {
    if (!user?.uid || isLoading || isLoadingShelf) {
      return;
    }

    // Existing active readers never get an unsolicited onboarding popup
    if (allItems.length > 0 || libraryList.length > 0) {
      if (!hasCompletedOnboardingLocal) {
        writeLocalOnboardingCompleted(user.uid);
        setHasCompletedOnboardingLocal(true);
      }
      if (
        onboardingProfileQuery.data &&
        !onboardingProfileQuery.data.onboardingCompletedAt &&
        autoSyncedExistingUidRef.current !== user.uid &&
        isOnline &&
        typeof trpcVanilla?.user?.completeOnboarding?.mutate === 'function'
      ) {
        autoSyncedExistingUidRef.current = user.uid;
        void trpcVanilla.user.completeOnboarding.mutate().catch(() => {});
      }
      return;
    }

    if (hasCompletedOnboardingLocal) {
      return;
    }

    if (onboardingProfileQuery.data?.onboardingCompletedAt) {
      writeLocalOnboardingCompleted(user.uid);
      setHasCompletedOnboardingLocal(true);
      return;
    }

    if (
      onboardingProfileQuery.isSuccess &&
      onboardingProfileQuery.data?.onboardingCompletedAt === null &&
      autoOpenedTourUidRef.current !== user.uid
    ) {
      autoOpenedTourUidRef.current = user.uid;
      setIsTourOpen(true);
    }
  }, [
    user?.uid,
    isLoading,
    isLoadingShelf,
    allItems.length,
    libraryList.length,
    hasCompletedOnboardingLocal,
    onboardingProfileQuery.data,
    onboardingProfileQuery.isSuccess,
    isOnline,
  ]);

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
  const actionParam = searchParams.get('action');
  useEffect(() => {
    if (!shelfParam && !actionParam) {
      return;
    }
    const nextParams = new URLSearchParams(searchParams);
    if (shelfParam) {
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
      nextParams.delete('shelf');
    }
    if (actionParam === 'create-library') {
      setIsCreating(true);
      nextParams.delete('action');
    } else if (actionParam === 'track-book') {
      setQuickAddStatus('reading');
      setIsQuickAddOpen(true);
      nextParams.delete('action');
    }
    setSearchParams(nextParams, {replace: true});
  }, [
    shelfParam,
    actionParam,
    searchParams,
    setSearchParams,
    openAllBooksOnShelf,
  ]);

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

  const currentYear = useMemo(() => new Date().getFullYear(), []);
  const finishedThisYearCount = useMemo(() => {
    let count = 0;
    for (const item of allItems) {
      if (item.readingStatus !== 'finished') {
        continue;
      }
      const finMs = getEffectiveFinishedTimestampMs(item);
      if (finMs > 0 && new Date(finMs).getFullYear() === currentYear) {
        count += 1;
      }
    }
    return count;
  }, [allItems, currentYear]);

  const hasSharedLibraries = useMemo(
    () =>
      libraryList.some(
        lib =>
          lib.ownershipType === 'shared' ||
          (Boolean(lib.ownerId) && lib.ownerId !== user?.uid),
      ),
    [libraryList, user?.uid],
  );

  if (!user) {
    return <Navigate to="/login" />;
  }

  const readerName =
    user.displayName?.split(' ')[0] || user.email?.split('@')[0] || 'Reader';

  const isUnifiedZeroState =
    !isLoading &&
    !isLoadingShelf &&
    !error &&
    allItems.length === 0 &&
    libraryList.length === 0 &&
    scopes.includes('owned') &&
    !scopes.includes('all');

  // Reading Status + Ownership filter bar injected into the top of the shared LibraryCollection card
  const readingCollectionHeaderSlot = (
    <div className="pb-2.5 border-b border-outline-variant/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <SegmentedControl<ShelfFilterTab>
        ariaLabel="Filter tracked books by reading status"
        tabPrefix={DASHBOARD_SHELF_TAB_PREFIX}
        layoutId="dashboard-shelf-status-pill"
        value={collectionShelfTab}
        onChange={setCollectionShelfTab}
        options={READING_SHELF_TABS.map(tab => {
          const isActive = collectionShelfTab === tab.id;
          const count = shelfCounts[tab.id] ?? 0;
          return {
            value: tab.id,
            label: tab.label,
            badge: (
              <span
                className={`font-mono tabular-nums text-[11px] ${
                  isActive ? 'text-tertiary' : 'text-on-surface-variant/80'
                }`}
              >
                {count}
              </span>
            ),
          };
        })}
      />

      <SegmentedControl<OwnershipFilter>
        role="radiogroup"
        ariaLabel="Filter by book ownership"
        layoutId="dashboard-ownership-pill"
        value={ownershipFilter}
        onChange={setOwnershipFilter}
        className="self-start sm:self-auto shrink-0"
        itemClassName="px-2.5 py-1 min-h-0"
        options={[
          {value: 'all', label: 'All'},
          {value: 'owned', label: 'In Libraries'},
          {value: 'unowned', label: 'Un-owned'},
        ]}
      />
    </div>
  );

  return (
    <m.div
      initial={shouldAnimateReturn ? {opacity: 0.92} : false}
      animate={{opacity: 1}}
      transition={{duration: 0.14, ease: EDITORIAL_EASE}}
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
          <PendingLibraryInvitesBanner enabled={isOnline} />

          {/* Tier 1: Personal Literary Salon Masthead + Curated Bento / All Books */}
          <section aria-labelledby="reading-room-heading" className="space-y-6">
            <div className="layout-header border-none pb-0 flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
              <div className="min-w-0">
                <span className="metadata-eyebrow block mb-1">
                  Personal Reading Room
                </span>
                <h1
                  id="reading-room-heading"
                  className="layout-header-title text-balance"
                >
                  {readerName}&apos;s Reading Room
                </h1>

                {/* Interactive Reading Ledger Strip */}
                <div
                  data-testid="reading-ledger-strip"
                  className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs sm:text-sm text-on-surface-variant mt-2 font-sans"
                >
                  <button
                    type="button"
                    onClick={() => openAllBooksOnShelf('reading')}
                    className="hover:text-primary transition-colors cursor-pointer inline-flex items-baseline gap-1.5"
                  >
                    <strong className="font-mono tabular-nums text-on-surface font-semibold">
                      {shelfCounts.reading}
                    </strong>
                    <span>Currently Reading</span>
                  </button>

                  <span
                    aria-hidden="true"
                    className="text-outline-variant select-none"
                  >
                    |
                  </span>

                  <button
                    type="button"
                    onClick={() => openAllBooksOnShelf('want_to_read')}
                    className="hover:text-primary transition-colors cursor-pointer inline-flex items-baseline gap-1.5"
                  >
                    <strong className="font-mono tabular-nums text-on-surface font-semibold">
                      {shelfCounts.want_to_read}
                    </strong>
                    <span>Want to Read</span>
                  </button>

                  <span
                    aria-hidden="true"
                    className="text-outline-variant select-none"
                  >
                    |
                  </span>

                  <button
                    type="button"
                    onClick={() => openAllBooksOnShelf('finished')}
                    className="hover:text-primary transition-colors cursor-pointer inline-flex items-baseline gap-1.5"
                  >
                    <strong className="font-mono tabular-nums text-on-surface font-semibold">
                      {shelfCounts.finished}
                    </strong>
                    <span>Read</span>
                  </button>

                  {finishedThisYearCount > 0 && (
                    <button
                      type="button"
                      data-testid="reading-ledger-year-count"
                      onClick={() => openAllBooksOnShelf('finished')}
                      className="inline-flex items-baseline gap-1 px-2 py-0.5 rounded-md bg-tertiary/10 text-tertiary hover:bg-tertiary/15 transition-colors cursor-pointer text-xs font-medium"
                    >
                      <strong className="font-mono tabular-nums font-semibold">
                        {finishedThisYearCount}
                      </strong>
                      <span>in {currentYear}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Single-row Workspace Switcher (Overview | All Books) + Find a Book CTA */}
              <div className="flex items-center justify-between sm:justify-end gap-2 sm:gap-2.5 w-full lg:w-auto shrink-0">
                <SegmentedControl<DashboardWorkspaceTab>
                  ariaLabel="Reading Room Workspace View"
                  tabPrefix={DASHBOARD_WORKSPACE_TAB_PREFIX}
                  layoutId="dashboard-workspace-tab-pill"
                  value={
                    filters.currentTab === 'collection'
                      ? 'collection'
                      : 'overview'
                  }
                  onChange={filters.setCurrentTab}
                  className="shrink-0"
                  itemClassName="h-8 px-2.5 sm:px-3.5 py-0"
                  options={[
                    {
                      value: 'overview',
                      label: 'Overview',
                      icon: (
                        <LayoutDashboard
                          className="w-3.5 h-3.5 shrink-0"
                          strokeWidth={1.75}
                        />
                      ),
                    },
                    {
                      value: 'collection',
                      label: (
                        <>
                          <span className="sm:hidden">Books</span>
                          <span className="hidden sm:inline">All Books</span>
                        </>
                      ),
                      icon: (
                        <BookOpen
                          className="w-3.5 h-3.5 shrink-0"
                          strokeWidth={1.75}
                        />
                      ),
                      badge: (
                        <Badge
                          variant="outline"
                          size="sm"
                          className="ml-0.5 px-1.5 py-0 font-mono tabular-nums text-[10px] font-semibold bg-surface-container-high/80 text-on-surface border-transparent rounded-sm"
                        >
                          {formatCompactNumber(shelfCounts.all)}
                        </Badge>
                      ),
                      onMouseEnter: () => {
                        void loadLibraryCollectionModule();
                      },
                      onFocus: () => {
                        void loadLibraryCollectionModule();
                      },
                    },
                  ]}
                />

                <Button
                  type="button"
                  disabled={!isOnline}
                  title={!isOnline ? 'Unavailable while offline' : undefined}
                  onClick={() => openTrackBookDialog('want_to_read')}
                  className="flex items-center gap-1.5 sm:gap-2 min-h-[38px] sm:min-h-[40px] px-3 sm:px-4 bg-primary text-on-primary font-sans text-xs sm:text-sm font-semibold rounded-lg hover:bg-primary/90 shadow-xs transition-all whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.25] shrink-0" />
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
                      toggleBookSelection={noop}
                      toggleAllBooks={noop}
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
                  onOpenTour={() => setIsTourOpen(true)}
                  isLoading={isLoadingShelf}
                  onStatusChange={updateItemStatus}
                  onTrackBook={openTrackBookDialog}
                  onOpenShelf={openAllBooksOnShelf}
                />
              )}
            </div>
          </section>

          {/* Tier 2: Owned & Shared Libraries Section (Suppressed in unified zero-state to eliminate duplicate empty cards) */}
          {filters.currentTab === 'overview' && !isUnifiedZeroState && (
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
                    className="font-display text-2xl font-semibold tracking-tight text-on-surface"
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

              <LibraryFilterControls
                scopes={scopes}
                onToggleScope={toggleScope}
                isAdmin={isAdmin}
                totalCount={libraryList.length}
                hasSharedLibraries={hasSharedLibraries}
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
                    <h3 className="font-display text-lg font-semibold text-on-surface mb-2">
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
                          <h4 className="font-display text-sm sm:text-base font-semibold text-on-surface">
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
                          <h4 className="font-display text-sm sm:text-base font-semibold text-on-surface">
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

            {isTourOpen && (
              <Suspense fallback={null}>
                <LazyWelcomeOnboardingDialog
                  isOpen={isTourOpen}
                  readerName={readerName}
                  isOnline={isOnline}
                  onDismiss={() => {
                    markOnboardingComplete();
                    setIsTourOpen(false);
                  }}
                  onCreateLibrary={() => {
                    markOnboardingComplete();
                    setIsTourOpen(false);
                    setIsCreating(true);
                  }}
                  onTrackBook={shelf => {
                    markOnboardingComplete();
                    setIsTourOpen(false);
                    openTrackBookDialog(shelf);
                  }}
                />
              </Suspense>
            )}
          </ErrorBoundary>
        </div>
      </PullToSyncContainer>
    </m.div>
  );
}
