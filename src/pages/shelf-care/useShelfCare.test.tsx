import {act, renderHook, waitFor} from '@testing-library/react';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {Book} from '../../types';
import {useEntityCacheStore} from '../../stores/entityCacheStore';

const mockNavigate = vi.fn<(...args: unknown[]) => unknown>();
const mockUseAuth = vi.fn<() => unknown>();
const mockUseLibraryData = vi.fn<(...args: unknown[]) => unknown>();
const mockAllowedQueryRefetch = vi.fn<(...args: unknown[]) => unknown>();
const mockDeleteMutateAsync = vi.fn<(...args: unknown[]) => unknown>();
const mockAllowDuplicateMutateAsync = vi.fn<(...args: unknown[]) => unknown>();
const mockMergeDuplicatesMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockAuditCoversMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockAdjudicateDuplicatesMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockInvalidate = vi
  .fn<(...args: unknown[]) => Promise<void>>()
  .mockResolvedValue(undefined);
const mockSetData = vi.fn<(...args: unknown[]) => unknown>();
const mockRemoveBookFromReadingCaches =
  vi.fn<(...args: unknown[]) => unknown>();
const mockCommitBookDeleteDelta = vi.fn<(...args: unknown[]) => unknown>();
const mockToastSuccess = vi.fn<(...args: unknown[]) => unknown>();
const mockToastError = vi.fn<(...args: unknown[]) => unknown>();
const mockToastInfo = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
    info: (...args: unknown[]) => mockToastInfo(...args),
  },
}));

vi.mock('../../stores/authStore', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../../hooks/useLibraryData', () => ({
  useLibraryData: (...args: unknown[]) => mockUseLibraryData(...args),
}));

vi.mock('../../lib/reading-status-cache', () => ({
  removeBookFromReadingCaches: (...args: unknown[]) =>
    mockRemoveBookFromReadingCaches(...args),
  commitBookDeleteDelta: (...args: unknown[]) =>
    mockCommitBookDeleteDelta(...args),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      book: {list: {invalidate: mockInvalidate, setData: mockSetData}},
      library: {
        get: {invalidate: mockInvalidate},
        list: {invalidate: mockInvalidate},
      },
      readingTracker: {
        getShelf: {invalidate: mockInvalidate},
        getUnreadLibraryBooks: {invalidate: mockInvalidate},
      },
    }),
    library: {
      listAllowedDuplicates: {
        useQuery: () => ({
          data: {allowedDuplicateGroups: []},
          isLoading: false,
          refetch: mockAllowedQueryRefetch,
        }),
      },
      allowDuplicateGroup: {
        useMutation: () => ({
          mutateAsync: (...args: unknown[]) =>
            mockAllowDuplicateMutateAsync(...args),
        }),
      },
    },
    book: {
      delete: {
        useMutation: () => ({
          mutateAsync: (...args: unknown[]) => mockDeleteMutateAsync(...args),
        }),
      },
    },
  },
  trpcVanilla: {
    book: {
      mergeDuplicates: {
        mutate: (...args: unknown[]) => mockMergeDuplicatesMutate(...args),
      },
    },
    enrichment: {
      auditPlaceholderCovers: {
        mutate: (...args: unknown[]) => mockAuditCoversMutate(...args),
      },
      adjudicateDuplicates: {
        mutate: (...args: unknown[]) => mockAdjudicateDuplicatesMutate(...args),
      },
    },
  },
}));

import {useShelfCare} from './useShelfCare';

function makeBook(
  overrides: Partial<Book> & {id: string; title: string},
): Book {
  return {
    author: 'Frank Herbert',
    subgenres: [],
    isCustomPrimary: false,
    format: 'physical',
    addedBy: 'user-1',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('useShelfCare', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useEntityCacheStore.getState().clearAllEntities();
    mockUseAuth.mockReturnValue({user: {uid: 'user-1'}});
    mockAuditCoversMutate.mockResolvedValue({
      clearedCount: 0,
      clearedBookIds: [],
    });
    mockAdjudicateDuplicatesMutate.mockResolvedValue({results: []});
    mockRemoveBookFromReadingCaches.mockReturnValue(vi.fn());
    mockDeleteMutateAsync.mockResolvedValue({success: true});
    mockAllowDuplicateMutateAsync.mockResolvedValue({success: true});
    mockMergeDuplicatesMutate.mockResolvedValue({
      success: true,
      survivorBookId: 'b-1',
      deletedCount: 1,
    });

    const books = [
      makeBook({id: 'b-1', title: 'Dune', isbn: '9780441172719'}),
      makeBook({id: 'b-2', title: 'Dune', isbn: '9780441172719'}),
    ];
    mockUseLibraryData.mockReturnValue({
      books,
      isBooksLoading: false,
      isPaginating: false,
    });
    useEntityCacheStore.getState().hydrateLibraryBooks('lib-1', books, {
      replace: true,
    });
  });

  it('detects duplicate groups and merges survivor with EntityCacheStore delta and invalidation', async () => {
    const {result} = renderHook(() => useShelfCare('lib-1'));

    await waitFor(() => {
      expect(result.current.isCheckingDuplicates).toBe(false);
      expect(result.current.duplicates).toHaveLength(1);
    });

    await act(async () => {
      await result.current.handleMergeDuplicates({
        survivorBookId: 'b-1',
        duplicateBookIds: ['b-2'],
        mergedFields: {title: 'Dune (Definitive)'},
        mergedHeavyFields: {synopsis: 'Arrakis desert epic'},
      });
    });

    expect(mockMergeDuplicatesMutate).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      survivorBookId: 'b-1',
      duplicateBookIds: ['b-2'],
      mergedFields: {
        title: 'Dune (Definitive)',
        synopsis: 'Arrakis desert epic',
      },
    });
    expect(mockRemoveBookFromReadingCaches).toHaveBeenCalledWith(
      expect.anything(),
      {libraryId: 'lib-1', bookId: 'b-2'},
    );
    expect(mockToastSuccess).toHaveBeenCalledWith(
      'Duplicate records merged into surviving edition',
    );
  });

  it('rolls back optimistic removal if handleDelete fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const rollbackFn = vi.fn();
    mockRemoveBookFromReadingCaches.mockReturnValueOnce(rollbackFn);
    mockDeleteMutateAsync.mockRejectedValueOnce(new Error('Network error'));

    const {result} = renderHook(() => useShelfCare('lib-1'));

    await act(async () => {
      await result.current.handleDelete('b-2');
    });

    expect(rollbackFn).toHaveBeenCalledTimes(1);
    expect(mockCommitBookDeleteDelta).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith('Failed to delete book');
    expect(result.current.processingIds.has('b-2')).toBe(false);
  });

  it('dismisses duplicate groups via allowDuplicateGroup', async () => {
    const {result} = renderHook(() => useShelfCare('lib-1'));
    await waitFor(() => {
      expect(result.current.duplicates).toHaveLength(1);
    });

    await act(async () => {
      await result.current.handleAllowDuplicateGroup(
        result.current.duplicates[0],
      );
    });

    expect(mockAllowDuplicateMutateAsync).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      bookIds: ['b-1', 'b-2'],
    });
    expect(mockToastSuccess).toHaveBeenCalledWith(
      'Duplicate suggestion dismissed',
    );
  });
});
