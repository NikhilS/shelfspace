import {describe, it, expect, vi, beforeEach} from 'vitest';
import {deleteBookAtomic} from './bookActions';
import {trpcVanilla} from './trpc';

vi.mock('./trpc', () => ({
  trpcVanilla: {
    book: {
      delete: {
        mutate: vi.fn().mockResolvedValue({success: true}),
      },
    },
  },
}));

describe('deleteBookAtomic client action helper suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('delegates directly to trpcVanilla.book.delete.mutate', async () => {
    await deleteBookAtomic('lib-99', 'book-77');

    expect(trpcVanilla.book.delete.mutate).toHaveBeenCalledWith({
      libraryId: 'lib-99',
      bookId: 'book-77',
    });
  });
});
