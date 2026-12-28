import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {ReviewSection} from './ReviewSection';
import type {Book} from '../../types';
import type {Review} from './useBook';

vi.mock('../../stores/authStore', () => ({
  useAuth: () => ({
    user: {
      uid: 'u1',
      displayName: 'Nikhil',
      email: 'nikhil@bookish.test',
    },
  }),
}));

vi.mock('../../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));

const sampleBook: Book = {
  id: 'b-1',
  libraryId: 'lib-1',
  title: 'Invisible Cities',
  author: 'Italo Calvino',
  userRating: 4,
  addedAt: '2026-01-01T00:00:00.000Z',
};

describe('ReviewSection', () => {
  const mockAddReview =
    vi.fn<(rating: number, text: string) => Promise<void>>();

  beforeEach(() => {
    vi.clearAllMocks();
    mockAddReview.mockResolvedValue(undefined);
  });

  it('pre-populates star rating from book.userRating when writing a new review', async () => {
    render(
      <ReviewSection
        libraryId="lib-1"
        book={sampleBook}
        reviews={[]}
        addReview={mockAddReview}
      />,
    );

    fireEvent.click(screen.getByTestId('write-review-btn'));
    const textarea = screen.getByPlaceholderText(/Capture a favorite passage/i);
    fireEvent.change(textarea, {
      target: {value: 'Luminous architectural prose.'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Save Review'}));

    await waitFor(() => {
      expect(mockAddReview).toHaveBeenCalledWith(
        4,
        'Luminous architectural prose.',
      );
    });
  });

  it('exposes Edit Your Note when the signed-in user already has a review and updates cleanly', async () => {
    const existingReviews: Review[] = [
      {
        id: 'u1',
        userId: 'u1',
        userName: 'Nikhil',
        rating: 4,
        text: 'Initial thoughts after chapter three.',
        createdAt: '2026-05-01T00:00:00.000Z',
      },
    ];

    render(
      <ReviewSection
        libraryId="lib-1"
        book={sampleBook}
        reviews={existingReviews}
        addReview={mockAddReview}
      />,
    );

    const editBtn = screen.getByTestId('edit-own-review-btn');
    expect(editBtn).toHaveTextContent('Edit Your Note');
    fireEvent.click(editBtn);

    const textarea = screen.getByDisplayValue(
      'Initial thoughts after chapter three.',
    );
    fireEvent.change(textarea, {
      target: {value: 'Updated reflection after finishing the finale.'},
    });
    fireEvent.click(
      screen.getByRole('button', {name: 'Rate 5 out of 5 stars'}),
    );
    fireEvent.click(screen.getByRole('button', {name: 'Update Note'}));

    await waitFor(() => {
      expect(mockAddReview).toHaveBeenCalledWith(
        5,
        'Updated reflection after finishing the finale.',
      );
    });
  });
});
