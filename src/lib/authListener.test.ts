import {describe, it, expect, beforeEach, vi} from 'vitest';
import type {User} from 'firebase/auth';
import {
  getCachedIdToken,
  isLiveAuthResolved,
  resetLiveAuthGateForTests,
} from './authTokenCache';
import {useAuthStore} from '../stores/authStore';

let capturedAuthCallback: ((user: User | null) => void) | null = null;

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: vi.fn(
    (_auth: unknown, cb: (user: User | null) => void) => {
      capturedAuthCallback = cb;
      return vi.fn();
    },
  ),
  onIdTokenChanged: vi.fn(() => vi.fn()),
  signOut: vi.fn().mockResolvedValue(undefined),
  signInWithPopup: vi.fn(),
  GoogleAuthProvider: vi.fn(),
}));

vi.mock('../firebase', () => ({
  auth: {
    currentUser: null,
  },
}));

vi.mock('./queryClient', () => ({
  registerClientCacheResetHandler: vi.fn(() => vi.fn()),
  resetClientQueryCaches: vi.fn().mockResolvedValue(undefined),
  setActivePersistenceUid: vi.fn(),
}));

vi.mock('./trpc', () => ({
  trpcVanilla: {
    user: {
      syncProfile: {
        mutate: vi.fn().mockResolvedValue({}),
      },
    },
  },
}));

import {initAuthListener} from './authListener';

describe('initAuthListener session & token ordering', () => {
  beforeEach(() => {
    capturedAuthCallback = null;
    resetLiveAuthGateForTests();
    window.localStorage.clear();
    useAuthStore.setState({
      user: {uid: 'u-shell'} as User,
      isAuthReady: true,
      isOptimisticShell: true,
      isLiveAuthVerified: false,
      authError: null,
    });
  });

  it('primes cachedJwt before marking live auth resolved or clearing isOptimisticShell', async () => {
    let resolveToken: (token: string) => void = () => {};
    const tokenPromise = new Promise<string>(resolve => {
      resolveToken = resolve;
    });

    const verifiedUser = {
      uid: 'u-shell',
      email: 'reader@example.com',
      displayName: 'Reader',
      photoURL: null,
      emailVerified: true,
      getIdToken: vi.fn(() => tokenPromise),
    } as unknown as User;

    const unsubscribe = initAuthListener();
    expect(capturedAuthCallback).not.toBeNull();

    // Trigger onAuthStateChanged while getIdToken is still pending
    capturedAuthCallback?.(verifiedUser);
    await Promise.resolve();

    // Must remain in optimistic shell until ID token is primed
    expect(useAuthStore.getState().isOptimisticShell).toBe(true);
    expect(isLiveAuthResolved()).toBe(false);
    expect(getCachedIdToken('u-shell')).toBeNull();

    // Resolve Firebase ID token
    resolveToken('primed-live-jwt');
    await new Promise<void>(resolve => {
      setTimeout(resolve, 0);
    });

    // Token is primed AND optimistic shell is now upgraded to verified live session
    expect(getCachedIdToken('u-shell')).toBe('primed-live-jwt');
    expect(isLiveAuthResolved()).toBe(true);
    expect(useAuthStore.getState().isOptimisticShell).toBe(false);
    expect(useAuthStore.getState().isLiveAuthVerified).toBe(true);

    unsubscribe();
  });

  it('unblocks cold-boot UI on safety timeout without prematurely signaling isLiveAuthResolved', () => {
    vi.useFakeTimers();
    try {
      useAuthStore.setState({
        user: null,
        isAuthReady: false,
        isOptimisticShell: false,
        isLiveAuthVerified: false,
      });

      const unsubscribe = initAuthListener();
      vi.advanceTimersByTime(2600);

      expect(useAuthStore.getState().isAuthReady).toBe(true);
      expect(isLiveAuthResolved()).toBe(false);

      unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });
});
