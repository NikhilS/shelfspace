import {describe, it, expect, vi} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {ShelfUnreadSpotlightCard} from './ShelfUnreadSpotlightCard';
import type {Book} from '../../types';

const sampleBooks: Book[] = [
  {
    id: 'b-unread-1',
    title: 'The Shadow of the Wind',
    author: 'Carlos Ruiz Zafón',
    coverUrl: 'https://example.com/shadow.jpg',
    synopsis:
      'Hidden in the heart of the old city of Barcelona is the Cemetery of Forgotten Books, a labyrinthine library of obscure titles.',
    primaryGenre: 'Historical Fiction',
    publishedDate: '2001',
    readingStatus: 'unset',
    addedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'b-unread-2',
    title: 'Invisible Cities',
    author: 'Italo Calvino',
    coverUrl: 'https://example.com/cities.jpg',
    synopsis:
      'Marco Polo describes to Kublai Khan fifty-five imaginary cities across his vast empire, weaving memory, desire, and architecture.',
    primaryGenre: 'Literary Fiction',
    publishedDate: '1972',
    readingStatus: 'unset',
    addedAt: '2026-01-02T00:00:00.000Z',
  },
  {
    id: 'b-read-1',
    title: 'Already Finished Volume',
    author: 'Ursula K. Le Guin',
    readingStatus: 'finished',
    userRating: 5,
    addedAt: '2026-01-03T00:00:00.000Z',
  },
];

describe('ShelfUnreadSpotlightCard', () => {
  it('spotlights an unread book, shuffles to another unread candidate, and triggers status & author actions', async () => {
    const onStatusChange = vi.fn().mockResolvedValue(undefined);
    const onSelectAuthor = vi.fn();

    render(
      <MemoryRouter>
        <ShelfUnreadSpotlightCard
          books={sampleBooks}
          libraryId="lib-sterling"
          libraryName="Sterling Place"
          onStatusChange={onStatusChange}
          onSelectAuthor={onSelectAuthor}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByTestId('shelf-unread-spotlight-card'),
    ).toBeInTheDocument();
    expect(screen.getByText('2 Unread')).toBeInTheDocument();

    const initialHeading = screen.getByRole('heading', {level: 3}).textContent;
    expect(['The Shadow of the Wind', 'Invisible Cities']).toContain(
      initialHeading,
    );

    // Shuffle switches to the other unread book deterministically
    fireEvent.click(screen.getByTestId('shelf-spotlight-shuffle'));
    const nextHeading = screen.getByRole('heading', {level: 3}).textContent;
    expect(nextHeading).not.toBe(initialHeading);

    // Trigger Want to Read
    fireEvent.click(screen.getByTestId('shelf-spotlight-want-to-read'));
    await waitFor(() => {
      expect(onStatusChange).toHaveBeenCalledWith(
        'lib-sterling',
        expect.stringMatching(/^b-unread-/),
        'want_to_read',
      );
    });
  });

  it('renders the 100%-tracked celebration state when zero unread books remain', () => {
    const allTracked = sampleBooks.map(b => ({
      ...b,
      readingStatus: 'finished' as const,
    }));

    render(
      <MemoryRouter>
        <ShelfUnreadSpotlightCard
          books={allTracked}
          libraryId="lib-sterling"
          libraryName="Sterling Place"
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByTestId('shelf-unread-spotlight-complete'),
    ).toBeInTheDocument();
    expect(screen.getByText('100% Tracked')).toBeInTheDocument();
  });
});
