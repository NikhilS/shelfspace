import {useEffect} from 'react';
import {useLocation} from 'react-router-dom';
import {useQueryClient, type QueryClient} from '@tanstack/react-query';
import {useAuthStore} from '../../stores/authStore';
import {registerClientCacheResetHandler} from '../../lib/queryClient';
import {stripHandlePrefix} from '../../lib/routes';
import {
  selectLibraryBooks,
  useEntityCacheStore,
} from '../../stores/entityCacheStore';
import {type Library, type Book} from '../../types';
import {
  LibraryMainSkeleton,
  DashboardMainSkeleton,
  SpatialMapSkeleton,
  TimelineViewSkeleton,
  BookDetailsSkeleton,
  WorkbenchFormSkeleton,
  type LibrarySkeletonViewType,
} from '../book/LibrarySkeletons';

// Session-scoped history tracking for visited libraries, reading shelf, and paths
const visitedLibraryIds = new Set<string>();
const visitedRoutePaths = new Set<string>();
let hasVisitedReadingShelf = false;

export function markLibraryVisited(libraryId: string): void {
  if (libraryId) {
    visitedLibraryIds.add(libraryId);
  }
}

export function isLibraryVisited(libraryId: string): boolean {
  return visitedLibraryIds.has(libraryId);
}

export function markRouteVisited(pathname: string): void {
  if (pathname) {
    visitedRoutePaths.add(pathname);
  }
  const {handle, restPath} = stripHandlePrefix(pathname);
  const libMatch = restPath.match(/^\/library\/([^/]+)/);
  if (libMatch?.[1]) {
    visitedLibraryIds.add(libMatch[1]);
  }
  if (
    restPath === '/' ||
    restPath.startsWith('/reading') ||
    (Boolean(handle) && !restPath.startsWith('/library/'))
  ) {
    hasVisitedReadingShelf = true;
  }
}

export function resetSuspenseNavigationHistory(): void {
  visitedLibraryIds.clear();
  visitedRoutePaths.clear();
  hasVisitedReadingShelf = false;
}

registerClientCacheResetHandler(() => {
  resetSuspenseNavigationHistory();
});

export interface RouteFallbackDescriptor {
  routeCategory: 'dashboard' | 'library' | 'reading' | 'other';
  libraryId?: string;
  viewType?: LibrarySkeletonViewType;
  tab?: 'overview' | 'collection';
}

export function parseRouteForFallback(
  pathname: string,
  search = '',
): RouteFallbackDescriptor {
  const {handle, restPath} = stripHandlePrefix(pathname);
  const normalizedPath = restPath;
  if (normalizedPath === '/') {
    return {routeCategory: 'dashboard'};
  }

  // Match /library/:id and sub-routes (including /@handle/library/:id)
  const libMatch = normalizedPath.match(/^\/library\/([^/]+)(?:\/(.*))?$/);
  if (libMatch) {
    const libraryId = libMatch[1];
    const subPath = (libMatch[2] || '').replace(/\/+$/, '');
    const params = new URLSearchParams(search);
    const queryTab = params.get('tab');

    if (!subPath) {
      const tab = queryTab === 'collection' ? 'collection' : 'overview';
      return {
        routeCategory: 'library',
        libraryId,
        viewType: tab,
        tab,
      };
    }

    if (subPath === 'collection') {
      return {
        routeCategory: 'library',
        libraryId,
        viewType: 'collection',
        tab: 'collection',
      };
    }

    if (subPath === 'constellation') {
      return {
        routeCategory: 'library',
        libraryId,
        viewType: 'constellation',
      };
    }

    if (subPath === 'map') {
      return {
        routeCategory: 'library',
        libraryId,
        viewType: 'world-map',
      };
    }

    if (subPath === 'timeline') {
      return {
        routeCategory: 'library',
        libraryId,
        viewType: 'timeline',
      };
    }

    if (subPath === 'add') {
      return {
        routeCategory: 'library',
        libraryId,
        viewType: 'add-book',
      };
    }

    if (subPath === 'shelf-care') {
      return {
        routeCategory: 'library',
        libraryId,
        viewType: 'shelf-care',
      };
    }

    if (subPath === 'staging') {
      return {
        routeCategory: 'library',
        libraryId,
        viewType: 'staging',
      };
    }

    if (subPath === 'swipe') {
      return {
        routeCategory: 'library',
        libraryId,
        viewType: 'swipe',
      };
    }

    if (subPath.startsWith('book/')) {
      return {
        routeCategory: 'library',
        libraryId,
        viewType: 'book-details',
      };
    }

    return {
      routeCategory: 'library',
      libraryId,
      viewType: 'overview',
      tab: 'overview',
    };
  }

  // Match /reading/* routes and /@handle/<reading-subroute>
  const readingMatch = normalizedPath.match(/^\/reading(?:\/(.*))?$/);
  const handleSubPath =
    !readingMatch && handle ? normalizedPath.replace(/^\/+/, '') : null;
  if (readingMatch || handleSubPath !== null) {
    const subPath = (
      readingMatch ? readingMatch[1] || '' : handleSubPath || ''
    ).replace(/\/+$/, '');
    if (subPath === 'constellation') {
      return {routeCategory: 'reading', viewType: 'constellation'};
    }
    if (subPath === 'map') {
      return {routeCategory: 'reading', viewType: 'world-map'};
    }
    if (subPath === 'timeline') {
      return {routeCategory: 'reading', viewType: 'timeline'};
    }
    if (subPath === 'add') {
      return {routeCategory: 'reading', viewType: 'add-book'};
    }
    if (subPath.startsWith('book/')) {
      return {routeCategory: 'reading', viewType: 'book-details'};
    }
    if (readingMatch) {
      return {routeCategory: 'reading', viewType: 'overview'};
    }
  }

  return {routeCategory: 'other'};
}

function isCachedLibraryRecord(
  value: Record<string, unknown>,
  libraryId: string,
): value is Record<string, unknown> & Library {
  return value.id === libraryId && typeof value.name === 'string';
}

function extractCachedLibrary(
  qc: QueryClient,
  libraryId: string,
): Library | null {
  if (!libraryId) {
    return null;
  }

  // 1. Check normalized entity cache store first
  const fromEntityStore =
    useEntityCacheStore.getState().librariesById[libraryId];
  if (fromEntityStore) {
    return fromEntityStore;
  }

  // 2. Inspect TanStack Query cache entries
  const allQueries = qc.getQueriesData({});
  for (const [, data] of allQueries) {
    if (!data || typeof data !== 'object') {
      continue;
    }
    const record = data as Record<string, unknown>;
    if (isCachedLibraryRecord(record, libraryId)) {
      return record;
    }
    if (Array.isArray(record.libraries)) {
      const match = (record.libraries as Library[]).find(
        l => l && l.id === libraryId,
      );
      if (match) {
        return match;
      }
    }
  }

  return null;
}

function extractCachedBooks(
  qc: QueryClient,
  libraryId: string,
): Book[] | undefined {
  if (!libraryId) {
    return undefined;
  }

  // 1. Check normalized entity cache store first
  const entityBooks = selectLibraryBooks(
    useEntityCacheStore.getState(),
    libraryId,
  );
  if (entityBooks.length > 0) {
    return entityBooks;
  }

  // 2. Inspect TanStack Query cache entries using structured array key checks (avoid JSON.stringify)
  const allQueries = qc.getQueriesData({});
  for (const [queryKey, data] of allQueries) {
    if (!Array.isArray(queryKey) || !data) {
      continue;
    }
    const firstPart: unknown = queryKey[0];
    const isBookQuery =
      (Array.isArray(firstPart) && firstPart[0] === 'book') ||
      firstPart === 'book';
    if (!isBookQuery) {
      continue;
    }
    const meta = queryKey[1] as {input?: {libraryId?: unknown}} | undefined;
    if (meta?.input?.libraryId !== libraryId) {
      continue;
    }
    if (Array.isArray(data)) {
      return data as Book[];
    }
    if (
      typeof data === 'object' &&
      'books' in data &&
      Array.isArray((data as {books?: unknown}).books)
    ) {
      return (data as {books: Book[]}).books;
    }
  }

  return undefined;
}

function checkReadingShelfCache(qc: QueryClient): boolean {
  if (hasVisitedReadingShelf) {
    return true;
  }
  if (
    Object.keys(useEntityCacheStore.getState().readingStatesByBookKey).length >
    0
  ) {
    return true;
  }
  const allQueries = qc.getQueriesData({});
  for (const [queryKey, data] of allQueries) {
    if (!data || !Array.isArray(queryKey)) {
      continue;
    }
    const firstPart: unknown = queryKey[0];
    const namespace: unknown = Array.isArray(firstPart)
      ? firstPart[0]
      : firstPart;
    if (namespace === 'readingTracker' || namespace === 'library') {
      return true;
    }
  }
  return false;
}

/**
 * Hook that records warm route/library visits after a view has mounted.
 */
export function useTrackNavigationWarmth(): void {
  const location = useLocation();
  useEffect(() => {
    markRouteVisited(location.pathname);
  }, [location.pathname]);
}

export interface SuspenseFallbackRouterProps {
  pathnameOverride?: string;
  searchOverride?: string;
}

/**
 * Centralized Suspense skeleton fallback strategy.
 * Differentiates between cold first-time data loads and warm navigations
 * between existing library or reading-shelf views.
 */
export function SuspenseFallbackRouter({
  pathnameOverride,
  searchOverride,
}: SuspenseFallbackRouterProps = {}) {
  const location = useLocation();
  const pathname = pathnameOverride ?? location.pathname;
  const search = searchOverride ?? location.search;
  const {user} = useAuthStore();

  const activeQueryClient = useQueryClient();

  const descriptor = parseRouteForFallback(pathname, search);

  if (descriptor.routeCategory === 'dashboard') {
    const rawName = user?.displayName?.trim() || '';
    const firstName = rawName
      ? rawName.split(/\s+/)[0]
      : user?.email
        ? user.email.split('@')[0]
        : undefined;
    return <DashboardMainSkeleton readerName={firstName} />;
  }

  if (descriptor.routeCategory === 'library' && descriptor.libraryId) {
    const {libraryId, viewType = 'overview', tab = 'overview'} = descriptor;
    const cachedLibrary = extractCachedLibrary(activeQueryClient, libraryId);
    const cachedBooks = extractCachedBooks(activeQueryClient, libraryId);
    const isWarm = Boolean(
      cachedLibrary ||
      (cachedBooks && cachedBooks.length > 0) ||
      isLibraryVisited(libraryId),
    );

    return (
      <LibraryMainSkeleton
        tab={tab}
        viewType={viewType}
        isWarm={isWarm}
        cachedLibrary={cachedLibrary}
        cachedBooks={cachedBooks || []}
        currentUserId={user?.uid}
      />
    );
  }

  if (descriptor.routeCategory === 'reading') {
    const isWarm = checkReadingShelfCache(activeQueryClient);
    const viewType = descriptor.viewType || 'overview';

    if (viewType === 'constellation' || viewType === 'world-map') {
      return (
        <SpatialMapSkeleton
          variant={viewType}
          isWarm={isWarm}
          isReadingShelf={true}
        />
      );
    }

    if (viewType === 'timeline') {
      return <TimelineViewSkeleton isWarm={isWarm} isReadingShelf={true} />;
    }

    if (viewType === 'book-details') {
      return <BookDetailsSkeleton isWarm={isWarm} isReadingShelf={true} />;
    }

    if (viewType === 'add-book') {
      return (
        <WorkbenchFormSkeleton
          variant="add-book"
          isWarm={isWarm}
          isReadingShelf={true}
        />
      );
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="generic-module-loading"
      className="flex-1 flex flex-col items-center justify-center min-h-[50vh] px-6 py-12 text-center"
    >
      <svg
        className="w-[50px] h-10 mx-auto mb-4 text-on-surface"
        viewBox="0 0 64 48"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M8 10C16 8 25 10 32 15C39 10 48 8 56 10V38C48 36 39 38 32 43C25 38 16 36 8 38V10Z"
          stroke="currentColor"
          strokeOpacity=".28"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path
          d="M32 15V43"
          stroke="currentColor"
          className="text-secondary"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
      <h2 className="font-sans text-xl font-bold text-primary mb-1.5 tracking-tight">
        Opening your shelves…
      </h2>
      <p className="font-body-md text-on-surface-variant text-sm max-w-xs leading-relaxed">
        Preparing this view for you.
      </p>
    </div>
  );
}
