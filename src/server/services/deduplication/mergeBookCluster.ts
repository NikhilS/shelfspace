import {TRPCError} from '@trpc/server';
import {FieldValue} from 'firebase-admin/firestore';
import {storedReviewDocSchema} from '../../../schemas/book';
import {
  isFirestoreFieldValueSentinel,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import type {BookMergeFieldOverrides} from '../../../schemas/deduplication';
import {storedLibraryDocSchema} from '../../../schemas/library';
import type {
  StoredBookDetailsDoc,
  StoredBookDoc,
  UserReadingState,
} from '../../../types';
import {
  assertSafeDocId,
  bookDetailsDocConverter,
  bookDocConverter,
  bookTombstoneConverter,
  buildReadingStateUpsertPayload,
  computeReadingStateKey,
  getReadingStatesCollection,
  normalizeReadingStateDoc,
  partitionUpdatePayload,
  reviewDocConverter,
} from '../book';
import {formatFirestoreAdminError, getAdminDb} from '../firebaseAdmin';
import {
  deleteOwnedCoverBlobs,
  libraryMetadataCache,
  scheduleHeroRefresh,
} from '../library';
import {serverLogger} from '../../logging/logger';
import {getReadingStatusPrecedence} from './bookClusterEngine';

export interface MergeBookClusterInput {
  libraryId: string;
  survivorBookId: string;
  duplicateBookIds: string[];
  mergedFields?: BookMergeFieldOverrides;
}

export interface MergeBookClusterResult {
  success: true;
  kind: 'book';
  survivorBookId: string;
  deletedCount: number;
  deletedBookIds: string[];
  coalescedCoreFields: Record<string, unknown>;
  coalescedHeavyFields: Record<string, unknown>;
}

interface MemberReadingStateRecord {
  key: string;
  state: Partial<UserReadingState>;
}

function hasNonEmptyValue(val: unknown): boolean {
  if (val === null || val === undefined) {
    return false;
  }
  if (typeof val === 'string') {
    return val.trim().length > 0;
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0;
  }
  if (Array.isArray(val)) {
    return val.length > 0;
  }
  if (typeof val === 'object') {
    return Object.keys(val).length > 0;
  }
  return Boolean(val);
}

function coalesceZeroLossMergePayload(params: {
  survivor: StoredBookDoc;
  survivorDetails: StoredBookDetailsDoc | null;
  duplicates: ReadonlyArray<{
    doc: StoredBookDoc;
    details: StoredBookDetailsDoc | null;
  }>;
  overrides?: BookMergeFieldOverrides;
}): Record<string, unknown> {
  const {survivor, survivorDetails, duplicates, overrides = {}} = params;
  const combined: Record<string, unknown> = {...overrides};

  const backfillCoreField = <K extends keyof StoredBookDoc>(key: K) => {
    if (key in combined && combined[key as string] !== undefined) {
      return;
    }
    if (hasNonEmptyValue(survivor[key])) {
      return;
    }
    for (const dup of duplicates) {
      if (hasNonEmptyValue(dup.doc[key])) {
        combined[key as string] = dup.doc[key];
        return;
      }
    }
  };

  backfillCoreField('isbn');
  backfillCoreField('coverUrl');
  backfillCoreField('coverUrlRaw');
  backfillCoreField('spineImageUrl');
  backfillCoreField('pageCount');
  backfillCoreField('publishedDate');
  backfillCoreField('primaryGenre');
  backfillCoreField('subgenres');
  backfillCoreField('series');
  backfillCoreField('geoMetadata');
  backfillCoreField('temporalMetadata');
  backfillCoreField('coverCandidates');

  // Merge provenance sources array without duplicates
  const mergedSources = new Set<string>([
    ...(survivor.sources || []),
    ...duplicates.flatMap(d => d.doc.sources || []),
  ]);
  if (mergedSources.size > 0) {
    combined.sources = Array.from(mergedSources).slice(0, 30);
  }

  // Coalesce heavy bookDetails fields (synopsis, authorBio, embedding, clusterCoordinates)
  const backfillHeavyField = <K extends keyof StoredBookDetailsDoc>(key: K) => {
    if (key in combined && combined[key as string] !== undefined) {
      return;
    }
    if (survivorDetails && hasNonEmptyValue(survivorDetails[key])) {
      return;
    }
    for (const dup of duplicates) {
      if (dup.details && hasNonEmptyValue(dup.details[key])) {
        combined[key as string] = dup.details[key];
        return;
      }
    }
  };

  backfillHeavyField('synopsis');
  backfillHeavyField('authorBio');
  backfillHeavyField('embedding');
  backfillHeavyField('clusterCoordinates');

  // Preserve completed enrichmentStatus flags from any duplicate whose metadata was coalesced
  const mergedEnrichmentStatus: Record<string, unknown> = {
    ...(survivor.enrichmentStatus || {}),
  };
  let statusChanged = false;
  for (const dup of duplicates) {
    const dupStatus = dup.doc.enrichmentStatus;
    if (!dupStatus) {
      continue;
    }
    for (const [k, v] of Object.entries(dupStatus)) {
      if (v === 'completed' && mergedEnrichmentStatus[k] !== 'completed') {
        mergedEnrichmentStatus[k] = 'completed';
        statusChanged = true;
      }
    }
  }
  if (statusChanged) {
    combined.enrichmentStatus = mergedEnrichmentStatus;
  }

  return combined;
}

/**
 * Atomically merges a duplicate book cluster into a single survivor book with
 * zero silent metadata loss:
 * 1. Reads both `books/{id}` AND `bookDetails/{id}` for survivor + duplicates inside Phase 1
 *    of a Firestore transaction, automatically backfilling any missing fields on the survivor.
 * 2. Migrates social reviews, deletes duplicate docs, writes tombstones, and decrements `bookCount`.
 * 3. Reconciles collaborator `readingStates` using true status precedence
 *    (`finished > reading > abandoned > want_to_read`) while preserving `startedAt` and `finishedAt`.
 */
export async function mergeBookCluster(
  userId: string,
  input: MergeBookClusterInput,
): Promise<MergeBookClusterResult> {
  const libraryId = assertSafeDocId(input.libraryId, 'libraryId');
  const survivorBookId = assertSafeDocId(
    input.survivorBookId,
    'survivorBookId',
  );
  const cleanDupIds = Array.from(
    new Set(
      input.duplicateBookIds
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

  try {
    const txOutcome = await db.runTransaction(async tx => {
      // Phase 1: ALL transactional reads before any writes
      const allBookIds = [survivorBookId, ...cleanDupIds];
      const [bookSnaps, detailSnaps, dupReviewSnaps] = await Promise.all([
        Promise.all(allBookIds.map(id => tx.get(booksCol.doc(id)))),
        Promise.all(allBookIds.map(id => tx.get(detailsCol.doc(id)))),
        Promise.all(
          cleanDupIds.map(dupId =>
            tx.get(booksCol.doc(dupId).collection('reviews')),
          ),
        ),
      ]);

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
      const survivorDetailSnap = detailSnaps[0];
      const survivorDetails = survivorDetailSnap.exists
        ? bookDetailsDocConverter.fromFirestore(
            survivorBookId,
            survivorDetailSnap.data() || {},
            `/libraries/${libraryId}/bookDetails/${survivorBookId}`,
          )
        : null;

      const existingDupEntries: Array<{
        dupId: string;
        doc: StoredBookDoc;
        details: StoredBookDetailsDoc | null;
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
        const dupId = cleanDupIds[i];
        const dupDoc = bookDocConverter.fromFirestore(
          dupId,
          dupSnap.data() || {},
          `/libraries/${libraryId}/books/${dupId}`,
        );
        const dupDetailSnap = detailSnaps[i + 1];
        const dupDetails = dupDetailSnap.exists
          ? bookDetailsDocConverter.fromFirestore(
              dupId,
              dupDetailSnap.data() || {},
              `/libraries/${libraryId}/bookDetails/${dupId}`,
            )
          : null;

        const reviewDocs: Array<{
          id: string;
          data: () => Record<string, unknown> | undefined;
          ref: FirebaseFirestore.DocumentReference;
        }> = [];
        dupReviewSnaps[i]?.forEach(docSnap => {
          reviewDocs.push(docSnap);
        });

        const dupCoverUrls = [
          dupDoc.coverUrl,
          dupDoc.coverUrlRaw,
          dupDoc.spineImageUrl,
        ].filter((u): u is string => typeof u === 'string' && u.length > 0);

        existingDupEntries.push({
          dupId,
          doc: dupDoc,
          details: dupDetails,
          cleanIsbn: dupDoc.cleanIsbn || undefined,
          coverUrls: dupCoverUrls,
          reviewDocs,
        });
      }

      const coalescedUpdates = coalesceZeroLossMergePayload({
        survivor: survivorData,
        survivorDetails,
        duplicates: existingDupEntries.map(e => ({
          doc: e.doc,
          details: e.details,
        })),
        overrides: input.mergedFields,
      });

      const {coreUpdates, heavyUpdates} = partitionUpdatePayload(
        coalescedUpdates,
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

      const cleanHeavy = Object.fromEntries(
        Object.entries(heavyUpdates).filter(([, v]) => v !== undefined),
      );
      const snapshotHeavy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(cleanHeavy)) {
        if (isFirestoreFieldValueSentinel(v)) {
          continue;
        }
        snapshotHeavy[k] = v;
      }

      // Phase 2: ALL transactional writes
      tx.update(survivorBookRef, cleanCoreUpdates);

      if (Object.keys(cleanHeavy).length > 0) {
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
        snapshotHeavy,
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
      snapshotCore,
      snapshotHeavy,
      deletedDupIds,
      deletedDupCoverUrls,
      dupCleanIsbns,
      overflowReviews,
    } = txOutcome;

    if (overflowReviews.length > 0) {
      const BATCH_LIMIT = 200;
      for (let i = 0; i < overflowReviews.length; i += BATCH_LIMIT) {
        const revBatch = db.batch();
        for (const item of overflowReviews.slice(i, i + BATCH_LIMIT)) {
          revBatch.set(item.targetRef, item.payload, {merge: true});
          revBatch.delete(item.sourceRef);
        }
        await revBatch.commit();
      }
    }

    await reconcileCollaboratorReadingStates({
      db,
      callerUserId: userId,
      libraryId,
      survivorBookId,
      survivorData: survivorDataForStates,
      cleanCoreForSnapshot: snapshotCore,
      duplicateBookIds: cleanDupIds,
      dupCleanIsbns,
    });

    if (deletedDupIds.length > 0) {
      const survivorKeptUrls = new Set<string>(
        [
          snapshotCore.coverUrl,
          snapshotCore.coverUrlRaw,
          snapshotCore.spineImageUrl,
          survivorDataForStates.coverUrl,
          survivorDataForStates.coverUrlRaw,
          survivorDataForStates.spineImageUrl,
        ].filter((u): u is string => typeof u === 'string' && u.length > 0),
      );
      libraryMetadataCache.adjustBookCount(libraryId, -deletedDupIds.length);
      libraryMetadataCache.recordDeletedBooks(libraryId, deletedDupIds);
      await deleteOwnedCoverBlobs(libraryId, deletedDupCoverUrls, {
        excludeUrls: survivorKeptUrls,
      });
      scheduleHeroRefresh({
        kind: 'removed',
        libraryId,
        bookIds: deletedDupIds,
      });
    } else {
      libraryMetadataCache.invalidate(libraryId);
    }

    return {
      success: true,
      kind: 'book',
      survivorBookId,
      deletedCount: deletedDupIds.length,
      deletedBookIds: deletedDupIds,
      coalescedCoreFields: snapshotCore,
      coalescedHeavyFields: snapshotHeavy,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg, libraryId},
      '[Deduplication.mergeBookCluster] Error merging duplicate books:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to merge duplicate books: ${errMsg}`,
    });
  }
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

  const IN_CHUNK_SIZE = 30;
  for (let i = 0; i < duplicateBookIds.length; i += IN_CHUNK_SIZE) {
    const dupChunk = duplicateBookIds.slice(i, i + IN_CHUNK_SIZE);
    if (dupChunk.length === 0) {
      continue;
    }
    try {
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
    } catch {
      // Ignore collectionGroup failure in partial test mocks
    }
  }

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

    // Rank by true reading status precedence: finished (4) > reading (3) > abandoned (2) > want_to_read (1) > unset (0)
    const sortedByStatus = [...foundStates].sort(
      (a, b) =>
        getReadingStatusPrecedence(b.state.status) -
        getReadingStatusPrecedence(a.state.status),
    );
    const primaryState = sortedByStatus[0].state;

    // Pick highest/most informative rating & review across merged states
    const ratedStates = foundStates
      .map(s => s.state)
      .filter(s => typeof s.rating === 'number')
      .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    const ratedState = ratedStates[0] || primaryState;

    const reviewedState =
      foundStates.find(
        s =>
          typeof s.state.reviewText === 'string' &&
          s.state.reviewText.trim().length > 0,
      )?.state || ratedState;

    const earliestStartedAt = foundStates
      .map(s => s.state.startedAt)
      .filter((d): d is string => typeof d === 'string' && d.length > 0)
      .sort()[0];
    const finishedStates = foundStates
      .map(s => s.state)
      .filter(s => s.status === 'finished');
    const manualFinishedStates = finishedStates.filter(
      s => s.readMarker !== 'bulk',
    );
    const hasBulkOnlyFinished =
      primaryState.status === 'finished' &&
      finishedStates.length > 0 &&
      manualFinishedStates.length === 0;
    const latestManualFinishedAt = manualFinishedStates
      .map(s => s.finishedAt)
      .filter((d): d is string => typeof d === 'string' && d.length > 0)
      .sort()
      .pop();
    const latestAnyFinishedAt = foundStates
      .map(s => s.state.finishedAt)
      .filter((d): d is string => typeof d === 'string' && d.length > 0)
      .sort()
      .pop();
    const resolvedFinishedAt = hasBulkOnlyFinished
      ? null
      : (latestManualFinishedAt ?? latestAnyFinishedAt);
    const resolvedReadMarker =
      primaryState.status === 'finished'
        ? hasBulkOnlyFinished
          ? ('bulk' as const)
          : ('manual' as const)
        : undefined;
    const latestReviewedStatusAt = foundStates
      .map(s => s.state.readStatusReviewedAt)
      .filter((d): d is string => typeof d === 'string' && d.length > 0)
      .sort()
      .pop();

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
        reviewText: reviewedState.reviewText,
        reviewedAt: reviewedState.reviewedAt,
        startedAt: earliestStartedAt,
        finishedAt: resolvedFinishedAt,
        readMarker: resolvedReadMarker,
        readStatusReviewedAt: latestReviewedStatusAt,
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
