import {QueryClient} from '@tanstack/react-query';
import {describe, it, expect, vi} from 'vitest';
import {
  IDB_CACHE_BY_UID_INDEX,
  IDB_CACHE_DB_NAME,
  IDB_CACHE_STORE_NAME,
  deletePersistedLibraryShards,
  ensureShardStoreSchema,
  hydrateShardRecordIntoClient,
  readAllShardRecordsForUid,
  resolvePriorityShardsForPathname,
  resolveQueryShardKey,
  sanitizeQueryDataForPersistence,
  type PersistedQueryShardRecord,
} from './idbQueryShardPersister';
import {
  selectBookWithOverlay,
  useEntityCacheStore,
} from '../stores/entityCacheStore';

describe('idbQueryShardPersister', () => {
  it('routes tRPC and editorial query keys to isolated logical shards', () => {
    expect(resolveQueryShardKey([['diagnostics', 'getTelemetry']])).toBeNull();
    expect(
      resolveQueryShardKey([['diagnostics', 'getProviderCapacities']]),
    ).toBeNull();

    expect(resolveQueryShardKey([['users', 'getMe']])).toBe('core-shell');
    expect(
      resolveQueryShardKey([
        ['libraries', 'list'],
        {input: {scopes: ['owned', 'shared']}, type: 'query'},
      ]),
    ).toBe('core-shell');
    expect(
      resolveQueryShardKey([
        ['libraries', 'get'],
        {input: {libraryId: 'lib-42'}, type: 'query'},
      ]),
    ).toBe('library:lib-42');

    // Filtered/paginated books.list sub-queries and transient operational queries must NOT persist to IDB
    expect(
      resolveQueryShardKey([
        ['books', 'list'],
        {
          input: {
            libraryId: 'lib-42',
            filter: {author: 'P. G. Wodehouse'},
            pageSize: 25,
          },
          type: 'query',
        },
      ]),
    ).toBeNull();
    expect(
      resolveQueryShardKey([
        ['books', 'list'],
        {input: {libraryId: 'lib-42', pageToken: 'tok-1000'}, type: 'query'},
      ]),
    ).toBeNull();
    expect(
      resolveQueryShardKey([
        ['collaborators', 'list'],
        {input: {libraryId: 'lib-42'}, type: 'query'},
      ]),
    ).toBeNull();
    expect(
      resolveQueryShardKey([
        ['duplicateClusters', 'getReport'],
        {input: {libraryId: 'lib-42'}, type: 'query'},
      ]),
    ).toBeNull();
    expect(
      resolveQueryShardKey([
        ['enrichmentJobs', 'get'],
        {input: {jobId: 'job-1'}, type: 'query'},
      ]),
    ).toBeNull();
    expect(
      resolveQueryShardKey([
        ['readingStates', 'list'],
        {input: {status: 'all', view: 'WITH_REVIEWS'}, type: 'query'},
      ]),
    ).toBeNull();

    expect(
      resolveQueryShardKey([
        ['readingStates', 'list'],
        {input: {status: 'all'}, type: 'query'},
      ]),
    ).toBe('reading-room');
    expect(
      resolveQueryShardKey([
        ['books', 'list'],
        {input: {libraryId: '-', filter: {status: 'unread'}}, type: 'query'},
      ]),
    ).toBe('reading-room');

    expect(
      resolveQueryShardKey([
        ['books', 'list'],
        {input: {libraryId: 'lib-42'}, type: 'query'},
      ]),
    ).toBe('library:lib-42');

    expect(
      resolveQueryShardKey([
        ['stagedBooks', 'list'],
        {input: {libraryId: 'lib-42', status: 'all'}, type: 'query'},
      ]),
    ).toBe('staging:lib-42');

    expect(
      resolveQueryShardKey([
        ['books', 'get'],
        {input: {libraryId: 'lib-42', bookId: 'b-9'}, type: 'query'},
      ]),
    ).toBe('book-detail:lib-42:b-9');

    expect(
      resolveQueryShardKey([
        ['recommendations', 'list'],
        {input: {filter: 'all'}, type: 'query'},
      ]),
    ).toBe('editorial-daily');
    expect(
      resolveQueryShardKey([
        ['constellations', 'get'],
        {input: {libraryId: 'lib-42'}, type: 'query'},
      ]),
    ).toBe('constellation:lib-42');
    expect(
      resolveQueryShardKey([
        ['constellations', 'get'],
        {input: {}, type: 'query'},
      ]),
    ).toBe('constellation:reading');
  });

  it('computes route-aware priority shards for instant <50ms initial hydration', () => {
    expect(resolvePriorityShardsForPathname('/')).toEqual([
      'core-shell',
      'reading-room',
      'editorial-daily',
    ]);
    expect(resolvePriorityShardsForPathname('/library/lib-1')).toEqual([
      'core-shell',
      'library:lib-1',
      'editorial-daily',
    ]);
    expect(
      resolvePriorityShardsForPathname('/library/lib-1/book/book-99'),
    ).toEqual(['core-shell', 'book-detail:lib-1:book-99', 'library:lib-1']);
    expect(resolvePriorityShardsForPathname('/library/lib-1/staging')).toEqual([
      'core-shell',
      'staging:lib-1',
      'library:lib-1',
    ]);
    expect(
      resolvePriorityShardsForPathname('/library/lib-1/constellations'),
    ).toEqual(['core-shell', 'constellation:lib-1', 'library:lib-1']);
    expect(resolvePriorityShardsForPathname('/reading/constellations')).toEqual(
      ['core-shell', 'reading-room', 'constellation:reading'],
    );
  });

  it('strips float embeddings without mutating source book objects or JSON stringifying', () => {
    const sourceBook = {
      id: 'b-1',
      title: 'Piranesi',
      embedding: [0.12, -0.44, 0.88],
    };
    const payload = {
      books: [sourceBook],
      totalCount: 1,
    };

    const sanitized = sanitizeQueryDataForPersistence(payload) as {
      books: Array<Record<string, unknown>>;
      totalCount: number;
    };

    expect(sanitized.totalCount).toBe(1);
    expect(sanitized.books[0].title).toBe('Piranesi');
    expect('embedding' in sanitized.books[0]).toBe(false);
    // Original in-memory book retains its embedding for Constellation view
    expect(sourceBook.embedding).toEqual([0.12, -0.44, 0.88]);
  });

  it('creates bookish-cache-v3 with by_uid index and queries shards via IDBKeyRange.only(uid)', async () => {
    expect(IDB_CACHE_DB_NAME).toBe('bookish-cache-v3');

    const createIndexMock = vi.fn();
    const fakeStore = {
      indexNames: {contains: () => false},
      createIndex: createIndexMock,
    };
    const fakeDb = {
      objectStoreNames: {contains: () => false},
      createObjectStore: vi.fn(() => fakeStore),
    } as unknown as IDBDatabase;

    ensureShardStoreSchema(fakeDb, null);
    expect(fakeDb.createObjectStore).toHaveBeenCalledWith(
      IDB_CACHE_STORE_NAME,
      {keyPath: 'id'},
    );
    expect(createIndexMock).toHaveBeenCalledWith(
      IDB_CACHE_BY_UID_INDEX,
      'uid',
      {
        unique: false,
      },
    );

    const originalKeyRange = globalThis.IDBKeyRange;
    const onlySpy = vi.fn((val: unknown) => ({only: val}));
    Object.defineProperty(globalThis, 'IDBKeyRange', {
      value: {only: onlySpy},
      configurable: true,
    });

    try {
      const storeGetAllSpy = vi.fn();
      const indexGetAllMock = vi.fn(() => {
        const req: {
          result?: PersistedQueryShardRecord[];
          onsuccess?: () => void;
          onerror?: () => void;
        } = {};
        queueMicrotask(() => {
          req.result = [
            {
              id: 'u-target::core-shell',
              uid: 'u-target',
              shardKey: 'core-shell',
              buster: 'v3',
              updatedAtMs: Date.now(),
              queries: [],
            },
          ];
          req.onsuccess?.();
        });
        return req;
      });

      const indexedDbMock = {
        transaction: () => ({
          objectStore: () => ({
            indexNames: {
              contains: (name: string) => name === IDB_CACHE_BY_UID_INDEX,
            },
            index: () => ({getAll: indexGetAllMock}),
            getAll: storeGetAllSpy,
          }),
        }),
      } as unknown as IDBDatabase;

      const records = await readAllShardRecordsForUid(
        indexedDbMock,
        'u-target',
      );
      expect(onlySpy).toHaveBeenCalledWith('u-target');
      expect(indexGetAllMock).toHaveBeenCalledTimes(1);
      expect(storeGetAllSpy).not.toHaveBeenCalled();
      expect(records).toHaveLength(1);
      expect(records[0]?.id).toBe('u-target::core-shell');
    } finally {
      Object.defineProperty(globalThis, 'IDBKeyRange', {
        value: originalKeyRange,
        configurable: true,
      });
    }
  });

  it('mirrors cold-boot persisted library, book, and shelf shards into useEntityCacheStore without clobbering optimistic mutations', () => {
    useEntityCacheStore.getState().clearAllEntities();
    const queryClient = new QueryClient();
    const now = Date.now();

    const shard: PersistedQueryShardRecord = {
      id: 'u-1::library:lib-1',
      uid: 'u-1',
      shardKey: 'library:lib-1',
      buster: 'v3',
      updatedAtMs: now,
      queries: [
        {
          queryKey: [['libraries', 'list'], {input: {scopes: ['owned']}}],
          queryHash: 'h1',
          data: {
            libraries: [
              {
                id: 'lib-1',
                name: 'Archival Study',
                ownerId: 'u-1',
                bookCount: 1,
                createdAt: '2026-01-01T00:00:00Z',
              },
            ],
          },
          dataUpdatedAt: now,
        },
        {
          queryKey: [['books', 'list'], {input: {libraryId: 'lib-1'}}],
          queryHash: 'h2',
          data: {
            books: [
              {
                id: 'b-1',
                title: 'Piranesi',
                author: 'Susanna Clarke',
                isbn: '9781635575637',
                addedAt: '2026-01-01T00:00:00Z',
              },
            ],
          },
          dataUpdatedAt: now,
        },
        {
          queryKey: [['readingStates', 'list'], {input: {status: 'all'}}],
          queryHash: 'h3',
          data: {
            items: [
              {
                id: 'b-1',
                libraryId: 'lib-1',
                title: 'Piranesi',
                author: 'Susanna Clarke',
                isbn: '9781635575637',
                readingStatus: 'reading',
                userRating: 5,
              },
            ],
          },
          dataUpdatedAt: now,
        },
      ],
    };

    const ok = hydrateShardRecordIntoClient(
      queryClient,
      shard,
      'v3',
      60_000,
      false,
    );
    expect(ok).toBe(true);
    expect(useEntityCacheStore.getState().librariesById['lib-1']?.name).toBe(
      'Archival Study',
    );
    const hydratedBook = selectBookWithOverlay(
      useEntityCacheStore.getState(),
      'lib-1',
      'b-1',
    );
    expect(hydratedBook?.title).toBe('Piranesi');
    expect(hydratedBook?.readingStatus).toBe('reading');
    expect(hydratedBook?.userRating).toBe(5);

    // Hydrating book.get after lightweight book.list merges heavy /bookDetails fields cleanly
    const detailShard: PersistedQueryShardRecord = {
      id: 'u-1::book-detail:lib-1:b-1',
      uid: 'u-1',
      shardKey: 'book-detail:lib-1:b-1',
      buster: 'v3',
      updatedAtMs: now,
      queries: [
        {
          queryKey: [
            ['books', 'get'],
            {input: {libraryId: 'lib-1', bookId: 'b-1'}},
          ],
          queryHash: 'h4',
          data: {
            id: 'b-1',
            title: 'Piranesi',
            author: 'Susanna Clarke',
            synopsis: 'House of infinite halls',
            authorBio: 'British novelist',
            addedAt: '2026-01-01T00:00:00Z',
          },
          dataUpdatedAt: now,
        },
      ],
    };
    expect(
      hydrateShardRecordIntoClient(
        queryClient,
        detailShard,
        'v3',
        60_000,
        false,
      ),
    ).toBe(true);
    expect(
      selectBookWithOverlay(useEntityCacheStore.getState(), 'lib-1', 'b-1')
        ?.synopsis,
    ).toBe('House of infinite halls');

    // Hydrating stagedBooks.list shard synchronizes pendingStagedCount into entityCacheStore
    const stagingShard: PersistedQueryShardRecord = {
      id: 'u-1::staging:lib-1',
      uid: 'u-1',
      shardKey: 'staging:lib-1',
      buster: 'v3',
      updatedAtMs: now,
      queries: [
        {
          queryKey: [
            ['stagedBooks', 'list'],
            {input: {libraryId: 'lib-1', status: 'all'}},
          ],
          queryHash: 'h5',
          data: {
            stagedBooks: [{id: 's-1', status: 'pending'}],
            pendingStagedCount: 3,
          },
          dataUpdatedAt: now,
        },
      ],
    };
    expect(
      hydrateShardRecordIntoClient(
        queryClient,
        stagingShard,
        'v3',
        60_000,
        false,
      ),
    ).toBe(true);
    expect(
      useEntityCacheStore.getState().librariesById['lib-1']?.pendingStagedCount,
    ).toBe(3);

    // Hydrating a full book.list shard AFTER book-detail indexed 1 book into booksByKey
    // keeps bookIdsByLibrary clean until canonical book.list arrives and preserves heavy details
    useEntityCacheStore.getState().clearAllEntities();
    hydrateShardRecordIntoClient(queryClient, detailShard, 'v3', 60_000, false);
    expect(
      useEntityCacheStore.getState().bookIdsByLibrary['lib-1'],
    ).toBeUndefined();
    expect(
      selectBookWithOverlay(useEntityCacheStore.getState(), 'lib-1', 'b-1')
        ?.synopsis,
    ).toBe('House of infinite halls');
    const bigListShard: PersistedQueryShardRecord = {
      id: 'u-1::library:lib-1',
      uid: 'u-1',
      shardKey: 'library:lib-1',
      buster: 'v3',
      updatedAtMs: now,
      queries: [
        {
          queryKey: [['books', 'list'], {input: {libraryId: 'lib-1'}}],
          queryHash: 'h6',
          data: {
            books: [
              {
                id: 'b-1',
                title: 'Piranesi',
                author: 'Susanna Clarke',
                addedAt: '2026-01-01T00:00:00Z',
              },
              {
                id: 'b-2',
                title: 'Jonathan Strange',
                author: 'Susanna Clarke',
                addedAt: '2026-01-02T00:00:00Z',
              },
            ],
          },
          dataUpdatedAt: now,
        },
      ],
    };
    hydrateShardRecordIntoClient(
      queryClient,
      bigListShard,
      'v3',
      60_000,
      false,
    );
    expect(useEntityCacheStore.getState().bookIdsByLibrary['lib-1']).toEqual([
      'b-1',
      'b-2',
    ]);
    // Heavy synopsis from book-detail must survive subsequent lightweight book.list hydration
    expect(
      selectBookWithOverlay(useEntityCacheStore.getState(), 'lib-1', 'b-1')
        ?.synopsis,
    ).toBe('House of infinite halls');
  });

  it('deletes library, staging, constellation, and book-detail shards for a purged library via deletePersistedLibraryShards', async () => {
    const originalIndexedDb = globalThis.indexedDB;
    const deletedKeys: string[] = [];
    const storedKeys = [
      'u-1::core-shell',
      'u-1::library:lib-purge',
      'u-1::staging:lib-purge',
      'u-1::constellation:lib-purge',
      'u-1::book-detail:lib-purge:b-1',
      'u-1::book-detail:lib-purge:b-2',
      'u-1::library:lib-keep',
      'u-1::book-detail:lib-keep:b-9',
    ];

    const fakeDb = {
      transaction: (_storeName: string, mode: string) => {
        const tx: {
          objectStore: () => unknown;
          oncomplete?: () => void;
          onerror?: () => void;
          onabort?: () => void;
        } = {
          objectStore: () => ({
            indexNames: {contains: () => false},
            getAllKeys: () => {
              const req: {result?: string[]; onsuccess?: () => void} = {};
              queueMicrotask(() => {
                req.result = storedKeys;
                req.onsuccess?.();
              });
              return req;
            },
            delete: (id: string) => {
              deletedKeys.push(id);
            },
            put: vi.fn(),
          }),
        };
        if (mode === 'readwrite') {
          queueMicrotask(() => {
            tx.oncomplete?.();
          });
        }
        return tx;
      },
    } as unknown as IDBDatabase;

    Object.defineProperty(globalThis, 'indexedDB', {
      value: {
        open: () => {
          const req: {result?: IDBDatabase; onsuccess?: () => void} = {
            result: fakeDb,
          };
          queueMicrotask(() => {
            req.onsuccess?.();
          });
          return req;
        },
      },
      configurable: true,
    });

    try {
      await deletePersistedLibraryShards('u-1', 'lib-purge');
      expect(deletedKeys).toEqual(
        expect.arrayContaining([
          'u-1::library:lib-purge',
          'u-1::staging:lib-purge',
          'u-1::constellation:lib-purge',
          'u-1::book-detail:lib-purge:b-1',
          'u-1::book-detail:lib-purge:b-2',
        ]),
      );
      expect(deletedKeys).not.toContain('u-1::core-shell');
      expect(deletedKeys).not.toContain('u-1::library:lib-keep');
      expect(deletedKeys).not.toContain('u-1::book-detail:lib-keep:b-9');
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: originalIndexedDb,
        configurable: true,
      });
    }
  });
});
