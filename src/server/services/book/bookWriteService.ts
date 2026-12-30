import {TRPCError} from '@trpc/server';
import {FieldValue} from 'firebase-admin/firestore';
import {
  storedReviewDocSchema,
  type BookCreateInput,
  type BookDeleteInput,
  type BookUpdateInput,
} from '../../../schemas/book';
import type {BatchUpdateReadingStatesInput} from '../../../schemas/readingState';
import {
  isFirestoreFieldValueSentinel,
  safeIdSchema,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {storedLibraryDocSchema} from '../../../schemas/library';
import type {
  Book,
  ReadMarker,
  StoredBookDetailsDoc,
  StoredBookDoc,
  UserReadingState,
  UserReadingStateBookSnapshot,
} from '../../../types';
import {formatFirestoreAdminError, getAdminDb} from '../firebaseAdmin';
import {
  deleteOwnedCoverBlobs,
  uploadSpineDataUriToStorage,
  scheduleHeroRefresh,
  libraryMetadataCache,
} from '../library';
import {batchUpsert} from './bookBatchUpsert';
import {resolveEstablishedLibraryAuthorAndBio} from './bookAuthorCanonicalLookup';
import {
  bookDetailsDocConverter,
  bookDocConverter,
  HEAVY_FIELDS,
  partitionCreatePayload,
  mergeBookAndDetails,
  partitionUpdatePayload,
} from './bookPartitioner';
import {
  bookTombstoneConverter,
  clearBookTombstoneInBatch,
} from './bookTombstoneLedger';
import {
  assertSafeBookOrStateId,
  assertSafeDocId,
  fetchExistingBookDataForSnapshot,
} from './bookWriteIds';
import {
  buildReadingStateUpsertPayload,
  clampClientMutationTimestamp,
  computeReadingStateKey,
  getReadingStatesCollection,
  normalizeReadingStateDoc,
  parseBookOrStateIdentifier,
} from './readingStateLedger';
import {normalizeFirestoreTimestamp} from './bookPartitioner';
import {serverLogger} from '../../logging/logger';

export {HEAVY_FIELDS, batchUpsert, fetchExistingBookDataForSnapshot};

function isFirestoreAlreadyExistsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const code = (err as {code?: unknown}).code;
  if (code === 6 || code === 'already-exists' || code === 'ALREADY_EXISTS') {
    return true;
  }
  const msg =
    err instanceof Error
      ? err.message
      : typeof (err as {message?: unknown}).message === 'string'
        ? (err as {message: string}).message
        : '';
  return (
    msg.includes('ALREADY_EXISTS') ||
    msg.includes('already-exists') ||
    msg.includes('Document already exists')
  );
}

/**
 * Creates a single book and stores heavy metadata (synopsis, embeddings) in bookDetails.
 * Atomically increments parent library book counter and clears any prior delete tombstone.
 */
export async function createBook(
  userId: string,
  input: BookCreateInput,
): Promise<{
  success: true;
  id: string;
  book?: Book;
  libraryBookCountDelta: number;
}> {
  const libraryId = assertSafeDocId(input.libraryId, 'libraryId');

  const db = getAdminDb();
  const libraryRef = db.collection('libraries').doc(libraryId);
  const booksCollection = libraryRef.collection('books');
  const rawBookId = input.bookId || input.id;
  const bookId = rawBookId
    ? assertSafeDocId(rawBookId, 'bookId')
    : booksCollection.doc().id;

  const bookRef = booksCollection.doc(bookId);
  const detailRef = libraryRef.collection('bookDetails').doc(bookId);

  const spineResolvedInput =
    typeof input.spineImageUrl === 'string' &&
    input.spineImageUrl.trim().startsWith('data:image/')
      ? {
          ...input,
          spineImageUrl: await uploadSpineDataUriToStorage(
            libraryId,
            bookId,
            input.spineImageUrl,
          ),
        }
      : input;

  const hasIncomingBio = Boolean(
    typeof spineResolvedInput.authorBio === 'string' &&
    spineResolvedInput.authorBio.trim().length > 0,
  );
  const {canonicalAuthor, inheritedAuthorBio} =
    await resolveEstablishedLibraryAuthorAndBio({
      db,
      libraryId,
      incomingAuthor: spineResolvedInput.author,
      hasIncomingAuthorBio: hasIncomingBio,
    });

  const normalizedInput = {
    ...spineResolvedInput,
    ...(canonicalAuthor ? {author: canonicalAuthor} : {}),
    ...(!hasIncomingBio && inheritedAuthorBio
      ? {
          authorBio: inheritedAuthorBio,
          enrichmentStatus: {
            ...(spineResolvedInput.enrichmentStatus || {}),
            authorBio: 'completed' as const,
          },
        }
      : {}),
  };

  const {cleanCore, cleanHeavy} = partitionCreatePayload(
    normalizedInput,
    bookId,
    userId,
    FieldValue.serverTimestamp(),
  );

  const batch = db.batch();
  // Use `batch.create` so duplicate book IDs fail atomically with ALREADY_EXISTS
  // instead of silently overwriting and double-incrementing `bookCount`.
  batch.create(bookRef, cleanCore);
  clearBookTombstoneInBatch(batch, libraryRef, bookId);

  if (Object.keys(cleanHeavy).length > 0) {
    batch.set(
      detailRef,
      bookDetailsDocConverter.toFirestoreWrite(
        bookId,
        {
          ...cleanHeavy,
          updatedAt: FieldValue.serverTimestamp(),
        },
        'create',
        `/libraries/${libraryId}/bookDetails/${bookId}`,
      ),
    );
  }

  const libCreateUpdate = {
    bookCount: FieldValue.increment(1),
    updatedAt: FieldValue.serverTimestamp(),
  };
  validateFirestoreWritePayload(
    storedLibraryDocSchema.partial(),
    libCreateUpdate,
    {
      entity: 'StoredLibraryDoc',
      documentPath: `/libraries/${libraryId}`,
      operation: 'update',
    },
  );
  batch.update(libraryRef, libCreateUpdate);

  let createdReadMarker: ReadMarker | undefined;
  let createdFinishedAt: string | null | undefined;
  if (userId && input.readingStatus && input.readingStatus !== 'unset') {
    const readingStatesCol = getReadingStatesCollection(db, userId);
    if (readingStatesCol) {
      const {stateKey, payload} = buildReadingStateUpsertPayload({
        userId,
        bookId,
        libraryId,
        isbn: typeof cleanCore.isbn === 'string' ? cleanCore.isbn : undefined,
        cleanIsbn:
          typeof cleanCore.cleanIsbn === 'string'
            ? cleanCore.cleanIsbn
            : undefined,
        status: input.readingStatus,
        readMarker: input.readMarker,
        bookData: cleanCore,
      });
      if (payload.readMarker === 'manual' || payload.readMarker === 'bulk') {
        createdReadMarker = payload.readMarker;
      }
      if (
        typeof payload.finishedAt === 'string' ||
        payload.finishedAt === null
      ) {
        createdFinishedAt = payload.finishedAt;
      }
      batch.set(readingStatesCol.doc(stateKey), payload, {merge: true});
    }
  }

  try {
    await batch.commit();
    libraryMetadataCache.adjustBookCount(libraryId, 1);
    if (
      typeof cleanCore.coverUrl === 'string' ||
      typeof cleanCore.coverUrlRaw === 'string'
    ) {
      scheduleHeroRefresh({
        kind: 'added',
        libraryId,
        bookIds: [bookId],
      });
    }
  } catch (err: unknown) {
    if (isFirestoreAlreadyExistsError(err)) {
      throw new TRPCError({
        code: 'CONFLICT',
        message: `Book '${bookId}' already exists in library '${libraryId}'.`,
      });
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      `[BookService.createBook] Error committing create for book '${bookId}':`,
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to create book: ${errMsg}`,
    });
  }

  const nowIso = new Date().toISOString();
  const coreForMerge: Partial<StoredBookDoc> = {
    ...(cleanCore as Partial<StoredBookDoc>),
    addedAt: isFirestoreFieldValueSentinel(cleanCore.addedAt)
      ? nowIso
      : (cleanCore.addedAt as StoredBookDoc['addedAt']),
    updatedAt: isFirestoreFieldValueSentinel(cleanCore.updatedAt)
      ? nowIso
      : (cleanCore.updatedAt as StoredBookDoc['updatedAt']),
  };

  const heavyForMerge: StoredBookDetailsDoc = {
    ...(typeof cleanHeavy.synopsis === 'string'
      ? {synopsis: cleanHeavy.synopsis}
      : {}),
    ...(typeof cleanHeavy.authorBio === 'string'
      ? {authorBio: cleanHeavy.authorBio}
      : {}),
    ...(cleanHeavy.clusterCoordinates
      ? {
          clusterCoordinates: cleanHeavy.clusterCoordinates,
        }
      : {}),
  };

  const mergedBook = mergeBookAndDetails(bookId, coreForMerge, heavyForMerge);

  return {
    success: true,
    id: bookId,
    libraryBookCountDelta: 1,
    book: {
      ...mergedBook,
      hasSearchTokens: Array.isArray(cleanCore.searchTokens),
      ...(input.readingStatus ? {readingStatus: input.readingStatus} : {}),
      ...(createdReadMarker ? {readMarker: createdReadMarker} : {}),
      ...(createdFinishedAt !== undefined
        ? {finishedAt: createdFinishedAt}
        : {}),
    },
  };
}

/**
 * Updates an existing book, propagates heavy updates to bookDetails,
 * and keeps the caller's `/users/{userId}/readingStates` stub in sync on its canonical key.
 */
export async function updateBook(
  userId: string,
  input: BookUpdateInput,
): Promise<{success: true; id?: string; updatedAt: string}> {
  const libraryId = assertSafeDocId(input.libraryId, 'libraryId');
  const bookId = assertSafeDocId(input.bookId, 'bookId');
  const {updates} = input;

  const db = getAdminDb();
  const libraryRef = db.collection('libraries').doc(libraryId);
  const bookRef = libraryRef.collection('books').doc(bookId);
  const detailRef = libraryRef.collection('bookDetails').doc(bookId);

  let parsedExisting: StoredBookDoc | undefined;
  const existingSnap = await bookRef.get();
  if (existingSnap.exists) {
    parsedExisting = bookDocConverter.fromFirestore(
      bookId,
      existingSnap.data() || {},
      `/libraries/${libraryId}/books/${bookId}`,
    );
  }

  const normalizedUpdates =
    typeof updates.spineImageUrl === 'string' &&
    updates.spineImageUrl.trim().startsWith('data:image/')
      ? {
          ...updates,
          spineImageUrl: await uploadSpineDataUriToStorage(
            libraryId,
            bookId,
            updates.spineImageUrl,
          ),
        }
      : updates;

  const {coreUpdates, heavyUpdates} = partitionUpdatePayload(
    normalizedUpdates,
    FieldValue.serverTimestamp(),
    {callerUserId: userId, existingBook: parsedExisting},
  );

  const batch = db.batch();
  batch.update(bookRef, coreUpdates);

  if (Object.keys(heavyUpdates).length > 0) {
    batch.set(
      detailRef,
      bookDetailsDocConverter.toFirestoreWrite(
        bookId,
        {
          ...heavyUpdates,
          updatedAt: FieldValue.serverTimestamp(),
        },
        'update',
        `/libraries/${libraryId}/bookDetails/${bookId}`,
      ),
      {merge: true},
    );
  }

  if (userId) {
    const readingStatesCol = getReadingStatesCollection(db, userId);
    if (readingStatesCol) {
      const cleanCoreFieldsForSnapshot: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(coreUpdates)) {
        if (k.includes('.') || isFirestoreFieldValueSentinel(v)) {
          continue;
        }
        cleanCoreFieldsForSnapshot[k] = v;
      }

      const mergedForSnapshot: Record<string, unknown> = {
        ...(parsedExisting || {}),
        ...cleanCoreFieldsForSnapshot,
      };

      const canonicalKey = computeReadingStateKey({
        libraryId,
        isbn:
          typeof mergedForSnapshot.isbn === 'string'
            ? mergedForSnapshot.isbn
            : undefined,
        cleanIsbn:
          typeof mergedForSnapshot.cleanIsbn === 'string'
            ? mergedForSnapshot.cleanIsbn
            : undefined,
        bookId,
      });

      const candidateExistingKeys = new Set<string>([canonicalKey]);
      if (parsedExisting?.cleanIsbn) {
        candidateExistingKeys.add(`ext:${parsedExisting.cleanIsbn}`);
      }
      if (typeof mergedForSnapshot.cleanIsbn === 'string') {
        candidateExistingKeys.add(`ext:${mergedForSnapshot.cleanIsbn}`);
      }

      let existingReadingState: Partial<UserReadingState> | undefined;
      const supersededExtKeys: string[] = [];

      for (const key of candidateExistingKeys) {
        const snap = await readingStatesCol.doc(key).get();
        if (snap.exists) {
          const parsed = normalizeReadingStateDoc(
            snap.id || key,
            snap.data() || {},
            userId,
          );
          if (!existingReadingState) {
            existingReadingState = parsed;
          }
          if (key !== canonicalKey) {
            supersededExtKeys.push(key);
          }
        }
      }

      const explicitReadingStatus =
        typeof updates.readingStatus === 'string'
          ? updates.readingStatus
          : undefined;
      const explicitReadMarker: ReadMarker | undefined =
        updates.readMarker === 'manual' || updates.readMarker === 'bulk'
          ? updates.readMarker
          : undefined;

      if (explicitReadingStatus !== undefined || existingReadingState) {
        const snapshotSource: Record<string, unknown> = {
          ...(existingReadingState?.bookSnapshot || {}),
          ...mergedForSnapshot,
        };
        const preserveExistingTimestamps = explicitReadingStatus === undefined;
        const {stateKey, payload} = buildReadingStateUpsertPayload({
          userId,
          bookId,
          libraryId,
          isbn:
            typeof snapshotSource.isbn === 'string'
              ? snapshotSource.isbn
              : undefined,
          cleanIsbn:
            typeof snapshotSource.cleanIsbn === 'string'
              ? snapshotSource.cleanIsbn
              : undefined,
          status: explicitReadingStatus ?? existingReadingState?.status,
          readMarker:
            explicitReadMarker ??
            (preserveExistingTimestamps
              ? existingReadingState?.readMarker
              : undefined),
          startedAt: preserveExistingTimestamps
            ? existingReadingState?.startedAt
            : undefined,
          finishedAt: preserveExistingTimestamps
            ? existingReadingState?.finishedAt
            : undefined,
          rating: existingReadingState?.rating,
          reviewText: existingReadingState?.reviewText,
          reviewedAt: existingReadingState?.reviewedAt,
          readStatusReviewedAt: existingReadingState?.readStatusReviewedAt,
          bookData:
            typeof snapshotSource.title === 'string'
              ? snapshotSource
              : undefined,
        });
        batch.set(readingStatesCol.doc(stateKey), payload, {merge: true});
        for (const extKey of supersededExtKeys) {
          if (extKey !== stateKey) {
            batch.delete(readingStatesCol.doc(extKey));
          }
        }
      }
    }
  }

  const libUpdate = {
    updatedAt: FieldValue.serverTimestamp(),
  };
  validateFirestoreWritePayload(storedLibraryDocSchema.partial(), libUpdate, {
    entity: 'StoredLibraryDoc',
    documentPath: `/libraries/${libraryId}`,
    operation: 'update',
  });
  batch.update(libraryRef, libUpdate);

  try {
    await batch.commit();
    libraryMetadataCache.invalidate(libraryId);
    if (
      typeof updates.coverUrl === 'string' &&
      updates.coverUrl.trim().length > 0
    ) {
      scheduleHeroRefresh({
        kind: 'added',
        libraryId,
        bookIds: [bookId],
      });
    } else if (updates.coverUrl === null || updates.coverUrl === '') {
      scheduleHeroRefresh({
        kind: 'removed',
        libraryId,
        bookIds: [bookId],
      });
    }
  } catch (err: unknown) {
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      `[BookService.updateBook] Error updating book '${bookId}':`,
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to update book: ${errMsg}`,
    });
  }

  return {success: true, id: bookId, updatedAt: new Date().toISOString()};
}

function parseOptionalTimestampMs(value: unknown): number | null {
  const normalized = normalizeFirestoreTimestamp(value);
  if (!normalized) {
    return null;
  }
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Updates only the caller's personal reading status in `/users/{userId}/readingStates/{stateKey}`
 * (accessible to any library viewer without mutating the shared catalog book document).
 *
 * When causal offline metadata (`clientMutationId` or `clientUpdatedAt`) is provided,
 * executes inside a Firestore transaction enforcing:
 * - Target library book existence (`NOT_FOUND` if deleted while offline)
 * - Idempotent retry deduplication by `lastClientMutationId`
 * - Conservative server-wins LWW (`lastClientUpdatedAt`) while keeping server `updatedAt`
 *   monotonic so `books.sync` deltas on other devices never miss late-arriving syncs.
 */
export async function updateBookStatus(
  userId: string,
  libraryIdRaw: string,
  bookIdRaw: string,
  status: 'unset' | 'want_to_read' | 'reading' | 'finished' | 'abandoned',
  options?: {
    skipAccessCheck?: boolean;
    rating?: number;
    readMarker?: ReadMarker;
    recordReadStatusReview?: boolean;
    reviewedAtOverride?: string | null;
    startedAt?: string | null;
    finishedAt?: string | null;
    clientMutationId?: string;
    clientUpdatedAt?: string;
    bookSnapshot?: UserReadingStateBookSnapshot;
  },
): Promise<{
  success: true;
  id: string;
  status: string;
  stateKey: string;
  reviewedAt?: string | null;
  rating?: number;
  startedAt?: string | null;
  finishedAt?: string | null;
  readMarker?: ReadMarker | null;
  bookSnapshot?: UserReadingStateBookSnapshot;
  applied?: boolean;
  deduplicated?: boolean;
  conflictOutcome?: 'superseded';
}> {
  const libraryId = assertSafeDocId(libraryIdRaw, 'libraryId');
  const bookIdParam = assertSafeBookOrStateId(bookIdRaw, 'bookId');
  const {cleanBookId, isbnFromId} = parseBookOrStateIdentifier(bookIdParam);

  const db = getAdminDb();
  const serverNowMs = Date.now();
  const effectiveClientIso = clampClientMutationTimestamp(
    options?.clientUpdatedAt,
    serverNowMs,
  );
  const effectiveClientMs = Date.parse(effectiveClientIso);
  const hasCausalGuard = Boolean(
    options?.clientMutationId || options?.clientUpdatedAt,
  );
  const hasSnapshotHint =
    Boolean(options?.bookSnapshot) &&
    typeof options?.bookSnapshot?.title === 'string' &&
    options.bookSnapshot.title.trim().length > 0;

  const bookData: Record<string, unknown> | undefined = hasSnapshotHint
    ? {
        ...options?.bookSnapshot,
        ...(options?.bookSnapshot?.bookId
          ? {id: options.bookSnapshot.bookId}
          : {}),
      }
    : hasCausalGuard
      ? undefined
      : await fetchExistingBookDataForSnapshot(
          db,
          libraryId,
          bookIdParam,
          userId,
        );
  const resolvedBookId =
    typeof bookData?.id === 'string' &&
    safeIdSchema.safeParse(bookData.id).success
      ? bookData.id
      : cleanBookId;

  const hasExplicitOverride = options?.reviewedAtOverride !== undefined;
  const shouldRecordReview =
    !hasExplicitOverride &&
    (Boolean(options?.recordReadStatusReview) || status === 'finished');

  const readingStatesCol = getReadingStatesCollection(db, userId);
  if (!readingStatesCol) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Could not resolve user readingStates collection',
    });
  }

  const isRealLibraryBook =
    !libraryId.startsWith('virtual_') &&
    !bookIdParam.startsWith('ext:') &&
    safeIdSchema.safeParse(resolvedBookId).success;

  if (hasCausalGuard && typeof db.runTransaction === 'function') {
    const preStateKey = computeReadingStateKey({
      libraryId,
      cleanIsbn:
        typeof bookData?.cleanIsbn === 'string'
          ? bookData.cleanIsbn
          : isbnFromId || undefined,
      bookId: resolvedBookId,
    });
    const stateRef = readingStatesCol.doc(preStateKey);
    const bookRef = isRealLibraryBook
      ? db
          .collection('libraries')
          .doc(libraryId)
          .collection('books')
          .doc(resolvedBookId)
      : undefined;
    const reviewRef =
      typeof options?.rating === 'number' && isRealLibraryBook
        ? db
            .collection('libraries')
            .doc(libraryId)
            .collection('books')
            .doc(resolvedBookId)
            .collection('reviews')
            .doc(userId)
        : undefined;

    try {
      return await db.runTransaction(async tx => {
        const [bookSnap, stateSnap, reviewSnap] = await Promise.all([
          bookRef ? tx.get(bookRef) : Promise.resolve(undefined),
          tx.get(stateRef),
          reviewRef ? tx.get(reviewRef) : Promise.resolve(undefined),
        ]);

        if (isRealLibraryBook && !bookSnap?.exists) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'This book was removed from the library.',
          });
        }

        const existingState = stateSnap?.exists
          ? normalizeReadingStateDoc(
              stateSnap.id || preStateKey,
              stateSnap.data() || {},
              userId,
            )
          : undefined;

        const buildAuthoritativeResponse = (extra: {
          applied: boolean;
          deduplicated?: boolean;
          conflictOutcome?: 'superseded';
        }) => ({
          success: true as const,
          id: resolvedBookId,
          status: existingState?.status ?? status,
          stateKey: preStateKey,
          ...(existingState?.readStatusReviewedAt !== undefined
            ? {reviewedAt: existingState.readStatusReviewedAt}
            : {}),
          ...(typeof existingState?.rating === 'number'
            ? {rating: existingState.rating}
            : {}),
          ...(existingState?.startedAt !== undefined
            ? {startedAt: existingState.startedAt}
            : {}),
          ...(existingState?.finishedAt !== undefined
            ? {finishedAt: existingState.finishedAt}
            : {}),
          ...(existingState?.readMarker !== undefined
            ? {readMarker: existingState.readMarker}
            : {readMarker: null}),
          ...(existingState?.bookSnapshot
            ? {bookSnapshot: existingState.bookSnapshot}
            : {}),
          ...extra,
        });

        if (
          existingState &&
          options?.clientMutationId &&
          existingState.lastClientMutationId === options.clientMutationId
        ) {
          return buildAuthoritativeResponse({
            applied: true,
            deduplicated: true,
          });
        }

        const existingMs = existingState
          ? (parseOptionalTimestampMs(existingState.lastClientUpdatedAt) ??
            parseOptionalTimestampMs(existingState.updatedAt))
          : null;

        if (
          existingState &&
          existingMs !== null &&
          effectiveClientMs < existingMs
        ) {
          return buildAuthoritativeResponse({
            applied: false,
            conflictOutcome: 'superseded',
          });
        }

        const mergedBookData: Record<string, unknown> | undefined =
          bookSnap?.exists
            ? {
                ...(bookData || {}),
                ...(bookSnap.data() || {}),
                id: bookSnap.id,
              }
            : bookData;

        const effectiveStartedAt =
          options?.startedAt !== undefined
            ? options.startedAt
            : status === 'reading'
              ? (existingState?.startedAt ?? effectiveClientIso)
              : undefined;
        const effectiveReadMarker: ReadMarker | undefined =
          status === 'finished' ? (options?.readMarker ?? 'manual') : undefined;
        const effectiveFinishedAt =
          options?.finishedAt !== undefined
            ? options.finishedAt
            : status === 'finished'
              ? effectiveReadMarker === 'bulk'
                ? null
                : effectiveClientIso
              : undefined;

        const {stateKey, payload} = buildReadingStateUpsertPayload({
          userId,
          bookId: resolvedBookId,
          libraryId,
          isbn:
            typeof mergedBookData?.isbn === 'string'
              ? mergedBookData.isbn
              : isbnFromId || undefined,
          cleanIsbn:
            typeof mergedBookData?.cleanIsbn === 'string'
              ? mergedBookData.cleanIsbn
              : isbnFromId || undefined,
          status,
          rating: options?.rating,
          readMarker: options?.readMarker,
          ...(effectiveStartedAt !== undefined
            ? {startedAt: effectiveStartedAt}
            : {}),
          ...(effectiveFinishedAt !== undefined
            ? {finishedAt: effectiveFinishedAt}
            : {}),
          readStatusReviewedAt:
            hasExplicitOverride && options?.reviewedAtOverride !== null
              ? options.reviewedAtOverride
              : shouldRecordReview
                ? effectiveClientIso
                : undefined,
          clearReadStatusReviewedAt:
            hasExplicitOverride && options?.reviewedAtOverride === null,
          lastClientMutationId: options?.clientMutationId,
          lastClientUpdatedAt: effectiveClientIso,
          bookData: mergedBookData,
        });

        const supersededExtKey =
          stateKey.startsWith('book:') && typeof payload.cleanIsbn === 'string'
            ? `ext:${payload.cleanIsbn}`
            : undefined;
        const extSnap =
          supersededExtKey && supersededExtKey !== stateKey
            ? await tx.get(readingStatesCol.doc(supersededExtKey))
            : undefined;

        tx.set(readingStatesCol.doc(stateKey), payload, {merge: true});
        if (extSnap?.exists && supersededExtKey) {
          tx.delete(readingStatesCol.doc(supersededExtKey));
        }

        if (
          reviewRef &&
          reviewSnap?.exists &&
          typeof options?.rating === 'number'
        ) {
          const reviewRatingPatch = {
            rating: options.rating,
            updatedAt: FieldValue.serverTimestamp(),
          };
          validateFirestoreWritePayload(
            storedReviewDocSchema.omit({id: true}).partial(),
            reviewRatingPatch,
            {
              entity: 'StoredReviewDoc',
              documentPath: `reviews/${userId}`,
              operation: 'update',
            },
          );
          tx.set(reviewRef, reviewRatingPatch, {merge: true});
        }

        return {
          success: true as const,
          id: resolvedBookId,
          status,
          stateKey,
          ...(hasExplicitOverride
            ? {reviewedAt: options?.reviewedAtOverride ?? null}
            : shouldRecordReview
              ? {reviewedAt: effectiveClientIso}
              : {}),
          ...(typeof options?.rating === 'number'
            ? {rating: options.rating}
            : {}),
          ...(typeof payload.startedAt === 'string' ||
          payload.startedAt === null
            ? {startedAt: payload.startedAt}
            : {}),
          ...(typeof payload.finishedAt === 'string' ||
          payload.finishedAt === null
            ? {finishedAt: payload.finishedAt}
            : {}),
          ...(payload.readMarker === 'manual' || payload.readMarker === 'bulk'
            ? {readMarker: payload.readMarker}
            : status !== 'finished'
              ? {readMarker: null}
              : {}),
          ...(payload.bookSnapshot ? {bookSnapshot: payload.bookSnapshot} : {}),
          applied: true,
        };
      });
    } catch (err: unknown) {
      if (err instanceof TRPCError) {
        throw err;
      }
      const errMsg = formatFirestoreAdminError(err);
      serverLogger.error(
        {err: errMsg},
        `[BookService.updateBookStatus] Error committing transactional status for book '${resolvedBookId}':`,
      );
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: `Failed to update reading status: ${errMsg}`,
      });
    }
  }

  const {stateKey, payload} = buildReadingStateUpsertPayload({
    userId,
    bookId: resolvedBookId,
    libraryId,
    isbn:
      typeof bookData?.isbn === 'string'
        ? bookData.isbn
        : isbnFromId || undefined,
    cleanIsbn:
      typeof bookData?.cleanIsbn === 'string'
        ? bookData.cleanIsbn
        : isbnFromId || undefined,
    status,
    rating: options?.rating,
    readMarker: options?.readMarker,
    ...(options?.startedAt !== undefined ? {startedAt: options.startedAt} : {}),
    ...(options?.finishedAt !== undefined
      ? {finishedAt: options.finishedAt}
      : {}),
    readStatusReviewedAt:
      hasExplicitOverride && options?.reviewedAtOverride !== null
        ? options.reviewedAtOverride
        : shouldRecordReview
          ? effectiveClientIso
          : undefined,
    clearReadStatusReviewedAt:
      hasExplicitOverride && options?.reviewedAtOverride === null,
    lastClientMutationId: options?.clientMutationId,
    lastClientUpdatedAt: effectiveClientIso,
    bookData,
  });

  try {
    const supersededExtKey =
      stateKey.startsWith('book:') && typeof payload.cleanIsbn === 'string'
        ? `ext:${payload.cleanIsbn}`
        : undefined;
    const canSyncCatalogReviewRating =
      typeof options?.rating === 'number' && isRealLibraryBook;
    const reviewRef = canSyncCatalogReviewRating
      ? db
          .collection('libraries')
          .doc(libraryId)
          .collection('books')
          .doc(resolvedBookId)
          .collection('reviews')
          .doc(userId)
      : undefined;

    const [extSnap, reviewSnap] = await Promise.all([
      supersededExtKey && supersededExtKey !== stateKey
        ? readingStatesCol.doc(supersededExtKey).get()
        : Promise.resolve(undefined),
      reviewRef ? reviewRef.get() : Promise.resolve(undefined),
    ]);

    const hasExtDelete = Boolean(extSnap?.exists && supersededExtKey);
    const hasReviewRatingSync = Boolean(
      reviewRef && reviewSnap?.exists && typeof options?.rating === 'number',
    );

    if (hasExtDelete || hasReviewRatingSync) {
      const batch = db.batch();
      batch.set(readingStatesCol.doc(stateKey), payload, {merge: true});
      if (hasExtDelete && supersededExtKey) {
        batch.delete(readingStatesCol.doc(supersededExtKey));
      }
      if (
        hasReviewRatingSync &&
        reviewRef &&
        typeof options?.rating === 'number'
      ) {
        const reviewRatingPatch = {
          rating: options.rating,
          updatedAt: FieldValue.serverTimestamp(),
        };
        validateFirestoreWritePayload(
          storedReviewDocSchema.omit({id: true}).partial(),
          reviewRatingPatch,
          {
            entity: 'StoredReviewDoc',
            documentPath: `reviews/${userId}`,
            operation: 'update',
          },
        );
        batch.set(reviewRef, reviewRatingPatch, {merge: true});
      }
      await batch.commit();
    } else {
      await readingStatesCol.doc(stateKey).set(payload, {merge: true});
    }
  } catch (err: unknown) {
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      `[BookService.updateBookStatus] Error updating status for book '${resolvedBookId}':`,
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to update reading status: ${errMsg}`,
    });
  }

  return {
    success: true,
    id: resolvedBookId,
    status,
    stateKey,
    ...(hasExplicitOverride
      ? {reviewedAt: options?.reviewedAtOverride ?? null}
      : shouldRecordReview
        ? {reviewedAt: effectiveClientIso}
        : {}),
    ...(typeof options?.rating === 'number' ? {rating: options.rating} : {}),
    ...(typeof payload.startedAt === 'string'
      ? {startedAt: payload.startedAt}
      : {}),
    ...(typeof payload.finishedAt === 'string' || payload.finishedAt === null
      ? {finishedAt: payload.finishedAt}
      : {}),
    ...(payload.readMarker === 'manual' || payload.readMarker === 'bulk'
      ? {readMarker: payload.readMarker}
      : status !== 'finished'
        ? {readMarker: null}
        : {}),
    ...(payload.bookSnapshot ? {bookSnapshot: payload.bookSnapshot} : {}),
    applied: true,
  };
}

/**
 * Records or reverts a caller's review timestamp in `/users/{userId}/readingStates/{stateKey}`
 * for the "Have You Read It?" swipe deck without changing its reading status.
 */
export async function recordReadSwipeReview(
  userId: string,
  libraryIdRaw: string,
  bookIdRaw: string,
  reviewedAtOverride?: string | null,
  options?: {
    bookSnapshot?: UserReadingStateBookSnapshot;
    clientMutationId?: string;
    clientUpdatedAt?: string;
  },
): Promise<{
  success: true;
  id: string;
  stateKey: string;
  reviewedAt: string | null;
  applied?: boolean;
  deduplicated?: boolean;
  conflictOutcome?: 'superseded';
}> {
  const libraryId = assertSafeDocId(libraryIdRaw, 'libraryId');
  const bookIdParam = assertSafeBookOrStateId(bookIdRaw, 'bookId');
  const {cleanBookId, isbnFromId} = parseBookOrStateIdentifier(bookIdParam);

  const db = getAdminDb();
  const serverNowMs = Date.now();
  const effectiveClientIso = clampClientMutationTimestamp(
    options?.clientUpdatedAt,
    serverNowMs,
  );
  const effectiveClientMs = Date.parse(effectiveClientIso);
  const hasCausalGuard = Boolean(
    options?.clientMutationId || options?.clientUpdatedAt,
  );
  const hasSnapshotHint =
    Boolean(options?.bookSnapshot) &&
    typeof options?.bookSnapshot?.title === 'string' &&
    options.bookSnapshot.title.trim().length > 0;

  const bookData: Record<string, unknown> | undefined = hasSnapshotHint
    ? {
        ...options?.bookSnapshot,
        ...(options?.bookSnapshot?.bookId
          ? {id: options.bookSnapshot.bookId}
          : {}),
      }
    : hasCausalGuard
      ? undefined
      : await fetchExistingBookDataForSnapshot(
          db,
          libraryId,
          bookIdParam,
          userId,
        );
  const resolvedBookId =
    typeof bookData?.id === 'string' &&
    safeIdSchema.safeParse(bookData.id).success
      ? bookData.id
      : cleanBookId;

  const resolvedReviewedAt =
    reviewedAtOverride === null
      ? null
      : typeof reviewedAtOverride === 'string' &&
          reviewedAtOverride.trim().length > 0
        ? reviewedAtOverride.trim()
        : effectiveClientIso;

  const readingStatesCol = getReadingStatesCollection(db, userId);
  if (!readingStatesCol) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Could not resolve user readingStates collection',
    });
  }

  const isRealLibraryBook =
    !libraryId.startsWith('virtual_') &&
    !bookIdParam.startsWith('ext:') &&
    safeIdSchema.safeParse(resolvedBookId).success;

  if (hasCausalGuard && typeof db.runTransaction === 'function') {
    const preStateKey = computeReadingStateKey({
      libraryId,
      cleanIsbn:
        typeof bookData?.cleanIsbn === 'string'
          ? bookData.cleanIsbn
          : isbnFromId || undefined,
      bookId: resolvedBookId,
    });
    const stateRef = readingStatesCol.doc(preStateKey);
    const bookRef = isRealLibraryBook
      ? db
          .collection('libraries')
          .doc(libraryId)
          .collection('books')
          .doc(resolvedBookId)
      : undefined;

    try {
      return await db.runTransaction(async tx => {
        const [bookSnap, stateSnap] = await Promise.all([
          bookRef ? tx.get(bookRef) : Promise.resolve(undefined),
          tx.get(stateRef),
        ]);

        if (isRealLibraryBook && !bookSnap?.exists) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'This book was removed from the library.',
          });
        }

        const existingState = stateSnap?.exists
          ? normalizeReadingStateDoc(
              stateSnap.id || preStateKey,
              stateSnap.data() || {},
              userId,
            )
          : undefined;

        if (
          existingState &&
          options?.clientMutationId &&
          existingState.lastClientMutationId === options.clientMutationId
        ) {
          return {
            success: true as const,
            id: resolvedBookId,
            stateKey: preStateKey,
            reviewedAt: existingState.readStatusReviewedAt ?? null,
            applied: true,
            deduplicated: true,
          };
        }

        const existingMs = existingState
          ? (parseOptionalTimestampMs(existingState.lastClientUpdatedAt) ??
            parseOptionalTimestampMs(existingState.updatedAt))
          : null;

        if (
          existingState &&
          existingMs !== null &&
          effectiveClientMs < existingMs
        ) {
          return {
            success: true as const,
            id: resolvedBookId,
            stateKey: preStateKey,
            reviewedAt: existingState.readStatusReviewedAt ?? null,
            applied: false,
            conflictOutcome: 'superseded' as const,
          };
        }

        const mergedBookData: Record<string, unknown> | undefined =
          bookSnap?.exists
            ? {
                ...(bookData || {}),
                ...(bookSnap.data() || {}),
                id: bookSnap.id,
              }
            : bookData;

        const {stateKey, payload} = buildReadingStateUpsertPayload({
          userId,
          bookId: resolvedBookId,
          libraryId,
          isbn:
            typeof mergedBookData?.isbn === 'string'
              ? mergedBookData.isbn
              : isbnFromId || undefined,
          cleanIsbn:
            typeof mergedBookData?.cleanIsbn === 'string'
              ? mergedBookData.cleanIsbn
              : isbnFromId || undefined,
          readStatusReviewedAt:
            resolvedReviewedAt !== null ? resolvedReviewedAt : undefined,
          clearReadStatusReviewedAt: resolvedReviewedAt === null,
          lastClientMutationId: options?.clientMutationId,
          lastClientUpdatedAt: effectiveClientIso,
          bookData: mergedBookData,
        });

        tx.set(readingStatesCol.doc(stateKey), payload, {merge: true});
        return {
          success: true as const,
          id: resolvedBookId,
          stateKey,
          reviewedAt: resolvedReviewedAt,
          applied: true,
        };
      });
    } catch (err: unknown) {
      if (err instanceof TRPCError) {
        throw err;
      }
      const errMsg = formatFirestoreAdminError(err);
      serverLogger.error(
        {err: errMsg},
        `[BookService.recordReadSwipeReview] Error committing transactional swipe review for book '${resolvedBookId}':`,
      );
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: `Failed to record review timestamp: ${errMsg}`,
      });
    }
  }

  const {stateKey, payload} = buildReadingStateUpsertPayload({
    userId,
    bookId: resolvedBookId,
    libraryId,
    isbn:
      typeof bookData?.isbn === 'string'
        ? bookData.isbn
        : isbnFromId || undefined,
    cleanIsbn:
      typeof bookData?.cleanIsbn === 'string'
        ? bookData.cleanIsbn
        : isbnFromId || undefined,
    readStatusReviewedAt:
      resolvedReviewedAt !== null ? resolvedReviewedAt : undefined,
    clearReadStatusReviewedAt: resolvedReviewedAt === null,
    lastClientMutationId: options?.clientMutationId,
    lastClientUpdatedAt: effectiveClientIso,
    bookData,
  });

  try {
    await readingStatesCol.doc(stateKey).set(payload, {merge: true});
  } catch (err: unknown) {
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      `[BookService.recordReadSwipeReview] Error recording review timestamp for book '${resolvedBookId}':`,
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to record review timestamp: ${errMsg}`,
    });
  }

  return {
    success: true,
    id: resolvedBookId,
    stateKey,
    reviewedAt: resolvedReviewedAt,
    applied: true,
  };
}

export interface BatchUpdatedReadingStateEntry {
  id: string;
  stateKey: string;
  status: 'unset' | 'want_to_read' | 'reading' | 'finished' | 'abandoned';
  readMarker: ReadMarker | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  reviewedAt?: string | null;
}

/**
 * AIP-234 batch update for a caller's personal reading states (`/users/{userId}/readingStates/{stateKey}`).
 * Accessible to any library `viewer` without touching shared `/books` catalog documents.
 */
export async function batchUpdateReadingStates(
  userId: string,
  input: BatchUpdateReadingStatesInput,
): Promise<{updatedCount: number; states: BatchUpdatedReadingStateEntry[]}> {
  const libraryId = assertSafeDocId(input.libraryId, 'libraryId');
  const db = getAdminDb();
  const readingStatesCol = getReadingStatesCollection(db, userId);
  if (!readingStatesCol) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Could not resolve user readingStates collection.',
    });
  }

  const booksCol = db
    .collection('libraries')
    .doc(libraryId)
    .collection('books');
  const missingSnapshotDocIds: string[] = [];
  for (const rawBookId of input.bookIds) {
    if (!rawBookId.startsWith('ext:')) {
      const {cleanBookId} = parseBookOrStateIdentifier(rawBookId);
      if (safeIdSchema.safeParse(cleanBookId).success) {
        missingSnapshotDocIds.push(cleanBookId);
      }
    }
  }

  const bookDataByDocId = new Map<string, Record<string, unknown>>();
  if (missingSnapshotDocIds.length > 0) {
    const uniqueIds = Array.from(new Set(missingSnapshotDocIds));
    const SNAPSHOT_CHUNK = 250;
    for (let i = 0; i < uniqueIds.length; i += SNAPSHOT_CHUNK) {
      const slice = uniqueIds.slice(i, i + SNAPSHOT_CHUNK);
      const refs = slice.map(id => booksCol.doc(id));
      const snaps = await db.getAll(...refs);
      for (const snap of snaps) {
        if (snap?.exists) {
          bookDataByDocId.set(snap.id, {id: snap.id, ...(snap.data() || {})});
        }
      }
    }
  }

  const reviewedAtIso = new Date().toISOString();
  const BATCH_LIMIT = 400;
  let batch = db.batch();
  let opCount = 0;
  const states: BatchUpdatedReadingStateEntry[] = [];

  try {
    for (const rawBookId of input.bookIds) {
      const bookIdParam = assertSafeBookOrStateId(rawBookId, 'bookId');
      const {cleanBookId, isbnFromId} = parseBookOrStateIdentifier(bookIdParam);
      const bookData = bookDataByDocId.get(cleanBookId);

      const resolvedBookId =
        typeof bookData?.id === 'string' &&
        safeIdSchema.safeParse(bookData.id).success
          ? bookData.id
          : cleanBookId;
      const shouldRecordReview = input.status === 'finished';
      const effectiveReadMarker: ReadMarker | undefined =
        input.readMarker ?? (input.status === 'finished' ? 'bulk' : undefined);

      const {stateKey, payload} = buildReadingStateUpsertPayload({
        userId,
        bookId: resolvedBookId,
        libraryId,
        isbn:
          typeof bookData?.isbn === 'string'
            ? bookData.isbn
            : isbnFromId || undefined,
        cleanIsbn:
          typeof bookData?.cleanIsbn === 'string'
            ? bookData.cleanIsbn
            : isbnFromId || undefined,
        status: input.status,
        readMarker: effectiveReadMarker,
        readStatusReviewedAt: shouldRecordReview ? reviewedAtIso : undefined,
        bookData,
      });

      batch.set(readingStatesCol.doc(stateKey), payload, {merge: true});
      opCount++;
      if (opCount >= BATCH_LIMIT) {
        await batch.commit();
        batch = db.batch();
        opCount = 0;
      }

      states.push({
        id: resolvedBookId,
        stateKey,
        status: input.status,
        readMarker:
          payload.readMarker === 'manual' || payload.readMarker === 'bulk'
            ? payload.readMarker
            : null,
        ...(typeof payload.startedAt === 'string'
          ? {startedAt: payload.startedAt}
          : {}),
        ...(typeof payload.finishedAt === 'string' ||
        payload.finishedAt === null
          ? {finishedAt: payload.finishedAt}
          : {}),
        ...(shouldRecordReview ? {reviewedAt: reviewedAtIso} : {}),
      });
    }

    if (opCount > 0) {
      await batch.commit();
    }
  } catch (err: unknown) {
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[BookService.batchUpdateReadingStates] Error batch-updating reading states:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to batch-update reading states: ${errMsg}`,
    });
  }

  return {
    updatedCount: states.length,
    states,
  };
}

/**
 * Atomically deletes a book, its heavy metadata sub-record, associated reviews,
 * stages a durable Firestore tombstone, and decrements the library bookCount
 * inside a Firestore transaction checking `bookSnap.exists` to prevent double-decrements.
 */
export async function deleteBook(
  userId: string,
  input: BookDeleteInput,
): Promise<{success: true; id?: string; libraryBookCountDelta: number}> {
  const libraryId = assertSafeDocId(input.libraryId, 'libraryId');
  const bookId = assertSafeDocId(input.bookId, 'bookId');

  const db = getAdminDb();
  const libraryRef = db.collection('libraries').doc(libraryId);
  const bookRef = libraryRef.collection('books').doc(bookId);
  const detailRef = libraryRef.collection('bookDetails').doc(bookId);
  const tombstoneRef = libraryRef.collection('tombstones').doc(bookId);

  const libDeleteUpdate = {
    bookCount: FieldValue.increment(-1),
    updatedAt: FieldValue.serverTimestamp(),
  };
  validateFirestoreWritePayload(
    storedLibraryDocSchema.partial(),
    libDeleteUpdate,
    {
      entity: 'StoredLibraryDoc',
      documentPath: `/libraries/${libraryId}`,
      operation: 'update',
    },
  );

  let existed: boolean;

  try {
    const txResult = await db.runTransaction(async tx => {
      const [bookSnap, reviewsSnap] = await Promise.all([
        tx.get(bookRef),
        tx.get(bookRef.collection('reviews')),
      ]);

      if (!bookSnap.exists) {
        return {
          existed: false,
          overflowRefs: [] as FirebaseFirestore.DocumentReference[],
          coverUrlsToDelete: [] as string[],
        };
      }

      const deletedRaw = (bookSnap.data() || {}) as Record<string, unknown>;
      const coverUrlsToDelete = [
        deletedRaw.coverUrl,
        deletedRaw.coverUrlRaw,
        deletedRaw.spineImageUrl,
      ].filter((u): u is string => typeof u === 'string' && u.length > 0);

      const reviewRefs: FirebaseFirestore.DocumentReference[] = [];
      reviewsSnap.forEach(docSnap => {
        reviewRefs.push(docSnap.ref);
      });
      const inTxReviewRefs = reviewRefs.slice(0, 350);
      const overflowRefs = reviewRefs.slice(350);

      tx.delete(bookRef);
      tx.delete(detailRef);
      const tombstonePayload = bookTombstoneConverter.toFirestoreWrite(
        libraryId,
        bookId,
        {
          deletedAtMs: Date.now(),
          deletedBy: userId || undefined,
        },
      );
      tx.set(tombstoneRef, tombstonePayload);
      for (const revRef of inTxReviewRefs) {
        tx.delete(revRef);
      }
      tx.update(libraryRef, libDeleteUpdate);

      return {existed: true, overflowRefs, coverUrlsToDelete};
    });

    existed = txResult.existed;
    const overflowReviewRefs = txResult.overflowRefs;

    if (overflowReviewRefs.length > 0) {
      const BATCH_LIMIT = 400;
      for (let i = 0; i < overflowReviewRefs.length; i += BATCH_LIMIT) {
        const cleanupBatch = db.batch();
        for (const revRef of overflowReviewRefs.slice(i, i + BATCH_LIMIT)) {
          cleanupBatch.delete(revRef);
        }
        await cleanupBatch.commit();
      }
    }

    if (existed) {
      libraryMetadataCache.adjustBookCount(libraryId, -1);
      libraryMetadataCache.recordDeletedBooks(libraryId, [bookId]);
      await deleteOwnedCoverBlobs(libraryId, txResult.coverUrlsToDelete);
      scheduleHeroRefresh({
        kind: 'removed',
        libraryId,
        bookIds: [bookId],
      });
    }
  } catch (err: unknown) {
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      `[BookService.deleteBook] Error deleting book '${bookId}':`,
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to delete book: ${errMsg}`,
    });
  }

  return {
    success: true,
    id: bookId,
    libraryBookCountDelta: existed ? -1 : 0,
  };
}
