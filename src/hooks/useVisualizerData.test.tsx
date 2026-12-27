import type React from 'react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {act, renderHook} from '@testing-library/react';
import {MemoryRouter, useLocation} from 'react-router-dom';
import {
  computeReadingStatusCounts,
  matchesVisualizerStatus,
  normalizeBookReadingStatus,
  parseVisualizerStatusFilter,
  scrollToVisualizerControls,
} from '../components/visualizer/visualizerFilters';
import type {Book} from '../types';
import type {LibraryEnrichmentState} from '../stores/enrichmentLiveStore';
import type {CollectionScopeResult} from './useCollectionScope';
import type * as CollectionScopeModule from './useCollectionScope';
import type {useLibraryEnrichment} from './useLibraryEnrichment';
import {
  useVisualizerCollectionEnrichment,
  useVisualizerData,
  type VisualizerEnrichmentConfig,
} from './useVisualizerData';

type UseLibraryEnrichmentReturn = ReturnType<typeof useLibraryEnrichment>;

const mockUseCollectionScope = vi.hoisted(() =>
  vi.fn<(libraryId: string | undefined) => CollectionScopeResult>(),
);
const mockUseAppPermissions = vi.hoisted(() =>
  vi.fn<() => {hasAiPlan: boolean}>(),
);
const mockUseOnlineStatus = vi.hoisted(() => vi.fn<() => boolean>());
const mockUseLibraryEnrichment = vi.hoisted(() =>
  vi.fn<(libraryId: string | undefined) => UseLibraryEnrichmentReturn>(),
);

vi.mock('./useCollectionScope', async importOriginal => {
  const actual = await importOriginal<typeof CollectionScopeModule>();
  return {
    ...actual,
    useCollectionScope: (libraryId: string | undefined) =>
      mockUseCollectionScope(libraryId),
  };
});

vi.mock('./useAppPermissions', () => ({
  useAppPermissions: () => mockUseAppPermissions(),
}));

vi.mock('./useOnlineStatus', () => ({
  useOnlineStatus: () => mockUseOnlineStatus(),
}));

vi.mock('./useLibraryEnrichment', () => ({
  useLibraryEnrichment: (libraryId: string | undefined) =>
    mockUseLibraryEnrichment(libraryId),
}));

const GEO_CONFIG: VisualizerEnrichmentConfig = {
  canonicalType: 'geo',
  providerKey: 'geo',
  metadataField: 'geo',
  filterPredicate: (b: Book) => !b.geoMetadata,
  successToastMessage: 'Done!',
  errorToastMessage: 'Failed',
};

function makeRouterWrapper(initialEntry: string) {
  return function Wrapper({children}: {children: React.ReactNode}) {
    return (
      <MemoryRouter initialEntries={[initialEntry]}>{children}</MemoryRouter>
    );
  };
}

describe('visualizerFilters pure helpers', () => {
  it('parses, normalizes, matches, and counts reading statuses consistently', () => {
    expect(parseVisualizerStatusFilter('finished')).toBe('finished');
    expect(parseVisualizerStatusFilter('reading')).toBe('reading');
    expect(parseVisualizerStatusFilter('want_to_read')).toBe('want_to_read');
    expect(parseVisualizerStatusFilter('unread')).toBe('unread');
    expect(parseVisualizerStatusFilter('invalid')).toBe('all');
    expect(parseVisualizerStatusFilter(null)).toBe('all');

    expect(normalizeBookReadingStatus('finished')).toBe('finished');
    expect(normalizeBookReadingStatus(undefined)).toBe('unread');

    const books: Array<Pick<Book, 'readingStatus'>> = [
      {readingStatus: 'finished'},
      {readingStatus: 'reading'},
      {readingStatus: 'want_to_read'},
      {readingStatus: undefined},
      {},
    ];

    expect(computeReadingStatusCounts(books)).toEqual({
      all: 5,
      reading: 1,
      finished: 1,
      want_to_read: 1,
      unread: 2,
    });

    expect(matchesVisualizerStatus(books[0], 'all')).toBe(true);
    expect(matchesVisualizerStatus(books[0], 'finished')).toBe(true);
    expect(matchesVisualizerStatus(books[0], 'unread')).toBe(false);
    expect(matchesVisualizerStatus(books[4], 'unread')).toBe(true);
  });

  it('scrolls smoothly to target controls section when present', () => {
    const el = document.createElement('section');
    el.id = 'test-controls-target';
    const scrollIntoView = vi.fn();
    el.scrollIntoView = scrollIntoView;
    document.body.appendChild(el);

    try {
      scrollToVisualizerControls('test-controls-target');
      expect(scrollIntoView).toHaveBeenCalledWith({
        behavior: 'smooth',
        block: 'start',
      });
    } finally {
      document.body.removeChild(el);
    }
  });
});

function makeLiveState(
  libraryId: string,
  overrides: Partial<LibraryEnrichmentState> = {},
): LibraryEnrichmentState {
  return {
    libraryId,
    jobId: null,
    status: 'idle',
    isRunning: false,
    isCancelling: false,
    isVisible: false,
    enrichmentTypes: [],
    headlineLabel: 'Places',
    metrics: {
      percent: 0,
      fraction: 0,
      isIndeterminate: false,
      totalTasks: 0,
      settledTasks: 0,
      enrichedTasks: 0,
      neutralTasks: 0,
      failedTasks: 0,
      totalBooks: 0,
      settledBooks: 0,
      updatedBooks: 0,
      checkedBooks: 0,
      failedBooks: 0,
    },
    stages: [],
    activeStage: null,
    etaSeconds: null,
    etaText: null,
    backpressure: [],
    backpressureNotice: null,
    lockedBookCount: 0,
    skippedLockedBookIds: [],
    startedAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

describe('useVisualizerData & useVisualizerCollectionEnrichment', () => {
  const startEnrichment = vi
    .fn<UseLibraryEnrichmentReturn['startEnrichment']>()
    .mockResolvedValue({
      jobId: 'job-1',
      libraryId: 'lib-1',
      status: 'running',
      enrichmentTypes: ['geo'],
      totalBooks: 2,
      completedBooks: 0,
      failedBooks: 0,
      overwrite: false,
      startedAt: Date.now(),
      updatedAt: Date.now(),
    });
  const triggerEnrichment =
    vi.fn<UseLibraryEnrichmentReturn['triggerEnrichment']>();
  const cancelEnrichment = vi
    .fn<UseLibraryEnrichmentReturn['cancelEnrichment']>()
    .mockResolvedValue(null);
  const dismissBanner = vi.fn<() => void>();
  const refetchShelf = vi.fn<() => Promise<void>>().mockResolvedValue();

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAppPermissions.mockReturnValue({hasAiPlan: true});
    mockUseOnlineStatus.mockReturnValue(true);
    mockUseLibraryEnrichment.mockImplementation(libraryId => ({
      ...makeLiveState(libraryId || ''),
      startEnrichment,
      triggerEnrichment,
      cancelEnrichment,
      dismissBanner,
    }));
    mockUseCollectionScope.mockReturnValue({
      mode: 'library',
      isReadingMode: false,
      libraryId: 'lib-1',
      library: {
        id: 'lib-1',
        name: 'Sterling Place',
        ownerId: 'u1',
        ownerName: 'Nikhil',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      books: [
        {
          id: 'b1',
          libraryId: 'lib-1',
          title: 'Moby Dick',
          author: 'Herman Melville',
          readingStatus: 'finished',
          geoMetadata: {isNonEarth: false, countries: []},
        },
        {
          id: 'b2',
          libraryId: 'lib-1',
          title: 'Middlemarch',
          author: 'George Eliot',
          readingStatus: 'reading',
        },
        {
          id: 'b3',
          libraryId: 'lib-1',
          title: 'Unread Classic',
          author: 'Author C',
        },
      ] as Book[],
      isBooksLoading: false,
      canEdit: true,
      includeWantToRead: false,
      setIncludeWantToRead: vi.fn(),
      readAndReadingCount: 0,
      wantToReadCount: 0,
      refetchShelf,
    });
  });

  it('hydrates common filters from URL, preserves sibling params on update, and resets cleanly', () => {
    const {result} = renderHook(
      () => {
        const data = useVisualizerData({
          libraryId: 'lib-1',
          enrichment: GEO_CONFIG,
        });
        const location = useLocation();
        return {data, search: location.search};
      },
      {
        wrapper: makeRouterWrapper(
          '/library/lib-1/map?genre=Adventure&q=moby&status=finished',
        ),
      },
    );

    expect(result.current.data.searchQuery).toBe('moby');
    expect(result.current.data.statusFilter).toBe('finished');
    expect(result.current.data.activeCommonFilterCount).toBe(2);
    expect(result.current.data.statusCounts).toEqual({
      all: 3,
      reading: 1,
      finished: 1,
      want_to_read: 0,
      unread: 1,
    });
    expect(result.current.data.enrichment.missingCount).toBe(2);
    expect(result.current.data.enrichment.totalBookCount).toBe(3);

    // Zero mount-time startEnrichment writes
    expect(mockUseLibraryEnrichment).toHaveBeenCalledWith('lib-1');
    expect(startEnrichment).not.toHaveBeenCalled();

    act(() => {
      result.current.data.resetCommonFilters();
    });

    expect(result.current.data.searchQuery).toBe('');
    expect(result.current.data.statusFilter).toBe('all');
    expect(result.current.data.activeCommonFilterCount).toBe(0);
    // Sibling page-specific URL parameter (`genre=Adventure`) stays intact
    expect(result.current.search).toBe('?genre=Adventure');

    // Triggering enrichment in library mode starts DAG job directly on missing IDs
    act(() => {
      result.current.data.enrichment.start();
    });
    expect(startEnrichment).toHaveBeenCalledWith({
      enrichmentTypes: ['geo'],
      bookIds: ['b2', 'b3'],
      overwrite: false,
    });
  });

  it('drains multiple enrichable libraries sequentially in Reading Mode and fires onAllEnrichmentComplete at the end', () => {
    const stateByLib = new Map<string, LibraryEnrichmentState>([
      ['lib-a', makeLiveState('lib-a')],
      ['lib-b', makeLiveState('lib-b')],
    ]);

    mockUseLibraryEnrichment.mockImplementation(libraryId => ({
      ...(stateByLib.get(libraryId || '') ?? makeLiveState(libraryId || '')),
      startEnrichment,
      triggerEnrichment,
      cancelEnrichment,
      dismissBanner,
    }));

    const onAllEnrichmentComplete = vi.fn();
    const readingBooks: Book[] = [
      {
        id: 'r1',
        libraryId: 'lib-a',
        title: 'Book A',
        author: 'Author A',
        addedAt: Date.now(),
        canEnrichBook: true,
      },
      {
        id: 'r2',
        libraryId: 'lib-b',
        title: 'Book B',
        author: 'Author B',
        addedAt: Date.now(),
        canEnrichBook: true,
      },
      {
        id: 'r3',
        libraryId: 'lib-readonly',
        title: 'Shared Read-Only Book',
        author: 'Author C',
        addedAt: Date.now(),
        canEnrichBook: false,
      },
    ];

    const {result, rerender} = renderHook(() =>
      useVisualizerCollectionEnrichment({
        books: readingBooks,
        isBooksLoading: false,
        isReadingMode: true,
        libraryId: undefined,
        canEdit: true,
        refetchShelf,
        enrichment: GEO_CONFIG,
        onAllEnrichmentComplete,
      }),
    );

    // Excludes non-enrichable shared library book from missingCount
    expect(result.current.missingCount).toBe(2);
    expect(result.current.totalBookCount).toBe(3);
    expect(result.current.canEdit).toBe(true);

    // Start draining across lib-a then lib-b
    act(() => {
      result.current.start();
    });

    expect(startEnrichment).toHaveBeenLastCalledWith({
      enrichmentTypes: ['geo'],
      bookIds: ['r1'],
      overwrite: false,
    });

    // Completing lib-a advances queue to lib-b without firing final callback yet
    stateByLib.set(
      'lib-a',
      makeLiveState('lib-a', {
        jobId: 'job-a',
        status: 'completed',
        isRunning: false,
        isVisible: true,
        metrics: {
          ...makeLiveState('lib-a').metrics,
          updatedBooks: 1,
        },
      }),
    );
    act(() => {
      rerender();
    });

    expect(refetchShelf).toHaveBeenCalledTimes(1);
    expect(onAllEnrichmentComplete).not.toHaveBeenCalled();
    expect(startEnrichment).toHaveBeenLastCalledWith({
      enrichmentTypes: ['geo'],
      bookIds: ['r2'],
      overwrite: false,
    });

    // Completing lib-b finishes the queue and invokes onAllEnrichmentComplete
    stateByLib.set(
      'lib-b',
      makeLiveState('lib-b', {
        jobId: 'job-b',
        status: 'completed',
        isRunning: false,
        isVisible: true,
      }),
    );
    act(() => {
      rerender();
    });

    expect(refetchShelf).toHaveBeenCalledTimes(2);
    expect(onAllEnrichmentComplete).toHaveBeenCalledTimes(1);
  });
});
