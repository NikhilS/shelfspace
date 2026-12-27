import {act, renderHook} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {Book} from '../../types';

const mockUseAppPermissions = vi.fn<() => unknown>();
const mockGetAuthHeaders = vi.fn<() => Promise<Record<string, string>>>();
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

vi.mock('../../lib/reading-status-cache', () => ({
  commitBookUpsertDelta: (...args: unknown[]) =>
    mockCommitBookUpsertDelta(...args),
}));

vi.mock('../../lib/trpc', () => ({
  getAuthHeaders: () => mockGetAuthHeaders(),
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
      getJobStatus: {
        query: vi.fn().mockResolvedValue(null),
      },
    },
    book: {
      get: {
        query: (...args: unknown[]) => mockBookGetQuery(...args),
      },
    },
  },
}));

import {enrichmentLiveStore} from '../../stores/enrichmentLiveStore';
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

  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    enrichmentLiveStore.resetForTesting();
    mockGetAuthHeaders.mockResolvedValue({});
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
    globalThis.fetch = originalFetch;
  });

  it('generates catchup insight and resets activeInsight on error', async () => {
    const {result} = renderHook(() => useBookInsights('lib-1', baseBook, true));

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
      useBookInsights('lib-1', baseBook, false),
    );
    await act(async () => {
      await readOnly.result.current.triggerManualEnrichment('synopsis');
    });
    expect(mockEnrichmentTriggerMutate).not.toHaveBeenCalled();

    const editable = renderHook(() => useBookInsights('lib-1', baseBook, true));
    await act(async () => {
      await editable.result.current.triggerManualEnrichment('synopsis');
    });

    expect(mockEnrichmentTriggerMutate).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      enrichmentTypes: ['synopsis'],
      bookIds: ['book-1'],
    });
    expect(mockCommitBookUpsertDelta).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        libraryId: 'lib-1',
        bookCountDelta: 0,
      }),
    );
    expect(mockToastSuccess).toHaveBeenCalledWith('Summary updated!');
  });

  it('performs zero mount-time enrichment writes for missing synopsis/bio and supports 1-click triggerMissingDetails', async () => {
    vi.useFakeTimers();
    const unenrichedBook: Book = {
      ...baseBook,
      enrichmentStatus: {},
    };

    const {result} = renderHook(() =>
      useBookInsights('lib-1', unenrichedBook, true),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    // Policy 5: zero silent view-mount enrichment RPCs
    expect(mockEnrichmentTriggerMutate).not.toHaveBeenCalled();

    // Explicit 1-click CTA triggers both missing synopsis and authorBio in one unified multi-kind DAG call
    await act(async () => {
      await result.current.triggerMissingDetails();
    });
    expect(mockEnrichmentTriggerMutate).toHaveBeenCalledTimes(1);
    expect(mockEnrichmentTriggerMutate).toHaveBeenCalledWith({
      libraryId: 'lib-1',
      enrichmentTypes: ['synopsis', 'authorBio'],
      bookIds: ['book-1'],
    });
  });

  it('scopes loading spinners and insight state per bookId so swiping never bleeds spinners across books', async () => {
    let resolveEnrich: (value: unknown) => void;
    mockEnrichmentTriggerMutate.mockReturnValueOnce(
      new Promise(resolve => {
        resolveEnrich = resolve;
      }),
    );

    const bookA: Book = {...baseBook, id: 'book-a', title: 'Book A'};
    const bookB: Book = {...baseBook, id: 'book-b', title: 'Book B'};

    const {result, rerender} = renderHook(
      ({book}: {book: Book}) => useBookInsights('lib-1', book, true),
      {initialProps: {book: bookA}},
    );

    let pendingPromise: Promise<void>;
    act(() => {
      pendingPromise = result.current.triggerManualEnrichment('synopsis');
    });
    expect(result.current.isEnrichingSynopsis).toBe(true);

    // Swipe to bookB while bookA enrichment is in-flight -> bookB spinner MUST be false
    rerender({book: bookB});
    expect(result.current.isEnrichingSynopsis).toBe(false);

    // Swipe back to bookA -> bookA still shows its in-flight spinner until resolved
    rerender({book: bookA});
    expect(result.current.isEnrichingSynopsis).toBe(true);

    resolveEnrich!({processedCount: 1});
    await act(async () => {
      await pendingPromise;
    });
    expect(result.current.isEnrichingSynopsis).toBe(false);
  });

  it('streams progressive SSE chunks from /api/ai/book-insights/stream without invoking the tRPC fallback', async () => {
    mockGetAuthHeaders.mockResolvedValue({Authorization: 'Bearer test-jwt'});
    const encoder = new TextEncoder();
    const sseStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'event: chunk\ndata: {"text":"The House holds infinite "}\n\n',
          ),
        );
        controller.enqueue(
          encoder.encode(
            'event: chunk\ndata: {"text":"statues and tides."}\n\nevent: done\ndata: {"ok":true}\n\n',
          ),
        );
        controller.close();
      },
    });
    globalThis.fetch = vi.fn(
      async () =>
        new Response(sseStream, {
          status: 200,
          headers: {'Content-Type': 'text/event-stream; charset=utf-8'},
        }),
    );

    const {result} = renderHook(() => useBookInsights('lib-1', baseBook, true));
    await act(async () => {
      await result.current.handleGenerateInsight('catchup');
    });

    expect(result.current.activeInsight).toBe('catchup');
    expect(result.current.insightContent).toBe(
      'The House holds infinite statues and tides.',
    );
    expect(result.current.isGeneratingInsight).toBe(false);
    expect(mockGenerateInsightsMutateAsync).not.toHaveBeenCalled();
  });

  it('falls back cleanly to trpc.gemini.generateBookInsights when SSE endpoint returns non-OK', async () => {
    mockGetAuthHeaders.mockResolvedValue({Authorization: 'Bearer test-jwt'});
    globalThis.fetch = vi.fn(
      async () => new Response('Unavailable', {status: 503}),
    );
    mockGenerateInsightsMutateAsync.mockResolvedValueOnce(
      'Fallback literary recommendations.',
    );

    const {result} = renderHook(() => useBookInsights('lib-1', baseBook, true));
    await act(async () => {
      await result.current.handleGenerateInsight('similar');
    });

    expect(mockGenerateInsightsMutateAsync).toHaveBeenCalledWith({
      title: 'Dune',
      author: 'Frank Herbert',
      type: 'similar',
    });
    expect(result.current.insightContent).toBe(
      'Fallback literary recommendations.',
    );
    expect(result.current.isGeneratingInsight).toBe(false);
  });
});
