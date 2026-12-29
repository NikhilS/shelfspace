import {renderHook, act} from '@testing-library/react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {useSelection} from './useSelection';
import {toast} from 'sonner';
import type React from 'react';
import {type Book} from '../types';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

const mockBatchUpdateStatus = vi
  .fn<
    (vars: unknown) => Promise<{
      updatedCount: number;
    }>
  >()
  .mockResolvedValue({
    updatedCount: 2,
  });
const mockBatchDeleteBooks = vi
  .fn<(vars: unknown) => Promise<{deletedCount: number}>>()
  .mockResolvedValue({deletedCount: 0});

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      books: {
        list: {
          invalidate: vi.fn(),
          setData: vi.fn(),
          getData: vi.fn(),
        },
        get: {
          setData: vi.fn(),
          getData: vi.fn(),
        },
      },
      readingStates: {
        list: {
          invalidate: vi.fn(),
          setData: vi.fn(),
          getData: vi.fn(),
        },
      },
    }),
    readingStates: {
      batchUpdate: {
        useMutation: (options?: {onSuccess?: () => void}) => ({
          mutate: vi.fn((vars: unknown) => {
            void mockBatchUpdateStatus(vars);
            options?.onSuccess?.();
          }),
          mutateAsync: vi.fn(async (vars: unknown) => {
            const res = await mockBatchUpdateStatus(vars);
            options?.onSuccess?.();
            return res;
          }),
          isPending: false,
        }),
      },
    },
    books: {
      batchDelete: {
        useMutation: (options?: {onSuccess?: () => void}) => ({
          mutateAsync: vi.fn(async (vars: unknown) => {
            const res = await mockBatchDeleteBooks(vars);
            options?.onSuccess?.();
            return res;
          }),
          isPending: false,
        }),
      },
    },
  },
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {retry: false},
    },
  });
  return ({children}: {children: React.ReactNode}) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

describe('useSelection', () => {
  const libraryId = 'lib123';
  const userId = 'user456';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('toggles book selection', () => {
    const {result} = renderHook(() => useSelection(libraryId, userId), {
      wrapper: createWrapper(),
    });
    const mockEvent = {stopPropagation: vi.fn()} as unknown as React.MouseEvent;

    act(() => {
      result.current.toggleBookSelection(mockEvent, 'book1');
    });
    expect(result.current.selectedBooks.has('book1')).toBe(true);

    act(() => {
      result.current.toggleBookSelection(mockEvent, 'book1');
    });
    expect(result.current.selectedBooks.has('book1')).toBe(false);
  });

  it('selects and deselects all books', () => {
    const {result} = renderHook(() => useSelection(libraryId, userId), {
      wrapper: createWrapper(),
    });
    const books = [
      {id: 'book1'} as unknown as Book,
      {id: 'book2'} as unknown as Book,
    ];

    act(() => {
      result.current.toggleAllBooks(books);
    });
    expect(result.current.selectedBooks.size).toBe(2);

    act(() => {
      result.current.toggleAllBooks(books);
    });
    expect(result.current.selectedBooks.size).toBe(0);
  });

  it('clears selection', () => {
    const {result} = renderHook(() => useSelection(libraryId, userId), {
      wrapper: createWrapper(),
    });
    const mockEvent = {stopPropagation: vi.fn()} as unknown as React.MouseEvent;

    act(() => {
      result.current.toggleBookSelection(mockEvent, 'book1');
    });
    expect(result.current.selectedBooks.size).toBe(1);

    act(() => {
      result.current.clearSelection();
    });
    expect(result.current.selectedBooks.size).toBe(0);
  });

  it('handles bulk status change', async () => {
    const {result} = renderHook(() => useSelection(libraryId, userId), {
      wrapper: createWrapper(),
    });
    const mockEvent = {stopPropagation: vi.fn()} as unknown as React.MouseEvent;

    act(() => {
      result.current.toggleBookSelection(mockEvent, 'book1');
      result.current.toggleBookSelection(mockEvent, 'book2');
    });

    await act(async () => {
      await result.current.handleBulkStatusChange('reading');
    });

    expect(mockBatchUpdateStatus).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('Updated status for 2 books');
    expect(result.current.selectedBooks.size).toBe(0);
  });

  it('tags bulk "finished" status updates with readMarker="bulk"', async () => {
    const {result} = renderHook(() => useSelection(libraryId, userId), {
      wrapper: createWrapper(),
    });
    const mockEvent = {stopPropagation: vi.fn()} as unknown as React.MouseEvent;

    act(() => {
      result.current.toggleBookSelection(mockEvent, 'book1');
      result.current.toggleBookSelection(mockEvent, 'book2');
    });

    await act(async () => {
      await result.current.handleBulkStatusChange('finished');
    });

    expect(mockBatchUpdateStatus).toHaveBeenCalledWith({
      libraryId,
      bookIds: ['book1', 'book2'],
      status: 'finished',
      readMarker: 'bulk',
    });
  });
});
