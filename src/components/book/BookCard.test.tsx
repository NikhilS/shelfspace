import {describe, it, expect, vi} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {BookCard} from './BookCard';
import type {Book} from '../../types';

describe('BookCard component', () => {
  const mockBook = {
    id: 'book1',
    addedBy: 'user1',
    addedAt: {
      toDate: () => new Date(),
      seconds: 0,
      nanoseconds: 0,
      isEqual: () => true,
    } as unknown as Book['addedAt'],
    title: 'the great gatsby',
    author: 'f. scott fitzgerald',
    isbn: '123456',
    coverUrl: 'http://example.com/cover.jpg',
    publishedDate: '1925',
  };

  it('renders standard book card correctly with cover', () => {
    render(<BookCard book={mockBook} canEdit={false} />);
    const img = screen.getByRole('img');
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute('src', 'http://example.com/cover.jpg');
    expect(img).toHaveAttribute('alt', mockBook.title);
  });

  it('renders standard book card without cover', () => {
    const noCoverBook = {...mockBook, coverUrl: ''};
    render(<BookCard book={noCoverBook} canEdit={false} />);
    expect(screen.getAllByText('The Great Gatsby')[0]).toBeInTheDocument();
    expect(screen.getAllByText('F. Scott Fitzgerald')[0]).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('calls onClick when card is clicked', () => {
    const handleClick = vi.fn();
    render(<BookCard book={mockBook} canEdit={false} onClick={handleClick} />);

    // click the wrapper
    // the text or img might be easier to target or we can target by testid, but let's query the img
    const img = screen.getByRole('img');
    fireEvent.click(img);
    expect(handleClick).toHaveBeenCalledTimes(1);
  });

  it('does not show delete button if canEdit is false', () => {
    // Delete has been removed from card
    render(<BookCard book={mockBook} canEdit={false} />);
    const deleteButton = screen.queryByRole('button', {name: /×/i});
    expect(deleteButton).not.toBeInTheDocument();
  });

  it('renders primaryGenre badge without subgenres pills when provided', () => {
    const bookWithTaxonomy = {
      ...mockBook,
      primaryGenre: 'Science Fiction',
      subgenres: ['Cyberpunk', 'Space Opera'],
    };
    render(<BookCard book={bookWithTaxonomy} canEdit={false} />);
    expect(screen.getByText('Science Fiction')).toBeInTheDocument();
    expect(screen.queryByText('Cyberpunk')).not.toBeInTheDocument();
    expect(screen.queryByText('Space Opera')).not.toBeInTheDocument();
  });

  it('renders a semantic stretched link inside Router, reveals checkbox on focus-visible, and shows reading status cue', () => {
    const onNavigateBook = vi.fn();
    const onSelectBook = vi.fn();
    render(
      <MemoryRouter>
        <BookCard
          book={{...mockBook, libraryId: 'lib-1', readingStatus: 'finished'}}
          canEdit={true}
          onNavigateBook={onNavigateBook}
          onSelectBook={onSelectBook}
        />
      </MemoryRouter>,
    );

    const link = screen.getByRole('link', {name: 'The Great Gatsby'});
    expect(link).toHaveAttribute('href', '/library/lib-1/book/book1');
    expect(link.closest('h3')).toHaveClass('line-clamp-2');
    expect(screen.getByText('Read')).toBeInTheDocument();

    const checkboxBtn = screen.getByRole('button', {name: 'Select book'});
    expect(checkboxBtn).toHaveClass('focus-visible:opacity-100');

    fireEvent.click(checkboxBtn);
    expect(onSelectBook).toHaveBeenCalledTimes(1);
    expect(onNavigateBook).not.toHaveBeenCalled();

    fireEvent.click(link);
    expect(onNavigateBook).toHaveBeenCalledWith('book1');
  });
});
