import {FieldValue} from 'firebase-admin/firestore';
import {getAdminDb} from '../firebaseAdmin';
import {
  safeIdSchema,
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {
  computeReadingStateKey,
  resolveReadingStateKeyType,
  storedUserReadingStateDocSchema,
  userReadingStateBookSnapshotSchema,
  type ReadingStateKeyType,
} from '../../../schemas/readingState';
import {normalizeIsbnForDedupe} from '../../../lib/catalogNormalization';
import {normalizeFirestoreTimestamp} from './bookPartitioner';
import type {
  Book,
  ExportReviewEntry,
  ReadMarker,
  ReadingStatusValue,
  StoredUserReadingStateDoc,
  UserReadingState,
  UserReadingStateBookSnapshot,
} from '../../../types';

export {computeReadingStateKey, resolveReadingStateKeyType};

const MAX_SNAPSHOT_COVER_URL_LENGTH = 2048;

/**
 * Normalizes a book identifier that may either be a raw Firestore document ID (`abc123`)
 * or a canonical `readingStates` key (`book:<libId>:<bookId>` or `ext:<isbn>`).
 */
export function parseBookOrStateIdentifier(rawId: string): {
  cleanBookId: string;
  libraryIdFromId?: string;
  isbnFromId?: string;
} {
  const trimmed = (rawId || '').trim();
  if (trimmed.startsWith('book:')) {
    const parts = trimmed.split(':');
    if (parts.length === 3 && parts[1] && parts[2]) {
      return {
        cleanBookId: parts[2],
        libraryIdFromId: parts[1],
      };
    }
  }
  if (trimmed.startsWith('ext:')) {
    const extValue = trimmed.slice('ext:'.length).trim();
    const cleanIsbn = normalizeIsbnForDedupe(extValue);
    const isNumericOrIsbn = /^[0-9X]+$/i.test(extValue);
    return {
      cleanBookId:
        cleanIsbn && isNumericOrIsbn
          ? `ext_${cleanIsbn}`
          : extValue || 'unknown_book',
      ...(cleanIsbn && isNumericOrIsbn ? {isbnFromId: cleanIsbn} : {}),
    };
  }
  return {
    cleanBookId: trimmed,
  };
}

function resolveSafeBookId(
  rawBookId: string,
  bookData?: Record<string, unknown>,
): string {
  const dataBookId =
    typeof bookData?.id === 'string'
      ? bookData.id.trim()
      : typeof bookData?.bookId === 'string'
        ? bookData.bookId.trim()
        : '';
  if (dataBookId && safeIdSchema.safeParse(dataBookId).success) {
    return dataBookId;
  }
  const {cleanBookId} = parseBookOrStateIdentifier(rawBookId);
  if (safeIdSchema.safeParse(cleanBookId).success) {
    return cleanBookId;
  }
  return 'unknown_book';
}

function sanitizeCoverUrlForStub(rawCoverUrl: unknown): string | undefined {
  if (typeof rawCoverUrl !== 'string') {
    return undefined;
  }
  const trimmed = rawCoverUrl.trim();
  if (!trimmed || trimmed.length > MAX_SNAPSHOT_COVER_URL_LENGTH) {
    return undefined;
  }
  if (trimmed.toLowerCase().startsWith('data:') && trimmed.length > 1500) {
    return undefined;
  }
  return trimmed;
}

/**
 * Strongly typed Firestore write payload for `/users/{userId}/readingStates/{stateKey}`.
 * Extends `StoredUserReadingStateDoc` while allowing `FieldValue.serverTimestamp()` and `FieldValue.delete()`.
 */
export interface StoredUserReadingStateWritePayload extends Omit<
  Partial<StoredUserReadingStateDoc>,
  'updatedAt' | 'readStatusReviewedAt' | 'readMarker' | 'finishedAt'
> {
  id: string;
  userId: string;
  keyType: ReadingStateKeyType;
  bookId: string;
  updatedAt: unknown;
  finishedAt?: unknown;
  readMarker?: unknown;
  readStatusReviewedAt?: unknown;
}

export function getReadingStatesCollection(
  db: FirebaseFirestore.Firestore,
  userId: string,
): FirebaseFirestore.CollectionReference | undefined {
  if (!userId) {
    return undefined;
  }
  return db.collection('users').doc(userId).collection('readingStates');
}

export function buildBookSnapshotFromData(
  bookData: Record<string, unknown>,
  options?: {
    bookId?: string;
    libraryId?: string;
    libraryName?: string;
  },
): UserReadingStateBookSnapshot {
  const title = (
    typeof bookData.title === 'string' && bookData.title.trim().length > 0
      ? bookData.title.trim()
      : 'Untitled Book'
  ).slice(0, 300);
  const author = (
    typeof bookData.author === 'string' && bookData.author.trim().length > 0
      ? bookData.author.trim()
      : 'Unknown Author'
  ).slice(0, 300);
  const isbn =
    typeof bookData.isbn === 'string' && bookData.isbn.trim().length > 0
      ? bookData.isbn.trim().slice(0, 64)
      : undefined;
  const cleanIsbn =
    typeof bookData.cleanIsbn === 'string' &&
    bookData.cleanIsbn.trim().length > 0
      ? bookData.cleanIsbn.trim().slice(0, 64)
      : normalizeIsbnForDedupe(isbn)?.slice(0, 64) || undefined;

  const rawBookIdCandidate =
    options?.bookId ||
    (typeof bookData.id === 'string'
      ? bookData.id
      : typeof bookData.bookId === 'string'
        ? bookData.bookId
        : undefined);
  const safeSnapshotBookId = rawBookIdCandidate
    ? resolveSafeBookId(rawBookIdCandidate, bookData)
    : undefined;

  const rawLibId =
    options?.libraryId ||
    (typeof bookData.libraryId === 'string' ? bookData.libraryId : undefined);
  const safeLibraryId =
    rawLibId &&
    rawLibId !== 'external' &&
    safeIdSchema.safeParse(rawLibId).success
      ? rawLibId
      : undefined;

  const rawLibName =
    options?.libraryName ||
    (typeof bookData.libraryName === 'string'
      ? bookData.libraryName
      : undefined);
  const safeCoverUrl = sanitizeCoverUrlForStub(bookData.coverUrl);

  const candidate: UserReadingStateBookSnapshot = {
    title,
    author,
    ...(isbn ? {isbn} : {}),
    ...(cleanIsbn ? {cleanIsbn} : {}),
    ...(safeCoverUrl ? {coverUrl: safeCoverUrl} : {}),
    ...(typeof bookData.publishedDate === 'string' && bookData.publishedDate
      ? {publishedDate: bookData.publishedDate.slice(0, 100)}
      : {}),
    ...(typeof bookData.primaryGenre === 'string' && bookData.primaryGenre
      ? {primaryGenre: bookData.primaryGenre.slice(0, 200)}
      : {}),
    ...(typeof bookData.series === 'string' && bookData.series
      ? {series: bookData.series.slice(0, 200)}
      : {}),
    ...(bookData.format === 'physical' || bookData.format === 'digital'
      ? {format: bookData.format}
      : {}),
    ...(safeLibraryId ? {libraryId: safeLibraryId} : {}),
    ...(typeof rawLibName === 'string' && rawLibName.trim().length > 0
      ? {libraryName: rawLibName.trim().slice(0, 200)}
      : {}),
    ...(safeSnapshotBookId ? {bookId: safeSnapshotBookId} : {}),
    ...(bookData.ownershipStatus === 'owned' ||
    bookData.ownershipStatus === 'unowned'
      ? {ownershipStatus: bookData.ownershipStatus}
      : {}),
  };

  return validateFirestoreReadPayload(
    userReadingStateBookSnapshotSchema,
    candidate,
    {
      entity: 'UserReadingStateBookSnapshot',
      operation: 'read',
    },
  );
}

export interface BuildReadingStateMutationOptions {
  userId: string;
  bookId: string;
  libraryId?: string;
  libraryName?: string;
  isbn?: string | null;
  cleanIsbn?: string | null;
  status?: ReadingStatusValue;
  rating?: number;
  reviewText?: string;
  reviewedAt?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  readMarker?: ReadMarker | null;
  clearReadMarker?: boolean;
  readStatusReviewedAt?: string | null;
  clearReadStatusReviewedAt?: boolean;
  lastClientMutationId?: string;
  lastClientUpdatedAt?: string;
  bookData?: Record<string, unknown>;
}

const MAX_FUTURE_CLOCK_SKEW_MS = 60_000;
const MAX_PAST_OFFLINE_AGE_MS = 1000 * 60 * 60 * 24 * 30;

/**
 * Clamps a client-supplied ISO timestamp into `[serverNow - 30d, serverNow + 60s]`
 * so skewed client clocks cannot poison causal LWW conflict resolution into the future.
 */
export function clampClientMutationTimestamp(
  clientIso: string | undefined,
  serverNowMs = Date.now(),
): string {
  if (!clientIso || typeof clientIso !== 'string') {
    return new Date(serverNowMs).toISOString();
  }
  const parsedMs = Date.parse(clientIso);
  if (!Number.isFinite(parsedMs)) {
    return new Date(serverNowMs).toISOString();
  }
  const upperBound = serverNowMs + MAX_FUTURE_CLOCK_SKEW_MS;
  const lowerBound = serverNowMs - MAX_PAST_OFFLINE_AGE_MS;
  const clampedMs = Math.min(upperBound, Math.max(lowerBound, parsedMs));
  return new Date(clampedMs).toISOString();
}

/**
 * Typed Firestore converter and builder for `/users/{userId}/readingStates/{stateKey}`.
 */
export const readingStateConverter = {
  toUpsertDoc(options: BuildReadingStateMutationOptions): {
    stateKey: string;
    payload: StoredUserReadingStateWritePayload;
  } {
    const {isbnFromId, libraryIdFromId} = parseBookOrStateIdentifier(
      options.bookId,
    );
    const safeBookId = resolveSafeBookId(options.bookId, options.bookData);
    const effectiveLibraryId =
      options.libraryId ||
      libraryIdFromId ||
      (typeof options.bookData?.libraryId === 'string'
        ? options.bookData.libraryId
        : undefined);
    const normalizedIsbn = normalizeIsbnForDedupe(
      options.cleanIsbn ||
        options.isbn ||
        isbnFromId ||
        (typeof options.bookData?.cleanIsbn === 'string'
          ? options.bookData.cleanIsbn
          : typeof options.bookData?.isbn === 'string'
            ? options.bookData.isbn
            : undefined),
    );
    const stateKey = computeReadingStateKey({
      libraryId: effectiveLibraryId,
      cleanIsbn: normalizedIsbn,
      bookId: safeBookId,
    });
    const keyType = resolveReadingStateKeyType(stateKey);
    const nowIso = new Date().toISOString();

    const payload: StoredUserReadingStateWritePayload = {
      id: stateKey,
      userId: options.userId,
      keyType,
      ...(normalizedIsbn.length > 0 ? {cleanIsbn: normalizedIsbn} : {}),
      bookId: safeBookId,
      ...(effectiveLibraryId && effectiveLibraryId !== 'external'
        ? {libraryId: effectiveLibraryId}
        : {}),
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (options.status !== undefined) {
      payload.status = options.status;
      if (options.startedAt === undefined && options.status === 'reading') {
        payload.startedAt = nowIso;
      }
      if (options.status === 'finished') {
        const effectiveReadMarker: ReadMarker = options.readMarker ?? 'manual';
        payload.readMarker = effectiveReadMarker;
        if (options.finishedAt === undefined) {
          payload.finishedAt = effectiveReadMarker === 'bulk' ? null : nowIso;
        }
      } else {
        payload.readMarker = FieldValue.delete();
      }
    } else if (options.clearReadMarker) {
      payload.readMarker = FieldValue.delete();
    } else if (options.readMarker !== undefined) {
      payload.readMarker = options.readMarker;
    }

    if (options.startedAt !== undefined) {
      payload.startedAt = options.startedAt;
    }
    if (options.finishedAt !== undefined) {
      payload.finishedAt = options.finishedAt;
    }

    if (typeof options.rating === 'number' && options.rating >= 1) {
      payload.rating = options.rating;
    }

    if (options.reviewText !== undefined) {
      payload.reviewText = options.reviewText;
      payload.reviewedAt = options.reviewedAt ?? nowIso;
    }

    if (options.clearReadStatusReviewedAt) {
      payload.readStatusReviewedAt = FieldValue.delete();
    } else if (options.readStatusReviewedAt !== undefined) {
      payload.readStatusReviewedAt = options.readStatusReviewedAt;
    }

    if (
      typeof options.lastClientMutationId === 'string' &&
      options.lastClientMutationId.trim().length > 0
    ) {
      payload.lastClientMutationId = options.lastClientMutationId.trim();
    }
    if (
      typeof options.lastClientUpdatedAt === 'string' &&
      options.lastClientUpdatedAt.trim().length > 0
    ) {
      payload.lastClientUpdatedAt = options.lastClientUpdatedAt.trim();
    }

    if (options.bookData && Object.keys(options.bookData).length > 0) {
      payload.bookSnapshot = buildBookSnapshotFromData(options.bookData, {
        bookId: safeBookId,
        libraryId: effectiveLibraryId,
        libraryName: options.libraryName,
      });
    }

    validateFirestoreWritePayload(storedUserReadingStateDocSchema, payload, {
      entity: 'StoredUserReadingStateDoc',
      documentPath: `/users/${options.userId}/readingStates/${stateKey}`,
      operation: 'upsert',
    });

    return {stateKey, payload};
  },

  fromFirestore(
    docId: string,
    raw: Record<string, unknown>,
    fallbackUserId = 'unknown_user',
  ): StoredUserReadingStateDoc {
    const status =
      typeof raw.status === 'string'
        ? (raw.status as ReadingStatusValue)
        : undefined;
    const rating =
      typeof raw.rating === 'number' && raw.rating >= 1
        ? raw.rating
        : undefined;
    const reviewText =
      typeof raw.reviewText === 'string' ? raw.reviewText : undefined;
    const reviewedAt = normalizeFirestoreTimestamp(raw.reviewedAt);
    const startedAt = normalizeFirestoreTimestamp(raw.startedAt);
    const finishedAt = normalizeFirestoreTimestamp(raw.finishedAt);
    const readMarker: ReadMarker | undefined =
      raw.readMarker === 'manual' || raw.readMarker === 'bulk'
        ? raw.readMarker
        : undefined;
    const readStatusReviewedAt = normalizeFirestoreTimestamp(
      raw.readStatusReviewedAt,
    );
    const updatedAt = normalizeFirestoreTimestamp(raw.updatedAt);

    let normalizedSnapshot: UserReadingStateBookSnapshot | undefined;
    if (raw.bookSnapshot && typeof raw.bookSnapshot === 'object') {
      normalizedSnapshot = validateFirestoreReadPayload(
        userReadingStateBookSnapshotSchema,
        raw.bookSnapshot as Record<string, unknown>,
        {
          entity: 'UserReadingStateBookSnapshot',
          documentPath: `readingStates/${docId}`,
          operation: 'read',
        },
      );
    }

    const resolvedUserId =
      typeof raw.userId === 'string' && raw.userId.trim().length > 0
        ? raw.userId
        : fallbackUserId;
    const resolvedKeyType: ReadingStateKeyType =
      raw.keyType === 'book' || raw.keyType === 'ext'
        ? raw.keyType
        : resolveReadingStateKeyType(docId);

    const candidate: Record<string, unknown> = {
      ...raw,
      id: docId,
      userId: resolvedUserId,
      keyType: resolvedKeyType,
    };

    if (typeof raw.cleanIsbn === 'string' && raw.cleanIsbn) {
      candidate.cleanIsbn = raw.cleanIsbn;
    } else {
      delete candidate.cleanIsbn;
    }
    if (typeof raw.bookId === 'string' && raw.bookId) {
      candidate.bookId = raw.bookId;
    } else {
      delete candidate.bookId;
    }
    if (typeof raw.libraryId === 'string' && raw.libraryId) {
      candidate.libraryId = raw.libraryId;
    } else {
      delete candidate.libraryId;
    }
    if (status !== undefined) {
      candidate.status = status;
    } else {
      delete candidate.status;
    }
    if (rating !== undefined) {
      candidate.rating = rating;
    } else {
      delete candidate.rating;
    }
    if (reviewText !== undefined) {
      candidate.reviewText = reviewText;
    } else {
      delete candidate.reviewText;
    }
    if (reviewedAt !== undefined) {
      candidate.reviewedAt = reviewedAt;
    } else if (raw.reviewedAt === null) {
      candidate.reviewedAt = null;
    } else {
      delete candidate.reviewedAt;
    }
    if (startedAt !== undefined) {
      candidate.startedAt = startedAt;
    } else if (raw.startedAt === null) {
      candidate.startedAt = null;
    } else {
      delete candidate.startedAt;
    }
    if (finishedAt !== undefined) {
      candidate.finishedAt = finishedAt;
    } else if (raw.finishedAt === null) {
      candidate.finishedAt = null;
    } else {
      delete candidate.finishedAt;
    }
    if (readMarker !== undefined) {
      candidate.readMarker = readMarker;
    } else if (raw.readMarker === null) {
      candidate.readMarker = null;
    } else {
      delete candidate.readMarker;
    }
    if (readStatusReviewedAt !== undefined) {
      candidate.readStatusReviewedAt = readStatusReviewedAt;
    } else if (raw.readStatusReviewedAt === null) {
      candidate.readStatusReviewedAt = null;
    } else {
      delete candidate.readStatusReviewedAt;
    }
    if (updatedAt !== undefined) {
      candidate.updatedAt = updatedAt;
    } else {
      delete candidate.updatedAt;
    }
    if (
      typeof raw.lastClientMutationId === 'string' &&
      raw.lastClientMutationId.trim().length > 0
    ) {
      candidate.lastClientMutationId = raw.lastClientMutationId.trim();
    } else {
      delete candidate.lastClientMutationId;
    }
    const normalizedLastClientUpdatedAt = normalizeFirestoreTimestamp(
      raw.lastClientUpdatedAt,
    );
    if (normalizedLastClientUpdatedAt !== undefined) {
      candidate.lastClientUpdatedAt = normalizedLastClientUpdatedAt;
    } else {
      delete candidate.lastClientUpdatedAt;
    }
    if (normalizedSnapshot !== undefined) {
      candidate.bookSnapshot = normalizedSnapshot;
    } else {
      delete candidate.bookSnapshot;
    }

    for (const k of Object.keys(candidate)) {
      if (candidate[k] === undefined) {
        delete candidate[k];
      }
    }

    return validateFirestoreReadPayload(
      storedUserReadingStateDocSchema,
      candidate,
      {
        entity: 'StoredUserReadingStateDoc',
        documentPath: `/users/${resolvedUserId}/readingStates/${docId}`,
        operation: 'read',
      },
    );
  },
};

export function buildReadingStateUpsertPayload(
  options: BuildReadingStateMutationOptions,
): {
  stateKey: string;
  payload: StoredUserReadingStateWritePayload;
} {
  return readingStateConverter.toUpsertDoc(options);
}

export function normalizeReadingStateDoc(
  docId: string,
  raw: Record<string, unknown>,
  fallbackUserId = 'unknown_user',
): Partial<UserReadingState> {
  return readingStateConverter.fromFirestore(docId, raw, fallbackUserId);
}

/**
 * Resolves a user's reading state from an in-memory map across canonical `book:<lib>:<id>` keys,
 * standalone `ext:<isbn>` keys, and cross-edition `cleanIsbn` matches.
 */
const readingStatesIsbnIndexCache = new WeakMap<
  Map<string, Partial<UserReadingState>>,
  {size: number; byIsbn: Map<string, Partial<UserReadingState>>}
>();

function getOrBuildIsbnIndex(
  readingStatesMap: Map<string, Partial<UserReadingState>>,
): Map<string, Partial<UserReadingState>> {
  const cached = readingStatesIsbnIndexCache.get(readingStatesMap);
  if (cached && cached.size === readingStatesMap.size) {
    return cached.byIsbn;
  }
  const byIsbn = new Map<string, Partial<UserReadingState>>();
  for (const entry of readingStatesMap.values()) {
    if (entry.cleanIsbn && !byIsbn.has(entry.cleanIsbn)) {
      byIsbn.set(entry.cleanIsbn, entry);
    }
  }
  readingStatesIsbnIndexCache.set(readingStatesMap, {
    size: readingStatesMap.size,
    byIsbn,
  });
  return byIsbn;
}

export function resolveReadingStateFromMap(
  readingStatesMap: Map<string, Partial<UserReadingState>>,
  target: {
    libraryId?: string;
    bookId: string;
    isbn?: string;
    cleanIsbn?: string;
  },
): Partial<UserReadingState> | undefined {
  if (readingStatesMap.size === 0) {
    return undefined;
  }

  const canonicalKey = computeReadingStateKey({
    libraryId: target.libraryId,
    isbn: target.isbn,
    cleanIsbn: target.cleanIsbn,
    bookId: target.bookId,
  });
  const directHit = readingStatesMap.get(canonicalKey);
  if (directHit) {
    return directHit;
  }

  const normalizedIsbn = normalizeIsbnForDedupe(
    target.cleanIsbn || target.isbn,
  );
  if (normalizedIsbn) {
    const extHit = readingStatesMap.get(`ext:${normalizedIsbn}`);
    if (extHit) {
      return extHit;
    }
    const isbnHit = getOrBuildIsbnIndex(readingStatesMap).get(normalizedIsbn);
    if (isbnHit) {
      return isbnHit;
    }
  }

  return undefined;
}

/**
 * Fetches the reading state document for a book using its canonical `book:<libraryId>:<bookId>` key
 * (with optional `ext:<cleanIsbn>` check when tracked as an external edition).
 */
export async function fetchUserReadingStateForBook(
  db: FirebaseFirestore.Firestore,
  userId: string,
  book: {id: string; libraryId?: string; isbn?: string; cleanIsbn?: string},
  options?: {alreadyCheckedKeys?: ReadonlySet<string>},
): Promise<Partial<UserReadingState> | undefined> {
  const readingStatesCol = getReadingStatesCollection(db, userId);
  if (!readingStatesCol) {
    return undefined;
  }

  const candidateKeys: string[] = [];
  const primaryKey = computeReadingStateKey({
    libraryId: book.libraryId,
    isbn: book.isbn,
    cleanIsbn: book.cleanIsbn,
    bookId: book.id,
  });
  if (!options?.alreadyCheckedKeys?.has(primaryKey)) {
    candidateKeys.push(primaryKey);
  }

  const normalizedIsbn = normalizeIsbnForDedupe(book.cleanIsbn || book.isbn);
  if (normalizedIsbn) {
    const extKey = `ext:${normalizedIsbn}`;
    if (
      !candidateKeys.includes(extKey) &&
      !options?.alreadyCheckedKeys?.has(extKey)
    ) {
      candidateKeys.push(extKey);
    }
  }

  if (candidateKeys.length === 0) {
    return undefined;
  }

  for (const key of candidateKeys) {
    const snap = await readingStatesCol.doc(key).get();
    if (snap.exists) {
      return normalizeReadingStateDoc(
        snap.id || key,
        snap.data() || {},
        userId,
      );
    }
  }

  return undefined;
}

/**
 * Loads all reading state documents for a user into a lookup Map keyed by `stateKey`.
 */
export async function fetchUserReadingStatesMap(
  db: FirebaseFirestore.Firestore,
  userId: string,
): Promise<Map<string, Partial<UserReadingState>>> {
  const map = new Map<string, Partial<UserReadingState>>();
  const readingStatesCol = getReadingStatesCollection(db, userId);
  if (!readingStatesCol) {
    return map;
  }

  const snap = await readingStatesCol.get();
  for (const doc of snap.docs) {
    const normalized = normalizeReadingStateDoc(
      doc.id,
      doc.data() || {},
      userId,
    );
    map.set(doc.id, normalized);
  }

  return map;
}

export const READING_STATE_OVERLAY_FIELDS = [
  'userId',
  'keyType',
  'cleanIsbn',
  'bookId',
  'libraryId',
  'status',
  'rating',
  'startedAt',
  'finishedAt',
  'readMarker',
  'readStatusReviewedAt',
  'updatedAt',
] as const;

/**
 * Loads lightweight reading-state overlay fields via Firestore `.select(...)` projection,
 * omitting `bookSnapshot` and `reviewText` wire bytes on catalog list/sync paths.
 */
export async function fetchUserReadingStatesProjection(
  db: FirebaseFirestore.Firestore,
  userId: string,
): Promise<Map<string, Partial<UserReadingState>>> {
  const map = new Map<string, Partial<UserReadingState>>();
  const readingStatesCol = getReadingStatesCollection(db, userId);
  if (!readingStatesCol) {
    return map;
  }

  const projectedQuery = readingStatesCol.select(
    ...READING_STATE_OVERLAY_FIELDS,
  );
  const snap = await projectedQuery.get();
  for (const doc of snap.docs) {
    const normalized = normalizeReadingStateDoc(
      doc.id,
      doc.data() || {},
      userId,
    );
    map.set(doc.id, normalized);
  }

  return map;
}

/**
 * Loads ONLY reading-state documents modified after `cutoffValue` via an indexed
 * `updatedAt > cutoffValue` query + `.select(...)` projection, avoiding full-collection
 * reading-state scans on steady-state incremental `book.syncChanges` polls.
 */
export async function fetchUserReadingStatesDelta(
  db: FirebaseFirestore.Firestore,
  userId: string,
  cutoffValue: unknown,
): Promise<Map<string, Partial<UserReadingState>>> {
  const map = new Map<string, Partial<UserReadingState>>();
  const readingStatesCol = getReadingStatesCollection(db, userId);
  if (!readingStatesCol) {
    return map;
  }

  const deltaQuery = readingStatesCol
    .where('updatedAt', '>', cutoffValue)
    .select(...READING_STATE_OVERLAY_FIELDS);
  const snap = await deltaQuery.get();
  for (const doc of snap.docs) {
    const normalized = normalizeReadingStateDoc(
      doc.id,
      doc.data() || {},
      userId,
    );
    map.set(doc.id, normalized);
  }

  return map;
}

/**
 * Loads only the caller's non-empty personal written reviews via a lightweight Firestore
 * `.select(...)` projection on `/users/{userId}/readingStates`, omitting `bookSnapshot` bytes.
 */
export async function fetchUserExportReviewsProjection(
  db: FirebaseFirestore.Firestore,
  userId: string,
): Promise<Record<string, ExportReviewEntry>> {
  const reviewsByKey: Record<string, ExportReviewEntry> = {};
  const readingStatesCol = getReadingStatesCollection(db, userId);
  if (!readingStatesCol) {
    return reviewsByKey;
  }

  const projectedQuery = readingStatesCol.select(
    'userId',
    'keyType',
    'cleanIsbn',
    'bookId',
    'libraryId',
    'rating',
    'reviewText',
    'reviewedAt',
    'updatedAt',
  );
  const snap = await projectedQuery.get();
  for (const doc of snap.docs) {
    const normalized = normalizeReadingStateDoc(
      doc.id,
      doc.data() || {},
      userId,
    );
    const trimmedReview = normalized.reviewText?.trim() || '';
    if (!trimmedReview) {
      continue;
    }
    reviewsByKey[doc.id] = {
      stateKey: doc.id,
      reviewText: trimmedReview,
      ...(normalized.reviewedAt !== undefined
        ? {reviewedAt: normalized.reviewedAt}
        : {}),
      ...(typeof normalized.rating === 'number'
        ? {rating: normalized.rating}
        : {}),
      ...(normalized.bookId ? {bookId: normalized.bookId} : {}),
      ...(normalized.libraryId ? {libraryId: normalized.libraryId} : {}),
      ...(normalized.cleanIsbn ? {cleanIsbn: normalized.cleanIsbn} : {}),
    };
  }

  return reviewsByKey;
}

/**
 * Convenience wrapper that loads a user's reading states Map from the canonical Admin DB.
 */
export async function loadUserReadingStatesMap(
  userId: string,
): Promise<Map<string, Partial<UserReadingState>>> {
  return fetchUserReadingStatesMap(getAdminDb(), userId);
}

/**
 * Convenience wrapper that loads a user's lightweight reading-state overlay Map
 * (omitting `bookSnapshot` and `reviewText`) from the canonical Admin DB.
 */
export async function loadUserReadingStatesProjection(
  userId: string,
): Promise<Map<string, Partial<UserReadingState>>> {
  return fetchUserReadingStatesProjection(getAdminDb(), userId);
}

/**
 * Overlays caller-scoped reading state fields onto a Book DTO.
 */
export function overlayReadingStateOnBook(
  book: Book,
  state?: Partial<UserReadingState>,
): Book {
  if (!state) {
    return book;
  }
  return {
    ...book,
    ...(state.status ? {readingStatus: state.status} : {}),
    ...(typeof state.rating === 'number' ? {userRating: state.rating} : {}),
    ...(state.readStatusReviewedAt !== undefined
      ? {readStatusReviewedAt: state.readStatusReviewedAt}
      : {}),
    ...(state.startedAt !== undefined ? {startedAt: state.startedAt} : {}),
    ...(state.finishedAt !== undefined ? {finishedAt: state.finishedAt} : {}),
    ...(state.readMarker !== undefined ? {readMarker: state.readMarker} : {}),
  };
}
