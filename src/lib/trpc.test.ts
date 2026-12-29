import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest';
import {
  createCustomFetch,
  customFetch,
  getAuthHeaders,
  hasAuthorizationHeader,
  isBatchGetPostProcedure,
  isBulkCompressedProcedure,
  isIdempotentHttpMethod,
  isPublicTrpcProcedure,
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
  beforeEach(() => {
    resetLiveAuthGateForTests();
    mockStoreState = {
      user: {uid: 'u-1', getIdToken: vi.fn().mockResolvedValue('fallback-jwt')},
      isOptimisticShell: false,
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies Fast Metadata, Bulk Compressed, BatchGet POST, and Slow Streaming lane procedures accurately', () => {
    expect(isSlowLaneProcedure('users.getMe')).toBe(false);
    expect(isBulkCompressedProcedure('users.getMe')).toBe(false);
    expect(isSlowLaneProcedure('libraries.list')).toBe(false);
    expect(isBulkCompressedProcedure('libraries.list')).toBe(false);
    expect(isSlowLaneProcedure('readingStates.upsert')).toBe(false);
    expect(isBulkCompressedProcedure('readingStates.upsert')).toBe(false);

    // Bulk Compressed Lane (gzip/Brotli httpLink, isolated from jsonl streaming)
    expect(isBulkCompressedProcedure('books.list')).toBe(true);
    expect(isBulkCompressedProcedure('books.sync')).toBe(true);
    expect(isBulkCompressedProcedure('constellations.get')).toBe(true);
    expect(isBulkCompressedProcedure('readingStates.list')).toBe(true);
    expect(isSlowLaneProcedure('books.list')).toBe(false);
    expect(isSlowLaneProcedure('readingStates.list')).toBe(false);

    // AIP-231 BatchGet POST Lane (methodOverride: 'POST')
    expect(isBatchGetPostProcedure('books.batchGetDetails')).toBe(true);
    expect(isBatchGetPostProcedure('books.list')).toBe(false);
    expect(isSlowLaneProcedure('books.batchGetDetails')).toBe(false);
    expect(isBulkCompressedProcedure('books.batchGetDetails')).toBe(false);

    // Slow AI / Catalog / Enrichment Streaming Lane
    expect(isSlowLaneProcedure('catalog.search')).toBe(true);
    expect(isSlowLaneProcedure('catalog.parseShelfImage')).toBe(true);
    expect(isSlowLaneProcedure('enrichmentJobs.create')).toBe(true);
    expect(isSlowLaneProcedure('recommendations.list')).toBe(true);
    expect(isSlowLaneProcedure('books.batchCreate')).toBe(true);
    expect(isSlowLaneProcedure('constellations.save')).toBe(true);
    expect(isSlowLaneProcedure('constellations.generateThemes')).toBe(true);
    expect(isSlowLaneProcedure('libraries.renderHero')).toBe(true);
    expect(isSlowLaneProcedure('duplicateClusters.resolve')).toBe(true);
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
    const mockNetworkFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({result: {data: {}}}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      }),
    );

    // 1. Signed-out state: customFetch must abort locally without calling network fetch
    mockStoreState = {
      user: null,
      isOptimisticShell: false,
    };

    await expect(
      customFetch(
        '/trpc/readingStates.list,libraries.list,books.list?batch=1',
        {
          method: 'GET',
          headers: {},
        },
      ),
    ).rejects.toThrow(/Authentication session is still initializing/);
    expect(mockNetworkFetch).not.toHaveBeenCalled();

    // 2. Late-primed token: customFetch injects Bearer header and dispatches cleanly
    primeCachedIdToken('rescued-jwt', 'u-1', Date.now() + 300_000);
    mockStoreState = {
      user: {uid: 'u-1', getIdToken: vi.fn()},
      isOptimisticShell: false,
    };

    const response = await customFetch('/trpc/libraries.list', {
      method: 'GET',
      headers: {'X-Custom': '1'},
    });
    expect(response.status).toBe(200);
    expect(mockNetworkFetch).toHaveBeenCalledTimes(1);
    const passedOptions = mockNetworkFetch.mock.calls[0]?.[1];
    expect(passedOptions?.headers).toEqual({
      'X-Custom': '1',
      Authorization: 'Bearer rescued-jwt',
    });
  });

  it('allows unauthenticated publicProcedure calls without Authorization header and strips internal public marker header', async () => {
    const mockNetworkFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({result: {data: {ok: true}}}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      }),
    );

    mockStoreState = {
      user: null,
      isOptimisticShell: false,
    };

    expect(isPublicTrpcProcedure('public.ping')).toBe(true);
    expect(isPublicTrpcProcedure('libraries.list')).toBe(false);

    // 1. Registered `public.*` namespace dispatches cleanly while signed out
    const publicRes = await customFetch('/trpc/public.ping', {
      method: 'GET',
      headers: {},
    });
    expect(publicRes.status).toBe(200);
    expect(mockNetworkFetch).toHaveBeenCalledTimes(1);

    // 2. Explicit internal `x-bookish-public: 1` header allows call and is stripped before hitting network
    await customFetch('/trpc/users.customPublic', {
      method: 'GET',
      headers: {'x-bookish-public': '1', 'X-Trace': 'abc'},
    });
    expect(mockNetworkFetch).toHaveBeenCalledTimes(2);
    const secondOpts = mockNetworkFetch.mock.calls[1]?.[1];
    expect(secondOpts?.headers).toEqual({'X-Trace': 'abc'});
  });

  it('never retries 4xx responses or non-idempotent POST 5xx/network errors, while retrying transient GET warmup failures once-layered', async () => {
    expect(isIdempotentHttpMethod('GET')).toBe(true);
    expect(isIdempotentHttpMethod('HEAD')).toBe(true);
    expect(isIdempotentHttpMethod('POST')).toBe(false);

    const authHeaders = async () => ({Authorization: 'Bearer test-jwt'});

    // 1. 4xx on GET -> 0 retries (1 total call)
    const fetch404 = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({error: {message: 'Not found'}}), {
        status: 404,
        headers: {'Content-Type': 'application/json'},
      }),
    );
    const fastFetch404 = createCustomFetch({
      fetchFn: fetch404,
      getAuthHeadersFn: authHeaders,
      retryDelaysMs: [0, 0],
      warmupRetryDelaysMs: [0, 0],
    });
    const res404 = await fastFetch404('/trpc/libraries.get', {method: 'GET'});
    expect(res404.status).toBe(404);
    expect(fetch404).toHaveBeenCalledTimes(1);

    // 2. 503 JSON on POST mutation -> 0 retries, preserves server JSON error body intact
    const fetchPost503 = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({error: {message: 'Upstream auth outage'}}), {
        status: 503,
        headers: {'Content-Type': 'application/json'},
      }),
    );
    const fastFetchPost503 = createCustomFetch({
      fetchFn: fetchPost503,
      getAuthHeadersFn: authHeaders,
      retryDelaysMs: [0, 0],
      warmupRetryDelaysMs: [0, 0],
    });
    const resPost503 = await fastFetchPost503('/trpc/books.batchCreate', {
      method: 'POST',
    });
    expect(resPost503.status).toBe(503);
    expect(await resPost503.json()).toEqual({
      error: {message: 'Upstream auth outage'},
    });
    expect(fetchPost503).toHaveBeenCalledTimes(1);

    // 3. HTML warmup page on POST mutation -> 0 retries, synthesizes clean JSON 503 so tRPC never parses HTML
    const fetchPostHtml = vi.fn().mockResolvedValue(
      new Response('<!doctype html><html>Warming up</html>', {
        status: 200,
        headers: {'Content-Type': 'text/html'},
      }),
    );
    const fastFetchPostHtml = createCustomFetch({
      fetchFn: fetchPostHtml,
      getAuthHeadersFn: authHeaders,
      retryDelaysMs: [0, 0],
      warmupRetryDelaysMs: [0, 0],
    });
    const resPostHtml = await fastFetchPostHtml('/trpc/libraries.create', {
      method: 'POST',
    });
    expect(resPostHtml.status).toBe(503);
    expect(resPostHtml.headers.get('content-type')).toContain(
      'application/json',
    );
    expect(fetchPostHtml).toHaveBeenCalledTimes(1);

    // 4. Network error on POST mutation -> 0 retries (throws immediately)
    const fetchPostErr = vi
      .fn()
      .mockRejectedValue(new TypeError('Failed fetch'));
    const fastFetchPostErr = createCustomFetch({
      fetchFn: fetchPostErr,
      getAuthHeadersFn: authHeaders,
      retryDelaysMs: [0, 0],
      warmupRetryDelaysMs: [0, 0],
    });
    await expect(
      fastFetchPostErr('/trpc/books.batchDelete', {method: 'POST'}),
    ).rejects.toThrow('Failed fetch');
    expect(fetchPostErr).toHaveBeenCalledTimes(1);

    // 5. Idempotent GET query recovers after transient 503 gateway warmup
    let getCalls = 0;
    const fetchGetWarmup = vi.fn(async () => {
      getCalls += 1;
      if (getCalls === 1) {
        return new Response('<!doctype html><html>Warming</html>', {
          status: 503,
          headers: {'Content-Type': 'text/html'},
        });
      }
      return new Response(JSON.stringify({result: {data: []}}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      });
    });
    const fastFetchGet = createCustomFetch({
      fetchFn: fetchGetWarmup,
      getAuthHeadersFn: authHeaders,
      retryDelaysMs: [0, 0],
      warmupRetryDelaysMs: [0, 0],
    });
    const recoveredRes = await fastFetchGet('/trpc/libraries.list', {
      method: 'GET',
    });
    expect(recoveredRes.status).toBe(200);
    expect(fetchGetWarmup).toHaveBeenCalledTimes(2);
  });
});
