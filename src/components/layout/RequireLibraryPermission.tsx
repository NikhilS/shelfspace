import type React from 'react';
import {useEffect, useRef} from 'react';
import {useParams, useLocation, useNavigate} from 'react-router-dom';
import {useAuth} from '../../stores/authStore';
import {useAppPermissions} from '../../hooks/useAppPermissions';
import {useLibraryPermissions} from '../../hooks/useLibraryPermissions';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {AlertCircle, ArrowLeft, LogOut} from 'lucide-react';
import {Button} from '../ui/button';
import {BookshelfBookendsIllustration} from '../ui/empty-state-illustrations';
import {SuspenseFallbackRouter} from './SuspenseFallbackRouter';
import {trpc} from '../../lib/trpc';
import {preloadRouteByPathname} from '../../lib/routePreload';
import {getLibraryPath, stripHandlePrefix} from '../../lib/routes';

interface RequireLibraryPermissionProps {
  children?: React.ReactNode;
  requires: 'owner' | 'editor' | 'viewer';
  requireAdmin?: boolean;
}

export function shouldPrefetchFullBookListForPath(pathname: string): boolean {
  const {restPath} = stripHandlePrefix(pathname || '');
  const clean = restPath.split('?')[0]?.replace(/\/+$/, '') || '';
  if (!clean.startsWith('/library/')) {
    return false;
  }
  if (
    clean.includes('/book/') ||
    clean.endsWith('/add') ||
    clean.endsWith('/staging')
  ) {
    return false;
  }
  return true;
}

export function RequireLibraryPermission({
  children,
  requires,
  requireAdmin = false,
}: RequireLibraryPermissionProps) {
  const params = useParams<Record<string, string>>();
  const location = useLocation();
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();
  const libraryId = params.id || params.libraryId;
  const {user, logOut, isOptimisticShell = false} = useAuth() ?? {};
  const {isAdmin, isLoadingPermissions, username} = useAppPermissions();
  const {canEdit, isOwner, canView, role, loading, isError} =
    useLibraryPermissions(libraryId, user?.uid);

  const utils = trpc.useUtils();
  const utilsRef = useRef(utils);
  utilsRef.current = utils;

  // Preload view chunk and prefetch book list only on collection-consuming routes
  // (never download 1,000 books when opening a single BookDetails monograph, AddBook, or Staging)
  useEffect(() => {
    preloadRouteByPathname(location.pathname);
    if (!isOnline) {
      return;
    }
    if (
      libraryId &&
      user?.uid &&
      !isOptimisticShell &&
      shouldPrefetchFullBookListForPath(location.pathname)
    ) {
      void utilsRef.current.books.list.prefetch(
        {libraryId},
        {staleTime: 1000 * 60 * 5},
      );
    }
  }, [libraryId, user?.uid, isOptimisticShell, location.pathname, isOnline]);

  // When offline, block mutating editor/owner routes with a friendly read-only offline notice
  if (!isOnline && (requires === 'editor' || requires === 'owner')) {
    const returnPath = libraryId
      ? getLibraryPath(libraryId, {username, isOwned: isOwner})
      : getLibraryPath('', {username});
    return (
      <div className="flex-1 bg-surface flex flex-col items-center justify-center p-6 text-center text-on-surface min-h-[60vh]">
        <div className="max-w-md w-full bg-surface-container-low border border-outline-variant/40 rounded-2xl p-8 space-y-5 shadow-elevation-1">
          <BookshelfBookendsIllustration className="mx-auto" />
          <div className="space-y-2">
            <h1 className="font-display text-2xl font-semibold text-on-surface">
              Available When You&apos;re Back Online
            </h1>
            <p className="font-sans text-sm text-on-surface-variant leading-relaxed">
              Adding books and Shelf Care require an internet connection. Your
              saved shelves remain open for browsing while offline.
            </p>
          </div>
          <div className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void navigate(returnPath)}
              className="w-full gap-2 rounded-lg font-sans font-semibold"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>
                {libraryId ? 'Back to Library' : 'Return to Reading Room'}
              </span>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // For viewer routes, mount children immediately while library.get is in flight
  // so lazy chunks and child queries run in parallel with server-enforced RBAC.
  if (loading || (requireAdmin && isLoadingPermissions)) {
    if (requires === 'viewer' && !requireAdmin && !isError) {
      return <>{children}</>;
    }
    return <SuspenseFallbackRouter />;
  }

  let hasAccess = false;
  if (role && (!requireAdmin || isAdmin)) {
    if (requires === 'viewer' && canView) {
      hasAccess = true;
    }
    if (requires === 'editor' && canEdit) {
      hasAccess = true;
    }
    if (requires === 'owner' && isOwner) {
      hasAccess = true;
    }
  }

  if (!hasAccess) {
    if (!isOnline && !role) {
      return (
        <div className="flex-1 bg-surface flex flex-col items-center justify-center p-6 text-center text-on-surface min-h-[60vh]">
          <div className="max-w-md w-full bg-surface-container-low border border-outline-variant/40 rounded-2xl p-8 space-y-5 shadow-elevation-1">
            <BookshelfBookendsIllustration className="mx-auto" />
            <div className="space-y-2">
              <h1 className="font-display text-2xl font-semibold text-on-surface">
                Not Available Offline Yet
              </h1>
              <p className="font-sans text-sm text-on-surface-variant leading-relaxed">
                This library hasn&apos;t been saved to your device&apos;s
                offline archive yet. Connect to the internet once to open and
                cache this shelf.
              </p>
            </div>
            <div className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void navigate('/')}
                className="w-full gap-2 rounded-lg font-sans font-semibold"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Return to Reading Room</span>
              </Button>
            </div>
          </div>
        </div>
      );
    }

    const requiredPermissionLabel =
      requireAdmin && !isAdmin ? 'admin' : requires;

    return (
      <div className="flex-1 bg-surface flex flex-col items-center justify-center p-6 text-center text-on-surface min-h-[60vh]">
        <div className="max-w-md w-full bg-surface-container-low border border-outline-variant/40 rounded-2xl p-8 space-y-5 shadow-elevation-1">
          <div className="w-14 h-14 bg-error/10 text-error rounded-full flex items-center justify-center mx-auto">
            <AlertCircle className="w-7 h-7" />
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl sm:text-3xl font-display font-semibold text-on-surface">
              Access Denied
            </h1>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              You don&apos;t have the necessary permissions (
              {requiredPermissionLabel}) to view this page.
            </p>
          </div>

          {user?.email && (
            <div className="px-3.5 py-2.5 rounded-xl bg-surface border border-outline-variant/50 text-xs font-sans text-on-surface-variant">
              Signed in as{' '}
              <strong className="font-medium text-on-surface">
                {user.email}
              </strong>
            </div>
          )}

          <div className="pt-1 flex flex-col gap-2">
            <Button
              type="button"
              onClick={() => void navigate('/')}
              variant="default"
              className="w-full gap-2 rounded-lg font-sans font-semibold"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Return to Reading Room</span>
            </Button>

            {typeof logOut === 'function' && (
              <Button
                type="button"
                variant="outline"
                onClick={() => void logOut()}
                className="w-full gap-2 rounded-lg font-sans font-medium text-xs"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Switch Account</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
