import type {NavigateFunction} from 'react-router-dom';
import {preloadRouteChunk} from './routePreload';
import {
  prefersReducedMotion,
  useCoverTransitionStore,
} from '../stores/coverTransitionStore';

export interface NavigateWithLibraryTransitionOptions {
  navigate: NavigateFunction;
  libraryId: string;
  fromRouteKey?: string;
}

/**
 * Arms the grounded Reading Room -> Library threshold transition (recording
 * `window.scrollY` for pre-paint return restoration), prewarms the library
 * route chunk, and navigates to `/library/:id` without FLIP banner stretching.
 */
export function navigateWithLibraryTransition(
  options: NavigateWithLibraryTransitionOptions,
): void {
  const {navigate, libraryId, fromRouteKey = '/'} = options;

  preloadRouteChunk('library');

  const scrollY = typeof window !== 'undefined' ? window.scrollY || 0 : 0;
  const store = useCoverTransitionStore.getState();

  if (prefersReducedMotion()) {
    store.saveRouteScrollOffset(fromRouteKey, scrollY);
    store.completeLibraryTransition();
  } else {
    store.armLibraryTransition({
      libraryId,
      originRouteKey: fromRouteKey,
      scrollY,
    });
  }

  void navigate(`/library/${encodeURIComponent(libraryId)}`, {
    state: {
      from: fromRouteKey,
    },
  });
}

/**
 * Arms the grounded return dissolve right before navigating from a Library
 * Workspace back to the Reading Room (`/`).
 */
export function prepareReturnFromLibraryTransition(): void {
  const store = useCoverTransitionStore.getState();
  if (!store.activeLibraryTransition) {
    return;
  }
  if (prefersReducedMotion()) {
    store.completeLibraryTransition();
    return;
  }
  store.beginReturnToHome();
}
