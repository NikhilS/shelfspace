import type {LocalReadingMutationBookHint} from '../../stores/entityCacheStore';
import type {ReadMarker, TrackedShelfStatus} from '../../types';

export const OFFLINE_OUTBOX_SCHEMA_VERSION = 1 as const;

export type OfflineReadingStatus = TrackedShelfStatus | 'unset';

export interface ReadingProgressIntent {
  kind: 'reading_progress';
  libraryId: string;
  bookId: string;
  status?: OfflineReadingStatus;
  swipeSkipOnly?: boolean;
  rating?: number;
  readMarker?: ReadMarker | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  isSwipeDecision?: boolean;
  reviewedAt?: string | null;
  bookTitle?: string;
  bookAuthor?: string;
  bookHint?: LocalReadingMutationBookHint;
}

export interface BookReviewIntent {
  kind: 'book_review';
  libraryId: string;
  bookId: string;
  rating: number;
  text: string;
  userName: string;
  bookTitle?: string;
  bookAuthor?: string;
  forceOverwrite?: boolean;
}

export type OfflineDomainIntent = ReadingProgressIntent | BookReviewIntent;

export type OfflineOutboxEntryStatus = 'pending' | 'syncing' | 'failed';

export interface OfflineOutboxEntry {
  schemaVersion: typeof OFFLINE_OUTBOX_SCHEMA_VERSION;
  id: string;
  uid: string;
  dedupeKey: string;
  intent: OfflineDomainIntent;
  createdAt: string;
  clientUpdatedAt: string;
  attempts: number;
  status: OfflineOutboxEntryStatus;
  lastError?: string;
  lastErrorCode?: string;
  nextRetryAtMs?: number;
}

export type ReviewConflictReason =
  'superseded_by_newer_review' | 'book_deleted';

export interface ReviewConflictNotice {
  id: string;
  uid: string;
  libraryId: string;
  bookId: string;
  bookTitle: string;
  bookAuthor?: string;
  draftRating: number;
  draftText: string;
  userName: string;
  reason: ReviewConflictReason;
  detectedAt: string;
}

let fallbackCounter = 0;

/**
 * Generates a unique client mutation ID (UUID v4 when Web Crypto is available).
 */
export function createClientMutationId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  fallbackCounter += 1;
  const rand = Math.random().toString(36).slice(2, 10);
  return `mut-${Date.now().toString(36)}-${fallbackCounter.toString(36)}-${rand}`;
}

/**
 * Computes the logical coalescing key for an offline domain intent.
 * Reading progress and written reviews occupy independent coalescing lanes so
 * status taps never overwrite pending review drafts and vice versa.
 */
export function computeOutboxDedupeKey(
  uid: string,
  intent: Pick<OfflineDomainIntent, 'kind' | 'libraryId' | 'bookId'>,
): string {
  return `${uid}::${intent.kind}::${intent.libraryId}::${intent.bookId}`;
}

function coalesceReadingProgressIntents(
  existing: ReadingProgressIntent,
  incoming: ReadingProgressIntent,
  clientUpdatedAtIso: string,
): ReadingProgressIntent {
  if (incoming.swipeSkipOnly && incoming.status === undefined) {
    const nextReviewedAt =
      incoming.reviewedAt !== undefined
        ? incoming.reviewedAt
        : clientUpdatedAtIso;
    if (existing.status !== undefined && !existing.swipeSkipOnly) {
      return {
        ...existing,
        isSwipeDecision: true,
        reviewedAt: nextReviewedAt,
        ...(incoming.bookTitle ? {bookTitle: incoming.bookTitle} : {}),
        ...(incoming.bookAuthor ? {bookAuthor: incoming.bookAuthor} : {}),
        ...(incoming.bookHint ? {bookHint: incoming.bookHint} : {}),
      };
    }
    return {
      kind: 'reading_progress',
      libraryId: incoming.libraryId,
      bookId: incoming.bookId,
      swipeSkipOnly: true,
      isSwipeDecision: true,
      reviewedAt: nextReviewedAt,
      ...(incoming.bookTitle || existing.bookTitle
        ? {bookTitle: incoming.bookTitle ?? existing.bookTitle}
        : {}),
      ...(incoming.bookAuthor || existing.bookAuthor
        ? {bookAuthor: incoming.bookAuthor ?? existing.bookAuthor}
        : {}),
      ...(incoming.bookHint || existing.bookHint
        ? {bookHint: incoming.bookHint ?? existing.bookHint}
        : {}),
    };
  }

  const nextStatus = incoming.status ?? existing.status ?? 'unset';
  const nextRating =
    incoming.rating !== undefined ? incoming.rating : existing.rating;

  let nextStartedAt: string | null | undefined;
  if (nextStatus === 'unset') {
    nextStartedAt = null;
  } else if (incoming.startedAt !== undefined) {
    nextStartedAt = incoming.startedAt;
  } else if (existing.startedAt !== undefined && existing.startedAt !== null) {
    // Preserve intermediate startedAt recorded earlier while offline
    // (e.g., want_to_read -> reading -> finished)
    nextStartedAt = existing.startedAt;
  } else if (nextStatus === 'reading') {
    nextStartedAt = clientUpdatedAtIso;
  } else {
    nextStartedAt = existing.startedAt;
  }

  let nextReadMarker: ReadMarker | null | undefined;
  let nextFinishedAt: string | null | undefined;
  if (nextStatus === 'finished') {
    nextReadMarker = incoming.readMarker ?? 'manual';
    if (nextReadMarker === 'bulk') {
      // Bulk-marked books must keep finishedAt: null so recency feeds stay clean
      nextFinishedAt = null;
    } else if (incoming.finishedAt !== undefined) {
      nextFinishedAt = incoming.finishedAt;
    } else {
      nextFinishedAt = clientUpdatedAtIso;
    }
  } else {
    nextReadMarker =
      incoming.readMarker !== undefined ? incoming.readMarker : null;
    nextFinishedAt =
      incoming.finishedAt !== undefined ? incoming.finishedAt : null;
  }

  const nextReviewedAt =
    incoming.reviewedAt !== undefined
      ? incoming.reviewedAt
      : existing.reviewedAt;

  return {
    kind: 'reading_progress',
    libraryId: incoming.libraryId,
    bookId: incoming.bookId,
    status: nextStatus,
    ...(nextRating !== undefined ? {rating: nextRating} : {}),
    ...(nextReadMarker !== undefined ? {readMarker: nextReadMarker} : {}),
    ...(nextStartedAt !== undefined ? {startedAt: nextStartedAt} : {}),
    ...(nextFinishedAt !== undefined ? {finishedAt: nextFinishedAt} : {}),
    ...(incoming.isSwipeDecision !== undefined
      ? {isSwipeDecision: incoming.isSwipeDecision}
      : existing.isSwipeDecision !== undefined
        ? {isSwipeDecision: existing.isSwipeDecision}
        : {}),
    ...(nextReviewedAt !== undefined ? {reviewedAt: nextReviewedAt} : {}),
    ...(incoming.bookTitle || existing.bookTitle
      ? {bookTitle: incoming.bookTitle ?? existing.bookTitle}
      : {}),
    ...(incoming.bookAuthor || existing.bookAuthor
      ? {bookAuthor: incoming.bookAuthor ?? existing.bookAuthor}
      : {}),
    ...(incoming.bookHint || existing.bookHint
      ? {bookHint: incoming.bookHint ?? existing.bookHint}
      : {}),
  };
}

function coalesceBookReviewIntents(
  existing: BookReviewIntent,
  incoming: BookReviewIntent,
): BookReviewIntent {
  return {
    kind: 'book_review',
    libraryId: incoming.libraryId,
    bookId: incoming.bookId,
    rating: incoming.rating,
    text: incoming.text,
    userName: incoming.userName || existing.userName,
    ...(incoming.bookTitle || existing.bookTitle
      ? {bookTitle: incoming.bookTitle ?? existing.bookTitle}
      : {}),
    ...(incoming.bookAuthor || existing.bookAuthor
      ? {bookAuthor: incoming.bookAuthor ?? existing.bookAuthor}
      : {}),
    ...(incoming.forceOverwrite !== undefined
      ? {forceOverwrite: incoming.forceOverwrite}
      : existing.forceOverwrite !== undefined
        ? {forceOverwrite: existing.forceOverwrite}
        : {}),
  };
}

/**
 * Pure domain coalescing function: creates a new entry or merges an incoming
 * intent into an existing queued entry targeting the same `(uid, kind, libraryId, bookId)`.
 *
 * Always assigns a fresh `id` (`clientMutationId`) so a subsequent user edit is
 * never misclassified by the server as a duplicate replay of an earlier mutation.
 */
export function coalesceOutboxEntry(
  existing: OfflineOutboxEntry | null,
  params: {
    uid: string;
    intent: OfflineDomainIntent;
    nowIso?: string;
    mutationId?: string;
  },
): OfflineOutboxEntry {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const id = params.mutationId ?? createClientMutationId();
  const dedupeKey = computeOutboxDedupeKey(params.uid, params.intent);

  if (!existing) {
    const normalizedIntent = normalizeStandaloneIntent(params.intent, nowIso);
    return {
      schemaVersion: OFFLINE_OUTBOX_SCHEMA_VERSION,
      id,
      uid: params.uid,
      dedupeKey,
      intent: normalizedIntent,
      createdAt: nowIso,
      clientUpdatedAt: nowIso,
      attempts: 0,
      status: 'pending',
    };
  }

  let mergedIntent: OfflineDomainIntent;
  if (
    existing.intent.kind === 'reading_progress' &&
    params.intent.kind === 'reading_progress'
  ) {
    mergedIntent = coalesceReadingProgressIntents(
      existing.intent,
      params.intent,
      nowIso,
    );
  } else if (
    existing.intent.kind === 'book_review' &&
    params.intent.kind === 'book_review'
  ) {
    mergedIntent = coalesceBookReviewIntents(existing.intent, params.intent);
  } else {
    mergedIntent = normalizeStandaloneIntent(params.intent, nowIso);
  }

  return {
    schemaVersion: OFFLINE_OUTBOX_SCHEMA_VERSION,
    id,
    uid: params.uid,
    dedupeKey,
    intent: mergedIntent,
    createdAt: existing.createdAt,
    clientUpdatedAt: nowIso,
    attempts: 0,
    status: 'pending',
  };
}

function normalizeStandaloneIntent(
  intent: OfflineDomainIntent,
  nowIso: string,
): OfflineDomainIntent {
  if (intent.kind !== 'reading_progress') {
    return intent;
  }
  const normalized: ReadingProgressIntent = {...intent};
  if (normalized.swipeSkipOnly && normalized.status === undefined) {
    normalized.isSwipeDecision = true;
    if (normalized.reviewedAt === undefined) {
      normalized.reviewedAt = nowIso;
    }
    return normalized;
  }
  if (normalized.status === 'reading' && normalized.startedAt === undefined) {
    normalized.startedAt = nowIso;
  }
  if (normalized.status === 'finished') {
    const effectiveMarker = normalized.readMarker ?? 'manual';
    normalized.readMarker = effectiveMarker;
    if (effectiveMarker === 'bulk') {
      normalized.finishedAt = null;
    } else if (normalized.finishedAt === undefined) {
      normalized.finishedAt = nowIso;
    }
  } else if (normalized.status === 'unset') {
    if (normalized.startedAt === undefined) {
      normalized.startedAt = null;
    }
    if (normalized.finishedAt === undefined) {
      normalized.finishedAt = null;
    }
    if (normalized.readMarker === undefined) {
      normalized.readMarker = null;
    }
  }
  return normalized;
}
