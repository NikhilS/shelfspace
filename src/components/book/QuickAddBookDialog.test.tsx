import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {QuickAddBookDialog} from './QuickAddBookDialog';
import {useAuth} from '../../stores/authStore';
import {useEntityCacheStore} from '../../stores/entityCacheStore';

const {
  mockNavigate,
  mockBatchUpsertMutate,
  mockStageBooksMutate,
  mockSearchUnifiedQuery,
  mockSearchByTitleMutate,
  mockTrackBookMutate,
} = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockBatchUpsertMutate: vi.fn().mockResolvedValue({success: true}),
  mockStageBooksMutate: vi.fn().mockResolvedValue({
    staged: [{id: 'st-1', title: 'Project Hail Mary'}],
    deduplicatedCount: 0,
    pendingStagedCount: 1,
  }),
  mockSearchUnifiedQuery: vi.fn().mockResolvedValue({
    libraryMatches: [
      {
        bookId: 'existing-lib-book-1',
        libraryId: 'lib123',
        libraryName: 'Living Room Shelf',
        isVirtual: false,
        ownershipStatus: 'owned',
        title: 'The Left Hand of Darkness',
        author: 'Ursula K. Le Guin',
        readingStatus: 'unset',
      },
    ],
    externalMatches: [
      {
        title: 'Piranesi',
        author: 'Susanna Clarke',
        isbn: '9781635575637',
      },
    ],
  }),
  mockSearchByTitleMutate: vi.fn().mockResolvedValue([
    {
      title: 'Project Hail Mary',
      author: 'Andy Weir',
      isbn: '9780593135204',
    },
  ]),
  mockTrackBookMutate: vi.fn().mockResolvedValue({success: true}),
}));

vi.mock('../../stores/authStore', () => ({
  useAuth: vi.fn(),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...(actual as Record<string, unknown>),
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      book: {
        list: {invalidate: vi.fn(), getData: vi.fn(), setData: vi.fn()},
      },
      library: {
        list: {invalidate: vi.fn(), setData: vi.fn()},
        get: {invalidate: vi.fn(), setData: vi.fn()},
      },
      staging: {
        list: {invalidate: vi.fn()},
      },
      readingTracker: {
        getShelf: {invalidate: vi.fn(), setData: vi.fn(), getData: vi.fn()},
        getUnreadLibraryBooks: {
          invalidate: vi.fn(),
          setData: vi.fn(),
          getData: vi.fn(),
        },
      },
    }),
    book: {
      list: {
        useQuery: vi.fn(() => ({
          data: {books: []},
          isLoading: false,
        })),
      },
    },
    readingTracker: {
      getShelf: {
        useQuery: vi.fn(() => ({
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
        })),
      },
      getUnreadLibraryBooks: {
        useQuery: vi.fn(() => ({
          data: [],
          isLoading: false,
        })),
      },
    },
  },
  trpcVanilla: {
    book: {
      batchUpsert: {
        mutate: mockBatchUpsertMutate,
      },
    },
    staging: {
      stageBooks: {
        mutate: mockStageBooksMutate,
      },
    },
    readingTracker: {
      searchUnified: {
        query: mockSearchUnifiedQuery,
      },
      trackBook: {
        mutate: mockTrackBookMutate,
      },
    },
    catalog: {
      searchByIsbn: {
        mutate: vi.fn().mockResolvedValue(null),
      },
      searchByTitle: {
        mutate: mockSearchByTitleMutate,
      },
    },
  },
}));

describe('QuickAddBookDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useEntityCacheStore.getState().clearAllEntities();
    (
      useAuth as unknown as {mockReturnValue: (...args: unknown[]) => unknown}
    ).mockReturnValue({
      user: {uid: 'user1', email: 'reader@example.com'},
    });
  });

  it('supports multi-book sessions in Reading Mode (stays open with session counter) and exposes top mode strip above search', async () => {
    const onClose = vi.fn();
    const queryClient = new QueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <QuickAddBookDialog
            isOpen={true}
            onClose={onClose}
            mode="reading"
            initialStatus="reading"
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('quick-add-context-badge')).toHaveTextContent(
      'Personal Reading Shelf',
    );
    expect(screen.getByTestId('quick-add-mode-strip')).toBeInTheDocument();
    expect(
      screen.queryByTestId('quick-add-mode-camera'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('radio', {name: 'Currently Reading'}),
    ).toHaveAttribute('aria-checked', 'true');

    const searchInput = screen.getByPlaceholderText(
      /Search by title, author, or ISBN/i,
    );
    fireEvent.change(searchInput, {target: {value: 'Piranesi'}});
    fireEvent.submit(searchInput.closest('form')!);

    expect(await screen.findByText('Piranesi')).toBeInTheDocument();

    const addButtons = screen.getAllByRole('button', {
      name: /Add to Currently Reading/i,
    });
    fireEvent.click(addButtons[0]);

    await waitFor(() => {
      expect(mockBatchUpsertMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          libraryId: 'virtual_user1',
          operations: [
            expect.objectContaining({
              type: 'create',
              data: expect.objectContaining({
                title: 'Piranesi',
                ownershipStatus: 'unowned',
                readingStatus: 'reading',
              }) as unknown,
            }),
          ],
        }),
      );
    });

    // Dialog remains open for multi-book adding and shows "1 added · Done"
    expect(onClose).not.toHaveBeenCalled();
    const doneBtn = await screen.findByTestId('quick-add-session-done');
    expect(doneBtn).toHaveTextContent('1');
    fireEvent.click(doneBtn);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Tapping Barcode in the top mode strip deep-links directly to ?tab=scan&q=Piranesi&status=reading
    fireEvent.click(screen.getByTestId('quick-add-mode-scan'));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/reading/add?tab=scan&q=Piranesi&status=reading',
    );
  });

  it('prevents accidental duplicate creation by default in Library Mode unless Allow duplicates is checked', async () => {
    useEntityCacheStore.getState().hydrateLibraryBooks('lib-42', [
      {
        id: 'owned-1',
        libraryId: 'lib-42',
        title: 'Project Hail Mary',
        author: 'Andy Weir',
        isbn: '9780593135204',
        coverUrl: '',
        publishedDate: '2021',
        addedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);

    const onClose = vi.fn();
    const queryClient = new QueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <QuickAddBookDialog
            isOpen={true}
            onClose={onClose}
            mode="library"
            libraryId="lib-42"
            libraryName="Home Study"
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('quick-add-context-badge')).toHaveTextContent(
      'Library Shelf',
    );

    const searchInput = screen.getByPlaceholderText(
      /Search by title, author, or ISBN/i,
    );
    fireEvent.change(searchInput, {target: {value: 'Project Hail Mary'}});
    fireEvent.submit(searchInput.closest('form')!);

    // Instant local match and catalog result both surface "In This Library"
    expect(
      await screen.findByTestId('book-search-local-library-matches'),
    ).toBeInTheDocument();
    expect(
      await screen.findByTestId('book-search-in-library-badge'),
    ).toBeInTheDocument();
    expect(mockBatchUpsertMutate).not.toHaveBeenCalled();

    // Opting in to "Allow duplicates" unlocks "Add Copy"
    fireEvent.click(screen.getByTestId('quick-add-allow-duplicates'));
    const addCopyBtn = await screen.findByRole('button', {name: /Add Copy/i});
    fireEvent.click(addCopyBtn);

    await waitFor(() => {
      expect(mockBatchUpsertMutate).toHaveBeenCalledTimes(1);
    });
  });

  it('switches to Stage for Review destination and forwards ?tab=camera&destination=staging&note=... from top mode strip', async () => {
    const onClose = vi.fn();
    const queryClient = new QueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <QuickAddBookDialog
            isOpen={true}
            onClose={onClose}
            mode="library"
            libraryId="lib-42"
            libraryName="Home Study"
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByTestId('quick-add-dest-staging'));
    fireEvent.change(screen.getByTestId('quick-add-staging-note'), {
      target: {value: 'Gift suggestion'},
    });

    const searchInput = screen.getByPlaceholderText(
      /Search by title, author, or ISBN/i,
    );
    fireEvent.change(searchInput, {target: {value: 'Project Hail Mary'}});
    fireEvent.submit(searchInput.closest('form')!);

    expect(await screen.findByText('Project Hail Mary')).toBeInTheDocument();

    const stageButtons = screen.getAllByRole('button', {name: /Stage/i});
    fireEvent.click(stageButtons[0]);

    await waitFor(() => {
      expect(mockStageBooksMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          libraryId: 'lib-42',
          source: 'ui',
          sourceLabel: 'Gift suggestion',
          autoEnrich: true,
        }),
      );
    });

    // Tapping Shelf Photo in top mode strip forwards tab, query, destination, and note
    fireEvent.click(screen.getByTestId('quick-add-mode-camera'));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/library/lib-42/add?tab=camera&q=Project+Hail+Mary&destination=staging&note=Gift+suggestion',
    );
  });
});
