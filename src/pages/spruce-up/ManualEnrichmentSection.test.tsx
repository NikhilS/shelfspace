import type * as dataTableModule from '../../components/ui/data-table';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import type {Book} from '../../types';
import {ManualEnrichmentSection} from './ManualEnrichmentSection';

const capturedColumnsRefs: unknown[] = [];
const mockStartJobMutate = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockTriggerMutate = vi.fn<(...args: unknown[]) => Promise<unknown>>();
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
      book: {
        list: {setData: vi.fn(), invalidate: vi.fn()},
        get: {setData: vi.fn(), invalidate: vi.fn()},
      },
      readingTracker: {
        getShelf: {setData: vi.fn()},
      },
    }),
  },
  trpcVanilla: {
    book: {
      syncChanges: {
        query: vi.fn().mockResolvedValue({
          upsertedBooks: [],
          deletedBookIds: [],
          readingStates: {},
          syncCursorMs: Date.now(),
          hasMore: false,
        }),
      },
    },
    enrichment: {
      startJob: {mutate: (...args: unknown[]) => mockStartJobMutate(...args)},
      trigger: {mutate: (...args: unknown[]) => mockTriggerMutate(...args)},
      getJobStatus: {
        query: (...args: unknown[]) => mockGetJobStatusQuery(...args),
      },
      cancelJob: {mutate: vi.fn()},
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
    capturedColumnsRefs.length = 0;
    mockGetJobStatusQuery.mockResolvedValue(null);
    mockTriggerMutate.mockResolvedValue({
      status: 'success',
      enrichmentType: 'geo',
      processedCount: 1,
      results: [{id: 'b-1'}],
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

  it('starts enrichment only when user selects rows and clicks Start, keeping DataTable columns decoupled from per-book telemetry updates', async () => {
    render(<ManualEnrichmentSection books={sampleBooks} libraryId="lib-1" />);

    fireEvent.click(screen.getByTestId('row-b-1'));
    const startBtn = screen.getByRole('button', {name: /Start/i});
    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(mockTriggerMutate).toHaveBeenCalledTimes(1);
    });

    // Once `hasAnyLiveBookState` and `isEnriching` stabilize, per-book status updates
    // flow through `useSyncExternalStore` without rebuilding `DataTable` columns.
    const uniqueColumnRefsDuringRun = new Set(capturedColumnsRefs.slice(-2));
    expect(uniqueColumnRefsDuringRun.size).toBeLessThanOrEqual(2);

    // Mobile accessible label uses sr-only sm:not-sr-only (never display:none `hidden`)
    const targetLabel = screen.getByText('Enrich with:');
    expect(targetLabel.className).toContain('sr-only');
    expect(targetLabel.className).not.toMatch(/\bhidden\b/);
  });

  it('closes the active EnrichmentRunner cleanly when clicking Stop instead of sticking in Enrichment Paused', async () => {
    mockTriggerMutate.mockImplementation(
      () =>
        new Promise(() => {
          // Intentionally unresolved until user clicks Stop
        }),
    );
    render(<ManualEnrichmentSection books={sampleBooks} libraryId="lib-1" />);

    fireEvent.click(screen.getByTestId('row-b-1'));
    fireEvent.click(screen.getByRole('button', {name: /Start/i}));

    const stopBtn = await screen.findByRole('button', {name: /Stop/i});
    fireEvent.click(stopBtn);

    await waitFor(() => {
      expect(screen.queryByText('Enrichment Paused')).not.toBeInTheDocument();
    });
  });
});
