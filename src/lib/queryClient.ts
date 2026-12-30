import {QueryClient} from '@tanstack/react-query';
import {readAuthShellSnapshot} from './authTokenCache';
import {
  attachShardedQueryPersistence,
  clearPersistedQueryShards,
  extractProcedureAndInput,
  markClientHasPassiveEntityIndexer,
} from './idbQueryShardPersister';
import {
  syncEntityIndexFromQueryData,
  useEntityCacheStore,
} from '../stores/entityCacheStore';
import {
  emitDiagnosticsEvent,
  isDiagnosticsSinkActive,
  recordIdbHydrationState,
} from './diagnosticsSink';

export const QUERY_CACHE_BUSTER = 'v4.0.0';
const SEVEN_DAYS_MS = 1000 * 60 * 60 * 24 * 7;

const TRPC_CODE_TO_HTTP_STATUS: Record<string, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_SUPPORTED: 405,
  TIMEOUT: 408,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  PAYLOAD_TOO_LARGE: 413,
  UNPROCESSABLE_CONTENT: 422,
  TOO_MANY_REQUESTS: 429,
  CLIENT_CLOSED_REQUEST: 499,
  INTERNAL_SERVER_ERROR: 500,
  NOT_IMPLEMENTED: 501,
  BAD_GATEWAY: 502,
  SERVICE_UNAVAILABLE: 503,
  GATEWAY_TIMEOUT: 504,
};

/**
 * Extracts an HTTP status code from a tRPC client error, Fetch Response-like error,
 * or standard HTTP error wrapper so retry policies can distinguish 4xx vs 5xx errors.
 */
export function extractHttpStatusFromError(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const errObj = error as {
    status?: unknown;
    statusCode?: unknown;
    data?: {httpStatus?: unknown; code?: unknown};
    shape?: {data?: {httpStatus?: unknown; code?: unknown}};
    cause?: {status?: unknown; statusCode?: unknown};
  };

  for (const candidate of [
    errObj.data?.httpStatus,
    errObj.shape?.data?.httpStatus,
    errObj.status,
    errObj.statusCode,
    errObj.cause?.status,
    errObj.cause?.statusCode,
  ]) {
    if (
      typeof candidate === 'number' &&
      Number.isFinite(candidate) &&
      candidate >= 100 &&
      candidate <= 599
    ) {
      return candidate;
    }
  }

  const rawCode = errObj.data?.code ?? errObj.shape?.data?.code;
  if (typeof rawCode === 'string' && rawCode in TRPC_CODE_TO_HTTP_STATUS) {
    return TRPC_CODE_TO_HTTP_STATUS[rawCode];
  }

  return undefined;
}

/**
 * Single-layer retry predicate for TanStack Query.
 *
 * Transport retries for transient network drops and 502/503/504 gateway warmups
 * live exclusively in `customFetch` (for idempotent GET queries only), so TanStack
 * Query never multiplies retries on 4xx client errors, gateway errors, or mutations.
 */
export function shouldRetryQuery(
  _failureCount: number,
  error: unknown,
): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  const httpStatus = extractHttpStatusFromError(error);
  if (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500) {
    return false;
  }
  // Transport retries (network errors & 502/503/504 warmup) belong solely in customFetch
  return false;
}

export function attachPassiveEntityCacheIndexer(
  client: QueryClient,
): () => void {
  markClientHasPassiveEntityIndexer(client);
  return client.getQueryCache().subscribe(event => {
    if (
      event.type !== 'updated' ||
      !event.query ||
      event.query.state.status !== 'success' ||
      event.action.type !== 'success' ||
      event.query.state.data === undefined
    ) {
      return;
    }
    const rawKey: unknown = event.query.queryKey;
    if (!Array.isArray(rawKey)) {
      return;
    }
    const {procedure, input} = extractProcedureAndInput(
      rawKey as readonly unknown[],
    );
    if (!procedure) {
      return;
    }
    syncEntityIndexFromQueryData(
      useEntityCacheStore.getState(),
      procedure,
      input,
      event.query.state.data,
    );
  });
}

export function createAppQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 1000 * 60 * 5, // 5 minutes fresh
        gcTime: SEVEN_DAYS_MS, // 7 days retention in storage
        networkMode: 'offlineFirst', // Serve from cache immediately when offline or booting
        refetchOnWindowFocus: false,
        retry: shouldRetryQuery,
      },
      mutations: {
        networkMode: 'offlineFirst',
        retry: false,
      },
    },
  });
  attachPassiveEntityCacheIndexer(client);
  return client;
}

export const queryClient = createAppQueryClient();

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

const clientCacheResetHandlers = new Set<(uid?: string) => void>();

/**
 * Registers a module-level ephemeral cache teardown callback (e.g., navigation
 * warmth sets, warm-sync timestamps, adjacent detail preloader keys) so all
 * session state clears atomically on logout, account switch, or hard cache reset
 * without pulling lazy route chunks into the root entry bundle.
 */
export function registerClientCacheResetHandler(
  handler: (uid?: string) => void,
): () => void {
  clientCacheResetHandlers.add(handler);
  return () => {
    clientCacheResetHandlers.delete(handler);
  };
}

export async function resetClientQueryCaches(uid?: string): Promise<void> {
  queryClient.clear();
  useEntityCacheStore.getState().clearAllEntities();
  for (const handler of clientCacheResetHandlers) {
    try {
      handler(uid);
    } catch {
      // Ignore individual teardown callback errors
    }
  }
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
    if (keyLabel === 'diagnostics.getTelemetry') {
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
const postHydrationHandlers = new Set<() => void>();

function notifyPostHydrationHandlers(): void {
  for (const handler of postHydrationHandlers) {
    try {
      handler();
    } catch {
      // Ignore individual post-hydration overlay callback errors
    }
  }
}

export function registerPostHydrationOverlayHandler(
  handler: () => void,
): () => void {
  postHydrationHandlers.add(handler);
  if (queryCacheRestored) {
    try {
      handler();
    } catch {
      // Ignore immediate overlay callback errors
    }
  }
  return () => {
    postHydrationHandlers.delete(handler);
  };
}

function markQueryCacheRestored(): void {
  if (queryCacheRestored) {
    return;
  }
  queryCacheRestored = true;
  for (const listener of restoreListeners) {
    listener();
  }
  restoreListeners.clear();
  notifyPostHydrationHandlers();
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
  const safetyTimeoutMs = isOffline ? 3000 : 150;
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
      onHydratedShardCount: () => {
        notifyPostHydrationHandlers();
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
