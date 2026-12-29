import {describe, it, expect, vi} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {TopAuthorsCard} from './TopAuthorsCard';
import type {Book} from '../../types';

describe('TopAuthorsCard', () => {
  it('groups author spelling variants under a canonical display name and triggers 1-tap author filtering', () => {
    const onSelectAuthor = vi.fn();
    const books: Book[] = [
      {
        id: '1',
        title: 'Right Ho, Jeeves',
        author: 'PG Wodehouse',
        readingStatus: 'finished',
        addedAt: '2026-01-01',
      },
      {
        id: '2',
        title: 'The Code of the Woosters',
        author: 'P. G. Wodehouse',
        readingStatus: 'unset',
        addedAt: '2026-01-02',
      },
      {
        id: '3',
        title: 'Psmith, Journalist',
        author: 'P G Wodehouse',
        readingStatus: 'reading',
        addedAt: '2026-01-03',
      },
      {
        id: '4',
        title: 'The Dispossessed',
        author: 'Ursula K. Le Guin',
        readingStatus: 'finished',
        addedAt: '2026-01-04',
      },
    ];

    render(<TopAuthorsCard books={books} onSelectAuthor={onSelectAuthor} />);

    expect(screen.getByTestId('top-authors-card')).toBeInTheDocument();
    expect(screen.getByText('2 authors')).toBeInTheDocument();

    const wodehouseBtn = screen.getByTestId('top-author-row-p g wodehouse');
    expect(wodehouseBtn).toHaveTextContent('P. G. Wodehouse');
    expect(wodehouseBtn).toHaveTextContent('1 read');
    expect(wodehouseBtn).toHaveTextContent('3');

    fireEvent.click(wodehouseBtn);
    expect(onSelectAuthor).toHaveBeenCalledWith('P. G. Wodehouse');
  });
});
