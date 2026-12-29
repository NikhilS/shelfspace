import {computeAuthorCanonicalKey} from '../../../lib/authorNormalization';
import {computeBookDedupeKey} from '../../../lib/catalogNormalization';
import {storedBookDocSchema} from '../../../schemas/book';
import {validateFirestoreWritePayload} from '../../../schemas/common';
import {
  DEDUPE_ALGORITHM_VERSION,
  type AdjudicationVerdictEntry,
  type AuthorDedupeCluster,
  type BatchResolveDuplicatesInput,
  type BookDedupeCluster,
  type DedupeAiProgressEvent,
  type DedupeBatchResolveProgressEvent,
  type DedupeCluster,
  type DedupeDeterministicReadyEvent,
  type DedupeScanCompleteEvent,
  type DedupeScanProgressEvent,
  type DismissDuplicateInput,
  type ResolveDuplicateInput,
  type StoredDeduplicationReportDoc,
} from '../../../schemas/deduplication';
import type {StoredLibraryDoc} from '../../../schemas/library';
import type {StoredBookDoc, UserReadingState} from '../../../types';
import {
  assertSafeDocId,
  BOOK_LIST_PROJECTION_FIELDS,
  bookDetailsDocConverter,
  bookDocConverter,
  fetchUserReadingStatesProjection,
  normalizeFirestoreTimestamp,
  resolveReadingStateFromMap,
} from '../book';
import {getAdminDb} from '../firebaseAdmin';
import {
  adjudicateDeduplicationClusters,
  geminiDecisionProvider,
  type DedupeAdjudicationClusterInput,
} from '../gemini';
import {libraryMetadataCache} from '../library';
import {serverLogger} from '../../logging/logger';
import {
  loadAllowedDuplicates,
  recordDismissedDuplicate,
  removeDismissedDuplicate,
} from './allowedDuplicatesStore';
import {detectAuthorClusters} from './authorClusterEngine';
import {detectBookClusters} from './bookClusterEngine';
import {
  computeCatalogFingerprint,
  readCachedDeduplicationReport,
  writeCachedDeduplicationReport,
} from './deduplicationReportCache';
import {
  mergeAuthorCluster,
  type MergeAuthorClusterResult,
} from './mergeAuthorCluster';
import {
  mergeBookCluster,
  type MergeBookClusterResult,
} from './mergeBookCluster';

export type ScanStreamEvent =
  | {type: 'scan:stage'; payload: DedupeScanProgressEvent}
  | {type: 'scan:deterministic_ready'; payload: DedupeDeterministicReadyEvent}
  | {type: 'scan:ai_progress'; payload: DedupeAiProgressEvent}
  | {type: 'scan:complete'; payload: DedupeScanCompleteEvent};

interface InFlightScanSession {
  promise: Promise<StoredDeduplicationReportDoc>;
  listeners: Set<(event: ScanStreamEvent) => void>;
  latestEvents: ScanStreamEvent[];
}

const inFlightScansByLibrary = new Map<string, InFlightScanSession>();
const backfilledLibrariesThisProcess = new Set<string>();

async function loadLibraryDocSnapshot(
  db: FirebaseFirestore.Firestore,
  libraryId: string,
): Promise<Partial<StoredLibraryDoc> | null> {
  const cached = libraryMetadataCache.get(libraryId);
  if (cached) {
    return cached;
  }
  const snap = await db.collection('libraries').doc(libraryId).get();
  if (!snap.exists) {
    return null;
  }
  const raw = (snap.data() || {}) as Record<string, unknown>;
  return {
    id: libraryId,
    name: typeof raw.name === 'string' ? raw.name : '',
    ownerId: typeof raw.ownerId === 'string' ? raw.ownerId : '',
    bookCount: typeof raw.bookCount === 'number' ? raw.bookCount : undefined,
    updatedAt: normalizeFirestoreTimestamp(raw.updatedAt),
  };
}

function maybeBackfillLegacyAuthorKeysInBackground(
  db: FirebaseFirestore.Firestore,
  libraryId: string,
  rawDocsMissingAuthorKey: Array<{id: string; title: string; author: string}>,
): void {
  if (
    rawDocsMissingAuthorKey.length === 0 ||
    backfilledLibrariesThisProcess.has(libraryId)
  ) {
    return;
  }
  backfilledLibrariesThisProcess.add(libraryId);

  void (async () => {
    try {
      const booksCol = db
        .collection('libraries')
        .doc(libraryId)
        .collection('books');
      const BATCH_LIMIT = 400;
      let batch = db.batch();
      let ops = 0;

      for (const entry of rawDocsMissingAuthorKey) {
        const authorKey = computeAuthorCanonicalKey(entry.author);
        if (!authorKey) {
          continue;
        }
        const dedupeKey = computeBookDedupeKey(entry.title, entry.author);
        const patch: Record<string, unknown> = {
          authorKey,
          ...(dedupeKey ? {dedupeKey} : {}),
        };
        validateFirestoreWritePayload(storedBookDocSchema.partial(), patch, {
          entity: 'StoredBookDoc',
          documentPath: `/libraries/${libraryId}/books/${entry.id}`,
          operation: 'update',
        });
        batch.update(booksCol.doc(entry.id), patch);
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
    } catch (err) {
      serverLogger.warn(
        {err, libraryId},
        '[Deduplication] Background authorKey backfill skipped:',
      );
    }
  })();
}

function applyAuthorVerdict(
  cluster: AuthorDedupeCluster,
  verdict: AdjudicationVerdictEntry,
): AuthorDedupeCluster | null {
  if (!verdict.isDuplicate) {
    return null;
  }
  const matchedCandidate = verdict.preferredWinner
    ? cluster.candidates.find(c => c.rawName === verdict.preferredWinner)
    : undefined;
  const nextRecommended =
    matchedCandidate?.rawName || cluster.recommendedCanonical;
  const matchingBooks =
    cluster.candidates.find(
      c => !c.isSynthesized && c.rawName === nextRecommended,
    )?.bookCount ?? 0;

  return {
    ...cluster,
    confidence: verdict.calibratedConfidence,
    recommendedWinnerId: nextRecommended,
    recommendedCanonical: nextRecommended,
    booksToUpdateCount: Math.max(0, cluster.totalBooks - matchingBooks),
    candidates: cluster.candidates.map(c => ({
      ...c,
      isRecommended: c.rawName === nextRecommended,
    })),
  };
}

function applyBookVerdict(
  cluster: BookDedupeCluster,
  verdict: AdjudicationVerdictEntry,
): BookDedupeCluster | null {
  if (!verdict.isDuplicate) {
    return null;
  }
  const validWinner =
    verdict.preferredWinner &&
    cluster.candidates.some(c => c.id === verdict.preferredWinner)
      ? verdict.preferredWinner
      : cluster.recommendedWinnerId;

  return {
    ...cluster,
    confidence: verdict.calibratedConfidence,
    recommendedWinnerId: validWinner,
    candidates: cluster.candidates.map(c => ({
      ...c,
      isRecommended: c.id === validWinner,
    })),
  };
}

function buildSummary(params: {
  clusters: readonly DedupeCluster[];
  scannedBooks: number;
  uniqueAuthors: number;
}): StoredDeduplicationReportDoc['summary'] {
  let authorClusterCount = 0;
  let bookClusterCount = 0;
  let highConfidenceCount = 0;

  for (const c of params.clusters) {
    if (c.kind === 'author') {
      authorClusterCount++;
    } else {
      bookClusterCount++;
    }
    if (c.isAutoResolvable) {
      highConfidenceCount++;
    }
  }

  return {
    totalClusters: params.clusters.length,
    authorClusterCount,
    bookClusterCount,
    highConfidenceCount,
    scannedBooks: params.scannedBooks,
    uniqueAuthors: params.uniqueAuthors,
  };
}

function sortUnifiedClusters(clusters: DedupeCluster[]): DedupeCluster[] {
  // Author clusters lead so standardizing authors naturally tidies book credits first,
  // followed by highest-confidence clusters within each kind.
  return [...clusters].sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === 'author' ? -1 : 1;
    }
    return b.confidence - a.confidence;
  });
}

export async function scanLibraryDuplicatesWithProgress(params: {
  userId: string;
  libraryId: string;
  allowAiAdjudication: boolean;
  forceRefresh?: boolean;
  onEvent?: (event: ScanStreamEvent) => void;
}): Promise<StoredDeduplicationReportDoc> {
  const libraryId = assertSafeDocId(params.libraryId, 'libraryId');
  const startTimeMs = Date.now();
  const db = getAdminDb();

  // Coalesce concurrent scans on the same libraryId synchronously before any async I/O
  const inflightKey = `${libraryId}:${params.forceRefresh ? 'force' : 'std'}:${params.allowAiAdjudication ? 'ai' : 'noai'}`;
  const existingSession = inFlightScansByLibrary.get(inflightKey);
  if (existingSession) {
    if (params.onEvent) {
      for (const pastEvent of existingSession.latestEvents) {
        params.onEvent(pastEvent);
      }
      existingSession.listeners.add(params.onEvent);
    }
    try {
      return await existingSession.promise;
    } finally {
      if (params.onEvent) {
        existingSession.listeners.delete(params.onEvent);
      }
    }
  }

  const listeners = new Set<(event: ScanStreamEvent) => void>();
  if (params.onEvent) {
    listeners.add(params.onEvent);
  }
  const latestEvents: ScanStreamEvent[] = [];
  const broadcast = (event: ScanStreamEvent) => {
    latestEvents.push(event);
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        // Ignore individual stream listener errors
      }
    }
  };

  const scanPromise = (async (): Promise<StoredDeduplicationReportDoc> => {
    const [libraryDoc, cachedReport, allowedState] = await Promise.all([
      loadLibraryDocSnapshot(db, libraryId),
      readCachedDeduplicationReport(db, libraryId),
      loadAllowedDuplicates(db, libraryId),
    ]);

    const catalogFingerprint = computeCatalogFingerprint({
      libraryDoc,
      allowedSignature: allowedState.signature,
    });

    if (
      !params.forceRefresh &&
      cachedReport &&
      cachedReport.algorithmVersion === DEDUPE_ALGORITHM_VERSION &&
      cachedReport.catalogFingerprint === catalogFingerprint
    ) {
      broadcast({
        type: 'scan:complete',
        payload: {
          percent: 100,
          fromCache: true,
          durationMs: Math.max(1, Date.now() - startTimeMs),
          report: cachedReport,
        },
      });
      return cachedReport;
    }

    const estimatedTotal = libraryDoc?.bookCount ?? 0;
    broadcast({
      type: 'scan:stage',
      payload: {
        stage: 'loading_catalog',
        percent: 15,
        message:
          estimatedTotal > 0
            ? `Reading ${estimatedTotal.toLocaleString()} books from shelf catalog...`
            : 'Reading shelf catalog...',
        ...(estimatedTotal > 0 ? {totalBooks: estimatedTotal} : {}),
      },
    });

    const booksCol = db
      .collection('libraries')
      .doc(libraryId)
      .collection('books');
    const detailsCol = db
      .collection('libraries')
      .doc(libraryId)
      .collection('bookDetails');

    const [booksSnap, readingStatesMap] = await Promise.all([
      booksCol.select(...BOOK_LIST_PROJECTION_FIELDS).get(),
      params.userId
        ? fetchUserReadingStatesProjection(db, params.userId)
        : Promise.resolve(new Map<string, Partial<UserReadingState>>()),
    ]);

    const rawDocsMissingAuthorKey: Array<{
      id: string;
      title: string;
      author: string;
    }> = [];
    const readingStatesByBookId = new Map<string, Partial<UserReadingState>>();

    const books: StoredBookDoc[] = booksSnap.docs.map(docSnap => {
      const raw = (docSnap.data() || {}) as Record<string, unknown>;
      const hadStoredAuthorKey =
        typeof raw.authorKey === 'string' && raw.authorKey.length > 0;
      const parsed = bookDocConverter.fromFirestore(
        docSnap.id,
        raw,
        `/libraries/${libraryId}/books/${docSnap.id}`,
        {isPartialProjection: true, allowFastReadPath: true},
      );
      if (!hadStoredAuthorKey && computeAuthorCanonicalKey(parsed.author)) {
        rawDocsMissingAuthorKey.push({
          id: parsed.id,
          title: parsed.title,
          author: parsed.author,
        });
      }
      const state = resolveReadingStateFromMap(readingStatesMap, {
        libraryId,
        bookId: parsed.id,
        isbn: parsed.isbn,
        cleanIsbn: parsed.cleanIsbn,
      });
      if (state) {
        readingStatesByBookId.set(parsed.id, state);
      }
      return parsed;
    });

    maybeBackfillLegacyAuthorKeysInBackground(
      db,
      libraryId,
      rawDocsMissingAuthorKey,
    );

    // Run deterministic Author pass + preliminary Book pass
    const authorDetected = detectAuthorClusters({
      books,
      allowedAuthorSets: allowedState.authorVariantSets,
    });

    broadcast({
      type: 'scan:stage',
      payload: {
        stage: 'matching_catalog',
        percent: 45,
        message: `Comparing ${authorDetected.uniqueAuthors.toLocaleString()} unique author credits & ${books.length.toLocaleString()} editions...`,
        scannedBooks: books.length,
        uniqueAuthors: authorDetected.uniqueAuthors,
      },
    });

    const initialBookPass = detectBookClusters({
      books,
      allowedBookSets: allowedState.bookIdSets,
      readingStatesByBookId,
    });

    // Fetch server-only vector embeddings strictly for borderline fuzzy book candidates (usually < 25 docs)
    let bookDetected = initialBookPass;
    if (initialBookPass.ambiguousClustersForAi.length > 0) {
      const fuzzyBookIds = Array.from(
        new Set(
          initialBookPass.ambiguousClustersForAi.flatMap(c =>
            c.candidates.map(b => b.id),
          ),
        ),
      ).slice(0, 120);

      const embeddingsByBookId = new Map<string, readonly number[]>();
      try {
        const detailRefs = fuzzyBookIds.map(id => detailsCol.doc(id));
        if (detailRefs.length > 0) {
          const detailSnaps = await db.getAll(...detailRefs);
          for (const dSnap of detailSnaps) {
            if (!dSnap?.exists) {
              continue;
            }
            const dParsed = bookDetailsDocConverter.fromFirestore(
              dSnap.id,
              dSnap.data() || {},
              `/libraries/${libraryId}/bookDetails/${dSnap.id}`,
            );
            if (
              Array.isArray(dParsed.embedding) &&
              dParsed.embedding.length > 0
            ) {
              embeddingsByBookId.set(dSnap.id, dParsed.embedding);
            }
          }
        }
      } catch {
        // Embeddings optional
      }

      if (embeddingsByBookId.size > 0) {
        bookDetected = detectBookClusters({
          books,
          allowedBookSets: allowedState.bookIdSets,
          readingStatesByBookId,
          embeddingsByBookId,
        });
      }
    }

    // Reapply memoized Gemini verdicts from previous cached report when not force-refreshing
    const nextLedger: Record<string, AdjudicationVerdictEntry> =
      params.forceRefresh ? {} : {...(cachedReport?.adjudicationLedger || {})};

    const confirmedClusters: DedupeCluster[] = [
      ...authorDetected.deterministicClusters,
      ...bookDetected.deterministicClusters,
    ];

    const pendingAiAuthors: AuthorDedupeCluster[] = [];
    for (const ac of authorDetected.ambiguousClustersForAi) {
      const memo = nextLedger[ac.clusterSignature];
      if (memo) {
        const applied = applyAuthorVerdict(ac, memo);
        if (applied) {
          confirmedClusters.push(applied);
        }
      } else {
        pendingAiAuthors.push(ac);
      }
    }

    const pendingAiBooks: BookDedupeCluster[] = [];
    for (const bc of bookDetected.ambiguousClustersForAi) {
      const memo = nextLedger[bc.clusterSignature];
      if (memo) {
        const applied = applyBookVerdict(bc, memo);
        if (applied) {
          confirmedClusters.push(applied);
        }
      } else {
        pendingAiBooks.push(bc);
      }
    }

    const totalPendingAi = pendingAiAuthors.length + pendingAiBooks.length;
    const canRunAi =
      totalPendingAi > 0 &&
      params.allowAiAdjudication &&
      geminiDecisionProvider.isAvailable();

    const orderedDeterministic = sortUnifiedClusters(
      canRunAi
        ? confirmedClusters
        : [...confirmedClusters, ...pendingAiAuthors, ...pendingAiBooks],
    );

    broadcast({
      type: 'scan:deterministic_ready',
      payload: {
        percent: canRunAi ? 65 : 95,
        clusters: orderedDeterministic,
        pendingAiCount: canRunAi ? totalPendingAi : 0,
        scannedBooks: books.length,
        uniqueAuthors: authorDetected.uniqueAuthors,
      },
    });

    const finalClusters: DedupeCluster[] = [...orderedDeterministic];

    if (canRunAi) {
      const aiInputs: DedupeAdjudicationClusterInput[] = [
        ...pendingAiAuthors.map(
          ac =>
            ({
              clusterSignature: ac.clusterSignature,
              kind: 'author',
              variants: ac.candidates
                .filter(c => !c.isSynthesized)
                .map(c => ({
                  rawName: c.rawName,
                  bookCount: c.bookCount,
                  sampleTitles: c.sampleBooks.map(s => s.title).slice(0, 3),
                })),
            }) satisfies DedupeAdjudicationClusterInput,
        ),
        ...pendingAiBooks.map(
          bc =>
            ({
              clusterSignature: bc.clusterSignature,
              kind: 'book',
              books: bc.candidates.map(b => ({
                id: b.id,
                title: b.title,
                author: b.author || undefined,
                isbn: b.isbn,
                series: b.series,
                publishedDate: b.publishedDate,
                pageCount: b.pageCount,
                hasCover: b.hasCover,
                hasSynopsis: b.hasSynopsis,
              })),
            }) satisfies DedupeAdjudicationClusterInput,
        ),
      ];

      const pendingAuthorBySig = new Map(
        pendingAiAuthors.map(c => [c.clusterSignature, c]),
      );
      const pendingBookBySig = new Map(
        pendingAiBooks.map(c => [c.clusterSignature, c]),
      );

      await adjudicateDeduplicationClusters(aiInputs, {
        priority: 'INTERACTIVE',
        onSubBatchProgress: ({verifiedCount, totalCount, batchResults}) => {
          const newlyConfirmed: DedupeCluster[] = [];
          for (const res of batchResults) {
            const verdictEntry: AdjudicationVerdictEntry = {
              isDuplicate: res.isDuplicate,
              calibratedConfidence: res.calibratedConfidence,
              ...(res.preferredWinner
                ? {preferredWinner: res.preferredWinner}
                : {}),
            };
            nextLedger[res.clusterSignature] = verdictEntry;

            const authorCluster = pendingAuthorBySig.get(res.clusterSignature);
            if (authorCluster) {
              const applied = applyAuthorVerdict(authorCluster, verdictEntry);
              if (applied) {
                newlyConfirmed.push(applied);
                finalClusters.push(applied);
              }
              continue;
            }

            const bookCluster = pendingBookBySig.get(res.clusterSignature);
            if (bookCluster) {
              const applied = applyBookVerdict(bookCluster, verdictEntry);
              if (applied) {
                newlyConfirmed.push(applied);
                finalClusters.push(applied);
              }
            }
          }

          const pct = Math.min(
            96,
            65 + Math.round((verifiedCount / Math.max(1, totalCount)) * 30),
          );
          broadcast({
            type: 'scan:ai_progress',
            payload: {
              percent: pct,
              verifiedCount,
              totalAiCandidates: totalCount,
              newlyConfirmedClusters: newlyConfirmed,
              message: `AI verifying borderline title & author matches (${verifiedCount} of ${totalCount})...`,
            },
          });
        },
      });
    }

    const sortedFinal = sortUnifiedClusters(finalClusters);
    const report: StoredDeduplicationReportDoc = {
      version: 1,
      algorithmVersion: DEDUPE_ALGORITHM_VERSION,
      libraryId,
      catalogFingerprint,
      summary: buildSummary({
        clusters: sortedFinal,
        scannedBooks: books.length,
        uniqueAuthors: authorDetected.uniqueAuthors,
      }),
      clusters: sortedFinal,
      ...(Object.keys(nextLedger).length > 0
        ? {adjudicationLedger: nextLedger}
        : {}),
      updatedAt: new Date().toISOString(),
    };

    try {
      await writeCachedDeduplicationReport(db, libraryId, report);
    } catch (cacheErr) {
      serverLogger.warn(
        {err: cacheErr, libraryId},
        '[Deduplication] Failed to persist computed deduplication report cache:',
      );
    }

    broadcast({
      type: 'scan:complete',
      payload: {
        percent: 100,
        fromCache: false,
        durationMs: Math.max(1, Date.now() - startTimeMs),
        report,
      },
    });

    return report;
  })();

  const session: InFlightScanSession = {
    promise: scanPromise,
    listeners,
    latestEvents,
  };
  inFlightScansByLibrary.set(inflightKey, session);

  try {
    return await scanPromise;
  } finally {
    inFlightScansByLibrary.delete(inflightKey);
  }
}

export async function getLibraryDuplicates(params: {
  userId: string;
  libraryId: string;
  allowAiAdjudication: boolean;
  forceRefresh?: boolean;
}): Promise<StoredDeduplicationReportDoc> {
  return await scanLibraryDuplicatesWithProgress(params);
}

export type ResolveDuplicateResult = (
  MergeAuthorClusterResult | MergeBookClusterResult
) & {
  report: StoredDeduplicationReportDoc;
};

export async function resolveDuplicateCluster(params: {
  userId: string;
  allowAiAdjudication: boolean;
  input: ResolveDuplicateInput;
}): Promise<ResolveDuplicateResult> {
  const {userId, allowAiAdjudication, input} = params;
  const mutationOutcome =
    input.kind === 'author'
      ? await mergeAuthorCluster(userId, {
          libraryId: input.libraryId,
          canonicalAuthor: input.canonicalAuthor,
          variantAuthors: input.variantAuthors,
          bookIds: input.bookIds,
        })
      : await mergeBookCluster(userId, {
          libraryId: input.libraryId,
          survivorBookId: input.survivorBookId,
          duplicateBookIds: input.duplicateBookIds,
          mergedFields: input.mergedFields,
        });

  const report = await scanLibraryDuplicatesWithProgress({
    userId,
    libraryId: input.libraryId,
    allowAiAdjudication,
    forceRefresh: false,
  });

  return {
    ...mutationOutcome,
    report,
  };
}

export interface BatchResolveDuplicatesResult {
  resolvedCount: number;
  failedClusters: Array<{clusterId?: string; error: string}>;
  totalBooksUpdated: number;
  totalBiosPropagated: number;
  authorResolutions: MergeAuthorClusterResult[];
  bookResolutions: MergeBookClusterResult[];
  report: StoredDeduplicationReportDoc;
}

export async function batchResolveDuplicatesWithProgress(params: {
  userId: string;
  allowAiAdjudication: boolean;
  input: BatchResolveDuplicatesInput;
  onProgress?: (event: DedupeBatchResolveProgressEvent) => void;
  signal?: AbortSignal;
}): Promise<BatchResolveDuplicatesResult> {
  const {userId, allowAiAdjudication, input, onProgress, signal} = params;
  const libraryId = assertSafeDocId(input.libraryId, 'libraryId');

  // Execute author standardizations before book merges
  const orderedItems = [...input.items].sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === 'author' ? -1 : 1;
    }
    return 0;
  });

  let completedCount = 0;
  let totalBooksUpdated = 0;
  let totalBiosPropagated = 0;
  const failedClusters: Array<{clusterId?: string; error: string}> = [];
  const authorResolutions: MergeAuthorClusterResult[] = [];
  const bookResolutions: MergeBookClusterResult[] = [];

  for (const item of orderedItems) {
    if (signal?.aborted) {
      break;
    }
    const label =
      item.kind === 'author'
        ? `Standardizing "${item.canonicalAuthor}"...`
        : 'Merging duplicate book copies...';

    try {
      if (item.kind === 'author') {
        const res = await mergeAuthorCluster(userId, {
          libraryId,
          canonicalAuthor: item.canonicalAuthor,
          variantAuthors: item.variantAuthors,
          bookIds: item.bookIds,
        });
        authorResolutions.push(res);
        totalBooksUpdated += res.updatedBookIds.length;
        totalBiosPropagated += res.propagatedAuthorBioCount;
      } else {
        const res = await mergeBookCluster(userId, {
          libraryId,
          survivorBookId: item.survivorBookId,
          duplicateBookIds: item.duplicateBookIds,
          mergedFields: item.mergedFields,
        });
        bookResolutions.push(res);
        totalBooksUpdated += res.deletedCount + 1;
      }
      completedCount++;
    } catch (err) {
      failedClusters.push({
        clusterId: item.clusterId,
        error: err instanceof Error ? err.message : 'Merge failed',
      });
    }

    const processed = completedCount + failedClusters.length;
    onProgress?.({
      completedCount,
      totalCount: orderedItems.length,
      percent: Math.min(
        98,
        Math.round((processed / Math.max(1, orderedItems.length)) * 95),
      ),
      updatedBooksSoFar: totalBooksUpdated,
      propagatedBiosSoFar: totalBiosPropagated,
      lastResolvedClusterId: item.clusterId,
      currentLabel: label,
    });
  }

  const report = await scanLibraryDuplicatesWithProgress({
    userId,
    libraryId,
    allowAiAdjudication,
    forceRefresh: false,
  });

  return {
    resolvedCount: completedCount,
    failedClusters,
    totalBooksUpdated,
    totalBiosPropagated,
    authorResolutions,
    bookResolutions,
    report,
  };
}

export async function dismissDuplicateCluster(params: {
  userId: string;
  allowAiAdjudication: boolean;
  input: DismissDuplicateInput;
}): Promise<{allowedId: string; report: StoredDeduplicationReportDoc}> {
  const db = getAdminDb();
  const {allowedId} = await recordDismissedDuplicate(db, params.input);
  const report = await scanLibraryDuplicatesWithProgress({
    userId: params.userId,
    libraryId: params.input.libraryId,
    allowAiAdjudication: params.allowAiAdjudication,
    forceRefresh: false,
  });
  return {allowedId, report};
}

export async function undoDismissDuplicateCluster(params: {
  userId: string;
  allowAiAdjudication: boolean;
  libraryId: string;
  allowedId: string;
}): Promise<{success: true; report: StoredDeduplicationReportDoc}> {
  const db = getAdminDb();
  await removeDismissedDuplicate(db, params.libraryId, params.allowedId);
  const report = await scanLibraryDuplicatesWithProgress({
    userId: params.userId,
    libraryId: params.libraryId,
    allowAiAdjudication: params.allowAiAdjudication,
    forceRefresh: false,
  });
  return {success: true, report};
}
