import {getIdbDiagnosticsSnapshot} from '../lib/diagnosticsSink';
import {
  inspectPersistedShardsForAudit,
  resolveQueryShardKey,
} from '../lib/idbQueryShardPersister';
import {getActivePersistenceUid, queryClient} from '../lib/queryClient';
import {normalizeStatusValue} from '../stores/entityCacheHelpers';
import {
  makeEntityBookKey,
  useEntityCacheStore,
} from '../stores/entityCacheStore';
import type {Book} from '../types';

export interface CacheDriftIssue {
  kind:
    'entity-vs-query-status' | 'entity-vs-query-missing' | 'query-vs-idb-stale';
  entityKey: string;
  summary: string;
}

export interface CacheDriftAuditReport {
  status: 'healthy' | 'syncing' | 'drifted';
  checkedAtMs: number;
  entityLibraryCount: number;
  entityBookCount: number;
  entityReadingStateCount: number;
  activeOptimisticCount: number;
  pendingFlushShardCount: number;
  idbAvailable: boolean;
  idbShardCount: number;
  issues: CacheDriftIssue[];
}

function extractProcedureAndLibraryId(queryKey: readonly unknown[]): {
  procedure: string;
  libraryId?: string;
} {
  if (queryKey.length === 0) {
    return {procedure: ''};
  }
  const first: unknown = queryKey[0];
  const procedure = Array.isArray(first)
    ? (first as readonly unknown[])
        .filter((part): part is string => typeof part === 'string')
        .join('.')
    : typeof first === 'string'
      ? first
      : '';

  const second: unknown = queryKey[1];
  if (second && typeof second === 'object' && !Array.isArray(second)) {
    const maybeWrapped = second as {input?: unknown; libraryId?: unknown};
    if (
      maybeWrapped.input &&
      typeof maybeWrapped.input === 'object' &&
      !Array.isArray(maybeWrapped.input)
    ) {
      const innerLibId = (maybeWrapped.input as {libraryId?: unknown})
        .libraryId;
      if (typeof innerLibId === 'string' && innerLibId.length > 0) {
        return {procedure, libraryId: innerLibId};
      }
    }
    if (
      typeof maybeWrapped.libraryId === 'string' &&
      maybeWrapped.libraryId.length > 0
    ) {
      return {procedure, libraryId: maybeWrapped.libraryId};
    }
  }
  return {procedure};
}

/**
 * Audits consistency across:
 *   1. `useEntityCacheStore` (normalized books, libraries, reading states)
 *   2. `queryClient` TanStack Query projections (`book.list`)
 *   3. `bookish-cache-v3` IndexedDB persisted shards
 *
 * Eliminates false positives during active optimistic locks (`isOptimistic === true`),
 * in-flight mutations (`queryClient.isMutating() > 0`), and the 250ms debounced IDB flush window.
 */
export async function auditLocalCacheHealth(): Promise<CacheDriftAuditReport> {
  const checkedAtMs = Date.now();
  const entityState = useEntityCacheStore.getState();
  const idbDiag = getIdbDiagnosticsSnapshot();
  const uid = getActivePersistenceUid();
  const isMutating = queryClient.isMutating() > 0;

  const optimisticEntityKeys = new Set<string>();
  for (const stateEntry of Object.values(entityState.readingStatesByBookKey)) {
    if (stateEntry?.isOptimistic) {
      optimisticEntityKeys.add(
        makeEntityBookKey(stateEntry.libraryId, stateEntry.bookId),
      );
    }
  }

  const issues: CacheDriftIssue[] = [];
  let transientSyncPending = false;

  const allQueries = queryClient.getQueryCache().getAll();
  const liveShardMaxUpdated = new Map<string, number>();

  for (const query of allQueries) {
    if (query.state.status !== 'success' || query.state.data === undefined) {
      continue;
    }

    const shardKey = resolveQueryShardKey(query.queryKey);
    if (shardKey) {
      const prevMax = liveShardMaxUpdated.get(shardKey) ?? 0;
      if (query.state.dataUpdatedAt > prevMax) {
        liveShardMaxUpdated.set(shardKey, query.state.dataUpdatedAt);
      }
    }

    const {procedure, libraryId} = extractProcedureAndLibraryId(query.queryKey);
    if (procedure === 'book.list' && libraryId) {
      const payload = query.state.data as {books?: unknown};
      if (!Array.isArray(payload?.books)) {
        continue;
      }
      const hydratedLibIds = entityState.bookIdsByLibrary[libraryId];
      for (const rawBook of payload.books as Book[]) {
        if (!rawBook?.id) {
          continue;
        }
        const entityKey = makeEntityBookKey(libraryId, rawBook.id);
        if (optimisticEntityKeys.has(entityKey) || isMutating) {
          transientSyncPending = true;
          continue;
        }

        const entityBook = entityState.booksByKey[entityKey];
        if (!entityBook) {
          if (Array.isArray(hydratedLibIds)) {
            issues.push({
              kind: 'entity-vs-query-missing',
              entityKey,
              summary: `Book "${rawBook.title || rawBook.id}" exists in book.list(${libraryId}) but is missing from EntityCacheStore.`,
            });
          }
          continue;
        }

        const queryStatus = normalizeStatusValue(rawBook.readingStatus);
        const entityStatus = normalizeStatusValue(entityBook.readingStatus);
        if (queryStatus !== entityStatus) {
          issues.push({
            kind: 'entity-vs-query-status',
            entityKey,
            summary: `Reading status mismatch on "${entityBook.title || rawBook.id}": query="${queryStatus}" vs entity="${entityStatus}".`,
          });
        }
      }
    }
  }

  const persisted = await inspectPersistedShardsForAudit(uid);
  if (persisted.available) {
    const persistedByShardKey = new Map<string, number>();
    for (const record of persisted.records) {
      persistedByShardKey.set(record.shardKey, record.updatedAtMs);
    }

    for (const [shardKey, liveUpdatedAt] of liveShardMaxUpdated.entries()) {
      if (liveUpdatedAt <= 0) {
        continue;
      }
      const persistedUpdatedAt = persistedByShardKey.get(shardKey) ?? 0;
      if (liveUpdatedAt > persistedUpdatedAt + 50) {
        if (
          idbDiag.pendingFlushShardCount > 0 ||
          checkedAtMs - liveUpdatedAt < 1000
        ) {
          transientSyncPending = true;
        } else {
          issues.push({
            kind: 'query-vs-idb-stale',
            entityKey: shardKey,
            summary: `Shard "${shardKey}" in memory is newer than persisted IndexedDB state.`,
          });
        }
      }
    }
  }

  const activeOptimisticCount = optimisticEntityKeys.size;
  const status: CacheDriftAuditReport['status'] =
    issues.length > 0
      ? 'drifted'
      : activeOptimisticCount > 0 ||
          isMutating ||
          idbDiag.pendingFlushShardCount > 0 ||
          transientSyncPending
        ? 'syncing'
        : 'healthy';

  return {
    status,
    checkedAtMs,
    entityLibraryCount: Object.keys(entityState.librariesById).length,
    entityBookCount: Object.keys(entityState.booksByKey).length,
    entityReadingStateCount: Object.keys(entityState.readingStatesByBookKey)
      .length,
    activeOptimisticCount,
    pendingFlushShardCount: idbDiag.pendingFlushShardCount,
    idbAvailable: persisted.available,
    idbShardCount: persisted.available
      ? persisted.records.length
      : idbDiag.hydratedShardCount,
    issues,
  };
}
