import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest';
import {
  customFetch,
  getAuthHeaders,
  hasAuthorizationHeader,
  isSlowLaneProcedure,
} from './trpc';
import {
  markLiveAuthResolved,
  primeCachedIdToken,
  resetLiveAuthGateForTests,
} from './authTokenCache';

interface MockAuthStoreState {
  user: {uid: string; getIdToken: () => Promise<string>} | null;
  isOptimisticShell: boolean;
}

let mockStoreState: MockAuthStoreState = {
  user: {uid: 'u-1', getIdToken: vi.fn().mockResolvedValue('fallback-jwt')},
  isOptimisticShell: false,
};

vi.mock('../firebase', () => ({
  auth: {
    currentUser: null,
  },
}));

vi.mock('../stores/authStore', () => ({
  useAuthStore: {
    getState: () => mockStoreState,
  },
}));

describe('trpc transport & auth header helpers', () => {
  const originalNativeFetch = window.__nativeFetch;

  beforeEach(() => {
    resetLiveAuthGateForTests();
    mockStoreState = {
      user: {uid: 'u-1', getIdToken: vi.fn().mockResolvedValue('fallback-jwt')},
      isOptimisticShell: false,
    };
  });

  afterEach(() => {
    window.__nativeFetch = originalNativeFetch;
  });

  it('classifies Fast Lane vs Slow Lane procedures accurately', () => {
    expect(isSlowLaneProcedure('auth.getPermissions')).toBe(false);
    expect(isSlowLaneProcedure('library.list')).toBe(false);
    expect(isSlowLaneProcedure('book.list')).toBe(false);
    expect(isSlowLaneProcedure('book.updateStatus')).toBe(false);
    expect(isSlowLaneProcedure('readingTracker.getShelf')).toBe(false);
    expect(isSlowLaneProcedure('readingTracker.getUnreadLibraryBooks')).toBe(
      false,
    );
    expect(isSlowLaneProcedure('readingTracker.trackBook')).toBe(false);

    expect(isSlowLaneProcedure('gemini.getPickOfTheDay')).toBe(true);
    expect(isSlowLaneProcedure('metadata.searchCatalog')).toBe(true);
    expect(isSlowLaneProcedure('enrichment.startJob')).toBe(true);
    expect(isSlowLaneProcedure('readingTracker.getRecommendations')).toBe(true);
    expect(isSlowLaneProcedure('readingTracker.searchUnified')).toBe(true);
  });

  it('returns cached JWT header synchronously without invoking async getIdToken when primed', async () => {
    primeCachedIdToken('cached-fast-jwt', 'u-1', Date.now() + 300_000);
    const headers = await getAuthHeaders();
    expect(headers).toEqual({Authorization: 'Bearer cached-fast-jwt'});
  });

  it('falls back to user.getIdToken and primes cache on cold lookup when session is live', async () => {
    const headers = await getAuthHeaders();
    expect(headers).toEqual({Authorization: 'Bearer fallback-jwt'});
  });

  it('returns empty headers when optimistic shell resolves to signed-out null user', async () => {
    const shellGetIdToken = vi.fn().mockResolvedValue('');
    mockStoreState = {
      user: {uid: 'u-stale', getIdToken: shellGetIdToken},
      isOptimisticShell: true,
    };

    const pendingHeaders = getAuthHeaders();
    mockStoreState = {
      user: null,
      isOptimisticShell: false,
    };
    markLiveAuthResolved();

    const headers = await pendingHeaders;
    expect(headers).toEqual({});
    expect(shellGetIdToken).not.toHaveBeenCalled();
  });

  it('detects Authorization headers across plain objects, Headers, and tuple arrays', () => {
    expect(hasAuthorizationHeader(undefined)).toBe(false);
    expect(hasAuthorizationHeader({})).toBe(false);
    expect(hasAuthorizationHeader({Authorization: 'Bearer tok'})).toBe(true);
    expect(hasAuthorizationHeader({authorization: 'Bearer tok'})).toBe(true);
    expect(
      hasAuthorizationHeader(new Headers({Authorization: 'Bearer tok'})),
    ).toBe(true);
    expect(hasAuthorizationHeader([['authorization', 'Bearer tok']])).toBe(
      true,
    );
  });

  it('blocks unauthenticated /trpc requests before network fetch and rescues late-primed tokens', async () => {
    const mockNetworkFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({result: {data: {}}}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      }),
    );
    window.__nativeFetch = mockNetworkFetch;

    // 1. Signed-out state: customFetch must abort locally without calling network fetch
    mockStoreState = {
      user: null,
      isOptimisticShell: false,
    };

    await expect(
      customFetch(
        '/trpc/readingTracker.getShelf,library.list,readingTracker.getUnreadLibraryBooks?batch=1',
        {method: 'GET', headers: {}},
      ),
    ).rejects.toThrow(/Authentication session is still initializing/);
    expect(mockNetworkFetch).not.toHaveBeenCalled();

    // 2. Late-primed token: customFetch injects Bearer header and dispatches cleanly
    primeCachedIdToken('rescued-jwt', 'u-1', Date.now() + 300_000);
    mockStoreState = {
      user: {uid: 'u-1', getIdToken: vi.fn()},
      isOptimisticShell: false,
    };

    const response = await customFetch('/trpc/library.list', {
      method: 'GET',
      headers: {'X-Custom': '1'},
    });
    expect(response.status).toBe(200);
    expect(mockNetworkFetch).toHaveBeenCalledTimes(1);
    const passedOptions = mockNetworkFetch.mock.calls[0]?.[1] as
      RequestInit | undefined;
    expect(passedOptions?.headers).toEqual({
      'X-Custom': '1',
      Authorization: 'Bearer rescued-jwt',
    });
  });
});
