import {describe, it, expect, vi, beforeEach} from 'vitest';
import {renderHook, act} from '@testing-library/react';
import {useReadingShelf} from './useReadingShelf';
import {useEntityCacheStore} from '../../stores/entityCacheStore';
import type {ReadingShelfSummary} from '../../types';

const mockUseAuth = vi.fn<() => unknown>();
const mockGetShelfUseQuery = vi.fn<(...args: unknown[]) => unknown>();
const mockGetUnreadUseQuery = vi.fn<(...args: unknown[]) => unknown>();
const mockSetShelfData = vi.fn<(...args: unknown[]) => unknown>();
const mockUpdateStatusMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockTrackBookMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockApplyOptimisticPatch = vi.fn<(...args: unknown[]) => unknown>();
const mockCommitReadingStatusDelta = vi.fn<(...args: unknown[]) => unknown>();
const mockCommitBookUpsertDelta = vi.fn<(...args: unknown[]) => unknown>();
const mockToastSuccess = vi.fn<(...args: unknown[]) => unknown>();
const mockToastError = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('../../stores/authStore', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

vi.mock('../../lib/reading-status-cache', () => ({
  applyOptimisticReadingStatusPatch: (...args: unknown[]) =>
    mockApplyOptimisticPatch(...args),
  buildBookSnapshotHint: () => ({title: 'Dune', author: 'Frank Herbert'}),
  commitReadingStatusDelta: (...args: unknown[]) =>
    mockCommitReadingStatusDelta(...args),
  commitBookUpsertDelta: (...args: unknown[]) =>
    mockCommitBookUpsertDelta(...args),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      readingStates: {
        list: {
          setData: (...args: unknown[]) => mockSetShelfData(...args),
        },
      },
    }),
    readingStates: {
      list: {
        useQuery: (...args: unknown[]) => mockGetShelfUseQuery(...args),
      },
    },
    books: {
      list: {
        useQuery: (...args: unknown[]) => mockGetUnreadUseQuery(...args),
      },
    },
  },
  trpcVanilla: {
    readingStates: {
      upsert: {
        mutate: (input: {externalBook?: unknown}) =>
          input.externalBook
            ? mockTrackBookMutate(input)
            : mockUpdateStatusMutate(input),
      },
    },
  },
}));

const sampleSummary: ReadingShelfSummary = {
  items: [
    {
      id: 'b-1',
      libraryId: 'lib-1',
      libraryName: 'Study',
      isVirtual: false,
      ownershipStatus: 'owned',
      readingStatus: 'reading',
      title: 'Dune',
      author: 'Frank Herbert',
      addedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'b-2',
      libraryId: 'lib-1',
      libraryName: 'Study',
      isVirtual: false,
      ownershipStatus: 'owned',
      readingStatus: 'finished',
      title: 'Foundation',
      author: 'Isaac Asimov',
      addedAt: '2026-01-02T00:00:00.000Z',
    },
  ],
  counts: {
    all: 2,
    want_to_read: 0,
    reading: 1,
    finished: 1,
    abandoned: 0,
  },
};

describe('useReadingShelf auth gating, filtering, and optimistic updates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useEntityCacheStore.getState().clearAllEntities();
    mockGetShelfUseQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    mockGetUnreadUseQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
    });
    mockApplyOptimisticPatch.mockReturnValue(vi.fn());
  });

  it('pauses both getShelf and getUnreadLibraryBooks during optimistic shell cold boot', () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'reader@example.com'},
      isOptimisticShell: true,
    });

    const {result} = renderHook(() => useReadingShelf());

    expect(mockGetShelfUseQuery).toHaveBeenCalledWith(
      {status: 'all'},
      expect.objectContaining({enabled: false}),
    );
    expect(mockGetUnreadUseQuery).toHaveBeenCalledWith(
      {libraryId: '-', filter: {status: 'unread'}},
      expect.objectContaining({enabled: false}),
    );
    expect(result.current.isLoading).toBe(true);
  });

  it('filters shelf items by activeShelf tab once live queries resolve', () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'reader@example.com'},
      isOptimisticShell: false,
    });
    mockGetShelfUseQuery.mockReturnValue({
      data: sampleSummary,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    const {result} = renderHook(() => useReadingShelf());

    expect(mockGetShelfUseQuery).toHaveBeenCalledWith(
      {status: 'all'},
      expect.objectContaining({enabled: true}),
    );
    expect(result.current.items).toHaveLength(2);

    act(() => {
      result.current.setActiveShelf('finished');
    });

    expect(result.current.items.map(i => i.id)).toEqual(['b-2']);
  });

  it('rolls back optimistic patch and shows error toast when updateItemStatus fails', async () => {
    const rollbackFn = vi.fn();
    mockApplyOptimisticPatch.mockReturnValue(rollbackFn);
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'reader@example.com'},
      isOptimisticShell: false,
    });
    mockGetShelfUseQuery.mockReturnValue({
      data: sampleSummary,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    mockUpdateStatusMutate.mockRejectedValue(new Error('Network offline'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const {result} = renderHook(() => useReadingShelf());

    await act(async () => {
      await result.current.updateItemStatus('lib-1', 'b-1', 'finished');
    });

    expect(rollbackFn).toHaveBeenCalledTimes(1);
    expect(mockToastError).toHaveBeenCalledWith(
      'Failed to update reading status',
    );
    expect(mockCommitReadingStatusDelta).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it('commits upsert delta when tracking an external book returns book payload', async () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'reader@example.com'},
      isOptimisticShell: false,
    });
    mockTrackBookMutate.mockResolvedValue({
      libraryId: 'virtual_u1',
      bookId: 'ext-1',
      status: 'want_to_read',
      book: {
        id: 'ext-1',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        libraryName: 'Personal Reading Shelf',
      },
    });

    const {result} = renderHook(() => useReadingShelf());

    await act(async () => {
      await result.current.trackBookItem({
        source: 'external',
        status: 'want_to_read',
        bookData: {
          title: 'Piranesi',
          author: 'Susanna Clarke',
        },
      });
    });

    expect(mockCommitBookUpsertDelta).toHaveBeenCalledTimes(1);
    const delta = mockCommitBookUpsertDelta.mock.calls[0]?.[1] as {
      libraryId: string;
      book: {id: string; readingStatus: string};
    };
    expect(delta.libraryId).toBe('virtual_u1');
    expect(delta.book).toMatchObject({
      id: 'ext-1',
      readingStatus: 'want_to_read',
    });
  });

  it('preserves a newly finished book and heals getShelf cache when an older in-flight shelf fetch resolves late', () => {
    mockUseAuth.mockReturnValue({
      user: {uid: 'u1', email: 'reader@example.com'},
      isOptimisticShell: false,
    });

    // 1. Background shelf refresh begins while Dune (b-1) is still 'reading' in warm cache
    let currentShelfQueryState = {
      data: sampleSummary,
      isLoading: false,
      isFetching: true,
      dataUpdatedAt: 1000,
      error: null,
      refetch: vi.fn(),
    };
    mockGetShelfUseQuery.mockImplementation(() => currentShelfQueryState);

    const {result, rerender} = renderHook(() => useReadingShelf());
    expect(
      result.current.allItems.find(item => item.id === 'b-1')?.readingStatus,
    ).toBe('reading');

    // 2. User marks Dune as 'finished'; server write commits while background getShelf is still in flight
    act(() => {
      useEntityCacheStore.getState().patchReadingState({
        libraryId: 'lib-1',
        bookId: 'b-1',
        status: 'finished',
        finishedAt: '2026-12-15T15:00:00.000Z',
        isOptimistic: false,
      });
    });

    // 3. The slower pre-mutation getShelf request finishes AFTER the mutation with stale 'reading' payload
    currentShelfQueryState = {
      data: {
        ...sampleSummary,
        items: sampleSummary.items.map(item => ({...item})),
      },
      isLoading: false,
      isFetching: false,
      dataUpdatedAt: Date.now() + 5000,
      error: null,
      refetch: vi.fn(),
    };
    rerender();

    expect(
      result.current.allItems.find(item => item.id === 'b-1')?.readingStatus,
    ).toBe('finished');
    expect(result.current.counts.reading).toBe(0);
    expect(result.current.counts.finished).toBe(2);
    expect(mockSetShelfData).toHaveBeenCalled();
    const lastCall = mockSetShelfData.mock.lastCall;
    expect(lastCall?.[0]).toEqual({status: 'all'});
    const healedSummary = lastCall?.[1] as ReadingShelfSummary | undefined;
    expect(healedSummary?.counts).toMatchObject({reading: 0, finished: 2});
  });
});
