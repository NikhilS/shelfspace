import {TRPCError} from '@trpc/server';
import {FieldValue} from 'firebase-admin/firestore';
import {
  computeBookDedupeKey,
  normalizeIsbnForDedupe,
} from '../../../lib/duplicateDetection';
import {validateFirestoreWritePayload} from '../../../schemas/common';
import {storedLibraryDocSchema} from '../../../schemas/libraryApi';
import type {
  StagedBookEditableFields,
  StoredStagedBookDoc,
} from '../../../schemas/staging';
import type {Book} from '../../../types';
import {bookDocConverter} from '../book';
import {assertSafeDocId} from '../book/bookWriteIds';
import {LibraryMetadataCache} from '../library/libraryMetadataCache';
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
}

export interface StageBooksResult {
  staged: StoredStagedBookDoc[];
  deduplicatedCount: number;
  pendingStagedCount: number;
}

export interface ApproveStagedBooksResult {
  approvedIds: string[];
  promotedBooks: Book[];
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

export async function loadLibraryDuplicatePool(
  db: FirebaseFirestore.Firestore,
  libraryId: string,
): Promise<{
  liveCandidates: DuplicateComparisonCandidate[];
  allStagedDocs: StoredStagedBookDoc[];
  pendingCount: number;
}> {
  const libRef = db.collection('libraries').doc(libraryId);
  const [booksSnap, stagedSnap] = await Promise.all([
    libRef.collection('books').get(),
    libRef.collection('stagedBooks').get(),
  ]);

  const liveCandidates: DuplicateComparisonCandidate[] = [];
  booksSnap.forEach(docSnap => {
    const raw = (docSnap.data() || {}) as Record<string, unknown>;
    const parsedBook = bookDocConverter.fromFirestore(
      docSnap.id,
      raw,
      `/libraries/${libraryId}/books/${docSnap.id}`,
    );
    liveCandidates.push(
      buildDuplicateComparisonCandidateFromLiveBook(parsedBook),
    );
  });

  const allStagedDocs: StoredStagedBookDoc[] = [];
  stagedSnap.forEach(docSnap => {
    const raw = (docSnap.data() || {}) as Record<string, unknown>;
    const parsedStaged = stagedBookDocConverter.fromFirestore(
      docSnap.id,
      raw,
      `/libraries/${libraryId}/stagedBooks/${docSnap.id}`,
    );
    allStagedDocs.push(parsedStaged);
  });

  const pendingCount = allStagedDocs.filter(d => d.status === 'pending').length;

  return {
    liveCandidates,
    allStagedDocs,
    pendingCount,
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
  LibraryMetadataCache.setPendingStagedCount(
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
