import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {LibraryView} from './LibraryView';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {useCoverTransitionStore} from '../stores/coverTransitionStore';

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
}

vi.mock('../stores/authStore', () => ({
  useAuth: () => ({user: {uid: 'u1', email: 'test@test.com'}, logOut: vi.fn()}),
}));

vi.mock('../firebase', () => ({
  db: {},
  auth: {
    currentUser: {
      getIdToken: vi.fn().mockResolvedValue('mock-token'),
      uid: 'u1',
    },
  },
  handleFirestoreError: vi.fn(),
  OperationType: {},
}));

const mockBookListUseQuery = vi.fn(() => ({
  data: {
    books: [
      {
        id: 'book1',
        title: 'Dune',
        primaryGenre: 'Science Fiction',
        subgenres: ['Space Opera'],
        author: 'Frank Herbert',
        addedAt: '2023-01-01',
      },
      {
        id: 'book2',
        title: 'Foundation',
        primaryGenre: 'Science Fiction',
        subgenres: ['Hard Sci-Fi'],
        author: 'Isaac Asimov',
        addedAt: '2023-01-01',
      },
    ],
  },
  isLoading: false,
  isFetching: false,
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      books: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
      libraries: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        get: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
    }),
    users: {
      getMe: {
        useQuery: () => ({
          data: {isAppAllowed: true, isAdmin: false, hasAiPlan: true},
          isLoading: false,
          refetch: vi.fn(),
        }),
      },
    },
    libraries: {
      get: {
        useQuery: () => ({
          data: {
            id: 'lib1',
            name: 'My Sci-Fi Library',
            ownerId: 'u1',
            ownerName: 'Test User',
            access: {
              'test@test.com': 'owner',
            },
            bookCount: 2,
            callerRole: 'owner',
          },
          isLoading: false,
        }),
      },
      list: {
        useQuery: () => ({data: null, isLoading: false}),
      },
    },
    books: {
      batchUpsert: {
        useMutation: () => ({
          mutateAsync: vi.fn().mockResolvedValue({}),
          isPending: false,
        }),
      },
      batchDelete: {
        useMutation: () => ({
          mutateAsync: vi.fn().mockResolvedValue({}),
          isPending: false,
        }),
      },
      list: {
        useQuery: () => mockBookListUseQuery(),
      },
    },
    readingStates: {
      list: {
        useQuery: () => ({data: undefined, isLoading: false}),
      },
      batchUpdate: {
        useMutation: () => ({
          mutateAsync: vi.fn().mockResolvedValue({}),
          isPending: false,
        }),
      },
    },
  },
  trpcVanilla: {
    libraries: {
      renderHero: {mutate: vi.fn().mockResolvedValue(null)},
      list: {query: vi.fn()},
    },
    catalog: {
      search: {query: vi.fn().mockResolvedValue({books: []})},
    },
    enrichmentJobs: {
      get: {query: vi.fn().mockResolvedValue(null)},
    },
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
  },
}));

describe('LibraryView', () => {
  beforeEach(() => {
    useCoverTransitionStore.getState().resetCoverTransitions();
    mockBookListUseQuery.mockReset();
    mockBookListUseQuery.mockReturnValue({
      data: {
        books: [
          {
            id: 'book1',
            title: 'Dune',
            primaryGenre: 'Science Fiction',
            subgenres: ['Space Opera'],
            author: 'Frank Herbert',
            addedAt: '2023-01-01',
          },
          {
            id: 'book2',
            title: 'Foundation',
            primaryGenre: 'Science Fiction',
            subgenres: ['Hard Sci-Fi'],
            author: 'Isaac Asimov',
            addedAt: '2023-01-01',
          },
        ],
      },
      isLoading: false,
      isFetching: false,
    });
  });

  it('renders loading state initially', () => {
    mockBookListUseQuery.mockReturnValue({
      data: undefined as never,
      isLoading: true,
      isFetching: true,
    });
    const testQueryClient = createTestQueryClient();
    const {container} = render(
      <QueryClientProvider client={testQueryClient}>
        <MemoryRouter initialEntries={['/library/lib1']}>
          <Routes>
            <Route path="/library/:id" element={<LibraryView />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('library-overview-skeleton')).toBeInTheDocument();
    expect(container.querySelector('.animate-pulse')).toBeInTheDocument();
  });

  it('renders shelf spotlight, books by genre, and most-collected authors after loading data', async () => {
    const testQueryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={testQueryClient}>
        <MemoryRouter initialEntries={['/library/lib1']}>
          <Routes>
            <Route path="/library/:id" element={<LibraryView />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Wait for the library to finish loading
    const genreCard = await screen.findByText(/Books by Genre/i);
    expect(genreCard).toBeInTheDocument();
    expect(screen.getByText(/Most-Collected Authors/i)).toBeInTheDocument();
    expect(
      screen.getByTestId('shelf-unread-spotlight-card'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('hero-art-header')).toBeInTheDocument();
  });

  it('renders responsive navigation tabs with adaptive labels and compact badge count', async () => {
    const testQueryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={testQueryClient}>
        <MemoryRouter initialEntries={['/library/lib1']}>
          <Routes>
            <Route path="/library/:id" element={<LibraryView />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Verify adaptive desktop/mobile text elements exist
    const allBooksLabel = await screen.findByText('All Books');
    const mobileBooksLabel = await screen.findByText('Books');
    expect(allBooksLabel).toBeInTheDocument();
    expect(mobileBooksLabel).toBeInTheDocument();

    const addBooksLabel = await screen.findByText('Add Books');
    const mobileAddLabel = await screen.findByText('Add');
    expect(addBooksLabel).toBeInTheDocument();
    expect(mobileAddLabel).toBeInTheDocument();
    expect(
      screen.queryByRole('button', {name: /Library Settings/i}),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('library-share-action-btn'),
    ).not.toBeInTheDocument();
  });

  it('arms reverse banner flight back to Reading Room when clicking Reading Room link', async () => {
    useCoverTransitionStore.getState().armLibraryTransition({
      libraryId: 'lib1',
      originRouteKey: '/',
      scrollY: 360,
    });

    const testQueryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={testQueryClient}>
        <MemoryRouter initialEntries={['/library/lib1', '/']} initialIndex={0}>
          <Routes>
            <Route path="/library/:id" element={<LibraryView />} />
            <Route path="/" element={<div>Home Reading Room</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const backLink = await screen.findByRole('link', {name: /Reading Room/i});
    fireEvent.click(backLink);

    expect(
      useCoverTransitionStore.getState().activeLibraryTransition?.phase,
    ).toBe('to-home');
  });
});
