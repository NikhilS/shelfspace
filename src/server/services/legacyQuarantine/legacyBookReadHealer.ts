import {FieldValue} from 'firebase-admin/firestore';
import {getAdminDb, formatFirestoreAdminError} from '../firebaseAdmin';
import {validateFirestoreWritePayload} from '../../../schemas/common';
import {
  storedBookDetailsDocSchema,
  storedBookDocSchema,
} from '../../../schemas/book';
import type {BookDetailsPayload} from '../../../types';
import {
  DEPRECATED_BOOK_DETAILS_KEYS,
  DEPRECATED_ROOT_BOOK_KEYS,
  extractRescuedLegacyBookDetails,
  NON_NULLABLE_OPTIONAL_BOOK_KEYS,
  normalizeLegacyClusterCoordinates,
  normalizeLegacyEnrichmentStatusField,
  normalizeLegacyGeoField,
  normalizeLegacyTemporalField,
} from './legacyBookFields';

export interface BookSelfHealPlan {
  bookPatch: Record<string, unknown>;
  rescuedHeavy?: BookDetailsPayload;
}

export function normalizeLegacyBookReadCandidate(
  candidate: Record<string, unknown>,
  raw: Record<string, unknown>,
): BookSelfHealPlan | null {
  const bookPatch: Record<string, unknown> = {};
  let hasChanges = false;

  const rescuedHeavy = extractRescuedLegacyBookDetails(raw);
  const hasRescuedHeavy = Object.keys(rescuedHeavy).length > 0;

  if (Array.isArray(raw.genres)) {
    const cleanGenres = raw.genres
      .filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
      .map(g => g.trim().slice(0, 200));
    if (
      (typeof candidate.primaryGenre !== 'string' ||
        candidate.primaryGenre.trim().length === 0) &&
      cleanGenres.length > 0
    ) {
      candidate.primaryGenre = cleanGenres[0];
      candidate.primaryGenreLower = cleanGenres[0].toLowerCase();
      bookPatch.primaryGenre = candidate.primaryGenre;
      bookPatch.primaryGenreLower = candidate.primaryGenreLower;
    }
    if (
      (!Array.isArray(candidate.subgenres) ||
        candidate.subgenres.length === 0) &&
      cleanGenres.length > 1
    ) {
      candidate.subgenres = cleanGenres.slice(1, 51);
      bookPatch.subgenres = candidate.subgenres;
    }
  } else if (
    (typeof candidate.primaryGenre !== 'string' ||
      candidate.primaryGenre.trim().length === 0) &&
    typeof raw.genre === 'string' &&
    raw.genre.trim().length > 0
  ) {
    candidate.primaryGenre = raw.genre.trim().slice(0, 200);
    candidate.primaryGenreLower = (
      candidate.primaryGenre as string
    ).toLowerCase();
    bookPatch.primaryGenre = candidate.primaryGenre;
    bookPatch.primaryGenreLower = candidate.primaryGenreLower;
  }

  if (
    (typeof candidate.series !== 'string' ||
      candidate.series.trim().length === 0) &&
    typeof raw.seriesName === 'string' &&
    raw.seriesName.trim().length > 0
  ) {
    candidate.series = raw.seriesName.trim().slice(0, 300);
    bookPatch.series = candidate.series;
  }

  for (const deprecatedKey of DEPRECATED_ROOT_BOOK_KEYS) {
    if (Object.prototype.hasOwnProperty.call(raw, deprecatedKey)) {
      delete candidate[deprecatedKey];
      bookPatch[deprecatedKey] = FieldValue.delete();
      hasChanges = true;
    }
  }

  for (const nonNullKey of NON_NULLABLE_OPTIONAL_BOOK_KEYS) {
    if (candidate[nonNullKey] === null) {
      delete candidate[nonNullKey];
      bookPatch[nonNullKey] = FieldValue.delete();
      hasChanges = true;
    }
  }

  if (candidate.pageCount !== undefined) {
    const rawNum =
      typeof candidate.pageCount === 'number'
        ? candidate.pageCount
        : typeof candidate.pageCount === 'string' &&
            candidate.pageCount.trim().length > 0
          ? Number(candidate.pageCount)
          : NaN;
    if (Number.isFinite(rawNum) && rawNum >= 1 && rawNum <= 50000) {
      const rounded = Math.round(rawNum);
      if (rounded !== candidate.pageCount) {
        candidate.pageCount = rounded;
        bookPatch.pageCount = rounded;
        hasChanges = true;
      }
    } else {
      delete candidate.pageCount;
      bookPatch.pageCount = FieldValue.delete();
      hasChanges = true;
    }
  }

  if (
    candidate.spineImageUrl !== undefined &&
    (typeof candidate.spineImageUrl !== 'string' ||
      candidate.spineImageUrl.trim().length === 0)
  ) {
    delete candidate.spineImageUrl;
    bookPatch.spineImageUrl = FieldValue.delete();
    hasChanges = true;
  }

  if (candidate.temporalMetadata !== undefined) {
    const normalizedTemporal = normalizeLegacyTemporalField(
      candidate.temporalMetadata,
    );
    if (normalizedTemporal.mutated) {
      candidate.temporalMetadata = normalizedTemporal.value;
      bookPatch.temporalMetadata = normalizedTemporal.value;
      hasChanges = true;
    }
  }

  if (candidate.geoMetadata !== undefined) {
    const normalizedGeo = normalizeLegacyGeoField(candidate.geoMetadata);
    if (normalizedGeo.mutated) {
      candidate.geoMetadata = normalizedGeo.value;
      bookPatch.geoMetadata = normalizedGeo.value;
      hasChanges = true;
    }
  }

  if (candidate.enrichmentStatus !== undefined) {
    const normalizedStatus = normalizeLegacyEnrichmentStatusField(
      candidate.enrichmentStatus,
    );
    if (normalizedStatus.mutated) {
      candidate.enrichmentStatus = normalizedStatus.value;
      bookPatch.enrichmentStatus = normalizedStatus.value;
      hasChanges = true;
    }
  }

  if (
    (candidate.bookDetailsMetadata &&
      typeof candidate.bookDetailsMetadata === 'object' &&
      !Array.isArray(candidate.bookDetailsMetadata)) ||
    hasRescuedHeavy
  ) {
    const rawMeta =
      candidate.bookDetailsMetadata &&
      typeof candidate.bookDetailsMetadata === 'object' &&
      !Array.isArray(candidate.bookDetailsMetadata)
        ? {...(candidate.bookDetailsMetadata as Record<string, unknown>)}
        : {};
    let metaMutated = false;

    if (Object.prototype.hasOwnProperty.call(rawMeta, 'hasDescription')) {
      if (
        rawMeta.hasSynopsis === undefined &&
        typeof rawMeta.hasDescription === 'boolean'
      ) {
        rawMeta.hasSynopsis = rawMeta.hasDescription;
      }
      delete rawMeta.hasDescription;
      metaMutated = true;
    }
    if (Object.prototype.hasOwnProperty.call(rawMeta, 'updatedAt')) {
      delete rawMeta.updatedAt;
      metaMutated = true;
    }
    for (const flagKey of [
      'hasSynopsis',
      'hasAuthorBio',
      'hasEmbedding',
      'hasClusterCoordinates',
    ] as const) {
      if (rawMeta[flagKey] === null) {
        delete rawMeta[flagKey];
        metaMutated = true;
      }
    }

    if (rescuedHeavy.synopsis && rawMeta.hasSynopsis !== true) {
      rawMeta.hasSynopsis = true;
      metaMutated = true;
    }
    if (rescuedHeavy.authorBio && rawMeta.hasAuthorBio !== true) {
      rawMeta.hasAuthorBio = true;
      metaMutated = true;
    }
    if (rescuedHeavy.embedding && rawMeta.hasEmbedding !== true) {
      rawMeta.hasEmbedding = true;
      metaMutated = true;
    }
    if (
      rescuedHeavy.clusterCoordinates &&
      rawMeta.hasClusterCoordinates !== true
    ) {
      rawMeta.hasClusterCoordinates = true;
      metaMutated = true;
    }

    if (metaMutated) {
      candidate.bookDetailsMetadata = rawMeta;
      bookPatch.bookDetailsMetadata = rawMeta;
      hasChanges = true;
    }
  }

  if (!hasChanges && !hasRescuedHeavy) {
    return null;
  }

  return {
    bookPatch,
    ...(hasRescuedHeavy ? {rescuedHeavy} : {}),
  };
}

export function normalizeLegacyBookDetailsReadCandidate(
  candidate: Record<string, unknown>,
  raw: Record<string, unknown>,
): Record<string, unknown> | null {
  const detailsPatch: Record<string, unknown> = {};
  let hasChanges = false;

  const fallbackSynopsis =
    typeof raw.description === 'string' && raw.description.trim().length > 0
      ? raw.description
      : typeof raw.summary === 'string' && raw.summary.trim().length > 0
        ? raw.summary
        : undefined;

  if (
    (candidate.synopsis === undefined || candidate.synopsis === null) &&
    fallbackSynopsis
  ) {
    candidate.synopsis = fallbackSynopsis.slice(0, 50000);
    detailsPatch.synopsis = candidate.synopsis;
    hasChanges = true;
  }

  for (const deprecatedKey of DEPRECATED_BOOK_DETAILS_KEYS) {
    if (Object.prototype.hasOwnProperty.call(raw, deprecatedKey)) {
      delete candidate[deprecatedKey];
      detailsPatch[deprecatedKey] = FieldValue.delete();
      hasChanges = true;
    }
  }

  if (candidate.clusterCoordinates !== undefined) {
    const normalizedCoords = normalizeLegacyClusterCoordinates(
      candidate.clusterCoordinates,
    );
    if (normalizedCoords.mutated) {
      candidate.clusterCoordinates = normalizedCoords.value;
      detailsPatch.clusterCoordinates = normalizedCoords.value;
      hasChanges = true;
    }
  }

  return hasChanges ? detailsPatch : null;
}

const LIBRARY_BOOK_PATH_REGEX =
  /^\/?libraries\/([a-zA-Z0-9_-]{1,128})\/books\/([a-zA-Z0-9_-]{1,128})$/;
const LIBRARY_BOOK_DETAILS_PATH_REGEX =
  /^\/?libraries\/([a-zA-Z0-9_-]{1,128})\/bookDetails\/([a-zA-Z0-9_-]{1,128})$/;

export function canRunBackgroundSelfHeal(): boolean {
  if (process.env.VITEST === 'true') {
    const fnWithMock = getAdminDb as typeof getAdminDb & {mock?: unknown};
    return Boolean(fnWithMock.mock);
  }
  return true;
}

interface QueuedBookHealEntry {
  libraryId: string;
  bookId: string;
  plan: BookSelfHealPlan;
}

interface QueuedDetailsHealEntry {
  libraryId: string;
  bookId: string;
  detailsPatch: Record<string, unknown>;
}

const pendingBookHeals = new Map<string, QueuedBookHealEntry>();
const pendingDetailsHeals = new Map<string, QueuedDetailsHealEntry>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

async function flushQueuedBookSelfHeals(): Promise<void> {
  flushTimer = null;
  if (pendingBookHeals.size === 0 && pendingDetailsHeals.size === 0) {
    return;
  }

  const bookEntries = Array.from(pendingBookHeals.values());
  const detailsEntries = Array.from(pendingDetailsHeals.values());
  pendingBookHeals.clear();
  pendingDetailsHeals.clear();

  try {
    const db = getAdminDb();
    const MAX_ENTRIES_PER_BATCH = 180;

    for (let i = 0; i < bookEntries.length; i += MAX_ENTRIES_PER_BATCH) {
      const chunk = bookEntries.slice(i, i + MAX_ENTRIES_PER_BATCH);
      const batch = db.batch();
      let stagedOps = 0;

      for (const entry of chunk) {
        const libRef = db.collection('libraries').doc(entry.libraryId);
        const bookRef = libRef.collection('books').doc(entry.bookId);

        if (Object.keys(entry.plan.bookPatch).length > 0) {
          validateFirestoreWritePayload(
            storedBookDocSchema.partial(),
            entry.plan.bookPatch,
            {
              entity: 'StoredBookDoc',
              documentPath: `/libraries/${entry.libraryId}/books/${entry.bookId}`,
              operation: 'update',
            },
          );
          batch.update(bookRef, entry.plan.bookPatch);
          stagedOps++;
        }

        if (
          entry.plan.rescuedHeavy &&
          Object.keys(entry.plan.rescuedHeavy).length > 0
        ) {
          const detailsRef = libRef.collection('bookDetails').doc(entry.bookId);
          validateFirestoreWritePayload(
            storedBookDetailsDocSchema.partial(),
            entry.plan.rescuedHeavy,
            {
              entity: 'StoredBookDetailsDoc',
              documentPath: `/libraries/${entry.libraryId}/bookDetails/${entry.bookId}`,
              operation: 'upsert',
            },
          );
          batch.set(detailsRef, entry.plan.rescuedHeavy, {merge: true});
          stagedOps++;
        }
      }

      if (stagedOps > 0) {
        try {
          await batch.commit();
        } catch {
          await Promise.all(
            chunk.map(async entry => {
              const libRef = db.collection('libraries').doc(entry.libraryId);
              if (Object.keys(entry.plan.bookPatch).length > 0) {
                await libRef
                  .collection('books')
                  .doc(entry.bookId)
                  .update(entry.plan.bookPatch)
                  .catch(() => {});
              }
              if (
                entry.plan.rescuedHeavy &&
                Object.keys(entry.plan.rescuedHeavy).length > 0
              ) {
                await libRef
                  .collection('bookDetails')
                  .doc(entry.bookId)
                  .set(entry.plan.rescuedHeavy, {merge: true})
                  .catch(() => {});
              }
            }),
          );
        }
      }
    }

    for (let i = 0; i < detailsEntries.length; i += MAX_ENTRIES_PER_BATCH) {
      const chunk = detailsEntries.slice(i, i + MAX_ENTRIES_PER_BATCH);
      const batch = db.batch();
      let stagedOps = 0;

      for (const entry of chunk) {
        const detailsRef = db
          .collection('libraries')
          .doc(entry.libraryId)
          .collection('bookDetails')
          .doc(entry.bookId);
        validateFirestoreWritePayload(
          storedBookDetailsDocSchema.partial(),
          entry.detailsPatch,
          {
            entity: 'StoredBookDetailsDoc',
            documentPath: `/libraries/${entry.libraryId}/bookDetails/${entry.bookId}`,
            operation: 'update',
          },
        );
        batch.update(detailsRef, entry.detailsPatch);
        stagedOps++;
      }

      if (stagedOps > 0) {
        await batch.commit().catch(() => {});
      }
    }
  } catch (err) {
    console.warn(
      '[LegacyQuarantine] Background book self-heal error:',
      formatFirestoreAdminError(err),
    );
  }
}

function ensureSelfHealFlushScheduled(): void {
  if (flushTimer !== null) {
    return;
  }
  flushTimer = setTimeout(() => {
    void flushQueuedBookSelfHeals();
  }, 15);
  flushTimer.unref?.();
}

export function scheduleBookSelfHeal(
  documentPath: string,
  plan: BookSelfHealPlan,
): void {
  if (!canRunBackgroundSelfHeal()) {
    return;
  }
  const match = LIBRARY_BOOK_PATH_REGEX.exec(documentPath);
  if (!match) {
    return;
  }
  const [, libraryId, bookId] = match;
  const key = `${libraryId}:${bookId}`;
  pendingBookHeals.set(key, {libraryId, bookId, plan});
  ensureSelfHealFlushScheduled();
}

export function scheduleBookDetailsSelfHeal(
  documentPath: string,
  detailsPatch: Record<string, unknown>,
): void {
  if (!canRunBackgroundSelfHeal()) {
    return;
  }
  const match = LIBRARY_BOOK_DETAILS_PATH_REGEX.exec(documentPath);
  if (!match) {
    return;
  }
  const [, libraryId, bookId] = match;
  const key = `${libraryId}:${bookId}`;
  pendingDetailsHeals.set(key, {libraryId, bookId, detailsPatch});
  ensureSelfHealFlushScheduled();
}
