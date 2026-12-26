import {act, renderHook} from '@testing-library/react';
import {beforeEach, describe, expect, it, vi} from 'vitest';

const mockUseAuth = vi.fn<() => unknown>();
const mockUseOnlineStatus = vi.fn<() => unknown>();
const mockUploadBase64Image = vi.fn<(...args: unknown[]) => unknown>();
const mockBatchUpsertMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockStageBooksMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockCommitBookUpsertDelta = vi.fn<(...args: unknown[]) => unknown>();
const mockSetLibraryPendingStagedCount =
  vi.fn<(...args: unknown[]) => unknown>();
const mockInvalidateReadingStatusQueries =
  vi.fn<(...args: unknown[]) => unknown>();
const mockToastSuccess = vi.fn<(...args: unknown[]) => unknown>();
const mockToastError = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

vi.mock('../../stores/authStore', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => mockUseOnlineStatus(),
}));

vi.mock('../../lib/storage', () => ({
  uploadBase64Image: (...args: unknown[]) => mockUploadBase64Image(...args),
}));

vi.mock('../../lib/reading-status-cache', () => ({
  commitBookUpsertDelta: (...args: unknown[]) =>
    mockCommitBookUpsertDelta(...args),
  invalidateReadingStatusQueries: (...args: unknown[]) =>
    mockInvalidateReadingStatusQueries(...args),
  setLibraryPendingStagedCountInCaches: (...args: unknown[]) =>
    mockSetLibraryPendingStagedCount(...args),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      staging: {
        list: {
          invalidate: vi.fn(),
        },
      },
    }),
  },
  trpcVanilla: {
    book: {
      batchUpsert: {
        mutate: (...args: unknown[]) => mockBatchUpsertMutate(...args),
      },
    },
    staging: {
      stageBooks: {
        mutate: (...args: unknown[]) => mockStageBooksMutate(...args),
      },
    },
  },
}));

import {useAddBooks} from './useAddBooks';

describe('useAddBooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({user: {uid: 'user-1'}});
    mockUseOnlineStatus.mockReturnValue(true);
    mockUploadBase64Image.mockResolvedValue(
      'https://storage.example.com/covers/uploaded.jpg',
    );
    mockBatchUpsertMutate.mockResolvedValue({
      success: true,
      count: 1,
      added: 1,
      updated: 0,
      deleted: 0,
    });
  });

  it('blocks adding books when offline and surfaces toast error', async () => {
    mockUseOnlineStatus.mockReturnValue(false);
    const {result} = renderHook(() => useAddBooks('lib-1'));

    let added: unknown[] = [];
    await act(async () => {
      added = await result.current.addBooks([
        {
          title: 'Dune',
          author: 'Frank Herbert',
          isbn: '',
          coverUrl: '',
          publishedDate: '',
        },
      ]);
    });

    expect(added).toEqual([]);
    expect(mockBatchUpsertMutate).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith(
      expect.stringContaining('Network required'),
    );
  });

  it('uploads base64 covers, normalizes protocol-relative URLs, submits enrichOnCreate batchUpsert, and commits local deltas', async () => {
    const {result} = renderHook(() => useAddBooks('lib-1'));

    await act(async () => {
      await result.current.addBooks([
        {
          title: 'Dune',
          author: 'Frank Herbert',
          coverUrl: 'data:image/jpeg;base64,AAAA',
          isbn: '9780441172719',
          publishedDate: '1965',
        },
        {
          title: 'Piranesi',
          author: 'Susanna Clarke',
          isbn: '',
          coverUrl: '//cdn.example.com/piranesi.jpg',
          publishedDate: '2020',
        },
      ]);
    });

    expect(mockUploadBase64Image).toHaveBeenCalledTimes(1);
    expect(mockBatchUpsertMutate).toHaveBeenCalledTimes(1);
    const payload = mockBatchUpsertMutate.mock.calls[0]?.[0] as {
      libraryId: string;
      enrichOnCreate: boolean;
      operations: Array<{
        type: string;
        data: Record<string, unknown>;
      }>;
    };
    expect(payload.libraryId).toBe('lib-1');
    expect(payload.enrichOnCreate).toBe(true);
    expect(payload.operations).toHaveLength(2);
    expect(payload.operations[0]?.type).toBe('create');
    expect(payload.operations[0]?.data).toMatchObject({
      title: 'Dune',
      coverUrl: 'https://storage.example.com/covers/uploaded.jpg',
      ownershipStatus: 'owned',
    });
    expect(payload.operations[1]?.type).toBe('create');
    expect(payload.operations[1]?.data).toMatchObject({
      title: 'Piranesi',
      coverUrl: 'https://cdn.example.com/piranesi.jpg',
      ownershipStatus: 'owned',
    });
    expect(mockCommitBookUpsertDelta).toHaveBeenCalledTimes(2);
    expect(mockToastSuccess).toHaveBeenCalledWith('Added 2 books to library!');
  });

  it('routes reading-mode additions to virtual_<uid> with unowned + want_to_read defaults', async () => {
    const {result} = renderHook(() =>
      useAddBooks(undefined, {mode: 'reading'}),
    );

    await act(async () => {
      await result.current.addBooks([
        {
          title: 'The Hobbit',
          author: 'J.R.R. Tolkien',
          isbn: '',
          coverUrl: '',
          publishedDate: '1937',
        },
      ]);
    });

    expect(mockBatchUpsertMutate).toHaveBeenCalledTimes(1);
    const payload = mockBatchUpsertMutate.mock.calls[0]?.[0] as {
      libraryId: string;
      operations: Array<{data: Record<string, unknown>}>;
    };
    expect(payload.libraryId).toBe('virtual_user-1');
    expect(payload.operations).toHaveLength(1);
    expect(payload.operations[0]?.data).toMatchObject({
      ownershipStatus: 'unowned',
      readingStatus: 'want_to_read',
    });
  });

  it('rethrows batchUpsert error, shows error toast, and resets isAddingAll', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockBatchUpsertMutate.mockRejectedValueOnce(new Error('Server down'));
    const {result} = renderHook(() => useAddBooks('lib-1'));

    await expect(
      act(async () => {
        await result.current.addBooks([
          {
            title: 'Dune',
            author: 'Frank Herbert',
            isbn: '',
            coverUrl: '',
            publishedDate: '',
          },
        ]);
      }),
    ).rejects.toThrow('Server down');

    expect(result.current.isAddingAll).toBe(false);
    expect(mockToastError).toHaveBeenCalledWith(
      'Failed to save books to library.',
    );
  });

  it('routes destination="staging" additions to staging.stageBooks with uploaded covers, note, and pending count sync', async () => {
    mockStageBooksMutate.mockResolvedValueOnce({
      staged: [{id: 'st-1', title: 'Invisible Cities'}],
      deduplicatedCount: 0,
      pendingStagedCount: 4,
    });
    const onOpenStagingQueue = vi.fn();

    const {result} = renderHook(() =>
      useAddBooks('lib-1', {
        mode: 'library',
        destination: 'staging',
        sourceLabel: 'Bookshop order',
        initialStatus: 'want_to_read',
        onOpenStagingQueue,
      }),
    );

    await act(async () => {
      await result.current.addBooks([
        {
          title: 'Invisible Cities',
          author: 'Italo Calvino',
          coverUrl: 'data:image/jpeg;base64,AAAA',
          isbn: '9780156453806',
          publishedDate: '1972',
        },
      ]);
    });

    expect(mockUploadBase64Image).toHaveBeenCalledTimes(1);
    expect(mockBatchUpsertMutate).not.toHaveBeenCalled();
    expect(mockStageBooksMutate).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      books: [
        expect.objectContaining({
          title: 'Invisible Cities',
          author: 'Italo Calvino',
          isbn: '9780156453806',
          coverUrl: 'https://storage.example.com/covers/uploaded.jpg',
          targetReadingStatus: 'want_to_read',
        }),
      ],
      source: 'ui',
      sourceLabel: 'Bookshop order',
      autoEnrich: true,
    });
    expect(mockSetLibraryPendingStagedCount).toHaveBeenCalledWith(
      expect.anything(),
      'lib-1',
      4,
    );
    expect(mockToastSuccess).toHaveBeenCalledWith(
      'Staged "Invisible Cities" for review!',
      expect.objectContaining({
        action: expect.objectContaining({label: 'Review Queue'}) as unknown,
      }),
    );
  });
});
