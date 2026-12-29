import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {PersonalReadingBar} from './PersonalReadingBar';
import type {Book, ReadingStatusValue} from '../../types';

vi.mock('../../stores/authStore', () => ({
  useAuth: () => ({user: {uid: 'u1', email: 'reader@bookish.test'}}),
}));

vi.mock('../../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));

const baseBook: Book = {
  id: 'b-1',
  libraryId: 'lib-1',
  title: 'Piranesi',
  author: 'Susanna Clarke',
  readingStatus: 'unset',
  addedAt: '2026-01-01T00:00:00.000Z',
};

describe('PersonalReadingBar', () => {
  const mockUpdateStatus =
    vi.fn<
      (status: ReadingStatusValue, options?: {rating?: number}) => Promise<void>
    >();

  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdateStatus.mockResolvedValue(undefined);
  });

  it('auto-promotes an unset book to finished when rated inline', async () => {
    render(
      <PersonalReadingBar
        book={baseBook}
        updateReadingStatus={mockUpdateStatus}
      />,
    );

    const fourStarBtn = screen.getByRole('button', {
      name: 'Rate 4 out of 5 stars',
    });
    fireEvent.click(fourStarBtn);

    await waitFor(() => {
      expect(mockUpdateStatus).toHaveBeenCalledWith('finished', {rating: 4});
    });
  });

  it('preserves active reading status when rating an already-started book and toggles active status pill back to unset', async () => {
    const readingBook: Book = {
      ...baseBook,
      readingStatus: 'reading',
      userRating: 4,
      startedAt: '2026-04-10T12:00:00.000Z',
    };

    const onJumpToReview = vi.fn();
    render(
      <PersonalReadingBar
        book={readingBook}
        hasOwnReview={true}
        updateReadingStatus={mockUpdateStatus}
        onJumpToReview={onJumpToReview}
      />,
    );

    expect(screen.getByTestId('personal-reading-date')).toHaveTextContent(
      /Started/i,
    );

    // Rating updates rating while keeping 'reading' status intact
    fireEvent.click(
      screen.getByRole('button', {name: 'Rate 5 out of 5 stars'}),
    );
    await waitFor(() => {
      expect(mockUpdateStatus).toHaveBeenCalledWith('reading', {rating: 5});
    });

    // Clicking the already-selected Reading pill clears back to 'unset'
    fireEvent.click(screen.getByTestId('reading-status-pill-reading'));
    await waitFor(() => {
      expect(mockUpdateStatus).toHaveBeenCalledWith('unset', undefined);
    });

    // Clicking Edit note triggers jump callback
    const noteBtn = screen.getByTestId('personal-note-jump-btn');
    expect(noteBtn).toHaveTextContent('Edit note');
    fireEvent.click(noteBtn);
    expect(onJumpToReview).toHaveBeenCalledTimes(1);
  });

  it('shows the Finished date for manual reads and hides it for bulk-marked reads', () => {
    const manualFinishedBook: Book = {
      ...baseBook,
      readingStatus: 'finished',
      readMarker: 'manual',
      finishedAt: '2026-09-14T12:00:00.000Z',
    };
    const {rerender} = render(
      <PersonalReadingBar
        book={manualFinishedBook}
        updateReadingStatus={mockUpdateStatus}
      />,
    );
    expect(screen.getByTestId('personal-reading-date')).toHaveTextContent(
      /Finished/i,
    );

    const bulkFinishedBook: Book = {
      ...baseBook,
      readingStatus: 'finished',
      readMarker: 'bulk',
      finishedAt: '2026-12-28T12:00:00.000Z',
    };
    rerender(
      <PersonalReadingBar
        book={bulkFinishedBook}
        updateReadingStatus={mockUpdateStatus}
      />,
    );
    expect(
      screen.queryByTestId('personal-reading-date'),
    ).not.toBeInTheDocument();
  });
});
