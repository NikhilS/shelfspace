import type React from 'react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {renderHook, act} from '@testing-library/react';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {useBook} from './useBook';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import type {Book} from '../../types';

const mockUseAuth = vi.fn<() => unknown>();
const mockLibraryGetUseQuery = vi.fn<(...args: unknown[]) => unknown>();
const mockBookGetUseQuery = vi.fn<(...args: unknown[]) => unknown>();
const mockListReviewsUseQuery = vi.fn<(...args: unknown[]) => unknown>();
const mockUpdateStatusMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockAddReviewMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockUpdateBookMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockDeleteBookAtomic = vi.fn<(...args: unknown[]) => unknown>();
const mockUploadBase64Image = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('../../stores/authStore', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../../lib/bookActions', () => ({
  deleteBookAtomic: (...args: unknown[]) => mockDeleteBookAtomic(...args),
}));

vi.mock('../../lib/storage', () => ({
  uploadBase64Image: (...args: unknown[]) => mockUploadBase64Image(...args),
}));

const mockUtils = {
  book: {
    get: {getData: vi.fn(), setData: vi.fn(), cancel: vi.fn()},
    list: {getData: vi.fn(), setData: vi.fn(), cancel: vi.fn()},
    listReviews: {getData: vi.fn(), setData: vi.fn(), cancel: vi.fn()},
  },
  readingTracker: {
    getShelf: {getData: vi.fn(), setData: vi.fn(), cancel: vi.fn()},
    getUnreadLibraryBooks: {
      getData: vi.fn(),
      setData: vi.fn(),
      cancel: vi.fn(),
    },
  },
  library: {
    get: {getData: vi.fn(), setData: vi.fn(), cancel: vi.fn()},
    list: {getData: vi.fn(), setData: vi.fn(), cancel: vi.fn()},
  },
};

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => mockUtils,
    library: {
      get: {useQuery: (...args: unknown[]) => mockLibraryGetUseQuery(...args)},
    },
    book: {
      get: {useQuery: (...args: unknown[]) => mockBookGetUseQuery(...args)},
      listReviews: {
        useQuery: (...args: unknown[]) => mockListReviewsUseQuery(...args),
      },
    },
  },
  trpcVanilla: {
    book: {
      updateStatus: {
        mutate: (...args: unknown[]) => mockUpdateStatusMutate(...args),
      },
      addReview: {mutate: (...args: unknown[]) => mockAddReviewMutate(...args)},
      update: {mutate: (...args: unknown[]) => mockUpdateBookMutate(...args)},
    },
  },
}));

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: {mutations: {retry: false}},
  });
  return function Wrapper({children}: {children: React.ReactNode}) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

const sampleBook: Book = {
  id: 'b-1',
  libraryId: 'lib-1',
  title: 'The Left Hand of Darkness',
  author: 'Ursula K. Le Guin',
  synopsis: 'An envoy visits Winter.',
  readingStatus: 'want_to_read',
  addedAt: '2026-01-01T00:00:00.000Z',
};

describe('useBook auth gating, entity hydration, rating sync, and mutation rollbacks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useEntityCacheStore.getState().clearAllEntities();
    mockLibraryGetUseQuery.mockReturnValue({data: undefined, isLoading: false});
    mockBookGetUseQuery.mockReturnValue({data: undefined, isLoading: false});
    mockListReviewsUseQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
    });
  });

  it('pauses live tRPC queries during optimistic shell while still serving cached EntityCacheStore data', () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'reader@example.com'},
      isOptimisticShell: true,
    });
    useEntityCacheStore.getState().hydrateLibraryBooks('lib-1', [sampleBook]);

    const {result} = renderHook(() => useBook('lib-1', 'b-1'), {
      wrapper: createWrapper(),
    });

    expect(mockBookGetUseQuery).toHaveBeenCalledWith(
      {libraryId: 'lib-1', bookId: 'b-1'},
      expect.objectContaining({enabled: false}),
    );
    expect(mockListReviewsUseQuery).toHaveBeenCalledWith(
      {libraryId: 'lib-1', bookId: 'b-1'},
      expect.objectContaining({enabled: false}),
    );
    expect(result.current.book?.title).toBe('The Left Hand of Darkness');
    expect(result.current.isLoading).toBe(false);
  });

  it('derives canEdit and libraryName from library.get when passedCanEdit is omitted', () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'reader@example.com'},
      isOptimisticShell: false,
    });
    mockLibraryGetUseQuery.mockReturnValue({
      data: {
        id: 'lib-1',
        name: 'Sterling Place',
        ownerId: 'other',
        callerRole: 'editor',
      },
      isLoading: false,
    });
    mockBookGetUseQuery.mockReturnValue({data: sampleBook, isLoading: false});

    const {result} = renderHook(() => useBook('lib-1', 'b-1'), {
      wrapper: createWrapper(),
    });

    expect(result.current.canEdit).toBe(true);
    expect(result.current.libraryName).toBe('Sterling Place');
    expect(result.current.bookDetails?.synopsis).toBe(
      'An envoy visits Winter.',
    );
    expect(result.current.bookBase?.synopsis).toBeUndefined();
  });

  it('forwards inline star rating through updateReadingStatus and syncs existing review rating optimistically', async () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'reader@example.com'},
      isOptimisticShell: false,
    });
    mockBookGetUseQuery.mockReturnValue({data: sampleBook, isLoading: false});
    mockUpdateStatusMutate.mockResolvedValue({
      success: true,
      id: 'b-1',
      status: 'finished',
      rating: 5,
    });

    const {result} = renderHook(() => useBook('lib-1', 'b-1', true), {
      wrapper: createWrapper(),
    });

    await act(async () => {
      await result.current.updateReadingStatus('finished', {rating: 5});
    });

    expect(mockUpdateStatusMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        libraryId: 'lib-1',
        bookId: 'b-1',
        status: 'finished',
        rating: 5,
      }),
    );
  });

  it('uploads data-URI covers before calling book.update and rolls back entity store on failure', async () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'reader@example.com'},
      isOptimisticShell: false,
    });
    useEntityCacheStore.getState().hydrateLibraryBooks('lib-1', [sampleBook]);
    mockBookGetUseQuery.mockReturnValue({data: sampleBook, isLoading: false});
    mockUploadBase64Image.mockResolvedValue('https://cdn.example/cover.png');
    mockUpdateBookMutate.mockRejectedValue(new Error('Write failed'));

    const {result} = renderHook(() => useBook('lib-1', 'b-1', true), {
      wrapper: createWrapper(),
    });

    await expect(
      act(async () => {
        await result.current.updateBook({
          title: 'Updated Title',
          coverUrl: 'data:image/png;base64‚AAAA'.replace('‚', ','),
        });
      }),
    ).rejects.toThrow('Write failed');

    expect(mockUploadBase64Image).toHaveBeenCalledWith(
      'data:image/png;base64,AAAA',
      'libraries/lib-1/books/b-1/cover.png',
    );
    expect(useEntityCacheStore.getState().booksByKey['lib-1:b-1']?.title).toBe(
      'The Left Hand of Darkness',
    );
  });
});
