import {useEffect} from 'react';
import {useAuth} from '../stores/authStore';
import {trpc} from '../lib/trpc';

const PERMISSIONS_CACHE_PREFIX = 'bookish_app_permissions_';

interface CachedPermissions {
  isAppAllowed: boolean;
  isAdmin: boolean;
  hasAiPlan?: boolean;
  updatedAtMs?: number;
}

export function clearCachedAppPermissions(): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(PERMISSIONS_CACHE_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage removal errors
  }
}

function readCachedPermissions(
  email: string | undefined,
): CachedPermissions | undefined {
  if (!email || typeof window === 'undefined') {
    return undefined;
  }
  try {
    const raw = window.localStorage.getItem(
      `${PERMISSIONS_CACHE_PREFIX}${email}`,
    );
    if (!raw) {
      return undefined;
    }
    const parsed = JSON.parse(raw) as Partial<CachedPermissions>;
    if (
      typeof parsed.isAppAllowed === 'boolean' &&
      typeof parsed.isAdmin === 'boolean'
    ) {
      return {
        isAppAllowed: parsed.isAppAllowed,
        isAdmin: parsed.isAdmin,
        hasAiPlan:
          typeof parsed.hasAiPlan === 'boolean'
            ? parsed.hasAiPlan
            : parsed.isAdmin,
        updatedAtMs:
          typeof parsed.updatedAtMs === 'number' &&
          Number.isFinite(parsed.updatedAtMs)
            ? parsed.updatedAtMs
            : 0,
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return undefined;
}

function writeCachedPermissions(
  email: string | undefined,
  perms: CachedPermissions,
): void {
  if (!email || typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(
      `${PERMISSIONS_CACHE_PREFIX}${email}`,
      JSON.stringify(perms),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function useAppPermissions() {
  const {user, isAuthReady, isOptimisticShell = false} = useAuth() ?? {};
  const email = user?.email?.toLowerCase().trim();

  const cached = readCachedPermissions(email);

  const initialUpdatedAtMs = cached?.isAppAllowed
    ? (cached.updatedAtMs ?? 0)
    : 0;

  const queryResult = trpc.auth.getPermissions.useQuery(undefined, {
    enabled: Boolean(isAuthReady && !isOptimisticShell && email),
    initialData: () =>
      cached?.isAppAllowed && user?.uid && email
        ? {
            isAppAllowed: cached.isAppAllowed,
            isAdmin: cached.isAdmin,
            hasAiPlan: Boolean(cached.isAdmin || cached.hasAiPlan),
            user: {
              uid: user.uid,
              email,
            },
          }
        : undefined,
    initialDataUpdatedAt: initialUpdatedAtMs,
    staleTime: 1000 * 60 * 5,
  });

  const data = queryResult.data;
  const dataUpdatedAt = queryResult.dataUpdatedAt ?? 0;
  const isFetchedAfterMount = queryResult.isFetchedAfterMount;
  const isError = Boolean(queryResult.isError);
  const isLoading = Boolean(queryResult.isLoading);
  const refetch = queryResult.refetch;

  useEffect(() => {
    // Only persist after a fresh network response arrives; never re-stamp stale initialData
    // with Date.now() on mount (which would defeat initialDataUpdatedAt expiry).
    const hasFreshServerResponse =
      isFetchedAfterMount === true
        ? dataUpdatedAt > initialUpdatedAtMs || !cached
        : isFetchedAfterMount === undefined && !cached;
    if (
      email &&
      data &&
      typeof data.isAppAllowed === 'boolean' &&
      hasFreshServerResponse
    ) {
      writeCachedPermissions(email, {
        isAppAllowed: data.isAppAllowed,
        isAdmin: Boolean(data.isAdmin),
        hasAiPlan: Boolean(data.isAdmin || data.hasAiPlan),
        updatedAtMs: dataUpdatedAt > 0 ? dataUpdatedAt : Date.now(),
      });
    }
  }, [
    email,
    data,
    dataUpdatedAt,
    initialUpdatedAtMs,
    isFetchedAfterMount,
    cached,
  ]);

  const effectiveData = data ?? cached;
  const resolvedIsAdmin = effectiveData?.isAdmin ?? false;
  const resolvedHasAiPlan = effectiveData
    ? Boolean(resolvedIsAdmin || effectiveData.hasAiPlan)
    : Boolean(resolvedIsAdmin || !isAuthReady);

  return {
    isAppAllowed: effectiveData?.isAppAllowed ?? false,
    isAdmin: resolvedIsAdmin,
    hasAiPlan: resolvedHasAiPlan,
    isPermissionsError: Boolean(isError && !effectiveData),
    isLoadingPermissions: Boolean(
      isAuthReady &&
      email &&
      (isLoading || isOptimisticShell) &&
      !effectiveData,
    ),
    refetchPermissions: refetch,
  };
}
