export type ReadingStateKeyType = 'book' | 'ext';

const SAFE_SEGMENT_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export function resolveReadingStateKeyType(
  stateKey: string,
): ReadingStateKeyType {
  if (stateKey.startsWith('book:')) {
    return 'book';
  }
  return 'ext';
}

/**
 * Computes the deterministic stable key for `/users/{userId}/readingStates/{stateKey}`:
 * - When `libraryId` is present (and not `'external'`) with a valid `bookId`, returns `book:<libraryId>:<bookId>`.
 *   This guarantees ISBN edits or AI enrichment never change the document ID or orphan collaborator reading states.
 * - For standalone external books without a library container, returns `ext:<NORMALIZED_ISBN>` when an ISBN exists,
 *   or `ext:<BOOK_ID>` otherwise.
 * - Idempotent when `bookId` is already a canonical `book:...` or `ext:...` state key.
 */
export function computeReadingStateKey(input: {
  libraryId?: string | null;
  isbn?: string | null;
  cleanIsbn?: string | null;
  bookId: string;
}): string {
  const rawBookId = (input.bookId || '').trim();
  const rawLibraryId = (input.libraryId || '').trim();

  if (rawBookId.startsWith('book:')) {
    const parts = rawBookId.split(':');
    if (
      parts.length === 3 &&
      SAFE_SEGMENT_REGEX.test(parts[1]) &&
      SAFE_SEGMENT_REGEX.test(parts[2])
    ) {
      return rawBookId;
    }
  }

  let extractedBookId = rawBookId;
  let isbnFromBookId = '';

  if (rawBookId.startsWith('ext:')) {
    const extPayload = rawBookId.slice('ext:'.length).trim();
    if (/^[0-9X]{1,64}$/i.test(extPayload)) {
      isbnFromBookId = extPayload;
      extractedBookId = '';
    } else {
      extractedBookId = extPayload;
    }
  }

  if (
    rawLibraryId.length > 0 &&
    rawLibraryId !== 'external' &&
    SAFE_SEGMENT_REGEX.test(rawLibraryId) &&
    extractedBookId.length > 0 &&
    SAFE_SEGMENT_REGEX.test(extractedBookId)
  ) {
    return `book:${rawLibraryId}:${extractedBookId}`;
  }

  const normalizedIsbn = (input.cleanIsbn || input.isbn || isbnFromBookId || '')
    .trim()
    .replace(/[^0-9X]/gi, '')
    .toUpperCase();

  if (normalizedIsbn.length > 0) {
    return `ext:${normalizedIsbn}`;
  }

  const fallbackId = SAFE_SEGMENT_REGEX.test(extractedBookId)
    ? extractedBookId
    : 'unknown_book';
  return `ext:${fallbackId}`;
}
