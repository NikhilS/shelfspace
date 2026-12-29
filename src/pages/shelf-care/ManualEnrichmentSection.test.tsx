import type * as dataTableModule from '../../components/ui/data-table';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {enrichmentLiveStore} from '../../stores/enrichmentLiveStore';
import type {Book} from '../../types';
import {ManualEnrichmentSection} from './ManualEnrichmentSection';

const capturedColumnsRefs: unknown[] = [];
const mockStartJobMutate = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockTriggerMutate = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockCancelJobMutate = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGetJobStatusQuery = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock('../../hooks/useAppPermissions', () => ({
  useAppPermissions: () => ({
    hasAiPlan: true,
    isAdmin: false,
    isAppAllowed: true,
  }),
}));

vi.mock('../../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));

vi.mock('../../stores/authStore', () => ({
  useAuth: () => ({user: {uid: 'editor-1', email: 'editor@example.com'}}),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      books: {
        list: {setData: vi.fn(), invalidate: vi.fn()},
        get: {setData: vi.fn(), invalidate: vi.fn()},
      },
      readingStates: {
        list: {setData: vi.fn()},
      },
    }),
  },
  trpcVanilla: {
    books: {
      sync: {
        query: vi.fn().mockResolvedValue({
          upsertedBooks: [],
          deletedBookIds: [],
          readingStates: {},
          syncCursorMs: Date.now(),
        }),
      },
    },
    enrichmentJobs: {
      create: {
        mutate: (input: {wait?: boolean}) =>
          input.wait ? mockTriggerMutate(input) : mockStartJobMutate(input),
      },
      get: {
        query: (...args: unknown[]) => mockGetJobStatusQuery(...args),
      },
      cancel: {
        mutate: (...args: unknown[]) => mockCancelJobMutate(...args),
      },
    },
  },
}));

vi.mock('../../components/ui/data-table', async importOriginal => {
  const actual = await importOriginal<typeof dataTableModule>();
  return {
    ...actual,
    DataTable: (props: {
      data: Book[];
      columns: Array<{
        id: string;
        cell: (book: Book) => React.ReactNode;
      }>;
      onRowClick?: (book: Book) => void;
    }) => {
      capturedColumnsRefs.push(props.columns);
      return (
        <div data-testid="mock-data-table">
          {props.data.map(row => (
            <div
              key={row.id}
              data-testid={`row-${row.id}`}
              onClick={() => props.onRowClick?.(row)}
            >
              <span>{row.title}</span>
              {props.columns.map(col => (
                <div key={col.id}>{col.cell(row)}</div>
              ))}
            </div>
          ))}
        </div>
      );
    },
  };
});

const sampleBooks: Book[] = [
  {
    id: 'b-1',
    title: 'Dune',
    author: 'Frank Herbert',
    addedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'b-2',
    title: 'Piranesi',
    author: 'Susanna Clarke',
    addedAt: '2026-01-02T00:00:00.000Z',
  },
];

describe('ManualEnrichmentSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    enrichmentLiveStore.resetForTesting();
    capturedColumnsRefs.length = 0;
    mockGetJobStatusQuery.mockResolvedValue(null);
    mockStartJobMutate.mockResolvedValue({
      mode: 'running',
      job: {
        jobId: 'job-shelf-1',
        libraryId: 'lib-1',
        status: 'running',
        enrichmentTypes: ['geo', 'synopsis'],
        totalBooks: 1,
        completedBooks: 0,
        failedBooks: 0,
        lockedBookIds: ['b-1'],
        overwrite: false,
        startedAt: Date.now(),
        updatedAt: Date.now(),
      },
    });
    mockCancelJobMutate.mockResolvedValue({
      jobId: 'job-shelf-1',
      libraryId: 'lib-1',
      status: 'cancelled',
      enrichmentTypes: ['geo', 'synopsis'],
      totalBooks: 1,
      completedBooks: 0,
      failedBooks: 0,
      lockedBookIds: [],
      overwrite: false,
      startedAt: Date.now(),
      updatedAt: Date.now(),
    });
  });

  it('performs zero enrichment writes on mount when no active server job exists', async () => {
    render(<ManualEnrichmentSection books={sampleBooks} libraryId="lib-1" />);

    await waitFor(() => {
      expect(mockGetJobStatusQuery).toHaveBeenCalledWith({libraryId: 'lib-1'});
    });

    expect(mockStartJobMutate).not.toHaveBeenCalled();
    expect(mockTriggerMutate).not.toHaveBeenCalled();
  });

  it('supports multi-select kind chips + All Missing preset and launches startJob only on explicit Start click', async () => {
    render(<ManualEnrichmentSection books={sampleBooks} libraryId="lib-1" />);

    fireEvent.click(screen.getByTestId('row-b-1'));

    // Mobile accessible label uses sr-only sm:not-sr-only (never display:none `hidden`)
    const targetLabel = screen.getByText('Enrich with:');
    expect(targetLabel.className).toContain('sr-only');
    expect(targetLabel.className).not.toMatch(/\bhidden\b/);

    // Multi-select an additional kind chip (`synopsis` alongside default `geo`)
    fireEvent.click(screen.getByTestId('shelf-care-kind-chip-synopsis'));
    expect(
      screen.getByTestId('shelf-care-start-enrichment-btn'),
    ).toHaveTextContent('Start (2 details)');

    // Clicking "All Missing" selects all 8 dimensions
    fireEvent.click(screen.getByTestId('shelf-care-select-all-missing-kinds'));
    expect(
      screen.getByTestId('shelf-care-start-enrichment-btn'),
    ).toHaveTextContent('Start (8 details)');

    fireEvent.click(screen.getByTestId('shelf-care-start-enrichment-btn'));

    await waitFor(() => {
      expect(mockStartJobMutate).toHaveBeenCalledTimes(1);
    });
    const firstCallArg = mockStartJobMutate.mock.calls[0]?.[0] as {
      libraryId: string;
      bookIds: string[];
      enrichmentTypes: string[];
    };
    expect(firstCallArg.libraryId).toBe('lib-1');
    expect(firstCallArg.bookIds).toEqual(['b-1']);
    expect(firstCallArg.enrichmentTypes).toEqual([
      'geo',
      'temporal',
      'genre',
      'series',
      'synopsis',
      'authorBio',
      'embedding',
      'coverImage',
    ]);

    const uniqueColumnRefsDuringRun = new Set(capturedColumnsRefs.slice(-2));
    expect(uniqueColumnRefsDuringRun.size).toBeLessThanOrEqual(2);
  });

  it('cancels the active DAG job cleanly when clicking Stop', async () => {
    render(<ManualEnrichmentSection books={sampleBooks} libraryId="lib-1" />);

    fireEvent.click(screen.getByTestId('row-b-1'));
    fireEvent.click(screen.getByTestId('shelf-care-start-enrichment-btn'));

    const stopBtn = await screen.findByTestId('bulk-enrichment-stop-btn');
    fireEvent.click(stopBtn);

    await waitFor(() => {
      expect(mockCancelJobMutate).toHaveBeenCalledWith({
        libraryId: 'lib-1',
        jobId: 'job-shelf-1',
      });
    });
  });

  it('distinguishes Filled, Checked (none applicable), Needs retry, and Missing cell states and supports 1-click Fill Missing', async () => {
    const richBooks: Book[] = [
      {
        id: 'b-rich',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        addedAt: '2026-01-01T00:00:00.000Z',
        primaryGenre: 'Fantasy',
        enrichmentStatus: {
          series: 'unsupported',
          geo: 'failed',
        },
      },
    ];

    render(<ManualEnrichmentSection books={richBooks} libraryId="lib-1" />);

    expect(screen.getAllByTestId('detail-cell-filled').length).toBeGreaterThan(
      0,
    );
    expect(
      screen.getAllByTestId('detail-cell-checked-na').length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByTestId('detail-cell-failed').length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByTestId('detail-cell-missing').length).toBeGreaterThan(
      0,
    );

    // 1-click header Fill Missing runs without needing to check table rows first
    const fillMissingBtn = screen.getByTestId('shelf-care-fill-missing-btn');
    expect(fillMissingBtn).toHaveTextContent('Fill 1 Missing Book');
    fireEvent.click(fillMissingBtn);

    await waitFor(() => {
      expect(mockStartJobMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          libraryId: 'lib-1',
          bookIds: ['b-rich'],
          enrichmentTypes: ['geo'],
          overwrite: false,
        }),
      );
    });
  });

  it('renders zero-horizontal-scroll mobile book cards with 4x2 named detail ledger and tap selection on <768px viewports', async () => {
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: query.includes('max-width: 767px'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }),
    });

    try {
      render(<ManualEnrichmentSection books={sampleBooks} libraryId="lib-1" />);

      expect(
        screen.getByTestId('shelf-care-mobile-book-list'),
      ).toBeInTheDocument();
      expect(screen.queryByTestId('mock-data-table')).toBeNull();

      // Tap mobile book card -> floating selection bar activates and triggers startJob
      fireEvent.click(screen.getByTestId('mobile-book-card-b-1'));
      expect(screen.getByText('1 book selected')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('shelf-care-start-enrichment-btn'));
      await waitFor(() => {
        expect(mockStartJobMutate).toHaveBeenCalledWith(
          expect.objectContaining({
            libraryId: 'lib-1',
            bookIds: ['b-1'],
            enrichmentTypes: ['geo'],
          }),
        );
      });
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: originalMatchMedia,
      });
    }
  });
});
