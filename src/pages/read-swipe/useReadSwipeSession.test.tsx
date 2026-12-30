import {act, renderHook, waitFor} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {Book, Library} from '../../types';

const mockUseAuth = vi.fn<() => unknown>();
const mockUseOnlineStatus = vi.fn<() => unknown>();
const mockUseLibraryData = vi.fn<(...args: unknown[]) => unknown>();
const mockUpdateStatusMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockRecordReadSwipeReviewMutate =
  vi.fn<(...args: unknown[]) => unknown>();
const mockGetBookDetailsChunkMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockApplyOptimisticPatch = vi.fn<(...args: unknown[]) => unknown>();
const mockCommitReadingStatusDelta = vi.fn<(...args: unknown[]) => unknown>();
const mockBookListSetData = vi.fn<(...args: unknown[]) => unknown>();
const mockBookGetSetData = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('../../stores/authStore', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => mockUseOnlineStatus(),
}));

vi.mock('../../hooks/useLibraryData', () => ({
  useLibraryData: (...args: unknown[]) => mockUseLibraryData(...args),
}));

vi.mock('../../lib/reading-status-cache', () => ({
  applyOptimisticReadingStatusPatch: (...args: unknown[]) =>
    mockApplyOptimisticPatch(...args),
  buildBookSnapshotHint: (book: Book | undefined) =>
    book ? {title: book.title, author: book.author} : undefined,
  commitReadingStatusDelta: (...args: unknown[]) =>
    mockCommitReadingStatusDelta(...args),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      books: {
        list: {setData: mockBookListSetData},
        get: {setData: mockBookGetSetData, getData: vi.fn()},
      },
    }),
  },
  trpcVanilla: {
    readingStates: {
      upsert: {
        mutate: (input: {status?: unknown}) =>
          input.status !== undefined
            ? mockUpdateStatusMutate(input)
            : mockRecordReadSwipeReviewMutate(input),
      },
    },
    books: {
      batchGetDetails: {
        query: (...args: unknown[]) => mockGetBookDetailsChunkMutate(...args),
      },
    },
  },
}));

import {useReadSwipeSession} from './useReadSwipeSession';
import {offlineOutboxCoordinator} from '../../lib/offline-outbox';
import {useOfflineOutboxStore} from '../../stores/offlineOutboxStore';

function makeBook(id: string, title: string): Book {
  return {
    id,
    title,
    author: 'Author Name',
    subgenres: [],
    isCustomPrimary: false,
    format: 'physical',
    addedBy: 'user-1',
    addedAt: '2026-01-01T00:00:00.000Z',
    readingStatus: 'unset',
    synopsis: 'Already hydrated synopsis',
  };
}

describe('useReadSwipeSession', () => {
  const sampleLibrary: Library = {
    id: 'lib-1',
    name: 'Home Library',
    ownerId: 'user-1',
    ownerName: 'Reader',
    access: {'reader@example.com': 'owner'},
    bookCount: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({user: {uid: 'user-1'}});
    mockUseOnlineStatus.mockReturnValue(true);
    mockUseLibraryData.mockReturnValue({
      library: sampleLibrary,
      books: [makeBook('b-1', 'Dune'), makeBook('b-2', 'Foundation')],
      isLoading: false,
      isBooksLoading: false,
    });
    mockUpdateStatusMutate.mockResolvedValue({
      success: true,
      status: 'finished',
    });
    mockRecordReadSwipeReviewMutate.mockResolvedValue({success: true});
    mockGetBookDetailsChunkMutate.mockResolvedValue({details: {}});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('advances queue on read swipe, records undo state, and restores book on undo', async () => {
    const {result} = renderHook(() => useReadSwipeSession('lib-1'));

    await waitFor(() => {
      expect(result.current.currentBook).not.toBeNull();
    });

    const firstBookId = result.current.currentBook!.id;

    act(() => {
      result.current.handleSwipeDecision('read');
    });

    expect(result.current.reviewedCount).toBe(1);
    expect(result.current.markedReadCount).toBe(1);
    expect(result.current.lastSwipe?.bookId).toBe(firstBookId);
    expect(result.current.remainingInQueueCount).toBe(1);

    await waitFor(() => {
      expect(mockUpdateStatusMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          libraryId: 'lib-1',
          bookId: firstBookId,
          status: 'finished',
          recordSwipeReview: true,
        }),
      );
      expect(mockCommitReadingStatusDelta).toHaveBeenCalledTimes(1);
    });

    // Undo restores the swiped book to the top of the queue and reverts status
    act(() => {
      result.current.handleUndoLastSwipe();
    });

    expect(result.current.currentBook?.id).toBe(firstBookId);
    expect(result.current.reviewedCount).toBe(0);
    expect(result.current.markedReadCount).toBe(0);
    expect(result.current.transitionMode).toBe('undo');
    await waitFor(() => {
      expect(mockUpdateStatusMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          libraryId: 'lib-1',
          bookId: firstBookId,
          status: 'unset',
          swipeReviewedAt: null,
        }),
      );
    });
  });

  it('queues read and skip swipes into the offline outbox without calling network when offline', async () => {
    await offlineOutboxCoordinator.clearForUid('user-1');
    const originalOnLine = navigator.onLine;
    Object.defineProperty(navigator, 'onLine', {
      value: false,
      configurable: true,
      writable: true,
    });
    mockUseOnlineStatus.mockReturnValue(false);

    try {
      const {result} = renderHook(() => useReadSwipeSession('lib-1'));

      await waitFor(() => {
        expect(result.current.currentBook).not.toBeNull();
      });

      act(() => {
        result.current.handleSwipeDecision('read');
      });
      expect(result.current.reviewedCount).toBe(1);
      expect(result.current.markedReadCount).toBe(1);
      expect(mockUpdateStatusMutate).not.toHaveBeenCalled();

      act(() => {
        result.current.handleSwipeDecision('skip');
      });
      expect(result.current.reviewedCount).toBe(2);
      expect(mockRecordReadSwipeReviewMutate).not.toHaveBeenCalled();

      await waitFor(() => {
        expect(useOfflineOutboxStore.getState().pendingCount).toBe(2);
      });
    } finally {
      Object.defineProperty(navigator, 'onLine', {
        value: originalOnLine,
        configurable: true,
        writable: true,
      });
      await offlineOutboxCoordinator.clearForUid('user-1');
    }
  });

  it('rolls back optimistic patch and sets mutationError when status update fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockUpdateStatusMutate.mockRejectedValueOnce(
      Object.assign(new Error('Permission denied'), {
        data: {code: 'BAD_REQUEST', httpStatus: 400},
      }),
    );

    const {result} = renderHook(() => useReadSwipeSession('lib-1'));
    await waitFor(() => {
      expect(result.current.currentBook).not.toBeNull();
    });

    const swipedId = result.current.currentBook!.id;
    act(() => {
      result.current.handleSwipeDecision('read');
    });

    await waitFor(() => {
      expect(result.current.mutationError).toContain(
        'Could not save status change',
      );
    });
    expect(mockApplyOptimisticPatch).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        bookId: swipedId,
        status: 'unset',
      }),
    );
  });

  it('falls back seamlessly into offline outbox when updateStatus returns SERVICE_UNAVAILABLE', async () => {
    await offlineOutboxCoordinator.clearForUid('user-1');
    mockUpdateStatusMutate.mockRejectedValueOnce(
      Object.assign(new Error('SERVICE_UNAVAILABLE: backend warming up'), {
        data: {code: 'SERVICE_UNAVAILABLE', httpStatus: 503},
      }),
    );

    const {result} = renderHook(() => useReadSwipeSession('lib-1'));
    await waitFor(() => {
      expect(result.current.currentBook).not.toBeNull();
    });

    act(() => {
      result.current.handleSwipeDecision('read');
    });

    await waitFor(() => {
      expect(mockUpdateStatusMutate).toHaveBeenCalledTimes(1);
      expect(useOfflineOutboxStore.getState().pendingCount).toBe(1);
    });
    expect(result.current.mutationError).toBeNull();
    await offlineOutboxCoordinator.clearForUid('user-1');
  });
});
