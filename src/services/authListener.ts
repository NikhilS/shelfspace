import {onAuthStateChanged, signOut, type User} from 'firebase/auth';
import {auth} from '../firebase';
import {
  clearAuthShellSnapshot,
  clearCachedIdToken,
  initAuthTokenCacheListener,
  markLiveAuthResolved,
  primeIdTokenFromUser,
  readAuthShellSnapshot,
  writeAuthShellSnapshot,
} from '../lib/authTokenCache';
import {
  resetClientQueryCaches,
  setActivePersistenceUid,
} from '../lib/queryClient';
import {clearCachedAppPermissions} from '../hooks/useAppPermissions';
import {trpcVanilla} from '../lib/trpc';
import {useAuthStore, type AuthState} from '../stores/authStore';

const PROFILE_FINGERPRINT_PREFIX = 'bookish_profile_fp_';

function updateAuthState(partial: Partial<AuthState>): void {
  useAuthStore.setState(partial);
}

function buildProfileFingerprint(user: User): string {
  return `${user.email || ''}|${user.displayName || ''}|${user.photoURL || ''}`;
}

function hasSyncedMatchingProfile(user: User, fingerprint: string): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(
        `${PROFILE_FINGERPRINT_PREFIX}${user.uid}`,
      );
      if (saved === fingerprint) {
        return true;
      }
    }
    if (typeof sessionStorage !== 'undefined') {
      return Boolean(sessionStorage.getItem(`user_doc_synced_${user.uid}`));
    }
    return false;
  } catch {
    return false;
  }
}

function recordSyncedProfileFingerprint(
  uid: string,
  fingerprint: string,
): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(
        `${PROFILE_FINGERPRINT_PREFIX}${uid}`,
        fingerprint,
      );
    }
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(`user_doc_synced_${uid}`, '1');
    }
  } catch {
    // Ignore storage quota errors
  }
}

function scheduleIdleProfileSync(currentUser: User): void {
  const fingerprint = buildProfileFingerprint(currentUser);
  if (hasSyncedMatchingProfile(currentUser, fingerprint)) {
    return;
  }

  const syncUserProfile = async () => {
    try {
      await trpcVanilla.user.syncProfile.mutate({
        uid: currentUser.uid,
        email: currentUser.email || '',
        displayName: currentUser.displayName || '',
        photoURL: currentUser.photoURL || '',
      });
      recordSyncedProfileFingerprint(currentUser.uid, fingerprint);
    } catch (error) {
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        console.warn('[auth] Background user document sync failed:', error);
      }
    }
  };

  if (
    typeof navigator !== 'undefined' &&
    navigator.onLine === false &&
    typeof window !== 'undefined'
  ) {
    window.addEventListener(
      'online',
      () => {
        void syncUserProfile();
      },
      {once: true},
    );
    return;
  }

  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    window.requestIdleCallback(() => {
      void syncUserProfile();
    });
  } else {
    setTimeout(() => {
      void syncUserProfile();
    }, 250);
  }
}

/**
 * Initializes the Firebase Auth state listener, synchronous JWT header cache,
 * and idle-deferred profile synchronization.
 */
export function initAuthListener(): () => void {
  console.info('[auth] Initializing Firebase Auth listener...');

  const unsubscribeTokenCache = initAuthTokenCacheListener(auth);

  // Safety timeout: Ensure cold-boot UI unblocks if Firebase Auth is unreachable,
  // without falsely resolving liveAuthWaiters before an actual auth event arrives.
  const fallbackTimer = setTimeout(() => {
    const state = useAuthStore.getState();
    if (!state.isAuthReady) {
      console.warn(
        '[auth] Firebase Auth state did not resolve within 2500ms; unblocking cold-boot UI via safety fallback timer.',
      );
      updateAuthState({
        isAuthReady: true,
      });
    }
  }, 2500);

  const unsubscribeAuthState = onAuthStateChanged(
    auth,
    currentUser => {
      clearTimeout(fallbackTimer);
      void (async () => {
        try {
          const previousUid =
            useAuthStore.getState().user?.uid ?? readAuthShellSnapshot()?.uid;

          if (currentUser) {
            console.info(
              `[auth] User session resolved: ${currentUser.email || currentUser.uid} (verified=${currentUser.emailVerified})`,
            );
            if (!currentUser.emailVerified) {
              console.warn(
                `[auth] Signing out unverified user: ${currentUser.email || currentUser.uid}`,
              );
              clearAuthShellSnapshot();
              clearCachedIdToken();
              clearCachedAppPermissions();
              setActivePersistenceUid(null);
              markLiveAuthResolved();
              if (previousUid) {
                void resetClientQueryCaches(previousUid);
              }
              await signOut(auth);
              updateAuthState({
                user: null,
                authError: 'Please verify your email to access this app.',
                isAuthReady: true,
                isOptimisticShell: false,
                isLiveAuthVerified: true,
              });
              return;
            }

            if (previousUid && previousUid !== currentUser.uid) {
              clearCachedAppPermissions();
              void resetClientQueryCaches(previousUid);
            }

            if (typeof currentUser.getIdToken === 'function') {
              try {
                await primeIdTokenFromUser(currentUser);
              } catch (tokenErr) {
                if (
                  typeof navigator === 'undefined' ||
                  navigator.onLine !== false
                ) {
                  console.warn(
                    '[auth] Failed to prime initial ID token during session upgrade:',
                    tokenErr,
                  );
                }
              }
            }

            setActivePersistenceUid(currentUser.uid);
            writeAuthShellSnapshot(currentUser);
            markLiveAuthResolved();

            // Upgrade optimistic shell seamlessly to live verified user once token is primed
            updateAuthState({
              user: currentUser,
              authError: null,
              isAuthReady: true,
              isOptimisticShell: false,
              isLiveAuthVerified: true,
            });

            // Defer profile sync off the critical startup path and skip when unchanged
            scheduleIdleProfileSync(currentUser);
          } else {
            console.info('[auth] No active user session (unauthenticated).');
            clearAuthShellSnapshot();
            clearCachedIdToken();
            clearCachedAppPermissions();
            setActivePersistenceUid(null);
            markLiveAuthResolved();
            if (previousUid) {
              void resetClientQueryCaches(previousUid);
            }
            updateAuthState({
              user: null,
              authError: null,
              isAuthReady: true,
              isOptimisticShell: false,
              isLiveAuthVerified: true,
            });
          }
        } catch (err) {
          console.warn(
            '[auth] Error during auth state change processing:',
            err,
          );
          const isOffline =
            typeof navigator !== 'undefined' && navigator.onLine === false;
          const existingShellUser = useAuthStore.getState().user;
          if (isOffline && existingShellUser) {
            updateAuthState({
              isAuthReady: true,
            });
            return;
          }
          markLiveAuthResolved();
          updateAuthState({
            user: null,
            isAuthReady: true,
            isOptimisticShell: false,
            isLiveAuthVerified: true,
          });
        }
      })();
    },
    err => {
      clearTimeout(fallbackTimer);
      console.warn('[auth] Firebase Auth observer error:', err);
      const isOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false;
      const existingShellUser = useAuthStore.getState().user;
      if (isOffline && existingShellUser) {
        updateAuthState({
          isAuthReady: true,
        });
        return;
      }
      markLiveAuthResolved();
      updateAuthState({
        user: null,
        isAuthReady: true,
        isOptimisticShell: false,
        isLiveAuthVerified: true,
      });
    },
  );

  return () => {
    clearTimeout(fallbackTimer);
    unsubscribeTokenCache();
    unsubscribeAuthState();
  };
}
