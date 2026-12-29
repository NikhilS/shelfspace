import type {QueryClient} from '@tanstack/react-query';
import {
  userReadingStateBookSnapshotSchema,
  type UserReadingStateBookSnapshot,
} from '../../schemas/readingState';
import {extractProcedureAndInput} from '../idbQueryShardPersister';
import {queryClient as defaultQueryClient} from '../queryClient';
import {
  selectBookWithOverlay,
  useEntityCacheStore,
} from '../../stores/entityCacheStore';
import type {
  Book,
  Library,
  ReadingShelfSummary,
  TrackedBookItem,
  UnreadLibraryBookItem,
} from '../../types';
import type {
  CanonicalReadingStatus,
  ReadingStatusCacheUtils,
  TrpcCacheSlot,
} from './types';

/**
 * Synchronously cancels an in-flight TanStack Query fetch on a tRPC cache slot
 * before applying an optimistic or authoritative `setData` patch so a slower
 * stale network response cannot overwrite newer local state.
 *
 * Skips cancellation when the slot has no warm cached data (`getData(input) === undefined`)
 * unless `options.force` is true, ensuring cold initial fetches are not aborted into an
 * empty `undefined` state when a partial updater requires existing data.
 */
export function cancelSlotIfWarm<Input, Data>(
  slot: TrpcCacheSlot<Input, Data> | undefined,
  input: Input,
  options?: {force?: boolean},
): void {
  if (!slot?.cancel) {
    return;
  }
  if (!options?.force && slot.getData?.(input) === undefined) {
    return;
  }
  void slot.cancel(input);
}

/**
 * Builds a strict-schema-validated `< 2KB` `MinimalBookStub` (`UserReadingStateBookSnapshot`)
 * hint from a client-cached book record so `book.updateStatus` and `book.recordReadSwipeReview`
 * skip pre-write Firestore reads (`0` pre-write server reads) without duplicating 50KB prose.
 */
export function buildBookSnapshotHint(
  book: (Partial<Book> & {libraryName?: string}) | null | undefined,
  options?: {libraryId?: string; libraryName?: string; bookId?: string},
): UserReadingStateBookSnapshot | undefined {
  if (!book || !book.title) {
    return undefined;
  }

  const title = String(book.title).trim().slice(0, 300);
  if (!title) {
    return undefined;
  }
  const author = String(book.author || 'Unknown Author')
    .trim()
    .slice(0, 300);
  const rawIsbn = typeof book.isbn === 'string' ? book.isbn.trim() : '';
  const cleanIsbn = rawIsbn.replace(/[^0-9X]/gi, '').toUpperCase();
  const resolvedLibraryId = options?.libraryId || book.libraryId;
  const resolvedBookId = options?.bookId || book.id;
  const resolvedLibraryName = options?.libraryName || book.libraryName;

  const rawCoverUrl =
    typeof book.coverUrl === 'string' ? book.coverUrl.trim() : '';
  const isSafeCoverUrl =
    rawCoverUrl.length > 0 &&
    rawCoverUrl.length <= 2048 &&
    !(rawCoverUrl.startsWith('data:') && rawCoverUrl.length > 1500);

  const candidate: Record<string, unknown> = {
    title,
    author,
    ...(rawIsbn ? {isbn: rawIsbn.slice(0, 64)} : {}),
    ...(cleanIsbn ? {cleanIsbn: cleanIsbn.slice(0, 64)} : {}),
    ...(isSafeCoverUrl ? {coverUrl: rawCoverUrl} : {}),
    ...(typeof book.publishedDate === 'string' && book.publishedDate.length > 0
      ? {publishedDate: book.publishedDate.slice(0, 100)}
      : {}),
    ...(typeof book.primaryGenre === 'string' && book.primaryGenre.length > 0
      ? {primaryGenre: book.primaryGenre.slice(0, 200)}
      : {}),
    ...(typeof book.series === 'string' && book.series.length > 0
      ? {series: book.series.slice(0, 200)}
      : {}),
    ...(book.format === 'physical' || book.format === 'digital'
      ? {format: book.format}
      : {}),
    ...(resolvedLibraryId && resolvedLibraryId !== 'external'
      ? {libraryId: resolvedLibraryId}
      : {}),
    ...(typeof resolvedLibraryName === 'string' &&
    resolvedLibraryName.length > 0
      ? {libraryName: resolvedLibraryName.slice(0, 200)}
      : {}),
    ...(resolvedBookId && !resolvedBookId.includes(':')
      ? {bookId: resolvedBookId}
      : {}),
    ...(book.ownershipStatus === 'owned' || book.ownershipStatus === 'unowned'
      ? {ownershipStatus: book.ownershipStatus}
      : {}),
  };

  const parsed = userReadingStateBookSnapshotSchema.safeParse(candidate);
  if (parsed.success) {
    return parsed.data;
  }

  // Fallback minimal snapshot if optional URL/ID failed strict schema check
  const minimal = userReadingStateBookSnapshotSchema.safeParse({
    title,
    author,
    ...(rawIsbn ? {isbn: rawIsbn.slice(0, 64)} : {}),
    ...(cleanIsbn ? {cleanIsbn: cleanIsbn.slice(0, 64)} : {}),
  });
  return minimal.success ? minimal.data : undefined;
}

export function normalizeReadingStatus(
  raw: string | null | undefined,
): CanonicalReadingStatus {
  if (!raw || raw === 'unset') {
    return 'unset';
  }
  if (raw === 'finished') {
    return 'finished';
  }
  if (raw === 'reading') {
    return 'reading';
  }
  if (raw === 'want_to_read') {
    return 'want_to_read';
  }
  if (raw === 'abandoned') {
    return 'abandoned';
  }
  return 'unset';
}

export function recalculateShelfCounts(
  items: TrackedBookItem[],
): ReadingShelfSummary['counts'] {
  const counts: ReadingShelfSummary['counts'] = {
    all: items.length,
    want_to_read: 0,
    reading: 0,
    finished: 0,
    abandoned: 0,
  };
  for (const item of items) {
    if (item.readingStatus === 'want_to_read') {
      counts.want_to_read += 1;
    } else if (item.readingStatus === 'reading') {
      counts.reading += 1;
    } else if (item.readingStatus === 'finished') {
      counts.finished += 1;
    } else if (item.readingStatus === 'abandoned') {
      counts.abandoned += 1;
    }
  }
  return counts;
}

export function extractBooksFromListCache(
  cachedData: unknown,
): Book[] | undefined {
  if (Array.isArray(cachedData)) {
    return cachedData as Book[];
  }
  if (
    cachedData &&
    typeof cachedData === 'object' &&
    Array.isArray((cachedData as {books?: unknown}).books)
  ) {
    return (cachedData as {books: Book[]}).books;
  }
  return undefined;
}

export function patchBookInListCache(
  oldData: unknown,
  bookId: string,
  updater: (book: Book) => Book | null,
): unknown {
  if (!oldData) {
    return oldData;
  }
  if (Array.isArray(oldData)) {
    return (oldData as Book[])
      .map(b => (b.id === bookId ? updater(b) : b))
      .filter((b): b is Book => b !== null);
  }
  if (
    typeof oldData === 'object' &&
    Array.isArray((oldData as {books?: unknown}).books)
  ) {
    const container = oldData as {
      books: Book[];
      totalCount?: number;
      [k: string]: unknown;
    };
    const nextBooks = container.books
      .map(b => (b.id === bookId ? updater(b) : b))
      .filter((b): b is Book => b !== null);
    const lengthDelta = nextBooks.length - container.books.length;
    return {
      ...container,
      books: nextBooks,
      ...(typeof container.totalCount === 'number' && lengthDelta !== 0
        ? {totalCount: Math.max(0, container.totalCount + lengthDelta)}
        : {}),
    };
  }
  return oldData;
}

export function normalizeRecommendationTitleKey(value?: string | null): string {
  return (value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

export function doesBookMatchListFilters(
  book: Partial<Book>,
  filters: unknown,
): boolean {
  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) {
    return true;
  }
  const filterRec = filters as {author?: unknown; primaryGenre?: unknown};
  if (
    typeof filterRec.author === 'string' &&
    filterRec.author.trim().length > 0
  ) {
    const expectedAuthor = filterRec.author.trim().toLowerCase();
    const actualAuthor = (book.author ?? '').trim().toLowerCase();
    if (actualAuthor !== expectedAuthor) {
      return false;
    }
  }
  if (
    typeof filterRec.primaryGenre === 'string' &&
    filterRec.primaryGenre.trim().length > 0
  ) {
    const expectedGenre = filterRec.primaryGenre.trim().toLowerCase();
    const actualGenre = (book.primaryGenre ?? '').trim().toLowerCase();
    if (actualGenre !== expectedGenre) {
      return false;
    }
  }
  return true;
}

export const UNREAD_CROSS_LIBRARY_LIST_INPUT = {
  libraryId: '-',
  filter: {status: 'unread' as const},
} as const;

export const DEFAULT_READING_STATES_LIST_INPUT = {
  status: 'all' as const,
} as const;

/**
 * Predicate-matches and updates EVERY cached `books.list` query permutation for `libraryId`
 * (including filtered author/genre sub-queries), falling back to `utils.books.list` when
 * running against mocked `ReadingStatusCacheUtils` in unit tests.
 */
export function patchAllBookListQueriesForLibrary(
  utils: ReadingStatusCacheUtils | null | undefined,
  libraryId: string,
  updater: (
    oldData: unknown,
    input: Record<string, unknown> | undefined,
  ) => unknown,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  if (!libraryId || libraryId === '-') {
    return;
  }
  const matchingQueries = targetQueryClient.getQueryCache().findAll({
    predicate: q => {
      const {procedure, input} = extractProcedureAndInput(q.queryKey);
      return procedure === 'books.list' && input?.libraryId === libraryId;
    },
  });

  if (matchingQueries.length > 0) {
    for (const query of matchingQueries) {
      const {input} = extractProcedureAndInput(query.queryKey);
      if (query.state.fetchStatus === 'fetching') {
        void targetQueryClient.cancelQueries({queryKey: query.queryKey});
      }
      targetQueryClient.setQueryData(query.queryKey, (old: unknown) =>
        updater(old, input),
      );
    }
    return;
  }

  cancelSlotIfWarm(utils?.books?.list, {libraryId});
  utils?.books?.list?.setData?.({libraryId}, (old: unknown) =>
    updater(old, {libraryId}),
  );
}

/**
 * Predicate-matches and updates EVERY cached `readingStates.list` query,
 * falling back to `utils.readingStates.list({status: 'all'})` in mocked unit tests.
 */
export function patchAllReadingStateListQueries(
  utils: ReadingStatusCacheUtils | null | undefined,
  updater: (oldData: unknown) => unknown,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  const matchingQueries = targetQueryClient.getQueryCache().findAll({
    predicate: q =>
      extractProcedureAndInput(q.queryKey).procedure === 'readingStates.list',
  });
  if (matchingQueries.length > 0) {
    for (const query of matchingQueries) {
      if (query.state.fetchStatus === 'fetching') {
        void targetQueryClient.cancelQueries({queryKey: query.queryKey});
      }
      targetQueryClient.setQueryData(query.queryKey, (old: unknown) =>
        updater(old),
      );
    }
    return;
  }

  cancelSlotIfWarm(
    utils?.readingStates?.list,
    DEFAULT_READING_STATES_LIST_INPUT,
  );
  utils?.readingStates?.list?.setData?.(
    DEFAULT_READING_STATES_LIST_INPUT,
    updater,
  );
}

/**
 * Predicate-matches and updates EVERY cached cross-library unread `books.list` query
 * (`libraryId: '-'`), falling back to `utils.books.list({libraryId: '-', filter: {status: 'unread'}})`
 * in mocked unit tests.
 */
export function patchAllUnreadBookListQueries(
  utils: ReadingStatusCacheUtils | null | undefined,
  updater: (oldData: unknown) => unknown,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  const matchingQueries = targetQueryClient.getQueryCache().findAll({
    predicate: q => {
      const {procedure, input} = extractProcedureAndInput(q.queryKey);
      return procedure === 'books.list' && input?.libraryId === '-';
    },
  });
  if (matchingQueries.length > 0) {
    for (const query of matchingQueries) {
      if (query.state.fetchStatus === 'fetching') {
        void targetQueryClient.cancelQueries({queryKey: query.queryKey});
      }
      targetQueryClient.setQueryData(query.queryKey, (old: unknown) =>
        updater(old),
      );
    }
    return;
  }

  cancelSlotIfWarm(utils?.books?.list, UNREAD_CROSS_LIBRARY_LIST_INPUT);
  utils?.books?.list?.setData?.(UNREAD_CROSS_LIBRARY_LIST_INPUT, updater);
}

/**
 * Updates every warm `books.get` query in `targetQueryClient` belonging to `libraryId`.
 */
export function patchAllWarmBookGetQueriesForLibrary(
  libraryId: string,
  updater: (book: Book) => Book | undefined,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  if (!libraryId || libraryId === '-') {
    return;
  }
  const matchingQueries = targetQueryClient.getQueryCache().findAll({
    predicate: q => {
      const {procedure, input} = extractProcedureAndInput(q.queryKey);
      return procedure === 'books.get' && input?.libraryId === libraryId;
    },
  });
  for (const query of matchingQueries) {
    if (query.state.fetchStatus === 'fetching') {
      void targetQueryClient.cancelQueries({queryKey: query.queryKey});
    }
    targetQueryClient.setQueryData(query.queryKey, (old: unknown) => {
      if (!old || typeof old !== 'object') {
        return old;
      }
      return updater(old as Book);
    });
  }
}

/**
 * Predicate-matches and updates EVERY cached `libraries.list` query regardless of `scopes`,
 * falling back to `utils.libraries.list` when running against mocked unit-test utilities.
 */
export function patchAllLibraryListQueries(
  utils: ReadingStatusCacheUtils | null | undefined,
  updater: (
    oldData: unknown,
    input: Record<string, unknown> | undefined,
  ) => unknown,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  const matchingQueries = targetQueryClient.getQueryCache().findAll({
    predicate: q =>
      extractProcedureAndInput(q.queryKey).procedure === 'libraries.list',
  });

  if (matchingQueries.length > 0) {
    for (const query of matchingQueries) {
      const {input} = extractProcedureAndInput(query.queryKey);
      if (query.state.fetchStatus === 'fetching') {
        void targetQueryClient.cancelQueries({queryKey: query.queryKey});
      }
      targetQueryClient.setQueryData(query.queryKey, (old: unknown) =>
        updater(old, input),
      );
    }
    return;
  }

  const listInputs: Array<
    {scopes?: Array<'owned' | 'shared' | 'all'>} | undefined
  > = [undefined, {scopes: ['owned', 'shared']}, {scopes: ['all']}];

  for (const listInput of listInputs) {
    cancelSlotIfWarm(utils?.libraries?.list, listInput);
    utils?.libraries?.list?.setData?.(listInput, (old: unknown) =>
      updater(old, listInput),
    );
  }
}

/**
 * Predicate-matches and updates EVERY cached `recommendations.list` query
 * across all mood, filter, and refreshSeed permutations.
 */
export function patchAllRecommendationQueries(
  utils: ReadingStatusCacheUtils | null | undefined,
  updater: (oldData: unknown) => unknown,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  const matchingQueries = targetQueryClient.getQueryCache().findAll({
    predicate: q =>
      extractProcedureAndInput(q.queryKey).procedure === 'recommendations.list',
  });

  if (matchingQueries.length > 0) {
    for (const query of matchingQueries) {
      if (query.state.fetchStatus === 'fetching') {
        void targetQueryClient.cancelQueries({queryKey: query.queryKey});
      }
      targetQueryClient.setQueryData(query.queryKey, (old: unknown) =>
        updater(old),
      );
    }
    return;
  }

  cancelSlotIfWarm(utils?.recommendations?.list, undefined);
  utils?.recommendations?.list?.setData?.(undefined, updater);
}

export function markRecommendationQueriesStale(
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  const hasRecommendations = targetQueryClient.getQueryCache().findAll({
    predicate: q =>
      extractProcedureAndInput(q.queryKey).procedure === 'recommendations.list',
  });
  if (hasRecommendations.length > 0) {
    void targetQueryClient.invalidateQueries({
      predicate: q =>
        extractProcedureAndInput(q.queryKey).procedure ===
        'recommendations.list',
      refetchType: 'none',
    });
  }
}

export function adjustLibraryBookCountInCaches(
  utils: ReadingStatusCacheUtils,
  libraryId: string,
  delta: number,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  if (!delta || !libraryId || libraryId.startsWith('virtual_')) {
    return;
  }

  cancelSlotIfWarm(utils.libraries?.get, {libraryId});
  utils.libraries?.get?.setData?.({libraryId}, (old: unknown) => {
    if (!old || typeof old !== 'object') {
      return old;
    }
    const lib = old as Library;
    const current = typeof lib.bookCount === 'number' ? lib.bookCount : 0;
    return {
      ...lib,
      bookCount: Math.max(0, current + delta),
    };
  });

  patchAllLibraryListQueries(
    utils,
    old => {
      if (!old) {
        return old;
      }
      const updateLib = (lib: Library): Library => {
        if (lib.id !== libraryId) {
          return lib;
        }
        const current = typeof lib.bookCount === 'number' ? lib.bookCount : 0;
        return {
          ...lib,
          bookCount: Math.max(0, current + delta),
        };
      };
      if (Array.isArray(old)) {
        return (old as Library[]).map(updateLib);
      }
      if (
        typeof old === 'object' &&
        Array.isArray((old as {libraries?: unknown}).libraries)
      ) {
        const container = old as {libraries: Library[]; [k: string]: unknown};
        return {
          ...container,
          libraries: container.libraries.map(updateLib),
        };
      }
      return old;
    },
    targetQueryClient,
  );
}

export function setLibraryPendingStagedCountInCaches(
  utils: ReadingStatusCacheUtils,
  libraryId: string,
  count: number,
  targetQueryClient: QueryClient = defaultQueryClient,
): void {
  if (!libraryId || libraryId.startsWith('virtual_')) {
    return;
  }
  const safeCount = Math.max(0, Math.floor(count));
  useEntityCacheStore
    .getState()
    .setLibraryPendingStagedCount(libraryId, safeCount);

  cancelSlotIfWarm(utils.libraries?.get, {libraryId});
  utils.libraries?.get?.setData?.({libraryId}, (old: unknown) => {
    if (!old || typeof old !== 'object') {
      return old;
    }
    const lib = old as Library;
    return {
      ...lib,
      pendingStagedCount: safeCount,
    };
  });

  patchAllLibraryListQueries(
    utils,
    old => {
      if (!old) {
        return old;
      }
      const updateLib = (lib: Library): Library => {
        if (lib.id !== libraryId) {
          return lib;
        }
        return {
          ...lib,
          pendingStagedCount: safeCount,
        };
      };
      if (Array.isArray(old)) {
        return (old as Library[]).map(updateLib);
      }
      if (
        typeof old === 'object' &&
        Array.isArray((old as {libraries?: unknown}).libraries)
      ) {
        const container = old as {libraries: Library[]; [k: string]: unknown};
        return {
          ...container,
          libraries: container.libraries.map(updateLib),
        };
      }
      return old;
    },
    targetQueryClient,
  );
}

export function resolveLibraryNameFromCache(
  utils: ReadingStatusCacheUtils,
  libraryId: string,
  fallback?: string,
): string {
  if (fallback && fallback.trim().length > 0) {
    return fallback;
  }
  if (libraryId.startsWith('virtual_')) {
    return 'Reading Shelf';
  }
  const normalizedEntityLib =
    useEntityCacheStore.getState().librariesById[libraryId];
  if (normalizedEntityLib?.name) {
    return normalizedEntityLib.name;
  }
  const singleLib = utils.libraries?.get?.getData?.({libraryId}) as
    Partial<Library> | undefined;
  if (singleLib?.name) {
    return singleLib.name;
  }
  const libListRaw =
    utils.libraries?.list?.getData?.(undefined) ??
    utils.libraries?.list?.getData?.({scopes: ['owned', 'shared']});
  const libList: Library[] | undefined = Array.isArray(libListRaw)
    ? (libListRaw as Library[])
    : libListRaw &&
        typeof libListRaw === 'object' &&
        Array.isArray((libListRaw as {libraries?: unknown}).libraries)
      ? (libListRaw as {libraries: Library[]}).libraries
      : undefined;
  const matched = libList?.find(l => l.id === libraryId);
  if (matched?.name) {
    return matched.name;
  }
  return 'Library';
}

export function resolveBookRecordFromCaches(
  utils: ReadingStatusCacheUtils,
  libraryId: string,
  bookId: string,
  bookHint?: Partial<Book> & {libraryName?: string},
): (Partial<Book> & {libraryName?: string}) | undefined {
  const fromEntityStore = selectBookWithOverlay(
    useEntityCacheStore.getState(),
    libraryId,
    bookId,
  );
  const fromGet = utils.books?.get?.getData?.({libraryId, bookId}) as
    Partial<Book> | undefined;
  const fromList = extractBooksFromListCache(
    utils.books?.list?.getData?.({libraryId}),
  )?.find(b => b.id === bookId);

  const shelfSummary = (utils.readingStates?.list?.getData?.(
    DEFAULT_READING_STATES_LIST_INPUT,
  ) ?? utils.readingStates?.list?.getData?.(undefined)) as
    ReadingShelfSummary | undefined;
  const fromShelf =
    shelfSummary?.items?.find(
      item => item.id === bookId && item.libraryId === libraryId,
    ) ?? shelfSummary?.items?.find(item => item.id === bookId);

  const unreadRaw = utils.books?.list?.getData?.(
    UNREAD_CROSS_LIBRARY_LIST_INPUT,
  );
  const unreadList: UnreadLibraryBookItem[] | undefined = Array.isArray(
    unreadRaw,
  )
    ? (unreadRaw as UnreadLibraryBookItem[])
    : unreadRaw &&
        typeof unreadRaw === 'object' &&
        Array.isArray((unreadRaw as {books?: unknown}).books)
      ? (unreadRaw as {books: UnreadLibraryBookItem[]}).books
      : undefined;
  const fromUnread = unreadList?.find(
    item => item.id === bookId && item.libraryId === libraryId,
  );

  if (
    !fromEntityStore &&
    !fromGet &&
    !fromList &&
    !fromShelf &&
    !fromUnread &&
    !bookHint
  ) {
    return undefined;
  }

  return {
    ...fromUnread,
    ...fromShelf,
    ...fromEntityStore,
    ...fromList,
    ...fromGet,
    ...bookHint,
    id: bookId,
    libraryId,
  };
}
