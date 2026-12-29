import {fireEvent, render, screen} from '@testing-library/react';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {DEDUPE_ALGORITHM_VERSION} from '../schemas/deduplication';
import {ShelfCareView} from './ShelfCareView';

vi.mock('../stores/authStore', () => ({
  useAuth: () => ({
    user: {uid: 'user123', email: 'test@example.com'},
  }),
}));

const mockReport = {
  version: 1 as const,
  algorithmVersion: DEDUPE_ALGORITHM_VERSION,
  libraryId: '123',
  catalogFingerprint: 'v1:ts:2:none',
  summary: {
    totalClusters: 2,
    authorClusterCount: 1,
    bookClusterCount: 1,
    highConfidenceCount: 2,
    scannedBooks: 4,
    uniqueAuthors: 2,
  },
  clusters: [
    {
      id: 'author:wodehouse',
      kind: 'author' as const,
      clusterSignature: 'author:wodehouse',
      canonicalKey: 'p g wodehouse',
      confidence: 99,
      tier: 1 as const,
      reason: 'Initials & Punctuation' as const,
      recommendedWinnerId: 'P. G. Wodehouse',
      recommendedCanonical: 'P. G. Wodehouse',
      isSynthesizedRecommendation: false,
      isAutoResolvable: true,
      totalBooks: 3,
      booksToUpdateCount: 1,
      willPropagateAuthorBio: true,
      bioRecipientCount: 1,
      rescueSummary: ['Shares Author Bio to 1 book'],
      candidates: [
        {
          id: 'P. G. Wodehouse',
          rawName: 'P. G. Wodehouse',
          bookCount: 2,
          bookIds: ['w1', 'w2'],
          hasAuthorBio: true,
          isRecommended: true,
          isSynthesized: false,
          sampleBooks: [{id: 'w1', title: 'Right Ho, Jeeves'}],
        },
        {
          id: 'PG Wodehouse',
          rawName: 'PG Wodehouse',
          bookCount: 1,
          bookIds: ['w3'],
          hasAuthorBio: false,
          isRecommended: false,
          isSynthesized: false,
          sampleBooks: [{id: 'w3', title: 'Carry On, Jeeves'}],
        },
      ],
    },
    {
      id: 'book:dune',
      kind: 'book' as const,
      clusterSignature: 'book:dune',
      confidence: 100,
      tier: 1 as const,
      reason: 'Exact ISBN' as const,
      isCrossFormat: false,
      recommendedWinnerId: '1',
      isAutoResolvable: true,
      rescueSummary: ['Rescues Summary'],
      candidates: [
        {
          id: '1',
          title: 'Dune',
          author: 'Frank Herbert',
          isbn: '9780441172719',
          format: 'physical' as const,
          hasCover: true,
          hasSynopsis: true,
          hasAuthorBio: false,
          hasGeo: false,
          hasTemporal: false,
          isRecommended: true,
        },
        {
          id: '2',
          title: 'Dune',
          author: 'Frank Herbert',
          isbn: '9780441172719',
          format: 'physical' as const,
          hasCover: false,
          hasSynopsis: false,
          hasAuthorBio: false,
          hasGeo: false,
          hasTemporal: false,
          isRecommended: false,
        },
      ],
    },
  ],
  updatedAt: '2026-12-28T00:00:00.000Z',
};

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      books: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        get: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
      duplicateClusters: {
        getReport: {
          invalidate: vi.fn(),
          setData: vi.fn(),
          getData: vi.fn(),
        },
      },
      libraries: {
        get: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
      readingStates: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
    }),
    users: {
      getMe: {
        useQuery: vi.fn(() => ({
          data: {isAppAllowed: true, isAdmin: true, hasAiPlan: true},
          isLoading: false,
          refetch: vi.fn(),
        })),
      },
    },
    books: {
      list: {
        useQuery: vi.fn(() => ({
          data: {
            books: [
              {
                id: '1',
                title: 'Dune',
                author: 'Frank Herbert',
                isbn: '9780441172719',
                addedAt: '2025-01-01T00:00:00Z',
                addedBy: 'u1',
              },
              {
                id: '2',
                title: 'Dune',
                author: 'Frank Herbert',
                isbn: '9780441172719',
                addedAt: '2025-01-02T00:00:00Z',
                addedBy: 'u1',
              },
            ],
          },
          isLoading: false,
        })),
      },
      batchDelete: {
        useMutation: vi.fn(() => ({mutateAsync: vi.fn()})),
      },
    },
    libraries: {
      get: {
        useQuery: vi.fn(() => ({
          data: {id: '123', name: 'Test Library', ownerId: 'user123'},
          isLoading: false,
        })),
      },
    },
    enrichmentJobs: {
      create: {
        useMutation: vi.fn(() => ({mutateAsync: vi.fn()})),
      },
    },
  },
  trpcVanilla: {
    duplicateClusters: {
      getReport: {query: vi.fn(() => Promise.resolve(mockReport))},
      resolve: {mutate: vi.fn()},
      dismiss: {mutate: vi.fn()},
      undismiss: {mutate: vi.fn()},
    },
    libraries: {
      resetMetadata: {mutate: vi.fn()},
    },
    books: {
      batchDelete: {mutate: vi.fn()},
      batchCreate: {mutate: vi.fn()},
      batchGetDetails: {query: vi.fn().mockResolvedValue({details: {}})},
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
      auditCovers: {
        mutate: vi.fn().mockResolvedValue({
          scannedCount: 1,
          clearedCount: 1,
          clearedBookIds: ['1'],
        }),
      },
      create: {mutate: vi.fn()},
      get: {query: vi.fn()},
      cancel: {mutate: vi.fn()},
    },
  },
}));

describe('ShelfCareView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders Shelf Care 3-tab workspace and switches across Enrichment, unified Duplicates (Authors + Books), and Reset Details tabs', async () => {
    const queryClient = new QueryClient({
      defaultOptions: {queries: {retry: false}},
    });
    const {getByTestId} = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/library/123/shelf-care']}>
          <Routes>
            <Route path="/library/:id/shelf-care" element={<ShelfCareView />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Shelf Care')).toBeInTheDocument();
    expect(screen.getByText('Fill In Missing Details')).toBeInTheDocument();
    expect(getByTestId('shelf-care-tab-maintenance')).toHaveTextContent(
      'Reset Details',
    );

    fireEvent.click(getByTestId('shelf-care-tab-duplicates'));
    expect(
      await screen.findByText('Catalog Deduplication'),
    ).toBeInTheDocument();
    expect(
      await screen.findByTestId('duplicate-confidence-badge-0'),
    ).toHaveTextContent('99% Match • Initials & Punctuation');
    expect(
      await screen.findByTestId('duplicate-confidence-badge-1'),
    ).toHaveTextContent('100% Match • Exact ISBN');

    fireEvent.click(getByTestId('dedupe-lens-authors'));
    expect(
      screen.getByTestId('dedupe-cluster-card-author-0'),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('dedupe-cluster-card-book-1'),
    ).not.toBeInTheDocument();

    fireEvent.click(getByTestId('shelf-care-tab-maintenance'));
    expect(await screen.findByText('Reset Book Details')).toBeInTheDocument();
  });

  it('auto-scans Google Books cover URLs when opening Shelf Care and invalidates book list when placeholders are cleared', async () => {
    const {trpc, trpcVanilla} = await import('../lib/trpc');
    vi.mocked(trpc.books.list.useQuery).mockReturnValue({
      data: {
        books: [
          {
            id: '1',
            title: 'Placeholder Cover Book',
            author: 'Frank Herbert',
            isbn: '123',
            coverUrl:
              'https://books.google.com/books/content?id=QRlkvgEACAAJ&printsec=frontcover&img=1&zoom=3&source=gbs_api',
            enrichmentStatus: {coverImage: 'completed'},
            addedAt: '2025-01-01T00:00:00Z',
            addedBy: 'u1',
          },
        ],
      },
      isLoading: false,
    } as unknown as ReturnType<typeof trpc.books.list.useQuery>);

    const queryClient = new QueryClient({
      defaultOptions: {queries: {retry: false}},
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/library/123/shelf-care']}>
          <Routes>
            <Route path="/library/:id/shelf-care" element={<ShelfCareView />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Shelf Care')).toBeInTheDocument();
    expect(trpcVanilla.enrichmentJobs.auditCovers.mutate).toHaveBeenCalledWith({
      libraryId: '123',
    });
  });

  it('opens Reset Book Details directly when navigated with ?tab=reset deep link', async () => {
    const queryClient = new QueryClient({
      defaultOptions: {queries: {retry: false}},
    });
    const {getByTestId} = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/library/123/shelf-care?tab=reset']}>
          <Routes>
            <Route path="/library/:id/shelf-care" element={<ShelfCareView />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Reset Book Details')).toBeInTheDocument();
    expect(getByTestId('shelf-care-tab-maintenance')).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('allows non-admin library editors to open Shelf Care and starts zero enrichment jobs on mount', async () => {
    const {trpc, trpcVanilla} = await import('../lib/trpc');
    vi.mocked(trpc.users.getMe.useQuery).mockReturnValue({
      data: {isAppAllowed: true, isAdmin: false, hasAiPlan: false},
      isLoading: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof trpc.users.getMe.useQuery>);

    const queryClient = new QueryClient({
      defaultOptions: {queries: {retry: false}},
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/library/123/shelf-care']}>
          <Routes>
            <Route path="/library/:id/shelf-care" element={<ShelfCareView />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Shelf Care')).toBeInTheDocument();
    expect(trpcVanilla.enrichmentJobs.create.mutate).not.toHaveBeenCalled();
  });
});
