import {trpcVanilla} from './trpc';

/**
 * Atomically purges a book and its corresponding sub-records,
 * including any nested reviews, decrementing the associated library's volume counter.
 * Delegates to the unified tRPC / AdminDb server mutation.
 */
export async function deleteBookAtomic(
  libraryId: string,
  bookId: string,
): Promise<void> {
  await trpcVanilla.books.batchDelete.mutate({libraryId, bookIds: [bookId]});
}
