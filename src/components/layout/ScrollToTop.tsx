import {useLayoutEffect, useRef} from 'react';
import {useLocation} from 'react-router-dom';
import {stripHandlePrefix} from '../../lib/routes';
import {useCoverTransitionStore} from '../../stores/coverTransitionStore';

const LIBRARY_BOOK_ROUTE_REGEX = /^(\/library\/[^/]+\/book)\/[^/]+/;
const HANDLE_BOOK_ROUTE_REGEX = /^(\/book)\/[^/]+/;
const LIBRARY_SCOPE_REGEX = /^\/library\/([^/]+)(?:\/(?!book\/).*)?$/;

function isBookDetailPath(pathname: string): boolean {
  const {handle, restPath} = stripHandlePrefix(pathname);
  if (LIBRARY_BOOK_ROUTE_REGEX.test(restPath)) {
    return true;
  }
  return Boolean(handle && HANDLE_BOOK_ROUTE_REGEX.test(restPath));
}

export function getRouteBoundaryKey(pathname: string): string {
  const {handle, restPath} = stripHandlePrefix(pathname);
  const libBookMatch = restPath.match(LIBRARY_BOOK_ROUTE_REGEX);
  if (libBookMatch) {
    return handle
      ? `/@${encodeURIComponent(handle)}${libBookMatch[1]}`
      : libBookMatch[1];
  }
  if (handle && HANDLE_BOOK_ROUTE_REGEX.test(restPath)) {
    return `/@${encodeURIComponent(handle)}/book`;
  }
  return pathname;
}

function extractLibraryScopeId(pathname: string): string | undefined {
  const {restPath} = stripHandlePrefix(pathname);
  const match = restPath.match(LIBRARY_SCOPE_REGEX);
  return match?.[1] ? decodeURIComponent(match[1]) : undefined;
}

export function ScrollToTop() {
  const {pathname, search} = useLocation();
  const fullRouteKey = `${pathname}${search}`;
  const prevRouteKeyRef = useRef<string>(getRouteBoundaryKey(pathname));
  const prevPathnameRef = useRef<string>(pathname);
  const prevFullRouteKeyRef = useRef<string>(fullRouteKey);

  useLayoutEffect(() => {
    const nextRouteKey = getRouteBoundaryKey(pathname);
    const prevRouteKey = prevRouteKeyRef.current;
    const prevPathname = prevPathnameRef.current;
    const prevFullRouteKey = prevFullRouteKeyRef.current;

    prevRouteKeyRef.current = nextRouteKey;
    prevPathnameRef.current = pathname;
    prevFullRouteKeyRef.current = fullRouteKey;

    const prevWasBookRoute = isBookDetailPath(prevPathname);
    const nextIsBookRoute = isBookDetailPath(pathname);
    const prevLibraryId = extractLibraryScopeId(prevPathname);
    const nextLibraryId = extractLibraryScopeId(pathname);

    // 1. Skip window scroll reset when swiping between books in the same library
    if (prevRouteKey === nextRouteKey && nextIsBookRoute) {
      return undefined;
    }

    // 1b. Preserve vertical scroll position when updating visualizer query params (?era=, ?q=, ?status=, etc.)
    if (
      prevPathname === pathname &&
      (pathname.endsWith('/timeline') ||
        pathname.endsWith('/map') ||
        pathname.endsWith('/constellation') ||
        pathname.endsWith('/constellations'))
    ) {
      return undefined;
    }

    const store = useCoverTransitionStore.getState();

    // 2. Forward transition into Book Details: preserve originating shelf scroll
    // while keeping any active library session intact for eventual return to '/'
    if (!prevWasBookRoute && nextIsBookRoute) {
      if (store.activeLibraryTransition?.phase === 'to-library') {
        store.markLibrarySettled();
      }
      if (store.peekRouteScrollOffset(prevFullRouteKey) === undefined) {
        store.saveRouteScrollOffset(prevFullRouteKey, window.scrollY || 0);
      }
      window.scrollTo(0, 0);
      return undefined;
    }

    // 3. Reverse return from Book Details back to a shelf route: restore saved scroll pre-paint
    if (prevWasBookRoute && !nextIsBookRoute) {
      if (store.activeTransition) {
        store.beginReturnToShelf();
      }
      if (!nextLibraryId && store.activeLibraryTransition) {
        store.completeLibraryTransition();
      }
      const savedScrollY = store.consumeRouteScrollOffset(fullRouteKey);
      window.scrollTo(0, savedScrollY ?? 0);

      // Safety cleanup in case the target shelf card is filtered out or reduced motion is active
      const timer = window.setTimeout(() => {
        const current = useCoverTransitionStore.getState().activeTransition;
        if (current?.phase === 'to-shelf') {
          useCoverTransitionStore.getState().completeCoverTransition();
        }
      }, 480);
      return () => window.clearTimeout(timer);
    }

    // 4. Forward transition from Reading Room ('/') into a Library Workspace
    if (prevPathname === '/' && nextLibraryId) {
      if (store.activeTransition) {
        store.completeCoverTransition();
      }
      if (store.peekRouteScrollOffset(prevFullRouteKey) === undefined) {
        store.saveRouteScrollOffset(prevFullRouteKey, window.scrollY || 0);
      }
      window.scrollTo(0, 0);
      return undefined;
    }

    // 5. Intra-library sub-route navigation (e.g., Overview <-> All Books <-> Shelf Care)
    if (prevLibraryId && nextLibraryId && prevLibraryId === nextLibraryId) {
      if (store.activeTransition) {
        store.completeCoverTransition();
      }
      if (store.activeLibraryTransition?.phase === 'to-library') {
        store.markLibrarySettled();
      }
      window.scrollTo(0, 0);
      return undefined;
    }

    // 6. Reverse return from a Library Workspace back to the Reading Room ('/')
    if (prevLibraryId && pathname === '/') {
      if (store.activeTransition) {
        store.completeCoverTransition();
      }
      if (
        store.activeLibraryTransition &&
        store.activeLibraryTransition.libraryId === prevLibraryId
      ) {
        store.beginReturnToHome();
      } else if (store.activeLibraryTransition) {
        store.completeLibraryTransition();
      }

      const savedScrollY =
        store.consumeRouteScrollOffset(fullRouteKey) ??
        store.consumeRouteScrollOffset('/');
      window.scrollTo(0, savedScrollY ?? 0);

      // Safety cleanup if target library card is filtered out or reduced motion is active
      const timer = window.setTimeout(() => {
        const currentLib =
          useCoverTransitionStore.getState().activeLibraryTransition;
        if (currentLib?.phase === 'to-home') {
          useCoverTransitionStore.getState().completeLibraryTransition();
        }
      }, 480);
      return () => window.clearTimeout(timer);
    }

    // 7. Standard route change between unrelated routes
    if (store.activeTransition) {
      store.completeCoverTransition();
    }
    if (store.activeLibraryTransition) {
      store.completeLibraryTransition();
    }
    window.scrollTo(0, 0);
    return undefined;
  }, [pathname, search, fullRouteKey]);

  return null;
}
