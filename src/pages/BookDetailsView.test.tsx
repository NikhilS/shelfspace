import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {BookDetailsView} from './BookDetailsView';
import {getRouteBoundaryKey} from '../components/layout/ScrollToTop';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {type Book} from '../types';
import {useCoverTransitionStore} from '../stores/coverTransitionStore';
import {resetAdjacentPreloaderForTests} from './book-details/useAdjacentBooksPreloader';

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
}

const mockBooksList: Book[] = [
  {
    id: 'b-1',
    libraryId: '123',
    title: 'The Left Hand of Darkness',
    author: 'Ursula K. Le Guin',
    primaryGenre: 'Science Fiction',
    subgenres: ['Anthropological Sci-Fi'],
    addedAt: '2026-01-01',
    synopsis: 'A lone human emissary to Winter.',
  },
  {
    id: 'b-2',
    libraryId: '123',
    title: 'Piranesi',
    author: 'Susanna Clarke',
    primaryGenre: 'Fantasy',
    subgenres: ['Mythic Fiction'],
    addedAt: '2026-01-02',
    synopsis: 'Piranesi lives in the House of infinite halls.',
  },
  {
    id: 'b-3',
    libraryId: '123',
    title: 'Invisible Cities',
    author: 'Italo Calvino',
    primaryGenre: 'Literary Fiction',
    subgenres: ['Fable'],
    addedAt: '2026-01-03',
    synopsis: 'Marco Polo describes fifty-five cities to Kublai Khan.',
  },
  {
    id: 'b-4',
    libraryId: '123',
    title: 'Solaris',
    author: 'Stanislaw Lem',
    primaryGenre: 'Science Fiction',
    subgenres: ['First Contact'],
    addedAt: '2026-01-04',
  },
  {
    id: 'b-5',
    libraryId: '123',
    title: 'Roadside Picnic',
    author: 'Arkady & Boris Strugatsky',
    primaryGenre: 'Science Fiction',
    subgenres: ['Zone Fiction'],
    addedAt: '2026-01-05',
  },
];

const mockGetListData = vi.fn<() => Book[] | undefined>(() => undefined);
const mockGetBookData = vi.fn<
  (input: {libraryId: string; bookId: string}) => Book | undefined
>(() => undefined);
const mockPrefetchBook = vi.fn(() => Promise.resolve());
const mockBookGetUseQuery = vi.fn<
  (
    input: {libraryId: string; bookId: string},
    opts?: {enabled?: boolean; initialData?: () => Book | undefined},
  ) => {data: Book | null | undefined; isLoading: boolean; isFetching?: boolean}
>(() => ({
  data: null,
  isLoading: true,
}));
const mockListReviewsUseQuery = vi.fn<
  (
    input: {libraryId: string; bookId: string},
    opts?: {enabled?: boolean},
  ) => {data: unknown[] | undefined; isLoading: boolean; isFetching?: boolean}
>(() => ({
  data: [],
  isLoading: false,
}));

vi.mock('../stores/authStore', () => ({
  useAuth: () => ({user: {uid: 'u1'}, logOut: vi.fn()}),
}));

vi.mock('../hooks/useAppPermissions', () => ({
  useAppPermissions: () => ({
    isAppAllowed: true,
    isAdmin: false,
    hasAiPlan: true,
    isLoadingPermissions: false,
    refetchPermissions: vi.fn(),
  }),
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

const mockBookListUseQuery = vi.fn<
  (
    input: {
      libraryId: string;
      filter?: {author?: string};
      pageSize?: number;
    },
    opts?: {enabled?: boolean},
  ) => unknown
>(() => ({data: undefined, isLoading: false}));
vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      books: {
        list: {
          invalidate: vi.fn(),
          setData: vi.fn(),
          getData: () => mockGetListData(),
        },
        get: {
          invalidate: vi.fn(),
          setData: vi.fn(),
          getData: (input: {libraryId: string; bookId: string}) =>
            mockGetBookData(input),
          prefetch: () => mockPrefetchBook(),
        },
      },
      libraries: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        get: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
      reviews: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
      readingStates: {
        list: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
      },
    }),
    libraries: {
      get: {
        useQuery: vi.fn(() => ({
          data: {
            id: '123',
            name: 'Test Library',
            ownerId: 'u1',
            callerRole: 'owner',
          },
          isLoading: false,
        })),
      },
    },
    books: {
      list: {
        useQuery: (
          input: {
            libraryId: string;
            filter?: {author?: string};
            pageSize?: number;
          },
          opts?: {enabled?: boolean},
        ) => mockBookListUseQuery(input, opts),
      },
      get: {
        useQuery: (
          input: {libraryId: string; bookId: string},
          opts?: {enabled?: boolean; initialData?: () => Book | undefined},
        ) => mockBookGetUseQuery(input, opts),
      },
      update: {
        useMutation: vi.fn(() => ({
          mutateAsync: vi.fn(),
          isLoading: false,
        })),
      },
    },
    reviews: {
      list: {
        useQuery: (
          input: {libraryId: string; bookId: string},
          opts?: {enabled?: boolean},
        ) => mockListReviewsUseQuery(input, opts),
      },
      upsert: {
        useMutation: vi.fn(() => ({
          mutateAsync: vi.fn(),
          isLoading: false,
        })),
      },
      delete: {
        useMutation: vi.fn(() => ({
          mutateAsync: vi.fn(),
          isLoading: false,
        })),
      },
    },
  },
  trpcVanilla: {
    enrichmentJobs: {
      create: {
        mutate: vi.fn().mockResolvedValue({
          mode: 'completed',
          result: {processedCount: 1},
        }),
      },
      get: {
        query: vi.fn().mockResolvedValue(null),
      },
    },
    books: {
      batchGetDetails: {
        query: vi.fn().mockResolvedValue({details: {}}),
      },
      get: {
        query: vi.fn().mockResolvedValue(null),
      },
    },
  },
}));

function mockViewportMatchMedia(options: {
  isDesktop: boolean;
  reducedMotion: boolean;
}) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches:
        (options.isDesktop && query.includes('min-width: 768px')) ||
        (options.reducedMotion && query.includes('prefers-reduced-motion')),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('BookDetailsView (Mobile Folio Swipe Deck vs Desktop Native Monograph)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetAdjacentPreloaderForTests();
    useCoverTransitionStore.getState().resetCoverTransitions();
    mockGetListData.mockReturnValue(undefined);
    mockGetBookData.mockReturnValue(undefined);
    mockBookGetUseQuery.mockReturnValue({data: null, isLoading: true});
    mockListReviewsUseQuery.mockReturnValue({data: [], isLoading: false});
    mockViewportMatchMedia({isDesktop: false, reducedMotion: true});
  });

  it('renders Exhibition Monograph skeleton initially when cache is cold', () => {
    const testQueryClient = createTestQueryClient();
    const {container} = render(
      <QueryClientProvider client={testQueryClient}>
        <MemoryRouter initialEntries={['/library/123/book/456']}>
          <Routes>
            <Route
              path="/library/:libraryId/book/:bookId"
              element={<BookDetailsView />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(container.querySelector('.animate-pulse')).toBeInTheDocument();
  });

  it('normalizes route boundary keys so navigating between books never remounts the view', () => {
    expect(getRouteBoundaryKey('/library/lib-1/book/book-a')).toBe(
      '/library/lib-1/book',
    );
    expect(getRouteBoundaryKey('/library/lib-1/book/book-b')).toBe(
      '/library/lib-1/book',
    );
    expect(getRouteBoundaryKey('/library/lib-2/book/book-a')).toBe(
      '/library/lib-2/book',
    );
    expect(getRouteBoundaryKey('/library/lib-1/collection')).toBe(
      '/library/lib-1/collection',
    );
  });

  it('mounts constant O(1) 3-slot folio deck on mobile (< 768px) and gates reviews/insights to active slot', () => {
    mockGetListData.mockReturnValue(mockBooksList);
    mockBookGetUseQuery.mockImplementation((input, opts) => ({
      data:
        opts?.initialData?.() ||
        mockBooksList.find(b => b.id === input.bookId) ||
        null,
      isLoading: false,
    }));

    const testQueryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={testQueryClient}>
        <MemoryRouter initialEntries={['/library/123/book/b-2']}>
          <Routes>
            <Route
              path="/library/:libraryId/book/:bookId"
              element={<BookDetailsView />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('book-details-mobile-folio')).toBeInTheDocument();
    expect(screen.getByTestId('book-swipe-deck')).toHaveAttribute(
      'data-variant',
      'folio',
    );
    expect(screen.getByTestId('book-swipe-slot--1')).toHaveAttribute(
      'data-book-id',
      'b-1',
    );
    expect(screen.getByTestId('book-swipe-slot-0')).toHaveAttribute(
      'data-book-id',
      'b-2',
    );
    expect(screen.getByTestId('book-swipe-slot-1')).toHaveAttribute(
      'data-book-id',
      'b-3',
    );
    expect(screen.getByTestId('book-deck-counter')).toHaveTextContent('2 of 5');

    const enabledReviewCalls = mockListReviewsUseQuery.mock.calls.filter(
      call => call[1]?.enabled === true,
    );
    expect(enabledReviewCalls.map(c => c[0].bookId)).toEqual(['b-2']);
  });

  it('advances and retreats through books on mobile via touch swipe gestures, keyboard arrows, and stepper buttons', async () => {
    mockGetListData.mockReturnValue(mockBooksList);
    mockBookGetUseQuery.mockImplementation((input, opts) => ({
      data:
        opts?.initialData?.() ||
        mockBooksList.find(b => b.id === input.bookId) ||
        null,
      isLoading: false,
    }));

    const testQueryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={testQueryClient}>
        <MemoryRouter initialEntries={['/library/123/book/b-2']}>
          <Routes>
            <Route
              path="/library/:libraryId/book/:bookId"
              element={<BookDetailsView />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('book-deck-counter')).toHaveTextContent('2 of 5');

    const deck = screen.getByTestId('book-swipe-deck');
    fireEvent.touchStart(deck, {touches: [{clientX: 300, clientY: 200}]});
    fireEvent.touchMove(deck, {touches: [{clientX: 140, clientY: 202}]});
    fireEvent.touchEnd(deck, {changedTouches: [{clientX: 140, clientY: 202}]});

    await waitFor(() => {
      expect(screen.getByTestId('book-deck-counter')).toHaveTextContent(
        '3 of 5',
      );
    });
    expect(screen.getByTestId('book-swipe-slot-0')).toHaveAttribute(
      'data-book-id',
      'b-3',
    );

    fireEvent.keyDown(window, {key: 'ArrowRight'});
    await waitFor(() => {
      expect(screen.getByTestId('book-deck-counter')).toHaveTextContent(
        '4 of 5',
      );
    });

    fireEvent.keyDown(window, {key: 'ArrowLeft'});
    await waitFor(() => {
      expect(screen.getByTestId('book-deck-counter')).toHaveTextContent(
        '3 of 5',
      );
    });
  });

  it('renders native-scroll single-slot Monograph on desktop (>= 768px) with zero swipe deck and adjacent-book stepper hover preview', async () => {
    mockViewportMatchMedia({isDesktop: true, reducedMotion: false});
    window.scrollTo = vi.fn();

    mockGetListData.mockReturnValue(mockBooksList);
    mockBookGetUseQuery.mockImplementation((input, opts) => ({
      data:
        opts?.initialData?.() ||
        mockBooksList.find(b => b.id === input.bookId) ||
        null,
      isLoading: false,
    }));

    const testQueryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={testQueryClient}>
        <MemoryRouter initialEntries={['/library/123/book/b-2']}>
          <Routes>
            <Route
              path="/library/:libraryId/book/:bookId"
              element={<BookDetailsView />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      screen.getByTestId('book-details-desktop-monograph'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('book-swipe-deck')).toBeNull();
    expect(
      screen.getByRole('heading', {level: 1, name: 'Piranesi'}),
    ).toBeInTheDocument();

    // Focusing or hovering Next Book button reveals adjacent-book micro-preview for b-3 ('Invisible Cities')
    const nextBtn = screen.getByRole('button', {name: 'Next Book'});
    fireEvent.focus(nextBtn);
    expect(screen.getByTestId('adjacent-book-preview')).toHaveTextContent(
      'Invisible Cities',
    );

    // Clicking Next Book advances to b-3 and resets window scroll
    fireEvent.click(nextBtn);
    await waitFor(() => {
      expect(screen.getByTestId('book-deck-counter')).toHaveTextContent(
        '3 of 5',
      );
    });
    expect(
      screen.getByRole('heading', {level: 1, name: 'Invisible Cities'}),
    ).toBeInTheDocument();
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('tracks active book in coverTransitionStore and arms reverse cover flight on Back click', async () => {
    mockViewportMatchMedia({isDesktop: false, reducedMotion: false});

    mockGetListData.mockReturnValue(mockBooksList);
    mockBookGetUseQuery.mockImplementation((input, opts) => ({
      data:
        opts?.initialData?.() ||
        mockBooksList.find(b => b.id === input.bookId) ||
        null,
      isLoading: false,
    }));

    useCoverTransitionStore.getState().armCoverTransition({
      libraryId: '123',
      bookId: 'b-2',
      originSurface: 'library-grid',
      originRouteKey: '/library/123/collection',
      scrollY: 512,
      coverPreview: {
        title: 'Piranesi',
        author: 'Susanna Clarke',
      },
    });

    const testQueryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={testQueryClient}>
        <MemoryRouter
          initialEntries={[
            {
              pathname: '/library/123/book/b-2',
              state: {
                from: '/library/123/collection',
                bookList: mockBooksList.map(b => b.id),
              },
            },
          ]}
        >
          <Routes>
            <Route
              path="/library/:libraryId/book/:bookId"
              element={<BookDetailsView />}
            />
            <Route
              path="/library/:libraryId/collection"
              element={<div data-testid="shelf-destination">Shelf View</div>}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    mockViewportMatchMedia({isDesktop: false, reducedMotion: true});
    fireEvent.keyDown(window, {key: 'ArrowRight'});

    await waitFor(() => {
      expect(useCoverTransitionStore.getState().activeTransition?.bookId).toBe(
        'b-3',
      );
    });
    expect(
      useCoverTransitionStore.getState().activeTransition?.initialBookId,
    ).toBe('b-2');

    mockViewportMatchMedia({isDesktop: false, reducedMotion: false});

    const backLinks = screen.getAllByLabelText('Back to Library');
    fireEvent.click(backLinks[0]);

    expect(useCoverTransitionStore.getState().activeTransition?.phase).toBe(
      'to-shelf',
    );
    expect(useCoverTransitionStore.getState().activeTransition?.bookId).toBe(
      'b-3',
    );
  });

  it('renders progressive EditorialProseSkeleton & ReviewListSkeleton while heavy details stream in, and queries indexed author siblings when list cache is cold', () => {
    mockViewportMatchMedia({isDesktop: true, reducedMotion: false});
    mockGetListData.mockReturnValue(undefined);
    mockGetBookData.mockReturnValue(undefined);

    const baseBookWithoutProse: Book = {
      id: 'b-cold',
      title: 'Right Ho, Jeeves',
      author: 'P. G. Wodehouse',
      addedAt: '2026-02-01T00:00:00.000Z',
      bookDetailsMetadata: {hasSynopsis: true, hasAuthorBio: true},
    };

    mockBookGetUseQuery.mockReturnValue({
      data: baseBookWithoutProse,
      isLoading: false,
      isFetching: true,
    });
    mockListReviewsUseQuery.mockReturnValue({
      data: undefined,
      isLoading: true,
    });
    mockBookListUseQuery.mockReturnValue({
      data: {
        books: [
          baseBookWithoutProse,
          {
            id: 'b-sib-1',
            title: 'The Code of the Woosters',
            author: 'P. G. Wodehouse',
            addedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
      isLoading: false,
    });

    const testQueryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={testQueryClient}>
        <MemoryRouter initialEntries={['/library/123/book/b-cold']}>
          <Routes>
            <Route
              path="/library/:libraryId/book/:bookId"
              element={<BookDetailsView />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Must render inline prose skeletons instead of flashing "No synopsis added yet."
    expect(screen.getByTestId('book-synopsis-skeleton')).toBeInTheDocument();
    expect(screen.getByTestId('book-author-bio-skeleton')).toBeInTheDocument();
    expect(screen.getByTestId('review-list-skeleton')).toBeInTheDocument();
    expect(
      screen.queryByText(/No synopsis added yet/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/No author biography added yet/i),
    ).not.toBeInTheDocument();

    // Indexed authorKey sibling query (`pageSize: 25`) powers "More by P. G. Wodehouse on Your Shelf" without 1,000-book list
    expect(mockBookListUseQuery).toHaveBeenCalledWith(
      {
        libraryId: '123',
        filter: {author: 'P. G. Wodehouse'},
        pageSize: 25,
      },
      expect.objectContaining({enabled: true}),
    );
    expect(screen.getByTestId('more-on-shelf-strip')).toBeInTheDocument();
    expect(screen.getByText(/The Code Of The Woosters/i)).toBeInTheDocument();
  });
});
