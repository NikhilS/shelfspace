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
import {BookService} from '../book';
import {assertSafeDocId} from '../book/bookWriteIds';
import {formatFirestoreAdminError, getAdminDb} from '../firebaseAdmin';
import {LibraryMetadataCache} from '../library/libraryMetadataCache';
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
  loadLibraryDuplicatePool,
  type ApproveStagedBooksResult,
  type ClearResolvedStagedBooksResult,
  type RejectStagedBooksResult,
  type RestoreStagedBooksResult,
} from './stagingHelpers';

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

    const stagedSnap = await stagedCol.get();
    const allStagedDocs: StoredStagedBookDoc[] = [];
    stagedSnap.forEach(docSnap => {
      allStagedDocs.push(
        stagedBookDocConverter.fromFirestore(
          docSnap.id,
          docSnap.data() || {},
          `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
        ),
      );
    });

    const pendingTargets = allStagedDocs.filter(
      doc => targetIdSet.has(doc.id) && doc.status === 'pending',
    );
    const currentPendingTotal = allStagedDocs.filter(
      doc => doc.status === 'pending',
    ).length;

    if (pendingTargets.length === 0) {
      return {
        approvedIds: [],
        promotedBooks: [],
        pendingStagedCount: currentPendingTotal,
      };
    }

    const nowIso = new Date().toISOString();
    const preparedTargets = pendingTargets.map(doc => {
      const override = input.overridesById?.[doc.id];
      return override
        ? applyEditableFieldsToStagedDoc(doc, override, nowIso)
        : doc;
    });

    const allocatedBookIds = preparedTargets.map(
      () => libRef.collection('books').doc().id,
    );

    const operations = preparedTargets.map((staged, idx) => {
      const promotedBookId = allocatedBookIds[idx];
      const createData: Record<string, unknown> = {
        id: promotedBookId,
        title: staged.title,
        author: staged.author,
        ...(staged.isbn ? {isbn: staged.isbn} : {}),
        ...(staged.coverUrl ? {coverUrl: staged.coverUrl} : {}),
        ...(staged.coverUrlRaw ? {coverUrlRaw: staged.coverUrlRaw} : {}),
        ...(staged.spineImageUrl ? {spineImageUrl: staged.spineImageUrl} : {}),
        ...(staged.pageCount ? {pageCount: staged.pageCount} : {}),
        ...(staged.publishedDate ? {publishedDate: staged.publishedDate} : {}),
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
        ...(staged.authorBio ? {authorBio: staged.authorBio} : {}),
        ...(staged.geoMetadata ? {geoMetadata: staged.geoMetadata} : {}),
        ...(staged.temporalMetadata
          ? {temporalMetadata: staged.temporalMetadata}
          : {}),
        ...(staged.targetReadingStatus && staged.targetReadingStatus !== 'unset'
          ? {readingStatus: staged.targetReadingStatus}
          : {}),
      };

      return {
        type: 'create' as const,
        bookId: promotedBookId,
        data: createData,
      };
    });

    await BookService.batchUpsert(
      userId,
      {
        libraryId,
        operations,
        enrichOnCreate: true,
      },
      {allowAiFallback: options?.allowAiFallback},
    );

    const nextPendingCount = Math.max(
      0,
      currentPendingTotal - preparedTargets.length,
    );

    const batch = db.batch();
    for (let i = 0; i < preparedTargets.length; i++) {
      const staged = preparedTargets[i];
      const promotedBookId = allocatedBookIds[i];
      const approvedDoc: StoredStagedBookDoc = {
        ...staged,
        status: 'approved',
        resolvedByUid: userId,
        resolvedAt: nowIso,
        promotedBookId,
        updatedAt: nowIso,
      };
      delete approvedDoc.duplicateMatch;

      const validatedWrite = stagedBookDocConverter.toFirestoreWrite(
        staged.id,
        approvedDoc,
        'create',
        `/libraries/${libraryId}/stagedBooks/${staged.id}`,
      );
      batch.set(stagedCol.doc(staged.id), validatedWrite);
    }

    batch.update(
      libRef,
      buildValidatedLibraryPendingCountUpdate(libraryId, nextPendingCount),
    );
    await batch.commit();

    LibraryMetadataCache.setPendingStagedCount(libraryId, nextPendingCount);

    const promotedBooksResults = await Promise.all(
      allocatedBookIds.map(bookId =>
        BookService.getBook(userId, libraryId, bookId).catch(() => null),
      ),
    );
    const promotedBooks = promotedBooksResults.filter(
      (b): b is Book => b !== null,
    );

    return {
      approvedIds: preparedTargets.map(d => d.id),
      promotedBooks,
      pendingStagedCount: nextPendingCount,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    console.error('[StagingService] Error approving staged books:', errMsg);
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

    const stagedSnap = await stagedCol.get();
    const allStagedDocs: StoredStagedBookDoc[] = [];
    stagedSnap.forEach(docSnap => {
      allStagedDocs.push(
        stagedBookDocConverter.fromFirestore(
          docSnap.id,
          docSnap.data() || {},
          `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
        ),
      );
    });

    const pendingTargets = allStagedDocs.filter(
      doc => targetIdSet.has(doc.id) && doc.status === 'pending',
    );
    const currentPendingTotal = allStagedDocs.filter(
      doc => doc.status === 'pending',
    ).length;

    if (pendingTargets.length === 0) {
      return {
        rejectedIds: [],
        pendingStagedCount: currentPendingTotal,
      };
    }

    const nowIso = new Date().toISOString();
    const nextPendingCount = Math.max(
      0,
      currentPendingTotal - pendingTargets.length,
    );

    const batch = db.batch();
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
      batch.set(stagedCol.doc(staged.id), validatedWrite);
    }

    batch.update(
      libRef,
      buildValidatedLibraryPendingCountUpdate(libraryId, nextPendingCount),
    );
    await batch.commit();

    LibraryMetadataCache.setPendingStagedCount(libraryId, nextPendingCount);

    return {
      rejectedIds: pendingTargets.map(d => d.id),
      pendingStagedCount: nextPendingCount,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    console.error('[StagingService] Error rejecting staged books:', errMsg);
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
  _userId: string,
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

    const {liveCandidates, allStagedDocs, pendingCount} =
      await loadLibraryDuplicatePool(db, libraryId);

    const rejectedTargets = allStagedDocs.filter(
      doc => targetIdSet.has(doc.id) && doc.status === 'rejected',
    );
    if (rejectedTargets.length === 0) {
      return {
        restoredIds: [],
        pendingStagedCount: pendingCount,
      };
    }

    const nowIso = new Date().toISOString();
    const nextPendingCount = pendingCount + rejectedTargets.length;
    const runningPool: DuplicateComparisonCandidate[] = [
      ...liveCandidates,
      ...allStagedDocs
        .filter(d => d.status === 'pending')
        .map(buildDuplicateComparisonCandidateFromStagedBook),
    ];

    const batch = db.batch();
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
      batch.set(stagedCol.doc(staged.id), validatedWrite);
      runningPool.push(
        buildDuplicateComparisonCandidateFromStagedBook(restoredDoc),
      );
    }

    batch.update(
      libRef,
      buildValidatedLibraryPendingCountUpdate(libraryId, nextPendingCount),
    );
    await batch.commit();

    LibraryMetadataCache.setPendingStagedCount(libraryId, nextPendingCount);

    return {
      restoredIds: rejectedTargets.map(d => d.id),
      pendingStagedCount: nextPendingCount,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    console.error('[StagingService] Error restoring staged books:', errMsg);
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
  _userId: string,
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
    const stagedSnap = await stagedCol.get();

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

    if (refsToDelete.length === 0) {
      return {deletedCount: 0};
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

    return {deletedCount: refsToDelete.length};
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    console.error(
      '[StagingService] Error clearing resolved staged books:',
      errMsg,
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to clear resolved staged books: ${errMsg}`,
    });
  }
}
