import {TRPCError} from '@trpc/server';
import {FieldValue} from 'firebase-admin/firestore';
import {
  computeBookDedupeKey,
  normalizeIsbnForDedupe,
} from '../../../lib/catalogNormalization';
import {validateFirestoreWritePayload} from '../../../schemas/common';
import {storedLibraryDocSchema} from '../../../schemas/library';
import type {
  StagedBookEditableFields,
  StoredStagedBookDoc,
} from '../../../schemas/staging';
import type {Book} from '../../../types';
import type {EnrichmentJobSnapshot} from '../enrichment-job-coordinator';
import {
  BOOK_DUPLICATE_PROJECTION_FIELDS,
  bookDocConverter,
  assertSafeDocId,
} from '../book';
import {libraryMetadataCache} from '../library';
import {
  computeStagedEnrichmentStatus,
  stagedBookDocConverter,
} from './stagedBookConverter';
import {
  buildDuplicateComparisonCandidateFromLiveBook,
  type DuplicateComparisonCandidate,
} from './stagingEnricher';

export interface StagedQueueCounts {
  pending: number;
  duplicates: number;
  approved: number;
  rejected: number;
}

export interface ListStagedBooksResult {
  items: StoredStagedBookDoc[];
  counts: StagedQueueCounts;
  pendingStagedCount: number;
  nextPageToken?: string;
}

export interface StageBooksResult {
  staged: StoredStagedBookDoc[];
  deduplicatedCount: number;
  pendingStagedCount: number;
}

export interface ApproveStagedBooksResult {
  approvedIds: string[];
  promotedBooks: Book[];
  enrichmentJob?: EnrichmentJobSnapshot;
  pendingStagedCount: number;
}

export interface RejectStagedBooksResult {
  rejectedIds: string[];
  pendingStagedCount: number;
}

export interface RestoreStagedBooksResult {
  restoredIds: string[];
  pendingStagedCount: number;
}

export interface ClearResolvedStagedBooksResult {
  deletedCount: number;
  pendingStagedCount?: number;
}

export interface BatchUpdateStagedBooksResult {
  stagedBooks: StoredStagedBookDoc[];
  pendingStagedCount: number;
}

export function assertNonVirtualLibrary(libraryId: string): string {
  const safeId = assertSafeDocId(libraryId, 'libraryId');
  if (safeId.startsWith('virtual_')) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message:
        'Book staging is available for libraries, not the Personal Reading Shelf.',
    });
  }
  return safeId;
}

const FIRESTORE_IN_QUERY_LIMIT = 30;
const FUZZY_SEARCH_TOKEN_LIMIT = 30;
const FUZZY_LIVE_BOOK_RESULT_LIMIT = 100;

export interface DuplicateLookupProbe {
  title?: string;
  author?: string;
  isbn?: string;
  cleanIsbn?: string;
  dedupeKey?: string;
}

function chunkArray<Item>(items: readonly Item[], chunkSize: number): Item[][] {
  const chunks: Item[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }
  return chunks;
}

function extractDistinctiveSearchTokens(
  title?: string,
  author?: string,
): string[] {
  const combined = `${title || ''} ${author || ''}`
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC');
  const rawTokens = combined.split(/[^\p{L}\p{M}\p{N}]+/u).filter(t => {
    if (!t) {
      return false;
    }
    const isIdeographic =
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(
        t,
      );
    return isIdeographic ? t.length >= 2 : t.length >= 4;
  });
  const stopWords = new Set([
    'with',
    'from',
    'that',
    'this',
    'have',
    'about',
    'edition',
    'book',
    'novel',
    'series',
    'unknown',
    'author',
    'untitled',
  ]);
  const distinctive: string[] = [];
  for (const token of rawTokens) {
    if (!stopWords.has(token) && !distinctive.includes(token)) {
      distinctive.push(token);
    }
    if (distinctive.length >= 3) {
      break;
    }
  }
  return distinctive;
}

/**
 * Loads ONLY matching candidate live books from `/libraries/{libraryId}/books` via indexed
 * `cleanIsbn`, `dedupeKey`, and bounded `searchTokens` queries — eliminating 100% full-collection
 * `/books` scans during staging ingestion, listing, editing, and restoration.
 */
export async function loadTargetedLiveBookCandidates(
  db: FirebaseFirestore.Firestore,
  libraryId: string,
  probes: readonly DuplicateLookupProbe[],
): Promise<DuplicateComparisonCandidate[]> {
  if (probes.length === 0) {
    return [];
  }

  const cleanIsbns = new Set<string>();
  const dedupeKeys = new Set<string>();
  const searchTokens = new Set<string>();

  for (const probe of probes) {
    const cleanIsbn =
      probe.cleanIsbn?.trim() || normalizeIsbnForDedupe(probe.isbn);
    if (cleanIsbn && cleanIsbn.length >= 10) {
      cleanIsbns.add(cleanIsbn);
    }
    const dedupeKey =
      probe.dedupeKey?.trim() ||
      computeBookDedupeKey(probe.title || '', probe.author || '');
    if (dedupeKey) {
      dedupeKeys.add(dedupeKey);
    }
    for (const token of extractDistinctiveSearchTokens(
      probe.title,
      probe.author,
    )) {
      searchTokens.add(token);
    }
  }

  const booksCol = db
    .collection('libraries')
    .doc(libraryId)
    .collection('books');
  const queryPromises: Array<Promise<FirebaseFirestore.QuerySnapshot>> = [];

  for (const isbnChunk of chunkArray(
    Array.from(cleanIsbns),
    FIRESTORE_IN_QUERY_LIMIT,
  )) {
    queryPromises.push(
      booksCol
        .where('cleanIsbn', 'in', isbnChunk)
        .select(...BOOK_DUPLICATE_PROJECTION_FIELDS)
        .get(),
    );
  }

  for (const keyChunk of chunkArray(
    Array.from(dedupeKeys),
    FIRESTORE_IN_QUERY_LIMIT,
  )) {
    queryPromises.push(
      booksCol
        .where('dedupeKey', 'in', keyChunk)
        .select(...BOOK_DUPLICATE_PROJECTION_FIELDS)
        .get(),
    );
  }

  for (const tokenChunk of chunkArray(
    Array.from(searchTokens).slice(0, FUZZY_SEARCH_TOKEN_LIMIT * 2),
    FUZZY_SEARCH_TOKEN_LIMIT,
  )) {
    queryPromises.push(
      booksCol
        .where('searchTokens', 'array-contains-any', tokenChunk)
        .limit(FUZZY_LIVE_BOOK_RESULT_LIMIT)
        .select(...BOOK_DUPLICATE_PROJECTION_FIELDS)
        .get(),
    );
  }

  if (queryPromises.length === 0) {
    return [];
  }

  const snapshots = await Promise.all(queryPromises);
  const seenIds = new Set<string>();
  const candidates: DuplicateComparisonCandidate[] = [];

  for (const snap of snapshots) {
    snap.forEach(docSnap => {
      if (seenIds.has(docSnap.id)) {
        return;
      }
      seenIds.add(docSnap.id);
      const raw = (docSnap.data() || {}) as Record<string, unknown>;
      const parsedBook = bookDocConverter.fromFirestore(
        docSnap.id,
        raw,
        `/libraries/${libraryId}/books/${docSnap.id}`,
        {isPartialProjection: true, skipSelfHeal: true},
      );
      candidates.push(
        buildDuplicateComparisonCandidateFromLiveBook(parsedBook),
      );
    });
  }

  return candidates;
}

/**
 * Loads existing staged books matching a batch of `sourceExternalId` keys via indexed `in` queries.
 */
export async function loadStagedDocsByExternalIds(
  db: FirebaseFirestore.Firestore,
  libraryId: string,
  externalIds: readonly string[],
): Promise<Map<string, StoredStagedBookDoc>> {
  const uniqueIds = Array.from(
    new Set(externalIds.map(id => id.trim()).filter(Boolean)),
  );
  const result = new Map<string, StoredStagedBookDoc>();
  if (uniqueIds.length === 0) {
    return result;
  }

  const stagedCol = db
    .collection('libraries')
    .doc(libraryId)
    .collection('stagedBooks');
  const snaps = await Promise.all(
    chunkArray(uniqueIds, FIRESTORE_IN_QUERY_LIMIT).map(chunk =>
      stagedCol.where('sourceExternalId', 'in', chunk).get(),
    ),
  );

  for (const snap of snaps) {
    snap.forEach(docSnap => {
      const parsed = stagedBookDocConverter.fromFirestore(
        docSnap.id,
        docSnap.data() || {},
        `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
      );
      if (parsed.sourceExternalId) {
        result.set(parsed.sourceExternalId, parsed);
      }
    });
  }

  return result;
}

/**
 * Counts currently pending staged books using Firestore's `.count()` aggregation query.
 */
export async function countPendingStagedBooks(
  db: FirebaseFirestore.Firestore,
  libraryId: string,
): Promise<number> {
  const aggSnap = await db
    .collection('libraries')
    .doc(libraryId)
    .collection('stagedBooks')
    .where('status', '==', 'pending')
    .count()
    .get();
  return aggSnap.data().count;
}

export async function loadLibraryDuplicatePool(
  db: FirebaseFirestore.Firestore,
  libraryId: string,
  probes?: readonly DuplicateLookupProbe[],
  options?: {
    statusFilter?: 'pending' | 'approved' | 'rejected' | 'all';
    resolvedLimit?: number;
  },
): Promise<{
  liveCandidates: DuplicateComparisonCandidate[];
  allStagedDocs: StoredStagedBookDoc[];
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
}> {
  const libRef = db.collection('libraries').doc(libraryId);
  const stagedCol = libRef.collection('stagedBooks');
  const statusFilter = options?.statusFilter ?? 'all';
  const resolvedLimit = options?.resolvedLimit ?? 250;

  const parseSnap = (
    snap: FirebaseFirestore.QuerySnapshot,
  ): StoredStagedBookDoc[] => {
    const out: StoredStagedBookDoc[] = [];
    snap.forEach(docSnap => {
      const raw = (docSnap.data() || {}) as Record<string, unknown>;
      out.push(
        stagedBookDocConverter.fromFirestore(
          docSnap.id,
          raw,
          `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
        ),
      );
    });
    return out;
  };

  if (statusFilter === 'pending') {
    const [pendingSnap, approvedAgg, rejectedAgg] = await Promise.all([
      stagedCol.where('status', '==', 'pending').get(),
      stagedCol.where('status', '==', 'approved').count().get(),
      stagedCol.where('status', '==', 'rejected').count().get(),
    ]);
    const pendingDocs = parseSnap(pendingSnap).filter(
      d => d.status === 'pending',
    );
    const effectiveProbes: DuplicateLookupProbe[] = probes
      ? [...probes]
      : pendingDocs.map(doc => ({
          title: doc.title,
          author: doc.author,
          isbn: doc.isbn,
          cleanIsbn: doc.cleanIsbn,
          dedupeKey: doc.dedupeKey,
        }));
    const liveCandidates = await loadTargetedLiveBookCandidates(
      db,
      libraryId,
      effectiveProbes,
    );
    return {
      liveCandidates,
      allStagedDocs: pendingDocs,
      pendingCount: pendingDocs.length,
      approvedCount: approvedAgg.data().count,
      rejectedCount: rejectedAgg.data().count,
    };
  }

  if (statusFilter === 'approved' || statusFilter === 'rejected') {
    const [pendingSnap, targetSnap, approvedAgg, rejectedAgg] =
      await Promise.all([
        stagedCol.where('status', '==', 'pending').get(),
        stagedCol
          .where('status', '==', statusFilter)
          .orderBy('createdAt', 'desc')
          .limit(resolvedLimit)
          .get(),
        stagedCol.where('status', '==', 'approved').count().get(),
        stagedCol.where('status', '==', 'rejected').count().get(),
      ]);
    const pendingDocs = parseSnap(pendingSnap).filter(
      d => d.status === 'pending',
    );
    const targetDocs = parseSnap(targetSnap);
    const effectiveProbes: DuplicateLookupProbe[] = probes
      ? [...probes]
      : pendingDocs.map(doc => ({
          title: doc.title,
          author: doc.author,
          isbn: doc.isbn,
          cleanIsbn: doc.cleanIsbn,
          dedupeKey: doc.dedupeKey,
        }));
    const liveCandidates = await loadTargetedLiveBookCandidates(
      db,
      libraryId,
      effectiveProbes,
    );
    return {
      liveCandidates,
      allStagedDocs: [...pendingDocs, ...targetDocs],
      pendingCount: pendingDocs.length,
      approvedCount: approvedAgg.data().count,
      rejectedCount: rejectedAgg.data().count,
    };
  }

  const [pendingSnap, approvedSnap, rejectedSnap, approvedAgg, rejectedAgg] =
    await Promise.all([
      stagedCol.where('status', '==', 'pending').get(),
      stagedCol
        .where('status', '==', 'approved')
        .orderBy('createdAt', 'desc')
        .limit(resolvedLimit)
        .get(),
      stagedCol
        .where('status', '==', 'rejected')
        .orderBy('createdAt', 'desc')
        .limit(resolvedLimit)
        .get(),
      stagedCol.where('status', '==', 'approved').count().get(),
      stagedCol.where('status', '==', 'rejected').count().get(),
    ]);

  const pendingDocs = parseSnap(pendingSnap).filter(
    d => d.status === 'pending',
  );
  const allStagedDocs = [
    ...pendingDocs,
    ...parseSnap(approvedSnap),
    ...parseSnap(rejectedSnap),
  ];
  const effectiveProbes: DuplicateLookupProbe[] = probes
    ? [...probes]
    : pendingDocs.map(doc => ({
        title: doc.title,
        author: doc.author,
        isbn: doc.isbn,
        cleanIsbn: doc.cleanIsbn,
        dedupeKey: doc.dedupeKey,
      }));
  const liveCandidates = await loadTargetedLiveBookCandidates(
    db,
    libraryId,
    effectiveProbes,
  );

  return {
    liveCandidates,
    allStagedDocs,
    pendingCount: pendingDocs.length,
    approvedCount: approvedAgg.data().count,
    rejectedCount: rejectedAgg.data().count,
  };
}

export function buildValidatedLibraryPendingCountUpdate(
  libraryId: string,
  exactPendingCount: number,
): {pendingStagedCount: number; updatedAt: FieldValue} {
  const safeCount = Math.max(0, Math.floor(exactPendingCount));
  const updatePayload = {
    pendingStagedCount: safeCount,
    updatedAt: FieldValue.serverTimestamp(),
  };
  validateFirestoreWritePayload(
    storedLibraryDocSchema.partial(),
    updatePayload,
    {
      entity: 'StoredLibraryDoc',
      documentPath: `/libraries/${libraryId}`,
      operation: 'update',
    },
  );
  return updatePayload;
}

export async function syncLibraryPendingStagedCount(
  db: FirebaseFirestore.Firestore,
  libraryId: string,
  exactPendingCount: number,
): Promise<number> {
  const updatePayload = buildValidatedLibraryPendingCountUpdate(
    libraryId,
    exactPendingCount,
  );
  await db.collection('libraries').doc(libraryId).update(updatePayload);
  libraryMetadataCache.setPendingStagedCount(
    libraryId,
    updatePayload.pendingStagedCount,
  );
  return updatePayload.pendingStagedCount;
}

export function applyEditableFieldsToStagedDoc(
  existing: StoredStagedBookDoc,
  updates: StagedBookEditableFields,
  nowIso: string,
): StoredStagedBookDoc {
  const next: Record<string, unknown> = {
    ...existing,
    updatedAt: nowIso,
  };

  if (updates.title !== undefined) {
    const cleanTitle = updates.title.trim();
    if (cleanTitle.length > 0) {
      next.title = cleanTitle;
    }
  }
  if (updates.author !== undefined) {
    const cleanAuthor = updates.author.trim();
    next.author = cleanAuthor.length > 0 ? cleanAuthor : 'Unknown Author';
  }
  if (updates.isbn !== undefined) {
    const cleanRawIsbn = updates.isbn.trim();
    if (cleanRawIsbn.length > 0) {
      next.isbn = cleanRawIsbn;
      const cleanIsbn = normalizeIsbnForDedupe(cleanRawIsbn);
      if (cleanIsbn.length > 0) {
        next.cleanIsbn = cleanIsbn;
      } else {
        delete next.cleanIsbn;
      }
    } else {
      delete next.isbn;
      delete next.cleanIsbn;
    }
  }
  if (updates.coverUrl !== undefined) {
    const cleanUrl = updates.coverUrl.trim();
    if (cleanUrl.length > 0) {
      next.coverUrl = cleanUrl;
    } else {
      delete next.coverUrl;
    }
  }
  if (updates.coverUrlRaw !== undefined) {
    const cleanUrlRaw = updates.coverUrlRaw.trim();
    if (cleanUrlRaw.length > 0) {
      next.coverUrlRaw = cleanUrlRaw;
    } else {
      delete next.coverUrlRaw;
    }
  }
  if (updates.spineImageUrl !== undefined) {
    const cleanSpine = updates.spineImageUrl.trim();
    if (cleanSpine.length > 0) {
      next.spineImageUrl = cleanSpine;
    } else {
      delete next.spineImageUrl;
    }
  }
  if (updates.pageCount !== undefined) {
    if (updates.pageCount === null) {
      delete next.pageCount;
    } else {
      next.pageCount = Math.floor(updates.pageCount);
    }
  }
  if (updates.publishedDate !== undefined) {
    const cleanDate = updates.publishedDate.trim();
    if (cleanDate.length > 0) {
      next.publishedDate = cleanDate;
    } else {
      delete next.publishedDate;
    }
  }
  if (updates.primaryGenre !== undefined) {
    if (updates.primaryGenre === null || updates.primaryGenre.trim() === '') {
      delete next.primaryGenre;
    } else {
      next.primaryGenre = updates.primaryGenre.trim();
    }
  }
  if (updates.subgenres !== undefined) {
    const cleanSubs = updates.subgenres.map(s => s.trim()).filter(Boolean);
    if (cleanSubs.length > 0) {
      next.subgenres = cleanSubs;
    } else {
      delete next.subgenres;
    }
  }
  if (updates.isCustomPrimary !== undefined) {
    next.isCustomPrimary = updates.isCustomPrimary;
  }
  if (updates.series !== undefined) {
    if (updates.series === null || updates.series.trim() === '') {
      delete next.series;
    } else {
      next.series = updates.series.trim();
    }
  }
  if (updates.format !== undefined) {
    next.format = updates.format;
  }
  if (updates.synopsis !== undefined) {
    if (updates.synopsis === null || updates.synopsis.trim() === '') {
      delete next.synopsis;
    } else {
      next.synopsis = updates.synopsis.trim();
    }
  }
  if (updates.authorBio !== undefined) {
    if (updates.authorBio === null || updates.authorBio.trim() === '') {
      delete next.authorBio;
    } else {
      next.authorBio = updates.authorBio.trim();
    }
  }
  if (updates.geoMetadata !== undefined) {
    if (updates.geoMetadata === null) {
      delete next.geoMetadata;
    } else {
      next.geoMetadata = updates.geoMetadata;
    }
  }
  if (updates.temporalMetadata !== undefined) {
    if (updates.temporalMetadata === null) {
      delete next.temporalMetadata;
    } else {
      next.temporalMetadata = updates.temporalMetadata;
    }
  }
  if (updates.coverCandidates !== undefined) {
    next.coverCandidates = updates.coverCandidates;
  }
  if (updates.sources !== undefined) {
    next.sources = updates.sources;
  }
  if (updates.fieldSources !== undefined) {
    next.fieldSources = updates.fieldSources;
  }
  if (updates.skippedProviders !== undefined) {
    next.skippedProviders = updates.skippedProviders;
  }
  if (updates.targetReadingStatus !== undefined) {
    if (updates.targetReadingStatus === 'unset') {
      delete next.targetReadingStatus;
    } else {
      next.targetReadingStatus = updates.targetReadingStatus;
    }
  }
  if (updates.sourceLabel !== undefined) {
    if (updates.sourceLabel === null || updates.sourceLabel.trim() === '') {
      delete next.sourceLabel;
    } else {
      next.sourceLabel = updates.sourceLabel.trim();
    }
  }

  const resolvedTitle =
    typeof next.title === 'string' && next.title.length > 0
      ? next.title
      : existing.title;
  const resolvedAuthor =
    typeof next.author === 'string' && next.author.length > 0
      ? next.author
      : existing.author;
  const dedupeKey = computeBookDedupeKey(resolvedTitle, resolvedAuthor);
  if (dedupeKey) {
    next.dedupeKey = dedupeKey;
  } else {
    delete next.dedupeKey;
  }

  next.enrichmentStatus = computeStagedEnrichmentStatus({
    coverUrl: typeof next.coverUrl === 'string' ? next.coverUrl : undefined,
    synopsis: typeof next.synopsis === 'string' ? next.synopsis : undefined,
    primaryGenre:
      typeof next.primaryGenre === 'string' ? next.primaryGenre : undefined,
    publishedDate:
      typeof next.publishedDate === 'string' ? next.publishedDate : undefined,
    pageCount: typeof next.pageCount === 'number' ? next.pageCount : undefined,
    series: typeof next.series === 'string' ? next.series : undefined,
  });

  return stagedBookDocConverter.fromFirestore(
    existing.id,
    next,
    `/libraries/temp/stagedBooks/${existing.id}`,
  );
}
