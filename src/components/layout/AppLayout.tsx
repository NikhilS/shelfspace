import type React from 'react';
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {Link, useLocation, useNavigate, Outlet} from 'react-router-dom';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Library,
  Search,
} from 'lucide-react';
import {useAuth} from '../../stores/authStore';
import {useAppStore} from '../../stores/appStore';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import {
  getLibraryPath,
  getReadingRoomPath,
  stripHandlePrefix,
} from '../../lib/routes';
import {ConnectivityBanner} from './ConnectivityBanner';
import {SkipToContentLink} from './SkipToContentLink';
import {Button} from '../ui/button';
import {prepareReturnFromLibraryTransition} from '../../lib/libraryTransition';
import {preloadRouteByPathname} from '../../lib/routePreload';
import {navigateWithViewTransition} from '../../lib/viewTransitions';
import {cn, toTitleCase} from '../../lib/utils';

function loadUserProfileDialog() {
  return import('../account/UserProfileDialog').then(m => ({
    default: m.UserProfileDialog,
  }));
}

const LazyUserProfileDialog = lazy(loadUserProfileDialog);

const LazyConnectedExportBooksDialog = lazy(() =>
  import('../book/ExportBooksDialog').then(m => ({
    default: m.ConnectedExportBooksDialog,
  })),
);

function loadCommandPaletteDialog() {
  return import('./CommandPaletteDialog').then(m => ({
    default: m.CommandPaletteDialog,
  }));
}

const LazyCommandPaletteDialog = lazy(loadCommandPaletteDialog);
const LazyWelcomeOnboardingDialog = lazy(() =>
  import('../../pages/reading-room/WelcomeOnboardingDialog').then(m => ({
    default: m.WelcomeOnboardingDialog,
  })),
);

function resolveSubRouteLabel(pathname: string): string | null {
  const {restPath} = stripHandlePrefix(pathname);
  if (restPath.includes('/book/')) {
    return 'Book Details';
  }
  if (restPath.endsWith('/constellation')) {
    return 'Constellations';
  }
  if (restPath.endsWith('/timeline')) {
    return 'Timeline';
  }
  if (restPath.endsWith('/map')) {
    return 'World Map';
  }
  if (restPath.endsWith('/swipe')) {
    return 'Have You Read It?';
  }
  if (restPath.endsWith('/add')) {
    return 'Add Books';
  }
  if (restPath.endsWith('/shelf-care')) {
    return 'Shelf Care';
  }
  if (restPath.endsWith('/staging')) {
    return 'Staging Queue';
  }
  if (restPath.startsWith('/admin')) {
    return 'Admin';
  }
  if (restPath.startsWith('/share-target')) {
    return 'Shared Item';
  }
  return null;
}

interface AppLayoutProps {
  children?: React.ReactNode;
}

export function AppLayout({children}: AppLayoutProps) {
  const {user} = useAuth();
  const username = useAppStore(state => state.claimedUsername);
  const location = useLocation();
  const navigate = useNavigate();
  const librariesById = useEntityCacheStore(state => state.librariesById);

  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isTourOpen, setIsTourOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isSwitcherOpen, setIsSwitcherOpen] = useState(false);
  const switcherContainerRef = useRef<HTMLDivElement>(null);

  const {restPath: normalizedPathname} = stripHandlePrefix(location.pathname);
  const readingRoomPath = getReadingRoomPath(username);
  const isAtReadingRoom = normalizedPathname === '/';
  const libraryIdMatch = normalizedPathname.match(/^\/library\/([^/]+)/);
  const currentLibraryId = libraryIdMatch ? libraryIdMatch[1] : undefined;
  const currentLibrary = currentLibraryId
    ? librariesById[currentLibraryId]
    : undefined;
  const subRouteLabel = resolveSubRouteLabel(location.pathname);

  const cachedLibraries = useMemo(
    () =>
      Object.values(librariesById)
        .filter(lib => Boolean(lib && lib.id && lib.name))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [librariesById],
  );

  const isApplePlatform = useMemo(() => {
    if (typeof navigator === 'undefined') {
      return false;
    }
    return /mac|iphone|ipad|ipod/i.test(navigator.userAgent || '');
  }, []);

  // Close contextual shelf switcher on route changes, Escape, or outside clicks
  useEffect(() => {
    setIsSwitcherOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!isSwitcherOpen) {
      return undefined;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (
        switcherContainerRef.current &&
        !switcherContainerRef.current.contains(event.target as Node)
      ) {
        setIsSwitcherOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsSwitcherOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isSwitcherOpen]);

  // Global Cmd+K / Ctrl+K shortcut for instant search & navigation
  useEffect(() => {
    const handleGlobalShortcut = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault();
        setIsSwitcherOpen(false);
        setIsCommandPaletteOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalShortcut);
    return () => {
      window.removeEventListener('keydown', handleGlobalShortcut);
    };
  }, []);

  const handleNavigateWayfinding = useCallback(
    (pathname: string) => {
      setIsSwitcherOpen(false);
      if (pathname === '/' && currentLibraryId) {
        prepareReturnFromLibraryTransition();
      }
      navigateWithViewTransition(navigate, pathname);
    },
    [currentLibraryId, navigate],
  );

  const showWayfindingBreadcrumb = Boolean(
    currentLibraryId ||
    subRouteLabel ||
    location.pathname.startsWith('/reading') ||
    cachedLibraries.length > 0,
  );

  const currentContextLabel = currentLibrary?.name
    ? toTitleCase(currentLibrary.name)
    : currentLibraryId
      ? 'Library'
      : 'Reading Room';

  return (
    <div className="bg-background text-on-background font-body-md text-body-md antialiased flex flex-col min-h-screen relative w-full overflow-x-clip">
      <SkipToContentLink />
      {/* TopNavBar — Warm Archival Studio 3-Zone Contract */}
      <header className="sticky top-0 w-full z-30 bg-background/92 backdrop-blur-xl border-b border-outline-variant/60 font-body-md text-on-background transition-all pt-[env(safe-area-inset-top,0px)]">
        <div className="flex justify-between items-center h-[52px] sm:h-16 px-4 sm:px-6 lg:px-8 w-full max-w-[1280px] mx-auto gap-3 sm:gap-6">
          {/* Zone 1: Brand / Logo */}
          <div className="flex items-center shrink-0">
            <Link
              to={readingRoomPath}
              onClick={event => {
                if (
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey ||
                  event.button !== 0
                ) {
                  return;
                }
                if (currentLibraryId) {
                  prepareReturnFromLibraryTransition();
                }
                if (location.pathname !== readingRoomPath) {
                  event.preventDefault();
                  navigateWithViewTransition(navigate, readingRoomPath);
                }
              }}
              className="flex items-center gap-3 group transition-opacity hover:opacity-85 whitespace-nowrap shrink-0"
            >
              <span className="font-brand italic text-2xl sm:text-[28px] font-bold tracking-tight text-primary leading-none select-none inline-flex items-center">
                book(ish)
              </span>
              <span
                className={cn(
                  'h-4 w-px bg-outline-variant/70 shrink-0 self-center',
                  currentLibraryId || subRouteLabel
                    ? 'hidden xl:inline-block'
                    : 'hidden lg:inline-block',
                )}
                aria-hidden="true"
              />
              <span
                className={cn(
                  'items-center font-sans font-semibold text-[11px] tracking-widest uppercase text-on-surface-variant select-none leading-none',
                  currentLibraryId || subRouteLabel
                    ? 'hidden xl:inline-flex'
                    : 'hidden lg:inline-flex',
                )}
              >
                Shelves &amp; Reading Life
              </span>
              <span className="sr-only"> — Home</span>
            </Link>
          </div>

          {/* Zone 2: Contextual Wayfinding Breadcrumb / Shelf Switcher & Cmd+K Quick Search */}
          <nav
            aria-label="Primary wayfinding"
            className="flex items-center justify-end sm:justify-center gap-2 min-w-0 flex-1"
          >
            {showWayfindingBreadcrumb && (
              <div
                ref={switcherContainerRef}
                className="relative hidden md:flex items-center gap-1 min-w-0 max-w-[260px] lg:max-w-[320px]"
              >
                <button
                  type="button"
                  aria-expanded={isSwitcherOpen}
                  aria-controls="header-shelf-switcher-list"
                  data-testid="header-shelf-switcher"
                  onClick={() => setIsSwitcherOpen(prev => !prev)}
                  className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg bg-surface-container-low/80 hover:bg-surface-container border border-outline-variant/60 text-xs font-sans font-semibold text-on-surface transition-colors min-w-0 max-w-[200px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  {currentLibraryId ? (
                    <Library
                      className="w-3.5 h-3.5 text-tertiary shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <BookOpen
                      className="w-3.5 h-3.5 text-tertiary shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{currentContextLabel}</span>
                  <ChevronDown
                    className={cn(
                      'w-3.5 h-3.5 text-on-surface-variant shrink-0 transition-transform duration-150',
                      isSwitcherOpen && 'rotate-180',
                    )}
                    aria-hidden="true"
                  />
                </button>

                {subRouteLabel && (
                  <span
                    className="inline-flex items-center gap-1 text-xs font-sans font-medium text-on-surface-variant min-w-0"
                    aria-current="page"
                  >
                    <ChevronRight
                      className="w-3.5 h-3.5 text-outline shrink-0"
                      aria-hidden="true"
                    />
                    <span className="truncate">{subRouteLabel}</span>
                  </span>
                )}

                {isSwitcherOpen && (
                  <div
                    id="header-shelf-switcher-list"
                    className="absolute top-full left-0 mt-1.5 w-64 rounded-xl bg-surface border border-outline-variant/75 shadow-elevation-3 p-1.5 z-50"
                  >
                    <ul className="space-y-0.5">
                      <li>
                        <Link
                          to={readingRoomPath}
                          aria-current={isAtReadingRoom ? 'page' : undefined}
                          onMouseEnter={() =>
                            preloadRouteByPathname(readingRoomPath)
                          }
                          onClick={event => {
                            if (
                              event.metaKey ||
                              event.ctrlKey ||
                              event.shiftKey ||
                              event.altKey ||
                              event.button !== 0
                            ) {
                              return;
                            }
                            event.preventDefault();
                            handleNavigateWayfinding(readingRoomPath);
                          }}
                          className={cn(
                            'flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-sans transition-colors',
                            isAtReadingRoom
                              ? 'bg-surface-container text-primary font-semibold'
                              : 'text-on-surface hover:bg-surface-container-low font-medium',
                          )}
                        >
                          <span className="inline-flex items-center gap-2 min-w-0">
                            <BookOpen
                              className="w-3.5 h-3.5 text-tertiary shrink-0"
                              aria-hidden="true"
                            />
                            <span className="truncate">
                              Personal Reading Room
                            </span>
                          </span>
                        </Link>
                      </li>
                      {cachedLibraries.length > 0 && (
                        <li
                          className="pt-1.5 pb-1 px-2.5 metadata-eyebrow text-[10px]"
                          aria-hidden="true"
                        >
                          Your Shelves
                        </li>
                      )}
                      {cachedLibraries.map(lib => {
                        const isOwnedLib = Boolean(
                          lib.isOwner ||
                          (user?.uid && lib.ownerId === user.uid),
                        );
                        const targetPath = getLibraryPath(lib.id, {
                          username,
                          isOwned: isOwnedLib,
                        });
                        const isCurrentLib = lib.id === currentLibraryId;
                        return (
                          <li key={lib.id}>
                            <Link
                              to={targetPath}
                              aria-current={isCurrentLib ? 'page' : undefined}
                              onMouseEnter={() =>
                                preloadRouteByPathname(targetPath)
                              }
                              onClick={event => {
                                if (
                                  event.metaKey ||
                                  event.ctrlKey ||
                                  event.shiftKey ||
                                  event.altKey ||
                                  event.button !== 0
                                ) {
                                  return;
                                }
                                event.preventDefault();
                                handleNavigateWayfinding(targetPath);
                              }}
                              className={cn(
                                'flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-sans transition-colors',
                                isCurrentLib
                                  ? 'bg-surface-container text-primary font-semibold'
                                  : 'text-on-surface hover:bg-surface-container-low font-medium',
                              )}
                            >
                              <span className="inline-flex items-center gap-2 min-w-0">
                                <Library
                                  className="w-3.5 h-3.5 text-on-surface-variant shrink-0"
                                  aria-hidden="true"
                                />
                                <span className="truncate">
                                  {toTitleCase(lib.name)}
                                </span>
                              </span>
                              {typeof lib.bookCount === 'number' && (
                                <span className="font-mono tabular-nums text-[11px] text-on-surface-variant shrink-0">
                                  {lib.bookCount}
                                </span>
                              )}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              data-testid="command-palette-trigger"
              aria-keyshortcuts="Meta+K Control+K"
              onClick={() => setIsCommandPaletteOpen(true)}
              onMouseEnter={() => void loadCommandPaletteDialog()}
              onFocus={() => void loadCommandPaletteDialog()}
              className="inline-flex items-center justify-center sm:justify-between gap-2 h-11 w-11 sm:h-9 sm:w-auto sm:min-w-[180px] lg:min-w-[220px] sm:px-3 rounded-lg bg-surface-container-low/80 hover:bg-surface-container border border-outline-variant/65 text-xs font-sans text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only truncate">
                  Search shelves…
                </span>
              </span>
              <kbd
                aria-hidden="true"
                className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded bg-surface border border-outline-variant/70 font-mono text-[10px] font-medium text-on-surface-variant leading-none shrink-0"
              >
                {isApplePlatform ? '⌘K' : 'Ctrl K'}
              </kbd>
            </button>
          </nav>

          {/* Zone 3: Connectivity & User Profile Action */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <ConnectivityBanner />
            <Button
              type="button"
              variant="ghost"
              onClick={() => setIsProfileOpen(true)}
              onMouseEnter={() => void loadUserProfileDialog()}
              onFocus={() => void loadUserProfileDialog()}
              className="group flex items-center gap-2.5 p-1 sm:px-2.5 sm:py-1.5 h-auto rounded-lg hover:bg-surface-container border border-transparent hover:border-outline-variant/60 transition-all min-h-[44px] min-w-[44px]"
              title="Account & Settings"
            >
              <span className="hidden md:inline-block text-xs font-sans font-medium text-on-surface-variant group-hover:text-primary transition-colors max-w-[140px] truncate leading-normal self-center">
                {user?.displayName ||
                  user?.email?.split('@')[0] ||
                  'My Account'}
              </span>
              <span className="sr-only">
                <span className="hidden md:inline"> — </span>
                Open profile and settings
              </span>
              <div
                aria-hidden="true"
                className="h-8 w-8 border border-outline-variant/70 shadow-2xs rounded-full bg-surface-container flex items-center justify-center overflow-hidden group-hover:border-primary/40 transition-all shrink-0"
              >
                {user?.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt=""
                    decoding="async"
                    className="w-full h-full object-cover rounded-full"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="text-primary font-display font-bold text-sm leading-none flex items-center justify-center">
                    {user?.email?.[0]?.toUpperCase() || 'U'}
                  </div>
                )}
              </div>
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 min-h-0 min-w-0 flex flex-col relative w-full pb-[env(safe-area-inset-bottom,0px)] focus:outline-none"
      >
        {children || <Outlet />}
      </main>

      {/* Global Cmd+K Command Palette */}
      {isCommandPaletteOpen && (
        <Suspense fallback={null}>
          <LazyCommandPaletteDialog
            isOpen={isCommandPaletteOpen}
            onClose={() => setIsCommandPaletteOpen(false)}
            currentLibraryId={currentLibraryId}
            onOpenExport={() => setIsExportOpen(true)}
            onOpenProfile={() => setIsProfileOpen(true)}
          />
        </Suspense>
      )}

      {/* User Profile Dialog */}
      {isProfileOpen && (
        <Suspense fallback={null}>
          <LazyUserProfileDialog
            isOpen={isProfileOpen}
            onClose={() => setIsProfileOpen(false)}
            currentLibraryId={currentLibraryId}
            onOpenExport={() => {
              setIsProfileOpen(false);
              setIsExportOpen(true);
            }}
            onOpenTour={() => {
              setIsProfileOpen(false);
              setIsTourOpen(true);
            }}
          />
        </Suspense>
      )}

      {/* Quick Tour Welcome Showcase (accessible anytime from Profile dialog) */}
      {isTourOpen && (
        <Suspense fallback={null}>
          <LazyWelcomeOnboardingDialog
            isOpen={isTourOpen}
            readerName={
              user?.displayName?.split(' ')[0] ||
              user?.email?.split('@')[0] ||
              'Reader'
            }
            claimedUsername={username}
            onUsernameClaimed={result => {
              if (isAtReadingRoom) {
                void navigate(getReadingRoomPath(result.username), {
                  replace: true,
                });
              }
            }}
            onDismiss={() => setIsTourOpen(false)}
            onCreateLibrary={() => {
              setIsTourOpen(false);
              void navigate(`${readingRoomPath}?action=create-library`);
            }}
            onTrackBook={() => {
              setIsTourOpen(false);
              void navigate(`${readingRoomPath}?action=track-book`);
            }}
          />
        </Suspense>
      )}

      {/* Unified App-Wide Export Dialog */}
      {isExportOpen && (
        <Suspense fallback={null}>
          <LazyConnectedExportBooksDialog
            isOpen={isExportOpen}
            onClose={() => setIsExportOpen(false)}
            initialLibraryId={currentLibraryId}
          />
        </Suspense>
      )}
    </div>
  );
}
