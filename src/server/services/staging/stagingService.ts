import {TRPCError} from '@trpc/server';
import {validateIncomingApiData} from '../../../schemas/common';
import {
  listStagedBooksInputSchema,
  stageBooksInputSchema,
  updateStagedBookInputSchema,
  type ListStagedBooksInput,
  type StageBooksInput,
  type StoredStagedBookDoc,
  type UpdateStagedBookInput,
} from '../../../schemas/staging';
import {assertSafeDocId} from '../book/bookWriteIds';
import {formatFirestoreAdminError, getAdminDb} from '../firebaseAdmin';
import {LibraryMetadataCache} from '../library/libraryMetadataCache';
import {stagedBookDocConverter} from './stagedBookConverter';
import {
  buildDuplicateComparisonCandidateFromStagedBook,
  enrichStagedBookInputs,
  matchStagedCandidateDuplicate,
  type DuplicateComparisonCandidate,
} from './stagingEnricher';
import {
  applyEditableFieldsToStagedDoc,
  assertNonVirtualLibrary,
  buildValidatedLibraryPendingCountUpdate,
  loadLibraryDuplicatePool,
  syncLibraryPendingStagedCount,
  type ApproveStagedBooksResult,
  type ClearResolvedStagedBooksResult,
  type ListStagedBooksResult,
  type RejectStagedBooksResult,
  type RestoreStagedBooksResult,
  type StageBooksResult,
  type StagedQueueCounts,
} from './stagingHelpers';
import {
  approveStagedBooks,
  clearResolvedStagedBooks,
  rejectStagedBooks,
  restoreStagedBooks,
} from './stagingResolution';

/**
 * Stage one or more draft/suggested books into `/libraries/{libraryId}/stagedBooks`.
 * Designed as the single shared ingestion funnel for both internal UI tools (`source: 'ui'`)
 * and external OAuth 2.0 ingestion workflows (`source: 'api'`).
 */
export async function stageBooks(
  userId: string,
  userName: string | undefined,
  rawInput: StageBooksInput,
  options?: {allowAiFallback?: boolean},
): Promise<StageBooksResult> {
  const input = validateIncomingApiData(stageBooksInputSchema, rawInput, {
    entity: 'StageBooksInput',
    operation: 'create',
  });
  const libraryId = assertNonVirtualLibrary(input.libraryId);

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(libraryId);
    const stagedCol = libRef.collection('stagedBooks');

    const {liveCandidates, allStagedDocs, pendingCount} =
      await loadLibraryDuplicatePool(db, libraryId);

    const existingByExternalId = new Map<string, StoredStagedBookDoc>();
    for (const doc of allStagedDocs) {
      if (doc.sourceExternalId) {
        existingByExternalId.set(doc.sourceExternalId, doc);
      }
    }

    const returnedDocs: StoredStagedBookDoc[] = [];
    const itemsToCreate: Array<{
      inputIndex: number;
      rawItem: (typeof input.books)[number];
    }> = [];
    const seenBatchExternalIds = new Set<string>();
    let deduplicatedCount = 0;

    for (let i = 0; i < input.books.length; i++) {
      const item = input.books[i];
      const extId = item.sourceExternalId?.trim();
      if (extId) {
        const existingDoc = existingByExternalId.get(extId);
        if (existingDoc) {
          returnedDocs.push(existingDoc);
          deduplicatedCount++;
          continue;
        }
        if (seenBatchExternalIds.has(extId)) {
          deduplicatedCount++;
          continue;
        }
        seenBatchExternalIds.add(extId);
      }
      itemsToCreate.push({inputIndex: i, rawItem: item});
    }

    if (itemsToCreate.length === 0) {
      return {
        staged: returnedDocs,
        deduplicatedCount,
        pendingStagedCount: pendingCount,
      };
    }

    const enrichedDrafts = await enrichStagedBookInputs(
      itemsToCreate.map(entry => entry.rawItem),
      {
        autoEnrich: input.autoEnrich,
        allowAiFallback: options?.allowAiFallback,
        defaultSourceLabel: input.sourceLabel,
      },
    );

    const runningComparisonPool: DuplicateComparisonCandidate[] = [
      ...liveCandidates,
      ...allStagedDocs
        .filter(d => d.status === 'pending')
        .map(buildDuplicateComparisonCandidateFromStagedBook),
    ];

    const baseMs = Date.now();
    const newlyCreatedDocs: StoredStagedBookDoc[] = [];

    const BATCH_LIMIT = 400;
    let batch = db.batch();
    let batchOps = 0;

    for (let i = 0; i < enrichedDrafts.length; i++) {
      const draft = enrichedDrafts[i];
      const rawItem = itemsToCreate[i].rawItem;
      const docRef = rawItem.id
        ? stagedCol.doc(assertSafeDocId(rawItem.id, 'stagedBookId'))
        : stagedCol.doc();
      const docId = docRef.id;
      const timestampIso = new Date(baseMs + i).toISOString();

      const duplicateMatch = matchStagedCandidateDuplicate(
        {
          excludeStagedId: docId,
          title: draft.title,
          author: draft.author,
          isbn: draft.isbn,
          cleanIsbn: draft.cleanIsbn,
          dedupeKey: draft.dedupeKey,
        },
        runningComparisonPool,
      );

      const docPayload: StoredStagedBookDoc = {
        id: docId,
        title: draft.title,
        author: draft.author,
        ...(draft.isbn ? {isbn: draft.isbn} : {}),
        ...(draft.cleanIsbn ? {cleanIsbn: draft.cleanIsbn} : {}),
        ...(draft.dedupeKey ? {dedupeKey: draft.dedupeKey} : {}),
        ...(draft.coverUrl ? {coverUrl: draft.coverUrl} : {}),
        ...(draft.coverUrlRaw ? {coverUrlRaw: draft.coverUrlRaw} : {}),
        ...(draft.spineImageUrl ? {spineImageUrl: draft.spineImageUrl} : {}),
        ...(draft.pageCount ? {pageCount: draft.pageCount} : {}),
        ...(draft.publishedDate ? {publishedDate: draft.publishedDate} : {}),
        ...(draft.primaryGenre !== undefined
          ? {primaryGenre: draft.primaryGenre}
          : {}),
        ...(draft.subgenres && draft.subgenres.length > 0
          ? {subgenres: draft.subgenres}
          : {}),
        ...(draft.isCustomPrimary !== undefined
          ? {isCustomPrimary: draft.isCustomPrimary}
          : {}),
        ...(draft.series !== undefined ? {series: draft.series} : {}),
        ...(draft.format ? {format: draft.format} : {}),
        ...(draft.synopsis !== undefined ? {synopsis: draft.synopsis} : {}),
        ...(draft.authorBio !== undefined ? {authorBio: draft.authorBio} : {}),
        ...(draft.geoMetadata !== undefined
          ? {geoMetadata: draft.geoMetadata}
          : {}),
        ...(draft.temporalMetadata !== undefined
          ? {temporalMetadata: draft.temporalMetadata}
          : {}),
        ...(draft.coverCandidates
          ? {coverCandidates: draft.coverCandidates}
          : {}),
        ...(draft.sources ? {sources: draft.sources} : {}),
        ...(draft.fieldSources ? {fieldSources: draft.fieldSources} : {}),
        ...(draft.skippedProviders
          ? {skippedProviders: draft.skippedProviders}
          : {}),
        ...(draft.targetReadingStatus && draft.targetReadingStatus !== 'unset'
          ? {targetReadingStatus: draft.targetReadingStatus}
          : {}),
        status: 'pending',
        source: input.source,
        ...(draft.sourceLabel ? {sourceLabel: draft.sourceLabel} : {}),
        ...(rawItem.sourceExternalId
          ? {sourceExternalId: rawItem.sourceExternalId.trim()}
          : {}),
        enrichmentStatus: draft.enrichmentStatus,
        ...(duplicateMatch ? {duplicateMatch} : {}),
        stagedByUid: userId,
        ...(userName && userName.trim().length > 0
          ? {stagedByName: userName.trim().slice(0, 200)}
          : {}),
        createdAt: timestampIso,
        updatedAt: timestampIso,
      };

      const validatedWrite = stagedBookDocConverter.toFirestoreWrite(
        docId,
        docPayload,
        'create',
        `/libraries/${libraryId}/stagedBooks/${docId}`,
      );

      batch.set(docRef, validatedWrite);
      batchOps++;

      newlyCreatedDocs.push(docPayload);
      runningComparisonPool.push(
        buildDuplicateComparisonCandidateFromStagedBook(docPayload),
      );

      if (batchOps >= BATCH_LIMIT) {
        await batch.commit();
        batch = db.batch();
        batchOps = 0;
      }
    }

    const nextPendingCount = pendingCount + newlyCreatedDocs.length;
    batch.update(
      libRef,
      buildValidatedLibraryPendingCountUpdate(libraryId, nextPendingCount),
    );
    batchOps++;

    if (batchOps > 0) {
      await batch.commit();
    }

    LibraryMetadataCache.setPendingStagedCount(libraryId, nextPendingCount);

    return {
      staged: [...newlyCreatedDocs, ...returnedDocs],
      deduplicatedCount,
      pendingStagedCount: nextPendingCount,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    console.error('[StagingService] Error staging books:', errMsg);
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to stage books: ${errMsg}`,
    });
  }
}

/**
 * Lists staged books for a library, refreshing duplicate warnings on pending items
 * against live library books and self-reconciling `pendingStagedCount` if needed.
 */
export async function listStagedBooks(
  _userId: string,
  rawInput: ListStagedBooksInput,
): Promise<ListStagedBooksResult> {
  const input = validateIncomingApiData(listStagedBooksInputSchema, rawInput, {
    entity: 'ListStagedBooksInput',
    operation: 'read',
  });
  const libraryId = assertNonVirtualLibrary(input.libraryId);

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(libraryId);
    const [libSnap, pool] = await Promise.all([
      libRef.get(),
      loadLibraryDuplicatePool(db, libraryId),
    ]);

    if (!libSnap.exists) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: `Library '${libraryId}' not found`,
      });
    }

    const pendingDocs = pool.allStagedDocs.filter(d => d.status === 'pending');
    const comparisonPool: DuplicateComparisonCandidate[] = [
      ...pool.liveCandidates,
      ...pendingDocs.map(buildDuplicateComparisonCandidateFromStagedBook),
    ];

    const refreshedDocs: StoredStagedBookDoc[] = pool.allStagedDocs.map(doc => {
      if (doc.status !== 'pending') {
        return doc;
      }
      const liveMatch = matchStagedCandidateDuplicate(
        {
          excludeStagedId: doc.id,
          title: doc.title,
          author: doc.author,
          isbn: doc.isbn,
          cleanIsbn: doc.cleanIsbn,
          dedupeKey: doc.dedupeKey,
        },
        comparisonPool,
      );
      return {
        ...doc,
        duplicateMatch: liveMatch,
      };
    });

    refreshedDocs.sort((a, b) => {
      const timeCmp = b.createdAt.localeCompare(a.createdAt);
      if (timeCmp !== 0) {
        return timeCmp;
      }
      return b.id.localeCompare(a.id);
    });

    const counts: StagedQueueCounts = {
      pending: 0,
      duplicates: 0,
      approved: 0,
      rejected: 0,
    };
    for (const doc of refreshedDocs) {
      if (doc.status === 'pending') {
        counts.pending++;
        if (doc.duplicateMatch) {
          counts.duplicates++;
        }
      } else if (doc.status === 'approved') {
        counts.approved++;
      } else if (doc.status === 'rejected') {
        counts.rejected++;
      }
    }

    const libRaw = (libSnap.data() || {}) as Record<string, unknown>;
    const storedPendingCount =
      typeof libRaw.pendingStagedCount === 'number'
        ? Math.floor(libRaw.pendingStagedCount)
        : 0;
    if (storedPendingCount !== counts.pending) {
      await syncLibraryPendingStagedCount(db, libraryId, counts.pending);
    }

    const filtered =
      input.status === 'all'
        ? refreshedDocs
        : refreshedDocs.filter(d => d.status === input.status);

    return {
      items: filtered.slice(0, input.limit),
      counts,
      pendingStagedCount: counts.pending,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    console.error('[StagingService] Error listing staged books:', errMsg);
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to load staged books: ${errMsg}`,
    });
  }
}

/**
 * Updates editable metadata fields on a pending staged book draft and recomputes
 * its duplicate warning against live shelf books and pending peers.
 */
export async function updateStagedBook(
  _userId: string,
  rawInput: UpdateStagedBookInput,
): Promise<{stagedBook: StoredStagedBookDoc}> {
  const input = validateIncomingApiData(updateStagedBookInputSchema, rawInput, {
    entity: 'UpdateStagedBookInput',
    operation: 'update',
  });
  const libraryId = assertNonVirtualLibrary(input.libraryId);
  const stagedBookId = assertSafeDocId(input.stagedBookId, 'stagedBookId');

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(libraryId);
    const stagedRef = libRef.collection('stagedBooks').doc(stagedBookId);

    const {liveCandidates, allStagedDocs} = await loadLibraryDuplicatePool(
      db,
      libraryId,
    );
    const existing = allStagedDocs.find(d => d.id === stagedBookId);
    if (!existing) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: 'Staged book not found.',
      });
    }
    if (existing.status !== 'pending') {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'Only pending staged books can be edited.',
      });
    }

    const nowIso = new Date().toISOString();
    const updatedBase = applyEditableFieldsToStagedDoc(
      existing,
      input.updates,
      nowIso,
    );

    const comparisonPool: DuplicateComparisonCandidate[] = [
      ...liveCandidates,
      ...allStagedDocs
        .filter(d => d.status === 'pending' && d.id !== stagedBookId)
        .map(buildDuplicateComparisonCandidateFromStagedBook),
    ];
    const duplicateMatch = matchStagedCandidateDuplicate(
      {
        excludeStagedId: stagedBookId,
        title: updatedBase.title,
        author: updatedBase.author,
        isbn: updatedBase.isbn,
        cleanIsbn: updatedBase.cleanIsbn,
        dedupeKey: updatedBase.dedupeKey,
      },
      comparisonPool,
    );

    const finalDoc: StoredStagedBookDoc = {
      ...updatedBase,
      ...(duplicateMatch ? {duplicateMatch} : {}),
    };
    if (!duplicateMatch) {
      delete finalDoc.duplicateMatch;
    }

    const validatedWrite = stagedBookDocConverter.toFirestoreWrite(
      stagedBookId,
      finalDoc,
      'create',
      `/libraries/${libraryId}/stagedBooks/${stagedBookId}`,
    );
    await stagedRef.set(validatedWrite);

    return {stagedBook: finalDoc};
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    console.error('[StagingService] Error updating staged book:', errMsg);
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to update staged book: ${errMsg}`,
    });
  }
}

export {
  approveStagedBooks,
  clearResolvedStagedBooks,
  rejectStagedBooks,
  restoreStagedBooks,
  type ApproveStagedBooksResult,
  type ClearResolvedStagedBooksResult,
  type ListStagedBooksResult,
  type RejectStagedBooksResult,
  type RestoreStagedBooksResult,
  type StageBooksResult,
  type StagedQueueCounts,
};
