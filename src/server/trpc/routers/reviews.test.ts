import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth';
import {addReview, listReviews} from '../../services/book';
import {reviewsRouter} from './reviews';

vi.mock('../../services/book', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    listReviews: vi.fn(),
    addReview: vi.fn(),
  };
});

describe('reviewsRouter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const makeCaller = () =>
    reviewsRouter.createCaller({
      user: {uid: 'u-1', email: 'reader@example.com', displayName: 'Ada'},
      isAppAllowed: true,
      isAdmin: false,
      libraryAccessCache: new Map([['lib-1', {role: 'viewer'}]]),
    } as SecurityContext);

  it('lists reviews and returns canonical BookReviewRecord from upsert', async () => {
    const caller = makeCaller();
    vi.mocked(listReviews).mockResolvedValueOnce({reviews: []});
    expect(await caller.list({libraryId: 'lib-1', bookId: 'b-1'})).toEqual({
      reviews: [],
    });

    vi.mocked(addReview).mockResolvedValueOnce({
      success: true,
      id: 'u-1',
      rating: 5,
      reviewText: 'Unforgettable.',
      reviewedAt: '2026-12-29T00:00:00.000Z',
      userName: 'Ada',
    });
    const review = await caller.upsert({
      libraryId: 'lib-1',
      bookId: 'b-1',
      rating: 5,
      text: 'Unforgettable.',
    });
    expect(review).toEqual({
      id: 'u-1',
      userId: 'u-1',
      userName: 'Ada',
      rating: 5,
      text: 'Unforgettable.',
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    });
  });
});
