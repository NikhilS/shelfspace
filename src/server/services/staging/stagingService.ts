import {TRPCError} from '@trpc/server';
import {
  applyUpdateMask,
  decodeOffsetPageToken,
  encodeOffsetPageToken,
} from '../../../schemas/aip';
import {validateIncomingApiData} from '../../../schemas/common';
import {
  batchUpdateStagedBooksInputSchema,
  listStagedBooksInputSchema,
  stageBooksInputSchema,
  updateStagedBookInputSchema,
  type BatchUpdateStagedBooksInput,
  type ListStagedBooksInput,
  type StageBooksInput,
  type StoredStagedBookDoc,
  type UpdateStagedBookInput,
} from '../../../schemas/staging';
import {assertSafeDocId} from '../book';
import {formatFirestoreAdminError, getAdminDb} from '../firebaseAdmin';
import {libraryMetadataCache} from '../library';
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
  countPendingStagedBooks,
  loadLibraryDuplicatePool,
  loadStagedDocsByExternalIds,
  loadTargetedLiveBookCandidates,
  type ApproveStagedBooksResult,
  type BatchUpdateStagedBooksResult,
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
import {serverLogger} from '../../logging/logger';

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

    const incomingExternalIds = input.books
      .map(item => item.sourceExternalId?.trim())
      .filter((id): id is string => Boolean(id));

    const existingByExternalId = await loadStagedDocsByExternalIds(
      db,
      libraryId,
      incomingExternalIds,
    );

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
      const pendingCount = await countPendingStagedBooks(db, libraryId);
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

    // Indexed lookup against `/books` strictly for incoming ISBNs / dedupeKeys / tokens (0 full-collection scans)
    const liveCandidates = await loadTargetedLiveBookCandidates(
      db,
      libraryId,
      enrichedDrafts.map(draft => ({
        title: draft.title,
        author: draft.author,
        isbn: draft.isbn,
        cleanIsbn: draft.cleanIsbn,
        dedupeKey: draft.dedupeKey,
      })),
    );

    const baseMs = Date.now();
    const createExternalIds = Array.from(seenBatchExternalIds);

    // Commit staged drafts, external-ID dedupe checks, and `pendingStagedCount` atomically
    // inside a Firestore transaction querying ONLY pending staged docs + incoming external IDs.
    const txOutcome = await db.runTransaction(async tx => {
      const pendingQuery = stagedCol.where('status', '==', 'pending');
      const extIdQueries: FirebaseFirestore.Query[] = [];
      for (let i = 0; i < createExternalIds.length; i += 30) {
        extIdQueries.push(
          stagedCol.where(
            'sourceExternalId',
            'in',
            createExternalIds.slice(i, i + 30),
          ),
        );
      }

      const [libSnap, pendingStagedSnap, ...extSnaps] = await Promise.all([
        tx.get(libRef),
        tx.get(pendingQuery),
        ...extIdQueries.map(q => tx.get(q)),
      ]);
      if (!libSnap.exists) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: `Library '${libraryId}' not found`,
        });
      }

      const txPendingDocs: StoredStagedBookDoc[] = [];
      const txExistingByExternalId = new Map<string, StoredStagedBookDoc>();

      pendingStagedSnap.forEach(docSnap => {
        const parsed = stagedBookDocConverter.fromFirestore(
          docSnap.id,
          docSnap.data() || {},
          `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
        );
        txPendingDocs.push(parsed);
        if (parsed.sourceExternalId) {
          txExistingByExternalId.set(parsed.sourceExternalId, parsed);
        }
      });

      for (const extSnap of extSnaps) {
        extSnap.forEach(docSnap => {
          const parsed = stagedBookDocConverter.fromFirestore(
            docSnap.id,
            docSnap.data() || {},
            `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
          );
          if (parsed.sourceExternalId) {
            txExistingByExternalId.set(parsed.sourceExternalId, parsed);
          }
        });
      }

      const txLivePendingCount = txPendingDocs.length;
      const runningComparisonPool: DuplicateComparisonCandidate[] = [
        ...liveCandidates,
        ...txPendingDocs.map(buildDuplicateComparisonCandidateFromStagedBook),
      ];

      const txCreatedDocs: StoredStagedBookDoc[] = [];
      const txDedupedDocs: StoredStagedBookDoc[] = [];
      let txDeduplicatedDelta = 0;

      for (let i = 0; i < enrichedDrafts.length; i++) {
        const draft = enrichedDrafts[i];
        const rawItem = itemsToCreate[i].rawItem;
        const extId = rawItem.sourceExternalId?.trim();
        if (extId) {
          const existingInTx = txExistingByExternalId.get(extId);
          if (existingInTx) {
            txDedupedDocs.push(existingInTx);
            txDeduplicatedDelta++;
            continue;
          }
        }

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
          ...(draft.authorBio !== undefined
            ? {authorBio: draft.authorBio}
            : {}),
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
          ...(extId ? {sourceExternalId: extId} : {}),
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

        tx.create(docRef, validatedWrite);
        txCreatedDocs.push(docPayload);
        if (extId) {
          txExistingByExternalId.set(extId, docPayload);
        }
        runningComparisonPool.push(
          buildDuplicateComparisonCandidateFromStagedBook(docPayload),
        );
      }

      const nextPending = txLivePendingCount + txCreatedDocs.length;
      if (txCreatedDocs.length > 0) {
        tx.update(
          libRef,
          buildValidatedLibraryPendingCountUpdate(libraryId, nextPending),
        );
      }

      return {
        createdDocs: txCreatedDocs,
        dedupedDocs: txDedupedDocs,
        deduplicatedDelta: txDeduplicatedDelta,
        nextPendingCount: nextPending,
      };
    });

    libraryMetadataCache.setPendingStagedCount(
      libraryId,
      txOutcome.nextPendingCount,
    );

    return {
      staged: [
        ...txOutcome.createdDocs,
        ...txOutcome.dedupedDocs,
        ...returnedDocs,
      ],
      deduplicatedCount: deduplicatedCount + txOutcome.deduplicatedDelta,
      pendingStagedCount: txOutcome.nextPendingCount,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error({err: errMsg}, '[StagingService] Error staging books:');
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to stage books: ${errMsg}`,
    });
  }
}

/**
 * Lists staged books for a library (strictly read-only), computing live duplicate
 * warnings against library books without mutating Firestore.
 */
export async function listStagedBooks(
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
      loadLibraryDuplicatePool(db, libraryId, undefined, {
        statusFilter: input.status,
        resolvedLimit: 500,
      }),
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
      approved: pool.approvedCount,
      rejected: pool.rejectedCount,
    };
    for (const doc of refreshedDocs) {
      if (doc.status === 'pending') {
        counts.pending++;
        if (doc.duplicateMatch) {
          counts.duplicates++;
        }
      }
    }

    const filtered =
      input.status === 'all'
        ? refreshedDocs
        : refreshedDocs.filter(d => d.status === input.status);

    const decodedOffset = input.pageToken
      ? decodeOffsetPageToken(input.pageToken)
      : 0;
    if (decodedOffset === null) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'Invalid pageToken',
      });
    }
    const startOffset = decodedOffset;
    const pageItems = filtered.slice(startOffset, startOffset + input.pageSize);
    const nextOffset = startOffset + pageItems.length;
    const nextPageToken =
      nextOffset < filtered.length
        ? encodeOffsetPageToken(nextOffset)
        : undefined;

    return {
      items: pageItems,
      counts,
      pendingStagedCount: counts.pending,
      ...(nextPageToken ? {nextPageToken} : {}),
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    serverLogger.error(
      {err: errMsg},
      '[StagingService] Error listing staged books:',
    );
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
    const [existingSnap, pendingPeerSnap] = await Promise.all([
      stagedRef.get(),
      libRef.collection('stagedBooks').where('status', '==', 'pending').get(),
    ]);
    if (!existingSnap.exists) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: 'Staged book not found.',
      });
    }
    const existing = stagedBookDocConverter.fromFirestore(
      existingSnap.id,
      existingSnap.data() || {},
      `/libraries/${libraryId}/stagedBooks/${stagedBookId}`,
    );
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

    const liveCandidates = await loadTargetedLiveBookCandidates(db, libraryId, [
      {
        title: updatedBase.title,
        author: updatedBase.author,
        isbn: updatedBase.isbn,
        cleanIsbn: updatedBase.cleanIsbn,
        dedupeKey: updatedBase.dedupeKey,
      },
    ]);

    const pendingPeers: StoredStagedBookDoc[] = [];
    pendingPeerSnap.forEach(docSnap => {
      if (docSnap.id !== stagedBookId) {
        pendingPeers.push(
          stagedBookDocConverter.fromFirestore(
            docSnap.id,
            docSnap.data() || {},
            `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
          ),
        );
      }
    });

    const comparisonPool: DuplicateComparisonCandidate[] = [
      ...liveCandidates,
      ...pendingPeers.map(buildDuplicateComparisonCandidateFromStagedBook),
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
    serverLogger.error(
      {err: errMsg},
      '[StagingService] Error updating staged book:',
    );
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to update staged book: ${errMsg}`,
    });
  }
}

/**
 * AIP-234 unified batch update for staged book drafts (`stagedBooks.batchUpdate`):
 * supports status transitions (`'rejected'` / `'pending'`) and masked field edits in one RPC.
 */
export async function batchUpdateStagedBooks(
  userId: string,
  rawInput: BatchUpdateStagedBooksInput,
): Promise<BatchUpdateStagedBooksResult> {
  const input = validateIncomingApiData(
    batchUpdateStagedBooksInputSchema,
    rawInput,
    {
      entity: 'BatchUpdateStagedBooksInput',
      operation: 'update',
    },
  );
  const libraryId = assertNonVirtualLibrary(input.libraryId);

  const rejectIds: string[] = [];
  const restoreIds: string[] = [];
  const fieldEditItems: Array<{
    stagedBookId: string;
    updates: NonNullable<(typeof input.items)[number]['updates']>;
  }> = [];

  for (const item of input.items) {
    if (item.updates) {
      const masked = applyUpdateMask(item.updates, item.updateMask);
      if (item.status === 'pending') {
        restoreIds.push(item.stagedBookId);
      }
      fieldEditItems.push({
        stagedBookId: item.stagedBookId,
        updates: masked,
      });
      if (item.status === 'rejected') {
        rejectIds.push(item.stagedBookId);
      }
    } else if (item.status === 'rejected') {
      rejectIds.push(item.stagedBookId);
    } else if (item.status === 'pending') {
      restoreIds.push(item.stagedBookId);
    }
  }

  let latestPendingCount: number | undefined;
  if (restoreIds.length > 0) {
    const res = await restoreStagedBooks({
      libraryId,
      stagedBookIds: Array.from(new Set(restoreIds)),
    });
    latestPendingCount = res.pendingStagedCount;
  }

  const editedById = new Map<string, StoredStagedBookDoc>();
  for (const edit of fieldEditItems) {
    const res = await updateStagedBook({
      libraryId,
      stagedBookId: edit.stagedBookId,
      updates: edit.updates,
    });
    editedById.set(edit.stagedBookId, res.stagedBook);
  }

  if (rejectIds.length > 0) {
    const res = await rejectStagedBooks(userId, {
      libraryId,
      stagedBookIds: Array.from(new Set(rejectIds)),
    });
    latestPendingCount = res.pendingStagedCount;
    editedById.clear();
  }

  const db = getAdminDb();
  const stagedCol = db
    .collection('libraries')
    .doc(libraryId)
    .collection('stagedBooks');
  const uniqueTargetIds = Array.from(
    new Set(
      input.items.map(i => assertSafeDocId(i.stagedBookId, 'stagedBookId')),
    ),
  );
  const missingIds = uniqueTargetIds.filter(id => !editedById.has(id));
  if (missingIds.length > 0) {
    const snaps = await db.getAll(...missingIds.map(id => stagedCol.doc(id)));
    for (const snap of snaps) {
      if (snap?.exists) {
        editedById.set(
          snap.id,
          stagedBookDocConverter.fromFirestore(
            snap.id,
            snap.data() || {},
            `/libraries/${libraryId}/stagedBooks/${snap.id}`,
          ),
        );
      }
    }
  }

  const pendingStagedCount =
    latestPendingCount !== undefined
      ? latestPendingCount
      : await countPendingStagedBooks(db, libraryId);

  const stagedBooks = uniqueTargetIds
    .map(id => editedById.get(id))
    .filter((doc): doc is StoredStagedBookDoc => Boolean(doc));

  return {
    stagedBooks,
    pendingStagedCount,
  };
}

export {
  approveStagedBooks,
  clearResolvedStagedBooks,
  rejectStagedBooks,
  restoreStagedBooks,
  type ApproveStagedBooksResult,
  type BatchUpdateStagedBooksResult,
  type ClearResolvedStagedBooksResult,
  type ListStagedBooksResult,
  type RejectStagedBooksResult,
  type RestoreStagedBooksResult,
  type StageBooksResult,
  type StagedQueueCounts,
};
