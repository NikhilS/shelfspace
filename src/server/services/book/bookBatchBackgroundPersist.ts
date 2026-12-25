import {FieldValue} from 'firebase-admin/firestore';
import type {BookBatchUpsertInput} from '../../../schemas/book';
import type {ReadingStatusValue} from '../../../types';
import {scheduleLibraryHeroEvolution} from '../library/libraryHeroCurator';
import {BookPartitioner, bookDetailsDocConverter} from './bookPartitioner';
import {
  buildReadingStateUpsertPayload,
  computeReadingStateKey,
  getReadingStatesCollection,
} from './readingStateLedger';

export type BatchInputOperation = NonNullable<
  BookBatchUpsertInput['operations']
>[number];

function isFirestoreNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const code = (err as {code?: unknown}).code;
  if (code === 5 || code === 'not-found' || code === 'NOT_FOUND') {
    return true;
  }
  const msg =
    err instanceof Error
      ? err.message
      : typeof (err as {message?: unknown}).message === 'string'
        ? (err as {message: string}).message
        : '';
  return (
    msg.includes('NOT_FOUND') ||
    msg.includes('No document to update') ||
    msg.includes('not-found')
  );
}

interface BackgroundBookWriteGroup {
  bookRef: FirebaseFirestore.DocumentReference;
  coreUpdates?: Record<string, unknown>;
  detailRef: FirebaseFirestore.DocumentReference;
  heavyUpdates?: Record<string, unknown>;
  readingStateWrites: Array<{
    type: 'set_merge' | 'delete';
    ref: FirebaseFirestore.DocumentReference;
    data?: object;
  }>;
}

async function commitBackgroundGroupsWithNotFoundFallback(
  db: FirebaseFirestore.Firestore,
  groups: BackgroundBookWriteGroup[],
): Promise<void> {
  if (groups.length === 0) {
    return;
  }
  const batch = db.batch();
  for (const group of groups) {
    if (group.coreUpdates && Object.keys(group.coreUpdates).length > 0) {
      batch.update(group.bookRef, group.coreUpdates);
    }
    if (group.heavyUpdates && Object.keys(group.heavyUpdates).length > 0) {
      batch.set(group.detailRef, group.heavyUpdates, {merge: true});
    }
    for (const rsWrite of group.readingStateWrites) {
      if (rsWrite.type === 'set_merge' && rsWrite.data) {
        batch.set(rsWrite.ref, rsWrite.data, {merge: true});
      } else if (rsWrite.type === 'delete') {
        batch.delete(rsWrite.ref);
      }
    }
  }
  try {
    await batch.commit();
  } catch (err: unknown) {
    if (!isFirestoreNotFoundError(err)) {
      throw err;
    }
    const settled = await Promise.allSettled(
      groups.map(async group => {
        if (group.coreUpdates && Object.keys(group.coreUpdates).length > 0) {
          try {
            await group.bookRef.update(group.coreUpdates);
          } catch (coreErr: unknown) {
            if (isFirestoreNotFoundError(coreErr)) {
              // Book was deleted before background enrichment finished — skip detailRef & state writes
              return;
            }
            throw coreErr;
          }
        }
        if (group.heavyUpdates && Object.keys(group.heavyUpdates).length > 0) {
          await group.detailRef.set(group.heavyUpdates, {merge: true});
        }
        for (const rsWrite of group.readingStateWrites) {
          if (rsWrite.type === 'set_merge' && rsWrite.data) {
            await rsWrite.ref.set(rsWrite.data, {merge: true});
          } else if (rsWrite.type === 'delete') {
            await rsWrite.ref.delete();
          }
        }
      }),
    );
    for (const outcome of settled) {
      if (outcome.status === 'rejected') {
        throw outcome.reason;
      }
    }
  }
}

export async function persistBackgroundOnCreateUpdates(params: {
  db: FirebaseFirestore.Firestore;
  libraryId: string;
  userId: string;
  enrichedMap: Map<string, Record<string, unknown>>;
  opById: Map<string, BatchInputOperation>;
}): Promise<void> {
  const {db, libraryId, userId, enrichedMap, opById} = params;
  const BG_BATCH_LIMIT = 400;
  let pendingGroups: BackgroundBookWriteGroup[] = [];
  let bgOps = 0;
  const isVirtualLib = libraryId.startsWith('virtual_');
  const readingStatesCol = userId
    ? getReadingStatesCollection(db, userId)
    : undefined;
  const libraryRef = db.collection('libraries').doc(libraryId);

  for (const [bookId, patch] of enrichedMap.entries()) {
    if (!patch || Object.keys(patch).length === 0) {
      continue;
    }
    const targetOp = opById.get(bookId);
    const baseData = (targetOp?.data || {}) as Record<string, unknown>;
    const {coreUpdates, heavyUpdates} = BookPartitioner.partitionUpdatePayload(
      patch,
      FieldValue.serverTimestamp(),
      {
        existingBook: {
          title:
            typeof baseData.title === 'string' ? baseData.title : undefined,
          author:
            typeof baseData.author === 'string'
              ? baseData.author
              : 'Unknown Author',
          isbn: typeof baseData.isbn === 'string' ? baseData.isbn : undefined,
          series:
            typeof baseData.series === 'string' ? baseData.series : undefined,
        },
      },
    );
    const bRef = libraryRef.collection('books').doc(bookId);
    const dRef = libraryRef.collection('bookDetails').doc(bookId);

    // Keep dot-notation keys (e.g. `bookDetailsMetadata.hasSynopsis`) intact for `update()`
    // so concurrent enrichments never clobber sibling metadata flags.
    const cleanCoreUpdates = Object.fromEntries(
      Object.entries(coreUpdates).filter(([, v]) => v !== undefined),
    );
    const group: BackgroundBookWriteGroup = {
      bookRef: bRef,
      detailRef: dRef,
      readingStateWrites: [],
    };
    if (Object.keys(cleanCoreUpdates).length > 0) {
      group.coreUpdates = cleanCoreUpdates;
      bgOps++;
    }

    if (Object.keys(heavyUpdates).length > 0) {
      const cleanHeavyUpdates = Object.fromEntries(
        Object.entries(heavyUpdates).filter(([, v]) => v !== undefined),
      );
      group.heavyUpdates = bookDetailsDocConverter.toFirestoreWrite(
        bookId,
        {
          ...cleanHeavyUpdates,
          updatedAt: FieldValue.serverTimestamp(),
        },
        'update',
        `/libraries/${libraryId}/bookDetails/${bookId}`,
      );
      bgOps++;
    }

    const opStatus =
      (typeof baseData.readingStatus === 'string'
        ? (baseData.readingStatus as ReadingStatusValue)
        : undefined) ?? (isVirtualLib ? 'want_to_read' : undefined);
    if (userId && readingStatesCol && opStatus && opStatus !== 'unset') {
      const oldStateKey = computeReadingStateKey({
        libraryId,
        isbn: typeof baseData.isbn === 'string' ? baseData.isbn : undefined,
        cleanIsbn:
          typeof baseData.cleanIsbn === 'string'
            ? baseData.cleanIsbn
            : undefined,
        bookId,
      });
      const mergedBookData: Record<string, unknown> = {
        ...baseData,
        ...patch,
        ownershipStatus:
          baseData.ownershipStatus || (isVirtualLib ? 'unowned' : 'owned'),
      };
      const {stateKey: newStateKey, payload: statePayload} =
        buildReadingStateUpsertPayload({
          userId,
          bookId,
          libraryId,
          isbn:
            typeof mergedBookData.isbn === 'string'
              ? mergedBookData.isbn
              : undefined,
          cleanIsbn:
            typeof mergedBookData.cleanIsbn === 'string'
              ? mergedBookData.cleanIsbn
              : undefined,
          status: opStatus,
          bookData:
            typeof mergedBookData.title === 'string'
              ? mergedBookData
              : undefined,
        });
      group.readingStateWrites.push({
        type: 'set_merge',
        ref: readingStatesCol.doc(newStateKey),
        data: statePayload,
      });
      bgOps++;
      if (oldStateKey !== newStateKey) {
        group.readingStateWrites.push({
          type: 'delete',
          ref: readingStatesCol.doc(oldStateKey),
        });
        bgOps++;
      }
    }

    pendingGroups.push(group);

    if (bgOps >= BG_BATCH_LIMIT) {
      await commitBackgroundGroupsWithNotFoundFallback(db, pendingGroups);
      pendingGroups = [];
      bgOps = 0;
    }
  }
  if (pendingGroups.length > 0) {
    await commitBackgroundGroupsWithNotFoundFallback(db, pendingGroups);
  }
  const enrichedCoverBookIds: string[] = [];
  for (const [bookId, patch] of enrichedMap.entries()) {
    if (
      (typeof patch?.coverUrl === 'string' && patch.coverUrl.length > 0) ||
      Array.isArray(patch?.embedding)
    ) {
      enrichedCoverBookIds.push(bookId);
    }
  }
  if (enrichedCoverBookIds.length > 0) {
    scheduleLibraryHeroEvolution({
      kind: 'added',
      libraryId,
      bookIds: enrichedCoverBookIds,
    });
  }
}
