import {useEffect} from 'react';
import {
  clearAuthShellPermissions,
  readAuthShellSnapshot,
  writeAuthShellPermissions,
  type AuthShellPermissions,
} from '../lib/authTokenCache';
import {useAuth} from '../stores/authStore';
import {useAppStore} from '../stores/appStore';
import {trpc} from '../lib/trpc';

const LEGACY_PERMISSIONS_CACHE_PREFIX = 'bookish_app_permissions_';
const hydratedServerProfileUids = new Set<string>();

function purgeLegacyPermissionsStorageKeys(): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(LEGACY_PERMISSIONS_CACHE_PREFIX)) {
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

export function clearCachedAppPermissions(): void {
  hydratedServerProfileUids.clear();
  clearAuthShellPermissions();
  purgeLegacyPermissionsStorageKeys();
  useAppStore.getState().setClaimedUsername(null);
}

function readCachedPermissions(
  uid: string | undefined,
  email: string | undefined,
): AuthShellPermissions | undefined {
  if ((!uid && !email) || typeof window === 'undefined') {
    return undefined;
  }
  const snapshot = readAuthShellSnapshot();
  if (!snapshot?.permissions) {
    return undefined;
  }
  const snapshotEmail = snapshot.email?.toLowerCase().trim();
  const matchesUser =
    (Boolean(uid) && snapshot.uid === uid) ||
    (Boolean(email) && snapshotEmail === email);
  return matchesUser ? snapshot.permissions : undefined;
}

export function useAppPermissions() {
  const {user, isAuthReady, isOptimisticShell = false} = useAuth() ?? {};
  const uid = user?.uid;
  const email = user?.email?.toLowerCase().trim();

  const cached = readCachedPermissions(uid, email);

  useEffect(() => {
    purgeLegacyPermissionsStorageKeys();
  }, []);

  const initialUpdatedAtMs = cached?.isAppAllowed
    ? (cached.updatedAtMs ?? 0)
    : 0;

  const queryResult = trpc.users.getMe.useQuery(undefined, {
    enabled: Boolean(isAuthReady && !isOptimisticShell && email),
    initialData: () =>
      cached?.isAppAllowed && user?.uid && email
        ? {
            isAppAllowed: cached.isAppAllowed,
            isAdmin: cached.isAdmin,
            hasAiPlan: Boolean(cached.isAdmin || cached.hasAiPlan),
            displayName: user.displayName || '',
            username: cached.username ?? null,
            usernameKey: cached.usernameKey ?? null,
            usernameClaimedAt: null,
            onboardingCompletedAt: null,
            user: {
              uid: user.uid,
              email,
              ...(user.displayName ? {displayName: user.displayName} : {}),
              ...(user.photoURL ? {photoURL: user.photoURL} : {}),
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

  const hasFreshServerResponse =
    isFetchedAfterMount === true
      ? dataUpdatedAt > initialUpdatedAtMs || !cached
      : isFetchedAfterMount === undefined && !cached;

  if (
    uid &&
    data &&
    typeof data.isAppAllowed === 'boolean' &&
    'onboardingCompletedAt' in data &&
    hasFreshServerResponse
  ) {
    hydratedServerProfileUids.add(uid);
  }

  useEffect(() => {
    // Only persist after a fresh network response arrives; never re-stamp stale initialData
    // with Date.now() on mount (which would defeat initialDataUpdatedAt expiry).
    if (
      uid &&
      email &&
      data &&
      typeof data.isAppAllowed === 'boolean' &&
      hasFreshServerResponse
    ) {
      writeAuthShellPermissions(
        {uid, email},
        {
          isAppAllowed: data.isAppAllowed,
          isAdmin: Boolean(data.isAdmin),
          hasAiPlan: Boolean(data.isAdmin || data.hasAiPlan),
          username: 'username' in data ? (data.username ?? null) : null,
          usernameKey:
            'usernameKey' in data ? (data.usernameKey ?? null) : null,
          updatedAtMs: dataUpdatedAt > 0 ? dataUpdatedAt : Date.now(),
        },
      );
    }
  }, [uid, email, data, dataUpdatedAt, hasFreshServerResponse]);

  const effectiveData = data ?? cached;
  const resolvedIsAdmin = effectiveData?.isAdmin ?? false;
  const resolvedHasAiPlan = effectiveData
    ? Boolean(resolvedIsAdmin || effectiveData.hasAiPlan)
    : Boolean(resolvedIsAdmin || !isAuthReady);
  const hasServerProfile = Boolean(
    data &&
    'onboardingCompletedAt' in data &&
    (hasFreshServerResponse ||
      Boolean(uid && hydratedServerProfileUids.has(uid)) ||
      typeof data.onboardingCompletedAt === 'string'),
  );

  const resolvedUsername =
    data && 'username' in data
      ? (data.username ?? null)
      : (cached?.username ?? null);

  useEffect(() => {
    const nextUsername = uid ? resolvedUsername : null;
    if (useAppStore.getState().claimedUsername !== nextUsername) {
      useAppStore.getState().setClaimedUsername(nextUsername);
    }
  }, [uid, resolvedUsername]);

  return {
    isAppAllowed: effectiveData?.isAppAllowed ?? false,
    isAdmin: resolvedIsAdmin,
    hasAiPlan: resolvedHasAiPlan,
    displayName:
      data && 'displayName' in data
        ? data.displayName
        : (user?.displayName ?? ''),
    username: resolvedUsername,
    usernameKey:
      data && 'usernameKey' in data
        ? (data.usernameKey ?? null)
        : (cached?.usernameKey ?? null),
    usernameClaimedAt:
      data && 'usernameClaimedAt' in data
        ? (data.usernameClaimedAt ?? null)
        : null,
    onboardingCompletedAt: hasServerProfile
      ? (data?.onboardingCompletedAt ?? null)
      : undefined,
    hasServerProfile,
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
