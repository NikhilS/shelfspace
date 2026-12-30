import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {ReadingRoomView} from './ReadingRoomView';
import {useAuth} from '../stores/authStore';
import {useAppStore} from '../stores/appStore';
import {useCoverTransitionStore} from '../stores/coverTransitionStore';
import {useEntityCacheStore} from '../stores/entityCacheStore';

vi.mock('../stores/authStore');

const mockCreateMutateAsync = vi.fn().mockResolvedValue({id: 'newLibId'});
const mockUpdateStatusMutate = vi.fn().mockResolvedValue({});
const mockGetUnreadLibraryBooksUseQuery = vi.fn(
  (): {data: unknown; isLoading: boolean} => ({
    data: {books: [], totalCount: 0},
    isLoading: false,
  }),
);

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: vi.fn(() => ({
      libraries: {
        list: {invalidate: vi.fn()},
        get: {setData: vi.fn()},
      },
      readingStates: {
        list: {invalidate: vi.fn(), setData: vi.fn()},
      },
      books: {
        list: {invalidate: vi.fn(), setData: vi.fn()},
      },
      users: {
        getMe: {invalidate: vi.fn(), setData: vi.fn()},
      },
    })),
    users: {
      getMe: {
        useQuery: vi.fn(() => ({
          data: {
            isAppAllowed: true,
            isAdmin: false,
            hasAiPlan: true,
            onboardingCompletedAt: '2026-01-01T00:00:00.000Z',
          },
          isLoading: false,
        })),
      },
      updateMe: {
        useMutation: vi.fn(() => ({
          mutate: vi.fn(),
          mutateAsync: vi.fn().mockResolvedValue({}),
        })),
      },
    },
    libraries: {
      list: {
        useQuery: vi.fn(() => ({
          data: [
            {
              id: 'lib1',
              name: 'Test Library',
              ownerId: 'user1',
              ownerName: 'User One',
              bookCount: 5,
            },
          ],
          isLoading: false,
        })),
      },
      create: {
        useMutation: vi.fn(() => ({
          mutateAsync: mockCreateMutateAsync,
          isLoading: false,
        })),
      },
    },
    books: {
      list: {
        useQuery: () => mockGetUnreadLibraryBooksUseQuery(),
      },
    },
    readingStates: {
      list: {
        useQuery: vi.fn(() => ({
          data: {
            items: [
              {
                id: 'b-reading-1',
                libraryId: 'lib1',
                libraryName: 'Test Library',
                isVirtual: false,
                ownershipStatus: 'owned',
                readingStatus: 'reading',
                title: 'Project Hail Mary',
                author: 'Andy Weir',
                primaryGenre: 'Science Fiction',
                addedAt: '2026-01-01',
              },
              {
                id: 'b-read-1',
                libraryId: 'virtual_user1',
                libraryName: 'Personal Reading Shelf',
                isVirtual: true,
                ownershipStatus: 'unowned',
                readingStatus: 'finished',
                userRating: 5,
                title: 'Piranesi',
                author: 'Susanna Clarke',
                primaryGenre: 'Fantasy',
                addedAt: '2026-01-02',
              },
            ],
            counts: {
              all: 2,
              want_to_read: 0,
              reading: 1,
              finished: 1,
              abandoned: 0,
            },
          },
          isLoading: false,
        })),
      },
    },
    recommendations: {
      list: {
        useQuery: vi.fn(() => ({
          data: undefined,
          isLoading: false,
          isFetching: false,
          error: null,
          refetch: vi.fn(),
        })),
      },
      dismiss: {
        useMutation: vi.fn(() => ({
          mutateAsync: vi.fn().mockResolvedValue({
            success: true,
            dismissedKey: 'mock',
          }),
        })),
      },
    },
  },
  trpcVanilla: {
    readingStates: {
      upsert: {
        mutate: (...args: unknown[]): unknown =>
          mockUpdateStatusMutate(...args),
      },
    },
    libraries: {
      update: {
        mutate: vi.fn().mockResolvedValue({}),
      },
    },
    catalog: {
      search: {
        query: vi.fn().mockResolvedValue({books: []}),
      },
    },
  },
}));

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../firebase', () => ({
  db: {},
  auth: {
    currentUser: {
      getIdToken: vi.fn().mockResolvedValue('mock-token'),
      uid: 'user1',
    },
  },
  handleFirestoreError: vi.fn(),
  OperationType: {CREATE: 'create'},
}));

global.fetch = vi.fn().mockResolvedValue({
  ok: true,
  json: () => Promise.resolve({id: 'newLibId'}),
});

describe('Dashboard', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().setReadingRoomFilteredBooks(null);
    useCoverTransitionStore.getState().resetCoverTransitions();
    useEntityCacheStore.getState().clearAllEntities();
    mockGetUnreadLibraryBooksUseQuery.mockReturnValue({
      data: {books: [], totalCount: 0},
      isLoading: false,
    });
    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
    });
    document.body.innerHTML = '<div id="sidebar-actions-root"></div>';
  });

  const renderDashboard = () =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ReadingRoomView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it('renders loading state initially', () => {
    (
      useAuth as unknown as {mockReturnValue: (...args: unknown[]) => unknown}
    ).mockReturnValue({
      user: null,
    });
    renderDashboard();
  });

  it('renders libraries and Reading Room Bento cards when user is logged in, omitting the unread library card when none match', async () => {
    (
      useAuth as unknown as {mockReturnValue: (...args: unknown[]) => unknown}
    ).mockReturnValue({
      user: {uid: 'user1', email: 'user@example.com'},
    });
    renderDashboard();
    expect(await screen.findByText('Test Library')).toBeInTheDocument();
    expect(await screen.findByText('5 Books')).toBeInTheDocument();
    expect(
      (await screen.findAllByText('Project Hail Mary')).length,
    ).toBeGreaterThanOrEqual(1);
    expect(await screen.findByText('Books Read by Genre')).toBeInTheDocument();
    expect(await screen.findByText('Fantasy')).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Interactive stack of your last 1 finished books/i),
    ).toBeInTheDocument();
    expect(screen.getByText('Explore Your Reading')).toBeInTheDocument();
    expect(
      screen.queryByTestId('reading-discovery-row'),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('tab', {name: /Overview/i})).toBeInTheDocument();
    expect(screen.getByRole('tab', {name: /All Books/i})).toBeInTheDocument();
    expect(screen.queryByText('Shelf Care')).not.toBeInTheDocument();

    // Switch to the shared All Books collection tab
    fireEvent.click(screen.getByRole('tab', {name: /All Books/i}));
    expect(
      await screen.findByRole('tab', {name: /All Tracked/i}),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('radio', {name: 'In Libraries'}),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', {name: 'Un-owned'})).toBeInTheDocument();
  });

  it('renders unread library books inside SuggestedNextReadsCard when unread books exist and supports Want to Read, pill selection, and book detail navigation', async () => {
    (
      useAuth as unknown as {mockReturnValue: (...args: unknown[]) => unknown}
    ).mockReturnValue({
      user: {uid: 'user1', email: 'user@example.com'},
    });

    mockGetUnreadLibraryBooksUseQuery.mockReturnValue({
      data: [
        {
          id: 'unread-1',
          libraryId: 'lib1',
          libraryName: 'Test Library',
          title: 'The Dispossessed',
          author: 'Ursula K. Le Guin',
          synopsis: 'An ambiguous utopia across twin worlds.',
          readingStatus: 'unset',
        },
        {
          id: 'unread-2',
          libraryId: 'lib2',
          libraryName: 'Shared Family Shelf',
          title: 'Hyperion',
          author: 'Dan Simmons',
          primaryGenre: 'Science Fiction',
          readingStatus: 'want_to_read',
        },
      ],
      isLoading: false,
    });

    renderDashboard();

    const suggestionsCard = await screen.findByTestId(
      'suggested-next-reads-card',
    );
    expect(suggestionsCard).toBeInTheDocument();
    expect(
      screen.getAllByText(/From Your Libraries/i).length,
    ).toBeGreaterThanOrEqual(1);

    // Filter to On Your Shelves and select The Dispossessed recommendation dot
    fireEvent.click(screen.getByRole('tab', {name: /On Your Shelves/i}));
    fireEvent.click(
      screen.getByRole('button', {
        name: /Recommendation \d+ of \d+: The Dispossessed/i,
      }),
    );
    const dispossessedHeading = await screen.findByRole('heading', {
      name: 'The Dispossessed',
    });
    expect(dispossessedHeading).toBeInTheDocument();

    // Clicking the book title navigates to the book detail view
    fireEvent.click(dispossessedHeading);
    expect(mockNavigate).toHaveBeenCalledWith('/library/lib1/book/unread-1', {
      state: {from: '/'},
    });

    // Clicking Want to Read updates the book status to want_to_read
    const wantToReadButtons = screen.getAllByRole('button', {
      name: /^Want to Read$/i,
    });
    fireEvent.click(wantToReadButtons[0]);
    await waitFor(() => {
      expect(mockUpdateStatusMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          libraryId: 'lib1',
          bookId: 'unread-1',
          status: 'want_to_read',
          clientMutationId: expect.any(String) as unknown,
          clientUpdatedAt: expect.any(String) as unknown,
          bookSnapshot: expect.objectContaining({
            title: 'The Dispossessed',
            author: 'Ursula K. Le Guin',
          }) as unknown,
        }),
      );
    });

    // Clicking the Hyperion dot indicator switches to the other unread book
    const hyperionDot = screen.getByRole('button', {
      name: /Recommendation \d+ of \d+: Hyperion/i,
    });
    fireEvent.click(hyperionDot);
    expect(
      await screen.findByRole('heading', {name: 'Hyperion'}),
    ).toBeInTheDocument();
  });

  it('navigates to the library view when clicking a library card and opens QuickAddBookDialog with Advanced link when clicking Find a Book', async () => {
    (
      useAuth as unknown as {mockReturnValue: (...args: unknown[]) => unknown}
    ).mockReturnValue({
      user: {uid: 'user1', email: 'user@example.com'},
    });
    renderDashboard();
    const cardTitle = await screen.findByText('Test Library');
    expect(screen.getByTestId('hero-art-card')).toBeInTheDocument();
    fireEvent.click(cardTitle);
    expect(mockNavigate).toHaveBeenCalledWith('/library/lib1', {
      state: {from: '/'},
    });
    expect(
      useCoverTransitionStore.getState().activeLibraryTransition?.libraryId,
    ).toBe('lib1');

    const trackBtn = screen.getByRole('button', {name: /Find a Book/i});
    fireEvent.click(trackBtn);

    expect(
      await screen.findByTestId('quick-add-book-dialog'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('quick-add-mode-scan'));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/reading/add?tab=scan&status=want_to_read',
    );
  });

  it('can create a new library', async () => {
    (
      useAuth as unknown as {mockReturnValue: (...args: unknown[]) => unknown}
    ).mockReturnValue({
      user: {uid: 'user1', email: 'user@example.com'},
    });

    renderDashboard();

    const createBtnInitial = await screen.findByText('Create Library');
    fireEvent.click(createBtnInitial);
    const input = await screen.findByPlaceholderText(
      /Give your library a name/i,
    );
    const createBtn = screen.getByText('Create Collection');

    fireEvent.change(input, {target: {value: 'My New Lib'}});
    fireEvent.click(createBtn);

    await waitFor(() => {
      expect(mockCreateMutateAsync).toHaveBeenCalled();
    });
  });

  it('safely handles non-array cached query data without crashing', async () => {
    (
      useAuth as unknown as {mockReturnValue: (...args: unknown[]) => unknown}
    ).mockReturnValue({
      user: {uid: 'user1', email: 'user@example.com'},
    });

    // Seed queryClient with object-format data instead of raw array
    queryClient.setQueryData(['userLibraries', 'user1'], {
      libraries: [
        {
          id: 'cached-lib-1',
          name: 'Cached Object Library',
          ownerId: 'user1',
          ownerName: 'User One',
          bookCount: 12,
        },
      ],
    });

    renderDashboard();
    expect(await screen.findByText('Test Library')).toBeInTheDocument();
    expect(screen.queryByText(/Something went wrong/i)).not.toBeInTheDocument();
  });

  it('disables write and AI actions in place with offline tooltips when offline', async () => {
    const onLineSpy = vi
      .spyOn(navigator, 'onLine', 'get')
      .mockReturnValue(false);
    (
      useAuth as unknown as {mockReturnValue: (...args: unknown[]) => unknown}
    ).mockReturnValue({
      user: {uid: 'user1', email: 'user@example.com'},
    });

    try {
      renderDashboard();
      const findBookBtn = await screen.findByRole('button', {
        name: /Find a Book/i,
      });
      expect(findBookBtn).toBeDisabled();
      expect(findBookBtn).toHaveAttribute('title', 'Unavailable while offline');

      const createLibraryBtn = screen.getByRole('button', {
        name: /Create Library/i,
      });
      expect(createLibraryBtn).toBeDisabled();
      expect(createLibraryBtn).toHaveAttribute(
        'title',
        'Unavailable while offline',
      );

      const markFinishedBtn = screen.getByRole('button', {
        name: /Mark Finished/i,
      });
      expect(markFinishedBtn).toBeEnabled();
      expect(markFinishedBtn).toHaveAttribute(
        'title',
        'Saves locally and syncs when online',
      );

      // Duplicate page-level Export button is omitted from Dashboard header (consolidated in Profile modal)
      expect(
        screen.queryByRole('button', {name: /^Export$/i}),
      ).not.toBeInTheDocument();
    } finally {
      onLineSpy.mockRestore();
    }
  });

  it('syncs the active filtered collection slice into appStore so unified Profile export offers Current Filter', async () => {
    (
      useAuth as unknown as {mockReturnValue: (...args: unknown[]) => unknown}
    ).mockReturnValue({
      user: {uid: 'user1', email: 'user@example.com'},
    });

    renderDashboard();
    expect(
      screen.queryByRole('button', {name: /^Export$/i}),
    ).not.toBeInTheDocument();
    expect(useAppStore.getState().readingRoomFilteredBooks).toBeNull();

    // Switch to All Books and filter to Currently Reading (1 of 2 books)
    fireEvent.click(await screen.findByRole('tab', {name: /All Books/i}));
    fireEvent.click(
      await screen.findByRole('tab', {name: /Currently Reading/i}),
    );

    await waitFor(() => {
      expect(useAppStore.getState().readingRoomFilteredBooks).toHaveLength(1);
    });
    expect(useAppStore.getState().readingRoomFilteredBooks?.[0]?.title).toBe(
      'Project Hail Mary',
    );
  });

  it('renders a single unified zero-state ReadingOnboardingStudio (suppressing duplicate empty-libraries-guide) and replays the Welcome Showcase tour', async () => {
    const {trpc} = await import('../lib/trpc');
    const shelfMock = vi.mocked(trpc.readingStates.list.useQuery);
    const listMock = vi.mocked(trpc.libraries.list.useQuery);
    const prevShelfImpl = shelfMock.getMockImplementation();
    const prevListImpl = listMock.getMockImplementation();

    shelfMock.mockReturnValue({
      data: {
        items: [],
        counts: {
          all: 0,
          want_to_read: 0,
          reading: 0,
          finished: 0,
          abandoned: 0,
        },
      },
      isLoading: false,
    } as never);
    listMock.mockReturnValue({
      data: [],
      isLoading: false,
    } as never);

    (
      useAuth as unknown as {mockReturnValue: (...args: unknown[]) => unknown}
    ).mockReturnValue({
      user: {uid: 'new-user', email: 'newreader@example.com'},
    });

    try {
      renderDashboard();

      expect(
        await screen.findByTestId('reading-onboarding-studio'),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Welcome to Your Reading Room'),
      ).toBeInTheDocument();
      // Duplicate empty-libraries-guide is suppressed in unified zero-state
      expect(
        screen.queryByTestId('empty-libraries-guide'),
      ).not.toBeInTheDocument();

      // Replay Welcome Showcase tour via Quick Tour button
      fireEvent.click(screen.getByTestId('onboarding-replay-tour-btn'));
      expect(
        await screen.findByTestId('welcome-onboarding-dialog'),
      ).toBeInTheDocument();
    } finally {
      if (prevShelfImpl) {
        shelfMock.mockImplementation(prevShelfImpl);
      }
      if (prevListImpl) {
        listMock.mockImplementation(prevListImpl);
      }
    }
  });
});
