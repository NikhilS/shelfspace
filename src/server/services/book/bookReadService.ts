import * as firestoreAdmin from 'firebase-admin/firestore';
import {getAdminDb} from '../firebaseAdmin';
import {TRPCError} from '@trpc/server';
import {libraryMetadataCache, verifyLibraryAccess} from '../library';
import {userBootstrapCache} from '../userBootstrapCache';
import type {
  Book,
  BookDetailsPayload,
  ReadMarker,
  ReadingStatusValue,
  StoredBookDetailsDoc,
} from '../../../types';
import {computeAuthorCanonicalKey} from '../../../lib/authorNormalization';
import {
  BOOK_LIST_PROJECTION_FIELDS,
  bookDocConverter,
  bookDetailsDocConverter,
  computePrimaryGenreLower,
  stripInlineDataSpineFromBook,
  mergeBookAndDetails,
} from './bookPartitioner';
import {
  computeReadingStateKey,
  fetchUserReadingStateForBook,
  fetchUserReadingStatesDelta,
  fetchUserReadingStatesProjection,
  getReadingStatesCollection,
  normalizeReadingStateDoc,
  overlayReadingStateOnBook,
  parseBookOrStateIdentifier,
  resolveReadingStateFromMap,
} from './readingStateLedger';
import {queryDeletedBookIdsSince} from './bookTombstoneLedger';
import {validateFirestoreWritePayload} from '../../../schemas/common';
import {storedLibraryDocSchema} from '../../../schemas/library';

export const BOOK_DETAIL_LIGHT_FIELD_MASK = [
  'synopsis',
  'authorBio',
  'clusterCoordinates',
  'updatedAt',
] as const;

export type BookDetailsChunkField =
  'synopsis' | 'authorBio' | 'embedding' | 'clusterCoordinates';

/**
 * Retrieves a single book by ID, merging partitioned heavy metadata
 * and overlaying the caller's personal reading state from `/users/{userId}/readingStates/{stateKey}`.
 */
export async function getBook(
  userId: string,
  libraryId: string,
  bookIdRaw: string,
  options?: {cleanIsbn?: string},
): Promise<Book> {
  const db = getAdminDb();
  const {cleanBookId, isbnFromId} = parseBookOrStateIdentifier(bookIdRaw);
  const libraryRef = db.collection('libraries').doc(libraryId);
  const booksCol = libraryRef.collection('books');
  const detailsCol = libraryRef.collection('bookDetails');

  let bookSnap: FirebaseFirestore.DocumentSnapshot | undefined;
  let detailSnap: FirebaseFirestore.DocumentSnapshot | undefined;
  let prefetchedStateSnap: FirebaseFirestore.DocumentSnapshot | undefined;
  let predictedStateKey: string | undefined;

  const isExtPrefixed = bookIdRaw.startsWith('ext:');

  if (!isExtPrefixed) {
    const bookRef = booksCol.doc(cleanBookId);
    const detailRef = detailsCol.doc(cleanBookId);
    const readingStatesCol = userId
      ? getReadingStatesCollection(db, userId)
      : undefined;

    if (readingStatesCol) {
      predictedStateKey = computeReadingStateKey({
        libraryId,
        cleanIsbn: options?.cleanIsbn,
        bookId: cleanBookId,
      });
      const predictedStateRef = readingStatesCol.doc(predictedStateKey);
      const [[bSnap, sSnap], [dSnap]] = await Promise.all([
        db.getAll(bookRef, predictedStateRef),
        db.getAll(detailRef, {fieldMask: [...BOOK_DETAIL_LIGHT_FIELD_MASK]}),
      ]);
      bookSnap = bSnap;
      detailSnap = dSnap;
      prefetchedStateSnap = sSnap;
    } else {
      const [[bSnap], [dSnap]] = await Promise.all([
        db.getAll(bookRef),
        db.getAll(detailRef, {fieldMask: [...BOOK_DETAIL_LIGHT_FIELD_MASK]}),
      ]);
      bookSnap = bSnap;
      detailSnap = dSnap;
    }
  }

  if ((!bookSnap || !bookSnap.exists) && isbnFromId) {
    const isbnQuerySnap = await booksCol
      .where('cleanIsbn', '==', isbnFromId)
      .limit(1)
      .get();
    const matchedDoc = isbnQuerySnap.docs[0];
    if (matchedDoc?.exists) {
      bookSnap = matchedDoc;
      const [maskedDetailSnap] = await db.getAll(
        detailsCol.doc(matchedDoc.id),
        {fieldMask: [...BOOK_DETAIL_LIGHT_FIELD_MASK]},
      );
      detailSnap = maskedDetailSnap;
    }
  }

  if (!bookSnap || !bookSnap.exists) {
    if (userId) {
      const readingStatesCol = getReadingStatesCollection(db, userId);
      if (readingStatesCol) {
        const candidateKeys: string[] = [];
        if (!isExtPrefixed) {
          candidateKeys.push(
            computeReadingStateKey({
              libraryId,
              cleanIsbn: isbnFromId,
              bookId: cleanBookId,
            }),
          );
        }
        if (isbnFromId) {
          const extKey = `ext:${isbnFromId}`;
          if (!candidateKeys.includes(extKey)) {
            candidateKeys.push(extKey);
          }
        }

        for (const candidateKey of candidateKeys) {
          const stateSnap =
            predictedStateKey === candidateKey && prefetchedStateSnap
              ? prefetchedStateSnap
              : await readingStatesCol.doc(candidateKey).get();
          if (stateSnap.exists) {
            const state = normalizeReadingStateDoc(
              stateSnap.id || candidateKey,
              stateSnap.data() || {},
              userId,
            );
            const snap = state.bookSnapshot;
            if (snap) {
              const fallbackBook: Book = {
                id: state.bookId || snap.bookId || cleanBookId,
                title: snap.title || 'Untitled Book',
                author: snap.author || 'Unknown Author',
                ...(snap.isbn || state.cleanIsbn
                  ? {isbn: snap.isbn || state.cleanIsbn}
                  : {}),
                ...(snap.cleanIsbn || state.cleanIsbn
                  ? {cleanIsbn: snap.cleanIsbn || state.cleanIsbn}
                  : {}),
                ...(snap.coverUrl ? {coverUrl: snap.coverUrl} : {}),
                ...(snap.publishedDate
                  ? {publishedDate: snap.publishedDate}
                  : {}),
                ...(snap.primaryGenre ? {primaryGenre: snap.primaryGenre} : {}),
                subgenres: [],
                isCustomPrimary: false,
                ...(snap.series ? {series: snap.series} : {}),
                format: snap.format || 'physical',
                ...(snap.ownershipStatus
                  ? {ownershipStatus: snap.ownershipStatus}
                  : {}),
                addedBy: userId,
                addedAt: state.updatedAt || new Date().toISOString(),
                ...(state.updatedAt ? {updatedAt: state.updatedAt} : {}),
              };
              return overlayReadingStateOnBook(fallbackBook, state);
            }
          }
        }
      }
    }

    throw new TRPCError({
      code: 'NOT_FOUND',
      message: `Book '${bookIdRaw}' not found in library '${libraryId}'`,
    });
  }

  const rawBookData = (bookSnap.data() || {}) as Record<string, unknown>;
  const bookData = bookDocConverter.fromFirestore(
    bookSnap.id,
    rawBookData,
    `/libraries/${libraryId}/books/${bookSnap.id}`,
  );
  const heavyData: StoredBookDetailsDoc =
    detailSnap && detailSnap.exists
      ? {
          ...bookDetailsDocConverter.fromFirestore(
            bookSnap.id,
            detailSnap.data() || {},
            `/libraries/${libraryId}/bookDetails/${bookSnap.id}`,
          ),
        }
      : {};
  // Never ship 3072-float embeddings on book.get / adjacent preloader responses
  delete heavyData.embedding;

  const merged = mergeBookAndDetails(bookSnap.id, bookData, heavyData);
  const actualStateKey = computeReadingStateKey({
    libraryId,
    isbn: merged.isbn,
    cleanIsbn: merged.cleanIsbn,
    bookId: merged.id,
  });
  if (
    predictedStateKey === actualStateKey &&
    prefetchedStateSnap !== undefined &&
    prefetchedStateSnap.exists
  ) {
    const prefetchedState = normalizeReadingStateDoc(
      prefetchedStateSnap.id || actualStateKey,
      prefetchedStateSnap.data() || {},
      userId,
    );
    return overlayReadingStateOnBook(merged, prefetchedState);
  }
  const alreadyCheckedKeys =
    predictedStateKey && prefetchedStateSnap !== undefined
      ? new Set([predictedStateKey])
      : undefined;
  const state = await fetchUserReadingStateForBook(
    db,
    userId,
    {
      id: merged.id,
      libraryId,
      isbn: merged.isbn,
      cleanIsbn: merged.cleanIsbn,
    },
    alreadyCheckedKeys ? {alreadyCheckedKeys} : undefined,
  );
  return overlayReadingStateOnBook(merged, state);
}

export interface ReadingStateSyncOverlay {
  bookId?: string;
  libraryId?: string;
  cleanIsbn?: string;
  status?: ReadingStatusValue;
  rating?: number;
  readStatusReviewedAt?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  readMarker?: ReadMarker | null;
}

export interface SyncBookChangesOptions {
  sinceUpdatedAtMs: number;
  knownCount?: number;
  exactCursor?: boolean;
  cursorDocId?: string;
  cursorUpdatedAtSeconds?: number;
  cursorUpdatedAtNanos?: number;
  prefetchedLibraryData?: Record<string, unknown>;
}

export interface SyncBookChangesResult {
  upsertedBooks: Book[];
  deletedBookIds: string[];
  activeBookIds?: string[];
  readingStates: Record<string, ReadingStateSyncOverlay>;
  syncCursorMs: number;
  hasMore: boolean;
  nextCursorMs?: number;
  nextCursorDocId?: string;
  nextCursorSeconds?: number;
  nextCursorNanos?: number;
  totalCount?: number;
  libraryHeroUpdatedAt?: string;
  libraryHeroImageUrl?: string | null;
}

function extractUpdatedAtParts(rawUpdatedAt: unknown): {
  ms?: number;
  seconds?: number;
  nanoseconds?: number;
} {
  if (rawUpdatedAt === null || rawUpdatedAt === undefined) {
    return {};
  }
  if (typeof rawUpdatedAt === 'number' && Number.isFinite(rawUpdatedAt)) {
    return {ms: rawUpdatedAt};
  }
  if (typeof rawUpdatedAt === 'string') {
    const parsed = Date.parse(rawUpdatedAt);
    return Number.isNaN(parsed) ? {} : {ms: parsed};
  }
  if (rawUpdatedAt instanceof Date) {
    return {ms: rawUpdatedAt.getTime()};
  }
  if (typeof rawUpdatedAt === 'object') {
    const ts = rawUpdatedAt as {
      toMillis?: () => number;
      seconds?: number;
      nanoseconds?: number;
      _seconds?: number;
      _nanoseconds?: number;
    };
    const secs =
      typeof ts.seconds === 'number'
        ? ts.seconds
        : typeof ts._seconds === 'number'
          ? ts._seconds
          : undefined;
    const nanos =
      typeof ts.nanoseconds === 'number'
        ? ts.nanoseconds
        : typeof ts._nanoseconds === 'number'
          ? ts._nanoseconds
          : 0;
    const ms =
      typeof ts.toMillis === 'function'
        ? ts.toMillis()
        : secs !== undefined
          ? secs * 1000 + Math.floor(nanos / 1_000_000)
          : undefined;
    return {
      ...(ms !== undefined ? {ms} : {}),
      ...(secs !== undefined ? {seconds: secs, nanoseconds: nanos} : {}),
    };
  }
  return {};
}

/**
 * Incrementally synchronizes warm client library caches by fetching only book documents
 * modified after `sinceUpdatedAtMs` (with cursor pagination past 500 docs), overlaying the
 * caller's personal reading states, and reconciling hard-deleted book IDs via durable tombstones.
 */
export async function syncChanges(
  userId: string,
  libraryId: string,
  options: SyncBookChangesOptions,
): Promise<SyncBookChangesResult> {
  const db = getAdminDb();
  const syncCursorMs = Date.now();
  const SYNC_PAGE_LIMIT = 500;
  const rawSinceMs = Number.isFinite(options.sinceUpdatedAtMs)
    ? Math.floor(options.sinceUpdatedAtMs)
    : 0;
  const effectiveSinceMs = options.exactCursor
    ? Math.max(0, rawSinceMs)
    : Math.max(0, rawSinceMs - 2000);
  const libraryRef = db.collection('libraries').doc(libraryId);
  const booksCol = libraryRef.collection('books');

  const timestampCtor = (
    firestoreAdmin as {
      Timestamp?: (new (seconds: number, nanoseconds: number) => unknown) & {
        fromMillis?: (ms: number) => unknown;
      };
      FieldPath?: {documentId?: () => unknown};
    }
  ).Timestamp;
  const documentIdField: FirebaseFirestore.FieldPath | string =
    typeof firestoreAdmin.FieldPath?.documentId === 'function'
      ? firestoreAdmin.FieldPath.documentId()
      : '__name__';

  const cutoffValue =
    typeof timestampCtor?.fromMillis === 'function'
      ? timestampCtor.fromMillis(effectiveSinceMs)
      : new Date(effectiveSinceMs).toISOString();

  const trimmedCursorDocId =
    typeof options.cursorDocId === 'string' ? options.cursorDocId.trim() : '';
  const hasCompositeCursor = trimmedCursorDocId.length > 0;
  const cursorTimestampValue =
    hasCompositeCursor &&
    typeof options.cursorUpdatedAtSeconds === 'number' &&
    typeof timestampCtor === 'function'
      ? new timestampCtor(
          options.cursorUpdatedAtSeconds,
          options.cursorUpdatedAtNanos ?? 0,
        )
      : cutoffValue;

  const changedBooksQuery = (
    hasCompositeCursor
      ? booksCol
          .where('updatedAt', '>=', cursorTimestampValue)
          .orderBy('updatedAt', 'asc')
          .orderBy(documentIdField, 'asc')
          .startAfter(cursorTimestampValue, trimmedCursorDocId)
          .limit(SYNC_PAGE_LIMIT + 1)
      : booksCol
          .where('updatedAt', '>', cutoffValue)
          .orderBy('updatedAt', 'asc')
          .orderBy(documentIdField, 'asc')
          .limit(SYNC_PAGE_LIMIT + 1)
  ).select(...BOOK_LIST_PROJECTION_FIELDS);

  const readingStatesPromise =
    effectiveSinceMs > 0
      ? fetchUserReadingStatesDelta(db, userId, cutoffValue)
      : fetchUserReadingStatesProjection(db, userId);

  const [changedSnap, readingStatesMap, firestoreTombstoneIds] =
    await Promise.all([
      changedBooksQuery.get(),
      readingStatesPromise,
      queryDeletedBookIdsSince(libraryRef, libraryId, effectiveSinceMs),
    ]);

  const hasMore = changedSnap.docs.length > SYNC_PAGE_LIMIT;
  const changedDocs = hasMore
    ? changedSnap.docs.slice(0, SYNC_PAGE_LIMIT)
    : changedSnap.docs;

  let nextCursorMs: number | undefined;
  let nextCursorDocId: string | undefined;
  let nextCursorSeconds: number | undefined;
  let nextCursorNanos: number | undefined;
  if (hasMore && changedDocs.length > 0) {
    const lastDoc = changedDocs[changedDocs.length - 1];
    const lastDocRaw = (lastDoc.data() || {}) as Record<string, unknown>;
    const lastDocParts = extractUpdatedAtParts(lastDocRaw.updatedAt);
    nextCursorMs =
      lastDocParts.ms !== undefined ? lastDocParts.ms : effectiveSinceMs;
    nextCursorDocId = lastDoc.id;
    if (lastDocParts.seconds !== undefined) {
      nextCursorSeconds = lastDocParts.seconds;
      nextCursorNanos = lastDocParts.nanoseconds ?? 0;
    }
  }

  const upsertedBooks: Book[] = changedDocs.map(doc => {
    const raw = (doc.data() || {}) as Record<string, unknown>;
    const data = bookDocConverter.fromFirestore(
      doc.id,
      raw,
      `/libraries/${libraryId}/books/${doc.id}`,
      {isPartialProjection: true, allowFastReadPath: true},
    );
    const merged = stripInlineDataSpineFromBook(
      mergeBookAndDetails(doc.id, data),
    );
    const state = resolveReadingStateFromMap(readingStatesMap, {
      libraryId,
      bookId: merged.id,
      isbn: merged.isbn,
      cleanIsbn: merged.cleanIsbn,
    });
    return overlayReadingStateOnBook(merged, state);
  });

  const readingStates: Record<string, ReadingStateSyncOverlay> = {};
  for (const [stateKey, state] of readingStatesMap.entries()) {
    readingStates[stateKey] = {
      ...(state.bookId ? {bookId: state.bookId} : {}),
      ...(state.libraryId ? {libraryId: state.libraryId} : {}),
      ...(state.cleanIsbn ? {cleanIsbn: state.cleanIsbn} : {}),
      ...(state.status ? {status: state.status} : {}),
      ...(typeof state.rating === 'number' ? {rating: state.rating} : {}),
      ...(state.readStatusReviewedAt !== undefined
        ? {readStatusReviewedAt: state.readStatusReviewedAt}
        : {}),
      ...(state.startedAt !== undefined ? {startedAt: state.startedAt} : {}),
      ...(state.finishedAt !== undefined ? {finishedAt: state.finishedAt} : {}),
      ...(state.readMarker !== undefined ? {readMarker: state.readMarker} : {}),
    };
  }

  const l1Tombstones = libraryMetadataCache.getDeletedBookIdsSince(
    libraryId,
    effectiveSinceMs,
  );
  const deletedBookIds = Array.from(
    new Set([...firestoreTombstoneIds, ...l1Tombstones]),
  );

  // Read live library bookCount (never stale L1 LibraryMetadataCache) only when
  // knownCount is provided on the final page, and only scan activeBookIds if the
  // client holds more books than exist even after applying tombstones (missed deletes).
  let liveBookCount: number | undefined;
  let activeBookIds: string[] | undefined;
  let resolvedLibData: Record<string, unknown> | undefined =
    options.prefetchedLibraryData;
  if (!hasMore && typeof options.knownCount === 'number') {
    const liveLibSnap = await libraryRef.get();
    const liveLibData = liveLibSnap.exists
      ? ((liveLibSnap.data() || {}) as Record<string, unknown>)
      : undefined;
    if (liveLibData) {
      resolvedLibData = liveLibData;
    }
    if (typeof liveLibData?.bookCount === 'number') {
      liveBookCount = liveLibData.bookCount;
    }
    if (
      typeof liveBookCount === 'number' &&
      options.knownCount > liveBookCount + deletedBookIds.length
    ) {
      const idSnap = await booksCol.select().get();
      activeBookIds = idSnap.docs.map(d => d.id);
    }
  } else if (typeof options.prefetchedLibraryData?.bookCount === 'number') {
    liveBookCount = options.prefetchedLibraryData.bookCount;
  }

  const rawHeroConfig = resolvedLibData?.heroConfig as
    {renderedAt?: unknown} | null | undefined;
  const libraryHeroUpdatedAt =
    typeof rawHeroConfig?.renderedAt === 'string' &&
    rawHeroConfig.renderedAt.length > 0
      ? rawHeroConfig.renderedAt
      : undefined;

  return {
    upsertedBooks,
    deletedBookIds,
    ...(activeBookIds ? {activeBookIds} : {}),
    readingStates,
    syncCursorMs,
    hasMore,
    ...(nextCursorMs !== undefined ? {nextCursorMs} : {}),
    ...(nextCursorDocId !== undefined ? {nextCursorDocId} : {}),
    ...(nextCursorSeconds !== undefined ? {nextCursorSeconds} : {}),
    ...(nextCursorNanos !== undefined ? {nextCursorNanos} : {}),
    ...(typeof liveBookCount === 'number'
      ? {totalCount: activeBookIds ? activeBookIds.length : liveBookCount}
      : {}),
    ...(libraryHeroUpdatedAt !== undefined ? {libraryHeroUpdatedAt} : {}),
  };
}

/**
 * Lists books in a library, applying optional filters and cursor pagination.
 */
export interface ListBooksOptions {
  filters?: {
    missingMetadata?: string;
    primaryGenre?: string;
    author?: string;
    status?: string;
  };
  limit?: number;
  cursor?: string;
  prefetchedLibraryData?: Record<string, unknown>;
}

function matchesMissingMetadataPredicate(book: Book, missing: string): boolean {
  if (missing === 'geo') {
    return !book.geoMetadata;
  }
  if (missing === 'temporal') {
    return !book.temporalMetadata;
  }
  if (missing === 'genre') {
    return !book.primaryGenre;
  }
  if (missing === 'synopsis') {
    return !book.synopsis && !book.bookDetailsMetadata?.hasSynopsis;
  }
  if (missing === 'authorBio') {
    return !book.authorBio && !book.bookDetailsMetadata?.hasAuthorBio;
  }
  if (missing === 'embedding') {
    return !book.embedding?.length && !book.bookDetailsMetadata?.hasEmbedding;
  }
  if (missing === 'coverImage') {
    return !book.coverUrl;
  }
  if (missing === 'series') {
    return !book.series;
  }
  return true;
}

/**
 * Lists books in a library, applying native indexed filters (`primaryGenreLower`, `missingFlags`),
 * lookahead cursor pagination, and self-healing parent library bookCount reconciliation.
 */
export async function listBooks(
  userId: string,
  libraryId: string,
  options?: ListBooksOptions,
): Promise<{books: Book[]; nextCursor?: string; totalCount?: number}> {
  const db = getAdminDb();
  const booksCollection = db
    .collection('libraries')
    .doc(libraryId)
    .collection('books');
  let query: FirebaseFirestore.Query = booksCollection;

  const targetGenreLower = computePrimaryGenreLower(
    options?.filters?.primaryGenre,
  );
  const targetAuthorKey = computeAuthorCanonicalKey(options?.filters?.author);
  const canonicalMissingFlag = options?.filters?.missingMetadata;
  const hasStatusFilter = Boolean(options?.filters?.status);
  const hasAnyFilter = Boolean(
    canonicalMissingFlag ||
    targetGenreLower ||
    targetAuthorKey ||
    hasStatusFilter,
  );

  // Author selectivity is high (typically 1..60 books). When `filters.author` is provided,
  // use the dedicated `(authorKey ASC, addedAt DESC)` composite index and evaluate any
  // secondary genre/missingFlags predicates in memory without cross-product index bloat.
  if (targetAuthorKey) {
    query = query.where('authorKey', '==', targetAuthorKey);
  } else {
    if (targetGenreLower) {
      query = query.where('primaryGenreLower', '==', targetGenreLower);
    }
    if (canonicalMissingFlag) {
      query = query.where(
        'missingFlags',
        'array-contains',
        canonicalMissingFlag,
      );
    }
  }

  // Native composite indexes in firestore.indexes.json back `.orderBy('addedAt', 'desc')`
  // for unfiltered, genre-filtered, missingFlags-filtered, and combined queries.
  query = query.orderBy('addedAt', 'desc');

  if (options?.cursor) {
    const cursorSnap = await booksCollection.doc(options.cursor).get();
    if (cursorSnap.exists) {
      query = query.startAfter(cursorSnap);
    }
  }

  const limitCount = options?.limit ?? 1000;
  const hasSecondaryInMemoryFilter =
    hasStatusFilter ||
    Boolean(targetAuthorKey && (targetGenreLower || canonicalMissingFlag));
  const fetchLimit = hasSecondaryInMemoryFilter
    ? Math.min(2000, limitCount * 3)
    : limitCount + 1;
  query = query.limit(fetchLimit).select(...BOOK_LIST_PROJECTION_FIELDS);

  const prefetchedBookCount =
    typeof options?.prefetchedLibraryData?.bookCount === 'number'
      ? options.prefetchedLibraryData.bookCount
      : undefined;
  const canDeferCountCheck =
    !hasAnyFilter &&
    !options?.cursor &&
    prefetchedBookCount !== undefined &&
    prefetchedBookCount <= limitCount;

  const countAggregatePromise =
    !hasAnyFilter && !options?.cursor && !canDeferCountCheck
      ? booksCollection
          .count()
          .get()
          .then(res => res.data().count)
      : Promise.resolve(undefined);

  const [snapshot, initialAggregatedCount, readingStatesMap] =
    await Promise.all([
      query.get(),
      countAggregatePromise,
      userId
        ? userBootstrapCache.getOrLoadReadingStatesOverlayMap(userId, () =>
            fetchUserReadingStatesProjection(db, userId),
          )
        : fetchUserReadingStatesProjection(db, userId),
    ]);

  let rawDocs = snapshot.docs;
  let aggregatedCount = initialAggregatedCount;

  if (
    canDeferCountCheck &&
    (rawDocs.length > limitCount || rawDocs.length !== prefetchedBookCount)
  ) {
    aggregatedCount = (await booksCollection.count().get()).data().count;
  }

  if (
    !hasAnyFilter &&
    !options?.cursor &&
    rawDocs.length < fetchLimit &&
    typeof aggregatedCount === 'number' &&
    aggregatedCount > rawDocs.length &&
    aggregatedCount <= limitCount
  ) {
    const fallbackSnap = await booksCollection
      .select(...BOOK_LIST_PROJECTION_FIELDS)
      .get();
    if (fallbackSnap.docs.length > rawDocs.length) {
      rawDocs = fallbackSnap.docs;
    }
  }

  let books: Book[] = rawDocs.map(doc => {
    const raw = (doc.data() || {}) as Record<string, unknown>;
    const data = bookDocConverter.fromFirestore(
      doc.id,
      raw,
      `/libraries/${libraryId}/books/${doc.id}`,
      {isPartialProjection: true, allowFastReadPath: true},
    );
    const merged = stripInlineDataSpineFromBook(
      mergeBookAndDetails(doc.id, data),
    );
    const state = resolveReadingStateFromMap(readingStatesMap, {
      libraryId,
      bookId: merged.id,
      isbn: merged.isbn,
      cleanIsbn: merged.cleanIsbn,
    });
    return overlayReadingStateOnBook(merged, state);
  });

  if (targetAuthorKey) {
    books = books.filter(
      b => computeAuthorCanonicalKey(b.author) === targetAuthorKey,
    );
  }

  if (targetGenreLower) {
    books = books.filter(
      b => (b.primaryGenre || '').trim().toLowerCase() === targetGenreLower,
    );
  }

  if (options?.filters?.status) {
    const targetStatus = options.filters.status;
    books = books.filter(b => b.readingStatus === targetStatus);
  }

  if (canonicalMissingFlag) {
    books = books.filter(b =>
      matchesMissingMetadataPredicate(b, canonicalMissingFlag),
    );
  }

  const hasMore = books.length > limitCount;
  const slicedBooks = books.slice(0, limitCount);
  const nextCursor = hasMore
    ? slicedBooks[slicedBooks.length - 1]?.id || rawDocs[rawDocs.length - 1]?.id
    : undefined;

  const authoritativeTotalCount =
    !hasAnyFilter && !options?.cursor
      ? typeof aggregatedCount === 'number'
        ? aggregatedCount
        : !hasMore
          ? slicedBooks.length
          : undefined
      : undefined;

  if (
    typeof authoritativeTotalCount === 'number' &&
    options?.prefetchedLibraryData &&
    !libraryId.startsWith('virtual_') &&
    options.prefetchedLibraryData.bookCount !== authoritativeTotalCount
  ) {
    const libRef = db.collection('libraries').doc(libraryId);
    const healPayload = {bookCount: authoritativeTotalCount};
    validateFirestoreWritePayload(
      storedLibraryDocSchema.partial(),
      healPayload,
      {
        entity: 'StoredLibraryDoc',
        documentPath: `/libraries/${libraryId}`,
        operation: 'update',
      },
    );
    void libRef.update(healPayload).catch(() => {});
  }

  return {
    books: slicedBooks,
    nextCursor,
    ...(typeof authoritativeTotalCount === 'number'
      ? {totalCount: authoritativeTotalCount}
      : {}),
  };
}

/**
 * Batches book details retrieval for constellation and graph views using db.getAll().
 */
export async function getBookDetailsChunk(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  bookIds: string[],
  options?: {
    skipAccessCheck?: boolean;
    fields?: readonly BookDetailsChunkField[];
  },
): Promise<{details: Record<string, BookDetailsPayload>}> {
  if (!options?.skipAccessCheck) {
    await verifyLibraryAccess(userId, userEmail, libraryId, 'viewer');
  }

  if (bookIds.length === 0) {
    return {details: {}};
  }

  const db = getAdminDb();
  const detailsCollection = db
    .collection('libraries')
    .doc(libraryId)
    .collection('bookDetails');

  const docRefs = bookIds.map(id => detailsCollection.doc(id));
  const fieldMask =
    options?.fields && options.fields.length > 0
      ? Array.from(new Set([...options.fields, 'updatedAt']))
      : undefined;
  const snaps = fieldMask
    ? await db.getAll(...docRefs, {fieldMask})
    : await db.getAll(...docRefs);

  const details: Record<string, BookDetailsPayload> = {};
  snaps.forEach(snap => {
    if (snap.exists) {
      details[snap.id] = bookDetailsDocConverter.fromFirestore(
        snap.id,
        snap.data() || {},
        `/libraries/${libraryId}/bookDetails/${snap.id}`,
      );
    }
  });

  return {details};
}
