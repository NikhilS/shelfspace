import {Suspense, lazy, useEffect, useState} from 'react';
import {useParams, useNavigate, useSearchParams, Link} from 'react-router-dom';
import {
  LayoutDashboard,
  BookOpen,
  Wand2,
  Inbox,
  Plus,
  RefreshCw,
  ArrowLeft,
  Share2,
  Settings,
  Users,
  Check,
  X,
  Mail,
} from 'lucide-react';
import {
  BookshelfBookendsIllustration,
  FallenBookendIllustration,
} from '../components/ui/empty-state-illustrations';
import {useAuth} from '../stores/authStore';
import {auth} from '../firebase';
import {trpc, trpcVanilla} from '../lib/trpc';
import {toast} from 'sonner';
import {toTitleCase, formatCompactNumber} from '../lib/utils';
import {m} from 'motion/react';
import {Badge} from '../components/ui/badge';
import {Button} from '../components/ui/button';
import {SegmentedControl} from '../components/ui/segmented-control';
import {getTabPanelAriaProps} from '../lib/tablistA11y';
import {preloadRouteChunk} from '../lib/routePreload';

// Hooks
import {useLibraryData} from '../hooks/useLibraryData';
import {getAccessFromLibrary} from '../lib/permissions';
import {purgeRevokedLibraryCache} from '../lib/libraryCacheEviction';
import {useBookFilters} from '../hooks/useBookFilters';
import {useSelection} from '../hooks/useSelection';
import {usePickOfTheDay} from '../hooks/usePickOfTheDay';
import {useAppPermissions} from '../hooks/useAppPermissions';
import {useLibraryEnrichment} from '../hooks/useLibraryEnrichment';
import {useOnlineStatus} from '../hooks/useOnlineStatus';

// Components
import {EnrichmentStatusCard} from '../components/enrichment';
import {LibraryHeader} from './library/LibraryHeader';
import {LibraryOverview} from './library/LibraryOverview';
import {LibraryCollection} from './library/LibraryCollection';
import {BulkActionsBar} from './library/BulkActionsBar';
import {useLibraryHeroController} from './library/useLibraryHeroController';
import {ErrorBoundary} from '../components/layout/ErrorBoundary';
import {PullToSyncContainer} from '../components/layout/PullToSyncContainer';
import {
  LibraryMainSkeleton,
  LibraryOverviewSkeleton,
  LibraryCollectionSkeleton,
} from '../components/book/LibrarySkeletons';
import {EDITORIAL_EASE, usePrefersReducedMotion} from '../lib/motion';
import {useCoverTransitionStore} from '../stores/coverTransitionStore';
import {prepareReturnFromLibraryTransition} from '../lib/libraryTransition';
import {useEntityCacheStore} from '../stores/entityCacheStore';

function loadLibrarySettingsModals() {
  return import('./library/LibrarySettingsDialogs').then(m => ({
    default: m.LibrarySettingsDialogs,
  }));
}
function loadQuickAddBookDialog() {
  return import('../components/book/QuickAddBookDialog').then(m => ({
    default: m.QuickAddBookDialog,
  }));
}

const LazyLibrarySettingsModals = lazy(loadLibrarySettingsModals);
const LazyQuickAddBookDialog = lazy(loadQuickAddBookDialog);

export function LibraryView() {
  const {id} = useParams<{id: string}>();
  const {user} = useAuth();
  const {hasAiPlan, isAdmin} = useAppPermissions();
  const isOnline = useOnlineStatus();
  const libraryEnrichment = useLibraryEnrichment(isOnline ? id : undefined);
  const navigate = useNavigate();
  const utils = trpc.useUtils();

  // Data fetching (do not pass navigate so transient errors show in-page recovery UI instead of silently bouncing back to /)
  const {
    library,
    books,
    isLoading,
    isBooksLoading,
    isSyncing,
    isError,
    error,
    refetch,
    syncChangesNow,
  } = useLibraryData(id, user?.uid);

  // Filters and Sorts
  const filters = useBookFilters(books);

  // Selection logic
  const selection = useSelection(id, user?.uid);

  // Pick of the Day logic (scoped per library so libraries never collide on a shared 24h cache key)
  const picker = usePickOfTheDay(
    books,
    filters.currentTab,
    id ? `library-${id}` : 'library',
  );

  // Local state for modals and UI
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAdvancedSettingsOpen, setIsAdvancedSettingsOpen] = useState(false);
  const [libraryToDelete, setLibraryToDelete] = useState(false);
  const [isRespondingInvite, setIsRespondingInvite] = useState(false);

  // Sync open request parameters
  const [searchParams, setSearchParams] = useSearchParams();
  const settingsParam = searchParams.get('settings');
  const shareParam = searchParams.get('share');

  useEffect(() => {
    if (settingsParam === 'true') {
      setIsAdvancedSettingsOpen(true);
      const newParams = new URLSearchParams(searchParams);
      newParams.delete('settings');
      setSearchParams(newParams, {replace: true});
    }
  }, [settingsParam, searchParams, setSearchParams]);

  useEffect(() => {
    if (shareParam === 'true') {
      setIsSettingsOpen(true);
      const newParams = new URLSearchParams(searchParams);
      newParams.delete('share');
      setSearchParams(newParams, {replace: true});
    }
  }, [shareParam, searchParams, setSearchParams]);

  // Reset scroll to top only when switching back to overview tab; collection scroll
  // restoration on Back navigation is handled pre-paint by ScrollToTop.
  useEffect(() => {
    if (isLoading || isBooksLoading || !id) {
      return;
    }
    if (filters.currentTab !== 'collection') {
      window.scrollTo(0, 0);
    }
  }, [id, isLoading, isBooksLoading, filters.currentTab]);

  const handleRemoveShare = async (email: string) => {
    if (!id || !library) {
      return;
    }
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('Not logged in');
      }

      const targetEmail = email.trim().toLowerCase();

      await trpcVanilla.library.removeCollaborator.mutate({
        libraryId: id,
        email: targetEmail,
      });

      void refetch();
      void utils.library.list?.invalidate?.();
      void utils.library.getCollaborators?.invalidate?.({libraryId: id});
      toast.success(`Removed access for ${email}`);
    } catch (error) {
      console.error('Failed to remove collaborator:', error);
      toast.error('Failed to remove collaborator');
    }
  };

  const handleUpdateRole = async (email: string, role: 'editor' | 'viewer') => {
    if (!id || !library) {
      return;
    }
    try {
      const targetEmail = email.trim().toLowerCase();

      await trpcVanilla.library.upsertCollaborator.mutate({
        libraryId: id,
        email: targetEmail,
        role,
      });

      void refetch();
      void utils.library.list?.invalidate?.();
      void utils.library.getCollaborators?.invalidate?.({libraryId: id});
      toast.success(`Updated role for ${email} to ${toTitleCase(role)}`);
    } catch (error) {
      console.error('Failed to update role:', error);
      toast.error('Failed to update collaborator role');
    }
  };

  const handleRenameLibrary = async (newName: string) => {
    if (!id || !library) {
      return;
    }
    try {
      await trpcVanilla.library.update.mutate({
        libraryId: id,
        name: newName,
      });
      void refetch();
      void utils.library.list?.invalidate?.();
      toast.success('Library name updated');
    } catch (error) {
      console.error('Failed to rename library:', error);
      toast.error('Failed to rename library');
    }
  };

  const confirmDeleteLibrary = async () => {
    if (!id) {
      return;
    }
    try {
      const user = auth.currentUser;
      if (!user) {
        throw new Error('Not logged in');
      }

      await trpcVanilla.library.delete.mutate({libraryId: id});

      useEntityCacheStore.getState().removeLibrary(id);
      utils.library?.get?.setData?.({libraryId: id}, undefined);
      utils.library?.list?.setData?.(undefined, old => {
        if (!old || !Array.isArray(old.libraries)) {
          return old;
        }
        return {
          ...old,
          libraries: old.libraries.filter(lib => lib.id !== id),
        };
      });
      void utils.library?.list?.invalidate?.();

      toast.success('Library deleted');
      void navigate('/');
    } catch (error) {
      console.error('Failed to delete library:', error);
      toast.error('Failed to delete library');
    } finally {
      setLibraryToDelete(false);
    }
  };

  const handleAcceptDirectInvite = async () => {
    if (!id || !library) {
      return;
    }
    setIsRespondingInvite(true);
    try {
      await trpcVanilla.library.acceptInvite.mutate({libraryId: id});
      await refetch();
      void utils.library.list?.invalidate?.();
      void utils.readingTracker?.getUnreadLibraryBooks?.invalidate?.();
      void utils.readingTracker?.getRecommendations?.invalidate?.();
      toast.success(`Added "${toTitleCase(library.name)}" to your libraries`);
    } catch (err) {
      console.error('Failed to accept library invitation:', err);
      toast.error('Failed to accept library invitation');
    } finally {
      setIsRespondingInvite(false);
    }
  };

  const handleLeaveLibrary = async () => {
    if (!id || !library) {
      return;
    }
    setIsRespondingInvite(true);
    try {
      await trpcVanilla.library.leave.mutate({libraryId: id});
      purgeRevokedLibraryCache(id, utils);
      toast.success(
        library.inviteStatus === 'pending'
          ? `Declined invitation to "${toTitleCase(library.name)}"`
          : `Left "${toTitleCase(library.name)}"`,
      );
      void navigate('/');
    } catch (err) {
      console.error('Failed to leave library:', err);
      toast.error('Failed to leave library');
    } finally {
      setIsRespondingInvite(false);
    }
  };

  const access = getAccessFromLibrary(library, user?.uid, user?.email);
  const isOwner = access.isOwner;
  const canEdit = access.canEdit;
  const isPendingInvite = access.isPendingInvite;
  const collaboratorCount =
    library?.collaboratorCount ??
    Object.values(library?.access || {}).filter(r => r !== 'owner').length;

  const {isRefreshingHero, handleSelectHeroStyle, handleReshuffleHero} =
    useLibraryHeroController({
      libraryId: id,
      library,
      books,
      isBooksLoading,
      canEdit,
      hasAiPlan,
      isOnline,
    });

  const isEnteringLibrary = useCoverTransitionStore(state => {
    const active = state.activeLibraryTransition;
    return Boolean(
      id && active && active.libraryId === id && active.phase === 'to-library',
    );
  });
  const reducedMotion = usePrefersReducedMotion();
  const shouldAnimateWorkspace = isEnteringLibrary && !reducedMotion;

  if (isLoading) {
    return (
      <LibraryMainSkeleton
        tab={filters.currentTab}
        isWarm={Boolean(library)}
        cachedLibrary={library}
        cachedBooks={books}
        currentUserId={user?.uid}
      />
    );
  }

  if (!library) {
    if (!isOnline) {
      return (
        <div className="layout-page-content flex items-center justify-center min-h-[60vh]">
          <div className="py-12 px-6 bg-surface-container-low rounded-xl border border-outline-variant/40 shadow-elevation-1 text-center max-w-lg w-full">
            <div className="flex items-center justify-center mx-auto mb-3 text-on-surface">
              <BookshelfBookendsIllustration className="w-24 h-16" />
            </div>
            <h2 className="font-display text-xl font-semibold text-on-surface mb-2">
              Not Available Offline Yet
            </h2>
            <p className="font-sans text-sm text-on-surface-variant leading-relaxed mb-6">
              This library hasn&apos;t been saved to your device&apos;s offline
              archive yet. Connect to the internet once to open and cache this
              shelf.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  prepareReturnFromLibraryTransition();
                  void navigate('/');
                }}
                className="flex items-center gap-2 rounded-lg font-sans font-semibold"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Return to Reading Room</span>
              </Button>
            </div>
          </div>
        </div>
      );
    }

    if (isError) {
      return (
        <div className="layout-page-content flex items-center justify-center min-h-[60vh]">
          <div
            role="alert"
            className="py-12 px-6 bg-surface-container-low rounded-xl border border-error/30 shadow-elevation-1 text-center max-w-lg w-full"
          >
            <div className="flex items-center justify-center mx-auto mb-3 text-on-surface">
              <FallenBookendIllustration className="w-24 h-16" />
            </div>
            <h2 className="font-display text-xl font-semibold text-on-surface mb-2">
              Unable to Open Library
            </h2>
            <p className="font-sans text-sm text-on-surface-variant leading-relaxed mb-6 break-words">
              {error instanceof Error
                ? error.message
                : 'This library could not be found or you may not have permission to view it.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  prepareReturnFromLibraryTransition();
                  void navigate('/');
                }}
                className="flex items-center gap-2 rounded-lg font-sans font-semibold"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Reading Room</span>
              </Button>
              <Button
                type="button"
                onClick={() => void refetch()}
                className="flex items-center gap-2 rounded-lg font-sans font-semibold"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Retry</span>
              </Button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <LibraryMainSkeleton
        tab={filters.currentTab}
        isWarm={false}
        cachedLibrary={null}
        currentUserId={user?.uid}
      />
    );
  }

  return (
    <PullToSyncContainer
      disabled={!isOnline}
      onSync={syncChangesNow}
      labelIdle="Pull to sync library"
      labelSyncing="Syncing library…"
    >
      <div className="flex-1 min-h-0 flex flex-col w-full">
        <div className="flex-1 flex flex-col min-w-0">
          <ErrorBoundary name="Library Collection Header">
            <LibraryHeader
              library={library}
              books={books}
              isOwner={isOwner}
              isSyncing={isSyncing}
              role={access.role}
              canEdit={canEdit}
              hasAiPlan={hasAiPlan}
              isRefreshingHero={isRefreshingHero}
              onReshuffleHero={() => void handleReshuffleHero()}
              onSelectHeroStyle={style => void handleSelectHeroStyle(style)}
            />
          </ErrorBoundary>

          {/* Sticky Library Command Bar */}
          <m.div
            initial={shouldAnimateWorkspace ? {opacity: 0} : false}
            animate={{opacity: 1}}
            transition={{duration: 0.16, ease: EDITORIAL_EASE}}
            className="sticky top-[52px] sm:top-16 z-20 bg-background/95 backdrop-blur-md border-b border-outline-variant/60"
          >
            <div className="w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between gap-2 sm:gap-4">
              {/* Segmented Workspace Mode Switcher + Owner Workbench Links */}
              <div className="flex items-center gap-1.5 min-w-0">
                <SegmentedControl<'overview' | 'collection'>
                  ariaLabel="Library workspace view"
                  tabPrefix="library-workspace"
                  layoutId="library-workspace-tab-pill"
                  value={filters.currentTab}
                  onChange={filters.setCurrentTab}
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
                          <span className="hidden sm:inline">All Books</span>
                          <span className="sm:hidden">Books</span>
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
                          title={
                            isBooksLoading && books.length === 0
                              ? undefined
                              : `${
                                  isSyncing &&
                                  typeof library.bookCount === 'number'
                                    ? Math.max(books.length, library.bookCount)
                                    : books.length
                                } books`
                          }
                        >
                          {isBooksLoading && books.length === 0
                            ? library.bookCount !== undefined
                              ? formatCompactNumber(library.bookCount)
                              : '...'
                            : formatCompactNumber(
                                isSyncing &&
                                  typeof library.bookCount === 'number'
                                  ? Math.max(books.length, library.bookCount)
                                  : books.length,
                              )}
                        </Badge>
                      ),
                    },
                  ]}
                />

                {canEdit &&
                  (isOnline ? (
                    <Link
                      to={`/library/${id}/staging`}
                      onMouseEnter={() => preloadRouteChunk('staging')}
                      onFocus={() => preloadRouteChunk('staging')}
                      onTouchStart={() => preloadRouteChunk('staging')}
                      data-testid="library-staging-nav-link"
                      className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 h-9 rounded-lg text-xs font-sans font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-all whitespace-nowrap shrink-0"
                      title="Staging Queue"
                    >
                      <Inbox className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">Staging</span>
                      {(library.pendingStagedCount ?? 0) > 0 && (
                        <Badge
                          variant="outline"
                          size="sm"
                          data-testid="library-staging-count-badge"
                          className="ml-0.5 px-1.5 py-0 font-mono tabular-nums text-[10px] font-semibold bg-tertiary/15 text-tertiary border-tertiary/30 rounded-sm"
                        >
                          {formatCompactNumber(library.pendingStagedCount ?? 0)}
                        </Badge>
                      )}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      disabled
                      className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 h-9 rounded-lg text-xs font-sans font-medium text-on-surface-variant/50 opacity-50 cursor-not-allowed whitespace-nowrap shrink-0"
                      title="Unavailable while offline"
                    >
                      <Inbox className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">Staging</span>
                    </button>
                  ))}

                {canEdit &&
                  (isOnline ? (
                    <Link
                      to={`/library/${id}/shelf-care`}
                      onMouseEnter={() => preloadRouteChunk('shelfCare')}
                      onFocus={() => preloadRouteChunk('shelfCare')}
                      onTouchStart={() => preloadRouteChunk('shelfCare')}
                      className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 h-9 rounded-lg text-xs font-sans font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-all whitespace-nowrap shrink-0"
                      title="Shelf Care & Health"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Shelf Care</span>
                    </Link>
                  ) : (
                    <button
                      type="button"
                      disabled
                      className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 h-9 rounded-lg text-xs font-sans font-medium text-on-surface-variant/50 opacity-50 cursor-not-allowed whitespace-nowrap shrink-0"
                      title="Unavailable while offline"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Shelf Care</span>
                    </button>
                  ))}
              </div>

              {/* Right Actions: Share / Collaborators, Settings, and Primary Add Books CTA */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {!library.isVirtual && (
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={() => isOnline && setIsSettingsOpen(true)}
                    onMouseEnter={() => {
                      if (isOnline) {
                        void loadLibrarySettingsModals();
                      }
                    }}
                    onFocus={() => {
                      if (isOnline) {
                        void loadLibrarySettingsModals();
                      }
                    }}
                    data-testid="library-share-action-btn"
                    className="flex items-center gap-1.5 px-2.5 sm:px-3 h-9 rounded-lg border border-outline-variant/70 bg-surface hover:bg-surface-container disabled:opacity-50 disabled:cursor-not-allowed text-xs font-sans font-medium text-on-surface transition-all shrink-0 cursor-pointer"
                    title={
                      !isOnline
                        ? 'Unavailable while offline'
                        : isOwner
                          ? 'Share library and manage collaborators'
                          : 'Shared library details'
                    }
                  >
                    {isOwner ? (
                      <Share2 className="w-3.5 h-3.5 text-primary shrink-0" />
                    ) : (
                      <Users className="w-3.5 h-3.5 text-primary shrink-0" />
                    )}
                    <span className="hidden md:inline">
                      {isOwner ? 'Share' : 'Shared'}
                    </span>
                    {isOwner && collaboratorCount > 0 && (
                      <span className="px-1.5 py-0 font-mono tabular-nums text-[10px] font-semibold bg-primary/10 text-primary rounded-sm">
                        {collaboratorCount}
                      </span>
                    )}
                  </button>
                )}

                {canEdit && !library.isVirtual && (
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={() => isOnline && setIsAdvancedSettingsOpen(true)}
                    onMouseEnter={() => {
                      if (isOnline) {
                        void loadLibrarySettingsModals();
                      }
                    }}
                    onFocus={() => {
                      if (isOnline) {
                        void loadLibrarySettingsModals();
                      }
                    }}
                    data-testid="library-settings-action-btn"
                    aria-label="Library Settings"
                    title={
                      !isOnline
                        ? 'Unavailable while offline'
                        : 'Library Settings'
                    }
                    className="flex items-center justify-center w-9 h-9 rounded-lg border border-outline-variant/70 bg-surface hover:bg-surface-container disabled:opacity-50 disabled:cursor-not-allowed text-on-surface-variant hover:text-on-surface transition-all shrink-0 cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5 shrink-0" />
                  </button>
                )}

                {canEdit && (
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={() => isOnline && setIsQuickAddOpen(true)}
                    onMouseEnter={() => {
                      if (isOnline) {
                        preloadRouteChunk('addBook');
                        void loadQuickAddBookDialog();
                      }
                    }}
                    onFocus={() => {
                      if (isOnline) {
                        preloadRouteChunk('addBook');
                        void loadQuickAddBookDialog();
                      }
                    }}
                    onTouchStart={() =>
                      isOnline && preloadRouteChunk('addBook')
                    }
                    className="flex items-center gap-1.5 px-3 sm:px-4 h-9 rounded-lg bg-primary text-on-primary hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-sans font-semibold transition-all shadow-xs shrink-0 cursor-pointer"
                    title={
                      !isOnline ? 'Unavailable while offline' : 'Add Books'
                    }
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                    <span className="hidden sm:inline">Add Books</span>
                    <span className="sm:hidden">Add</span>
                  </button>
                )}
              </div>
            </div>
          </m.div>

          {isPendingInvite && isOnline && (
            <div
              data-testid="library-inline-invite-banner"
              className="w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-4"
            >
              <div className="rounded-xl bg-surface-container-low border border-primary/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                <div className="flex items-center gap-2.5 text-xs sm:text-sm font-sans text-on-surface">
                  <Mail className="w-4 h-4 text-primary shrink-0" />
                  <span>
                    <strong>
                      {library.invitedBy || library.ownerName || 'A curator'}
                    </strong>{' '}
                    invited you to{' '}
                    {library.callerRole === 'editor' ? 'co-edit' : 'view'} this
                    library. Accept to add it to your shelves.
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    disabled={isRespondingInvite}
                    onClick={() => void handleAcceptDirectInvite()}
                    className="h-8 px-3 rounded-lg text-xs font-semibold gap-1.5"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {isRespondingInvite ? 'Joining…' : 'Accept Invitation'}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isRespondingInvite}
                    onClick={() => void handleLeaveLibrary()}
                    className="h-8 px-2.5 rounded-lg text-xs gap-1 text-on-surface-variant hover:text-error"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Decline</span>
                  </Button>
                </div>
              </div>
            </div>
          )}

          {isOnline && id && libraryEnrichment.isVisible && (
            <EnrichmentStatusCard
              variant="banner"
              state={libraryEnrichment}
              libraryId={id}
              canEdit={canEdit}
              onCancel={() => void libraryEnrichment.cancelEnrichment()}
              onDismiss={libraryEnrichment.dismissBanner}
            />
          )}

          <m.div
            {...getTabPanelAriaProps('library-workspace', filters.currentTab)}
            initial={shouldAnimateWorkspace ? {opacity: 0, y: 6} : false}
            animate={{opacity: 1, y: 0}}
            transition={{
              duration: 0.18,
              delay: 0.02,
              ease: EDITORIAL_EASE,
            }}
            transformTemplate={(_, generated) =>
              generated === 'none' || generated.includes('translateY(0px)')
                ? 'none'
                : generated
            }
            className="relative flex-grow flex flex-col pt-4 sm:pt-6"
          >
            {filters.currentTab === 'overview' ? (
              <div className="flex-grow flex flex-col">
                <ErrorBoundary name="Library Overview">
                  {isBooksLoading && books.length === 0 ? (
                    <LibraryOverviewSkeleton />
                  ) : (
                    <LibraryOverview
                      books={books}
                      library={library}
                      user={user}
                      pickOfTheDay={picker.pickOfTheDay}
                      isGeneratingPick={picker.isGeneratingPick}
                      generateNewPick={picker.generateNewPick}
                      setCurrentTab={filters.setCurrentTab}
                      setFilterGenre={filters.setFilterGenre}
                      setIsFiltersOpen={filters.setIsFiltersOpen}
                      selectGenreAndGoToCollection={
                        filters.selectGenreAndGoToCollection
                      }
                      pickError={picker.error}
                      onAddBook={() => isOnline && setIsQuickAddOpen(true)}
                    />
                  )}
                </ErrorBoundary>
              </div>
            ) : (
              <div className="flex-grow flex flex-col">
                <ErrorBoundary name="Library Collection Shelf">
                  {isBooksLoading && books.length === 0 ? (
                    <LibraryCollectionSkeleton />
                  ) : (
                    <LibraryCollection
                      libraryId={id ?? library.id}
                      books={books}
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
                      clearFilters={filters.clearFilters}
                      canEdit={canEdit && isOnline}
                      selectedBooks={selection.selectedBooks}
                      toggleBookSelection={selection.toggleBookSelection}
                      toggleAllBooks={selection.toggleAllBooks}
                      handleSort={filters.setSortBy}
                      user={user}
                      navigate={navigate}
                      onEmptyAction={
                        canEdit && isOnline
                          ? () => setIsQuickAddOpen(true)
                          : undefined
                      }
                    />
                  )}
                </ErrorBoundary>
              </div>
            )}
          </m.div>

          {canEdit && isQuickAddOpen && (
            <Suspense fallback={null}>
              <LazyQuickAddBookDialog
                isOpen={isQuickAddOpen}
                onClose={() => setIsQuickAddOpen(false)}
                mode="library"
                libraryId={id}
                libraryName={library.name}
              />
            </Suspense>
          )}

          {(isSettingsOpen || isAdvancedSettingsOpen || libraryToDelete) && (
            <Suspense fallback={null}>
              <LazyLibrarySettingsModals
                isSettingsOpen={isSettingsOpen}
                setIsSettingsOpen={setIsSettingsOpen}
                isAdvancedSettingsOpen={isAdvancedSettingsOpen}
                setIsAdvancedSettingsOpen={setIsAdvancedSettingsOpen}
                libraryToDelete={libraryToDelete}
                setLibraryToDelete={setLibraryToDelete}
                library={library}
                isOwner={isOwner}
                canEdit={canEdit}
                isAdmin={isAdmin}
                addShareEmail={async (email, role) => {
                  if (!id || !library || !email.trim()) {
                    return;
                  }
                  try {
                    const currentUser = auth.currentUser;
                    if (!currentUser) {
                      throw new Error('Not logged in');
                    }

                    const newEmail = email.trim().toLowerCase();

                    const res =
                      await trpcVanilla.library.upsertCollaborator.mutate({
                        libraryId: id,
                        email: newEmail,
                        role,
                      });

                    void refetch();
                    void utils.library.list?.invalidate?.();
                    void utils.library.getCollaborators?.invalidate?.({
                      libraryId: id,
                    });

                    if (res?.allowlistStatus === 'pending_approval') {
                      toast.success(
                        `Invited ${newEmail} as ${toTitleCase(role)} (Pending admin waitlist approval)`,
                      );
                    } else {
                      toast.success(
                        `Invited ${newEmail} as ${toTitleCase(role)}`,
                      );
                    }
                    return {
                      email: newEmail,
                      role,
                      allowlistStatus: res?.allowlistStatus,
                    };
                  } catch (error) {
                    console.error('Failed to share library:', error);
                    toast.error('Failed to update collaborator access');
                    throw error;
                  }
                }}
                handleRemoveShare={handleRemoveShare}
                handleUpdateRole={handleUpdateRole}
                handleLeaveLibrary={handleLeaveLibrary}
                handleRenameLibrary={handleRenameLibrary}
                handleDeleteLibrary={() => setLibraryToDelete(true)}
                confirmDeleteLibrary={confirmDeleteLibrary}
              />
            </Suspense>
          )}

          {canEdit && (
            <BulkActionsBar
              selectedCount={selection.selectedBooks.size}
              onClear={selection.clearSelection}
              onStatusChange={selection.handleBulkStatusChange}
            />
          )}
        </div>
      </div>
    </PullToSyncContainer>
  );
}
