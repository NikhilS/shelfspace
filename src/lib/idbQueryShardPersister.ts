import type {QueryClient} from '@tanstack/react-query';
import {hydrateEntityStoreFromPersistedQuery} from '../stores/entityCacheHelpers';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import {
  emitDiagnosticsEvent,
  isDiagnosticsSinkActive,
  recordIdbFlushCompleted,
  recordIdbHydrationState,
  recordPendingShardFlushCount,
} from './diagnosticsSink';

export const IDB_CACHE_DB_NAME = 'bookish-cache-v3';
export const IDB_CACHE_STORE_NAME = 'shards';
export const IDB_CACHE_BY_UID_INDEX = 'by_uid';
const IDB_CACHE_DB_VERSION = 3;
const FLUSH_DEBOUNCE_MS = 250;

export interface PersistedQueryEntry {
  queryKey: readonly unknown[];
  queryHash: string;
  data: unknown;
  dataUpdatedAt: number;
}

export interface PersistedQueryShardRecord {
  id: string;
  uid: string;
  shardKey: string;
  buster: string;
  updatedAtMs: number;
  queries: PersistedQueryEntry[];
}

export interface AttachShardedPersistenceOptions {
  buster: string;
  maxAgeMs: number;
  getActiveUid: () => string;
  getPathname?: () => string;
  onInitialRestoreComplete: () => void;
  onHydratedShardCount?: (shardCount: number) => void;
  onError?: (err: unknown) => void;
}

export function extractProcedureAndInput(queryKey: readonly unknown[]): {
  procedure: string;
  input: Record<string, unknown> | undefined;
} {
  if (queryKey.length === 0) {
    return {procedure: '', input: undefined};
  }
  const first: unknown = queryKey[0];
  if (Array.isArray(first)) {
    const procedure = (first as readonly unknown[])
      .filter((part): part is string => typeof part === 'string')
      .join('.');
    const second: unknown = queryKey[1];
    if (second && typeof second === 'object' && !Array.isArray(second)) {
      const maybeTrpcWrapper = second as {input?: unknown};
      if (
        maybeTrpcWrapper.input &&
        typeof maybeTrpcWrapper.input === 'object' &&
        !Array.isArray(maybeTrpcWrapper.input)
      ) {
        return {
          procedure,
          input: maybeTrpcWrapper.input as Record<string, unknown>,
        };
      }
      return {procedure, input: second as Record<string, unknown>};
    }
    return {procedure, input: undefined};
  }
  if (typeof first === 'string') {
    return {procedure: first, input: undefined};
  }
  return {procedure: '', input: undefined};
}

/**
 * Maps a TanStack Query key to a logical IndexedDB shard key so mutations only
 * flush the touched domain slice rather than re-serializing the entire app cache.
 */
export function resolveQueryShardKey(
  queryKey: readonly unknown[],
): string | null {
  const {procedure, input} = extractProcedureAndInput(queryKey);
  if (!procedure) {
    return null;
  }
  if (procedure === 'diagnostics.getTelemetry') {
    return null;
  }

  if (procedure === 'users.getMe' || procedure === 'libraries.list') {
    return 'core-shell';
  }

  if (procedure === 'readingStates.list') {
    const view = input?.view;
    return view === undefined || view === 'DEFAULT' ? 'reading-room' : null;
  }

  if (procedure === 'books.list' && input?.libraryId === '-') {
    return 'reading-room';
  }

  if (procedure === 'recommendations.list') {
    return 'editorial-daily';
  }

  const libraryId =
    typeof input?.libraryId === 'string' &&
    input.libraryId.length > 0 &&
    input.libraryId !== '-'
      ? input.libraryId
      : undefined;
  const bookId =
    typeof input?.bookId === 'string' && input.bookId.length > 0
      ? input.bookId
      : undefined;

  if (
    (procedure === 'books.get' || procedure === 'reviews.list') &&
    libraryId &&
    bookId
  ) {
    return `book-detail:${libraryId}:${bookId}`;
  }

  if (procedure === 'libraries.get' && libraryId) {
    return `library:${libraryId}`;
  }

  if (procedure === 'books.list' && libraryId) {
    const isCanonicalUnfilteredList =
      input?.filter === undefined &&
      input?.pageToken === undefined &&
      input?.pageSize === undefined;
    return isCanonicalUnfilteredList ? `library:${libraryId}` : null;
  }

  if (procedure === 'constellations.get') {
    return libraryId ? `constellation:${libraryId}` : 'constellation:reading';
  }

  if (procedure === 'stagedBooks.list' && libraryId) {
    return `staging:${libraryId}`;
  }

  return null;
}

/**
 * Computes the minimal set of priority shards needed for an instant (<50ms) first
 * paint of the current route before remaining shards hydrate during idle frames.
 */
export function resolvePriorityShardsForPathname(pathname: string): string[] {
  const shards = new Set<string>(['core-shell']);
  const cleanPath = (pathname || '/').split('?')[0] || '/';

  if (
    cleanPath === '/constellations' ||
    cleanPath.startsWith('/reading/constellations')
  ) {
    shards.add('reading-room');
    shards.add('constellation:reading');
    return Array.from(shards);
  }

  if (cleanPath === '/' || cleanPath.startsWith('/reading')) {
    shards.add('reading-room');
    shards.add('editorial-daily');
    return Array.from(shards);
  }

  const constellationMatch = /^\/library\/([^/]+)\/constellations(?:\/|$)/.exec(
    cleanPath,
  );
  if (constellationMatch) {
    const libId = decodeURIComponent(constellationMatch[1]);
    shards.add(`constellation:${libId}`);
    shards.add(`library:${libId}`);
    return Array.from(shards);
  }

  const bookDetailMatch = /^\/library\/([^/]+)\/book\/([^/]+)/.exec(cleanPath);
  if (bookDetailMatch) {
    const libId = decodeURIComponent(bookDetailMatch[1]);
    const bId = decodeURIComponent(bookDetailMatch[2]);
    shards.add(`book-detail:${libId}:${bId}`);
    shards.add(`library:${libId}`);
    return Array.from(shards);
  }

  const stagingMatch = /^\/library\/([^/]+)\/staging(?:\/|$)/.exec(cleanPath);
  if (stagingMatch) {
    const libId = decodeURIComponent(stagingMatch[1]);
    shards.add(`staging:${libId}`);
    shards.add(`library:${libId}`);
    return Array.from(shards);
  }

  const libraryMatch = /^\/library\/([^/]+)/.exec(cleanPath);
  if (libraryMatch) {
    const libId = decodeURIComponent(libraryMatch[1]);
    shards.add(`library:${libId}`);
    shards.add('editorial-daily');
    return Array.from(shards);
  }

  shards.add('reading-room');
  return Array.from(shards);
}

function stripEmbeddingFromBookRecord(item: unknown): unknown {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return item;
  }
  const record = item as Record<string, unknown>;
  if (!('embedding' in record) || record.embedding === undefined) {
    return item;
  }
  const clone = {...record};
  delete clone.embedding;
  return clone;
}

/**
 * Strips high-dimensional float `embedding` arrays prior to IndexedDB structured
 * cloning while preserving native JS objects/arrays (zero `JSON.stringify`).
 */
export function sanitizeQueryDataForPersistence(data: unknown): unknown {
  if (!data || typeof data !== 'object') {
    return data;
  }
  if (Array.isArray(data)) {
    let changed = false;
    const mapped = data.map(entry => {
      const stripped = stripEmbeddingFromBookRecord(entry);
      if (stripped !== entry) {
        changed = true;
      }
      return stripped;
    });
    return changed ? mapped : data;
  }

  const record = data as Record<string, unknown>;
  if (Array.isArray(record.books)) {
    let changed = false;
    const nextBooks = record.books.map(entry => {
      const stripped = stripEmbeddingFromBookRecord(entry);
      if (stripped !== entry) {
        changed = true;
      }
      return stripped;
    });
    return changed ? {...record, books: nextBooks} : data;
  }

  return stripEmbeddingFromBookRecord(data);
}

let sharedDbPromise: Promise<IDBDatabase | null> | null = null;

export function ensureShardStoreSchema(
  db: IDBDatabase,
  upgradeTx: IDBTransaction | null,
): void {
  let store: IDBObjectStore | null = null;
  if (!db.objectStoreNames.contains(IDB_CACHE_STORE_NAME)) {
    store = db.createObjectStore(IDB_CACHE_STORE_NAME, {keyPath: 'id'});
  } else if (upgradeTx) {
    store = upgradeTx.objectStore(IDB_CACHE_STORE_NAME);
  }
  if (store && !store.indexNames.contains(IDB_CACHE_BY_UID_INDEX)) {
    store.createIndex(IDB_CACHE_BY_UID_INDEX, 'uid', {unique: false});
  }
}

function openShardDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined' || !indexedDB) {
    return Promise.resolve(null);
  }
  if (sharedDbPromise) {
    return sharedDbPromise;
  }
  sharedDbPromise = new Promise<IDBDatabase | null>(resolve => {
    try {
      const request = indexedDB.open(IDB_CACHE_DB_NAME, IDB_CACHE_DB_VERSION);
      request.onupgradeneeded = () => {
        ensureShardStoreSchema(request.result, request.transaction);
      };
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        sharedDbPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        sharedDbPromise = null;
        resolve(null);
      };
    } catch {
      sharedDbPromise = null;
      resolve(null);
    }
  });
  return sharedDbPromise;
}

function readShardRecordsByIds(
  db: IDBDatabase,
  ids: string[],
): Promise<PersistedQueryShardRecord[]> {
  if (ids.length === 0) {
    return Promise.resolve([]);
  }
  return new Promise(resolve => {
    try {
      const tx = db.transaction(IDB_CACHE_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_CACHE_STORE_NAME);
      const results: PersistedQueryShardRecord[] = [];
      let pending = ids.length;

      const onItemDone = () => {
        pending -= 1;
        if (pending <= 0) {
          resolve(results);
        }
      };

      for (const id of ids) {
        const req = store.get(id);
        req.onsuccess = () => {
          if (req.result) {
            results.push(req.result as PersistedQueryShardRecord);
          }
          onItemDone();
        };
        req.onerror = () => {
          onItemDone();
        };
      }
    } catch {
      resolve([]);
    }
  });
}

export function readAllShardRecordsForUid(
  db: IDBDatabase,
  uid: string,
): Promise<PersistedQueryShardRecord[]> {
  return new Promise(resolve => {
    try {
      const tx = db.transaction(IDB_CACHE_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_CACHE_STORE_NAME);
      if (
        store.indexNames.contains(IDB_CACHE_BY_UID_INDEX) &&
        typeof IDBKeyRange !== 'undefined' &&
        typeof IDBKeyRange.only === 'function'
      ) {
        const idxReq = store
          .index(IDB_CACHE_BY_UID_INDEX)
          .getAll(IDBKeyRange.only(uid));
        idxReq.onsuccess = () => {
          const raw = Array.isArray(idxReq.result)
            ? (idxReq.result as PersistedQueryShardRecord[])
            : [];
          resolve(raw.filter(entry => Boolean(entry && entry.uid === uid)));
        };
        idxReq.onerror = () => {
          resolve([]);
        };
        return;
      }

      const req = store.getAll();
      req.onsuccess = () => {
        const raw = Array.isArray(req.result)
          ? (req.result as PersistedQueryShardRecord[])
          : [];
        resolve(raw.filter(entry => entry && entry.uid === uid));
      };
      req.onerror = () => {
        resolve([]);
      };
    } catch {
      resolve([]);
    }
  });
}

function writeShardRecords(
  db: IDBDatabase,
  records: PersistedQueryShardRecord[],
  emptyIdsToDelete: string[],
): Promise<void> {
  if (records.length === 0 && emptyIdsToDelete.length === 0) {
    return Promise.resolve();
  }
  return new Promise(resolve => {
    try {
      const tx = db.transaction(IDB_CACHE_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_CACHE_STORE_NAME);
      for (const record of records) {
        store.put(record);
      }
      for (const id of emptyIdsToDelete) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

const passiveIndexedClients = new WeakSet<QueryClient>();

export function markClientHasPassiveEntityIndexer(client: QueryClient): void {
  passiveIndexedClients.add(client);
}

export function hydrateShardRecordIntoClient(
  queryClient: QueryClient,
  record: PersistedQueryShardRecord,
  buster: string,
  maxAgeMs: number,
  skipExisting: boolean,
): boolean {
  if (record.buster !== buster) {
    return false;
  }
  const now = Date.now();
  if (now - record.updatedAtMs > maxAgeMs) {
    return false;
  }
  let hydratedAny = false;
  for (const entry of record.queries) {
    if (!entry || !Array.isArray(entry.queryKey)) {
      continue;
    }
    if (now - entry.dataUpdatedAt > maxAgeMs) {
      continue;
    }
    if (
      skipExisting &&
      queryClient.getQueryData(entry.queryKey) !== undefined
    ) {
      continue;
    }
    queryClient.setQueryData(entry.queryKey, entry.data, {
      updatedAt: entry.dataUpdatedAt,
    });
    if (!passiveIndexedClients.has(queryClient)) {
      const {procedure, input} = extractProcedureAndInput(entry.queryKey);
      if (procedure) {
        hydrateEntityStoreFromPersistedQuery(
          useEntityCacheStore.getState(),
          procedure,
          input,
          entry.data,
        );
      }
    }
    hydratedAny = true;
  }
  return hydratedAny;
}

/**
 * Deletes all persisted IndexedDB shards belonging to a specific library
 * (`library:<id>`, `staging:<id>`, `constellation:<id>`, and `book-detail:<id>:*`)
 * when a library is deleted, left, or revoked.
 */
export async function deletePersistedLibraryShards(
  uid: string,
  libraryId: string,
): Promise<void> {
  if (!uid || uid === 'anon' || !libraryId) {
    return;
  }
  const db = await openShardDatabase();
  if (!db) {
    return;
  }
  const exactShardIds = [
    `${uid}::library:${libraryId}`,
    `${uid}::staging:${libraryId}`,
    `${uid}::constellation:${libraryId}`,
  ];
  const bookDetailPrefix = `${uid}::book-detail:${libraryId}:`;
  const existingKeys = await readShardKeysForUid(db, uid);
  const bookDetailShardIds = existingKeys.filter(id =>
    id.startsWith(bookDetailPrefix),
  );
  const idsToDelete = Array.from(
    new Set([...exactShardIds, ...bookDetailShardIds]),
  );
  await writeShardRecords(db, [], idsToDelete);
}

/**
 * Deletes persisted IndexedDB query shards for a specific user (or all users on logout).
 */
export async function clearPersistedQueryShards(uid?: string): Promise<void> {
  const db = await openShardDatabase();
  if (!db) {
    return;
  }
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(IDB_CACHE_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_CACHE_STORE_NAME);
      if (!uid) {
        store.clear();
      } else if (
        store.indexNames.contains(IDB_CACHE_BY_UID_INDEX) &&
        typeof IDBKeyRange !== 'undefined' &&
        typeof IDBKeyRange.only === 'function'
      ) {
        const indexedKeysReq = store
          .index(IDB_CACHE_BY_UID_INDEX)
          .getAllKeys(IDBKeyRange.only(uid));
        indexedKeysReq.onsuccess = () => {
          const keys = Array.isArray(indexedKeysReq.result)
            ? indexedKeysReq.result
            : [];
          for (const key of keys) {
            store.delete(key);
          }
        };
      } else {
        const allKeysReq = store.getAllKeys();
        allKeysReq.onsuccess = () => {
          const prefix = `${uid}::`;
          const keys = Array.isArray(allKeysReq.result)
            ? allKeysReq.result
            : [];
          for (const key of keys) {
            if (typeof key === 'string' && key.startsWith(prefix)) {
              store.delete(key);
            }
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Reads all persisted IndexedDB query shards for `uid` so the Diagnostics Drift Auditor
 * can compare normalized entities, TanStack Query projections, and persisted shards.
 */
export async function inspectPersistedShardsForAudit(uid: string): Promise<{
  available: boolean;
  records: PersistedQueryShardRecord[];
}> {
  if (!uid || uid === 'anon') {
    return {available: false, records: []};
  }
  const db = await openShardDatabase();
  if (!db) {
    return {available: false, records: []};
  }
  const records = await readAllShardRecordsForUid(db, uid);
  return {available: true, records};
}

/**
 * Attaches two-phase priority shard restoration and dirty-shard structured-clone
 * persistence to a TanStack `QueryClient`.
 */
const MAX_BOOK_DETAIL_SHARDS_PER_UID = 50;

function readShardKeysForUid(db: IDBDatabase, uid: string): Promise<string[]> {
  return new Promise(resolve => {
    try {
      const tx = db.transaction(IDB_CACHE_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_CACHE_STORE_NAME);
      if (
        store.indexNames.contains(IDB_CACHE_BY_UID_INDEX) &&
        typeof IDBKeyRange !== 'undefined' &&
        typeof IDBKeyRange.only === 'function'
      ) {
        const idxReq = store
          .index(IDB_CACHE_BY_UID_INDEX)
          .getAllKeys(IDBKeyRange.only(uid));
        idxReq.onsuccess = () => {
          const keys = Array.isArray(idxReq.result) ? idxReq.result : [];
          resolve(keys.filter((k): k is string => typeof k === 'string'));
        };
        idxReq.onerror = () => resolve([]);
        return;
      }
      const req = store.getAllKeys();
      req.onsuccess = () => {
        const prefix = `${uid}::`;
        const keys = Array.isArray(req.result) ? req.result : [];
        resolve(
          keys.filter(
            (k): k is string => typeof k === 'string' && k.startsWith(prefix),
          ),
        );
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function pruneExcessBookDetailShards(
  db: IDBDatabase,
  uid: string,
): Promise<void> {
  const allKeys = await readShardKeysForUid(db, uid);
  const detailPrefix = `${uid}::book-detail:`;
  const detailIds = allKeys.filter(id => id.startsWith(detailPrefix));
  if (detailIds.length <= MAX_BOOK_DETAIL_SHARDS_PER_UID) {
    return;
  }
  const detailRecords = await readShardRecordsByIds(db, detailIds);
  detailRecords.sort((a, b) => a.updatedAtMs - b.updatedAtMs);
  const excessCount = detailRecords.length - MAX_BOOK_DETAIL_SHARDS_PER_UID;
  if (excessCount <= 0) {
    return;
  }
  const idsToDelete = detailRecords.slice(0, excessCount).map(r => r.id);
  await writeShardRecords(db, [], idsToDelete);
}

export function attachShardedQueryPersistence(
  queryClient: QueryClient,
  options: AttachShardedPersistenceOptions,
): () => void {
  const dirtyShards = new Set<string>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let isHydratingCount = 0;

  const flushDirtyShards = async () => {
    flushTimer = null;
    if (disposed || dirtyShards.size === 0) {
      recordPendingShardFlushCount(0);
      return;
    }
    const uid = options.getActiveUid();
    if (!uid || uid === 'anon') {
      dirtyShards.clear();
      recordPendingShardFlushCount(0);
      return;
    }

    const flushStartMs = performance.now();
    const shardsToFlush = Array.from(dirtyShards);
    dirtyShards.clear();

    const db = await openShardDatabase();
    if (!db || disposed) {
      recordPendingShardFlushCount(dirtyShards.size);
      return;
    }

    const allQueries = queryClient.getQueryCache().getAll();
    const queriesByShard = new Map<string, PersistedQueryEntry[]>();
    for (const shardKey of shardsToFlush) {
      queriesByShard.set(shardKey, []);
    }

    for (const query of allQueries) {
      if (query.state.status !== 'success' || query.state.data === undefined) {
        continue;
      }
      const shardKey = resolveQueryShardKey(query.queryKey);
      if (!shardKey || !queriesByShard.has(shardKey)) {
        continue;
      }
      const bucket = queriesByShard.get(shardKey);
      if (bucket) {
        bucket.push({
          queryKey: query.queryKey,
          queryHash: query.queryHash,
          data: sanitizeQueryDataForPersistence(query.state.data),
          dataUpdatedAt: query.state.dataUpdatedAt || Date.now(),
        });
      }
    }

    const recordsToPut: PersistedQueryShardRecord[] = [];
    const emptyIdsToDelete: string[] = [];
    const now = Date.now();

    for (const [shardKey, entries] of queriesByShard.entries()) {
      const id = `${uid}::${shardKey}`;
      if (entries.length === 0) {
        emptyIdsToDelete.push(id);
      } else {
        recordsToPut.push({
          id,
          uid,
          shardKey,
          buster: options.buster,
          updatedAtMs: now,
          queries: entries,
        });
      }
    }

    await writeShardRecords(db, recordsToPut, emptyIdsToDelete);
    if (shardsToFlush.some(key => key.startsWith('book-detail:'))) {
      void pruneExcessBookDetailShards(db, uid).catch(() => {});
    }
    recordPendingShardFlushCount(dirtyShards.size);
    recordIdbFlushCompleted(recordsToPut.length);
    if (isDiagnosticsSinkActive()) {
      emitDiagnosticsEvent({
        type: 'cache:shard-flush',
        uid,
        shardCount: recordsToFlushCount(recordsToPut, emptyIdsToDelete),
        durationMs: Math.round(performance.now() - flushStartMs),
      });
    }
  };

  const scheduleFlush = (shardKey: string) => {
    if (disposed) {
      return;
    }
    dirtyShards.add(shardKey);
    recordPendingShardFlushCount(dirtyShards.size);
    if (flushTimer !== null) {
      return;
    }
    flushTimer = setTimeout(() => {
      void flushDirtyShards();
    }, FLUSH_DEBOUNCE_MS);
  };

  const unsubscribeCache = queryClient.getQueryCache().subscribe(event => {
    if (disposed || isHydratingCount > 0 || !event.query) {
      return;
    }
    if (
      (event.type === 'updated' &&
        event.query.state.status === 'success' &&
        event.action.type === 'success') ||
      event.type === 'removed'
    ) {
      const rawQueryKey: unknown = event.query.queryKey;
      const safeKey = Array.isArray(rawQueryKey)
        ? (rawQueryKey as readonly unknown[])
        : [];
      const shardKey = resolveQueryShardKey(safeKey);
      if (shardKey) {
        scheduleFlush(shardKey);
      }
    }
  });

  // Two-phase non-blocking startup hydration
  void (async () => {
    try {
      const uid = options.getActiveUid();
      if (!uid || uid === 'anon') {
        options.onInitialRestoreComplete();
        return;
      }

      const db = await openShardDatabase();
      if (!db || disposed) {
        options.onInitialRestoreComplete();
        return;
      }

      const pathname = options.getPathname?.() ?? '/';
      const priorityShardKeys = resolvePriorityShardsForPathname(pathname);
      const priorityIds = priorityShardKeys.map(key => `${uid}::${key}`);

      // Phase 1: Hydrate priority shards for active route and unblock first paint
      const phase1StartMs = performance.now();
      const priorityRecords = await readShardRecordsByIds(db, priorityIds);
      let hydratedCount = 0;
      let priorityQueryCount = 0;
      isHydratingCount += 1;
      try {
        for (const record of priorityRecords) {
          if (
            hydrateShardRecordIntoClient(
              queryClient,
              record,
              options.buster,
              options.maxAgeMs,
              false,
            )
          ) {
            hydratedCount += 1;
            priorityQueryCount += record.queries.length;
          }
        }
      } finally {
        isHydratingCount -= 1;
      }
      const phase1DurationMs = performance.now() - phase1StartMs;
      recordIdbHydrationState({
        uid,
        phase: 'priority-hydrated',
        shardCountDelta: hydratedCount,
        queryCountDelta: priorityQueryCount,
        durationMs: phase1DurationMs,
        resetCounts: true,
      });
      if (isDiagnosticsSinkActive()) {
        emitDiagnosticsEvent({
          type: 'cache:shard-hydrate',
          phase: 'priority',
          uid,
          shardCount: hydratedCount,
          queryCount: priorityQueryCount,
          durationMs: Math.round(phase1DurationMs),
        });
      }
      options.onInitialRestoreComplete();

      if (disposed) {
        return;
      }

      // Phase 2: Hydrate remaining non-detail shards in idle callback without re-reading Phase 1 shards
      const prioritySet = new Set<string>(priorityIds);
      const detailPrefix = `${uid}::book-detail:`;
      const runIdleHydration = () => {
        if (disposed) {
          return;
        }
        const phase2StartMs = performance.now();
        void readShardKeysForUid(db, uid)
          .then(allKeys => {
            if (disposed) {
              return [];
            }
            const remainingIds = allKeys.filter(
              id => !prioritySet.has(id) && !id.startsWith(detailPrefix),
            );
            if (remainingIds.length === 0) {
              return [];
            }
            return readShardRecordsByIds(db, remainingIds);
          })
          .then(remainingRecords => {
            if (disposed) {
              return;
            }
            let idleShardCount = 0;
            let idleQueryCount = 0;
            isHydratingCount += 1;
            try {
              for (const record of remainingRecords) {
                if (
                  hydrateShardRecordIntoClient(
                    queryClient,
                    record,
                    options.buster,
                    options.maxAgeMs,
                    true,
                  )
                ) {
                  hydratedCount += 1;
                  idleShardCount += 1;
                  idleQueryCount += record.queries.length;
                }
              }
            } finally {
              isHydratingCount -= 1;
            }
            const phase2DurationMs = performance.now() - phase2StartMs;
            recordIdbHydrationState({
              uid,
              phase: 'fully-hydrated',
              shardCountDelta: idleShardCount,
              queryCountDelta: idleQueryCount,
              durationMs: phase2DurationMs,
            });
            if (isDiagnosticsSinkActive()) {
              emitDiagnosticsEvent({
                type: 'cache:shard-hydrate',
                phase: 'idle',
                uid,
                shardCount: idleShardCount,
                queryCount: idleQueryCount,
                durationMs: Math.round(phase2DurationMs),
              });
            }
            options.onHydratedShardCount?.(hydratedCount);
          });
      };

      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        window.requestIdleCallback(runIdleHydration);
      } else {
        setTimeout(runIdleHydration, 32);
      }
    } catch (err) {
      options.onInitialRestoreComplete();
      options.onError?.(err);
    }
  })();

  const flushImmediatelyOnHide = () => {
    if (dirtyShards.size === 0) {
      return;
    }
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    void flushDirtyShards();
  };

  const handleVisibilityChange = () => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden'
    ) {
      flushImmediatelyOnHide();
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushImmediatelyOnHide);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  return () => {
    disposed = true;
    recordPendingShardFlushCount(0);
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', flushImmediatelyOnHide);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    unsubscribeCache();
  };
}

function recordsToFlushCount(
  recordsToPut: PersistedQueryShardRecord[],
  emptyIdsToDelete: string[],
): number {
  return recordsToPut.length + emptyIdsToDelete.length;
}
