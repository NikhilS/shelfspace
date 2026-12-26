import {useMemo, useCallback} from 'react';
import {useNavigate, useSearchParams} from 'react-router-dom';
import {useAuth} from '../stores/authStore';
import {useLibraryData} from './useLibraryData';
import {useReadingShelf} from '../pages/reading-room/useReadingShelf';
import {getAccessFromLibrary} from '../lib/permissions';
import type {CanonicalEnrichmentType} from '../schemas/enrichmentJob';
import type {Book, Library} from '../types';

export interface EnrichmentLibraryQueueEntry {
  libraryId: string;
  books: Book[];
}

export interface EnrichmentLibraryQueueSummary {
  totalMissingCount: number;
  librariesQueue: EnrichmentLibraryQueueEntry[];
  hasEnrichableBooks: boolean;
}

/**
 * Computes the deterministic per-library enrichment queue for exploratory views.
 * - In Library Mode: includes missing books when `canEdit` is true.
 * - In Reading Mode: includes ONLY books where `canEnrichBook === true` (owned/editor
 *   live books or the user's own virtual shelf), skipping viewer-only shared libraries
 *   and external/deleted stubs so multi-library draining never hits 403 or loops.
 */
export function buildEnrichmentLibraryQueue(params: {
  books: Book[];
  isReadingMode: boolean;
  libraryId?: string;
  canEdit: boolean;
  canonicalType: CanonicalEnrichmentType;
  filterPredicate: (book: Book) => boolean;
}): EnrichmentLibraryQueueSummary {
  const {
    books,
    isReadingMode,
    libraryId,
    canEdit,
    canonicalType,
    filterPredicate,
  } = params;

  if (!canEdit || !books || books.length === 0) {
    return {
      totalMissingCount: 0,
      librariesQueue: [],
      hasEnrichableBooks: false,
    };
  }

  const grouped = new Map<string, Book[]>();
  let totalMissingCount = 0;
  let hasEnrichableBooks = !isReadingMode && canEdit;

  for (const book of books) {
    if (isReadingMode) {
      if (book.canEnrichBook !== true) {
        continue;
      }
      hasEnrichableBooks = true;
    }

    const targetLibId = book.libraryId || libraryId;
    if (!targetLibId) {
      continue;
    }

    if (book.enrichmentStatus?.[canonicalType] === 'unsupported') {
      continue;
    }
    if (!filterPredicate(book)) {
      continue;
    }

    const existing = grouped.get(targetLibId);
    if (existing) {
      existing.push(book);
    } else {
      grouped.set(targetLibId, [book]);
    }
    totalMissingCount++;
  }

  const librariesQueue: EnrichmentLibraryQueueEntry[] = Array.from(
    grouped.entries(),
  ).map(([targetLibId, items]) => ({
    libraryId: targetLibId,
    books: items,
  }));

  return {
    totalMissingCount,
    librariesQueue,
    hasEnrichableBooks,
  };
}

export interface CollectionScopeResult {
  mode: 'library' | 'reading';
  isReadingMode: boolean;
  libraryId: string | undefined;
  library: Library | null;
  books: Book[];
  isBooksLoading: boolean;
  canEdit: boolean;
  includeWantToRead: boolean;
  setIncludeWantToRead: (include: boolean) => void;
  readAndReadingCount: number;
  wantToReadCount: number;
  refetchShelf: () => Promise<void>;
}

/**
 * Unified data adapter for exploratory views (Timeline, World Map, Constellation).
 * - When `libraryId` is defined (`/library/:id/*`), scopes to that single library.
 * - When `libraryId` is undefined (`/reading/*`), scopes to the user's Personal Reading Tracker
 *   (defaulting to Read + Currently Reading books, with an optional toggle to include Want to Read).
 */
export function useCollectionScope(
  libraryId: string | undefined,
): CollectionScopeResult {
  const {user} = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const isReadingMode = !libraryId;
  const includeWantToRead = searchParams.get('wantToRead') === 'true';

  const setIncludeWantToRead = useCallback(
    (include: boolean) => {
      setSearchParams(
        prev => {
          const next = new URLSearchParams(prev);
          if (include) {
            next.set('wantToRead', 'true');
          } else {
            next.delete('wantToRead');
          }
          return next;
        },
        {replace: true},
      );
    },
    [setSearchParams],
  );

  // 1. Single-Library Data
  const {
    library,
    books: libraryBooks,
    isBooksLoading: isLibraryBooksLoading,
    isPaginating: isLibraryBooksPaginating,
  } = useLibraryData(libraryId, user?.uid, navigate);

  const {canEdit: libraryCanEdit} = getAccessFromLibrary(
    library,
    user?.uid,
    user?.email,
  );

  // 2. Personal Reading Tracker Data (only fetched when in Reading Mode)
  const {
    allItems,
    isLoading: isReadingShelfLoading,
    refetch: refetchShelf,
  } = useReadingShelf({enabled: isReadingMode});

  const readAndReadingBooks = useMemo<Book[]>(() => {
    if (!isReadingMode) {
      return [];
    }
    return allItems.filter(
      item =>
        item.readingStatus === 'finished' || item.readingStatus === 'reading',
    );
  }, [isReadingMode, allItems]);

  const wantToReadBooks = useMemo<Book[]>(() => {
    if (!isReadingMode) {
      return [];
    }
    return allItems.filter(item => item.readingStatus === 'want_to_read');
  }, [isReadingMode, allItems]);

  const scopedReadingBooks = useMemo<Book[]>(() => {
    if (!isReadingMode) {
      return [];
    }
    if (includeWantToRead) {
      return [...readAndReadingBooks, ...wantToReadBooks];
    }
    return readAndReadingBooks;
  }, [isReadingMode, includeWantToRead, readAndReadingBooks, wantToReadBooks]);

  const books = useMemo<Book[]>(() => {
    if (isReadingMode) {
      if (scopedReadingBooks.length === 0 && libraryBooks.length > 0) {
        return libraryBooks;
      }
      return scopedReadingBooks;
    }
    return libraryBooks.map(b =>
      b.libraryId ? b : {...b, libraryId: libraryId},
    );
  }, [isReadingMode, scopedReadingBooks, libraryBooks, libraryId]);

  const safeRefetchShelf = useCallback(async () => {
    await refetchShelf?.();
  }, [refetchShelf]);

  return {
    mode: isReadingMode ? 'reading' : 'library',
    isReadingMode,
    libraryId,
    library: isReadingMode ? null : library,
    books,
    isBooksLoading: isReadingMode
      ? isReadingShelfLoading
      : Boolean(isLibraryBooksLoading || isLibraryBooksPaginating),
    canEdit: isReadingMode ? Boolean(user) : libraryCanEdit,
    includeWantToRead,
    setIncludeWantToRead,
    readAndReadingCount: readAndReadingBooks.length,
    wantToReadCount: wantToReadBooks.length,
    refetchShelf: safeRefetchShelf,
  };
}
