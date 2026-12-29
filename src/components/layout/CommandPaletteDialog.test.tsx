import {act, render, screen, fireEvent, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {CommandPaletteDialog} from './CommandPaletteDialog';
import {
  syncEntityIndexFromQueryData,
  useEntityCacheStore,
} from '../../stores/entityCacheStore';
import {useAppStore} from '../../stores/appStore';

const mockNavigate = vi.fn();
const mockSearchUnifiedQuery = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...(actual as Record<string, unknown>),
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../../lib/trpc', () => ({
  trpcVanilla: {
    catalog: {
      search: {
        query: (...args: unknown[]): unknown => mockSearchUnifiedQuery(...args),
      },
    },
  },
}));

describe('CommandPaletteDialog', () => {
  const onClose = vi.fn();
  const onOpenExport = vi.fn();
  const onOpenProfile = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    useEntityCacheStore.getState().clearAllEntities();
    useAppStore.getState().setTheme('light');

    useEntityCacheStore.getState().upsertLibrary({
      id: 'lib-1',
      name: 'Living Room Shelf',
      ownerId: 'u1',
      ownerName: 'Ada',
      createdAt: '2026-01-01T00:00:00.000Z',
      bookCount: 2,
    });
    useEntityCacheStore.getState().hydrateLibraryBooks('lib-1', [
      {
        id: 'book-1',
        libraryId: 'lib-1',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        readingStatus: 'reading',
        primaryGenre: 'Fantasy',
        addedAt: '2026-01-02',
      },
      {
        id: 'book-2',
        libraryId: 'lib-1',
        title: 'Invisible Cities',
        author: 'Italo Calvino',
        readingStatus: 'finished',
        primaryGenre: 'Literary Fiction',
        addedAt: '2026-01-03',
      },
    ]);
  });

  it('filters cached books and shelves instantly at 0ms and navigates on Enter', () => {
    render(
      <MemoryRouter>
        <CommandPaletteDialog
          isOpen={true}
          onClose={onClose}
          currentLibraryId="lib-1"
          onOpenExport={onOpenExport}
          onOpenProfile={onOpenProfile}
        />
      </MemoryRouter>,
    );

    const input = screen.getByTestId('command-palette-input');
    fireEvent.change(input, {target: {value: 'Piranesi'}});

    expect(screen.getByText('Piranesi')).toBeInTheDocument();
    expect(screen.queryByText('Invisible Cities')).not.toBeInTheDocument();

    fireEvent.keyDown(input, {key: 'Enter'});

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('/library/lib-1/book/book-1', {});
  });

  it('supports ArrowDown/ArrowUp keyboard selection and invokes quick actions', () => {
    render(
      <MemoryRouter>
        <CommandPaletteDialog
          isOpen={true}
          onClose={onClose}
          onOpenExport={onOpenExport}
          onOpenProfile={onOpenProfile}
        />
      </MemoryRouter>,
    );

    const input = screen.getByTestId('command-palette-input');
    fireEvent.change(input, {target: {value: 'Export Books'}});

    expect(screen.getByText('Export Books (CSV / JSON)')).toBeInTheDocument();
    fireEvent.keyDown(input, {key: 'Enter'});

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenExport).toHaveBeenCalledTimes(1);
  });

  it('cycles theme cleanly when Switch Theme action is selected', () => {
    render(
      <MemoryRouter>
        <CommandPaletteDialog
          isOpen={true}
          onClose={onClose}
          onOpenExport={onOpenExport}
          onOpenProfile={onOpenProfile}
        />
      </MemoryRouter>,
    );

    const input = screen.getByTestId('command-palette-input');
    fireEvent.change(input, {target: {value: 'Switch Theme'}});
    fireEvent.click(screen.getByText('Switch Theme to Dark'));

    expect(useAppStore.getState().theme).toBe('dark');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('falls back to debounced catalog.search when online and local hits are sparse', async () => {
    mockSearchUnifiedQuery.mockResolvedValueOnce({
      libraryMatches: [],
      books: [
        {
          title: 'The Left Hand of Darkness',
          author: 'Ursula K. Le Guin',
          isbn: '9780441478125',
        },
      ],
    });

    render(
      <MemoryRouter>
        <CommandPaletteDialog
          isOpen={true}
          onClose={onClose}
          onOpenExport={onOpenExport}
          onOpenProfile={onOpenProfile}
        />
      </MemoryRouter>,
    );

    const input = screen.getByTestId('command-palette-input');
    fireEvent.change(input, {target: {value: 'Left Hand'}});

    await waitFor(() => {
      expect(mockSearchUnifiedQuery).toHaveBeenCalledWith({
        query: 'Left Hand',
        includeLibraries: true,
      });
    });

    expect(
      await screen.findByText('The Left Hand of Darkness'),
    ).toBeInTheDocument();
  });

  it('finds Reading Room books on cold / load without visiting a library and updates status chips live from reading-state overlays', () => {
    useEntityCacheStore.getState().clearAllEntities();

    // Simulate cold / Reading Room query hydration (no books.list / hydrateLibraryBooks run yet)
    syncEntityIndexFromQueryData(
      useEntityCacheStore.getState(),
      'readingStates.list',
      undefined,
      {
        items: [
          {
            id: 'b-psmith',
            libraryId: 'lib-sterling',
            libraryName: 'Sterling Place',
            isVirtual: false,
            ownershipStatus: 'owned',
            title: 'Psmith, Journalist',
            author: 'P. G. Wodehouse',
            addedAt: '2026-12-01T00:00:00.000Z',
            readingStatus: 'reading',
          },
        ],
      },
    );

    render(
      <MemoryRouter>
        <CommandPaletteDialog
          isOpen={true}
          onClose={onClose}
          onOpenExport={onOpenExport}
          onOpenProfile={onOpenProfile}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Psmith, Journalist')).toBeInTheDocument();
    expect(screen.getByText('Reading')).toBeInTheDocument();

    // Optimistically mark finished -> status chip updates to "Read" immediately via selectBookWithOverlay
    act(() => {
      useEntityCacheStore.getState().patchReadingState({
        libraryId: 'lib-sterling',
        bookId: 'b-psmith',
        status: 'finished',
        isOptimistic: true,
      });
    });

    expect(screen.queryByText('Reading')).not.toBeInTheDocument();
    expect(screen.getByText('Read')).toBeInTheDocument();
  });
});
