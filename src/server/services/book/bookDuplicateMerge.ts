import {TRPCError} from '@trpc/server';
import {FieldValue} from 'firebase-admin/firestore';
import {
  storedReviewDocSchema,
  type BookMergeDuplicatesInput,
} from '../../../schemas/book';
import {
  isFirestoreFieldValueSentinel,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {storedLibraryDocSchema} from '../../../schemas/libraryApi';
import type {StoredBookDoc, UserReadingState} from '../../../types';
import {formatFirestoreAdminError, getAdminDb} from '../firebaseAdmin';
import {deleteOwnedCoverBlobs} from '../library/coverStorageCleanup';
import {scheduleLibraryHeroEvolution} from '../library/libraryHeroCurator';
import {LibraryMetadataCache} from '../library/libraryMetadataCache';
import {
  BookPartitioner,
  bookDetailsDocConverter,
  bookDocConverter,
} from './bookPartitioner';
import {reviewDocConverter} from './bookReviewService';
import {bookTombstoneConverter} from './bookTombstoneLedger';
import {assertSafeDocId} from './bookWriteIds';
import {
  buildReadingStateUpsertPayload,
  computeReadingStateKey,
  getReadingStatesCollection,
  normalizeReadingStateDoc,
} from './readingStateLedger';

interface MemberReadingStateRecord {
  key: string;
  state: Partial<UserReadingState>;
}

/**
 * Atomically merges a duplicate book group into a single survivor book:
 * 1. Runs survivor + duplicate existence verification, review migration, duplicate deletion,
 *    tombstone staging, and `bookCount` decrement inside a Firestore transaction.
 * 2. Reconciles readingStates for ALL collaborators (via `collectionGroup('readingStates')`)
 *    as well as the calling user's `book:` and `ext:` keys onto `book:<libraryId>:<survivorBookId>`.
 */
export async function mergeDuplicates(
  userId: string,
  input: BookMergeDuplicatesInput,
): Promise<{
  success: true;
  survivorBookId: string;
  deletedCount: number;
}> {
  const libraryId = assertSafeDocId(input.libraryId, 'libraryId');
  const survivorBookId = assertSafeDocId(
    input.survivorBookId,
    'survivorBookId',
  );
  const {duplicateBookIds, mergedFields} = input;
  const cleanDupIds = Array.from(
    new Set(
      duplicateBookIds
        .filter(id => id && id !== survivorBookId)
        .map(id => assertSafeDocId(id, 'duplicateBookId')),
    ),
  );
  if (cleanDupIds.length === 0) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message:
        'At least one duplicateBookId distinct from survivorBookId is required.',
    });
  }

  const db = getAdminDb();
  const libraryRef = db.collection('libraries').doc(libraryId);
  const booksCol = libraryRef.collection('books');
  const detailsCol = libraryRef.collection('bookDetails');
  const survivorBookRef = booksCol.doc(survivorBookId);
  const survivorDetailRef = detailsCol.doc(survivorBookId);

  let deletedCount: number;

  try {
    const txOutcome = await db.runTransaction(async tx => {
      // Phase 1: ALL transactional reads before any writes
      const allBookIds = [survivorBookId, ...cleanDupIds];
      const bookSnaps = await Promise.all(
        allBookIds.map(id => tx.get(booksCol.doc(id))),
      );
      const dupReviewSnaps = await Promise.all(
        cleanDupIds.map(dupId =>
          tx.get(booksCol.doc(dupId).collection('reviews')),
        ),
      );

      const survivorSnap = bookSnaps[0];
      if (!survivorSnap.exists) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: `Survivor book '${survivorBookId}' not found in library '${libraryId}'`,
        });
      }

      const survivorData = bookDocConverter.fromFirestore(
        survivorBookId,
        survivorSnap.data() || {},
        `/libraries/${libraryId}/books/${survivorBookId}`,
      );

      const {coreUpdates, heavyUpdates} =
        BookPartitioner.partitionUpdatePayload(
          {...mergedFields},
          FieldValue.serverTimestamp(),
          {existingBook: survivorData},
        );

      const cleanCoreUpdates = Object.fromEntries(
        Object.entries(coreUpdates).filter(([, v]) => v !== undefined),
      );

      const snapshotCore: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(cleanCoreUpdates)) {
        if (k.includes('.') || isFirestoreFieldValueSentinel(v)) {
          continue;
        }
        snapshotCore[k] = v;
      }

      const existingDupEntries: Array<{
        dupId: string;
        cleanIsbn?: string;
        coverUrls: string[];
        reviewDocs: Array<{
          id: string;
          data: () => Record<string, unknown> | undefined;
          ref: FirebaseFirestore.DocumentReference;
        }>;
      }> = [];

      for (let i = 0; i < cleanDupIds.length; i++) {
        const dupSnap = bookSnaps[i + 1];
        if (!dupSnap.exists) {
          continue;
        }
        const dupRaw = (dupSnap.data() || {}) as Record<string, unknown>;
        const reviewDocs: Array<{
          id: string;
          data: () => Record<string, unknown> | undefined;
          ref: FirebaseFirestore.DocumentReference;
        }> = [];
        dupReviewSnaps[i]?.forEach(docSnap => {
          reviewDocs.push(docSnap);
        });
        const dupCoverUrls = [
          dupRaw.coverUrl,
          dupRaw.coverUrlRaw,
          dupRaw.spineImageUrl,
        ].filter((u): u is string => typeof u === 'string' && u.length > 0);
        existingDupEntries.push({
          dupId: cleanDupIds[i],
          cleanIsbn:
            typeof dupRaw.cleanIsbn === 'string' && dupRaw.cleanIsbn
              ? dupRaw.cleanIsbn
              : undefined,
          coverUrls: dupCoverUrls,
          reviewDocs,
        });
      }

      // Phase 2: ALL transactional writes (dot-notation `update` preserves sibling maps!)
      tx.update(survivorBookRef, cleanCoreUpdates);

      if (Object.keys(heavyUpdates).length > 0) {
        const cleanHeavy = Object.fromEntries(
          Object.entries(heavyUpdates).filter(([, v]) => v !== undefined),
        );
        tx.set(
          survivorDetailRef,
          bookDetailsDocConverter.toFirestoreWrite(
            survivorBookId,
            {
              ...cleanHeavy,
              updatedAt: FieldValue.serverTimestamp(),
            },
            'update',
            `/libraries/${libraryId}/bookDetails/${survivorBookId}`,
          ),
          {merge: true},
        );
      }

      const overflowReviews: Array<{
        targetRef: FirebaseFirestore.DocumentReference;
        sourceRef: FirebaseFirestore.DocumentReference;
        payload: Record<string, unknown>;
      }> = [];
      let txReviewOps = 0;
      // Dynamically reserve room for survivor updates (3 ops) + per-duplicate deletes & tombstones (3 ops each)
      // so the transaction always stays safely below Firestore's 500-write ceiling.
      const maxInTxReviewMigrations = Math.max(
        0,
        Math.floor((490 - 3 - existingDupEntries.length * 3) / 2),
      );

      for (const entry of existingDupEntries) {
        for (const reviewDoc of entry.reviewDocs) {
          const targetReviewRef = survivorBookRef
            .collection('reviews')
            .doc(reviewDoc.id);
          const validatedReview = reviewDocConverter.fromFirestore(
            reviewDoc.id,
            reviewDoc.data() || {},
          );
          validateFirestoreWritePayload(
            storedReviewDocSchema,
            validatedReview,
            {
              entity: 'StoredReviewDoc',
              documentPath: `/libraries/${libraryId}/books/${survivorBookId}/reviews/${reviewDoc.id}`,
              operation: 'upsert',
            },
          );
          if (txReviewOps < maxInTxReviewMigrations) {
            tx.set(targetReviewRef, validatedReview, {merge: true});
            tx.delete(reviewDoc.ref);
            txReviewOps++;
          } else {
            overflowReviews.push({
              targetRef: targetReviewRef,
              sourceRef: reviewDoc.ref,
              payload: validatedReview,
            });
          }
        }

        tx.delete(booksCol.doc(entry.dupId));
        tx.delete(detailsCol.doc(entry.dupId));
        const tombstonePayload = bookTombstoneConverter.toFirestoreWrite(
          libraryId,
          entry.dupId,
          {
            deletedAtMs: Date.now(),
            deletedBy: userId || undefined,
          },
        );
        tx.set(
          libraryRef.collection('tombstones').doc(entry.dupId),
          tombstonePayload,
        );
      }

      const txDeletedCount = existingDupEntries.length;
      const libMergeUpdate: Record<string, unknown> = {
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (txDeletedCount > 0) {
        libMergeUpdate.bookCount = FieldValue.increment(-txDeletedCount);
      }
      validateFirestoreWritePayload(
        storedLibraryDocSchema.partial(),
        libMergeUpdate,
        {
          entity: 'StoredLibraryDoc',
          documentPath: `/libraries/${libraryId}`,
          operation: 'update',
        },
      );
      tx.update(libraryRef, libMergeUpdate);

      return {
        survivorData,
        snapshotCore,
        deletedDupIds: existingDupEntries.map(e => e.dupId),
        deletedDupCoverUrls: existingDupEntries.flatMap(e => e.coverUrls),
        dupCleanIsbns: existingDupEntries
          .map(e => e.cleanIsbn)
          .filter((isbn): isbn is string => Boolean(isbn)),
        overflowReviews,
      };
    });

    const {
      survivorData: survivorDataForStates,
      snapshotCore: cleanCoreForSnapshot,
      deletedDupIds,
      deletedDupCoverUrls,
      dupCleanIsbns,
      overflowReviews: overflowReviewMigrations,
    } = txOutcome;
    deletedCount = deletedDupIds.length;

    if (overflowReviewMigrations.length > 0) {
      const BATCH_LIMIT = 200;
      for (let i = 0; i < overflowReviewMigrations.length; i += BATCH_LIMIT) {
        const revBatch = db.batch();
        for (const item of overflowReviewMigrations.slice(i, i + BATCH_LIMIT)) {
          revBatch.set(item.targetRef, item.payload, {merge: true});
          revBatch.delete(item.sourceRef);
        }
        await revBatch.commit();
      }
    }

    // Reconcile readingStates for ALL collaborators via `collectionGroup('readingStates')`
    // plus the caller's own `book:` / `ext:` candidate keys.
    if (survivorDataForStates) {
      await reconcileCollaboratorReadingStates({
        db,
        callerUserId: userId,
        libraryId,
        survivorBookId,
        survivorData: survivorDataForStates,
        cleanCoreForSnapshot,
        duplicateBookIds: cleanDupIds,
        dupCleanIsbns,
      });
    }

    if (deletedDupIds.length > 0) {
      const survivorKeptUrls = new Set<string>(
        [
          mergedFields.coverUrl,
          mergedFields.coverUrlRaw,
          mergedFields.spineImageUrl,
          survivorDataForStates?.coverUrl,
          survivorDataForStates?.coverUrlRaw,
          survivorDataForStates?.spineImageUrl,
        ].filter((u): u is string => typeof u === 'string' && u.length > 0),
      );
      LibraryMetadataCache.adjustBookCount(libraryId, -deletedDupIds.length);
      LibraryMetadataCache.recordDeletedBooks(libraryId, deletedDupIds);
      await deleteOwnedCoverBlobs(libraryId, deletedDupCoverUrls, {
        excludeUrls: survivorKeptUrls,
      });
      scheduleLibraryHeroEvolution({
        kind: 'removed',
        libraryId,
        bookIds: deletedDupIds,
      });
    } else {
      LibraryMetadataCache.invalidate(libraryId);
    }
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    console.error('[BookService.mergeDuplicates] Error merging books:', errMsg);
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to merge duplicate books: ${errMsg}`,
    });
  }

  return {
    success: true,
    survivorBookId,
    deletedCount,
  };
}

async function reconcileCollaboratorReadingStates(params: {
  db: FirebaseFirestore.Firestore;
  callerUserId: string;
  libraryId: string;
  survivorBookId: string;
  survivorData: StoredBookDoc;
  cleanCoreForSnapshot: Record<string, unknown>;
  duplicateBookIds: string[];
  dupCleanIsbns: string[];
}): Promise<void> {
  const {
    db,
    callerUserId,
    libraryId,
    survivorBookId,
    survivorData,
    cleanCoreForSnapshot,
    duplicateBookIds,
    dupCleanIsbns,
  } = params;

  const statesByUserId = new Map<
    string,
    Map<string, Partial<UserReadingState>>
  >();
  const recordState = (
    memberUid: string,
    key: string,
    state: Partial<UserReadingState>,
  ) => {
    let userMap = statesByUserId.get(memberUid);
    if (!userMap) {
      userMap = new Map();
      statesByUserId.set(memberUid, userMap);
    }
    userMap.set(key, state);
  };

  // 1. Discover ALL collaborators' readingStates referencing any duplicate book in this library
  const IN_CHUNK_SIZE = 30;
  for (let i = 0; i < duplicateBookIds.length; i += IN_CHUNK_SIZE) {
    const dupChunk = duplicateBookIds.slice(i, i + IN_CHUNK_SIZE);
    if (dupChunk.length === 0) {
      continue;
    }
    const groupSnap = await db
      .collectionGroup('readingStates')
      .where('libraryId', '==', libraryId)
      .where('bookId', 'in', dupChunk)
      .get();

    groupSnap.forEach(docSnap => {
      const raw = (docSnap.data() || {}) as Record<string, unknown>;
      const parentUserId =
        docSnap.ref.parent.parent?.id ||
        (typeof raw.userId === 'string' ? raw.userId : '');
      if (!parentUserId) {
        return;
      }
      const parsed = normalizeReadingStateDoc(docSnap.id, raw, parentUserId);
      recordState(parentUserId, docSnap.id, parsed);
    });
  }

  // 2. Also include the caller and any discovered collaborator's survivor & ext:ISBN state keys
  const memberUids = new Set<string>(statesByUserId.keys());
  if (callerUserId) {
    memberUids.add(callerUserId);
  }

  const candidateKeys = new Set<string>([
    computeReadingStateKey({
      libraryId,
      isbn: survivorData.isbn,
      cleanIsbn: survivorData.cleanIsbn,
      bookId: survivorBookId,
    }),
  ]);
  if (survivorData.cleanIsbn) {
    candidateKeys.add(`ext:${survivorData.cleanIsbn}`);
  }
  for (const dupId of duplicateBookIds) {
    candidateKeys.add(`book:${libraryId}:${dupId}`);
  }
  for (const dupIsbn of dupCleanIsbns) {
    candidateKeys.add(`ext:${dupIsbn}`);
  }

  await Promise.all(
    Array.from(memberUids).map(async memberUid => {
      const col = getReadingStatesCollection(db, memberUid);
      if (!col) {
        return;
      }
      const refs = Array.from(candidateKeys).map(key => col.doc(key));
      if (refs.length === 0) {
        return;
      }
      const snaps = await db.getAll(...refs);
      for (const snap of snaps) {
        if (!snap?.exists) {
          continue;
        }
        const parsed = normalizeReadingStateDoc(
          snap.id,
          snap.data() || {},
          memberUid,
        );
        recordState(memberUid, snap.id, parsed);
      }
    }),
  );

  // 3. Batch-write consolidated survivor readingStates and delete superseded duplicate keys
  const BATCH_LIMIT = 400;
  let batch = db.batch();
  let batchOps = 0;

  for (const [memberUid, stateMap] of statesByUserId.entries()) {
    const foundStates: MemberReadingStateRecord[] = Array.from(
      stateMap.entries(),
    ).map(([key, state]) => ({key, state}));
    if (foundStates.length === 0) {
      continue;
    }

    const col = getReadingStatesCollection(db, memberUid);
    if (!col) {
      continue;
    }

    const primaryState =
      foundStates.find(s => s.state.status && s.state.status !== 'unset')
        ?.state || foundStates[0].state;
    const ratedState =
      foundStates.find(s => typeof s.state.rating === 'number')?.state ||
      primaryState;

    const mergedSurvivorSnapshotSource: Record<string, unknown> = {
      ...(primaryState.bookSnapshot || {}),
      ...Object.fromEntries(Object.entries(survivorData)),
      ...cleanCoreForSnapshot,
    };

    const {stateKey: targetStateKey, payload: statePayload} =
      buildReadingStateUpsertPayload({
        userId: memberUid,
        bookId: survivorBookId,
        libraryId,
        isbn:
          typeof mergedSurvivorSnapshotSource.isbn === 'string'
            ? mergedSurvivorSnapshotSource.isbn
            : undefined,
        cleanIsbn:
          typeof mergedSurvivorSnapshotSource.cleanIsbn === 'string'
            ? mergedSurvivorSnapshotSource.cleanIsbn
            : undefined,
        status: primaryState.status,
        rating: ratedState.rating,
        reviewText: ratedState.reviewText,
        reviewedAt: ratedState.reviewedAt,
        readStatusReviewedAt: primaryState.readStatusReviewedAt,
        bookData:
          typeof mergedSurvivorSnapshotSource.title === 'string'
            ? mergedSurvivorSnapshotSource
            : undefined,
      });

    batch.set(col.doc(targetStateKey), statePayload, {merge: true});
    batchOps++;

    for (const {key} of foundStates) {
      if (key !== targetStateKey) {
        batch.delete(col.doc(key));
        batchOps++;
      }
    }

    if (batchOps >= BATCH_LIMIT) {
      await batch.commit();
      batch = db.batch();
      batchOps = 0;
    }
  }

  if (batchOps > 0) {
    await batch.commit();
  }
}
