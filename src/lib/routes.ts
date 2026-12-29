import {normalizeUsernameDisplay} from './username';

/**
 * Formats a claimed Unicode username into its canonical URL segment (`/@<encoded>`).
 * Uses `encodeURIComponent` so percent-encoded requests stay RFC-compliant while
 * modern browsers render UTF-8 handles natively in the address bar.
 */
export function formatHandleSegment(username: string): string {
  const normalized = normalizeUsernameDisplay(username);
  return `/@${encodeURIComponent(normalized)}`;
}

/**
 * Safely decodes a single URL path segment without throwing on malformed percent-encoding.
 */
export function safeDecodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Strips an optional leading `/@<username>` segment from a pathname so route matchers,
 * skeleton parsers, and scroll-restoration helpers handle both canonical handle paths
 * and legacy `/reading/*` / `/library/*` paths uniformly.
 */
export function stripHandlePrefix(pathname: string): {
  handle: string | null;
  restPath: string;
} {
  const clean = pathname || '/';
  const match = clean.match(/^\/@([^/]+)(?:(\/.*))?$/);
  if (!match?.[1]) {
    return {handle: null, restPath: clean};
  }
  const decoded = safeDecodePathSegment(match[1]);
  const rest = match[2] || '/';
  return {
    handle: decoded,
    restPath: rest,
  };
}

/**
 * Returns the canonical Reading Room path (`/@<username>` when claimed, else `/`).
 */
export function getReadingRoomPath(username?: string | null): string {
  if (!username) {
    return '/';
  }
  return formatHandleSegment(username);
}

/**
 * Returns the canonical Reading Room "Add Book" path (`/@<username>/add` or `/reading/add`).
 */
export function getReadingAddPath(username?: string | null): string {
  if (!username) {
    return '/reading/add';
  }
  return `${formatHandleSegment(username)}/add`;
}

/**
 * Returns the canonical Reading Room visualizer path (`/@<username>/<slug>` or `/reading/<slug>`).
 */
export function getReadingVisualizerPath(
  slug: 'constellation' | 'timeline' | 'map',
  username?: string | null,
): string {
  if (!username) {
    return `/reading/${slug}`;
  }
  return `${formatHandleSegment(username)}/${slug}`;
}

export interface LibraryRouteOptions {
  username?: string | null;
  isOwned?: boolean;
}

/**
 * Returns the canonical Library path. Owned libraries nest under `/@<username>/library/:id`
 * when a username is claimed; shared libraries stay on `/library/:id` so URLs never imply
 * ownership of another reader's shelf.
 */
export function getLibraryPath(
  libraryId: string,
  options?: LibraryRouteOptions,
): string {
  if (!libraryId || libraryId.startsWith('virtual_')) {
    return getReadingRoomPath(options?.username);
  }
  const encodedId = encodeURIComponent(libraryId);
  if (options?.username && options.isOwned) {
    return `${formatHandleSegment(options.username)}/library/${encodedId}`;
  }
  return `/library/${encodedId}`;
}

/**
 * Returns the canonical Book Detail path. Personal reading-shelf (`virtual_<uid>`)
 * books map to `/@<username>/book/:bookId` once a username is claimed, eliminating
 * raw `virtual_<firebaseUid>` segments from the address bar.
 */
export function getBookDetailPath(
  libraryId: string,
  bookId: string,
  options?: LibraryRouteOptions,
): string {
  const encodedBookId = encodeURIComponent(bookId);
  if (libraryId.startsWith('virtual_')) {
    if (options?.username) {
      return `${formatHandleSegment(options.username)}/book/${encodedBookId}`;
    }
    return `/library/${encodeURIComponent(libraryId)}/book/${encodedBookId}`;
  }
  const encodedLibraryId = encodeURIComponent(libraryId);
  if (options?.username && options.isOwned) {
    return `${formatHandleSegment(options.username)}/library/${encodedLibraryId}/book/${encodedBookId}`;
  }
  return `/library/${encodedLibraryId}/book/${encodedBookId}`;
}

/**
 * Builds a clean, human-readable profile URL (`https://bookish.ai.studio/@<username>`)
 * for display and in-app copy buttons.
 */
export function buildShareableHandleUrl(
  username: string,
  origin?: string,
): string {
  const normalized = normalizeUsernameDisplay(username);
  const resolvedOrigin =
    origin ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://bookish.ai.studio');
  return `${resolvedOrigin.replace(/\/+$/, '')}/@${normalized}`;
}
