import {beforeEach, describe, expect, it, vi} from 'vitest';
import {decodeBooksSyncToken, encodeDocIdPageToken} from '../../../schemas/aip';
import type {SecurityContext} from '../../auth';
import {
  batchUpsert,
  getBook,
  getBookDetailsChunk,
  listBooks,
  syncChanges,
  updateBook,
} from '../../services/book';
import {getUnreadLibraryBooks} from '../../services/reading-tracker';
import {booksRouter} from './books';

vi.mock('../../services/book', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getBook: vi.fn(),
    listBooks: vi.fn(),
    updateBook: vi.fn(),
    getBookDetailsChunk: vi.fn(),
    batchUpsert: vi.fn(),
    syncChanges: vi.fn(),
  };
});

vi.mock('../../services/reading-tracker', () => ({
  getUnreadLibraryBooks: vi.fn(),
}));

describe('booksRouter (AIP-131..235 + AIP-158 opaque tokens + AIP-159 "-")', () => {
  const sampleBook = {
    id: 'b-1',
    title: 'Piranesi',
    author: 'Susanna Clarke',
    subgenres: [],
    isCustomPrimary: false,
    format: 'physical' as const,
    addedBy: 'u-1',
    addedAt: '2026-12-29T00:00:00.000Z',
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const makeCaller = () =>
    booksRouter.createCaller({
      user: {uid: 'u-1', email: 'reader@example.com'},
      isAppAllowed: true,
      isAdmin: false,
      hasAiPlan: true,
      libraryAccessCache: new Map([['lib-1', {role: 'editor'}]]),
    } as SecurityContext);

  it('supports libraryId "-" cross-shelf unread listing and opaque pageToken on books.list', async () => {
    const caller = makeCaller();

    vi.mocked(getUnreadLibraryBooks).mockResolvedValueOnce([
      {
        ...sampleBook,
        libraryId: 'lib-1',
        libraryName: 'Home',
        readingStatus: 'unset',
      },
    ]);
    const crossShelf = await caller.list({
      libraryId: '-',
      filter: {status: 'unread'},
      pageSize: 50,
    });
    expect(crossShelf.totalCount).toBe(1);
    expect(crossShelf.books[0]?.title).toBe('Piranesi');

    vi.mocked(listBooks).mockResolvedValueOnce({
      books: [sampleBook],
      nextCursor: 'b-next',
      totalCount: 10,
    });
    const page1 = await caller.list({
      libraryId: 'lib-1',
      pageSize: 1,
      pageToken: encodeDocIdPageToken('b-prev'),
    });
    expect(listBooks).toHaveBeenCalledWith(
      'u-1',
      'lib-1',
      expect.objectContaining({limit: 1, cursor: 'b-prev'}),
    );
    expect(page1.nextPageToken).toBe(encodeDocIdPageToken('b-next'));
  });

  it('applies updateMask on books.update and returns hydrated Book, and runs batchGetDetails as a query', async () => {
    const caller = makeCaller();
    vi.mocked(updateBook).mockResolvedValueOnce({
      success: true,
      id: 'b-1',
      updatedAt: '2026-12-29T01:00:00.000Z',
    });
    vi.mocked(getBook).mockResolvedValueOnce({
      ...sampleBook,
      title: 'Piranesi (Annotated)',
    });

    const updated = await caller.update({
      libraryId: 'lib-1',
      bookId: 'b-1',
      book: {title: 'Piranesi (Annotated)', author: 'Ignored Author'},
      updateMask: ['title'],
    });
    expect(updateBook).toHaveBeenCalledWith('u-1', {
      libraryId: 'lib-1',
      bookId: 'b-1',
      updates: {title: 'Piranesi (Annotated)'},
    });
    expect(updated.title).toBe('Piranesi (Annotated)');

    vi.mocked(getBookDetailsChunk).mockResolvedValueOnce({
      details: {'b-1': {synopsis: 'A house of infinite halls.'}},
    });
    const detailsRes = await caller.batchGetDetails({
      libraryId: 'lib-1',
      bookIds: ['b-1'],
      fields: ['synopsis'],
    });
    expect(detailsRes.details['b-1']?.synopsis).toContain('infinite halls');
  });

  it('handles batchCreate, batchDelete, and opaque syncToken/nextPageToken on books.sync', async () => {
    const caller = makeCaller();
    vi.mocked(batchUpsert)
      .mockResolvedValueOnce({
        success: true,
        count: 1,
        added: 1,
        updated: 0,
        deleted: 0,
        createdBooks: [sampleBook],
      })
      .mockResolvedValueOnce({
        success: true,
        count: 1,
        added: 0,
        updated: 0,
        deleted: 1,
      });

    const created = await caller.batchCreate({
      libraryId: 'lib-1',
      books: [{title: 'Piranesi', author: 'Susanna Clarke'}],
    });
    expect(created.books).toHaveLength(1);
    expect(created.addedCount).toBe(1);

    const deleted = await caller.batchDelete({
      libraryId: 'lib-1',
      bookIds: ['b-1'],
    });
    expect(deleted).toEqual({deletedIds: ['b-1'], deletedCount: 1});

    vi.mocked(syncChanges).mockResolvedValueOnce({
      upsertedBooks: [sampleBook],
      deletedBookIds: [],
      readingStates: {},
      syncCursorMs: 1767000000000,
      hasMore: true,
      nextCursorMs: 1766999000000,
      nextCursorDocId: 'b-1',
      nextCursorSeconds: 1766999000,
      nextCursorNanos: 500,
    });
    const syncRes = await caller.sync({libraryId: 'lib-1'});
    expect(syncRes.nextPageToken).toBeDefined();
    expect(decodeBooksSyncToken(syncRes.nextPageToken ?? '')).toMatchObject({
      sinceMs: 1766999000000,
      exact: true,
      docId: 'b-1',
    });
    expect(decodeBooksSyncToken(syncRes.nextSyncToken)).toMatchObject({
      sinceMs: 1767000000000,
    });
  });
});
