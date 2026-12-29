import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  attachDiagnosticsSink,
  getIdbDiagnosticsSnapshot,
  resetIdbDiagnosticsForTesting,
  type DiagnosticsEvent,
} from './diagnosticsSink';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import {
  QUERY_CACHE_BUSTER,
  createAppQueryClient,
  extractHttpStatusFromError,
  getActivePersistenceUid,
  queryClient,
  registerClientCacheResetHandler,
  resetClientQueryCaches,
  setActivePersistenceUid,
  shouldRetryQuery,
} from './queryClient';

describe('queryClient helpers and passive diagnostics observer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    useEntityCacheStore.getState().clearAllEntities();
    resetIdbDiagnosticsForTesting();
    setActivePersistenceUid(null);
    window.localStorage.clear();
  });

  afterEach(() => {
    resetIdbDiagnosticsForTesting();
    queryClient.clear();
  });

  it('manages active persistence UID with fallback to anon', () => {
    expect(getActivePersistenceUid()).toBe('anon');
    setActivePersistenceUid('uid-reader-1');
    expect(getActivePersistenceUid()).toBe('uid-reader-1');
    setActivePersistenceUid(null);
    expect(getActivePersistenceUid()).toBe('anon');
  });

  it('resetClientQueryCaches clears TanStack query cache, EntityCacheStore, registered module teardown hooks, and resets IDB diagnostics phase to cold', async () => {
    expect(QUERY_CACHE_BUSTER).toBe('v4.0.0');
    const moduleResetSpy = vi.fn();
    const unregister = registerClientCacheResetHandler(moduleResetSpy);

    try {
      queryClient.setQueryData([['libraries', 'list']], [{id: 'lib-1'}]);
      queryClient.setQueryData(
        [['readingStates', 'list'], {input: {status: 'all'}}],
        {
          items: [
            {
              id: 'b-shelf-1',
              libraryId: 'lib-1',
              libraryName: 'Archive',
              title: 'Piranesi',
              author: 'Susanna Clarke',
              readingStatus: 'reading',
            },
          ],
          counts: {
            all: 1,
            want_to_read: 0,
            reading: 1,
            finished: 0,
            abandoned: 0,
          },
        },
      );

      // Passive QueryCache subscriber automatically indexes Reading Room books into booksByKey
      expect(
        useEntityCacheStore.getState().booksByKey['lib-1:b-shelf-1']?.title,
      ).toBe('Piranesi');
      expect(
        useEntityCacheStore.getState().bookIdsByLibrary['lib-1'],
      ).toBeUndefined();

      expect(queryClient.getQueryCache().getAll().length).toBeGreaterThan(0);
      expect(
        Object.keys(useEntityCacheStore.getState().librariesById),
      ).toHaveLength(1);

      await resetClientQueryCaches('uid-1');

      expect(moduleResetSpy).toHaveBeenCalledWith('uid-1');
      expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
      expect(
        Object.keys(useEntityCacheStore.getState().librariesById),
      ).toHaveLength(0);
      expect(
        Object.keys(useEntityCacheStore.getState().booksByKey),
      ).toHaveLength(0);
      expect(getIdbDiagnosticsSnapshot().phase).toBe('cold');
    } finally {
      unregister();
    }
  });

  it('forwards query miss/error and mutation error events when diagnostics sink is active while excluding debugTelemetry self-queries', async () => {
    const events: DiagnosticsEvent[] = [];
    const detach = attachDiagnosticsSink(event => events.push(event));
    try {
      // Normal query miss + error
      await expect(
        queryClient.fetchQuery({
          queryKey: [['books', 'list'], {input: {libraryId: 'lib-1'}}],
          queryFn: async () => {
            throw new Error('Book list failed');
          },
          retry: false,
        }),
      ).rejects.toThrow('Book list failed');

      // diagnostics.getTelemetry self-query should be filtered out
      await queryClient.fetchQuery({
        queryKey: [['diagnostics', 'getTelemetry']],
        queryFn: async () => ({ok: true}),
        retry: false,
      });

      expect(
        events.some(
          e => e.type === 'cache:access' && e.queryKey === 'books.list',
        ),
      ).toBe(true);
      expect(
        events.some(
          e =>
            e.type === 'cache:error' &&
            e.scope === 'query' &&
            e.key === 'books.list' &&
            e.message === 'Book list failed',
        ),
      ).toBe(true);
      expect(
        events.some(
          e =>
            (e.type === 'cache:access' &&
              e.queryKey.includes('getTelemetry')) ||
            (e.type === 'cache:error' && e.key.includes('getTelemetry')),
        ),
      ).toBe(false);
    } finally {
      detach();
    }
  });

  it('disables TanStack Query retries on 4xx errors and non-idempotent mutations so transport retries stay single-layered', () => {
    expect(extractHttpStatusFromError({data: {httpStatus: 403}})).toBe(403);
    expect(extractHttpStatusFromError({shape: {data: {httpStatus: 404}}})).toBe(
      404,
    );
    expect(extractHttpStatusFromError({data: {code: 'BAD_REQUEST'}})).toBe(400);
    expect(
      extractHttpStatusFromError({data: {code: 'TOO_MANY_REQUESTS'}}),
    ).toBe(429);
    expect(
      extractHttpStatusFromError({data: {code: 'SERVICE_UNAVAILABLE'}}),
    ).toBe(503);

    expect(shouldRetryQuery(0, {data: {httpStatus: 400}})).toBe(false);
    expect(shouldRetryQuery(0, {data: {httpStatus: 401}})).toBe(false);
    expect(shouldRetryQuery(0, {data: {httpStatus: 403}})).toBe(false);
    expect(shouldRetryQuery(0, {data: {httpStatus: 404}})).toBe(false);
    expect(shouldRetryQuery(0, {data: {httpStatus: 429}})).toBe(false);
    expect(shouldRetryQuery(0, {data: {httpStatus: 503}})).toBe(false);

    const freshClient = createAppQueryClient();
    expect(freshClient.getDefaultOptions().mutations?.retry).toBe(false);
  });
});
