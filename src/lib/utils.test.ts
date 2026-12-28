import {describe, it, expect, vi} from 'vitest';
import {
  toTitleCase,
  formatCompactNumber,
  triggerHaptics,
  findExistingBookMatch,
  isDuplicateBook,
} from './utils';

describe('utils', () => {
  describe('toTitleCase', () => {
    it('returns empty string for empty input', () => {
      expect(toTitleCase('')).toBe('');
    });

    it('capitalizes the first letter of each word', () => {
      expect(toTitleCase('hello world')).toBe('Hello World');
      expect(toTitleCase('HELLO WORLD')).toBe('Hello World');
      expect(toTitleCase('hELLO wORLD')).toBe('Hello World');
    });

    it('preserves literary names, initials, acronyms, punctuation, and hyphens', () => {
      expect(toTitleCase('Cormac McCarthy')).toBe('Cormac McCarthy');
      expect(toTitleCase('J.R.R. Tolkien')).toBe('J.R.R. Tolkien');
      expect(toTitleCase('S.P.Q.R.')).toBe('S.P.Q.R.');
      expect(toTitleCase("Flannery O'Connor")).toBe("Flannery O'Connor");
      expect(toTitleCase('(a novel)')).toBe('(A Novel)');
      expect(toTitleCase('d-day')).toBe('D-Day');
      expect(toTitleCase('THE LORD OF THE RINGS')).toBe(
        'The Lord of the Rings',
      );
      expect(toTitleCase('The Lord of the Rings')).toBe(
        'The Lord of the Rings',
      );
    });
  });

  describe('formatCompactNumber', () => {
    it('formats counts under 1,000 without suffix', () => {
      expect(formatCompactNumber(0)).toBe('0');
      expect(formatCompactNumber(12)).toBe('12');
      expect(formatCompactNumber(999)).toBe('999');
    });

    it('formats counts 1,000 and above with compact notation', () => {
      expect(formatCompactNumber(1000)).toBe('1k');
      expect(formatCompactNumber(1620)).toBe('1.6k');
      expect(formatCompactNumber(15400)).toBe('15.4k');
      expect(formatCompactNumber(1000000)).toBe('1m');
    });
  });

  describe('triggerHaptics', () => {
    it('invokes navigator.vibrate when supported and reduced motion is off', () => {
      const vibrateMock = vi.fn().mockReturnValue(true);
      Object.defineProperty(navigator, 'vibrate', {
        configurable: true,
        value: vibrateMock,
      });
      window.matchMedia = vi.fn().mockReturnValue({matches: false});

      triggerHaptics(18);
      expect(vibrateMock).toHaveBeenCalledWith(18);
    });

    it('suppresses haptics when prefers-reduced-motion is enabled', () => {
      const vibrateMock = vi.fn().mockReturnValue(true);
      Object.defineProperty(navigator, 'vibrate', {
        configurable: true,
        value: vibrateMock,
      });
      window.matchMedia = vi.fn().mockReturnValue({matches: true});

      triggerHaptics(18);
      expect(vibrateMock).not.toHaveBeenCalled();
    });
  });

  describe('findExistingBookMatch & isDuplicateBook', () => {
    const shelf = [
      {
        id: '1',
        title: 'The Odyssey',
        author: 'Homer',
        isbn: '0140449132',
      },
      {
        id: '2',
        title: 'Dune: Deluxe Collector Edition',
        author: 'Frank Herbert',
        isbn: '',
      },
      {
        id: '3',
        title: 'Selected Poems',
        author: 'Emily Dickinson',
        isbn: '',
      },
    ];

    it('matches ISBN-13 (978...) against corresponding ISBN-10 on shelf', () => {
      const hit = findExistingBookMatch(
        {
          title: 'Odyssey (Penguin Classics)',
          author: 'Homer',
          isbn: '978-0-14-044913-6',
        },
        shelf,
      );
      expect(hit?.id).toBe('1');
      expect(
        isDuplicateBook(
          {title: 'Different Title', author: 'Someone', isbn: '9780140449136'},
          shelf,
        ),
      ).toBe(true);
    });

    it('matches core title without subtitle and "Last, First" author formatting', () => {
      expect(
        isDuplicateBook({title: 'Dune', author: 'Herbert, Frank'}, shelf),
      ).toBe(true);
    });

    it('does not falsely flag distinct authors sharing a generic title', () => {
      expect(
        isDuplicateBook({title: 'Selected Poems', author: 'W.H. Auden'}, shelf),
      ).toBe(false);
    });
  });
});
