import type {Book, FirestoreDate} from '../types';
import {getFirestoreTime} from './utils';

export type RecencySortableBook = Pick<
  Book,
  'readingStatus' | 'readMarker' | 'finishedAt' | 'updatedAt' | 'addedAt'
>;

function parseDateMs(raw: FirestoreDate | null | undefined): number {
  if (raw === null || raw === undefined || raw === '') {
    return 0;
  }
  const ms = getFirestoreTime(raw);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/**
 * Returns true when a finished book was recorded via a bulk/backlog flow
 * (e.g. "Have You Read It?" swipe deck, multi-select bulk mark, or catalog import)
 * rather than a point-in-time manual completion.
 */
export function isBulkReadBook(
  book: Pick<Book, 'readMarker'> | null | undefined,
): boolean {
  return book?.readMarker === 'bulk';
}

/**
 * Returns the authoritative completion timestamp in milliseconds for a finished book,
 * returning `0` for bulk-marked reads or missing/invalid timestamps so bulk actions
 * never impersonate recently finished reads.
 */
export function getEffectiveFinishedTimestampMs(
  book: Pick<Book, 'readMarker' | 'finishedAt'> | null | undefined,
): number {
  if (!book || book.readMarker === 'bulk') {
    return 0;
  }
  return parseDateMs(book.finishedAt);
}

/**
 * Ranks finished books with verified manual completion dates ahead of undated or
 * bulk-marked backlog reads, breaking ties by `updatedAt` / `addedAt` descending.
 */
export function sortFinishedBooksByRecency<T extends RecencySortableBook>(
  books: readonly T[],
): T[] {
  return [...books].sort((a, b) => {
    const finA = getEffectiveFinishedTimestampMs(a);
    const finB = getEffectiveFinishedTimestampMs(b);
    const hasFinA = finA > 0;
    const hasFinB = finB > 0;
    if (hasFinA !== hasFinB) {
      return hasFinB ? 1 : -1;
    }
    if (hasFinA && hasFinB && finA !== finB) {
      return finB - finA;
    }
    const fallbackA = parseDateMs(a.updatedAt) || parseDateMs(a.addedAt);
    const fallbackB = parseDateMs(b.updatedAt) || parseDateMs(b.addedAt);
    return fallbackB - fallbackA;
  });
}
