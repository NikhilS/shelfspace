import React, {Suspense, lazy} from 'react';
import {LayoutGroup, LazyMotion, MotionConfig} from 'motion/react';
import {QueryClientProvider} from '@tanstack/react-query';
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  Outlet,
  useLocation,
  useParams,
} from 'react-router-dom';
import {trpc, trpcClient} from './lib/trpc';
import {
  queryClient,
  isQueryCacheRestored,
  subscribeToQueryCacheRestore,
} from './lib/queryClient';
import {initAuthListener} from './lib/authListener';
import {useAuthStore} from './stores/authStore';
import {useAppStore} from './stores/appStore';
import {useAppPermissions} from './hooks/useAppPermissions';
import {ErrorBoundary} from './components/layout/ErrorBoundary';
import {Toaster, toast} from 'sonner';
import {AppLayout} from './components/layout/AppLayout';
import {
  ScrollToTop,
  getRouteBoundaryKey,
} from './components/layout/ScrollToTop';
import {RequireLibraryPermission} from './components/layout/RequireLibraryPermission';
import {BookLoader} from './components/ui/loader';
import {
  SuspenseFallbackRouter,
  useTrackNavigationWarmth,
} from './components/layout/SuspenseFallbackRouter';
import {useDebug} from './stores/debugStore';
import {Button} from './components/ui/button';
import {
  VISUALIZER_DESCRIPTORS,
  type VisualizerId,
} from './constants/visualizerDescriptors';
import {VISUALIZER_COMPONENT_LOADERS} from './lib/routePreload';
import {resolveEffectiveTheme, syncDocumentThemeAndMeta} from './lib/themeSync';
import {
  initPwaInstallCapture,
  requestPersistentClientStorage,
} from './lib/pwaInstallManager';

// Initialize Auth & Early PWA Install Prompt Capture
initAuthListener();
initPwaInstallCapture();

function loadMotionFeatures() {
  return import('./lib/motionFeatures').then(m => m.motionFeatures);
}

async function retryModuleImport<Module>(
  factory: () => Promise<Module>,
): Promise<Module> {
  try {
    return await factory();
  } catch {
    await new Promise<void>(resolve => {
      setTimeout(resolve, 400);
    });
    return await factory();
  }
}

const ReadingRoomView = lazy(() =>
  retryModuleImport(() =>
    import('./pages/ReadingRoomView').then(m => ({default: m.ReadingRoomView})),
  ),
);
const LoginView = lazy(() =>
  retryModuleImport(() =>
    import('./pages/LoginView').then(m => ({default: m.LoginView})),
  ),
);
const WaitlistView = lazy(() =>
  retryModuleImport(() =>
    import('./pages/WaitlistView').then(m => ({
      default: m.WaitlistView,
    })),
  ),
);
const AccessGateIllustration = lazy(() =>
  retryModuleImport(() =>
    import('./components/ui/gate-spot-illustrations').then(m => ({
      default: m.AccessGateIllustration,
    })),
  ),
);
const LibraryView = lazy(() =>
  retryModuleImport(() =>
    import('./pages/LibraryView').then(m => ({default: m.LibraryView})),
  ),
);
const BookDetailsView = lazy(() =>
  retryModuleImport(() =>
    import('./pages/BookDetailsView').then(m => ({default: m.BookDetailsView})),
  ),
);
const AddBookView = lazy(() =>
  retryModuleImport(() =>
    import('./pages/AddBookView').then(m => ({default: m.AddBookView})),
  ),
);
const ShelfCareView = lazy(() =>
  retryModuleImport(() =>
    import('./pages/ShelfCareView').then(m => ({default: m.ShelfCareView})),
  ),
);
const StagingView = lazy(() =>
  retryModuleImport(() =>
    import('./pages/StagingView').then(m => ({default: m.StagingView})),
  ),
);
const AdminView = lazy(() =>
  retryModuleImport(() =>
    import('./pages/AdminView').then(m => ({default: m.AdminView})),
  ),
);
const OauthAuthorizeView = lazy(() =>
  retryModuleImport(() =>
    import('./pages/OauthAuthorizeView').then(m => ({
      default: m.OauthAuthorizeView,
    })),
  ),
);
const DevelopersView = lazy(() =>
  retryModuleImport(() =>
    import('./pages/DevelopersView').then(m => ({
      default: m.DevelopersView,
    })),
  ),
);
const ShareTargetView = lazy(() =>
  retryModuleImport(() =>
    import('./pages/ShareTargetView').then(m => ({
      default: m.ShareTargetView,
    })),
  ),
);
const LazyDiagnosticsRuntime = lazy(() =>
  retryModuleImport(() =>
    import('./debug/DiagnosticsRuntime').then(m => ({
      default: m.DiagnosticsRuntime,
    })),
  ),
);

const LAZY_VISUALIZER_VIEWS = new Map<
  VisualizerId,
  React.LazyExoticComponent<React.ComponentType>
>(
  VISUALIZER_DESCRIPTORS.map(descriptor => [
    descriptor.id,
    lazy(() => retryModuleImport(VISUALIZER_COMPONENT_LOADERS[descriptor.id])),
  ]),
);

function LoadingScreen() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <BookLoader size="lg" />
    </div>
  );
}

function NavigationWarmthCommit() {
  useTrackNavigationWarmth();
  return null;
}

function PageWrapper({children}: {children?: React.ReactNode}) {
  const location = useLocation();
  const routeBoundaryKey = getRouteBoundaryKey(location.pathname);

  return (
    <div className="w-full flex-1">
      <ErrorBoundary key={routeBoundaryKey}>
        <Suspense key={routeBoundaryKey} fallback={<SuspenseFallbackRouter />}>
          <NavigationWarmthCommit />
          {children || <Outlet />}
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}

function PrivateRoute({children}: {children?: React.ReactNode}) {
  const {user, isAuthReady, isOptimisticShell = false} = useAuthStore();
  const [isCacheRestored, setIsCacheRestored] = React.useState(() =>
    isQueryCacheRestored(),
  );

  React.useEffect(() => {
    if (isCacheRestored) {
      return undefined;
    }
    return subscribeToQueryCacheRestore(() => {
      setIsCacheRestored(true);
    });
  }, [isCacheRestored]);

  const isOffline =
    typeof navigator !== 'undefined' && navigator.onLine === false;

  if (!isAuthReady || ((isOffline || isOptimisticShell) && !isCacheRestored)) {
    return <LoadingScreen />;
  }

  if (!user) {
    return <Navigate to="/login" />;
  }

  return <>{children || <Outlet />}</>;
}

function LegacyShelfCareRedirect() {
  const {id} = useParams<{id: string}>();
  const location = useLocation();
  const target = id
    ? `/library/${encodeURIComponent(id)}/shelf-care${location.search}${location.hash}`
    : '/';
  return <Navigate to={target} replace />;
}

function AnimatedRoutes() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route
          path="/login"
          element={
            <Suspense fallback={<LoadingScreen />}>
              <PageWrapper>
                <LoginView />
              </PageWrapper>
            </Suspense>
          }
        />

        <Route
          path="/developers"
          element={
            <Suspense fallback={<LoadingScreen />}>
              <PageWrapper>
                <DevelopersView />
              </PageWrapper>
            </Suspense>
          }
        />

        <Route
          path="/oauth/authorize"
          element={
            <Suspense fallback={<LoadingScreen />}>
              <PageWrapper>
                <OauthAuthorizeView />
              </PageWrapper>
            </Suspense>
          }
        />

        <Route
          element={
            <PrivateRoute>
              <AppLayout>
                <PageWrapper />
              </AppLayout>
            </PrivateRoute>
          }
        >
          <Route path="/" element={<ReadingRoomView />} />
          <Route path="/admin" element={<AdminView />} />

          <Route
            path="/library/:id"
            element={
              <RequireLibraryPermission requires="viewer">
                <LibraryView />
              </RequireLibraryPermission>
            }
          />

          <Route
            path="/library/:id/collection"
            element={
              <RequireLibraryPermission requires="viewer">
                <LibraryView />
              </RequireLibraryPermission>
            }
          />

          <Route
            path="/library/:id/add"
            element={
              <RequireLibraryPermission requires="editor">
                <AddBookView />
              </RequireLibraryPermission>
            }
          />

          <Route
            path="/library/:id/shelf-care"
            element={
              <RequireLibraryPermission requires="editor">
                <ShelfCareView />
              </RequireLibraryPermission>
            }
          />

          <Route
            path="/library/:id/spruce-up"
            element={<LegacyShelfCareRedirect />}
          />

          <Route
            path="/library/:id/staging"
            element={
              <RequireLibraryPermission requires="editor">
                <StagingView />
              </RequireLibraryPermission>
            }
          />

          {VISUALIZER_DESCRIPTORS.map(descriptor => {
            const ViewComponent = LAZY_VISUALIZER_VIEWS.get(descriptor.id);
            if (!ViewComponent) {
              return null;
            }
            return (
              <Route
                key={`lib-vis-${descriptor.id}`}
                path={descriptor.libraryRoutePath}
                element={
                  <RequireLibraryPermission
                    requires={descriptor.requiredPermission}
                  >
                    <ViewComponent />
                  </RequireLibraryPermission>
                }
              />
            );
          })}

          <Route path="/reading/add" element={<AddBookView />} />
          <Route path="/share-target" element={<ShareTargetView />} />

          {VISUALIZER_DESCRIPTORS.filter(d => Boolean(d.readingRoutePath)).map(
            descriptor => {
              const ViewComponent = LAZY_VISUALIZER_VIEWS.get(descriptor.id);
              if (!ViewComponent || !descriptor.readingRoutePath) {
                return null;
              }
              return (
                <Route
                  key={`reading-vis-${descriptor.id}`}
                  path={descriptor.readingRoutePath}
                  element={<ViewComponent />}
                />
              );
            },
          )}

          <Route
            path="/library/:libraryId/book/:bookId"
            element={
              <RequireLibraryPermission requires="viewer">
                <BookDetailsView />
              </RequireLibraryPermission>
            }
          />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}

function AuthGuard({children}: {children: React.ReactNode}) {
  const location = useLocation();
  const isPublicDocsRoute = location.pathname.startsWith('/developers');
  const {
    user,
    isAuthReady,
    authError,
    logOut,
    isOptimisticShell = false,
  } = useAuthStore();
  const {
    isAppAllowed,
    isLoadingPermissions,
    isPermissionsError,
    refetchPermissions,
  } = useAppPermissions();

  const isOffline =
    typeof navigator !== 'undefined' && navigator.onLine === false;

  // Request persistent IndexedDB storage for signed-in users (not only standalone PWAs)
  React.useEffect(() => {
    if (user && !isOptimisticShell) {
      void requestPersistentClientStorage();
    }
  }, [user, isOptimisticShell]);

  if (
    !isPublicDocsRoute &&
    !isOffline &&
    isAuthReady &&
    user &&
    !isOptimisticShell &&
    !isLoadingPermissions &&
    isPermissionsError
  ) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="min-h-screen bg-surface flex flex-col items-center justify-center p-6 text-center text-on-surface"
      >
        <div className="max-w-md w-full bento-card rounded-2xl p-8 space-y-5 shadow-elevation-2">
          <Suspense fallback={<div className="h-[72px]" aria-hidden="true" />}>
            <AccessGateIllustration variant="unavailable" />
          </Suspense>
          <h1 className="text-2xl font-display font-semibold tracking-tight text-on-surface [text-wrap:balance]">
            Temporarily Unable to Verify Access
          </h1>
          <p className="text-on-surface-variant leading-relaxed">
            Our access service is briefly unavailable. Your account has not been
            revoked — please try again in a moment.
          </p>
          <div className="flex flex-col gap-3 pt-2">
            <Button
              type="button"
              variant="default"
              onClick={() => void refetchPermissions()}
              className="w-full"
            >
              Try Again
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={logOut}
              className="w-full"
            >
              Sign Out
            </Button>
          </div>
        </div>
      </main>
    );
  }

  if (
    !isPublicDocsRoute &&
    !isOffline &&
    isAuthReady &&
    user &&
    !isOptimisticShell &&
    !isLoadingPermissions &&
    !isAppAllowed
  ) {
    return (
      <Suspense fallback={<LoadingScreen />}>
        <WaitlistView
          user={{
            email: user.email || '',
            displayName: user.displayName,
            photoURL: user.photoURL,
          }}
          onRefetchPermissions={refetchPermissions}
          onSignOut={logOut}
        />
      </Suspense>
    );
  }

  if (isAuthReady && authError) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="min-h-screen bg-background flex flex-col items-center justify-center p-6 text-center text-on-surface"
      >
        <div className="max-w-md w-full bento-card rounded-2xl p-8 space-y-5 shadow-elevation-2">
          <Suspense fallback={<div className="h-[72px]" aria-hidden="true" />}>
            <AccessGateIllustration variant="denied" />
          </Suspense>
          <h1 className="text-2xl sm:text-3xl font-display font-semibold tracking-tight text-on-surface [text-wrap:balance]">
            Access Denied
          </h1>
          <p className="text-on-surface-variant leading-relaxed">{authError}</p>
          <div className="pt-2">
            <Button
              type="button"
              variant="default"
              onClick={logOut}
              className="w-full"
            >
              Go Back
            </Button>
          </div>
        </div>
      </main>
    );
  }

  return <>{children}</>;
}

function ThemeProvider({children}: {children: React.ReactNode}) {
  const {theme} = useAppStore();

  React.useEffect(() => {
    syncDocumentThemeAndMeta(theme);
  }, [theme]);

  // Listen for system theme changes if mode is 'system'
  React.useEffect(() => {
    if (
      theme !== 'system' ||
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      syncDocumentThemeAndMeta('system');
    };

    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [theme]);

  return <>{children}</>;
}

function AdminDiagnosticsGate() {
  const {user} = useAuthStore();
  const {isAdmin} = useAppPermissions();
  const {isDebugMode, toggleDebugMode} = useDebug();
  const canUseDiagnostics = Boolean(user && isAdmin);

  React.useEffect(() => {
    if (!canUseDiagnostics) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === 'd'
      ) {
        event.preventDefault();
        toggleDebugMode();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [canUseDiagnostics, toggleDebugMode]);

  if (!canUseDiagnostics || !isDebugMode) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <LazyDiagnosticsRuntime />
    </Suspense>
  );
}

function ThemedToaster() {
  const {theme} = useAppStore();
  const [effectiveTheme, setEffectiveTheme] = React.useState<'light' | 'dark'>(
    () => resolveEffectiveTheme(theme),
  );

  React.useEffect(() => {
    setEffectiveTheme(resolveEffectiveTheme(theme));
    if (
      theme !== 'system' ||
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return undefined;
    }
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      setEffectiveTheme(resolveEffectiveTheme('system'));
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [theme]);

  return (
    <Toaster
      position="bottom-right"
      theme={effectiveTheme}
      toastOptions={{
        classNames: {
          toast:
            '!bg-surface !text-on-surface !border !border-outline-variant/80 !shadow-elevation-2 !font-sans !rounded-xl',
          title: '!text-on-surface !font-medium',
          description: '!text-on-surface-variant',
          actionButton:
            '!bg-primary !text-on-primary !rounded-lg !font-sans !font-semibold',
          cancelButton:
            '!bg-surface-container !text-on-surface-variant !rounded-lg !font-sans',
        },
      }}
    />
  );
}

function PostBootStaleChunkWatcher() {
  React.useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    let hasShownPrompt = false;
    const handlePreloadError = (event: Event) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      if (typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      if (hasShownPrompt) {
        return;
      }
      hasShownPrompt = true;
      toast('A newer version of book(ish) is ready', {
        description: 'Refresh to load the updated view.',
        duration: 15_000,
        action: {
          label: 'Refresh',
          onClick: () => {
            window.location.reload();
          },
        },
      });
    };
    window.addEventListener('vite:preloadError', handlePreloadError);
    return () => {
      window.removeEventListener('vite:preloadError', handlePreloadError);
    };
  }, []);
  return null;
}

export function App() {
  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <ErrorBoundary>
          <ThemeProvider>
            <BrowserRouter>
              <AuthGuard>
                <LazyMotion features={loadMotionFeatures} strict>
                  <MotionConfig reducedMotion="user">
                    <LayoutGroup id="archival-cover-transitions">
                      <AnimatedRoutes />
                      <AdminDiagnosticsGate />
                      <PostBootStaleChunkWatcher />
                    </LayoutGroup>
                  </MotionConfig>
                </LazyMotion>
              </AuthGuard>
            </BrowserRouter>
            <ThemedToaster />
          </ThemeProvider>
        </ErrorBoundary>
      </QueryClientProvider>
    </trpc.Provider>
  );
}
