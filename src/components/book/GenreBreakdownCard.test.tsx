import {describe, it, expect, vi} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {GenreBreakdownCard} from './GenreBreakdownCard';

describe('GenreBreakdownCard', () => {
  it('aggregates, sorts, and renders top genres with book counts and percentage shares', () => {
    const onSelectGenre = vi.fn();
    render(
      <GenreBreakdownCard
        books={[
          {primaryGenre: 'Science Fiction'},
          {primaryGenre: 'Science Fiction'},
          {primaryGenre: 'Philosophy'},
        ]}
        eyebrow="Books Read by Genre"
        headerRight="3 books read"
        onSelectGenre={onSelectGenre}
      />,
    );

    expect(screen.getByText('Books Read by Genre')).toBeInTheDocument();
    expect(screen.getByText('3 books read')).toBeInTheDocument();
    expect(screen.getByText('Science Fiction')).toBeInTheDocument();
    expect(screen.getByText('2 books')).toBeInTheDocument();
    expect(screen.getByText('67%')).toBeInTheDocument();
    expect(screen.getByText('Philosophy')).toBeInTheDocument();
    expect(screen.getByText('1 book')).toBeInTheDocument();
    expect(screen.getByText('33%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: /Science Fiction/i}));
    expect(onSelectGenre).toHaveBeenCalledWith('Science Fiction');
  });

  it('rolls remaining genres past maxCategories into an Other bar', () => {
    const onSelectGenre = vi.fn();
    render(
      <GenreBreakdownCard
        books={[
          {primaryGenre: 'Fiction'},
          {primaryGenre: 'Fiction'},
          {primaryGenre: 'History'},
          {primaryGenre: 'History'},
          {primaryGenre: 'Poetry'},
          {primaryGenre: 'Essays'},
        ]}
        maxCategories={2}
        onSelectGenre={onSelectGenre}
      />,
    );

    expect(screen.getByText('Fiction')).toBeInTheDocument();
    expect(screen.getByText('History')).toBeInTheDocument();
    expect(screen.getByText('Other')).toBeInTheDocument();
    // Poetry + Essays = 2 books (33%) rolled into Other
    expect(screen.getAllByText('2 books').length).toBe(3);
  });

  it('renders custom empty message when no genres exist', () => {
    render(
      <GenreBreakdownCard
        books={[]}
        emptyMessage="No finished books categorized yet."
      />,
    );

    expect(
      screen.getByText('No finished books categorized yet.'),
    ).toBeInTheDocument();
  });
});
