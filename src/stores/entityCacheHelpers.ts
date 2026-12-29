import {computeReadingStateKey} from '../lib/readingStateKey';
import type {
  Book,
  CanonicalEnrichmentType,
  Library,
  ReadingShelfSummary,
  TrackedBookItem,
  TrackedShelfStatus,
  UnreadLibraryBookItem,
} from '../types';
import type {
  EntityCacheState,
  EntityRollbackSnapshot,
  NormalizedEntityReadingStatus,
  NormalizedReadingStateEntry,
} from './entityCacheStore';

export function applyEntityRollbackState(
  state: EntityCacheState,
  snapshot: EntityRollbackSnapshot,
): Partial<EntityCacheState> {
  const nextBooksByKey = {...state.booksByKey};
  const nextBookIdsByLibrary = {...state.bookIdsByLibrary};
  const nextReadingStates = {...state.readingStatesByBookKey};
  const nextIsbnIndex = {...state.isbnReadingStateIndex};

  if (snapshot.previousBook) {
    nextBooksByKey[snapshot.entityKey] = snapshot.previousBook;
  } else {
    delete nextBooksByKey[snapshot.entityKey];
  }

  if (snapshot.previousLibraryBookIds !== undefined) {
    nextBookIdsByLibrary[snapshot.libraryId] = snapshot.previousLibraryBookIds;
  }

  if (snapshot.previousReadingState) {
    nextReadingStates[snapshot.stateKey] = snapshot.previousReadingState;
  } else {
    delete nextReadingStates[snapshot.stateKey];
  }

  if (snapshot.migratedFromStateKey) {
    if (snapshot.migratedPreviousEntry) {
      nextReadingStates[snapshot.migratedFromStateKey] =
        snapshot.migratedPreviousEntry;
    } else {
      delete nextReadingStates[snapshot.migratedFromStateKey];
    }
  }

  if (snapshot.previousIsbnStateKey) {
    const {cleanIsbn, stateKey} = snapshot.previousIsbnStateKey;
    if (stateKey) {
      nextIsbnIndex[cleanIsbn] = stateKey;
    } else {
      delete nextIsbnIndex[cleanIsbn];
    }
  }

  return {
    booksByKey: nextBooksByKey,
    bookIdsByLibrary: nextBookIdsByLibrary,
    readingStatesByBookKey: nextReadingStates,
    isbnReadingStateIndex: nextIsbnIndex,
  };
}

export function applyTrackedShelfItemsHydration(
  state: EntityCacheState,
  items: TrackedBookItem[],
): EntityCacheState | Partial<EntityCacheState> {
  const nextReadingStates: Record<string, NormalizedReadingStateEntry> = {
    ...state.readingStatesByBookKey,
  };
  const nextIsbnIndex = {...state.isbnReadingStateIndex};
  let changed = false;
  const nowMs = Date.now();

  for (const item of items) {
    if (!item?.id || !item?.libraryId) {
      continue;
    }
    const entityKey = makeEntityBookKey(item.libraryId, item.id);
    if (state.mutationVersionByEntityKey[entityKey]) {
      continue;
    }
    const cleanIsbn = normalizeCleanIsbn(item.isbn);
    const stateKey = computeReadingStateKey({
      libraryId: item.libraryId,
      isbn: item.isbn,
      cleanIsbn,
      bookId: item.id,
    });
    if (nextReadingStates[stateKey]) {
      continue;
    }
    const normalizedStatus = normalizeStatusValue(item.readingStatus);
    if (normalizedStatus === 'unset') {
      continue;
    }
    nextReadingStates[stateKey] = {
      stateKey,
      entityKey,
      libraryId: item.libraryId,
      bookId: item.id,
      ...(cleanIsbn ? {cleanIsbn} : {}),
      status: normalizedStatus,
      ...(item.userRating !== undefined ? {rating: item.userRating} : {}),
      ...(item.readStatusReviewedAt !== undefined
        ? {reviewedAt: item.readStatusReviewedAt}
        : {}),
      ...(item.startedAt !== undefined ? {startedAt: item.startedAt} : {}),
      ...(item.finishedAt !== undefined ? {finishedAt: item.finishedAt} : {}),
      ...(item.readMarker !== undefined ? {readMarker: item.readMarker} : {}),
      updatedAtMs: nowMs,
    };
    if (cleanIsbn && !nextIsbnIndex[cleanIsbn]) {
      nextIsbnIndex[cleanIsbn] = stateKey;
    }
    changed = true;
  }

  if (!changed) {
    return state;
  }
  return {
    readingStatesByBookKey: nextReadingStates,
    isbnReadingStateIndex: nextIsbnIndex,
  };
}

export function normalizeStatusValue(
  raw: string | null | undefined,
): NormalizedEntityReadingStatus {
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

export function normalizeCleanIsbn(raw?: string | null): string {
  if (!raw) {
    return '';
  }
  return raw.replace(/[^0-9X]/gi, '').toUpperCase();
}

export function makeEntityBookKey(libraryId: string, bookId: string): string {
  return `${libraryId}:${bookId}`;
}

/**
 * Merges a lightweight or partial book update onto an existing cached book record
 * while preserving heavy `/bookDetails` fields (`synopsis`, `authorBio`, `embedding`,
 * `clusterCoordinates`) whenever the incoming payload omits them.
 */
export function mergeBookPreservingHeavyDetails<
  Target extends Partial<Book>,
  Incoming extends Partial<Book>,
>(existing: Target | undefined, incoming: Incoming): Target & Incoming {
  if (!existing) {
    return {...incoming} as Target & Incoming;
  }
  const merged = {
    ...existing,
    ...incoming,
  };
  if (incoming.synopsis === undefined && existing.synopsis !== undefined) {
    merged.synopsis = existing.synopsis;
  }
  if (incoming.authorBio === undefined && existing.authorBio !== undefined) {
    merged.authorBio = existing.authorBio;
  }
  if (incoming.embedding === undefined && existing.embedding !== undefined) {
    merged.embedding = existing.embedding;
  }
  if (
    incoming.clusterCoordinates === undefined &&
    existing.clusterCoordinates !== undefined
  ) {
    merged.clusterCoordinates = existing.clusterCoordinates;
  }
  if (
    incoming.readingStatus === undefined &&
    existing.readingStatus !== undefined
  ) {
    merged.readingStatus = existing.readingStatus;
  }
  if (incoming.userRating === undefined && existing.userRating !== undefined) {
    merged.userRating = existing.userRating;
  }
  if (
    incoming.readStatusReviewedAt === undefined &&
    existing.readStatusReviewedAt !== undefined
  ) {
    merged.readStatusReviewedAt = existing.readStatusReviewedAt;
  }
  if (incoming.startedAt === undefined && existing.startedAt !== undefined) {
    merged.startedAt = existing.startedAt;
  }
  if (incoming.finishedAt === undefined && existing.finishedAt !== undefined) {
    merged.finishedAt = existing.finishedAt;
  }
  if (incoming.readMarker === undefined && existing.readMarker !== undefined) {
    merged.readMarker = existing.readMarker;
  }
  return merged;
}

export function selectBookWithOverlay(
  state: Pick<
    EntityCacheState,
    'booksByKey' | 'readingStatesByBookKey' | 'isbnReadingStateIndex'
  >,
  libraryId: string,
  bookId: string,
): Book | undefined {
  const entityKey = makeEntityBookKey(libraryId, bookId);
  const baseBook = state.booksByKey[entityKey];
  if (!baseBook) {
    return undefined;
  }

  const canonicalStateKey = computeReadingStateKey({
    libraryId,
    isbn: baseBook.isbn,
    cleanIsbn: baseBook.cleanIsbn,
    bookId,
  });
  const cleanIsbn = normalizeCleanIsbn(baseBook.cleanIsbn || baseBook.isbn);
  const indexedStateKey = cleanIsbn
    ? state.isbnReadingStateIndex[cleanIsbn]
    : undefined;

  const overlay =
    state.readingStatesByBookKey[canonicalStateKey] ??
    (indexedStateKey
      ? state.readingStatesByBookKey[indexedStateKey]
      : undefined);

  if (!overlay) {
    return baseBook;
  }

  return {
    ...baseBook,
    readingStatus: overlay.status,
    ...(overlay.rating !== undefined ? {userRating: overlay.rating} : {}),
    ...(overlay.reviewedAt !== undefined
      ? {readStatusReviewedAt: overlay.reviewedAt}
      : {}),
    ...(overlay.startedAt !== undefined
      ? {startedAt: overlay.startedAt ?? undefined}
      : {}),
    ...(overlay.finishedAt !== undefined
      ? {finishedAt: overlay.finishedAt ?? undefined}
      : {}),
    ...(overlay.readMarker !== undefined
      ? {readMarker: overlay.readMarker ?? undefined}
      : {}),
  };
}

export function selectLibraryBooks(
  state: Pick<
    EntityCacheState,
    | 'booksByKey'
    | 'bookIdsByLibrary'
    | 'readingStatesByBookKey'
    | 'isbnReadingStateIndex'
  >,
  libraryId: string,
): Book[] {
  const ids = state.bookIdsByLibrary[libraryId];
  if (!ids || ids.length === 0) {
    return [];
  }
  const result: Book[] = [];
  for (const bookId of ids) {
    const hydrated = selectBookWithOverlay(state, libraryId, bookId);
    if (hydrated) {
      result.push(hydrated);
    }
  }
  return result;
}

export function clearBookEnrichmentFieldOnEntity(
  existing: Book,
  field: CanonicalEnrichmentType,
): Book {
  const nextBook: Book = {...existing};
  const nextStatus = {...(existing.enrichmentStatus || {})};
  delete nextStatus[field];
  nextBook.enrichmentStatus = nextStatus;
  delete nextBook.skippedProviders;

  if (existing.fieldSources) {
    const nextSources = {...existing.fieldSources};
    delete nextSources[field];
    if (field === 'genre') {
      delete nextSources.primaryGenre;
    } else if (field === 'coverImage') {
      delete nextSources.coverUrl;
    }
    nextBook.fieldSources = nextSources;
  }

  if (Array.isArray(existing.missingFlags)) {
    nextBook.missingFlags = existing.missingFlags.includes(field)
      ? existing.missingFlags
      : [...existing.missingFlags, field];
  }

  switch (field) {
    case 'genre':
      delete nextBook.primaryGenre;
      delete nextBook.primaryGenreLower;
      nextBook.subgenres = [];
      nextBook.isCustomPrimary = false;
      break;
    case 'geo':
      delete nextBook.geoMetadata;
      break;
    case 'temporal':
      delete nextBook.temporalMetadata;
      break;
    case 'series':
      delete nextBook.series;
      break;
    case 'coverImage':
      delete nextBook.coverUrl;
      delete nextBook.coverUrlRaw;
      delete nextBook.coverCandidates;
      break;
    case 'synopsis':
      delete nextBook.synopsis;
      if (nextBook.bookDetailsMetadata) {
        nextBook.bookDetailsMetadata = {
          ...nextBook.bookDetailsMetadata,
          hasSynopsis: false,
        };
      }
      break;
    case 'authorBio':
      delete nextBook.authorBio;
      if (nextBook.bookDetailsMetadata) {
        nextBook.bookDetailsMetadata = {
          ...nextBook.bookDetailsMetadata,
          hasAuthorBio: false,
        };
      }
      break;
    case 'embedding':
      delete nextBook.embedding;
      delete nextBook.clusterCoordinates;
      if (nextBook.bookDetailsMetadata) {
        nextBook.bookDetailsMetadata = {
          ...nextBook.bookDetailsMetadata,
          hasEmbedding: false,
          hasClusterCoordinates: false,
        };
      }
      break;
    default:
      break;
  }

  return nextBook;
}

export function syncEntityIndexFromQueryData(
  store: EntityCacheState,
  procedure: string,
  input: Record<string, unknown> | undefined,
  data: unknown,
): void {
  if (!data || typeof data !== 'object') {
    return;
  }

  if (procedure === 'libraries.list') {
    const libraries: Library[] | undefined = Array.isArray(data)
      ? (data as Library[])
      : Array.isArray((data as {libraries?: unknown}).libraries)
        ? ((data as {libraries: Library[]}).libraries ?? undefined)
        : undefined;
    if (libraries) {
      for (const lib of libraries) {
        if (lib?.id) {
          const existing = store.librariesById[lib.id];
          if (!existing) {
            store.upsertLibrary(lib);
          } else {
            store.upsertLibrary({
              ...existing,
              ...lib,
              isOwner: existing.isOwner ?? lib.isOwner,
              canEdit: existing.canEdit ?? lib.canEdit,
              activeJobId: lib.activeJobId ?? existing.activeJobId,
              access: lib.access ?? existing.access,
            });
          }
        }
      }
    }
    return;
  }

  if (procedure === 'libraries.get') {
    const lib = data as Library;
    if (lib?.id) {
      const existing = store.librariesById[lib.id];
      if (!existing) {
        store.upsertLibrary(lib);
      } else {
        store.upsertLibrary({
          ...existing,
          ...lib,
          heroConfig: lib.heroConfig ?? existing.heroConfig,
          access: lib.access ?? existing.access,
        });
      }
    }
    return;
  }

  if (procedure === 'books.list' && input?.libraryId === '-') {
    const unreadItems: UnreadLibraryBookItem[] = Array.isArray(data)
      ? (data as UnreadLibraryBookItem[])
      : Array.isArray((data as {books?: unknown}).books)
        ? ((data as {books: UnreadLibraryBookItem[]}).books ?? [])
        : [];
    if (unreadItems.length > 0) {
      const indexableBooks = unreadItems
        .filter(
          item =>
            Boolean(item?.id && item?.libraryId && item?.title) &&
            !store.mutationVersionByEntityKey[
              makeEntityBookKey(item.libraryId, item.id)
            ],
        )
        .map(item => ({
          id: item.id,
          libraryId: item.libraryId,
          libraryName: item.libraryName,
          title: item.title,
          author: item.author || 'Unknown Author',
          coverUrl: item.coverUrl,
          coverUrlRaw: item.coverUrlRaw,
          isbn: item.isbn,
          ...(item.isbn
            ? {cleanIsbn: normalizeCleanIsbn(item.isbn) || undefined}
            : {}),
          publishedDate: item.publishedDate,
          primaryGenre: item.primaryGenre,
          subgenres: item.subgenres,
          series: item.series,
          synopsis: item.synopsis,
          format: item.format ?? 'physical',
          addedAt: item.addedAt ?? new Date().toISOString(),
          readingStatus: item.readingStatus,
        }));
      if (indexableBooks.length > 0) {
        store.indexBooksIntoCache(indexableBooks);
      }
    }
    return;
  }

  if (procedure === 'books.list') {
    const libraryId =
      typeof input?.libraryId === 'string' ? input.libraryId : '';
    if (!libraryId || libraryId === '-') {
      return;
    }
    const books: Book[] | undefined = Array.isArray(data)
      ? (data as Book[])
      : Array.isArray((data as {books?: unknown}).books)
        ? ((data as {books: Book[]}).books ?? undefined)
        : undefined;
    if (!books || books.length === 0) {
      return;
    }
    const isCanonicalUnfilteredList =
      input?.filter === undefined &&
      input?.pageToken === undefined &&
      input?.pageSize === undefined;
    const unmutatedBooks = books.filter(book => {
      if (!book?.id) {
        return false;
      }
      const entityKey = makeEntityBookKey(libraryId, book.id);
      return !store.mutationVersionByEntityKey[entityKey];
    });
    if (unmutatedBooks.length > 0) {
      if (isCanonicalUnfilteredList) {
        store.hydrateLibraryBooks(libraryId, unmutatedBooks, {replace: false});
      } else {
        store.indexBooksIntoCache(
          unmutatedBooks.map(book => ({
            ...book,
            libraryId,
          })),
        );
      }
    }
    return;
  }

  if (procedure === 'books.get') {
    const libraryId =
      typeof input?.libraryId === 'string' ? input.libraryId : '';
    const bookId = typeof input?.bookId === 'string' ? input.bookId : '';
    const book = data as Book;
    if (!libraryId || !bookId || !book?.id) {
      return;
    }
    const entityKey = makeEntityBookKey(libraryId, bookId);
    if (!store.mutationVersionByEntityKey[entityKey]) {
      store.indexBooksIntoCache([{...book, libraryId}]);
    }
    return;
  }

  if (procedure === 'stagedBooks.list') {
    const libraryId =
      typeof input?.libraryId === 'string' ? input.libraryId : '';
    if (!libraryId) {
      return;
    }
    const payload = data as {
      pendingStagedCount?: unknown;
      stagedBooks?: Array<{status?: unknown}>;
    };
    const pendingCount =
      typeof payload.pendingStagedCount === 'number' &&
      Number.isFinite(payload.pendingStagedCount)
        ? payload.pendingStagedCount
        : Array.isArray(payload.stagedBooks)
          ? payload.stagedBooks.filter(item => item?.status === 'pending')
              .length
          : undefined;
    if (pendingCount !== undefined) {
      store.setLibraryPendingStagedCount(libraryId, pendingCount);
    }
    return;
  }

  if (procedure === 'readingStates.list') {
    const items = Array.isArray((data as {items?: unknown}).items)
      ? ((data as {items: TrackedBookItem[]}).items ?? [])
      : [];
    if (items.length > 0) {
      const validItems = items.filter(
        (item): item is TrackedBookItem & {readingStatus: TrackedShelfStatus} =>
          Boolean(item?.id && item?.libraryId && item?.readingStatus),
      );
      if (validItems.length > 0) {
        store.hydrateTrackedShelfItems(validItems);
        const indexableBooks = validItems
          .filter(
            item =>
              Boolean(item.title) &&
              !store.mutationVersionByEntityKey[
                makeEntityBookKey(item.libraryId, item.id)
              ],
          )
          .map(item => ({
            id: item.id,
            libraryId: item.libraryId,
            libraryName: item.libraryName,
            title: item.title,
            author: item.author || 'Unknown Author',
            coverUrl: item.coverUrl,
            coverUrlRaw: item.coverUrlRaw,
            isbn: item.isbn,
            ...(item.isbn
              ? {cleanIsbn: normalizeCleanIsbn(item.isbn) || undefined}
              : {}),
            publishedDate: item.publishedDate,
            primaryGenre: item.primaryGenre,
            subgenres: item.subgenres,
            series: item.series,
            synopsis: item.synopsis,
            format: item.format ?? 'physical',
            ownershipStatus: item.ownershipStatus,
            addedAt: item.addedAt ?? new Date().toISOString(),
            readingStatus: item.readingStatus,
            ...(item.userRating !== undefined
              ? {userRating: item.userRating}
              : {}),
            ...(item.readStatusReviewedAt !== undefined
              ? {readStatusReviewedAt: item.readStatusReviewedAt}
              : {}),
            ...(item.startedAt !== undefined
              ? {startedAt: item.startedAt}
              : {}),
            ...(item.finishedAt !== undefined
              ? {finishedAt: item.finishedAt}
              : {}),
            ...(item.readMarker !== undefined
              ? {readMarker: item.readMarker}
              : {}),
          }));
        if (indexableBooks.length > 0) {
          store.indexBooksIntoCache(indexableBooks);
        }
      }
    }
  }
}

export const hydrateEntityStoreFromPersistedQuery =
  syncEntityIndexFromQueryData;

function computeTrackedShelfCounts(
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

export interface ReconciledReadingShelfResult {
  summary: ReadingShelfSummary;
  hasCommittedDrift: boolean;
}

/**
 * Overlays in-flight optimistic reading-status updates and committed local
 * mutations that occurred after a `readingTracker.getShelf` request began,
 * preventing late-resolving stale shelf payloads from reverting newer status changes.
 */
export function reconcileShelfSummaryWithLocalMutations(
  summary: ReadingShelfSummary,
  entityState: Pick<
    EntityCacheState,
    | 'booksByKey'
    | 'librariesById'
    | 'readingStatesByBookKey'
    | 'isbnReadingStateIndex'
  >,
  dataOriginStartedAtMs: number,
): ReconciledReadingShelfResult {
  const stateEntries = Object.values(entityState.readingStatesByBookKey);
  if (stateEntries.length === 0) {
    return {summary, hasCommittedDrift: false};
  }

  const activeOverrides = stateEntries.filter(
    entry =>
      Boolean(entry.isLocalMutation) &&
      (Boolean(entry.isOptimistic) ||
        entry.updatedAtMs >= dataOriginStartedAtMs),
  );
  if (activeOverrides.length === 0) {
    return {summary, hasCommittedDrift: false};
  }

  let nextItems = summary.items;
  let mutated = false;
  let hasCommittedDrift = false;

  for (const override of activeOverrides) {
    const exactIdx = nextItems.findIndex(
      item =>
        item.id === override.bookId && item.libraryId === override.libraryId,
    );
    const existingIdx =
      exactIdx !== -1
        ? exactIdx
        : nextItems.findIndex(item => item.id === override.bookId);

    if (override.status === 'unset') {
      if (existingIdx !== -1) {
        nextItems = nextItems.filter((_, idx) => idx !== existingIdx);
        mutated = true;
        if (!override.isOptimistic) {
          hasCommittedDrift = true;
        }
      }
      continue;
    }

    if (existingIdx !== -1) {
      const existing = nextItems[existingIdx];
      const expectedStartedAt =
        override.startedAt !== undefined
          ? (override.startedAt ?? undefined)
          : existing.startedAt;
      const expectedFinishedAt =
        override.finishedAt !== undefined
          ? (override.finishedAt ?? undefined)
          : existing.finishedAt;
      const expectedReadMarker =
        override.readMarker !== undefined
          ? (override.readMarker ?? undefined)
          : existing.readMarker;
      const differs =
        existing.readingStatus !== override.status ||
        (override.rating !== undefined &&
          existing.userRating !== override.rating) ||
        (override.reviewedAt !== undefined &&
          existing.readStatusReviewedAt !== override.reviewedAt) ||
        existing.startedAt !== expectedStartedAt ||
        existing.finishedAt !== expectedFinishedAt ||
        existing.readMarker !== expectedReadMarker;

      if (differs) {
        const updatedItem: TrackedBookItem = {
          ...existing,
          readingStatus: override.status,
          ...(override.rating !== undefined
            ? {userRating: override.rating}
            : {}),
          ...(override.reviewedAt !== undefined
            ? {readStatusReviewedAt: override.reviewedAt}
            : {}),
          ...(override.startedAt !== undefined
            ? {startedAt: expectedStartedAt}
            : {}),
          ...(override.finishedAt !== undefined
            ? {finishedAt: expectedFinishedAt}
            : {}),
          ...(override.readMarker !== undefined
            ? {readMarker: expectedReadMarker}
            : {}),
        };
        nextItems = nextItems.map((item, idx) =>
          idx === existingIdx ? updatedItem : item,
        );
        mutated = true;
        if (!override.isOptimistic) {
          hasCommittedDrift = true;
        }
      }
      continue;
    }

    const fromBookStore = selectBookWithOverlay(
      entityState,
      override.libraryId,
      override.bookId,
    );
    const hint = override.bookHint;
    const title = fromBookStore?.title ?? hint?.title;
    if (title) {
      const isVirtual = override.libraryId.startsWith('virtual_');
      const libraryName =
        hint?.libraryName ??
        entityState.librariesById[override.libraryId]?.name ??
        (isVirtual ? 'Reading Shelf' : 'Library');
      const newItem: TrackedBookItem = {
        id: override.bookId,
        libraryId: override.libraryId,
        libraryName,
        isVirtual,
        ownershipStatus:
          fromBookStore?.ownershipStatus ??
          hint?.ownershipStatus ??
          (isVirtual ? 'unowned' : 'owned'),
        title,
        author: fromBookStore?.author ?? hint?.author ?? 'Unknown Author',
        coverUrl: fromBookStore?.coverUrl ?? hint?.coverUrl,
        coverUrlRaw: fromBookStore?.coverUrlRaw ?? hint?.coverUrlRaw,
        isbn: fromBookStore?.isbn ?? hint?.isbn,
        publishedDate: fromBookStore?.publishedDate ?? hint?.publishedDate,
        primaryGenre: fromBookStore?.primaryGenre ?? hint?.primaryGenre,
        subgenres: fromBookStore?.subgenres ?? hint?.subgenres,
        series: fromBookStore?.series ?? hint?.series,
        synopsis: fromBookStore?.synopsis ?? hint?.synopsis,
        format: fromBookStore?.format ?? hint?.format ?? 'physical',
        addedAt:
          fromBookStore?.addedAt ?? hint?.addedAt ?? new Date().toISOString(),
        readingStatus: override.status,
        ...(override.reviewedAt !== undefined
          ? {readStatusReviewedAt: override.reviewedAt}
          : {}),
        ...(override.rating !== undefined ? {userRating: override.rating} : {}),
        ...(override.startedAt ? {startedAt: override.startedAt} : {}),
        ...(override.finishedAt ? {finishedAt: override.finishedAt} : {}),
        ...(override.readMarker ? {readMarker: override.readMarker} : {}),
      };
      nextItems = [newItem, ...nextItems];
      mutated = true;
      if (!override.isOptimistic) {
        hasCommittedDrift = true;
      }
    }
  }

  if (!mutated) {
    return {summary, hasCommittedDrift: false};
  }

  return {
    summary: {
      ...summary,
      items: nextItems,
      counts: computeTrackedShelfCounts(nextItems),
    },
    hasCommittedDrift,
  };
}

/**
 * Reconciles `readingTracker.getUnreadLibraryBooks` items against active local
 * reading-status mutations so books marked as reading/finished/abandoned do not
 * reappear from late-resolving background fetches.
 */
export function reconcileUnreadBooksWithLocalMutations(
  unreadBooks: UnreadLibraryBookItem[],
  readingStatesByBookKey: Record<string, NormalizedReadingStateEntry>,
  dataOriginStartedAtMs: number,
): UnreadLibraryBookItem[] {
  if (unreadBooks.length === 0) {
    return unreadBooks;
  }
  const activeOverrides = Object.values(readingStatesByBookKey).filter(
    entry =>
      Boolean(entry.isLocalMutation) &&
      (Boolean(entry.isOptimistic) ||
        entry.updatedAtMs >= dataOriginStartedAtMs),
  );
  if (activeOverrides.length === 0) {
    return unreadBooks;
  }

  let nextUnread = unreadBooks;
  for (const override of activeOverrides) {
    if (
      override.status === 'reading' ||
      override.status === 'finished' ||
      override.status === 'abandoned'
    ) {
      const idx = nextUnread.findIndex(
        item =>
          item.id === override.bookId && item.libraryId === override.libraryId,
      );
      if (idx !== -1) {
        nextUnread = nextUnread.filter((_, i) => i !== idx);
      }
    } else if (
      override.status === 'want_to_read' ||
      override.status === 'unset'
    ) {
      const nextReadingStatus = override.status;
      const idx = nextUnread.findIndex(
        item =>
          item.id === override.bookId && item.libraryId === override.libraryId,
      );
      if (idx !== -1 && nextUnread[idx].readingStatus !== nextReadingStatus) {
        nextUnread = nextUnread.map((item, i) =>
          i === idx ? {...item, readingStatus: nextReadingStatus} : item,
        );
      }
    }
  }

  return nextUnread;
}
