import type {LocalReadingMutationBookHint} from '../../stores/entityCacheStore';
import {
  OFFLINE_OUTBOX_SCHEMA_VERSION,
  type BookReviewIntent,
  type OfflineDomainIntent,
  type OfflineOutboxEntry,
  type OfflineOutboxEntryStatus,
  type OfflineReadingStatus,
  type ReadingProgressIntent,
} from './intents';

const VALID_READING_STATUSES = new Set<string>([
  'want_to_read',
  'reading',
  'finished',
  'abandoned',
  'unset',
]);
const VALID_READ_MARKERS = new Set<string>(['manual', 'bulk']);
const VALID_ENTRY_STATUSES = new Set<string>(['pending', 'syncing', 'failed']);

const ALLOWED_ENTRY_KEYS = new Set<string>([
  'schemaVersion',
  'id',
  'uid',
  'dedupeKey',
  'intent',
  'createdAt',
  'clientUpdatedAt',
  'attempts',
  'status',
  'lastError',
  'lastErrorCode',
  'nextRetryAtMs',
]);

const ALLOWED_PROGRESS_KEYS = new Set<string>([
  'kind',
  'libraryId',
  'bookId',
  'status',
  'swipeSkipOnly',
  'rating',
  'readMarker',
  'startedAt',
  'finishedAt',
  'isSwipeDecision',
  'reviewedAt',
  'bookTitle',
  'bookAuthor',
  'bookHint',
]);

const ALLOWED_REVIEW_KEYS = new Set<string>([
  'kind',
  'libraryId',
  'bookId',
  'rating',
  'text',
  'userName',
  'bookTitle',
  'bookAuthor',
  'forceOverwrite',
]);

const ALLOWED_BOOK_HINT_KEYS = new Set<string>([
  'title',
  'author',
  'libraryName',
  'coverUrl',
  'coverUrlRaw',
  'isbn',
  'publishedDate',
  'primaryGenre',
  'subgenres',
  'series',
  'synopsis',
  'format',
  'ownershipStatus',
  'addedAt',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function hasOnlyAllowedKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): boolean {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      return false;
    }
  }
  return true;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

function isOptionalNullableString(
  value: unknown,
): value is string | null | undefined {
  return value === undefined || value === null || typeof value === 'string';
}

function isValidRating(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 5
  );
}

function validateBookHint(
  raw: unknown,
): LocalReadingMutationBookHint | undefined | null {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainObject(raw) || !hasOnlyAllowedKeys(raw, ALLOWED_BOOK_HINT_KEYS)) {
    return null;
  }
  if (typeof raw.title !== 'string' || typeof raw.author !== 'string') {
    return null;
  }
  if (
    !isOptionalString(raw.libraryName) ||
    !isOptionalString(raw.coverUrl) ||
    !isOptionalString(raw.coverUrlRaw) ||
    !isOptionalString(raw.isbn) ||
    !isOptionalString(raw.publishedDate) ||
    !isOptionalString(raw.primaryGenre) ||
    !isOptionalString(raw.series) ||
    !isOptionalString(raw.synopsis) ||
    !isOptionalString(raw.addedAt)
  ) {
    return null;
  }
  if (
    raw.subgenres !== undefined &&
    (!Array.isArray(raw.subgenres) ||
      !raw.subgenres.every(s => typeof s === 'string'))
  ) {
    return null;
  }
  if (
    raw.format !== undefined &&
    raw.format !== 'physical' &&
    raw.format !== 'digital'
  ) {
    return null;
  }
  if (
    raw.ownershipStatus !== undefined &&
    raw.ownershipStatus !== 'owned' &&
    raw.ownershipStatus !== 'unowned'
  ) {
    return null;
  }

  return {
    title: raw.title,
    author: raw.author,
    ...(raw.libraryName !== undefined ? {libraryName: raw.libraryName} : {}),
    ...(raw.coverUrl !== undefined ? {coverUrl: raw.coverUrl} : {}),
    ...(raw.coverUrlRaw !== undefined ? {coverUrlRaw: raw.coverUrlRaw} : {}),
    ...(raw.isbn !== undefined ? {isbn: raw.isbn} : {}),
    ...(raw.publishedDate !== undefined
      ? {publishedDate: raw.publishedDate}
      : {}),
    ...(raw.primaryGenre !== undefined ? {primaryGenre: raw.primaryGenre} : {}),
    ...(raw.subgenres !== undefined ? {subgenres: raw.subgenres} : {}),
    ...(raw.series !== undefined ? {series: raw.series} : {}),
    ...(raw.synopsis !== undefined ? {synopsis: raw.synopsis} : {}),
    ...(raw.format !== undefined ? {format: raw.format} : {}),
    ...(raw.ownershipStatus !== undefined
      ? {ownershipStatus: raw.ownershipStatus}
      : {}),
    ...(raw.addedAt !== undefined ? {addedAt: raw.addedAt} : {}),
  };
}

function validateDomainIntent(raw: unknown): OfflineDomainIntent | null {
  if (!isPlainObject(raw)) {
    return null;
  }

  if (raw.kind === 'reading_progress') {
    if (!hasOnlyAllowedKeys(raw, ALLOWED_PROGRESS_KEYS)) {
      return null;
    }
    if (!isNonEmptyString(raw.libraryId) || !isNonEmptyString(raw.bookId)) {
      return null;
    }
    if (
      raw.status !== undefined &&
      (typeof raw.status !== 'string' ||
        !VALID_READING_STATUSES.has(raw.status))
    ) {
      return null;
    }
    if (
      raw.swipeSkipOnly !== undefined &&
      typeof raw.swipeSkipOnly !== 'boolean'
    ) {
      return null;
    }
    if (raw.rating !== undefined && !isValidRating(raw.rating)) {
      return null;
    }
    if (
      raw.readMarker !== undefined &&
      raw.readMarker !== null &&
      (typeof raw.readMarker !== 'string' ||
        !VALID_READ_MARKERS.has(raw.readMarker))
    ) {
      return null;
    }
    if (
      !isOptionalNullableString(raw.startedAt) ||
      !isOptionalNullableString(raw.finishedAt) ||
      !isOptionalNullableString(raw.reviewedAt) ||
      !isOptionalString(raw.bookTitle) ||
      !isOptionalString(raw.bookAuthor)
    ) {
      return null;
    }
    if (
      raw.isSwipeDecision !== undefined &&
      typeof raw.isSwipeDecision !== 'boolean'
    ) {
      return null;
    }
    const validatedHint = validateBookHint(raw.bookHint);
    if (validatedHint === null) {
      return null;
    }

    const intent: ReadingProgressIntent = {
      kind: 'reading_progress',
      libraryId: raw.libraryId,
      bookId: raw.bookId,
      ...(raw.status !== undefined
        ? {status: raw.status as OfflineReadingStatus}
        : {}),
      ...(raw.swipeSkipOnly !== undefined
        ? {swipeSkipOnly: raw.swipeSkipOnly}
        : {}),
      ...(raw.rating !== undefined ? {rating: raw.rating} : {}),
      ...(raw.readMarker !== undefined
        ? {readMarker: raw.readMarker as 'manual' | 'bulk' | null}
        : {}),
      ...(raw.startedAt !== undefined ? {startedAt: raw.startedAt} : {}),
      ...(raw.finishedAt !== undefined ? {finishedAt: raw.finishedAt} : {}),
      ...(raw.isSwipeDecision !== undefined
        ? {isSwipeDecision: raw.isSwipeDecision}
        : {}),
      ...(raw.reviewedAt !== undefined ? {reviewedAt: raw.reviewedAt} : {}),
      ...(raw.bookTitle !== undefined ? {bookTitle: raw.bookTitle} : {}),
      ...(raw.bookAuthor !== undefined ? {bookAuthor: raw.bookAuthor} : {}),
      ...(validatedHint !== undefined ? {bookHint: validatedHint} : {}),
    };
    return intent;
  }

  if (raw.kind === 'book_review') {
    if (!hasOnlyAllowedKeys(raw, ALLOWED_REVIEW_KEYS)) {
      return null;
    }
    if (
      !isNonEmptyString(raw.libraryId) ||
      !isNonEmptyString(raw.bookId) ||
      !isValidRating(raw.rating) ||
      typeof raw.text !== 'string' ||
      raw.text.length < 1 ||
      raw.text.length > 5000 ||
      typeof raw.userName !== 'string' ||
      !isOptionalString(raw.bookTitle) ||
      !isOptionalString(raw.bookAuthor)
    ) {
      return null;
    }
    if (
      raw.forceOverwrite !== undefined &&
      typeof raw.forceOverwrite !== 'boolean'
    ) {
      return null;
    }

    const intent: BookReviewIntent = {
      kind: 'book_review',
      libraryId: raw.libraryId,
      bookId: raw.bookId,
      rating: raw.rating,
      text: raw.text,
      userName: raw.userName,
      ...(raw.bookTitle !== undefined ? {bookTitle: raw.bookTitle} : {}),
      ...(raw.bookAuthor !== undefined ? {bookAuthor: raw.bookAuthor} : {}),
      ...(raw.forceOverwrite !== undefined
        ? {forceOverwrite: raw.forceOverwrite}
        : {}),
    };
    return intent;
  }

  return null;
}

/**
 * Strictly validates and decodes a persisted outbox record without pulling heavy
 * schema-library bundles into the client root entry. Returns `null` for
 * corrupted, unrecognized-key, or schema-incompatible records.
 */
export function decodeOutboxEntry(raw: unknown): OfflineOutboxEntry | null {
  if (!isPlainObject(raw) || !hasOnlyAllowedKeys(raw, ALLOWED_ENTRY_KEYS)) {
    return null;
  }
  if (raw.schemaVersion !== OFFLINE_OUTBOX_SCHEMA_VERSION) {
    return null;
  }
  if (
    !isNonEmptyString(raw.id) ||
    !isNonEmptyString(raw.uid) ||
    !isNonEmptyString(raw.dedupeKey) ||
    !isNonEmptyString(raw.createdAt) ||
    !isNonEmptyString(raw.clientUpdatedAt)
  ) {
    return null;
  }
  if (
    typeof raw.attempts !== 'number' ||
    !Number.isInteger(raw.attempts) ||
    raw.attempts < 0
  ) {
    return null;
  }
  if (typeof raw.status !== 'string' || !VALID_ENTRY_STATUSES.has(raw.status)) {
    return null;
  }
  if (
    !isOptionalString(raw.lastError) ||
    !isOptionalString(raw.lastErrorCode)
  ) {
    return null;
  }
  if (
    raw.nextRetryAtMs !== undefined &&
    (typeof raw.nextRetryAtMs !== 'number' ||
      !Number.isFinite(raw.nextRetryAtMs))
  ) {
    return null;
  }

  const intent = validateDomainIntent(raw.intent);
  if (!intent) {
    return null;
  }

  return {
    schemaVersion: OFFLINE_OUTBOX_SCHEMA_VERSION,
    id: raw.id,
    uid: raw.uid,
    dedupeKey: raw.dedupeKey,
    intent,
    createdAt: raw.createdAt,
    clientUpdatedAt: raw.clientUpdatedAt,
    attempts: raw.attempts,
    status: raw.status as OfflineOutboxEntryStatus,
    ...(raw.lastError !== undefined ? {lastError: raw.lastError} : {}),
    ...(raw.lastErrorCode !== undefined
      ? {lastErrorCode: raw.lastErrorCode}
      : {}),
    ...(raw.nextRetryAtMs !== undefined
      ? {nextRetryAtMs: raw.nextRetryAtMs}
      : {}),
  };
}

/**
 * Validates an outbox entry before persistence and strips any undefined properties.
 */
export function encodeOutboxEntry(
  entry: OfflineOutboxEntry,
): OfflineOutboxEntry {
  const validated = decodeOutboxEntry(entry);
  if (!validated) {
    throw new Error('Invalid offline outbox entry payload');
  }
  return validated;
}
