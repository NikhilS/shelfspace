import type React from 'react';
import {
  VISUALIZER_DESCRIPTORS,
  type VisualizerId,
} from '../constants/visualizerDescriptors';

export type VisualizerComponentLoader = () => Promise<{
  default: React.ComponentType;
}>;

export const VISUALIZER_COMPONENT_LOADERS: Record<
  VisualizerId,
  VisualizerComponentLoader
> = {
  timeline: () =>
    import('../pages/TimelineView').then(m => ({default: m.TimelineView})),
  worldMap: () =>
    import('../pages/WorldMapView').then(m => ({default: m.WorldMapView})),
  constellation: () =>
    import('../pages/ConstellationView').then(m => ({
      default: m.ConstellationView,
    })),
  readSwipe: () =>
    import('../pages/ReadSwipeView').then(m => ({default: m.ReadSwipeView})),
};

export type PreloadableRouteKey =
  | 'readingRoom'
  | 'login'
  | 'developers'
  | 'library'
  | 'bookDetails'
  | 'addBook'
  | 'shelfCare'
  | 'staging'
  | 'admin'
  | 'oauthAuthorize'
  | VisualizerId;

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

const routeImporters: Record<PreloadableRouteKey, () => Promise<unknown>> = {
  readingRoom: () => import('../pages/ReadingRoomView'),
  login: () => import('../pages/LoginView'),
  developers: () => import('../pages/DevelopersView'),
  library: () => import('../pages/LibraryView'),
  bookDetails: () => import('../pages/BookDetailsView'),
  addBook: () => import('../pages/AddBookView'),
  shelfCare: () => import('../pages/ShelfCareView'),
  staging: () => import('../pages/StagingView'),
  admin: () => import('../pages/AdminView'),
  oauthAuthorize: () => import('../pages/OauthAuthorizeView'),
  ...VISUALIZER_COMPONENT_LOADERS,
};

const preloadedRoutes = new Set<PreloadableRouteKey>();

/**
 * Checks whether background speculative chunk preloading should be skipped due to
 * offline status, OS Data Saver preferences, or constrained 2G connections.
 */
export function shouldSkipBackgroundPreload(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  if (navigator.onLine === false) {
    return true;
  }
  const connection = (
    navigator as Navigator & {connection?: NetworkInformationLike}
  ).connection;
  if (connection?.saveData) {
    return true;
  }
  const effectiveType = connection?.effectiveType;
  if (effectiveType === 'slow-2g' || effectiveType === '2g') {
    return true;
  }
  return false;
}

export function resetPreloadedRoutesForTests(): void {
  preloadedRoutes.clear();
}

export function preloadRouteChunk(key: PreloadableRouteKey): void {
  if (preloadedRoutes.has(key)) {
    return;
  }
  preloadedRoutes.add(key);
  void routeImporters[key]().catch(() => {
    preloadedRoutes.delete(key);
  });
}

export function preloadRouteByPathname(pathname: string): void {
  if (pathname === '/') {
    preloadRouteChunk('readingRoom');
    return;
  }
  if (pathname.startsWith('/login')) {
    preloadRouteChunk('login');
    return;
  }
  if (pathname.startsWith('/developers')) {
    preloadRouteChunk('developers');
    return;
  }
  if (pathname.startsWith('/admin')) {
    preloadRouteChunk('admin');
    return;
  }
  if (pathname.startsWith('/oauth/authorize')) {
    preloadRouteChunk('oauthAuthorize');
    return;
  }
  if (pathname.includes('/book/')) {
    preloadRouteChunk('bookDetails');
    return;
  }
  if (pathname.endsWith('/add')) {
    preloadRouteChunk('addBook');
    return;
  }
  if (pathname.endsWith('/shelf-care')) {
    preloadRouteChunk('shelfCare');
    return;
  }
  if (pathname.endsWith('/staging')) {
    preloadRouteChunk('staging');
    return;
  }
  for (const descriptor of VISUALIZER_DESCRIPTORS) {
    if (pathname.endsWith(descriptor.routeSuffix)) {
      preloadRouteChunk(descriptor.preloadKey);
      return;
    }
  }
  if (pathname.startsWith('/library/')) {
    preloadRouteChunk('library');
  }
}

/**
 * Speculatively warms only the high-frequency reader navigation targets (`library` and
 * `bookDetails`) during idle time, avoiding ~1MB of specialist visualizer/ZXing downloads
 * competing with initial API reads and book cover imagery.
 */
export function preloadCoreRouteChunks(): void {
  if (shouldSkipBackgroundPreload()) {
    return;
  }
  preloadRouteChunk('library');
  preloadRouteChunk('bookDetails');
}

export function preloadAllRouteChunks(): void {
  if (shouldSkipBackgroundPreload()) {
    return;
  }
  const keys: PreloadableRouteKey[] = [
    'readingRoom',
    'library',
    'bookDetails',
    ...VISUALIZER_DESCRIPTORS.map(d => d.preloadKey),
    'shelfCare',
    'staging',
    'addBook',
  ];
  for (const key of keys) {
    preloadRouteChunk(key);
  }
}
