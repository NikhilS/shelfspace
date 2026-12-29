import {act, renderHook, waitFor} from '@testing-library/react';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {
  DEDUPE_ALGORITHM_VERSION,
  type StoredDeduplicationReportDoc,
} from '../../schemas/deduplication';
import {
  makeEntityBookKey,
  useEntityCacheStore,
} from '../../stores/entityCacheStore';
import type {Book} from '../../types';

const mockNavigate = vi.fn<(...args: unknown[]) => unknown>();
const mockUseAuth = vi.fn<() => unknown>();
const mockUseLibraryData = vi.fn<(...args: unknown[]) => unknown>();
const mockDeleteMutateAsync = vi.fn<(...args: unknown[]) => unknown>();
const mockGetDuplicatesQuery = vi.fn<(...args: unknown[]) => unknown>();
const mockResolveDuplicateMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockDismissDuplicateMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockUndoDismissMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockAuditCoversMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockInvalidate = vi
  .fn<(...args: unknown[]) => Promise<void>>()
  .mockResolvedValue(undefined);
const mockSetData = vi.fn<(...args: unknown[]) => unknown>();
const mockGetData = vi.fn<(...args: unknown[]) => unknown>();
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

vi.mock('../../lib/reading-status-cache', async () => {
  const actual = await vi.importActual('../../lib/reading-status-cache');
  return {
    ...(actual as Record<string, unknown>),
    removeBookFromReadingCaches: (...args: unknown[]) =>
      mockRemoveBookFromReadingCaches(...args),
    commitBookDeleteDelta: (...args: unknown[]) =>
      mockCommitBookDeleteDelta(...args),
  };
});

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      books: {list: {invalidate: mockInvalidate, setData: mockSetData}},
      duplicateClusters: {
        getReport: {
          invalidate: mockInvalidate,
          setData: mockSetData,
          getData: mockGetData,
        },
      },
      libraries: {
        get: {invalidate: mockInvalidate},
        list: {invalidate: mockInvalidate},
      },
      readingStates: {
        list: {invalidate: mockInvalidate},
      },
    }),
    books: {
      batchDelete: {
        useMutation: () => ({
          mutateAsync: (...args: unknown[]) => mockDeleteMutateAsync(...args),
        }),
      },
    },
  },
  trpcVanilla: {
    duplicateClusters: {
      getReport: {
        query: (...args: unknown[]) => mockGetDuplicatesQuery(...args),
      },
      resolve: {
        mutate: (...args: unknown[]) => mockResolveDuplicateMutate(...args),
      },
      dismiss: {
        mutate: (...args: unknown[]) => mockDismissDuplicateMutate(...args),
      },
      undismiss: {
        mutate: (...args: unknown[]) => mockUndoDismissMutate(...args),
      },
    },
    enrichmentJobs: {
      auditCovers: {
        mutate: (...args: unknown[]) => mockAuditCoversMutate(...args),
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

function makeSampleReport(
  clusters: StoredDeduplicationReportDoc['clusters'],
): StoredDeduplicationReportDoc {
  return {
    version: 1,
    algorithmVersion: DEDUPE_ALGORITHM_VERSION,
    libraryId: 'lib-1',
    catalogFingerprint: 'v1:2026-12-28:3:none',
    summary: {
      totalClusters: clusters.length,
      authorClusterCount: clusters.filter(c => c.kind === 'author').length,
      bookClusterCount: clusters.filter(c => c.kind === 'book').length,
      highConfidenceCount: clusters.length,
      scannedBooks: 3,
      uniqueAuthors: 2,
    },
    clusters,
    updatedAt: '2026-12-28T00:00:00.000Z',
  };
}

describe('useShelfCare', () => {
  const initialReport = makeSampleReport([
    {
      id: 'author:wodehouse',
      kind: 'author',
      clusterSignature: 'author:wodehouse',
      canonicalKey: 'p g wodehouse',
      confidence: 99,
      tier: 1,
      reason: 'Initials & Punctuation',
      recommendedWinnerId: 'P. G. Wodehouse',
      recommendedCanonical: 'P. G. Wodehouse',
      isSynthesizedRecommendation: false,
      isAutoResolvable: true,
      totalBooks: 2,
      booksToUpdateCount: 1,
      willPropagateAuthorBio: true,
      bioRecipientCount: 1,
      rescueSummary: ['Shares Author Bio to 1 book'],
      candidates: [
        {
          id: 'P. G. Wodehouse',
          rawName: 'P. G. Wodehouse',
          bookCount: 1,
          bookIds: ['w-1'],
          hasAuthorBio: true,
          isRecommended: true,
          isSynthesized: false,
          sampleBooks: [{id: 'w-1', title: 'Right Ho, Jeeves'}],
        },
        {
          id: 'PG Wodehouse',
          rawName: 'PG Wodehouse',
          bookCount: 1,
          bookIds: ['w-2'],
          hasAuthorBio: false,
          isRecommended: false,
          isSynthesized: false,
          sampleBooks: [{id: 'w-2', title: 'Carry On, Jeeves'}],
        },
      ],
    },
    {
      id: 'book:dune',
      kind: 'book',
      clusterSignature: 'book:dune',
      confidence: 100,
      tier: 1,
      reason: 'Exact ISBN',
      isCrossFormat: false,
      recommendedWinnerId: 'b-1',
      isAutoResolvable: true,
      rescueSummary: [],
      candidates: [
        {
          id: 'b-1',
          title: 'Dune',
          author: 'Frank Herbert',
          isbn: '9780441172719',
          format: 'physical',
          hasCover: true,
          hasSynopsis: true,
          hasAuthorBio: false,
          hasGeo: false,
          hasTemporal: false,
          isRecommended: true,
        },
        {
          id: 'b-2',
          title: 'Dune',
          author: 'Frank Herbert',
          isbn: '9780441172719',
          format: 'physical',
          hasCover: false,
          hasSynopsis: false,
          hasAuthorBio: false,
          hasGeo: false,
          hasTemporal: false,
          isRecommended: false,
        },
      ],
    },
  ]);

  beforeEach(() => {
    vi.clearAllMocks();
    useEntityCacheStore.getState().clearAllEntities();
    mockUseAuth.mockReturnValue({user: {uid: 'user-1'}});
    mockGetData.mockReturnValue(undefined);
    mockAuditCoversMutate.mockResolvedValue({
      clearedCount: 0,
      clearedBookIds: [],
    });
    mockGetDuplicatesQuery.mockResolvedValue(initialReport);
    mockRemoveBookFromReadingCaches.mockReturnValue(vi.fn());
    mockDeleteMutateAsync.mockResolvedValue({success: true});

    const books = [
      makeBook({id: 'b-1', title: 'Dune', isbn: '9780441172719'}),
      makeBook({id: 'b-2', title: 'Dune', isbn: '9780441172719'}),
      makeBook({
        id: 'w-2',
        title: 'Carry On, Jeeves',
        author: 'PG Wodehouse',
      }),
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

  it('standardizes author variants and updates EntityCacheStore with canonical author & propagated bio', async () => {
    mockResolveDuplicateMutate.mockResolvedValueOnce({
      resolvedCount: 1,
      failedClusters: [],
      totalBooksUpdated: 1,
      totalBiosPropagated: 1,
      authorResolutions: [
        {
          canonicalAuthor: 'P. G. Wodehouse',
          updatedBookIds: ['w-2'],
          propagatedAuthorBioCount: 1,
          propagatedAuthorBio: 'English humorist.',
        },
      ],
      bookResolutions: [],
      report: makeSampleReport([initialReport.clusters[1]]),
    });

    const {result} = renderHook(() => useShelfCare('lib-1'));

    await waitFor(() => {
      expect(result.current.isCheckingDuplicates).toBe(false);
      expect(result.current.clusters).toHaveLength(2);
    });

    await act(async () => {
      await result.current.handleResolveAuthor({
        clusterId: 'author:wodehouse',
        canonicalAuthor: 'P. G. Wodehouse',
        variantAuthors: ['P. G. Wodehouse', 'PG Wodehouse'],
        bookIds: ['w-1', 'w-2'],
      });
    });

    const cachedWodehouse =
      useEntityCacheStore.getState().booksByKey[
        makeEntityBookKey('lib-1', 'w-2')
      ];
    expect(cachedWodehouse?.author).toBe('P. G. Wodehouse');
    expect(cachedWodehouse?.authorKey).toBe('p g wodehouse');
    expect(cachedWodehouse?.authorBio).toBe('English humorist.');
    expect(result.current.clusters).toHaveLength(1);
  });

  it('merges duplicate book clusters and patches survivor fields in EntityCacheStore', async () => {
    mockResolveDuplicateMutate.mockResolvedValueOnce({
      resolvedCount: 1,
      failedClusters: [],
      totalBooksUpdated: 1,
      totalBiosPropagated: 0,
      authorResolutions: [],
      bookResolutions: [
        {
          survivorBookId: 'b-1',
          deletedCount: 1,
          deletedBookIds: ['b-2'],
          coalescedCoreFields: {title: 'Dune (Definitive)', pageCount: 412},
          coalescedHeavyFields: {synopsis: 'Arrakis desert epic'},
        },
      ],
      report: makeSampleReport([initialReport.clusters[0]]),
    });

    const {result} = renderHook(() => useShelfCare('lib-1'));

    await waitFor(() => {
      expect(result.current.clusters).toHaveLength(2);
    });

    await act(async () => {
      await result.current.handleResolveBook({
        clusterId: 'book:dune',
        survivorBookId: 'b-1',
        duplicateBookIds: ['b-2'],
        mergedFields: {title: 'Dune (Definitive)'},
      });
    });

    expect(mockCommitBookDeleteDelta).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        libraryId: 'lib-1',
        bookId: 'b-2',
        bookCountDelta: -1,
      }),
    );
    expect(
      useEntityCacheStore.getState().booksByKey[
        makeEntityBookKey('lib-1', 'b-1')
      ]?.title,
    ).toBe('Dune (Definitive)');
    expect(mockToastSuccess).toHaveBeenCalledWith(
      'Combined duplicate copies into one book',
    );
  });

  it('dismisses duplicate clusters via Keep Separate and wires toast Undo callback', async () => {
    mockDismissDuplicateMutate.mockResolvedValueOnce({
      allowedId: 'allowed-1',
      report: makeSampleReport([initialReport.clusters[1]]),
    });
    mockUndoDismissMutate.mockResolvedValueOnce({
      success: true,
      report: initialReport,
    });

    const {result} = renderHook(() => useShelfCare('lib-1'));
    await waitFor(() => {
      expect(result.current.clusters).toHaveLength(2);
    });

    await act(async () => {
      await result.current.handleDismissCluster(initialReport.clusters[0]);
    });

    expect(mockDismissDuplicateMutate).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      kind: 'author',
      authorVariants: ['P. G. Wodehouse', 'PG Wodehouse'],
    });

    const toastOptions = mockToastSuccess.mock.calls[0]?.[1] as {
      action?: {onClick: () => void};
    };
    expect(toastOptions?.action).toBeDefined();

    await act(async () => {
      toastOptions.action?.onClick();
    });

    await waitFor(() => {
      expect(mockUndoDismissMutate).toHaveBeenCalledWith({
        libraryId: 'lib-1',
        allowedId: 'allowed-1',
      });
      expect(result.current.clusters).toHaveLength(2);
    });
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
});
