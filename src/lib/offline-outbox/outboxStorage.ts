import type {OfflineOutboxEntry} from './intents';
import {decodeOutboxEntry, encodeOutboxEntry} from './outboxCodec';

export const OFFLINE_OUTBOX_DB_NAME = 'bookish-offline-outbox-v1';
export const OFFLINE_OUTBOX_STORE_NAME = 'records';
export const OFFLINE_OUTBOX_BY_UID_INDEX = 'by_uid';
export const OFFLINE_OUTBOX_BY_DEDUPE_INDEX = 'by_dedupe_key';
const OFFLINE_OUTBOX_DB_VERSION = 1;

/**
 * Storage-agnostic persistence port for the Offline Mutation Outbox.
 * Implementations can swap between IndexedDB, SQLite, or in-memory backends
 * without changing domain intent coalescing or replay logic.
 */
export interface OfflineOutboxStorage {
  listByUid(uid: string): Promise<OfflineOutboxEntry[]>;
  getByDedupeKey(dedupeKey: string): Promise<OfflineOutboxEntry | null>;
  put(entry: OfflineOutboxEntry): Promise<void>;
  delete(id: string): Promise<void>;
  deleteByLibraryId(uid: string, libraryId: string): Promise<number>;
  clearByUid(uid?: string): Promise<void>;
}

function sortEntriesChronologically(
  entries: OfflineOutboxEntry[],
): OfflineOutboxEntry[] {
  return entries.sort((a, b) => {
    const timeDiff = a.createdAt.localeCompare(b.createdAt);
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return a.id.localeCompare(b.id);
  });
}

/**
 * Deterministic in-memory storage adapter for unit tests and SSR/non-IDB environments.
 */
export class InMemoryOutboxStorage implements OfflineOutboxStorage {
  private readonly recordsById = new Map<string, OfflineOutboxEntry>();

  async listByUid(uid: string): Promise<OfflineOutboxEntry[]> {
    if (!uid) {
      return [];
    }
    const matching: OfflineOutboxEntry[] = [];
    for (const raw of this.recordsById.values()) {
      if (raw.uid !== uid) {
        continue;
      }
      const decoded = decodeOutboxEntry(raw);
      if (decoded) {
        matching.push(decoded);
      }
    }
    return Promise.resolve(sortEntriesChronologically(matching));
  }

  async getByDedupeKey(dedupeKey: string): Promise<OfflineOutboxEntry | null> {
    if (!dedupeKey) {
      return null;
    }
    for (const raw of this.recordsById.values()) {
      if (raw.dedupeKey === dedupeKey) {
        return Promise.resolve(decodeOutboxEntry(raw));
      }
    }
    return Promise.resolve(null);
  }

  async put(entry: OfflineOutboxEntry): Promise<void> {
    const encoded = encodeOutboxEntry(entry);
    for (const [existingId, existing] of this.recordsById.entries()) {
      if (
        existing.dedupeKey === encoded.dedupeKey &&
        existingId !== encoded.id
      ) {
        this.recordsById.delete(existingId);
      }
    }
    this.recordsById.set(encoded.id, encoded);
    return Promise.resolve();
  }

  async delete(id: string): Promise<void> {
    this.recordsById.delete(id);
    return Promise.resolve();
  }

  async deleteByLibraryId(uid: string, libraryId: string): Promise<number> {
    let removed = 0;
    for (const [id, entry] of this.recordsById.entries()) {
      if (entry.uid === uid && entry.intent.libraryId === libraryId) {
        this.recordsById.delete(id);
        removed += 1;
      }
    }
    return Promise.resolve(removed);
  }

  async clearByUid(uid?: string): Promise<void> {
    if (!uid) {
      this.recordsById.clear();
      return Promise.resolve();
    }
    for (const [id, entry] of this.recordsById.entries()) {
      if (entry.uid === uid) {
        this.recordsById.delete(id);
      }
    }
    return Promise.resolve();
  }
}

export function ensureOutboxStoreSchema(
  db: IDBDatabase,
  upgradeTx: IDBTransaction | null,
): void {
  let store: IDBObjectStore | null = null;
  if (!db.objectStoreNames.contains(OFFLINE_OUTBOX_STORE_NAME)) {
    store = db.createObjectStore(OFFLINE_OUTBOX_STORE_NAME, {keyPath: 'id'});
  } else if (upgradeTx) {
    store = upgradeTx.objectStore(OFFLINE_OUTBOX_STORE_NAME);
  }
  if (store) {
    if (!store.indexNames.contains(OFFLINE_OUTBOX_BY_UID_INDEX)) {
      store.createIndex(OFFLINE_OUTBOX_BY_UID_INDEX, 'uid', {unique: false});
    }
    if (!store.indexNames.contains(OFFLINE_OUTBOX_BY_DEDUPE_INDEX)) {
      store.createIndex(OFFLINE_OUTBOX_BY_DEDUPE_INDEX, 'dedupeKey', {
        unique: false,
      });
    }
  }
}

/**
 * Browser IndexedDB adapter storing domain outbox entries in a dedicated
 * `bookish-offline-outbox-v1` database, completely decoupled from `bookish-cache-v3`.
 */
export class IndexedDbOutboxStorage implements OfflineOutboxStorage {
  private readonly dbName: string;
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  constructor(dbName: string = OFFLINE_OUTBOX_DB_NAME) {
    this.dbName = dbName;
  }

  private openDatabase(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined' || !indexedDB) {
      return Promise.resolve(null);
    }
    if (this.dbPromise) {
      return this.dbPromise;
    }
    this.dbPromise = new Promise<IDBDatabase | null>(resolve => {
      try {
        const req = indexedDB.open(this.dbName, OFFLINE_OUTBOX_DB_VERSION);
        req.onupgradeneeded = () => {
          ensureOutboxStoreSchema(req.result, req.transaction);
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            db.close();
            this.dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          this.dbPromise = null;
          resolve(null);
        };
        req.onblocked = () => {
          this.dbPromise = null;
          resolve(null);
        };
      } catch {
        this.dbPromise = null;
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  async listByUid(uid: string): Promise<OfflineOutboxEntry[]> {
    if (!uid || uid === 'anon') {
      return [];
    }
    const db = await this.openDatabase();
    if (!db) {
      return [];
    }
    const rawRecords = await new Promise<unknown[]>(resolve => {
      try {
        const tx = db.transaction(OFFLINE_OUTBOX_STORE_NAME, 'readonly');
        const store = tx.objectStore(OFFLINE_OUTBOX_STORE_NAME);
        if (
          store.indexNames.contains(OFFLINE_OUTBOX_BY_UID_INDEX) &&
          typeof IDBKeyRange !== 'undefined' &&
          typeof IDBKeyRange.only === 'function'
        ) {
          const req = store
            .index(OFFLINE_OUTBOX_BY_UID_INDEX)
            .getAll(IDBKeyRange.only(uid));
          req.onsuccess = () =>
            resolve(Array.isArray(req.result) ? req.result : []);
          req.onerror = () => resolve([]);
          return;
        }
        const req = store.getAll();
        req.onsuccess = () => {
          const all = Array.isArray(req.result) ? req.result : [];
          resolve(
            all.filter(
              item =>
                item &&
                typeof item === 'object' &&
                (item as {uid?: unknown}).uid === uid,
            ),
          );
        };
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });

    const valid: OfflineOutboxEntry[] = [];
    const malformedIds: string[] = [];
    for (const raw of rawRecords) {
      const decoded = decodeOutboxEntry(raw);
      if (decoded && decoded.uid === uid) {
        valid.push(decoded);
      } else if (
        raw &&
        typeof raw === 'object' &&
        typeof (raw as {id?: unknown}).id === 'string'
      ) {
        malformedIds.push((raw as {id: string}).id);
      }
    }

    if (malformedIds.length > 0) {
      await Promise.all(malformedIds.map(id => this.delete(id)));
    }

    return sortEntriesChronologically(valid);
  }

  async getByDedupeKey(dedupeKey: string): Promise<OfflineOutboxEntry | null> {
    if (!dedupeKey) {
      return null;
    }
    const db = await this.openDatabase();
    if (!db) {
      return null;
    }
    const rawMatches = await new Promise<unknown[]>(resolve => {
      try {
        const tx = db.transaction(OFFLINE_OUTBOX_STORE_NAME, 'readonly');
        const store = tx.objectStore(OFFLINE_OUTBOX_STORE_NAME);
        if (
          store.indexNames.contains(OFFLINE_OUTBOX_BY_DEDUPE_INDEX) &&
          typeof IDBKeyRange !== 'undefined' &&
          typeof IDBKeyRange.only === 'function'
        ) {
          const req = store
            .index(OFFLINE_OUTBOX_BY_DEDUPE_INDEX)
            .getAll(IDBKeyRange.only(dedupeKey));
          req.onsuccess = () =>
            resolve(Array.isArray(req.result) ? req.result : []);
          req.onerror = () => resolve([]);
          return;
        }
        const req = store.getAll();
        req.onsuccess = () => {
          const all = Array.isArray(req.result) ? req.result : [];
          resolve(
            all.filter(
              item =>
                item &&
                typeof item === 'object' &&
                (item as {dedupeKey?: unknown}).dedupeKey === dedupeKey,
            ),
          );
        };
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });

    for (const raw of rawMatches) {
      const decoded = decodeOutboxEntry(raw);
      if (decoded) {
        return decoded;
      }
    }
    return null;
  }

  async put(entry: OfflineOutboxEntry): Promise<void> {
    const encoded = encodeOutboxEntry(entry);
    const db = await this.openDatabase();
    if (!db) {
      return;
    }
    await new Promise<void>(resolve => {
      try {
        const tx = db.transaction(OFFLINE_OUTBOX_STORE_NAME, 'readwrite');
        const store = tx.objectStore(OFFLINE_OUTBOX_STORE_NAME);

        const commitPut = () => {
          store.put(encoded);
        };

        if (
          store.indexNames.contains(OFFLINE_OUTBOX_BY_DEDUPE_INDEX) &&
          typeof IDBKeyRange !== 'undefined' &&
          typeof IDBKeyRange.only === 'function'
        ) {
          const existingReq = store
            .index(OFFLINE_OUTBOX_BY_DEDUPE_INDEX)
            .getAllKeys(IDBKeyRange.only(encoded.dedupeKey));
          existingReq.onsuccess = () => {
            const keys = Array.isArray(existingReq.result)
              ? existingReq.result
              : [];
            for (const key of keys) {
              if (key !== encoded.id) {
                store.delete(key);
              }
            }
            commitPut();
          };
          existingReq.onerror = () => {
            commitPut();
          };
        } else {
          commitPut();
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async delete(id: string): Promise<void> {
    if (!id) {
      return;
    }
    const db = await this.openDatabase();
    if (!db) {
      return;
    }
    await new Promise<void>(resolve => {
      try {
        const tx = db.transaction(OFFLINE_OUTBOX_STORE_NAME, 'readwrite');
        const store = tx.objectStore(OFFLINE_OUTBOX_STORE_NAME);
        store.delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async deleteByLibraryId(uid: string, libraryId: string): Promise<number> {
    if (!uid || !libraryId) {
      return 0;
    }
    const entries = await this.listByUid(uid);
    const matching = entries.filter(e => e.intent.libraryId === libraryId);
    if (matching.length === 0) {
      return 0;
    }
    const db = await this.openDatabase();
    if (!db) {
      return 0;
    }
    await new Promise<void>(resolve => {
      try {
        const tx = db.transaction(OFFLINE_OUTBOX_STORE_NAME, 'readwrite');
        const store = tx.objectStore(OFFLINE_OUTBOX_STORE_NAME);
        for (const item of matching) {
          store.delete(item.id);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
    return matching.length;
  }

  async clearByUid(uid?: string): Promise<void> {
    const db = await this.openDatabase();
    if (!db) {
      return;
    }
    await new Promise<void>(resolve => {
      try {
        const tx = db.transaction(OFFLINE_OUTBOX_STORE_NAME, 'readwrite');
        const store = tx.objectStore(OFFLINE_OUTBOX_STORE_NAME);
        if (!uid) {
          store.clear();
        } else if (
          store.indexNames.contains(OFFLINE_OUTBOX_BY_UID_INDEX) &&
          typeof IDBKeyRange !== 'undefined' &&
          typeof IDBKeyRange.only === 'function'
        ) {
          const req = store
            .index(OFFLINE_OUTBOX_BY_UID_INDEX)
            .getAllKeys(IDBKeyRange.only(uid));
          req.onsuccess = () => {
            const keys = Array.isArray(req.result) ? req.result : [];
            for (const key of keys) {
              store.delete(key);
            }
          };
        } else {
          const req = store.getAll();
          req.onsuccess = () => {
            const all = Array.isArray(req.result) ? req.result : [];
            for (const raw of all) {
              if (
                raw &&
                typeof raw === 'object' &&
                (raw as {uid?: unknown}).uid === uid &&
                typeof (raw as {id?: unknown}).id === 'string'
              ) {
                store.delete((raw as {id: string}).id);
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
}

export function createDefaultOutboxStorage(): OfflineOutboxStorage {
  if (typeof indexedDB !== 'undefined' && indexedDB) {
    return new IndexedDbOutboxStorage();
  }
  return new InMemoryOutboxStorage();
}
