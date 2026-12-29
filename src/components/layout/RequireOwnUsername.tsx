import {useEffect, useRef} from 'react';
import {Navigate, Outlet, useLocation, useParams} from 'react-router-dom';
import {useAppPermissions} from '../../hooks/useAppPermissions';
import {useAuthStore} from '../../stores/authStore';
import {
  formatHandleSegment,
  safeDecodePathSegment,
  stripHandlePrefix,
} from '../../lib/routes';
import {normalizeUsernameDisplay, usernamesMatch} from '../../lib/username';
import {SuspenseFallbackRouter} from './SuspenseFallbackRouter';

/**
 * Route guard for `/@<username>/*` URLs.
 *
 * Public/unlisted profiles are intentionally out of scope for now: only the
 * signed-in owner of a claimed handle may access routes under their handle.
 * Visiting an accent-variant or uppercase spelling of one's own handle
 * (e.g. `/@jose` when `@josé` is claimed) canonically redirects to `/@josé`.
 * Visiting any non-`@` root path or another user's handle redirects safely to `/`.
 */
export function RequireOwnUsername() {
  const {handle} = useParams<{handle: string}>();
  const location = useLocation();
  const isOptimisticShell = useAuthStore(
    state => state.isOptimisticShell ?? false,
  );
  const {username, hasServerProfile, isLoadingPermissions, refetchPermissions} =
    useAppPermissions();
  const hasTriggeredRefetchRef = useRef(false);

  const isHandlePath = Boolean(handle && handle.startsWith('@'));
  const needsLiveUsernameCheck =
    isHandlePath &&
    !username &&
    !hasServerProfile &&
    !isLoadingPermissions &&
    !isOptimisticShell;

  useEffect(() => {
    if (
      needsLiveUsernameCheck &&
      !hasTriggeredRefetchRef.current &&
      typeof refetchPermissions === 'function'
    ) {
      hasTriggeredRefetchRef.current = true;
      void refetchPermissions();
    }
  }, [needsLiveUsernameCheck, refetchPermissions]);

  if (!handle || !handle.startsWith('@')) {
    return <Navigate to="/" replace />;
  }

  const rawHandle = safeDecodePathSegment(handle.slice(1));
  if (!rawHandle) {
    return <Navigate to="/" replace />;
  }

  // Wait for server profile on cold deep-link loads before deciding to redirect
  if (!username && (isLoadingPermissions || !hasServerProfile)) {
    return <SuspenseFallbackRouter />;
  }

  if (!username || !usernamesMatch(rawHandle, username)) {
    return <Navigate to="/" replace />;
  }

  // Canonicalize case or accent-folded variants (e.g., /@jose -> /@josé)
  const normalizedIncoming = normalizeUsernameDisplay(rawHandle);
  const canonicalDisplay = normalizeUsernameDisplay(username);
  if (normalizedIncoming !== canonicalDisplay) {
    const {restPath} = stripHandlePrefix(location.pathname);
    const suffix = restPath === '/' ? '' : restPath;
    const canonicalPath = `${formatHandleSegment(canonicalDisplay)}${suffix}${location.search}${location.hash}`;
    return <Navigate to={canonicalPath} replace />;
  }

  return <Outlet />;
}
