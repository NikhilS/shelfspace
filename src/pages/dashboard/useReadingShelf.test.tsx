import {describe, it, expect, vi, beforeEach} from 'vitest';
import {renderHook, act} from '@testing-library/react';
import {useReadingShelf} from './useReadingShelf';
import type {ReadingShelfSummary} from '../../types';

const mockUseAuth = vi.fn<() => unknown>();
const mockGetShelfUseQuery = vi.fn<(...args: unknown[]) => unknown>();
const mockGetUnreadUseQuery = vi.fn<(...args: unknown[]) => unknown>();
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

vi.mock('../../lib/readingStatusCache', () => ({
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
    useUtils: () => ({}),
    readingTracker: {
      getShelf: {
        useQuery: (...args: unknown[]) => mockGetShelfUseQuery(...args),
      },
      getUnreadLibraryBooks: {
        useQuery: (...args: unknown[]) => mockGetUnreadUseQuery(...args),
      },
    },
  },
  trpcVanilla: {
    book: {
      updateStatus: {
        mutate: (...args: unknown[]) => mockUpdateStatusMutate(...args),
      },
    },
    readingTracker: {
      trackBook: {
        mutate: (...args: unknown[]) => mockTrackBookMutate(...args),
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
      {shelf: 'all'},
      expect.objectContaining({enabled: false}),
    );
    expect(mockGetUnreadUseQuery).toHaveBeenCalledWith(
      undefined,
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
      {shelf: 'all'},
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
});
