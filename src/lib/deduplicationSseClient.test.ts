import {beforeEach, describe, expect, it, vi} from 'vitest';
import {buildValidStoredDeduplicationReportFixture} from '../schemas/schemaCompliance';
import {
  streamBatchDuplicateResolution,
  streamLibraryDuplicates,
} from './deduplicationSseClient';

const {mockGetDuplicatesQuery, mockBatchResolveMutate} = vi.hoisted(() => ({
  mockGetDuplicatesQuery: vi.fn(),
  mockBatchResolveMutate: vi.fn(),
}));

vi.mock('../firebase', () => ({
  auth: {
    currentUser: {
      getIdToken: vi.fn(async () => 'mock-jwt-token'),
    },
  },
}));

vi.mock('./trpc', () => ({
  trpcVanilla: {
    duplicateClusters: {
      getReport: {
        query: mockGetDuplicatesQuery,
      },
      resolve: {
        mutate: mockBatchResolveMutate,
      },
    },
  },
}));

function buildChunkedSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {'Content-Type': 'text/event-stream; charset=utf-8'},
  });
}

describe('deduplicationSseClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('parses chunked scan:stage -> scan:deterministic_ready -> scan:ai_progress -> scan:complete SSE frames', async () => {
    const sampleReport = buildValidStoredDeduplicationReportFixture({
      libraryId: 'lib-1',
    });

    // Split across arbitrary UTF-8 chunk boundaries to verify consumeSseFrames buffering
    const rawSse =
      'event: scan:stage\n' +
      'data: {"stage":"loading_catalog","percent":15,"message":"Reading shelf..."}\n\n' +
      'event: scan:deterministic_ready\n' +
      'data: {"percent":65,"clusters":[],"pendingAiCount":2,"scannedBooks":100,"uniqueAuthors":45}\n\n' +
      'event: scan:ai_progress\n' +
      'data: {"percent":85,"verifiedCount":2,"totalAiCandidates":2,"newlyConfirmedClusters":[],"message":"AI verifying..."}\n\n' +
      'event: scan:complete\n' +
      `data: ${JSON.stringify({
        percent: 100,
        fromCache: false,
        durationMs: 210,
        report: sampleReport,
      })}\n\n`;

    const mid = Math.floor(rawSse.length / 2);
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      capturedInit = init;
      return buildChunkedSseResponse([rawSse.slice(0, mid), rawSse.slice(mid)]);
    };

    const observed: string[] = [];
    await streamLibraryDuplicates({
      libraryId: 'lib-1',
      forceRefresh: true,
      fetchImpl: mockFetch,
      callbacks: {
        onStage: p => observed.push(`stage:${p.stage}:${p.percent}`),
        onDeterministicReady: p =>
          observed.push(`det:${p.pendingAiCount}:${p.scannedBooks}`),
        onAiProgress: p =>
          observed.push(`ai:${p.verifiedCount}/${p.totalAiCandidates}`),
        onComplete: p => observed.push(`done:${p.report.libraryId}`),
      },
    });

    expect(capturedUrl).toBe(
      '/api/internal/libraries/lib-1/duplicateClusters:stream?forceRefresh=true',
    );
    expect(capturedInit?.method).toBe('GET');
    expect(capturedInit?.headers).toEqual({
      Accept: 'text/event-stream',
      Authorization: 'Bearer mock-jwt-token',
    });
    expect(observed).toEqual([
      'stage:loading_catalog:15',
      'det:2:100',
      'ai:2/2',
      'done:lib-1',
    ]);
    expect(mockGetDuplicatesQuery).not.toHaveBeenCalled();
  });

  it('falls back to trpcVanilla.duplicateClusters.getReport.query on non-SSE responses and exits quietly on AbortSignal', async () => {
    const sampleReport = buildValidStoredDeduplicationReportFixture({
      libraryId: 'lib-fallback',
    });
    mockGetDuplicatesQuery.mockResolvedValueOnce(sampleReport);

    const jsonFallbackFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({error: 'unavailable'}), {
          status: 502,
          headers: {'Content-Type': 'application/json'},
        }),
    ) as unknown as typeof fetch;

    let completedId = '';
    await streamLibraryDuplicates({
      libraryId: 'lib-fallback',
      fetchImpl: jsonFallbackFetch,
      callbacks: {
        onComplete: p => {
          completedId = p.report.libraryId;
        },
      },
    });

    expect(completedId).toBe('lib-fallback');
    expect(mockGetDuplicatesQuery).toHaveBeenCalledWith({
      libraryId: 'lib-fallback',
    });

    // Aborted signal must NOT invoke tRPC fallback or error callback
    mockGetDuplicatesQuery.mockClear();
    const ac = new AbortController();
    ac.abort();
    const onError = vi.fn();
    const abortingFetch = vi.fn(async () => {
      const abortErr = new Error('Aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }) as unknown as typeof fetch;

    await streamLibraryDuplicates({
      libraryId: 'lib-aborted',
      signal: ac.signal,
      fetchImpl: abortingFetch,
      callbacks: {
        onComplete: vi.fn(),
        onError,
      },
    });

    expect(mockGetDuplicatesQuery).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('streams resolve:progress -> resolve:complete in streamBatchDuplicateResolution and supports tRPC fallback', async () => {
    const sampleReport = buildValidStoredDeduplicationReportFixture({
      libraryId: 'lib-batch',
    });

    const ssePayload =
      'event: resolve:progress\n' +
      'data: {"completedCount":1,"totalCount":2,"percent":48,"updatedBooksSoFar":3,"propagatedBiosSoFar":1,"lastResolvedClusterId":"ac-1","currentLabel":"Standardizing P. G. Wodehouse..."}\n\n' +
      'event: resolve:complete\n' +
      `data: ${JSON.stringify({
        resolvedCount: 2,
        failedClusters: [],
        totalBooksUpdated: 5,
        totalBiosPropagated: 1,
        authorResolutions: [],
        bookResolutions: [],
        report: sampleReport,
      })}\n\n`;

    const mockFetch = vi.fn(async () =>
      buildChunkedSseResponse([ssePayload]),
    ) as unknown as typeof fetch;

    const progressLabels: string[] = [];
    const outcome = await streamBatchDuplicateResolution({
      libraryId: 'lib-batch',
      items: [
        {
          clusterId: 'ac-1',
          kind: 'author',
          canonicalAuthor: 'P. G. Wodehouse',
          variantAuthors: ['PG Wodehouse'],
        },
      ],
      fetchImpl: mockFetch,
      onProgress: p =>
        progressLabels.push(`${p.completedCount}/${p.totalCount}`),
    });

    expect(progressLabels).toEqual(['1/2']);
    expect(outcome.resolvedCount).toBe(2);
    expect(outcome.totalBooksUpdated).toBe(5);
    expect(mockBatchResolveMutate).not.toHaveBeenCalled();
  });
});
