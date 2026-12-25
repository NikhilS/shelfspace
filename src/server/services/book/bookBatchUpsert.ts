import {TRPCError} from '@trpc/server';
import {FieldValue} from 'firebase-admin/firestore';
import {
  storedBookDocSchema,
  type BookBatchUpsertInput,
} from '../../../schemas/book';
import {
  isFirestoreFieldValueSentinel,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {storedLibraryDocSchema} from '../../../schemas/libraryApi';
import type {Book, ReadingStatusValue} from '../../../types';
import {getAdminDb} from '../firebaseAdmin';
import {deleteOwnedCoverBlobs} from '../library/coverStorageCleanup';
import {scheduleLibraryHeroEvolution} from '../library/libraryHeroCurator';
import {LibraryMetadataCache} from '../library/libraryMetadataCache';
import {mergeOnCreateUpdateMaps, metadataRegistry} from '../metadata';
import {BookPartitioner, bookDetailsDocConverter} from './bookPartitioner';
import {
  clearBookTombstoneInBatch,
  stageBookTombstoneInBatch,
} from './bookTombstoneLedger';
import {
  assertSafeDocId,
  fetchExistingBookDataForSnapshot,
} from './bookWriteIds';
import {
  persistBackgroundOnCreateUpdates,
  type BatchInputOperation,
} from './bookBatchBackgroundPersist';
import {
  buildReadingStateUpsertPayload,
  getReadingStatesCollection,
} from './readingStateLedger';

interface NormalizedBatchOperation {
  type: 'create' | 'update' | 'delete' | 'set';
  bookId: string;
  coreData?: Record<string, unknown>;
  heavyData?: Record<string, unknown>;
  rawData?: Record<string, unknown>;
  readingStatus?: ReadingStatusValue;
  merge?: boolean;
}

/**
 * Executes atomic batch mutations (create, update, delete) in chunks of up to 400 operations,
 * keeping parent library volume counter deltas and durable Firestore tombstones in sync.
 */
export async function batchUpsert(
  userId: string,
  input: BookBatchUpsertInput,
  options?: {allowAiFallback?: boolean},
): Promise<{
  success: true;
  count: number;
  added: number;
  updated: number;
  deleted: number;
  createdBooks?: Book[];
}> {
  const libraryId = assertSafeDocId(input.libraryId, 'libraryId');

  const db = getAdminDb();
  const libraryRef = db.collection('libraries').doc(libraryId);

  const ops: NormalizedBatchOperation[] = [];
  let deferredBackgroundPersistence: (() => void) | undefined;

  if (input.enrichOnCreate && input.operations && input.operations.length > 0) {
    const booksToEnrich: Array<{
      id: string;
      title: string;
      author: string;
      isbn?: string;
      [key: string]: unknown;
    }> = [];
    const opById = new Map<string, BatchInputOperation>();

    input.operations.forEach((op, idx) => {
      if (
        (op.type === 'create' || (op.type === 'set' && !op.merge)) &&
        op.data &&
        typeof op.data.title === 'string'
      ) {
        const tempId =
          op.bookId ||
          op.data.id ||
          libraryRef.collection('books').doc().id ||
          `temp_${idx}`;
        op.bookId = tempId;
        opById.set(tempId, op);
        booksToEnrich.push({
          ...op.data,
          id: tempId,
          title: op.data.title,
          author:
            typeof op.data.author === 'string'
              ? op.data.author
              : 'Unknown Author',
        });
      }
    });

    if (booksToEnrich.length > 0) {
      const supportsSplitTiers =
        typeof metadataRegistry.enrichBooksOnCreateFastTier === 'function' &&
        typeof metadataRegistry.enrichBooksOnCreateSlowTier === 'function';

      if (supportsSplitTiers) {
        const FAST_SYNC_BUDGET_MS = booksToEnrich.length <= 30 ? 2500 : 0;
        const fastPromise = metadataRegistry.enrichBooksOnCreateFastTier(
          booksToEnrich,
          {
            allowAiFallback: options?.allowAiFallback,
            priority: FAST_SYNC_BUDGET_MS > 0 ? 'INTERACTIVE' : 'BATCH',
          },
        );

        let fastSyncCompleted = false;
        let resolvedFastState:
          | Awaited<
              ReturnType<typeof metadataRegistry.enrichBooksOnCreateFastTier>
            >
          | undefined;

        if (FAST_SYNC_BUDGET_MS > 0) {
          let timerId: ReturnType<typeof setTimeout> | undefined;
          try {
            const raceResult = await Promise.race([
              fastPromise.then(fastState => ({
                status: 'done' as const,
                fastState,
              })),
              new Promise<{status: 'timeout'}>(resolve => {
                timerId = setTimeout(
                  () => resolve({status: 'timeout'}),
                  FAST_SYNC_BUDGET_MS,
                );
              }),
            ]);
            if (raceResult.status === 'done') {
              fastSyncCompleted = true;
              resolvedFastState = raceResult.fastState;
              for (const [
                tempId,
                patch,
              ] of resolvedFastState.updatesByBookId.entries()) {
                const targetOp = opById.get(tempId);
                if (
                  targetOp &&
                  targetOp.data &&
                  Object.keys(patch).length > 0
                ) {
                  targetOp.data = {
                    ...targetOp.data,
                    ...patch,
                  };
                }
              }
            }
          } catch (err) {
            fastSyncCompleted = true;
            console.warn(
              '[BookWriteService] Fast-tier enrichOnCreate encountered partial error, continuing with base payload:',
              err,
            );
          } finally {
            if (timerId !== undefined) {
              clearTimeout(timerId);
            }
          }
        }

        const backgroundUpdatesPromise: Promise<
          Map<string, Record<string, unknown>>
        > =
          fastSyncCompleted && resolvedFastState
            ? metadataRegistry.enrichBooksOnCreateSlowTier(resolvedFastState, {
                allowAiFallback: options?.allowAiFallback,
                priority: 'BATCH',
              })
            : fastPromise.then(async fastState => {
                const slowDelta =
                  await metadataRegistry.enrichBooksOnCreateSlowTier(
                    fastState,
                    {
                      allowAiFallback: options?.allowAiFallback,
                      priority: 'BATCH',
                    },
                  );
                return fastSyncCompleted
                  ? slowDelta
                  : mergeOnCreateUpdateMaps(
                      fastState.updatesByBookId,
                      slowDelta,
                    );
              });

        backgroundUpdatesPromise.catch(() => undefined);

        deferredBackgroundPersistence = () => {
          void backgroundUpdatesPromise
            .then(enrichedMap =>
              persistBackgroundOnCreateUpdates({
                db,
                libraryId,
                userId,
                enrichedMap,
                opById,
              }),
            )
            .catch(err => {
              console.warn(
                '[BookWriteService] Background enrichOnCreate failed:',
                err,
              );
            });
        };
      } else {
        const enrichmentPromise = metadataRegistry.enrichBooksOnCreate(
          booksToEnrich,
          {allowAiFallback: options?.allowAiFallback},
        );
        const SYNC_BUDGET_MS = booksToEnrich.length <= 2 ? 2500 : 0;
        let syncCompleted = false;

        if (SYNC_BUDGET_MS > 0) {
          let timerId: ReturnType<typeof setTimeout> | undefined;
          try {
            const raceResult = await Promise.race([
              enrichmentPromise.then(map => ({status: 'done' as const, map})),
              new Promise<{status: 'timeout'}>(resolve => {
                timerId = setTimeout(
                  () => resolve({status: 'timeout'}),
                  SYNC_BUDGET_MS,
                );
              }),
            ]);
            if (raceResult.status === 'done') {
              syncCompleted = true;
              for (const [tempId, patch] of raceResult.map.entries()) {
                const targetOp = opById.get(tempId);
                if (
                  targetOp &&
                  targetOp.data &&
                  Object.keys(patch).length > 0
                ) {
                  targetOp.data = {
                    ...targetOp.data,
                    ...patch,
                  };
                }
              }
            }
          } catch (err) {
            syncCompleted = true;
            console.warn(
              '[BookWriteService] Server-side enrichOnCreate encountered partial error, continuing with base payload:',
              err,
            );
          } finally {
            if (timerId !== undefined) {
              clearTimeout(timerId);
            }
          }
        }

        if (!syncCompleted) {
          enrichmentPromise.catch(() => undefined);
          deferredBackgroundPersistence = () => {
            void enrichmentPromise
              .then(enrichedMap =>
                persistBackgroundOnCreateUpdates({
                  db,
                  libraryId,
                  userId,
                  enrichedMap,
                  opById,
                }),
              )
              .catch(err => {
                console.warn(
                  '[BookWriteService] Background enrichOnCreate failed:',
                  err,
                );
              });
          };
        }
      }
    }
  }

  if (input.operations && input.operations.length > 0) {
    for (const op of input.operations) {
      const rawBookId = op.bookId || op.data?.id;
      const bookId = rawBookId
        ? assertSafeDocId(rawBookId, 'bookId')
        : libraryRef.collection('books').doc().id;

      if (op.type === 'delete') {
        ops.push({type: 'delete', bookId});
      } else if (op.type === 'create' || (op.type === 'set' && !op.merge)) {
        const isVirtualLib = libraryId.startsWith('virtual_');
        const rawData = (op.data || {}) as Record<string, unknown>;
        const readingStatus =
          (typeof rawData.readingStatus === 'string'
            ? (rawData.readingStatus as ReadingStatusValue)
            : undefined) ?? (isVirtualLib ? 'want_to_read' : undefined);
        const combinedInput: Record<string, unknown> = {
          ...rawData,
          ownershipStatus:
            rawData.ownershipStatus || (isVirtualLib ? 'unowned' : 'owned'),
        };
        const {cleanCore, cleanHeavy} = BookPartitioner.partitionCreatePayload(
          combinedInput,
          bookId,
          userId,
          FieldValue.serverTimestamp(),
        );
        ops.push({
          type: op.type,
          bookId,
          coreData: cleanCore,
          heavyData:
            Object.keys(cleanHeavy).length > 0 ? cleanHeavy : undefined,
          ...(readingStatus ? {readingStatus} : {}),
          merge: op.merge,
        });
      } else {
        const rawData = (op.data || {}) as Record<string, unknown>;
        const readingStatus =
          typeof rawData.readingStatus === 'string'
            ? (rawData.readingStatus as ReadingStatusValue)
            : undefined;
        const {coreUpdates, heavyUpdates} =
          BookPartitioner.partitionUpdatePayload(
            rawData,
            FieldValue.serverTimestamp(),
            {callerUserId: userId},
          );
        ops.push({
          type: op.type,
          bookId,
          coreData: coreUpdates,
          heavyData:
            Object.keys(heavyUpdates).length > 0 ? heavyUpdates : undefined,
          rawData,
          ...(readingStatus ? {readingStatus} : {}),
          merge: op.merge,
        });
      }
    }
  } else if (input.books && input.books.length > 0) {
    for (const b of input.books) {
      const rawBookId = b.id || b.bookId;
      const bookId = rawBookId
        ? assertSafeDocId(rawBookId, 'bookId')
        : libraryRef.collection('books').doc().id;
      const action = b.action || b.operation || (b.id ? 'upsert' : 'create');
      const readingStatus = b.readingStatus;

      if (action === 'delete') {
        ops.push({type: 'delete', bookId});
      } else if (action === 'update') {
        const raw: Record<string, unknown> = {...b};
        delete raw.action;
        delete raw.operation;
        delete raw.id;
        delete raw.bookId;
        const {coreUpdates, heavyUpdates} =
          BookPartitioner.partitionUpdatePayload(
            raw,
            FieldValue.serverTimestamp(),
            {callerUserId: userId},
          );
        ops.push({
          type: 'update',
          bookId,
          coreData: coreUpdates,
          heavyData:
            Object.keys(heavyUpdates).length > 0 ? heavyUpdates : undefined,
          ...(readingStatus ? {readingStatus} : {}),
        });
      } else {
        const raw: Record<string, unknown> = {...b};
        delete raw.action;
        delete raw.operation;
        delete raw.bookId;
        const {cleanCore, cleanHeavy} = BookPartitioner.partitionCreatePayload(
          b,
          bookId,
          userId,
          FieldValue.serverTimestamp(),
        );

        ops.push({
          type: action === 'upsert' ? 'set' : 'create',
          bookId,
          coreData: cleanCore,
          heavyData:
            Object.keys(cleanHeavy).length > 0 ? cleanHeavy : undefined,
          rawData: raw,
          ...(readingStatus ? {readingStatus} : {}),
          merge: action === 'upsert',
        });
      }
    }
  }

  let addedCount = 0;
  let updatedCount = 0;
  let deletedCount = 0;

  const BATCH_LIMIT = 400;
  let currentBatch = db.batch();
  let currentBatchOps = 0;

  const deleteOps = ops.filter(op => op.type === 'delete');
  const reviewsByDeletedBookId = new Map<
    string,
    FirebaseFirestore.QuerySnapshot
  >();
  if (deleteOps.length > 0) {
    await Promise.all(
      deleteOps.map(async op => {
        const bookRef = libraryRef.collection('books').doc(op.bookId);
        const reviewsSnap = await bookRef.collection('reviews').get();
        reviewsByDeletedBookId.set(op.bookId, reviewsSnap);
      }),
    );
  }

  const statusUpdateOpsNeedingBookData = userId
    ? ops.filter(
        op =>
          op.readingStatus &&
          op.type !== 'delete' &&
          typeof op.coreData?.title !== 'string',
      )
    : [];
  const existingBookDataByBookId = new Map<string, Record<string, unknown>>();
  if (statusUpdateOpsNeedingBookData.length > 0) {
    await Promise.all(
      statusUpdateOpsNeedingBookData.map(async op => {
        const existingData = await fetchExistingBookDataForSnapshot(
          db,
          libraryId,
          op.bookId,
          userId,
        );
        if (existingData) {
          existingBookDataByBookId.set(op.bookId, existingData);
        }
      }),
    );
  }

  // Pre-fetch existence for `delete` and `set` (both merge and overwrite) ops so
  // `added`/`updated`/`deleted` counts and `bookCount` deltas stay exact, and so
  // `set(..., {merge: true})` on a missing ID never writes a schema-incomplete partial doc.
  const existenceCheckIds = Array.from(
    new Set(
      ops
        .filter(op => op.type === 'delete' || op.type === 'set')
        .map(op => op.bookId),
    ),
  );
  const existingBooksById = new Map<string, Record<string, unknown>>();
  if (existenceCheckIds.length > 0) {
    const EXISTENCE_CHUNK = 250;
    for (let i = 0; i < existenceCheckIds.length; i += EXISTENCE_CHUNK) {
      const sliceIds = existenceCheckIds.slice(i, i + EXISTENCE_CHUNK);
      const refs = sliceIds.map(id => libraryRef.collection('books').doc(id));
      const snaps = await db.getAll(...refs);
      for (let idx = 0; idx < snaps.length; idx++) {
        const snap = snaps[idx];
        if (snap?.exists) {
          existingBooksById.set(sliceIds[idx], snap.data() || {});
        }
      }
    }
  }

  const createdBookOps: NormalizedBatchOperation[] = [];
  const actuallyDeletedBookIds: string[] = [];

  for (const op of ops) {
    const bookRef = libraryRef.collection('books').doc(op.bookId);
    const detailRef = libraryRef.collection('bookDetails').doc(op.bookId);

    if (op.type === 'delete') {
      if (!existingBooksById.has(op.bookId)) {
        continue;
      }
      currentBatch.delete(bookRef);
      currentBatch.delete(detailRef);
      stageBookTombstoneInBatch(
        currentBatch,
        libraryRef,
        libraryId,
        op.bookId,
        {
          deletedBy: userId || undefined,
        },
      );
      currentBatchOps += 3;
      deletedCount++;
      actuallyDeletedBookIds.push(op.bookId);

      const reviewsSnap = reviewsByDeletedBookId.get(op.bookId);
      if (reviewsSnap) {
        const reviewRefs: FirebaseFirestore.DocumentReference[] = [];
        reviewsSnap.forEach(reviewDoc => {
          reviewRefs.push(reviewDoc.ref);
        });
        for (const revRef of reviewRefs) {
          if (currentBatchOps >= BATCH_LIMIT) {
            await currentBatch.commit();
            currentBatch = db.batch();
            currentBatchOps = 0;
          }
          currentBatch.delete(revRef);
          currentBatchOps++;
        }
      }
    } else if (op.type === 'create' || (op.type === 'set' && !op.merge)) {
      const cleanCore = Object.fromEntries(
        Object.entries(op.coreData || {}).filter(
          ([, v]) => v !== undefined && v !== null && v !== '',
        ),
      );
      cleanCore.id = op.bookId;
      cleanCore.addedBy = cleanCore.addedBy || userId || null;
      cleanCore.addedAt = cleanCore.addedAt || FieldValue.serverTimestamp();
      cleanCore.updatedAt = FieldValue.serverTimestamp();

      // Re-validate final payload AFTER setting `id`/`addedBy`/`addedAt`/`updatedAt`
      validateFirestoreWritePayload(storedBookDocSchema, cleanCore, {
        entity: 'StoredBookDoc',
        documentPath: `/libraries/${libraryId}/books/${op.bookId}`,
        operation: 'create',
      });

      const existedBefore =
        op.type === 'set' && existingBooksById.has(op.bookId);
      if (op.type === 'create') {
        currentBatch.create(bookRef, cleanCore);
      } else {
        currentBatch.set(bookRef, cleanCore);
      }
      clearBookTombstoneInBatch(currentBatch, libraryRef, op.bookId);
      currentBatchOps += 2;
      if (existedBefore) {
        updatedCount++;
      } else {
        addedCount++;
        createdBookOps.push(op);
      }

      if (op.heavyData && Object.keys(op.heavyData).length > 0) {
        const cleanHeavy = Object.fromEntries(
          Object.entries(op.heavyData).filter(
            ([, v]) => v !== undefined && v !== null,
          ),
        );
        currentBatch.set(
          detailRef,
          bookDetailsDocConverter.toFirestoreWrite(
            op.bookId,
            {
              ...cleanHeavy,
              updatedAt: FieldValue.serverTimestamp(),
            },
            'create',
            `/libraries/${libraryId}/bookDetails/${op.bookId}`,
          ),
        );
        currentBatchOps++;
      }
    } else if (op.type === 'set' && op.merge) {
      const existingRaw = existingBooksById.get(op.bookId);
      if (!existingRaw) {
        // Missing doc: allow full create ONLY if payload contains a valid `title`;
        // reject partial merge updates on non-existent docs rather than writing schema-corrupt docs.
        const rawCandidate = op.rawData || op.coreData || {};
        const hasTitle =
          typeof rawCandidate.title === 'string' &&
          rawCandidate.title.trim().length > 0;
        if (!hasTitle) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: `Cannot merge partial update into missing book '${op.bookId}' without a title.`,
          });
        }
        const isVirtualLib = libraryId.startsWith('virtual_');
        const {cleanCore, cleanHeavy} = BookPartitioner.partitionCreatePayload(
          {
            ...rawCandidate,
            ownershipStatus:
              rawCandidate.ownershipStatus ||
              (isVirtualLib ? 'unowned' : 'owned'),
          },
          op.bookId,
          userId,
          FieldValue.serverTimestamp(),
        );
        validateFirestoreWritePayload(storedBookDocSchema, cleanCore, {
          entity: 'StoredBookDoc',
          documentPath: `/libraries/${libraryId}/books/${op.bookId}`,
          operation: 'create',
        });
        currentBatch.create(bookRef, cleanCore);
        clearBookTombstoneInBatch(currentBatch, libraryRef, op.bookId);
        currentBatchOps += 2;
        addedCount++;
        createdBookOps.push({
          ...op,
          coreData: cleanCore,
          heavyData:
            Object.keys(cleanHeavy).length > 0 ? cleanHeavy : undefined,
        });

        if (Object.keys(cleanHeavy).length > 0) {
          currentBatch.set(
            detailRef,
            bookDetailsDocConverter.toFirestoreWrite(
              op.bookId,
              {
                ...cleanHeavy,
                updatedAt: FieldValue.serverTimestamp(),
              },
              'create',
              `/libraries/${libraryId}/bookDetails/${op.bookId}`,
            ),
          );
          currentBatchOps++;
        }
      } else {
        // Existing doc: partition as dot-notation update so sibling map keys
        // (e.g., `bookDetailsMetadata.*`, `enrichmentStatus.*`) and `addedAt` are preserved.
        const updateSource = op.rawData
          ? (() => {
              const copy: Record<string, unknown> = {...op.rawData};
              delete copy.id;
              delete copy.addedAt;
              delete copy.addedBy;
              return copy;
            })()
          : op.coreData || {};
        const {coreUpdates, heavyUpdates} = op.rawData
          ? BookPartitioner.partitionUpdatePayload(
              updateSource,
              FieldValue.serverTimestamp(),
              {callerUserId: userId, existingBook: existingRaw},
            )
          : {
              coreUpdates: op.coreData || {},
              heavyUpdates: op.heavyData || {},
            };
        const cleanUpdates = Object.fromEntries(
          Object.entries(coreUpdates).filter(([, v]) => v !== undefined),
        );
        cleanUpdates.updatedAt = FieldValue.serverTimestamp();
        currentBatch.update(bookRef, cleanUpdates);
        currentBatchOps++;
        updatedCount++;

        const effectiveHeavy =
          Object.keys(heavyUpdates).length > 0 ? heavyUpdates : op.heavyData;
        if (effectiveHeavy && Object.keys(effectiveHeavy).length > 0) {
          const cleanHeavy = Object.fromEntries(
            Object.entries(effectiveHeavy).filter(([, v]) => v !== undefined),
          );
          currentBatch.set(
            detailRef,
            bookDetailsDocConverter.toFirestoreWrite(
              op.bookId,
              {
                ...cleanHeavy,
                updatedAt: FieldValue.serverTimestamp(),
              },
              'update',
              `/libraries/${libraryId}/bookDetails/${op.bookId}`,
            ),
            {merge: true},
          );
          currentBatchOps++;
        }
      }
    } else {
      const cleanUpdates = Object.fromEntries(
        Object.entries(op.coreData || {}).filter(([, v]) => v !== undefined),
      );
      cleanUpdates.updatedAt = FieldValue.serverTimestamp();
      currentBatch.update(bookRef, cleanUpdates);
      currentBatchOps++;
      updatedCount++;

      if (op.heavyData && Object.keys(op.heavyData).length > 0) {
        const cleanHeavy = Object.fromEntries(
          Object.entries(op.heavyData).filter(([, v]) => v !== undefined),
        );
        currentBatch.set(
          detailRef,
          bookDetailsDocConverter.toFirestoreWrite(
            op.bookId,
            {
              ...cleanHeavy,
              updatedAt: FieldValue.serverTimestamp(),
            },
            'update',
            `/libraries/${libraryId}/bookDetails/${op.bookId}`,
          ),
          {merge: true},
        );
        currentBatchOps++;
      }
    }

    if (userId && op.readingStatus && op.type !== 'delete') {
      const readingStatesCol = getReadingStatesCollection(db, userId);
      if (readingStatesCol) {
        const existingData = existingBookDataByBookId.get(op.bookId) || {};
        const cleanOpCore: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(op.coreData || {})) {
          if (k.includes('.') || isFirestoreFieldValueSentinel(v)) {
            continue;
          }
          cleanOpCore[k] = v;
        }
        const baseData: Record<string, unknown> = {
          ...existingData,
          ...cleanOpCore,
        };
        const {stateKey, payload} = buildReadingStateUpsertPayload({
          userId,
          bookId: op.bookId,
          libraryId,
          isbn: typeof baseData.isbn === 'string' ? baseData.isbn : undefined,
          cleanIsbn:
            typeof baseData.cleanIsbn === 'string'
              ? baseData.cleanIsbn
              : undefined,
          status: op.readingStatus,
          bookData: typeof baseData.title === 'string' ? baseData : undefined,
        });
        currentBatch.set(readingStatesCol.doc(stateKey), payload, {
          merge: true,
        });
        currentBatchOps++;
      }
    }

    if (currentBatchOps >= BATCH_LIMIT) {
      await currentBatch.commit();
      currentBatch = db.batch();
      currentBatchOps = 0;
    }
  }

  const netCountDelta = addedCount - deletedCount;
  if (netCountDelta !== 0 || ops.length > 0) {
    const libUpdatePayload: Record<string, unknown> = {
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (netCountDelta !== 0) {
      libUpdatePayload.bookCount = FieldValue.increment(netCountDelta);
    }
    validateFirestoreWritePayload(
      storedLibraryDocSchema.partial(),
      libUpdatePayload,
      {
        entity: 'StoredLibraryDoc',
        documentPath: `/libraries/${libraryId}`,
        operation: 'update',
      },
    );
    currentBatch.update(libraryRef, libUpdatePayload);
    currentBatchOps++;
  }

  if (currentBatchOps > 0) {
    await currentBatch.commit();
  }

  if (deferredBackgroundPersistence) {
    deferredBackgroundPersistence();
  }

  if (netCountDelta !== 0) {
    LibraryMetadataCache.adjustBookCount(libraryId, netCountDelta);
  } else if (ops.length > 0) {
    LibraryMetadataCache.invalidate(libraryId);
  }
  if (actuallyDeletedBookIds.length > 0) {
    const deletedCoverUrls: string[] = [];
    for (const delId of actuallyDeletedBookIds) {
      const rawDeleted = existingBooksById.get(delId);
      if (!rawDeleted) {
        continue;
      }
      for (const candidateUrl of [
        rawDeleted.coverUrl,
        rawDeleted.coverUrlRaw,
        rawDeleted.spineImageUrl,
      ]) {
        if (typeof candidateUrl === 'string' && candidateUrl.length > 0) {
          deletedCoverUrls.push(candidateUrl);
        }
      }
    }
    LibraryMetadataCache.recordDeletedBooks(libraryId, actuallyDeletedBookIds);
    await deleteOwnedCoverBlobs(libraryId, deletedCoverUrls);
    scheduleLibraryHeroEvolution({
      kind: 'removed',
      libraryId,
      bookIds: actuallyDeletedBookIds,
    });
  }

  const coverUpsertBookIds = ops
    .filter(
      op =>
        op.type !== 'delete' &&
        (typeof op.coreData?.coverUrl === 'string' ||
          typeof op.coreData?.coverUrlRaw === 'string'),
    )
    .map(op => op.bookId);
  if (coverUpsertBookIds.length > 0) {
    scheduleLibraryHeroEvolution({
      kind: 'added',
      libraryId,
      bookIds: coverUpsertBookIds,
    });
  }

  const nowIso = new Date().toISOString();
  const createdBooks: Book[] = createdBookOps.map(op => {
    const merged = BookPartitioner.mergeBookAndDetails(
      op.bookId,
      {
        ...(op.coreData || {}),
        addedAt: nowIso,
        updatedAt: nowIso,
      },
      op.heavyData,
    );
    return {
      ...merged,
      libraryId,
      ...(op.readingStatus ? {readingStatus: op.readingStatus} : {}),
    };
  });

  return {
    success: true,
    count: ops.length,
    added: addedCount,
    updated: updatedCount,
    deleted: deletedCount,
    ...(createdBooks.length > 0 ? {createdBooks} : {}),
  };
}
