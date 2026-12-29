import type React from 'react';
import {useCallback} from 'react';
import {type Book} from '../types';
import {toast} from 'sonner';
import {useBookSelectionStore} from '../stores/bookSelectionStore';
import {trpc} from '../lib/trpc';
import {
  applyOptimisticReadingStatusPatch,
  commitBookDeleteDelta,
  commitReadingStatusDelta,
  removeBookFromReadingCaches,
} from '../lib/reading-status-cache';

export function useSelection(
  libraryId: string | undefined,
  userId: string | undefined,
) {
  const utils = trpc.useUtils();
  const {
    selectedBookIds: selectedBooks,
    toggleBookSelection: toggleStoreBook,
    toggleAllBooks: toggleStoreAll,
    clearSelection,
  } = useBookSelectionStore();

  const batchUpsertMutation = trpc.book.batchUpsert.useMutation();

  const toggleBookSelection = useCallback(
    (e: React.MouseEvent, bookId: string) => {
      e.stopPropagation();
      toggleStoreBook(bookId);
    },
    [toggleStoreBook],
  );

  const toggleAllBooks = useCallback(
    (shelfBooksList: Book[]) => {
      const listIds = shelfBooksList.map(b => b.id);
      toggleStoreAll(listIds);
    },
    [toggleStoreAll],
  );

  const pruneSelection = (activeBooks: Book[]) => {
    const activeIds = new Set(activeBooks.map(b => b.id));
    const currentSelected = Array.from(selectedBooks);
    const orphanIds = currentSelected.filter(id => !activeIds.has(id));
    if (orphanIds.length > 0) {
      orphanIds.forEach(id => {
        toggleStoreBook(id);
      });
    }
  };

  const handleBulkStatusChange = async (newStatus: string) => {
    if (selectedBooks.size === 0 || !userId || !libraryId) {
      return;
    }
    const booksArray = Array.from(selectedBooks);
    const validStatus = newStatus as
      'unset' | 'want_to_read' | 'reading' | 'finished' | 'abandoned';
    const isBulkFinished = validStatus === 'finished';
    const rollbacks = booksArray.map(bookId =>
      applyOptimisticReadingStatusPatch(utils, {
        libraryId,
        bookId,
        status: validStatus,
        ...(isBulkFinished
          ? {readMarker: 'bulk' as const, finishedAt: null}
          : {readMarker: null}),
      }),
    );
    try {
      await batchUpsertMutation.mutateAsync({
        libraryId,
        operations: booksArray.map(bookId => ({
          type: 'update',
          bookId,
          data: {
            readingStatus: validStatus,
            ...(isBulkFinished ? {readMarker: 'bulk' as const} : {}),
          },
        })),
      });
      for (const bookId of booksArray) {
        commitReadingStatusDelta(utils, {
          libraryId,
          bookId,
          status: validStatus,
          ...(isBulkFinished
            ? {readMarker: 'bulk' as const, finishedAt: null}
            : {readMarker: null}),
        });
      }
      toast.success(`Updated status for ${selectedBooks.size} books`);
      clearSelection();
    } catch (error) {
      for (const rollback of rollbacks) {
        rollback();
      }
      console.error('Failed to update status in bulk:', error);
      toast.error('Failed to update status for selected books');
    }
  };

  const handleBulkDelete = async () => {
    if (selectedBooks.size === 0 || !libraryId) {
      return;
    }
    const count = selectedBooks.size;
    const booksArray = Array.from(selectedBooks);
    const rollbacks = booksArray.map(bookId =>
      removeBookFromReadingCaches(utils, {
        libraryId,
        bookId,
      }),
    );
    try {
      await batchUpsertMutation.mutateAsync({
        libraryId,
        operations: booksArray.map(bookId => ({
          type: 'delete',
          bookId,
        })),
      });
      for (const bookId of booksArray) {
        commitBookDeleteDelta(utils, {
          libraryId,
          bookId,
          bookCountDelta: -1,
          alreadyRemovedOptimistically: true,
        });
      }
      toast.success(`Deleted ${count} books`);
      clearSelection();
    } catch (error) {
      for (const rollback of rollbacks) {
        rollback();
      }
      console.error('Failed to bulk delete books:', error);
      toast.error('Failed to delete selected books');
    }
  };

  return {
    selectedBooks,
    toggleBookSelection,
    toggleAllBooks,
    clearSelection,
    pruneSelection,
    handleBulkStatusChange,
    handleBulkDelete,
    isProcessing: batchUpsertMutation.isPending,
  };
}
