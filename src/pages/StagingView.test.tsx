import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {StagingView} from './StagingView';
import {parseQuickStageLines} from './staging/QuickStageDialog';
import type {StoredStagedBookDoc} from '../types';

const mockStageBooksMutate = vi.fn();
const mockBatchUpdateMutate = vi.fn();
const mockApproveMutate = vi.fn();
const mockDeleteResolvedMutate = vi.fn();

let mockStagedListData: {
  stagedBooks: StoredStagedBookDoc[];
  counts: {
    pending: number;
    duplicates: number;
    approved: number;
    rejected: number;
  };
  pendingStagedCount: number;
} = {
  stagedBooks: [],
  counts: {pending: 0, duplicates: 0, approved: 0, rejected: 0},
  pendingStagedCount: 0,
};

const mockStagingListSetData = vi.fn();

vi.mock('../stores/authStore', () => ({
  useAuth: () => ({
    user: {uid: 'user-1', email: 'curator@example.com', displayName: 'Curator'},
    logOut: vi.fn(),
  }),
}));

vi.mock('../hooks/useLibraryData', () => ({
  useLibraryData: () => ({
    library: {
      id: 'lib-1',
      name: 'Studio Archive',
      ownerId: 'user-1',
      access: {'curator@example.com': 'owner'},
      bookCount: 12,
      pendingStagedCount: 2,
    },
    books: [
      {
        id: 'live-book-1',
        libraryId: 'lib-1',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        isbn: '9781635575637',
      },
    ],
    isLoading: false,
    isBooksLoading: false,
    isSyncing: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      stagedBooks: {
        list: {
          setData: (...args: unknown[]): unknown =>
            mockStagingListSetData(...args),
          invalidate: vi.fn(),
        },
      },
      books: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        get: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
      libraries: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        get: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
      readingStates: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
    }),
    stagedBooks: {
      list: {
        useQuery: () => ({
          data: mockStagedListData,
          isLoading: false,
          isError: false,
          error: null,
          refetch: vi.fn(),
        }),
      },
    },
  },
  trpcVanilla: {
    stagedBooks: {
      batchCreate: {
        mutate: (...args: unknown[]): unknown => mockStageBooksMutate(...args),
      },
      batchUpdate: {
        mutate: (...args: unknown[]): unknown => mockBatchUpdateMutate(...args),
      },
      batchApprove: {
        mutate: (...args: unknown[]): unknown => mockApproveMutate(...args),
      },
      purge: {
        mutate: (...args: unknown[]): unknown =>
          mockDeleteResolvedMutate(...args),
      },
    },
    catalog: {
      search: {
        query: vi.fn().mockResolvedValue({
          books: [],
          libraryMatches: [],
        }),
      },
    },
  },
}));

function buildStagedFixture(
  overrides: Partial<StoredStagedBookDoc> & {id: string; title: string},
): StoredStagedBookDoc {
  return {
    id: overrides.id,
    title: overrides.title,
    author: overrides.author ?? 'Italo Calvino',
    isbn: overrides.isbn ?? '9780156453806',
    publishedDate: overrides.publishedDate ?? '1972',
    pageCount: overrides.pageCount ?? 165,
    primaryGenre: overrides.primaryGenre ?? 'Literary Fiction',
    format: overrides.format ?? 'physical',
    status: overrides.status ?? 'pending',
    source: overrides.source ?? 'ui',
    sourceLabel: overrides.sourceLabel,
    enrichmentStatus: overrides.enrichmentStatus ?? 'enriched',
    duplicateMatch: overrides.duplicateMatch ?? null,
    stagedByUid: 'user-1',
    stagedByName: 'Curator',
    promotedBookId: overrides.promotedBookId,
    resolvedAt: overrides.resolvedAt,
    createdAt: overrides.createdAt ?? '2026-12-17T10:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-17T10:00:00.000Z',
  };
}

function renderStagingView(initialUrl = '/library/lib-1/staging') {
  const queryClient = new QueryClient({
    defaultOptions: {queries: {retry: false}},
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialUrl]}>
        <Routes>
          <Route path="/library/:id/staging" element={<StagingView />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('StagingView & QuickStageDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStagedListData = {
      stagedBooks: [
        buildStagedFixture({
          id: 'staged-1',
          title: 'Invisible Cities',
          author: 'Italo Calvino',
          sourceLabel: 'Bookshop order',
        }),
        buildStagedFixture({
          id: 'staged-2',
          title: 'Piranesi',
          author: 'Susanna Clarke',
          isbn: '9781635575637',
          duplicateMatch: {
            matchedEntityType: 'live_book',
            matchedBookId: 'live-book-1',
            matchedTitle: 'Piranesi',
            matchedAuthor: 'Susanna Clarke',
            matchReason: 'isbn',
          },
        }),
        buildStagedFixture({
          id: 'staged-3',
          title: 'The Rings of Saturn',
          author: 'W.G. Sebald',
          status: 'approved',
          promotedBookId: 'promoted-99',
          resolvedAt: '2026-12-17T12:00:00.000Z',
        }),
      ],
      counts: {pending: 2, duplicates: 1, approved: 1, rejected: 0},
      pendingStagedCount: 2,
    };
  });

  it('parses ISBNs and Title-Author lines cleanly in parseQuickStageLines', () => {
    const parsed = parseQuickStageLines(
      '978-0-14-044913-6\nThe Rings of Saturn — W.G. Sebald\nInvisible Cities by Italo Calvino\nSolaris',
    );
    expect(parsed).toEqual([
      {isbn: '9780140449136'},
      {title: 'The Rings of Saturn', author: 'W.G. Sebald'},
      {title: 'Invisible Cities', author: 'Italo Calvino'},
      {title: 'Solaris'},
    ]);
  });

  it('renders pending staged items, duplicate warnings, and filters across tabs and search', () => {
    renderStagingView();

    expect(
      screen.getByRole('heading', {name: 'Staging Queue'}),
    ).toBeInTheDocument();
    expect(screen.getByText('Invisible Cities')).toBeInTheDocument();
    expect(screen.getByText('Bookshop order')).toBeInTheDocument();

    // Duplicate warning callout on staged-2
    expect(screen.getByTestId('duplicate-warning-staged-2')).toHaveTextContent(
      'Possible duplicate already on shelf',
    );
    expect(screen.getByTestId('approve-staged-staged-2')).toHaveTextContent(
      'Approve Anyway',
    );

    // Filter to Possible Duplicates tab
    fireEvent.click(screen.getByTestId('staging-tab-duplicates'));
    expect(screen.queryByText('Invisible Cities')).not.toBeInTheDocument();
    expect(screen.getByTestId('staged-book-card-staged-2')).toBeInTheDocument();

    // Filter to Recently Resolved tab
    fireEvent.click(screen.getByTestId('staging-tab-resolved'));
    expect(screen.getByText('The Rings of Saturn')).toBeInTheDocument();
    expect(screen.getByText('View on Shelf')).toBeInTheDocument();

    // Back to Needs Review and filter via search input
    fireEvent.click(screen.getByTestId('staging-tab-pending'));
    fireEvent.change(screen.getByTestId('staging-search-input'), {
      target: {value: 'Bookshop order'},
    });
    expect(screen.getByText('Invisible Cities')).toBeInTheDocument();
    expect(
      screen.queryByTestId('staged-book-card-staged-2'),
    ).not.toBeInTheDocument();
  });

  it('supports single approve, batch select + batch reject, and editing a draft', async () => {
    mockApproveMutate.mockResolvedValueOnce({
      approvedIds: ['staged-1'],
      promotedBooks: [
        {
          id: 'new-live-1',
          libraryId: 'lib-1',
          title: 'Invisible Cities',
          author: 'Italo Calvino',
        },
      ],
      pendingStagedCount: 1,
    });
    mockBatchUpdateMutate
      .mockResolvedValueOnce({
        stagedBooks: [
          buildStagedFixture({
            id: 'staged-1',
            title: 'Invisible Cities (Deluxe)',
            author: 'Italo Calvino',
          }),
        ],
        pendingStagedCount: 2,
      })
      .mockResolvedValueOnce({
        stagedBooks: [
          buildStagedFixture({
            id: 'staged-1',
            title: 'Invisible Cities',
            status: 'rejected',
          }),
          buildStagedFixture({
            id: 'staged-2',
            title: 'Piranesi',
            status: 'rejected',
          }),
        ],
        pendingStagedCount: 0,
      });

    renderStagingView();

    // Single approve
    fireEvent.click(screen.getByTestId('approve-staged-staged-1'));
    await waitFor(() => {
      expect(mockApproveMutate).toHaveBeenCalledWith({
        libraryId: 'lib-1',
        stagedBookIds: ['staged-1'],
      });
    });

    // Edit draft dialog -> Save Draft
    fireEvent.click(screen.getByTestId('edit-staged-staged-1'));
    const titleInput = await screen.findByLabelText('Title');
    fireEvent.change(titleInput, {
      target: {value: 'Invisible Cities (Deluxe)'},
    });
    fireEvent.click(screen.getByTestId('save-staged-draft-btn'));
    await waitFor(() => {
      expect(mockBatchUpdateMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          libraryId: 'lib-1',
          items: [
            expect.objectContaining({
              stagedBookId: 'staged-1',
              updates: expect.objectContaining({
                title: 'Invisible Cities (Deluxe)',
              }) as unknown,
            }),
          ],
        }),
      );
    });

    // Batch select all and reject
    fireEvent.click(screen.getByTestId('staging-select-all'));
    expect(screen.getByTestId('staging-batch-bar')).toHaveTextContent(
      '2 selected',
    );
    fireEvent.click(screen.getByTestId('batch-reject-staged-btn'));
    await waitFor(() => {
      expect(mockBatchUpdateMutate).toHaveBeenLastCalledWith({
        libraryId: 'lib-1',
        items: [
          {stagedBookId: 'staged-1', status: 'rejected'},
          {stagedBookId: 'staged-2', status: 'rejected'},
        ],
      });
    });
  });

  it('renders empty state CTA and stages pasted ISBNs via QuickStageDialog', async () => {
    mockStagedListData = {
      stagedBooks: [],
      counts: {pending: 0, duplicates: 0, approved: 0, rejected: 0},
      pendingStagedCount: 0,
    };
    mockStageBooksMutate.mockResolvedValueOnce({
      stagedBooks: [
        buildStagedFixture({
          id: 'staged-new-1',
          title: 'The Odyssey',
          author: 'Homer',
          isbn: '9780140449136',
        }),
      ],
      deduplicatedCount: 0,
      pendingStagedCount: 1,
    });

    renderStagingView();

    expect(screen.getByTestId('staging-empty-state')).toHaveTextContent(
      'Your staging tray is clear',
    );
    fireEvent.click(screen.getByTestId('empty-state-stage-books-btn'));

    // Switch QuickStageDialog to bulk paste mode
    fireEvent.click(await screen.findByTestId('quick-stage-mode-bulk'));
    fireEvent.change(screen.getByTestId('quick-stage-note-input'), {
      target: {value: 'Online order'},
    });
    fireEvent.change(screen.getByTestId('quick-stage-bulk-textarea'), {
      target: {value: '9780140449136'},
    });
    fireEvent.click(screen.getByTestId('quick-stage-bulk-submit'));

    await waitFor(() => {
      expect(mockStageBooksMutate).toHaveBeenCalledWith({
        libraryId: 'lib-1',
        books: [{isbn: '9780140449136'}],
        source: 'ui',
        sourceLabel: 'Online order',
        autoEnrich: true,
      });
    });
  });
});
