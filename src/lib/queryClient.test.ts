import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  attachDiagnosticsSink,
  getIdbDiagnosticsSnapshot,
  resetIdbDiagnosticsForTesting,
  type DiagnosticsEvent,
} from './diagnosticsSink';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import {
  getActivePersistenceUid,
  queryClient,
  resetClientQueryCaches,
  setActivePersistenceUid,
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

  it('resetClientQueryCaches clears TanStack query cache, EntityCacheStore, and resets IDB diagnostics phase to cold', async () => {
    queryClient.setQueryData([['library', 'list']], [{id: 'lib-1'}]);
    useEntityCacheStore.getState().upsertLibrary({
      id: 'lib-1',
      name: 'Archive',
      ownerId: 'uid-1',
      ownerName: 'Reader',
      access: {'a@b.com': 'owner'},
      bookCount: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    expect(queryClient.getQueryCache().getAll().length).toBeGreaterThan(0);
    expect(
      Object.keys(useEntityCacheStore.getState().librariesById),
    ).toHaveLength(1);

    await resetClientQueryCaches('uid-1');

    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(
      Object.keys(useEntityCacheStore.getState().librariesById),
    ).toHaveLength(0);
    expect(getIdbDiagnosticsSnapshot().phase).toBe('cold');
  });

  it('forwards query miss/error and mutation error events when diagnostics sink is active while excluding debugTelemetry self-queries', async () => {
    const events: DiagnosticsEvent[] = [];
    const detach = attachDiagnosticsSink(event => events.push(event));
    try {
      // Normal query miss + error
      await expect(
        queryClient.fetchQuery({
          queryKey: [['book', 'list'], {input: {libraryId: 'lib-1'}}],
          queryFn: async () => {
            throw new Error('Book list failed');
          },
          retry: false,
        }),
      ).rejects.toThrow('Book list failed');

      // debugTelemetry self-query should be filtered out
      await queryClient.fetchQuery({
        queryKey: [['metadata', 'debugTelemetry']],
        queryFn: async () => ({ok: true}),
        retry: false,
      });

      expect(
        events.some(
          e => e.type === 'cache:access' && e.queryKey === 'book.list',
        ),
      ).toBe(true);
      expect(
        events.some(
          e =>
            e.type === 'cache:error' &&
            e.scope === 'query' &&
            e.key === 'book.list' &&
            e.message === 'Book list failed',
        ),
      ).toBe(true);
      expect(
        events.some(
          e =>
            (e.type === 'cache:access' &&
              e.queryKey.includes('debugTelemetry')) ||
            (e.type === 'cache:error' && e.key.includes('debugTelemetry')),
        ),
      ).toBe(false);
    } finally {
      detach();
    }
  });
});
