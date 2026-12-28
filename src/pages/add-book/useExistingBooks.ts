import {useMemo} from 'react';
import type {Book, BookDetails, ReadingStatusValue} from '../../types';
import {trpc} from '../../lib/trpc';
import {
  selectLibraryBooks,
  useEntityCacheStore,
} from '../../stores/entityCacheStore';

export interface ExistingBookSummary extends BookDetails {
  id?: string;
  libraryId?: string;
  libraryName?: string;
  readingStatus?: ReadingStatusValue;
  ownershipStatus?: 'owned' | 'unowned';
}

interface BookLikeSummary {
  id?: string;
  bookId?: string;
  libraryId?: string;
  libraryName?: string;
  title: string;
  author: string;
  isbn?: string | null;
  coverUrl?: string | null;
  publishedDate?: string | null;
  synopsis?: string | null;
  authorBio?: string | null;
  primaryGenre?: string | null;
  subgenres?: string[];
  isCustomPrimary?: boolean;
  series?: string | null;
  format?: 'physical' | 'digital';
  readingStatus?: ReadingStatusValue;
  ownershipStatus?: 'owned' | 'unowned';
}

function toExistingBookSummary(
  item: BookLikeSummary,
  fallbackLibraryId?: string,
  fallbackLibraryName?: string,
): ExistingBookSummary {
  const resolvedId = item.id || item.bookId;
  const resolvedLibraryId = item.libraryId || fallbackLibraryId;
  const resolvedLibraryName = item.libraryName || fallbackLibraryName;
  return {
    ...(resolvedId ? {id: resolvedId} : {}),
    ...(resolvedLibraryId ? {libraryId: resolvedLibraryId} : {}),
    ...(resolvedLibraryName ? {libraryName: resolvedLibraryName} : {}),
    title: item.title,
    author: item.author,
    isbn: item.isbn ?? '',
    coverUrl: item.coverUrl ?? '',
    publishedDate: item.publishedDate ?? '',
    synopsis: item.synopsis ?? undefined,
    authorBio: item.authorBio ?? undefined,
    primaryGenre: item.primaryGenre ?? undefined,
    subgenres: item.subgenres,
    isCustomPrimary: item.isCustomPrimary,
    series: item.series ?? undefined,
    format: item.format ?? 'physical',
    ...(item.readingStatus ? {readingStatus: item.readingStatus} : {}),
    ...(item.ownershipStatus ? {ownershipStatus: item.ownershipStatus} : {}),
  };
}

export function useExistingBooks(
  libraryId?: string,
  mode: 'library' | 'reading' = 'library',
) {
  const utils = trpc.useUtils?.();
  const isReadingMode =
    mode === 'reading' || !libraryId || libraryId.startsWith('virtual_');

  const booksByKey = useEntityCacheStore(state => state.booksByKey);
  const bookIdsByLibrary = useEntityCacheStore(state => state.bookIdsByLibrary);
  const librariesById = useEntityCacheStore(state => state.librariesById);
  const readingStatesByBookKey = useEntityCacheStore(
    state => state.readingStatesByBookKey,
  );
  const isbnReadingStateIndex = useEntityCacheStore(
    state => state.isbnReadingStateIndex,
  );

  const entityLibraryBooks = useMemo<ExistingBookSummary[]>(() => {
    if (!libraryId || isReadingMode) {
      return [];
    }
    const selected = selectLibraryBooks(
      {
        booksByKey,
        bookIdsByLibrary,
        readingStatesByBookKey,
        isbnReadingStateIndex,
      },
      libraryId,
    );
    const libName = librariesById[libraryId]?.name;
    return selected.map(book =>
      toExistingBookSummary(book, libraryId, libName),
    );
  }, [
    bookIdsByLibrary,
    booksByKey,
    isReadingMode,
    isbnReadingStateIndex,
    librariesById,
    libraryId,
    readingStatesByBookKey,
  ]);

  const entityAllReadingBooks = useMemo<ExistingBookSummary[]>(() => {
    if (!isReadingMode) {
      return [];
    }
    const seen = new Set<string>();
    const results: ExistingBookSummary[] = [];
    for (const [entityKey, book] of Object.entries(booksByKey)) {
      if (!book || !book.id || !book.title) {
        continue;
      }
      const keyLibId =
        book.libraryId ||
        (entityKey.includes(':') ? entityKey.split(':')[0] : '');
      if (!keyLibId) {
        continue;
      }
      const dedupeKey = `${keyLibId}:${book.id}`;
      if (seen.has(dedupeKey)) {
        continue;
      }
      seen.add(dedupeKey);
      const stateOverlay = readingStatesByBookKey[dedupeKey];
      const libName = book.libraryName || librariesById[keyLibId]?.name;
      results.push(
        toExistingBookSummary(
          {
            ...book,
            readingStatus: stateOverlay?.status ?? book.readingStatus,
          },
          keyLibId,
          libName,
        ),
      );
    }
    return results;
  }, [booksByKey, isReadingMode, librariesById, readingStatesByBookKey]);

  const cachedData = libraryId
    ? utils?.book?.list?.getData?.({libraryId})
    : undefined;

  const cachedRawBooks: BookLikeSummary[] | undefined = Array.isArray(
    cachedData,
  )
    ? (cachedData as Book[])
    : cachedData?.books;

  const hasWarmLibraryCache =
    entityLibraryBooks.length > 0 ||
    Boolean(cachedRawBooks && cachedRawBooks.length > 0);

  const bookListQuery = trpc.book?.list?.useQuery
    ? trpc.book.list.useQuery(
        {libraryId: libraryId || ''},
        {
          enabled: Boolean(libraryId && !isReadingMode && !hasWarmLibraryCache),
          staleTime: 1000 * 60 * 5,
        },
      )
    : undefined;

  const readingShelfQuery = trpc.readingTracker?.getShelf?.useQuery
    ? trpc.readingTracker.getShelf.useQuery(
        {shelf: 'all'},
        {
          enabled: isReadingMode && entityAllReadingBooks.length === 0,
          staleTime: 1000 * 60 * 2,
        },
      )
    : undefined;

  const queryRawBooks: BookLikeSummary[] | undefined = Array.isArray(
    bookListQuery?.data,
  )
    ? (bookListQuery.data as Book[])
    : bookListQuery?.data?.books;

  const libraryName = libraryId ? librariesById[libraryId]?.name : undefined;

  const existingBooks = useMemo<ExistingBookSummary[]>(() => {
    if (isReadingMode) {
      const shelfItems = (readingShelfQuery?.data?.items ?? []).map(item =>
        toExistingBookSummary(item),
      );
      if (entityAllReadingBooks.length === 0) {
        if (shelfItems.length > 0) {
          return shelfItems;
        }
        return (cachedRawBooks || queryRawBooks || []).map(item =>
          toExistingBookSummary(item, libraryId, libraryName),
        );
      }
      if (shelfItems.length === 0) {
        return entityAllReadingBooks;
      }
      const merged = new Map<string, ExistingBookSummary>();
      for (const entry of entityAllReadingBooks) {
        const key =
          entry.libraryId && entry.id
            ? `${entry.libraryId}:${entry.id}`
            : `${entry.title}::${entry.author}`;
        merged.set(key, entry);
      }
      for (const entry of shelfItems) {
        const key =
          entry.libraryId && entry.id
            ? `${entry.libraryId}:${entry.id}`
            : `${entry.title}::${entry.author}`;
        merged.set(key, entry);
      }
      return Array.from(merged.values());
    }

    if (entityLibraryBooks.length > 0) {
      return entityLibraryBooks;
    }
    return (cachedRawBooks || queryRawBooks || []).map(item =>
      toExistingBookSummary(item, libraryId, libraryName),
    );
  }, [
    cachedRawBooks,
    entityAllReadingBooks,
    entityLibraryBooks,
    isReadingMode,
    libraryId,
    libraryName,
    queryRawBooks,
    readingShelfQuery?.data?.items,
  ]);

  const isLoading = Boolean(
    isReadingMode ? readingShelfQuery?.isLoading : bookListQuery?.isLoading,
  );

  return {existingBooks, isLoading};
}
