import {act, renderHook} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {Book} from '../../types';

const mockUseAppPermissions = vi.fn<() => unknown>();
const mockGenerateInsightsMutateAsync =
  vi.fn<(...args: unknown[]) => unknown>();
const mockEnrichmentTriggerMutate = vi.fn<(...args: unknown[]) => unknown>();
const mockBookGetQuery = vi.fn<(...args: unknown[]) => unknown>();
const mockBookGetInvalidate = vi
  .fn<(...args: unknown[]) => Promise<void>>()
  .mockResolvedValue(undefined);
const mockBookListInvalidate = vi
  .fn<(...args: unknown[]) => Promise<void>>()
  .mockResolvedValue(undefined);
const mockCommitBookUpsertDelta = vi.fn<(...args: unknown[]) => unknown>();
const mockToastSuccess = vi.fn<(...args: unknown[]) => unknown>();
const mockToastInfo = vi.fn<(...args: unknown[]) => unknown>();
const mockToastError = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    info: (...args: unknown[]) => mockToastInfo(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

vi.mock('../../hooks/useAppPermissions', () => ({
  useAppPermissions: () => mockUseAppPermissions(),
}));

vi.mock('../../lib/readingStatusCache', () => ({
  commitBookUpsertDelta: (...args: unknown[]) =>
    mockCommitBookUpsertDelta(...args),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      book: {
        get: {invalidate: mockBookGetInvalidate},
        list: {invalidate: mockBookListInvalidate},
      },
    }),
    gemini: {
      generateBookInsights: {
        useMutation: () => ({
          mutateAsync: (...args: unknown[]) =>
            mockGenerateInsightsMutateAsync(...args),
        }),
      },
    },
  },
  trpcVanilla: {
    enrichment: {
      trigger: {
        mutate: (...args: unknown[]) => mockEnrichmentTriggerMutate(...args),
      },
    },
    book: {
      get: {
        query: (...args: unknown[]) => mockBookGetQuery(...args),
      },
    },
  },
}));

import {useBookInsights} from './useBookInsights';

describe('useBookInsights', () => {
  const baseBook: Book = {
    id: 'book-1',
    title: 'Dune',
    author: 'Frank Herbert',
    subgenres: [],
    isCustomPrimary: false,
    format: 'physical',
    addedBy: 'user-1',
    addedAt: '2026-01-01T00:00:00.000Z',
    enrichmentStatus: {
      synopsis: 'completed',
      authorBio: 'completed',
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAppPermissions.mockReturnValue({hasAiPlan: true});
    mockGenerateInsightsMutateAsync.mockResolvedValue(
      'Previously on Arrakis...',
    );
    mockEnrichmentTriggerMutate.mockResolvedValue({processedCount: 1});
    mockBookGetQuery.mockResolvedValue({
      ...baseBook,
      synopsis: 'Updated synopsis from server.',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('generates catchup insight and resets activeInsight on error', async () => {
    const {result} = renderHook(() =>
      useBookInsights('lib-1', baseBook, true, true),
    );

    await act(async () => {
      await result.current.handleGenerateInsight('catchup');
    });

    expect(result.current.activeInsight).toBe('catchup');
    expect(result.current.insightContent).toBe('Previously on Arrakis...');
    expect(result.current.isGeneratingInsight).toBe(false);

    mockGenerateInsightsMutateAsync.mockRejectedValueOnce(new Error('AI fail'));
    await act(async () => {
      await result.current.handleGenerateInsight('similar');
    });

    expect(result.current.activeInsight).toBeNull();
    expect(mockToastError).toHaveBeenCalledWith(
      'Failed to generate insights. Please try again.',
    );
  });

  it('triggers manual synopsis enrichment, hydrates fresh book delta, and respects canEdit=false guard', async () => {
    const readOnly = renderHook(() =>
      useBookInsights('lib-1', baseBook, false, true),
    );
    await act(async () => {
      await readOnly.result.current.triggerManualEnrichment('synopsis');
    });
    expect(mockEnrichmentTriggerMutate).not.toHaveBeenCalled();

    const editable = renderHook(() =>
      useBookInsights('lib-1', baseBook, true, true),
    );
    await act(async () => {
      await editable.result.current.triggerManualEnrichment('synopsis');
    });

    expect(mockEnrichmentTriggerMutate).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      enrichmentType: 'synopsis',
      bookIds: ['book-1'],
    });
    expect(mockCommitBookUpsertDelta).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        libraryId: 'lib-1',
        bookCountDelta: 0,
      }),
    );
    expect(mockToastSuccess).toHaveBeenCalledWith('Synopsis updated!');
  });

  it('schedules auto-enrichment after 1200ms for missing synopsis and cancels cleanly on unmount', async () => {
    vi.useFakeTimers();
    const unenrichedBook: Book = {
      ...baseBook,
      enrichmentStatus: {},
    };

    const first = renderHook(() =>
      useBookInsights('lib-1', unenrichedBook, true, true),
    );
    // Unmount before 1200ms timer fires -> should cancel without calling API
    first.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(mockEnrichmentTriggerMutate).not.toHaveBeenCalled();

    // Mount and let timer elapse
    renderHook(() => useBookInsights('lib-1', unenrichedBook, true, true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1300);
    });
    expect(mockEnrichmentTriggerMutate).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      enrichmentType: 'synopsis',
      bookIds: ['book-1'],
    });
  });
});
