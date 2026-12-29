import {TRPCError} from '@trpc/server';
import {validateIncomingApiData} from '../../../schemas/common';
import {
  approveStagedBooksInputSchema,
  clearResolvedStagedBooksInputSchema,
  rejectStagedBooksInputSchema,
  restoreStagedBooksInputSchema,
  type ApproveStagedBooksInput,
  type ClearResolvedStagedBooksInput,
  type RejectStagedBooksInput,
  type RestoreStagedBooksInput,
  type StoredStagedBookDoc,
} from '../../../schemas/staging';
import type {Book} from '../../../types';
import {
  assertSafeDocId,
  batchUpsert,
  getBook,
  resolveEstablishedLibraryAuthorAndBio,
} from '../book';
import {formatFirestoreAdminError, getAdminDb} from '../firebaseAdmin';
import {libraryMetadataCache} from '../library';
import {stagedBookDocConverter} from './stagedBookConverter';
import {
  buildDuplicateComparisonCandidateFromStagedBook,
  matchStagedCandidateDuplicate,
  type DuplicateComparisonCandidate,
} from './stagingEnricher';
import {
  applyEditableFieldsToStagedDoc,
  assertNonVirtualLibrary,
  buildValidatedLibraryPendingCountUpdate,
  countPendingStagedBooks,
  loadTargetedLiveBookCandidates,
  type ApproveStagedBooksResult,
  type ClearResolvedStagedBooksResult,
  type RejectStagedBooksResult,
  type RestoreStagedBooksResult,
} from './stagingHelpers';
import {serverLogger} from '../../logging/logger';

/**
 * Approves one or more pending staged books, promoting them onto the live library shelf
 * (`/books` + `/bookDetails` + optional personal `readingStates` via `BookService.batchUpsert`),
 * marking each staged draft `'approved'`, and decrementing `pendingStagedCount`.
 */
export async function approveStagedBooks(
  userId: string,
  rawInput: ApproveStagedBooksInput,
  options?: {allowAiFallback?: boolean},
): Promise<ApproveStagedBooksResult> {
  const input = validateIncomingApiData(
    approveStagedBooksInputSchema,
    rawInput,
    {
      entity: 'ApproveStagedBooksInput',
      operation: 'update',
    },
  );
  const libraryId = assertNonVirtualLibrary(input.libraryId);
  const targetIdSet = new Set(
    input.stagedBookIds.map(id => assertSafeDocId(id, 'stagedBookId')),
  );

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(libraryId);
    const stagedCol = libRef.collection('stagedBooks');

    // Phase 1: Atomically claim ONLY still-pending staged drafts inside a Firestore transaction
    // so concurrent approvers can never promote the same staged draft twice or drift `pendingStagedCount`.
    const nowIso = new Date().toISOString();
    const claimResult = await db.runTransaction(async tx => {
      const stagedSnap = await tx.get(
        stagedCol.where('status', '==', 'pending'),
      );
      const pendingDocs: StoredStagedBookDoc[] = [];
      stagedSnap.forEach(docSnap => {
        const parsed = stagedBookDocConverter.fromFirestore(
          docSnap.id,
          docSnap.data() || {},
          `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
        );
        if (parsed.status === 'pending') {
          pendingDocs.push(parsed);
        }
      });

      const pendingTargets = pendingDocs.filter(doc => targetIdSet.has(doc.id));
      const currentPendingTotal = pendingDocs.length;

      if (pendingTargets.length === 0) {
        return {
          claimedTargets: [] as Array<{
            original: StoredStagedBookDoc;
            prepared: StoredStagedBookDoc;
            promotedBookId: string;
          }>,
          nextPendingCount: currentPendingTotal,
        };
      }

      const claimedTargets = pendingTargets.map(doc => {
        const override = input.overridesById?.[doc.id];
        const prepared = override
          ? applyEditableFieldsToStagedDoc(doc, override, nowIso)
          : doc;
        const promotedBookId = libRef.collection('books').doc().id;
        return {original: doc, prepared, promotedBookId};
      });

      const nextPendingCount = Math.max(
        0,
        currentPendingTotal - claimedTargets.length,
      );

      for (const {prepared, promotedBookId} of claimedTargets) {
        const approvedDoc: StoredStagedBookDoc = {
          ...prepared,
          status: 'approved',
          resolvedByUid: userId,
          resolvedAt: nowIso,
          promotedBookId,
          updatedAt: nowIso,
        };
        delete approvedDoc.duplicateMatch;

        const validatedWrite = stagedBookDocConverter.toFirestoreWrite(
          prepared.id,
          approvedDoc,
          'create',
          `/libraries/${libraryId}/stagedBooks/${prepared.id}`,
        );
        tx.set(stagedCol.doc(prepared.id), validatedWrite);
      }

      tx.update(
        libRef,
        buildValidatedLibraryPendingCountUpdate(libraryId, nextPendingCount),
      );

      return {claimedTargets, nextPendingCount};
    });

    if (claimResult.claimedTargets.length === 0) {
      return {
        approvedIds: [],
        promotedBooks: [],
        pendingStagedCount: claimResult.nextPendingCount,
      };
    }

    const operations = await Promise.all(
      claimResult.claimedTargets.map(
        async ({prepared: staged, promotedBookId}) => {
          const hasStagedBio = Boolean(
            typeof staged.authorBio === 'string' &&
            staged.authorBio.trim().length > 0,
          );
          const {canonicalAuthor, inheritedAuthorBio} =
            await resolveEstablishedLibraryAuthorAndBio({
              db,
              libraryId,
              incomingAuthor: staged.author,
              hasIncomingAuthorBio: hasStagedBio,
            });
          const resolvedBio = staged.authorBio || inheritedAuthorBio;

          const createData: Record<string, unknown> = {
            id: promotedBookId,
            title: staged.title,
            author: canonicalAuthor || staged.author,
            ...(staged.isbn ? {isbn: staged.isbn} : {}),
            ...(staged.coverUrl ? {coverUrl: staged.coverUrl} : {}),
            ...(staged.coverUrlRaw ? {coverUrlRaw: staged.coverUrlRaw} : {}),
            ...(staged.spineImageUrl
              ? {spineImageUrl: staged.spineImageUrl}
              : {}),
            ...(staged.pageCount ? {pageCount: staged.pageCount} : {}),
            ...(staged.publishedDate
              ? {publishedDate: staged.publishedDate}
              : {}),
            ...(staged.primaryGenre ? {primaryGenre: staged.primaryGenre} : {}),
            ...(staged.subgenres && staged.subgenres.length > 0
              ? {subgenres: staged.subgenres}
              : {}),
            ...(staged.isCustomPrimary !== undefined
              ? {isCustomPrimary: staged.isCustomPrimary}
              : {}),
            ...(staged.series ? {series: staged.series} : {}),
            ...(staged.format ? {format: staged.format} : {}),
            ...(staged.synopsis ? {synopsis: staged.synopsis} : {}),
            ...(resolvedBio ? {authorBio: resolvedBio} : {}),
            ...(staged.geoMetadata ? {geoMetadata: staged.geoMetadata} : {}),
            ...(staged.temporalMetadata
              ? {temporalMetadata: staged.temporalMetadata}
              : {}),
            ...(staged.targetReadingStatus &&
            staged.targetReadingStatus !== 'unset'
              ? {
                  readingStatus: staged.targetReadingStatus,
                  ...(staged.targetReadingStatus === 'finished'
                    ? {readMarker: 'bulk' as const}
                    : {}),
                }
              : {}),
          };

          return {
            type: 'create' as const,
            bookId: promotedBookId,
            data: createData,
          };
        },
      ),
    );

    // Phase 2: Promote claimed drafts into live `/books` outside the Firestore tx
    // (if promotion fails, restore the claimed drafts to `'pending'` in a compensating tx).
    let promotionEnrichmentJob: ApproveStagedBooksResult['enrichmentJob'];
    try {
      const batchResult = await batchUpsert(
        userId,
        {
          libraryId,
          operations,
          enrichOnCreate: true,
        },
        {allowAiFallback: options?.allowAiFallback},
      );
      promotionEnrichmentJob = batchResult.enrichmentJob;
    } catch (promoteErr: unknown) {
      await db
        .runTransaction(async rollbackTx => {
          const currentStagedSnap = await rollbackTx.get(
            stagedCol.where('status', '==', 'pending'),
          );
          let currentPending = 0;
          currentStagedSnap.forEach(docSnap => {
            const parsed = stagedBookDocConverter.fromFirestore(
              docSnap.id,
              docSnap.data() || {},
              `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
            );
            if (parsed.status === 'pending') {
              currentPending++;
            }
          });
          for (const {original} of claimResult.claimedTargets) {
            const restored = stagedBookDocConverter.toFirestoreWrite(
              original.id,
              original,
              'create',
              `/libraries/${libraryId}/stagedBooks/${original.id}`,
            );
            rollbackTx.set(stagedCol.doc(original.id), restored);
          }
          rollbackTx.update(
            libRef,
            buildValidatedLibraryPendingCountUpdate(
              libraryId,
              currentPending + claimResult.claimedTargets.length,
            ),
          );
        })
        .catch(() => undefined);
      throw promoteErr;
    }

    libraryMetadataCache.setPendingStagedCount(
      libraryId,
      claimResult.nextPendingCount,
    );

    const allocatedBookIds = claimResult.claimedTargets.map(
      t => t.promotedBookId,
    );
    const promotedBooksResults = await Promise.all(
      allocatedBookIds.map(bookId =>
        getBook(userId, libraryId, bookId).catch(() => null),
      ),
    );
    const promotedBooks = promotedBooksResults.filter(
      (b): b is Book => b !== null,
    );

    return {
      approvedIds: claimResult.claimedTargets.map(t => t.prepared.id),
      promotedBooks,
      ...(promotionEnrichmentJob
        ? {enrichmentJob: promotionEnrichmentJob}
        : {}),
      pendingStagedCount: claimResult.nextPendingCount,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[StagingService] Error approving staged books:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to approve staged books: ${errMsg}`,
    });
  }
}

/**
 * Rejects one or more pending staged books, keeping them in Recent History so curators
 * can restore accidentally dismissed drafts or clear history when ready.
 */
export async function rejectStagedBooks(
  userId: string,
  rawInput: RejectStagedBooksInput,
): Promise<RejectStagedBooksResult> {
  const input = validateIncomingApiData(
    rejectStagedBooksInputSchema,
    rawInput,
    {
      entity: 'RejectStagedBooksInput',
      operation: 'update',
    },
  );
  const libraryId = assertNonVirtualLibrary(input.libraryId);
  const targetIdSet = new Set(
    input.stagedBookIds.map(id => assertSafeDocId(id, 'stagedBookId')),
  );

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(libraryId);
    const stagedCol = libRef.collection('stagedBooks');

    const nowIso = new Date().toISOString();
    const txResult = await db.runTransaction(async tx => {
      const stagedSnap = await tx.get(
        stagedCol.where('status', '==', 'pending'),
      );
      const pendingDocs: StoredStagedBookDoc[] = [];
      stagedSnap.forEach(docSnap => {
        const parsed = stagedBookDocConverter.fromFirestore(
          docSnap.id,
          docSnap.data() || {},
          `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
        );
        if (parsed.status === 'pending') {
          pendingDocs.push(parsed);
        }
      });

      const pendingTargets = pendingDocs.filter(doc => targetIdSet.has(doc.id));
      const currentPendingTotal = pendingDocs.length;

      if (pendingTargets.length === 0) {
        return {
          rejectedIds: [] as string[],
          nextPendingCount: currentPendingTotal,
        };
      }

      const nextPendingCount = Math.max(
        0,
        currentPendingTotal - pendingTargets.length,
      );

      for (const staged of pendingTargets) {
        const rejectedDoc: StoredStagedBookDoc = {
          ...staged,
          status: 'rejected',
          resolvedByUid: userId,
          resolvedAt: nowIso,
          updatedAt: nowIso,
        };
        const validatedWrite = stagedBookDocConverter.toFirestoreWrite(
          staged.id,
          rejectedDoc,
          'create',
          `/libraries/${libraryId}/stagedBooks/${staged.id}`,
        );
        tx.set(stagedCol.doc(staged.id), validatedWrite);
      }

      tx.update(
        libRef,
        buildValidatedLibraryPendingCountUpdate(libraryId, nextPendingCount),
      );

      return {
        rejectedIds: pendingTargets.map(d => d.id),
        nextPendingCount,
      };
    });

    if (txResult.rejectedIds.length > 0) {
      libraryMetadataCache.setPendingStagedCount(
        libraryId,
        txResult.nextPendingCount,
      );
    }

    return {
      rejectedIds: txResult.rejectedIds,
      pendingStagedCount: txResult.nextPendingCount,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[StagingService] Error rejecting staged books:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to reject staged books: ${errMsg}`,
    });
  }
}

/**
 * Restores rejected staged books back to `'pending'` review status.
 */
export async function restoreStagedBooks(
  rawInput: RestoreStagedBooksInput,
): Promise<RestoreStagedBooksResult> {
  const input = validateIncomingApiData(
    restoreStagedBooksInputSchema,
    rawInput,
    {
      entity: 'RestoreStagedBooksInput',
      operation: 'update',
    },
  );
  const libraryId = assertNonVirtualLibrary(input.libraryId);
  const targetIdSet = new Set(
    input.stagedBookIds.map(id => assertSafeDocId(id, 'stagedBookId')),
  );

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(libraryId);
    const stagedCol = libRef.collection('stagedBooks');

    const targetRefs = Array.from(targetIdSet).map(id => stagedCol.doc(id));
    const targetSnaps =
      targetRefs.length > 0 ? await db.getAll(...targetRefs) : [];
    const targetProbes = targetSnaps
      .filter(s => s.exists)
      .map(s => {
        const parsed = stagedBookDocConverter.fromFirestore(
          s.id,
          s.data() || {},
          `/libraries/${libraryId}/stagedBooks/${s.id}`,
        );
        return {
          title: parsed.title,
          author: parsed.author,
          isbn: parsed.isbn,
          cleanIsbn: parsed.cleanIsbn,
          dedupeKey: parsed.dedupeKey,
        };
      });

    const liveCandidates = await loadTargetedLiveBookCandidates(
      db,
      libraryId,
      targetProbes,
    );

    const nowIso = new Date().toISOString();
    const txResult = await db.runTransaction(async tx => {
      const [pendingSnap, ...txTargetSnaps] = await Promise.all([
        tx.get(stagedCol.where('status', '==', 'pending')),
        ...targetRefs.map(ref => tx.get(ref)),
      ]);
      const pendingDocs: StoredStagedBookDoc[] = [];
      pendingSnap.forEach(docSnap => {
        pendingDocs.push(
          stagedBookDocConverter.fromFirestore(
            docSnap.id,
            docSnap.data() || {},
            `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
          ),
        );
      });

      const pendingCount = pendingDocs.length;
      const rejectedTargets: StoredStagedBookDoc[] = [];
      for (const docSnap of txTargetSnaps) {
        if (!docSnap.exists) {
          continue;
        }
        const parsed = stagedBookDocConverter.fromFirestore(
          docSnap.id,
          docSnap.data() || {},
          `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
        );
        if (parsed.status === 'rejected') {
          rejectedTargets.push(parsed);
        }
      }
      if (rejectedTargets.length === 0) {
        return {
          restoredIds: [] as string[],
          nextPendingCount: pendingCount,
        };
      }

      const nextPendingCount = pendingCount + rejectedTargets.length;
      const runningPool: DuplicateComparisonCandidate[] = [
        ...liveCandidates,
        ...pendingDocs.map(buildDuplicateComparisonCandidateFromStagedBook),
      ];

      for (const staged of rejectedTargets) {
        const duplicateMatch = matchStagedCandidateDuplicate(
          {
            excludeStagedId: staged.id,
            title: staged.title,
            author: staged.author,
            isbn: staged.isbn,
            cleanIsbn: staged.cleanIsbn,
            dedupeKey: staged.dedupeKey,
          },
          runningPool,
        );
        const restoredDoc: StoredStagedBookDoc = {
          ...staged,
          status: 'pending',
          updatedAt: nowIso,
          ...(duplicateMatch ? {duplicateMatch} : {}),
        };
        delete restoredDoc.resolvedAt;
        delete restoredDoc.resolvedByUid;
        delete restoredDoc.promotedBookId;
        if (!duplicateMatch) {
          delete restoredDoc.duplicateMatch;
        }

        const validatedWrite = stagedBookDocConverter.toFirestoreWrite(
          staged.id,
          restoredDoc,
          'create',
          `/libraries/${libraryId}/stagedBooks/${staged.id}`,
        );
        tx.set(stagedCol.doc(staged.id), validatedWrite);
        runningPool.push(
          buildDuplicateComparisonCandidateFromStagedBook(restoredDoc),
        );
      }

      tx.update(
        libRef,
        buildValidatedLibraryPendingCountUpdate(libraryId, nextPendingCount),
      );

      return {
        restoredIds: rejectedTargets.map(d => d.id),
        nextPendingCount,
      };
    });

    if (txResult.restoredIds.length > 0) {
      libraryMetadataCache.setPendingStagedCount(
        libraryId,
        txResult.nextPendingCount,
      );
    }

    return {
      restoredIds: txResult.restoredIds,
      pendingStagedCount: txResult.nextPendingCount,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[StagingService] Error restoring staged books:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to restore staged books: ${errMsg}`,
    });
  }
}

/**
 * Permanently clears resolved (`'approved'` and `'rejected'`) staged book drafts
 * from `/libraries/{libraryId}/stagedBooks`.
 */
export async function clearResolvedStagedBooks(
  rawInput: ClearResolvedStagedBooksInput,
): Promise<ClearResolvedStagedBooksResult> {
  const input = validateIncomingApiData(
    clearResolvedStagedBooksInputSchema,
    rawInput,
    {
      entity: 'ClearResolvedStagedBooksInput',
      operation: 'update',
    },
  );
  const libraryId = assertNonVirtualLibrary(input.libraryId);

  try {
    const db = getAdminDb();
    const stagedCol = db
      .collection('libraries')
      .doc(libraryId)
      .collection('stagedBooks');
    const stagedSnap = await stagedCol
      .where('status', 'in', ['approved', 'rejected'])
      .get();

    const refsToDelete: FirebaseFirestore.DocumentReference[] = [];
    stagedSnap.forEach(docSnap => {
      const parsed = stagedBookDocConverter.fromFirestore(
        docSnap.id,
        docSnap.data() || {},
        `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
      );
      if (parsed.status === 'approved' || parsed.status === 'rejected') {
        refsToDelete.push(docSnap.ref);
      }
    });

    const pendingStagedCount = await countPendingStagedBooks(db, libraryId);
    if (refsToDelete.length === 0) {
      return {deletedCount: 0, pendingStagedCount};
    }

    const BATCH_LIMIT = 400;
    let batch = db.batch();
    let ops = 0;
    for (const ref of refsToDelete) {
      batch.delete(ref);
      ops++;
      if (ops >= BATCH_LIMIT) {
        await batch.commit();
        batch = db.batch();
        ops = 0;
      }
    }
    if (ops > 0) {
      await batch.commit();
    }

    return {deletedCount: refsToDelete.length, pendingStagedCount};
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[StagingService] Error clearing resolved staged books:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to clear resolved staged books: ${errMsg}`,
    });
  }
}
