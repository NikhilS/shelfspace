import {renderHook, act} from '@testing-library/react';
import {useBookFilters} from './useBookFilters';
import {BrowserRouter} from 'react-router-dom';
import {type Book} from '../types';
import {describe, it, expect, beforeEach} from 'vitest';

const mockBooks: Book[] = [
  {
    id: '1',
    title: 'Zebra',
    author: 'Author Z',
    addedAt: {toMillis: () => 100},
    addedBy: 'test-user',
  },
  {
    id: '2',
    title: 'Apple',
    author: 'Author A',
    addedAt: {toMillis: () => 200},
    addedBy: 'test-user',
  },
  {
    id: '3',
    title: 'Banana',
    author: 'Author B',
    addedAt: {toMillis: () => 300},
    addedBy: 'test-user',
  },
];

describe('useBookFilters', () => {
  beforeEach(() => {
    window.history.pushState({}, '', '/');
  });

  it('defaults to added desc', () => {
    const {result} = renderHook(() => useBookFilters(mockBooks), {
      wrapper: BrowserRouter,
    });

    expect(result.current.sortBy).toBe('added');
    expect(result.current.sortOrder).toBe('desc');
    // Top should be newest (Apple has 200, Banana has 300 -> Banana first)
    expect(result.current.sortedBooks[0].title).toBe('Banana');
  });

  it('sets ascending order by default when switching to title', () => {
    const {result} = renderHook(() => useBookFilters(mockBooks), {
      wrapper: BrowserRouter,
    });

    act(() => {
      result.current.handleSort('title');
    });

    expect(result.current.sortBy).toBe('title');
    expect(result.current.sortOrder).toBe('asc');
    expect(result.current.sortedBooks[0].title).toBe('Apple');
    expect(result.current.sortedBooks[2].title).toBe('Zebra');
  });

  it('sets ascending order by default when switching to author', () => {
    const {result} = renderHook(() => useBookFilters(mockBooks), {
      wrapper: BrowserRouter,
    });

    act(() => {
      result.current.handleSort('author');
    });

    expect(result.current.sortBy).toBe('author');
    expect(result.current.sortOrder).toBe('asc');
    expect(result.current.sortedBooks[0].author).toBe('Author A');
  });

  it('toggles sort order if clicking the same sort option', () => {
    const {result} = renderHook(() => useBookFilters(mockBooks), {
      wrapper: BrowserRouter,
    });

    // switch to title -> should be asc
    act(() => {
      result.current.handleSort('title');
    });
    expect(result.current.sortOrder).toBe('asc');

    // click title again -> should toggle to desc
    act(() => {
      result.current.handleSort('title');
    });
    expect(result.current.sortOrder).toBe('desc');
    expect(result.current.sortedBooks[0].title).toBe('Zebra'); // Z first
  });

  describe('genre taxonomy and subgenre filtering', () => {
    const taxonomyBooks: Book[] = [
      {
        id: '10',
        title: 'Dune',
        author: 'Frank Herbert',
        primaryGenre: 'Science Fiction',
        subgenres: ['Space Opera'],
        addedAt: 100,
      },
      {
        id: '11',
        title: 'Neuromancer',
        author: 'William Gibson',
        primaryGenre: 'Science Fiction',
        subgenres: ['Cyberpunk'],
        addedAt: 200,
      },
      {
        id: '12',
        title: 'Pride and Prejudice',
        author: 'Jane Austen',
        primaryGenre: 'Romance',
        subgenres: ['Historical Romance', 'Regency Romance'],
        addedAt: 300,
      },
      {
        id: '13',
        title: 'Unusual Custom Tome',
        author: 'Obscure Writer',
        primaryGenre: 'Cyberpunk Noir',
        isCustomPrimary: true,
        subgenres: ['Grimdark'],
        addedAt: 400,
      },
    ];

    it('computes availableGenres sorted by frequency with Other for custom genres', () => {
      const {result} = renderHook(() => useBookFilters(taxonomyBooks), {
        wrapper: BrowserRouter,
      });

      // Science Fiction (2), Romance (1) -> Science Fiction first, then Romance, then Other
      expect(result.current.availableGenres[0]).toBe('Science Fiction');
      expect(result.current.availableGenres[1]).toBe('Romance');
      expect(result.current.availableGenres).toContain('Other');
    });

    it('filters books by primary genre and derives activeSubgenres counts', () => {
      const {result} = renderHook(() => useBookFilters(taxonomyBooks), {
        wrapper: BrowserRouter,
      });

      act(() => {
        result.current.setFilterGenre('Science Fiction');
      });

      expect(result.current.filterGenre).toBe('Science Fiction');
      expect(result.current.sortedBooks.length).toBe(2);
      expect(result.current.sortedBooks.map(b => b.title)).toContain('Dune');
      expect(result.current.sortedBooks.map(b => b.title)).toContain(
        'Neuromancer',
      );

      // Check activeSubgenres
      const subNames = result.current.activeSubgenres.map(s => s.name);
      expect(subNames).toContain('Space Opera');
      expect(subNames).toContain('Cyberpunk');
    });

    it('drills down by subgenre', () => {
      const {result} = renderHook(() => useBookFilters(taxonomyBooks), {
        wrapper: BrowserRouter,
      });

      act(() => {
        result.current.setFilterGenre('Science Fiction');
        result.current.setFilterSubgenre('Cyberpunk');
      });

      expect(result.current.filterSubgenre).toBe('Cyberpunk');
      expect(result.current.sortedBooks.length).toBe(1);
      expect(result.current.sortedBooks[0].title).toBe('Neuromancer');
    });

    it('filters by "Other" to match custom primary genres', () => {
      const {result} = renderHook(() => useBookFilters(taxonomyBooks), {
        wrapper: BrowserRouter,
      });

      act(() => {
        result.current.setFilterGenre('Other');
      });

      expect(result.current.sortedBooks.length).toBe(1);
      expect(result.current.sortedBooks[0].title).toBe('Unusual Custom Tome');
    });

    it('clears subgenre filter when primary genre changes or is cleared', () => {
      const {result} = renderHook(() => useBookFilters(taxonomyBooks), {
        wrapper: BrowserRouter,
      });

      act(() => {
        result.current.setFilterGenre('Science Fiction');
        result.current.setFilterSubgenre('Cyberpunk');
      });
      expect(result.current.filterSubgenre).toBe('Cyberpunk');

      act(() => {
        result.current.setFilterGenre('Romance');
      });
      expect(result.current.filterGenre).toBe('Romance');
      expect(result.current.filterSubgenre).toBe('');
    });

    it('matches search query across title, author, primaryGenre, and subgenres', () => {
      const {result} = renderHook(() => useBookFilters(taxonomyBooks), {
        wrapper: BrowserRouter,
      });

      act(() => {
        result.current.setSearchQuery('cyberpunk');
      });

      // Matches Neuromancer (subgenre Cyberpunk) and Unusual Custom Tome (primaryGenre Cyberpunk Noir)
      expect(result.current.sortedBooks.length).toBe(2);
      expect(result.current.sortedBooks.map(b => b.title)).toContain(
        'Neuromancer',
      );
      expect(result.current.sortedBooks.map(b => b.title)).toContain(
        'Unusual Custom Tome',
      );
    });

    it('filters by reading status (including unread) and does not auto-open filter modal on selectGenreAndGoToCollection', () => {
      const booksWithStatus: Book[] = [
        {...taxonomyBooks[0], readingStatus: 'finished'},
        {...taxonomyBooks[1], readingStatus: 'unset'},
        {...taxonomyBooks[2], readingStatus: 'want_to_read'},
      ];

      const {result} = renderHook(() => useBookFilters(booksWithStatus), {
        wrapper: BrowserRouter,
      });

      expect(result.current.statusCounts).toEqual({
        all: 3,
        unread: 1,
        want_to_read: 1,
        reading: 0,
        finished: 1,
        abandoned: 0,
      });

      act(() => {
        result.current.setFilterStatus('unread');
      });
      expect(result.current.sortedBooks).toHaveLength(1);
      expect(result.current.sortedBooks[0].title).toBe('Neuromancer');

      act(() => {
        result.current.clearFilters();
      });
      expect(result.current.filterStatus).toBe('');
      expect(result.current.sortedBooks).toHaveLength(3);

      act(() => {
        result.current.selectGenreAndGoToCollection('Science Fiction');
      });
      expect(result.current.currentTab).toBe('collection');
      expect(result.current.filterGenre).toBe('Science Fiction');
      expect(result.current.isFiltersOpen).toBe(false);
    });
  });
});
