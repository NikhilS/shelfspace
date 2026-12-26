import {describe, it, expect, vi, beforeEach} from 'vitest';
import {appRouter} from './index';
import {
  getPersonalReadingShelf,
  getExportReviews,
  getUnreadLibraryBooks,
  searchUnifiedCatalog,
  trackBook,
} from '../../services/reading-tracker';

vi.mock('../../services/reading-tracker', () => ({
  getExportReviews: vi.fn(),
  getPersonalReadingShelf: vi.fn(),
  getUnreadLibraryBooks: vi.fn(),
  searchUnifiedCatalog: vi.fn(),
  trackBook: vi.fn(),
}));

describe('readingTrackerRouter', () => {
  const mockUserCtx = {
    user: {
      uid: 'user-1',
      email: 'reader@example.com',
      name: 'Reader One',
      role: 'user' as const,
      isAllowed: true,
    },
    isAppAllowed: true,
    isAdmin: false,
    traceId: 'trace-reading-tracker',
  } as unknown as Parameters<typeof appRouter.createCaller>[0];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('getShelf delegates to ReadingTrackerService.getPersonalReadingShelf', async () => {
    vi.mocked(getPersonalReadingShelf).mockResolvedValue({
      items: [],
      counts: {
        all: 0,
        want_to_read: 0,
        reading: 0,
        finished: 0,
        abandoned: 0,
      },
    });

    const caller = appRouter.createCaller(mockUserCtx);
    const res = await caller.readingTracker.getShelf({shelf: 'want_to_read'});

    expect(res.counts.all).toBe(0);
    expect(getPersonalReadingShelf).toHaveBeenCalledWith(
      'user-1',
      'reader@example.com',
      {shelf: 'want_to_read'},
    );
  });

  it('getExportReviews delegates strictly with authenticated caller uid', async () => {
    vi.mocked(getExportReviews).mockResolvedValue({
      reviewsByKey: {
        'ext:9780441478125': {
          stateKey: 'ext:9780441478125',
          reviewText: 'Luminous prose.',
          reviewedAt: '2026-11-25T10:00:00.000Z',
          rating: 5,
          cleanIsbn: '9780441478125',
        },
      },
    });

    const caller = appRouter.createCaller(mockUserCtx);
    const res = await caller.readingTracker.getExportReviews();

    expect(res.reviewsByKey['ext:9780441478125']?.reviewText).toBe(
      'Luminous prose.',
    );
    expect(getExportReviews).toHaveBeenCalledWith('user-1');
  });

  it('getUnreadLibraryBooks delegates to ReadingTrackerService.getUnreadLibraryBooks', async () => {
    vi.mocked(getUnreadLibraryBooks).mockResolvedValue([
      {
        id: 'book-unread-1',
        libraryId: 'lib-1',
        libraryName: 'Home Library',
        readingStatus: 'unset',
        title: 'Hyperion',
        author: 'Dan Simmons',
        addedAt: '2026-01-01',
      },
    ]);

    const caller = appRouter.createCaller(mockUserCtx);
    const res = await caller.readingTracker.getUnreadLibraryBooks();

    expect(res).toHaveLength(1);
    expect(res[0].title).toBe('Hyperion');
    expect(getUnreadLibraryBooks).toHaveBeenCalledWith(
      'user-1',
      'reader@example.com',
    );
  });

  it('searchUnified delegates to ReadingTrackerService.searchUnifiedCatalog', async () => {
    vi.mocked(searchUnifiedCatalog).mockResolvedValue({
      libraryMatches: [],
      externalMatches: [],
    });

    const caller = appRouter.createCaller(mockUserCtx);
    const res = await caller.readingTracker.searchUnified({query: 'Le Guin'});

    expect(res).toEqual({libraryMatches: [], externalMatches: []});
    expect(searchUnifiedCatalog).toHaveBeenCalledWith(
      'user-1',
      'reader@example.com',
      'Le Guin',
    );
  });

  it('trackBook delegates to ReadingTrackerService.trackBook for external unowned books', async () => {
    vi.mocked(trackBook).mockResolvedValue({
      success: true,
      libraryId: 'virtual_user-1',
      bookId: 'vbook-1',
      isVirtual: true,
      status: 'want_to_read',
      ownershipStatus: 'unowned',
    });

    const caller = appRouter.createCaller(mockUserCtx);
    const res = await caller.readingTracker.trackBook({
      source: 'external',
      status: 'want_to_read',
      bookData: {
        title: 'Invisible Cities',
        author: 'Italo Calvino',
      },
    });

    expect(res.ownershipStatus).toBe('unowned');
    expect(trackBook).toHaveBeenCalledWith(
      'user-1',
      'reader@example.com',
      'Reader One',
      expect.objectContaining({
        source: 'external',
        status: 'want_to_read',
      }),
    );
  });
});
