import {TRPCError} from '@trpc/server';
import {getAdminDb} from '../firebaseAdmin';
import {FieldValue} from 'firebase-admin/firestore';
import {verifyLibraryAccess} from '../library';
import {storedReviewDocSchema} from '../../../schemas/book';
import {
  safeIdSchema,
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import type {
  BookReviewRecord,
  ReadingStatusValue,
  StoredReviewDoc,
} from '../../../types';
import {normalizeFirestoreTimestamp} from './bookPartitioner';
import {
  buildReadingStateUpsertPayload,
  clampClientMutationTimestamp,
  getReadingStatesCollection,
  normalizeReadingStateDoc,
  parseBookOrStateIdentifier,
} from './readingStateLedger';
import {fetchExistingBookDataForSnapshot} from './bookWriteService';

export interface StoredReviewWritePayload extends Omit<
  StoredReviewDoc,
  'id' | 'createdAt' | 'updatedAt'
> {
  createdAt: unknown;
  updatedAt: unknown;
}

const storedReviewWriteSchema = storedReviewDocSchema.omit({id: true});

function parseIsoMs(value: unknown): number | null {
  const normalized = normalizeFirestoreTimestamp(value);
  if (!normalized) {
    return null;
  }
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

export const reviewDocConverter = {
  toFirestoreWrite(input: {
    userId: string;
    userName: string;
    rating: number;
    text: string;
    lastClientMutationId?: string;
    lastClientUpdatedAt?: string;
  }): StoredReviewWritePayload {
    const payload: StoredReviewWritePayload = {
      userId: input.userId,
      userName: input.userName,
      rating: input.rating,
      text: input.text.trim(),
      ...(input.lastClientMutationId
        ? {lastClientMutationId: input.lastClientMutationId}
        : {}),
      ...(input.lastClientUpdatedAt
        ? {lastClientUpdatedAt: input.lastClientUpdatedAt}
        : {}),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    validateFirestoreWritePayload(storedReviewWriteSchema, payload, {
      entity: 'StoredReviewDoc',
      documentPath: `reviews/${input.userId}`,
      operation: 'upsert',
    });
    return payload;
  },

  fromFirestore(docId: string, raw: Record<string, unknown>): BookReviewRecord {
    const createdAt = normalizeFirestoreTimestamp(raw.createdAt);
    const updatedAt = normalizeFirestoreTimestamp(raw.updatedAt);
    const lastClientUpdatedAt = normalizeFirestoreTimestamp(
      raw.lastClientUpdatedAt,
    );
    const candidate: Record<string, unknown> = {
      ...raw,
      id: docId,
      userId: typeof raw.userId === 'string' ? raw.userId : docId,
      userName:
        typeof raw.userName === 'string' && raw.userName
          ? raw.userName
          : 'Anonymous',
      rating: typeof raw.rating === 'number' ? raw.rating : 0,
      text: typeof raw.text === 'string' ? raw.text : '',
    };
    if (createdAt !== undefined) {
      candidate.createdAt = createdAt;
    } else {
      delete candidate.createdAt;
    }
    if (updatedAt !== undefined) {
      candidate.updatedAt = updatedAt;
    } else {
      delete candidate.updatedAt;
    }
    if (
      typeof raw.lastClientMutationId === 'string' &&
      raw.lastClientMutationId.trim().length > 0
    ) {
      candidate.lastClientMutationId = raw.lastClientMutationId.trim();
    } else {
      delete candidate.lastClientMutationId;
    }
    if (lastClientUpdatedAt !== undefined) {
      candidate.lastClientUpdatedAt = lastClientUpdatedAt;
    } else {
      delete candidate.lastClientUpdatedAt;
    }
    for (const key of Object.keys(candidate)) {
      if (candidate[key] === undefined) {
        delete candidate[key];
      }
    }
    return validateFirestoreReadPayload(storedReviewDocSchema, candidate, {
      entity: 'StoredReviewDoc',
      documentPath: `reviews/${docId}`,
      operation: 'read',
    });
  },
};

/**
 * Lists reviews for a specific book.
 */
export async function listReviews(
  userId: string,
  userEmail: string | undefined,
  libraryId: string,
  bookIdRaw: string,
  options?: {skipAccessCheck?: boolean},
): Promise<{reviews: BookReviewRecord[]}> {
  if (!options?.skipAccessCheck) {
    await verifyLibraryAccess(userId, userEmail, libraryId, 'viewer');
  }

  const db = getAdminDb();
  const {cleanBookId, isbnFromId} = parseBookOrStateIdentifier(bookIdRaw);
  let targetBookId = cleanBookId;
  if (bookIdRaw.startsWith('ext:') && isbnFromId) {
    const resolved = await fetchExistingBookDataForSnapshot(
      db,
      libraryId,
      bookIdRaw,
      userId,
    );
    if (
      typeof resolved?.id === 'string' &&
      safeIdSchema.safeParse(resolved.id).success
    ) {
      targetBookId = resolved.id;
    }
  }

  const reviewsSnap = await db
    .collection('libraries')
    .doc(libraryId)
    .collection('books')
    .doc(targetBookId)
    .collection('reviews')
    .orderBy('createdAt', 'desc')
    .get();

  const reviews: BookReviewRecord[] = reviewsSnap.docs.map(doc =>
    reviewDocConverter.fromFirestore(doc.id, doc.data() || {}),
  );

  return {reviews};
}

export interface AddReviewResult {
  success: true;
  id: string;
  rating: number;
  reviewText: string;
  reviewedAt: string;
  userName: string;
  applied?: boolean;
  deduplicated?: boolean;
  conflictOutcome?: 'superseded_by_newer_review';
}

/**
 * Adds or updates the caller's review for a specific book using deterministic review ID (`userId`),
 * and syncs `rating` and `reviewText` into `/users/{userId}/readingStates/{stateKey}`.
 *
 * When causal offline replay metadata (`clientMutationId` or `clientUpdatedAt`) is supplied,
 * executes inside a Firestore transaction enforcing:
 * 1. Target book existence for real library shelves (`NOT_FOUND` on deleted books — zero orphan reviews).
 * 2. Idempotency by `lastClientMutationId`.
 * 3. Review-scoped LWW freshness (`lastClientUpdatedAt` vs `existingReview`), so status-only edits on
 *    another device never block offline written prose, while a genuinely newer server review is never
 *    silently overwritten unless `forceOverwrite: true` is explicitly passed.
 */
export async function addReview(
  userId: string,
  userEmail: string | undefined,
  userName: string | undefined,
  libraryId: string,
  bookIdRaw: string,
  input: {rating: number; text: string},
  options?: {
    skipAccessCheck?: boolean;
    status?: string;
    clientMutationId?: string;
    clientUpdatedAt?: string;
    forceOverwrite?: boolean;
  },
): Promise<AddReviewResult> {
  if (!options?.skipAccessCheck) {
    await verifyLibraryAccess(userId, userEmail, libraryId, 'viewer');
  }

  const db = getAdminDb();
  const {cleanBookId, isbnFromId} = parseBookOrStateIdentifier(bookIdRaw);
  const resolvedUserName = userName || userEmail || 'Anonymous';
  const serverNowMs = Date.now();
  const effectiveClientIso = clampClientMutationTimestamp(
    options?.clientUpdatedAt,
    serverNowMs,
  );
  const effectiveClientMs = Date.parse(effectiveClientIso);
  const hasCausalGuard = Boolean(
    options?.clientMutationId || options?.clientUpdatedAt,
  );
  const isRealLibraryBook =
    !libraryId.startsWith('virtual_') && !bookIdRaw.startsWith('ext:');

  if (hasCausalGuard && typeof db.runTransaction === 'function') {
    const bookRef = db
      .collection('libraries')
      .doc(libraryId)
      .collection('books')
      .doc(cleanBookId);
    const reviewRef = bookRef.collection('reviews').doc(userId);
    const readingStatesCol = getReadingStatesCollection(db, userId);

    const {stateKey} = buildReadingStateUpsertPayload({
      userId,
      bookId: cleanBookId,
      libraryId,
      isbn: isbnFromId || undefined,
      cleanIsbn: isbnFromId || undefined,
    });
    const readingStateRef = readingStatesCol?.doc(stateKey);

    return await db.runTransaction(async tx => {
      const [bookSnap, reviewSnap, readingStateSnap] = await Promise.all([
        isRealLibraryBook ? tx.get(bookRef) : Promise.resolve(undefined),
        tx.get(reviewRef),
        readingStateRef ? tx.get(readingStateRef) : Promise.resolve(undefined),
      ]);

      if (isRealLibraryBook && !bookSnap?.exists) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'This book was removed from the library.',
        });
      }

      const existingReview = reviewSnap?.exists
        ? reviewDocConverter.fromFirestore(
            reviewSnap.id || userId,
            reviewSnap.data() || {},
          )
        : undefined;

      if (
        existingReview &&
        options?.clientMutationId &&
        existingReview.lastClientMutationId === options.clientMutationId
      ) {
        return {
          success: true as const,
          id: existingReview.id,
          rating: existingReview.rating,
          reviewText: existingReview.text,
          reviewedAt:
            existingReview.lastClientUpdatedAt ||
            existingReview.updatedAt ||
            existingReview.createdAt ||
            effectiveClientIso,
          userName: existingReview.userName,
          applied: true,
          deduplicated: true,
        };
      }

      const existingReviewMs = existingReview
        ? (parseIsoMs(existingReview.lastClientUpdatedAt) ??
          parseIsoMs(existingReview.updatedAt) ??
          parseIsoMs(existingReview.createdAt))
        : null;

      if (
        existingReview &&
        !options?.forceOverwrite &&
        existingReviewMs !== null &&
        effectiveClientMs < existingReviewMs
      ) {
        return {
          success: true as const,
          id: existingReview.id,
          rating: existingReview.rating,
          reviewText: existingReview.text,
          reviewedAt:
            existingReview.lastClientUpdatedAt ||
            existingReview.updatedAt ||
            existingReview.createdAt ||
            effectiveClientIso,
          userName: existingReview.userName,
          applied: false,
          conflictOutcome: 'superseded_by_newer_review' as const,
        };
      }

      const bookData = bookSnap?.exists
        ? ({id: bookSnap.id, ...(bookSnap.data() || {})} as Record<
            string,
            unknown
          >)
        : undefined;

      const reviewDoc = reviewDocConverter.toFirestoreWrite({
        userId,
        userName: resolvedUserName,
        rating: input.rating,
        text: input.text,
        ...(options?.clientMutationId
          ? {lastClientMutationId: options.clientMutationId}
          : {}),
        lastClientUpdatedAt: effectiveClientIso,
      });
      tx.set(reviewRef, reviewDoc, {merge: true});

      if (readingStateRef) {
        const existingState = readingStateSnap?.exists
          ? normalizeReadingStateDoc(
              readingStateSnap.id || stateKey,
              readingStateSnap.data() || {},
              userId,
            )
          : undefined;
        const {payload} = buildReadingStateUpsertPayload({
          userId,
          bookId: cleanBookId,
          libraryId,
          isbn:
            typeof bookData?.isbn === 'string'
              ? bookData.isbn
              : isbnFromId || undefined,
          cleanIsbn:
            typeof bookData?.cleanIsbn === 'string'
              ? bookData.cleanIsbn
              : isbnFromId || undefined,
          status:
            (options?.status as ReadingStatusValue | undefined) ??
            existingState?.status,
          rating: input.rating,
          reviewText: input.text.trim(),
          reviewedAt: effectiveClientIso,
          bookData,
        });
        tx.set(readingStateRef, payload, {merge: true});
      }

      return {
        success: true as const,
        id: reviewRef.id || userId,
        rating: input.rating,
        reviewText: input.text.trim(),
        reviewedAt: effectiveClientIso,
        userName: resolvedUserName,
        applied: true,
      };
    });
  }

  const bookData = await fetchExistingBookDataForSnapshot(
    db,
    libraryId,
    bookIdRaw,
    userId,
  );
  const resolvedBookId =
    typeof bookData?.id === 'string' &&
    safeIdSchema.safeParse(bookData.id).success
      ? bookData.id
      : cleanBookId;

  const bookRef = db
    .collection('libraries')
    .doc(libraryId)
    .collection('books')
    .doc(resolvedBookId);

  const reviewsCol = bookRef.collection('reviews');
  const reviewRef = reviewsCol.doc(userId) || reviewsCol.doc();

  const reviewDoc = reviewDocConverter.toFirestoreWrite({
    userId,
    userName: resolvedUserName,
    rating: input.rating,
    text: input.text,
    ...(options?.clientMutationId
      ? {lastClientMutationId: options.clientMutationId}
      : {}),
    lastClientUpdatedAt: effectiveClientIso,
  });

  const batch = db.batch();
  batch.set(reviewRef, reviewDoc, {merge: true});

  const readingStatesCol = getReadingStatesCollection(db, userId);
  if (readingStatesCol) {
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
      status: options?.status as ReadingStatusValue | undefined,
      rating: input.rating,
      reviewText: input.text.trim(),
      reviewedAt: effectiveClientIso,
      bookData,
    });
    batch.set(readingStatesCol.doc(stateKey), payload, {merge: true});
  }

  await batch.commit();

  return {
    success: true,
    id: reviewRef.id || userId,
    rating: input.rating,
    reviewText: input.text.trim(),
    reviewedAt: effectiveClientIso,
    userName: resolvedUserName,
    applied: true,
  };
}
