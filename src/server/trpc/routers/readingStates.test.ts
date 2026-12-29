import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth';
import {
  batchUpdateReadingStates,
  recordReadSwipeReview,
  updateBookStatus,
} from '../../services/book';
import {verifyLibraryAccess} from '../../services/library';
import {
  getExportReviews,
  getPersonalReadingShelf,
  trackBook,
} from '../../services/reading-tracker';
import {readingStatesRouter} from './readingStates';

vi.mock('../../services/book', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    updateBookStatus: vi.fn(),
    recordReadSwipeReview: vi.fn(),
    batchUpdateReadingStates: vi.fn(),
  };
});

vi.mock('../../services/library', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    verifyLibraryAccess: vi.fn(),
  };
});

vi.mock('../../services/reading-tracker', () => ({
  getPersonalReadingShelf: vi.fn(),
  getExportReviews: vi.fn(),
  trackBook: vi.fn(),
}));

describe('readingStatesRouter (AIP-157 views + viewer-accessible batchUpdate)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const makeCaller = () =>
    readingStatesRouter.createCaller({
      user: {uid: 'u-1', email: 'viewer@example.com', displayName: 'Viewer'},
      isAppAllowed: true,
      isAdmin: false,
      libraryAccessCache: new Map([['lib-1', {role: 'viewer'}]]),
    } as SecurityContext);

  it('supports DEFAULT and WITH_REVIEWS views on readingStates.list', async () => {
    const caller = makeCaller();
    vi.mocked(getPersonalReadingShelf).mockResolvedValue({
      items: [],
      summary: {
        want_to_read: 0,
        reading: 0,
        finished: 0,
        abandoned: 0,
        total: 0,
      },
    } as never);
    vi.mocked(getExportReviews).mockResolvedValueOnce({
      reviewsByKey: {
        'book:lib-1:b-1': {
          stateKey: 'book:lib-1:b-1',
          reviewText: 'Loved it',
          reviewedAt: '2026-12-29T00:00:00.000Z',
        },
      },
    });

    const defaultRes = await caller.list({status: 'all'});
    expect('reviewsByKey' in defaultRes).toBe(false);

    const exportRes = await caller.list({
      status: 'all',
      view: 'WITH_REVIEWS',
    });
    expect(exportRes).toHaveProperty('reviewsByKey');
  });

  it('routes library status updates, swipe-pass reviews, external book tracking, and viewer batchUpdate', async () => {
    const caller = makeCaller();
    vi.mocked(verifyLibraryAccess).mockResolvedValue(true);

    vi.mocked(updateBookStatus).mockResolvedValueOnce({
      success: true,
      id: 'b-1',
      status: 'finished',
      stateKey: 'book:lib-1:b-1',
      readMarker: 'manual',
    });
    const statusRes = await caller.upsert({
      libraryId: 'lib-1',
      bookId: 'b-1',
      status: 'finished',
      readMarker: 'manual',
    });
    expect(statusRes).toMatchObject({status: 'finished'});

    vi.mocked(recordReadSwipeReview).mockResolvedValueOnce({
      success: true,
      id: 'b-2',
      stateKey: 'book:lib-1:b-2',
      reviewedAt: '2026-12-29T00:00:00.000Z',
    });
    const swipePassRes = await caller.upsert({
      libraryId: 'lib-1',
      bookId: 'b-2',
      swipeReviewedAt: '2026-12-29T00:00:00.000Z',
    });
    expect(swipePassRes).toMatchObject({id: 'b-2'});

    vi.mocked(trackBook).mockResolvedValueOnce({
      success: true,
      libraryId: 'virtual_u-1',
      bookId: 'vb-1',
      status: 'want_to_read',
      ownershipStatus: 'unowned',
      isVirtual: true,
    });
    const extRes = await caller.upsert({
      status: 'want_to_read',
      externalBook: {
        title: 'The Curse of Chalion',
        author: 'Lois McMaster Bujold',
      },
    });
    expect(extRes).toMatchObject({isVirtual: true});

    vi.mocked(batchUpdateReadingStates).mockResolvedValueOnce({
      updatedCount: 2,
      states: [
        {
          id: 'b-1',
          stateKey: 'book:lib-1:b-1',
          status: 'finished',
          readMarker: 'bulk',
        },
        {
          id: 'b-2',
          stateKey: 'book:lib-1:b-2',
          status: 'finished',
          readMarker: 'bulk',
        },
      ],
    });
    const batchRes = await caller.batchUpdate({
      libraryId: 'lib-1',
      bookIds: ['b-1', 'b-2'],
      status: 'finished',
      readMarker: 'bulk',
    });
    expect(batchRes.updatedCount).toBe(2);
  });
});
