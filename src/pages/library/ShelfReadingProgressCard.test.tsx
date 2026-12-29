import {describe, it, expect, vi} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {ShelfReadingProgressCard} from './ShelfReadingProgressCard';
import type {Book} from '../../types';

function makeBook(id: string, readingStatus?: Book['readingStatus']): Book {
  return {
    id,
    title: `Book ${id}`,
    author: 'Author',
    readingStatus,
    addedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('ShelfReadingProgressCard', () => {
  it('computes read percentage, status counts, and triggers status pill & swipe callbacks', () => {
    const onSelectStatus = vi.fn();
    const books: Book[] = [
      makeBook('1', 'finished'),
      makeBook('2', 'finished'),
      makeBook('3', 'reading'),
      makeBook('4', 'want_to_read'),
      makeBook('5', 'unset'),
    ];

    render(
      <MemoryRouter>
        <ShelfReadingProgressCard
          books={books}
          libraryId="lib-1"
          onSelectStatus={onSelectStatus}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByTestId('shelf-reading-progress-card'),
    ).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '40',
    );
    expect(screen.getByTestId('shelf-progress-swipe-unread')).toHaveTextContent(
      'Have You Read It?',
    );

    fireEvent.click(screen.getByTestId('shelf-ledger-pill-unread'));
    expect(onSelectStatus).toHaveBeenCalledWith('unread');

    fireEvent.click(screen.getByTestId('shelf-ledger-pill-finished'));
    expect(onSelectStatus).toHaveBeenCalledWith('finished');
  });
});
