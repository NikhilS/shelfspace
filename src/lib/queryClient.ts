import {QueryClient} from '@tanstack/react-query';
import {readAuthShellSnapshot} from './authTokenCache';
import {
  attachShardedQueryPersistence,
  clearPersistedQueryShards,
} from './idbQueryShardPersister';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import {
  emitDiagnosticsEvent,
  isDiagnosticsSinkActive,
  recordIdbHydrationState,
} from './diagnosticsSink';

export const QUERY_CACHE_BUSTER = 'v3.0.0';
const SEVEN_DAYS_MS = 1000 * 60 * 60 * 24 * 7;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes fresh
      gcTime: SEVEN_DAYS_MS, // 7 days retention in storage
      networkMode: 'offlineFirst', // Serve from cache immediately when offline or booting
      refetchOnWindowFocus: false,
      retry: 2,
    },
    mutations: {
      networkMode: 'offlineFirst',
      retry: 3,
    },
  },
});

let activePersistenceUid: string | null =
  typeof window !== 'undefined' ? (readAuthShellSnapshot()?.uid ?? null) : null;

export function setActivePersistenceUid(uid: string | null): void {
  activePersistenceUid = uid;
}

export function getActivePersistenceUid(): string {
  if (activePersistenceUid) {
    return activePersistenceUid;
  }
  const snapshotUid = readAuthShellSnapshot()?.uid;
  if (snapshotUid) {
    activePersistenceUid = snapshotUid;
    return snapshotUid;
  }
  return 'anon';
}

export async function resetClientQueryCaches(uid?: string): Promise<void> {
  queryClient.clear();
  useEntityCacheStore.getState().clearAllEntities();
  await clearPersistedQueryShards(uid);
  recordIdbHydrationState({
    uid: uid || 'anon',
    phase: 'cold',
    resetCounts: true,
  });
}

function formatQueryKeyLabel(queryKey: readonly unknown[]): string {
  try {
    if (queryKey.length > 0) {
      const first: unknown = queryKey[0];
      if (Array.isArray(first)) {
        return first
          .filter((part): part is string => typeof part === 'string')
          .join('.');
      }
      if (
        typeof first === 'string' ||
        typeof first === 'number' ||
        typeof first === 'boolean'
      ) {
        return String(first);
      }
    }
    return 'query';
  } catch {
    return 'query';
  }
}

// Attach zero-cost passive cache & mutation diagnostics observers
if (typeof window !== 'undefined') {
  queryClient.getQueryCache().subscribe(event => {
    if (!isDiagnosticsSinkActive()) {
      return;
    }
    const query = event.query;
    if (!query) {
      return;
    }

    const rawQueryKey: unknown = query.queryKey;
    const keyLabel = formatQueryKeyLabel(
      Array.isArray(rawQueryKey) ? (rawQueryKey as readonly unknown[]) : [],
    );
    if (keyLabel.includes('debugTelemetry')) {
      return;
    }

    if (event.type === 'observerAdded') {
      if (
        query.state.status === 'success' &&
        query.state.fetchStatus === 'idle'
      ) {
        emitDiagnosticsEvent({
          type: 'cache:access',
          queryKey: keyLabel,
          result: query.isStale() ? 'stale-hit' : 'hit',
          durationMs: 0,
        });
      }
    } else if (event.type === 'updated') {
      if (event.action.type === 'fetch') {
        emitDiagnosticsEvent({
          type: 'cache:access',
          queryKey: keyLabel,
          result: 'miss',
          durationMs: 0,
        });
      } else if (event.action.type === 'error') {
        const err: unknown = event.action.error;
        emitDiagnosticsEvent({
          type: 'cache:error',
          scope: 'query',
          key: keyLabel,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  });

  queryClient.getMutationCache().subscribe(event => {
    if (!isDiagnosticsSinkActive()) {
      return;
    }
    if (event.type === 'updated' && event.mutation.state.status === 'error') {
      const err: unknown = event.mutation.state.error;
      const mutKey = event.mutation.options.mutationKey
        ? formatQueryKeyLabel(event.mutation.options.mutationKey)
        : 'mutation';
      emitDiagnosticsEvent({
        type: 'cache:error',
        scope: 'mutation',
        key: mutKey,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

let queryCacheRestored =
  typeof window === 'undefined' || typeof indexedDB === 'undefined';
const restoreListeners = new Set<() => void>();

function markQueryCacheRestored(): void {
  if (queryCacheRestored) {
    return;
  }
  queryCacheRestored = true;
  for (const listener of restoreListeners) {
    listener();
  }
  restoreListeners.clear();
}

export function isQueryCacheRestored(): boolean {
  return queryCacheRestored;
}

export function subscribeToQueryCacheRestore(listener: () => void): () => void {
  if (queryCacheRestored) {
    listener();
    return () => {};
  }
  restoreListeners.add(listener);
  return () => {
    restoreListeners.delete(listener);
  };
}

// Configure sharded structured-clone IndexedDB backing for browser runtime
if (typeof window !== 'undefined' && typeof indexedDB !== 'undefined') {
  const isOffline =
    typeof navigator !== 'undefined' && navigator.onLine === false;
  const safetyTimeoutMs = isOffline ? 600 : 150;
  const safetyTimer = setTimeout(() => {
    markQueryCacheRestored();
  }, safetyTimeoutMs);

  try {
    attachShardedQueryPersistence(queryClient, {
      buster: QUERY_CACHE_BUSTER,
      maxAgeMs: SEVEN_DAYS_MS,
      getActiveUid: getActivePersistenceUid,
      getPathname: () => window.location.pathname,
      onInitialRestoreComplete: () => {
        clearTimeout(safetyTimer);
        markQueryCacheRestored();
      },
      onError: err => {
        clearTimeout(safetyTimer);
        markQueryCacheRestored();
        emitDiagnosticsEvent({
          type: 'cache:error',
          scope: 'idb',
          key: 'bookish-cache-v3',
          message: err instanceof Error ? err.message : String(err),
        });
        console.warn(
          '[QueryClient] Failed to restore persisted query shards:',
          err,
        );
      },
    });
  } catch (err) {
    clearTimeout(safetyTimer);
    markQueryCacheRestored();
    emitDiagnosticsEvent({
      type: 'cache:error',
      scope: 'idb',
      key: 'bookish-cache-v3',
      message: err instanceof Error ? err.message : String(err),
    });
    console.warn(
      '[QueryClient] Failed to initialize sharded IndexedDB persistence:',
      err,
    );
  }
}
