import {describe, it, expect, vi, beforeEach} from 'vitest';
import {act, renderHook, waitFor} from '@testing-library/react';
import React from 'react';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {useLibraryData} from './useLibraryData';
import {encodeBooksSyncToken} from '../lib/aipTokens';
import {
  selectBookWithOverlay,
  useEntityCacheStore,
} from '../stores/entityCacheStore';

// Mock authStore
vi.mock('../stores/authStore', () => ({
  useAuth: () => ({
    user: {uid: 'user123', email: 'user@example.com'},
  }),
}));

// Mock sonner
vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

const mockTrpcLibraryQuery = vi.fn();
const mockTrpcBooksQuery = vi.fn();

const mockSetBookListData = vi.fn();
const mockSetLibraryGetData = vi.fn();

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      books: {
        list: {
          getData: vi.fn(),
          setData: mockSetBookListData,
        },
      },
      libraries: {
        get: {
          getData: vi.fn(),
          setData: mockSetLibraryGetData,
        },
        list: {
          getData: vi.fn(),
        },
      },
    }),
    libraries: {
      get: {
        useQuery: (...args: unknown[]): unknown =>
          mockTrpcLibraryQuery(...args),
      },
    },
    books: {
      list: {
        useQuery: (...args: unknown[]): unknown => mockTrpcBooksQuery(...args),
      },
    },
  },
  trpcVanilla: {
    books: {
      list: {
        query: vi.fn(),
      },
      sync: {
        query: vi.fn(),
      },
    },
    libraries: {
      get: {
        query: vi.fn(),
      },
    },
  },
}));

describe('Declarative TanStack React Query (useLibraryData)', () => {
  let queryClient: QueryClient;
  const navigate = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    useEntityCacheStore.getState().clearAllEntities();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          gcTime: 1000 * 60 * 60,
          staleTime: 1000 * 60 * 5,
        },
      },
    });

    mockTrpcLibraryQuery.mockReturnValue({
      data: {
        id: 'lib-1',
        name: 'Test Library',
        ownerId: 'user123',
        callerRole: 'owner',
      },
      isLoading: false,
      isFetching: false,
      isStale: false,
      isError: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    mockTrpcBooksQuery.mockReturnValue({
      data: {
        books: [
          {
            id: 'book-1',
            title: 'Dune',
            author: 'Frank Herbert',
            primaryGenre: 'Science Fiction',
          },
        ],
      },
      isLoading: false,
      isFetching: false,
      isStale: false,
      isError: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });
  });

  const createWrapper = () => {
    return ({children}: {children: React.ReactNode}) =>
      React.createElement(QueryClientProvider, {client: queryClient}, children);
  };

  describe('Warm Entity Store Hydration', () => {
    it('serves warm books from useEntityCacheStore immediately while booksQuery is still loading', () => {
      useEntityCacheStore.getState().upsertLibrary({
        id: 'lib-warm-paint',
        name: 'Warm Study',
        ownerId: 'user123',
        ownerName: 'Reader',
        createdAt: '2026-01-01T00:00:00.000Z',
        bookCount: 1,
      });
      useEntityCacheStore.getState().hydrateLibraryBooks('lib-warm-paint', [
        {
          id: 'b-warm-1',
          libraryId: 'lib-warm-paint',
          title: 'Piranesi',
          author: 'Susanna Clarke',
          format: 'physical',
          addedAt: '2026-01-01T00:00:00.000Z',
        },
      ]);

      mockTrpcLibraryQuery.mockReturnValue({
        data: undefined,
        isLoading: true,
        isFetching: true,
        isStale: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });
      mockTrpcBooksQuery.mockReturnValue({
        data: undefined,
        isLoading: true,
        isFetching: true,
        isStale: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });

      const {result} = renderHook(
        () => useLibraryData('lib-warm-paint', 'user123', navigate),
        {wrapper: createWrapper()},
      );

      expect(result.current.library?.name).toBe('Warm Study');
      expect(result.current.books).toHaveLength(1);
      expect(result.current.books[0]?.title).toBe('Piranesi');
    });
  });

  describe('Declarative Data Loading', () => {
    it('returns normalized library and book data directly from declarative queries', async () => {
      const {result} = renderHook(
        () => useLibraryData('lib-1', 'user123', navigate),
        {wrapper: createWrapper()},
      );

      await waitFor(() => {
        expect(result.current.library).toEqual({
          id: 'lib-1',
          name: 'Test Library',
          ownerId: 'user123',
          callerRole: 'owner',
        });
        expect(result.current.books).toHaveLength(1);
        expect(result.current.books[0].title).toBe('Dune');
        expect(result.current.isLoading).toBe(false);
        expect(result.current.isBooksLoading).toBe(false);
        expect(result.current.isCachedFirstPaint).toBe(true);
      });
    });

    it('handles raw array books format as well as {books: []} wrapper', async () => {
      mockTrpcBooksQuery.mockReturnValue({
        data: [
          {
            id: 'book-2',
            title: 'Hyperion',
            author: 'Dan Simmons',
          },
        ],
        isLoading: false,
        isFetching: false,
        isStale: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });

      const {result} = renderHook(
        () => useLibraryData('lib-1', 'user123', navigate),
        {wrapper: createWrapper()},
      );

      await waitFor(() => {
        expect(result.current.books).toHaveLength(1);
        expect(result.current.books[0].title).toBe('Hyperion');
      });
    });

    it('accurately represents loading and syncing states', () => {
      mockTrpcLibraryQuery.mockReturnValue({
        data: undefined,
        isLoading: true,
        isFetching: true,
        isStale: true,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });

      mockTrpcBooksQuery.mockReturnValue({
        data: undefined,
        isLoading: true,
        isFetching: true,
        isStale: true,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });

      const {result} = renderHook(
        () => useLibraryData('lib-1', 'user123', navigate),
        {wrapper: createWrapper()},
      );

      expect(result.current.isLoading).toBe(true);
      expect(result.current.isBooksLoading).toBe(true);
      expect(result.current.isSyncing).toBe(false);
      expect(result.current.library).toBeNull();
      expect(result.current.books).toEqual([]);
    });

    it('navigates away when library query encounters an error', async () => {
      mockTrpcLibraryQuery.mockReturnValue({
        data: undefined,
        isLoading: false,
        isFetching: false,
        isStale: false,
        isError: true,
        error: new Error('Unauthorized'),
        refetch: vi.fn(),
      });

      renderHook(() => useLibraryData('lib-err', 'user123', navigate), {
        wrapper: createWrapper(),
      });

      await waitFor(() => {
        expect(navigate).toHaveBeenCalledWith('/');
      });
    });

    it('provides a unified refetch function', async () => {
      const mockLibRefetch = vi.fn().mockResolvedValue({});
      const mockBooksRefetch = vi.fn().mockResolvedValue({});

      mockTrpcLibraryQuery.mockReturnValue({
        data: {id: 'lib-1', name: 'Test'},
        isLoading: false,
        isFetching: false,
        isStale: false,
        isError: false,
        error: null,
        refetch: mockLibRefetch,
      });

      mockTrpcBooksQuery.mockReturnValue({
        data: {books: []},
        isLoading: false,
        isFetching: false,
        isStale: false,
        isError: false,
        error: null,
        refetch: mockBooksRefetch,
      });

      const {result} = renderHook(
        () => useLibraryData('lib-1', 'user123', navigate),
        {wrapper: createWrapper()},
      );

      await act(async () => {
        await result.current.refetch();
      });

      expect(mockLibRefetch).toHaveBeenCalled();
      expect(mockBooksRefetch).toHaveBeenCalled();
    });

    it('automatically drains remaining nextPageToken pages and reconciles library.bookCount', async () => {
      const {trpcVanilla} = await import('../lib/trpc');
      const mockVanillaList = vi.mocked(trpcVanilla.books.list.query);

      mockTrpcLibraryQuery.mockReturnValue({
        data: {
          id: 'lib-defcol',
          name: 'Defcol',
          ownerId: 'user123',
          callerRole: 'owner',
          bookCount: 1000,
        },
        isLoading: false,
        isFetching: false,
        isStale: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });

      mockTrpcBooksQuery.mockReturnValue({
        data: {
          books: [
            {id: 'book-1', title: 'Book 1', author: 'Author 1'},
            {id: 'book-2', title: 'Book 2', author: 'Author 2'},
          ],
          nextPageToken: 'token-book-2',
          totalCount: 3,
        },
        isLoading: false,
        isFetching: false,
        isStale: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });

      mockVanillaList.mockResolvedValueOnce({
        books: [{id: 'book-3', title: 'Book 3', author: 'Author 3'}],
        nextPageToken: undefined,
      } as unknown as Awaited<ReturnType<typeof trpcVanilla.books.list.query>>);

      const {result} = renderHook(
        () => useLibraryData('lib-defcol', 'user123', navigate),
        {wrapper: createWrapper()},
      );

      await waitFor(() => {
        expect(result.current.books).toHaveLength(3);
        expect(result.current.isPaginating).toBe(false);
        expect(result.current.library?.bookCount).toBe(3);
      });

      expect(mockVanillaList).toHaveBeenCalledWith({
        libraryId: 'lib-defcol',
        pageToken: 'token-book-2',
        pageSize: 1000,
      });
    });

    it('deduplicates concurrent background cursor drains across multiple mounted hooks', async () => {
      const {trpcVanilla} = await import('../lib/trpc');
      const mockVanillaList = vi.mocked(trpcVanilla.books.list.query);

      mockTrpcLibraryQuery.mockReturnValue({
        data: {
          id: 'lib-shared-drain',
          name: 'Shared Drain Library',
          ownerId: 'user123',
          callerRole: 'owner',
          bookCount: 1000,
        },
        isLoading: false,
        isFetching: false,
        isStale: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });

      mockTrpcBooksQuery.mockReturnValue({
        data: {
          books: [
            {id: 'book-1', title: 'Book 1', author: 'Author 1'},
            {id: 'book-2', title: 'Book 2', author: 'Author 2'},
          ],
          nextPageToken: 'token-page-2',
          totalCount: 3,
        },
        isLoading: false,
        isFetching: false,
        isStale: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });

      mockVanillaList.mockResolvedValue({
        books: [{id: 'book-3', title: 'Book 3', author: 'Author 3'}],
        nextPageToken: undefined,
        totalCount: 3,
      } as unknown as Awaited<ReturnType<typeof trpcVanilla.books.list.query>>);

      const wrapper = createWrapper();
      const hookA = renderHook(
        () => useLibraryData('lib-shared-drain', 'user123', navigate),
        {wrapper},
      );
      const hookB = renderHook(
        () => useLibraryData('lib-shared-drain', 'user123', navigate),
        {wrapper},
      );

      await waitFor(() => {
        expect(hookA.result.current.books).toHaveLength(3);
        expect(hookB.result.current.books).toHaveLength(3);
        expect(hookA.result.current.isPaginating).toBe(false);
        expect(hookB.result.current.isPaginating).toBe(false);
      });

      expect(mockVanillaList).toHaveBeenCalledTimes(1);
    });

    it('reconciles warm cached libraries via incremental books.sync deltas', async () => {
      const {resetWarmSyncStateForTests} = await import('./useLibraryData');
      resetWarmSyncStateForTests();
      const {trpcVanilla} = await import('../lib/trpc');
      const mockSyncChanges = vi.mocked(trpcVanilla.books.sync.query);

      const initialBookList = {
        books: [
          {
            id: 'book-1',
            title: 'Dune',
            author: 'Frank Herbert',
            isbn: '9780441172719',
            updatedAt: '2026-11-15T10:00:00.000Z',
            readingStatus: 'unset',
          },
          {
            id: 'book-deleted',
            title: 'Old Volume',
            author: 'Anon',
            updatedAt: '2026-11-14T10:00:00.000Z',
          },
        ],
        totalCount: 2,
      };

      mockTrpcBooksQuery.mockReturnValue({
        data: initialBookList,
        isLoading: false,
        isFetching: false,
        isStale: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });

      mockSyncChanges.mockResolvedValueOnce({
        upsertedBooks: [
          {
            id: 'book-new',
            title: 'Children of Dune',
            author: 'Frank Herbert',
            updatedAt: '2026-11-15T11:00:00.000Z',
          },
        ],
        deletedBookIds: ['book-deleted'],
        readingStates: {
          'book:lib-warm:book-1': {
            status: 'reading',
            rating: 5,
          },
        },
        syncCursorMs: Date.parse('2026-11-15T11:00:00.000Z'),
        nextSyncToken: encodeBooksSyncToken({
          sinceMs: Date.parse('2026-11-15T11:00:00.000Z'),
        }),
        totalCount: 2,
      } as unknown as Awaited<ReturnType<typeof trpcVanilla.books.sync.query>>);

      renderHook(() => useLibraryData('lib-warm', 'user123', navigate), {
        wrapper: createWrapper(),
      });

      await waitFor(() => {
        expect(mockSyncChanges).toHaveBeenCalledWith({
          libraryId: 'lib-warm',
          syncToken: encodeBooksSyncToken({
            sinceMs: Date.parse('2026-11-15T10:00:00.000Z'),
          }),
          knownCount: 2,
        });
        expect(mockSetBookListData).toHaveBeenCalled();
      });

      const updater = mockSetBookListData.mock.calls[0]?.[1] as (
        old: typeof initialBookList,
      ) => typeof initialBookList;
      const reconciled = updater(initialBookList);
      expect(reconciled.books.map(b => b.id)).toEqual(['book-new', 'book-1']);
      expect(reconciled.books[1]).toMatchObject({
        id: 'book-1',
        readingStatus: 'reading',
        userRating: 5,
      });
      expect(
        selectBookWithOverlay(
          useEntityCacheStore.getState(),
          'lib-warm',
          'book-new',
        )?.title,
      ).toBe('Children of Dune');
      expect(
        selectBookWithOverlay(
          useEntityCacheStore.getState(),
          'lib-warm',
          'book-deleted',
        ),
      ).toBeUndefined();
    });

    it('reconciles background scheduleHeroRefresh updates via libraries.get delta sync when libraryHeroUpdatedAt advances', async () => {
      const {resetWarmSyncStateForTests} = await import('./useLibraryData');
      resetWarmSyncStateForTests();
      const {trpcVanilla} = await import('../lib/trpc');
      const mockSyncChanges = vi.mocked(trpcVanilla.books.sync.query);
      const mockLibraryGet = vi.mocked(trpcVanilla.libraries.get.query);

      useEntityCacheStore.getState().upsertLibrary({
        id: 'lib-hero-sync',
        name: 'Hero Shelf',
        ownerId: 'user123',
        ownerName: 'Reader',
        bookCount: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        heroConfig: {
          style: 'spotlight',
          seed: 1,
          source: 'bundled',
          bundledIndex: 0,
          featured: [],
          renderedAt: '2026-11-15T09:00:00.000Z',
        },
      });

      mockTrpcBooksQuery.mockReturnValue({
        data: {
          books: [
            {
              id: 'book-1',
              title: 'Dune',
              author: 'Frank Herbert',
              updatedAt: '2026-11-15T10:00:00.000Z',
            },
          ],
          totalCount: 1,
        },
        isLoading: false,
        isFetching: false,
        isStale: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
      });

      mockSyncChanges.mockResolvedValueOnce({
        upsertedBooks: [],
        deletedBookIds: [],
        readingStates: {},
        syncCursorMs: Date.parse('2026-11-15T11:00:00.000Z'),
        nextSyncToken: encodeBooksSyncToken({
          sinceMs: Date.parse('2026-11-15T11:00:00.000Z'),
        }),
        totalCount: 1,
        libraryHeroUpdatedAt: '2026-11-15T11:00:00.000Z',
      });

      mockLibraryGet.mockResolvedValueOnce({
        id: 'lib-hero-sync',
        name: 'Hero Shelf',
        ownerId: 'user123',
        ownerName: 'Reader',
        bookCount: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        heroConfig: {
          style: 'spotlight',
          seed: 2,
          source: 'rendered',
          renderId: 'r_synced',
          renditions: {
            panorama: 'https://storage.example.com/dune-panorama.webp',
            standard: 'https://storage.example.com/dune-standard.webp',
            compact: 'https://storage.example.com/dune-compact.webp',
          },
          featured: [
            {
              bookId: 'book-1',
              title: 'Dune',
              author: 'Frank Herbert',
              coverUrl: 'https://example.com/dune.jpg',
            },
          ],
          renderedAt: '2026-11-15T11:00:00.000Z',
        },
      } as unknown as Awaited<
        ReturnType<typeof trpcVanilla.libraries.get.query>
      >);

      renderHook(() => useLibraryData('lib-hero-sync', 'user123', navigate), {
        wrapper: createWrapper(),
      });

      await waitFor(() => {
        expect(mockLibraryGet).toHaveBeenCalledWith({
          libraryId: 'lib-hero-sync',
        });
      });

      expect(
        useEntityCacheStore.getState().librariesById['lib-hero-sync']
          ?.heroConfig?.renderedAt,
      ).toBe('2026-11-15T11:00:00.000Z');
      expect(
        useEntityCacheStore.getState().librariesById['lib-hero-sync']
          ?.heroConfig?.featured[0]?.bookId,
      ).toBe('book-1');
    });
  });
});
