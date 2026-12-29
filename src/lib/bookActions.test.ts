import {describe, it, expect, vi, beforeEach} from 'vitest';
import {deleteBookAtomic} from './bookActions';
import {trpcVanilla} from './trpc';

vi.mock('./trpc', () => ({
  trpcVanilla: {
    books: {
      batchDelete: {
        mutate: vi
          .fn()
          .mockResolvedValue({deletedIds: ['book-77'], deletedCount: 1}),
      },
    },
  },
}));

describe('deleteBookAtomic client action helper suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('delegates directly to trpcVanilla.books.batchDelete.mutate', async () => {
    await deleteBookAtomic('lib-99', 'book-77');

    expect(trpcVanilla.books.batchDelete.mutate).toHaveBeenCalledWith({
      libraryId: 'lib-99',
      bookIds: ['book-77'],
    });
  });
});
