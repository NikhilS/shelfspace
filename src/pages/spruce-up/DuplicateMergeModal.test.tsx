import React from 'react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import type {Book} from '../../types';

const mockGetBookDetailsChunkMutate = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('../../lib/trpc', () => ({
  trpcVanilla: {
    book: {
      getBookDetailsChunk: {
        mutate: (...args: unknown[]) => mockGetBookDetailsChunkMutate(...args),
      },
    },
  },
}));

import {
  DuplicateMergeModal,
  type DuplicateMergePayload,
} from './DuplicateMergeModal';

function makeBook(
  overrides: Partial<Book> & {id: string; title: string},
): Book {
  return {
    author: 'Frank Herbert',
    subgenres: [],
    isCustomPrimary: false,
    format: 'physical',
    addedBy: 'user-1',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('DuplicateMergeModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetBookDetailsChunkMutate.mockResolvedValue({
      details: {
        'book-a': {synopsis: 'Heavy synopsis from copy A'},
        'book-b': {authorBio: 'Heavy author bio from copy B'},
      },
    });
  });

  it('returns null when group has fewer than 2 books', () => {
    const {container} = render(
      <DuplicateMergeModal
        libraryId="lib-1"
        group={[makeBook({id: 'book-a', title: 'Solo Book'})]}
        open
        onClose={vi.fn()}
        onConfirmMerge={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('fetches heavy details, auto-picks best non-empty fields across copies, allows switching survivor and fields, and submits DuplicateMergePayload', async () => {
    const bookA = makeBook({
      id: 'book-a',
      title: 'Dune',
      author: 'Frank Herbert',
      isbn: '',
      primaryGenre: 'Science Fiction',
      subgenres: ['Space Opera'],
      format: 'physical',
    });
    const bookB = makeBook({
      id: 'book-b',
      title: 'Dune (Deluxe Hardcover)',
      author: 'Frank Herbert',
      isbn: '9780441172719',
      series: 'Dune Chronicles #1',
      coverUrl: 'https://covers.example.com/dune.jpg',
      format: 'digital',
    });

    const onConfirmMerge = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <DuplicateMergeModal
        libraryId="lib-1"
        group={[bookA, bookB]}
        preferredSurvivorId="book-a"
        open
        onClose={onClose}
        onConfirmMerge={onConfirmMerge}
      />,
    );

    await waitFor(() => {
      expect(mockGetBookDetailsChunkMutate).toHaveBeenCalledWith({
        libraryId: 'lib-1',
        bookIds: ['book-a', 'book-b'],
      });
    });

    // Wait for heavy details to render
    await waitFor(() => {
      expect(
        screen.getByText('Heavy synopsis from copy A'),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Heavy author bio from copy B'),
      ).toBeInTheDocument();
    });

    // Switch survivor to book-b and explicitly pick book-b's title
    fireEvent.click(screen.getByTestId('select-survivor-book-b'));
    fireEvent.click(screen.getByTestId('merge-pick-title-book-b'));
    fireEvent.click(screen.getByTestId('merge-pick-format-book-b'));

    fireEvent.click(screen.getByTestId('confirm-duplicate-merge-btn'));

    await waitFor(() => {
      expect(onConfirmMerge).toHaveBeenCalledTimes(1);
    });

    const submitted = onConfirmMerge.mock.calls[0][0] as DuplicateMergePayload;
    expect(submitted).toEqual({
      survivorBookId: 'book-b',
      duplicateBookIds: ['book-a'],
      mergedFields: {
        title: 'Dune (Deluxe Hardcover)',
        author: 'Frank Herbert',
        isbn: '9780441172719',
        coverUrl: 'https://covers.example.com/dune.jpg',
        series: 'Dune Chronicles #1',
        primaryGenre: 'Science Fiction',
        subgenres: ['Space Opera'],
        publishedDate: undefined,
        format: 'digital',
      },
      mergedHeavyFields: {
        synopsis: 'Heavy synopsis from copy A',
        authorBio: 'Heavy author bio from copy B',
      },
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
