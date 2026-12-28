import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import {render, screen, fireEvent, waitFor, act} from '@testing-library/react';
import {BookSearch} from './BookSearch';
import {trpcVanilla} from '../../lib/trpc';

vi.mock('../../lib/trpc', () => ({
  trpcVanilla: {
    readingTracker: {
      searchUnified: {
        query: vi.fn(),
      },
    },
    catalog: {
      searchByIsbn: {
        mutate: vi.fn(),
      },
      searchByTitle: {
        mutate: vi.fn(),
      },
    },
  },
}));

describe('BookSearch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('handles empty unified search responses and forwards draft query to onOpenManualEntry', async () => {
    vi.mocked(trpcVanilla.readingTracker.searchUnified.query).mockResolvedValue(
      {
        libraryMatches: null as unknown as [],
        externalMatches: null as unknown as [],
      },
    );

    const onOpenManualEntry = vi.fn();

    render(
      <BookSearch
        existingBooks={[]}
        allowDuplicates={false}
        onAdd={vi.fn()}
        mode="reading"
        onOpenManualEntry={onOpenManualEntry}
      />,
    );

    const input = screen.getByPlaceholderText(
      /Search by title, author, or ISBN/i,
    );
    fireEvent.change(input, {target: {value: 'Nonexistent Tome'}});
    fireEvent.submit(input.closest('form')!);

    await waitFor(() => {
      expect(screen.getByTestId('book-search-empty-state')).toBeInTheDocument();
    });

    expect(
      screen.getByText('No Books Found for "Nonexistent Tome"'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('book-search-empty-manual-btn'));
    expect(onOpenManualEntry).toHaveBeenCalledWith('Nonexistent Tome');

    fireEvent.click(screen.getByRole('button', {name: /^Clear Search$/i}));
    expect(
      screen.queryByTestId('book-search-empty-state'),
    ).not.toBeInTheDocument();
  });

  it('renders instant 0ms local shelf matches and badges catalog duplicates in library mode', async () => {
    vi.mocked(trpcVanilla.catalog.searchByTitle.mutate).mockResolvedValue([
      {
        title: 'Piranesi',
        author: 'Susanna Clarke',
        isbn: '9781635575637',
        coverUrl: 'https://broken.example.com/piranesi.jpg',
        publishedDate: '2020',
      },
      {
        title: 'Jonathan Strange & Mr Norrell',
        author: 'Susanna Clarke',
        isbn: '9781582344164',
        coverUrl: '',
        publishedDate: '2004',
      },
    ]);

    const onAdd = vi.fn().mockResolvedValue(undefined);

    render(
      <BookSearch
        existingBooks={[
          {
            title: 'Piranesi',
            author: 'Susanna Clarke',
            isbn: '9781635575637',
            coverUrl: '',
            publishedDate: '2020',
          },
        ]}
        allowDuplicates={false}
        onAdd={onAdd}
        mode="library"
      />,
    );

    const input = screen.getByPlaceholderText(
      /Search by title, author, or ISBN/i,
    );
    fireEvent.change(input, {target: {value: 'Piranesi'}});

    // 0ms local match renders immediately before network submit
    expect(
      screen.getByTestId('book-search-local-library-matches'),
    ).toBeInTheDocument();
    expect(screen.getByText('On Shelf')).toBeInTheDocument();

    fireEvent.submit(input.closest('form')!);

    expect(
      await screen.findByText('Jonathan Strange & Mr Norrell'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('book-search-in-library-badge'),
    ).toHaveTextContent('In This Library');

    // Broken image falls back cleanly to MonographCoverFallback
    const brokenImg = document.querySelector(
      'img[src="https://broken.example.com/piranesi.jpg"]',
    );
    expect(brokenImg).not.toBeNull();
    fireEvent.error(brokenImg!);
    expect(
      document.querySelector(
        'img[src="https://broken.example.com/piranesi.jpg"]',
      ),
    ).toBeNull();

    // Non-duplicate catalog book can be added normally
    const addButtons = screen.getAllByRole('button', {
      name: /^Add( to Library)?$/i,
    });
    fireEvent.click(addButtons[0]);
    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledWith(
        expect.objectContaining({title: 'Jonathan Strange & Mr Norrell'}),
      );
    });
  });

  it('auto-triggers 350ms debounced catalog search and routes 13-digit ISBNs to catalog.searchByIsbn', async () => {
    vi.useFakeTimers();
    vi.mocked(trpcVanilla.catalog.searchByIsbn.mutate).mockResolvedValue({
      title: 'The Odyssey',
      author: 'Homer',
      isbn: '9780140449136',
      coverUrl: '',
      publishedDate: '1996',
    });

    render(
      <BookSearch
        existingBooks={[]}
        allowDuplicates={false}
        onAdd={vi.fn()}
        mode="library"
      />,
    );

    const input = screen.getByPlaceholderText(
      /Search by title, author, or ISBN/i,
    );

    // IME composition Enter (keyCode 229) is prevented
    const imeEnter = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(imeEnter, 'keyCode', {value: 229});
    input.dispatchEvent(imeEnter);
    expect(imeEnter.defaultPrevented).toBe(true);

    fireEvent.change(input, {target: {value: '978-0-14-044913-6'}});
    expect(trpcVanilla.catalog.searchByIsbn.mutate).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(360);
    });

    expect(trpcVanilla.catalog.searchByIsbn.mutate).toHaveBeenCalledWith({
      isbn: '9780140449136',
      priority: 'INTERACTIVE',
    });
  });
});
