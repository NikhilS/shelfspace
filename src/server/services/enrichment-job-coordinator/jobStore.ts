import * as firestoreAdmin from 'firebase-admin/firestore';
import {
  SchemaValidationError,
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {
  storedEnrichmentJobDocSchema,
  type CanonicalEnrichmentType,
  type StoredEnrichmentJobDoc,
} from '../../../schemas/enrichmentJob';
import {normalizeFirestoreTimestamp} from '../book';
import {getAdminDb} from '../firebaseAdmin';
import {globalProviderGovernor} from '../scheduler/globalProviderGovernor';
import {
  type BookJobTelemetryEntry,
  type EnrichmentJobSnapshot,
  type InternalJobState,
  JOB_LEASE_TTL_MS,
  type QueuedEnrichmentJobSpec,
} from './jobTypes';
import {serverLogger} from '../../logging/logger';

const MAX_PERSISTED_BOOK_STATES = 500;
const MAX_PERSISTED_BOOK_ID_ARRAY = 5000;
const MAX_QUEUED_JOBS = 16;
export const ENRICHMENT_JOB_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function toFirestoreTtlTimestamp(ms: number): unknown {
  const timestampCtor = (
    firestoreAdmin as {Timestamp?: {fromMillis?: (value: number) => unknown}}
  ).Timestamp;
  if (typeof timestampCtor?.fromMillis === 'function') {
    return timestampCtor.fromMillis(ms);
  }
  return new Date(ms).toISOString();
}

export function isTerminalBookStage(stage: string): boolean {
  return stage === 'completed' || stage === 'skipped' || stage === 'failed';
}

function countTerminalBookStages(
  states: Record<string, BookJobTelemetryEntry>,
): {completed: number; failed: number; skipped: number} {
  let completed = 0;
  let failed = 0;
  let skipped = 0;
  for (const entry of Object.values(states)) {
    if (entry.stage === 'completed') {
      completed++;
    } else if (entry.stage === 'failed') {
      failed++;
    } else if (entry.stage === 'skipped') {
      skipped++;
    }
  }
  return {completed, failed, skipped};
}

export function mergeQueuedJobsList(
  existing: readonly QueuedEnrichmentJobSpec[] | undefined,
  incoming: readonly QueuedEnrichmentJobSpec[] | undefined,
): QueuedEnrichmentJobSpec[] {
  const byType = new Map<CanonicalEnrichmentType, QueuedEnrichmentJobSpec>();
  const addSpec = (spec: QueuedEnrichmentJobSpec) => {
    const cleanIds = Array.from(
      new Set(
        (spec.bookIds || []).map(id => String(id).trim()).filter(Boolean),
      ),
    ).slice(0, MAX_PERSISTED_BOOK_ID_ARRAY);
    if (cleanIds.length === 0) {
      return;
    }
    const prev = byType.get(spec.enrichmentType);
    if (!prev) {
      byType.set(spec.enrichmentType, {
        enrichmentType: spec.enrichmentType,
        bookIds: cleanIds,
        ...(spec.overwrite ? {overwrite: true} : {}),
        ...(spec.customGenres && spec.customGenres.length > 0
          ? {customGenres: spec.customGenres.slice(0, 100)}
          : {}),
        ...(spec.allowAiFallback !== undefined
          ? {allowAiFallback: spec.allowAiFallback}
          : {}),
      });
    } else {
      const mergedIds = Array.from(
        new Set([...prev.bookIds, ...cleanIds]),
      ).slice(0, MAX_PERSISTED_BOOK_ID_ARRAY);
      byType.set(spec.enrichmentType, {
        ...prev,
        bookIds: mergedIds,
        ...(prev.overwrite || spec.overwrite ? {overwrite: true} : {}),
        ...(spec.allowAiFallback !== undefined
          ? {allowAiFallback: spec.allowAiFallback}
          : {}),
      });
    }
  };

  for (const spec of existing ?? []) {
    addSpec(spec);
  }
  for (const spec of incoming ?? []) {
    addSpec(spec);
  }

  return Array.from(byType.values()).slice(0, MAX_QUEUED_JOBS);
}

function absorbRemotePendingBookIds(
  job: InternalJobState,
  stored: StoredEnrichmentJobDoc,
  nowMs: number,
): string[] {
  const absorbed: string[] = [];
  if (stored.overwriteBookIds && stored.overwriteBookIds.length > 0) {
    for (const id of stored.overwriteBookIds) {
      job.overwriteBookIds.add(id);
    }
  }
  if (stored.queuedJobs && stored.queuedJobs.length > 0) {
    job.queuedJobs = mergeQueuedJobsList(job.queuedJobs, stored.queuedJobs);
  }
  if (!stored.pendingBookIds || stored.pendingBookIds.length === 0) {
    return absorbed;
  }
  const knownPending = new Set(job.pendingQueue);
  const knownBookIds = new Set(job.bookIds);
  for (const id of stored.pendingBookIds) {
    const existingState = job.perBookStates.get(id);
    const alreadyDone =
      job.completedBookIds.has(id) ||
      (existingState !== undefined && isTerminalBookStage(existingState.stage));
    // Only absorb genuinely new IDs merged by a remote replica (not already in this worker's active wave)
    if (!alreadyDone && !knownBookIds.has(id) && !knownPending.has(id)) {
      knownPending.add(id);
      knownBookIds.add(id);
      job.bookIds.push(id);
      job.pendingQueue.push(id);
      absorbed.push(id);
      if (!existingState) {
        job.perBookStates.set(id, {
          bookId: id,
          stage: 'queued',
          updatedAt: nowMs,
        });
      }
    }
  }
  job.totalBooksBaseline = Math.max(
    job.totalBooksBaseline,
    stored.totalBooks,
    job.bookIds.length,
  );
  return absorbed;
}

function trimPerBookStatesForFirestore(
  states: Record<string, BookJobTelemetryEntry>,
): Record<string, BookJobTelemetryEntry> {
  const entries = Object.entries(states);
  if (entries.length <= MAX_PERSISTED_BOOK_STATES) {
    return states;
  }
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  const bounded: Record<string, BookJobTelemetryEntry> = {};
  for (let i = 0; i < MAX_PERSISTED_BOOK_STATES; i++) {
    const [bookId, entry] = entries[i];
    bounded[bookId] = entry;
  }
  return bounded;
}

export const enrichmentJobConverter = {
  toFirestoreWrite(
    libraryId: string,
    jobId: string,
    input: Omit<StoredEnrichmentJobDoc, 'id' | 'libraryId' | 'updatedAt'> & {
      updatedAt?: string;
    },
  ): StoredEnrichmentJobDoc {
    const boundedStates = input.perBookStates
      ? trimPerBookStatesForFirestore(input.perBookStates)
      : undefined;
    const boundedPending = input.pendingBookIds
      ? input.pendingBookIds.slice(0, MAX_PERSISTED_BOOK_ID_ARRAY)
      : undefined;
    const boundedCompleted = input.completedBookIds
      ? input.completedBookIds.slice(0, MAX_PERSISTED_BOOK_ID_ARRAY)
      : undefined;
    const boundedOverwriteIds = input.overwriteBookIds
      ? input.overwriteBookIds.slice(0, MAX_PERSISTED_BOOK_ID_ARRAY)
      : undefined;
    const boundedQueuedJobs =
      input.queuedJobs && input.queuedJobs.length > 0
        ? input.queuedJobs.slice(0, MAX_QUEUED_JOBS)
        : undefined;

    const payload: StoredEnrichmentJobDoc = {
      id: jobId,
      libraryId,
      ...(input.ownerUid ? {ownerUid: input.ownerUid} : {}),
      ...(input.ownerEmail ? {ownerEmail: input.ownerEmail} : {}),
      ...(input.leaseOwnerId ? {leaseOwnerId: input.leaseOwnerId} : {}),
      ...(input.leaseExpiresAtMs !== undefined
        ? {leaseExpiresAtMs: input.leaseExpiresAtMs}
        : {}),
      enrichmentType: input.enrichmentType,
      status: input.status,
      totalBooks: input.totalBooks,
      completedBooks: input.completedBooks,
      failedBooks: input.failedBooks,
      skippedBooks: input.skippedBooks,
      overwrite: input.overwrite,
      cancelRequested: Boolean(input.cancelRequested),
      ...(input.commitSeq !== undefined ? {commitSeq: input.commitSeq} : {}),
      ...(input.stageIndex !== undefined ? {stageIndex: input.stageIndex} : {}),
      ...(input.lastError ? {lastError: input.lastError.slice(0, 500)} : {}),
      ...(boundedPending ? {pendingBookIds: boundedPending} : {}),
      ...(boundedCompleted && boundedCompleted.length > 0
        ? {completedBookIds: boundedCompleted}
        : {}),
      ...(boundedOverwriteIds && boundedOverwriteIds.length > 0
        ? {overwriteBookIds: boundedOverwriteIds}
        : {}),
      ...(boundedQueuedJobs ? {queuedJobs: boundedQueuedJobs} : {}),
      ...(input.customGenres && input.customGenres.length > 0
        ? {customGenres: input.customGenres.slice(0, 100)}
        : {}),
      ...(input.allowAiFallback !== undefined
        ? {allowAiFallback: input.allowAiFallback}
        : {}),
      ...(input.activeWave ? {activeWave: {...input.activeWave}} : {}),
      ...(boundedStates ? {perBookStates: boundedStates} : {}),
      startedAt: input.startedAt,
      ...(input.completedAt !== undefined
        ? {completedAt: input.completedAt}
        : {}),
      updatedAtMs: input.updatedAtMs,
      expiresAt: toFirestoreTtlTimestamp(
        input.updatedAtMs + ENRICHMENT_JOB_TTL_MS,
      ) as string,
      updatedAt: input.updatedAt || new Date(input.updatedAtMs).toISOString(),
    };

    validateFirestoreWritePayload(storedEnrichmentJobDocSchema, payload, {
      entity: 'StoredEnrichmentJobDoc',
      documentPath: `/libraries/${libraryId}/jobs/${jobId}`,
      operation: 'upsert',
    });
    return payload;
  },

  fromFirestore(
    libraryId: string,
    jobId: string,
    raw: Record<string, unknown>,
  ): StoredEnrichmentJobDoc {
    const updatedAt = normalizeFirestoreTimestamp(raw.updatedAt);
    const expiresAt = normalizeFirestoreTimestamp(raw.expiresAt);
    const candidate: Record<string, unknown> = {
      ...raw,
      id: jobId,
      libraryId:
        typeof raw.libraryId === 'string' && raw.libraryId
          ? raw.libraryId
          : libraryId,
    };
    if (updatedAt !== undefined) {
      candidate.updatedAt = updatedAt;
    } else {
      delete candidate.updatedAt;
    }
    if (expiresAt !== undefined) {
      candidate.expiresAt = expiresAt;
    } else {
      delete candidate.expiresAt;
    }
    if (
      Object.prototype.hasOwnProperty.call(raw, 'leaseOwnerInstanceId') &&
      typeof raw.leaseOwnerInstanceId === 'string'
    ) {
      if (!candidate.leaseOwnerId) {
        candidate.leaseOwnerId = raw.leaseOwnerInstanceId;
      }
      delete candidate.leaseOwnerInstanceId;
    }
    for (const key of Object.keys(candidate)) {
      if (candidate[key] === undefined) {
        delete candidate[key];
      }
    }

    return validateFirestoreReadPayload(
      storedEnrichmentJobDocSchema,
      candidate,
      {
        entity: 'StoredEnrichmentJobDoc',
        documentPath: `/libraries/${libraryId}/jobs/${jobId}`,
        operation: 'read',
      },
    );
  },
};

export function storedDocToSnapshot(
  doc: StoredEnrichmentJobDoc,
): EnrichmentJobSnapshot {
  return {
    jobId: doc.id || 'unknown_job',
    libraryId: doc.libraryId,
    status: doc.status,
    enrichmentType: doc.enrichmentType,
    totalBooks: doc.totalBooks,
    completedBooks: doc.completedBooks,
    failedBooks: doc.failedBooks,
    skippedBooks: doc.skippedBooks,
    overwrite: doc.overwrite,
    cancelRequested: Boolean(doc.cancelRequested),
    commitSeq: doc.commitSeq ?? 0,
    ...(doc.stageIndex !== undefined ? {stageIndex: doc.stageIndex} : {}),
    ...(doc.lastError ? {lastError: doc.lastError} : {}),
    ...(doc.queuedJobs && doc.queuedJobs.length > 0
      ? {queuedCount: doc.queuedJobs.length}
      : {}),
    ...(doc.leaseOwnerId ? {leaseOwnerId: doc.leaseOwnerId} : {}),
    ...(doc.leaseExpiresAtMs !== undefined
      ? {leaseExpiresAtMs: doc.leaseExpiresAtMs}
      : {}),
    startedAt: doc.startedAt,
    updatedAt: doc.updatedAtMs,
    ...(doc.completedAt !== undefined ? {completedAt: doc.completedAt} : {}),
    ...(doc.activeWave ? {activeWave: {...doc.activeWave}} : {}),
    perBookStates: doc.perBookStates ? {...doc.perBookStates} : {},
    providerTelemetry: globalProviderGovernor.getTelemetrySummary('BATCH'),
    results: [],
  };
}

export function computeUnfinishedBookIdsForJob(
  job: InternalJobState,
): string[] {
  const seen = new Set<string>();
  const unfinished: string[] = [];

  for (const id of job.bookIds) {
    if (seen.has(id) || job.completedBookIds.has(id)) {
      continue;
    }
    seen.add(id);
    const entry = job.perBookStates.get(id);
    if (!entry || !isTerminalBookStage(entry.stage)) {
      unfinished.push(id);
    }
  }

  for (const id of job.pendingQueue) {
    if (seen.has(id) || job.completedBookIds.has(id)) {
      continue;
    }
    seen.add(id);
    const entry = job.perBookStates.get(id);
    if (!entry || !isTerminalBookStage(entry.stage)) {
      unfinished.push(id);
    }
  }

  return unfinished;
}

export function computeJobProgressCounters(job: InternalJobState): {
  totalBooks: number;
  completedBooks: number;
  failedBooks: number;
  skippedBooks: number;
} {
  let countedCompleted = 0;
  let countedFailed = 0;
  let countedSkipped = 0;
  let unfinishedInMap = 0;

  for (const entry of job.perBookStates.values()) {
    if (entry.stage === 'completed') {
      countedCompleted++;
    } else if (entry.stage === 'failed') {
      countedFailed++;
    } else if (entry.stage === 'skipped') {
      countedSkipped++;
    } else {
      unfinishedInMap++;
    }
  }

  const completedBooks = job.completedBooksBaseline + countedCompleted;
  const failedBooks = job.failedBooksBaseline + countedFailed;
  const skippedBooks = job.skippedBooksBaseline + countedSkipped;
  const totalBooks = Math.max(
    job.totalBooksBaseline,
    job.bookIds.length,
    completedBooks + failedBooks + skippedBooks + unfinishedInMap,
  );
  return {totalBooks, completedBooks, failedBooks, skippedBooks};
}

export function serializeJobTx<Result>(
  job: InternalJobState,
  fn: () => Promise<Result>,
): Promise<Result> {
  const next = job.txChain.then(fn, fn);
  job.txChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export function buildJobSnapshot(job: InternalJobState): EnrichmentJobSnapshot {
  const {totalBooks, completedBooks, failedBooks, skippedBooks} =
    computeJobProgressCounters(job);
  const perBookRecord: Record<string, BookJobTelemetryEntry> = {};

  for (const [bookId, entry] of job.perBookStates.entries()) {
    perBookRecord[bookId] = entry;
  }

  return {
    jobId: job.jobId,
    libraryId: job.libraryId,
    status: job.status,
    enrichmentType: job.enrichmentType,
    totalBooks,
    completedBooks,
    failedBooks,
    skippedBooks,
    overwrite: job.overwrite,
    cancelRequested: job.cancelRequested,
    commitSeq: job.commitSeq,
    stageIndex: job.stageIndex,
    ...(job.lastError ? {lastError: job.lastError} : {}),
    ...(job.queuedJobs.length > 0 ? {queuedCount: job.queuedJobs.length} : {}),
    ...(job.status === 'running'
      ? {
          leaseOwnerId: job.leaseOwnerId,
          leaseExpiresAtMs: job.leaseExpiresAtMs,
        }
      : {}),
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
    completedAt: job.completedAt,
    ...(job.activeWave ? {activeWave: {...job.activeWave}} : {}),
    perBookStates: perBookRecord,
    providerTelemetry: globalProviderGovernor.getTelemetrySummary('BATCH'),
    results: [],
  };
}

function isUnavailableOrUnconfiguredFirestoreError(err: unknown): boolean {
  if (!err || err instanceof SchemaValidationError) {
    return false;
  }
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : typeof (err as {message?: unknown}).message === 'string'
          ? (err as {message: string}).message
          : '';
  const code = (err as {code?: number | string}).code;
  return (
    code === 7 ||
    code === 'permission-denied' ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('permission-denied') ||
    msg.includes('Missing or insufficient permissions') ||
    msg.includes('Could not load the default credentials') ||
    msg.includes('Firebase config not found')
  );
}

export interface PersistJobMetadata {
  ownerUid?: string;
  ownerEmail?: string;
  knownBookIds?: string[];
  pendingBookIds?: string[];
  completedBookIds?: string[];
  overwriteBookIds?: string[];
  queuedJobs?: QueuedEnrichmentJobSpec[];
  customGenres?: string[];
  allowAiFallback?: boolean;
  verifyLeaseOwnerId?: string;
  incrementCommitSeq?: boolean;
  stageIndex?: number;
  lastError?: string;
  allowCancelOverride?: boolean;
  unleased?: boolean;
}

export interface PersistJobResult {
  fenced: boolean;
  cancelled: boolean;
  reenteredRunning: boolean;
  absorbedBookIds: string[];
  absorbedQueuedJobs: QueuedEnrichmentJobSpec[];
  commitSeq: number;
}

/**
 * Atomically persists job progress, lease heartbeat renewal, `commitSeq`, and
 * late-merged `pendingBookIds` inside a single Firestore transaction.
 * If another replica merged new `pendingBookIds` before our final commit, this
 * transaction re-enters `'running'` so merged work is never silently dropped.
 */
export async function persistJobSnapshotToFirestore(
  snapshot: EnrichmentJobSnapshot,
  meta: PersistJobMetadata = {},
): Promise<PersistJobResult> {
  const defaultSeq = snapshot.commitSeq ?? 0;
  if (snapshot.status === 'idle') {
    return {
      fenced: false,
      cancelled: false,
      reenteredRunning: false,
      absorbedBookIds: [],
      absorbedQueuedJobs: [],
      commitSeq: defaultSeq,
    };
  }
  const nonIdleStatus = snapshot.status;
  try {
    const db = getAdminDb();
    const jobRef = db
      .collection('libraries')
      .doc(snapshot.libraryId)
      .collection('jobs')
      .doc(snapshot.jobId);

    return await db.runTransaction(async tx => {
      const now = Date.now();
      const existingSnap = await tx.get(jobRef);
      const existing = existingSnap.exists
        ? enrichmentJobConverter.fromFirestore(
            snapshot.libraryId,
            existingSnap.id,
            existingSnap.data() || {},
          )
        : null;

      if (meta.verifyLeaseOwnerId && existing) {
        const isStolenByOther =
          Boolean(existing.leaseOwnerId) &&
          existing.leaseOwnerId !== meta.verifyLeaseOwnerId &&
          (existing.leaseExpiresAtMs ?? 0) > now;
        const wasExplicitlyReleased =
          !meta.unleased &&
          existing.status === 'running' &&
          !existing.leaseOwnerId &&
          existing.leaseExpiresAtMs === 0;
        if (isStolenByOther || wasExplicitlyReleased) {
          return {
            fenced: true,
            cancelled: false,
            reenteredRunning: false,
            absorbedBookIds: [],
            absorbedQueuedJobs: [],
            commitSeq: existing.commitSeq ?? defaultSeq,
          };
        }
        if (
          !meta.allowCancelOverride &&
          (existing.cancelRequested || existing.status === 'cancelled') &&
          snapshot.status !== 'cancelled'
        ) {
          return {
            fenced: false,
            cancelled: true,
            reenteredRunning: false,
            absorbedBookIds: [],
            absorbedQueuedJobs: [],
            commitSeq: existing.commitSeq ?? defaultSeq,
          };
        }
      }

      const completedSet = new Set<string>([
        ...(existing?.completedBookIds ?? []),
        ...(meta.completedBookIds ?? []),
      ]);
      for (const [id, entry] of Object.entries(snapshot.perBookStates)) {
        if (isTerminalBookStage(entry.stage)) {
          completedSet.add(id);
        }
      }

      const overwriteSet = new Set<string>([
        ...(existing?.overwriteBookIds ?? []),
        ...(meta.overwriteBookIds ?? []),
      ]);

      const mergedQueuedJobs = mergeQueuedJobsList(
        existing?.queuedJobs,
        meta.queuedJobs,
      );

      let mergedPendingIds = [...(meta.pendingBookIds ?? [])].filter(
        id => !completedSet.has(id),
      );
      let mergedTotalBooks = Math.max(
        snapshot.totalBooks,
        existing?.totalBooks ?? 0,
      );
      const mergedPerBookStates = {...snapshot.perBookStates};
      const absorbedBookIds: string[] = [];

      if (
        existing?.pendingBookIds &&
        existing.pendingBookIds.length > 0 &&
        snapshot.status !== 'cancelled'
      ) {
        const pendingSet = new Set(mergedPendingIds);
        const knownSet = new Set(meta.knownBookIds ?? []);
        for (const remoteId of existing.pendingBookIds) {
          if (completedSet.has(remoteId)) {
            continue;
          }
          const existingEntry = mergedPerBookStates[remoteId];
          if (existingEntry && isTerminalBookStage(existingEntry.stage)) {
            continue;
          }
          if (!pendingSet.has(remoteId) && !knownSet.has(remoteId)) {
            pendingSet.add(remoteId);
            absorbedBookIds.push(remoteId);
            if (!existingEntry) {
              mergedPerBookStates[remoteId] = {
                bookId: remoteId,
                stage: 'queued',
                updatedAt: now,
              };
            }
          }
        }
        if (absorbedBookIds.length > 0) {
          mergedPendingIds = Array.from(pendingSet);
          mergedTotalBooks = Math.max(
            mergedTotalBooks,
            existing.totalBooks,
            completedSet.size + mergedPendingIds.length,
          );
        }
      }

      // If we were about to mark the job completed or failed, but a remote replica
      // merged new unfinished pendingBookIds concurrently, re-enter 'running'!
      const reenteredRunning =
        (nonIdleStatus === 'completed' || nonIdleStatus === 'failed') &&
        absorbedBookIds.length > 0;
      const effectiveStatus: StoredEnrichmentJobDoc['status'] = reenteredRunning
        ? 'running'
        : nonIdleStatus;
      const effectiveLeaseOwnerId =
        effectiveStatus === 'running' && !meta.unleased
          ? (meta.verifyLeaseOwnerId ?? snapshot.leaseOwnerId)
          : undefined;
      const effectiveLeaseExpiresAtMs =
        effectiveStatus === 'running'
          ? meta.unleased
            ? 0
            : now + JOB_LEASE_TTL_MS
          : undefined;
      const nextCommitSeq =
        Math.max(existing?.commitSeq ?? 0, snapshot.commitSeq ?? 0) +
        (meta.incrementCommitSeq ? 1 : 0);

      const docPayload = enrichmentJobConverter.toFirestoreWrite(
        snapshot.libraryId,
        snapshot.jobId,
        {
          ownerUid: meta.ownerUid ?? existing?.ownerUid,
          ownerEmail: meta.ownerEmail ?? existing?.ownerEmail,
          leaseOwnerId: effectiveLeaseOwnerId,
          leaseExpiresAtMs: effectiveLeaseExpiresAtMs,
          enrichmentType: snapshot.enrichmentType,
          status: effectiveStatus,
          totalBooks: mergedTotalBooks,
          completedBooks: snapshot.completedBooks,
          failedBooks: snapshot.failedBooks,
          skippedBooks: snapshot.skippedBooks,
          overwrite: snapshot.overwrite,
          cancelRequested: Boolean(snapshot.cancelRequested),
          commitSeq: nextCommitSeq,
          stageIndex: meta.stageIndex ?? snapshot.stageIndex,
          lastError: meta.lastError ?? snapshot.lastError,
          pendingBookIds:
            effectiveStatus === 'running' ? mergedPendingIds : undefined,
          completedBookIds: Array.from(completedSet),
          overwriteBookIds: Array.from(overwriteSet),
          queuedJobs:
            effectiveStatus === 'running' ? mergedQueuedJobs : undefined,
          customGenres: meta.customGenres ?? existing?.customGenres,
          allowAiFallback: meta.allowAiFallback ?? existing?.allowAiFallback,
          activeWave:
            effectiveStatus === 'running' ? snapshot.activeWave : undefined,
          perBookStates: mergedPerBookStates,
          startedAt: snapshot.startedAt,
          completedAt:
            effectiveStatus === 'running' ? undefined : snapshot.completedAt,
          updatedAtMs: Math.max(now, snapshot.updatedAt),
        },
      );

      tx.set(jobRef, docPayload);
      return {
        fenced: false,
        cancelled: false,
        reenteredRunning,
        absorbedBookIds,
        absorbedQueuedJobs: mergedQueuedJobs,
        commitSeq: nextCommitSeq,
      };
    });
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
    if (!isUnavailableOrUnconfiguredFirestoreError(err)) {
      serverLogger.warn(
        {err},
        `[EnrichmentJobCoordinator] Failed to persist job ${snapshot.jobId}:`,
      );
    }
    return {
      fenced: false,
      cancelled: false,
      reenteredRunning: false,
      absorbedBookIds: [],
      absorbedQueuedJobs: [],
      commitSeq: defaultSeq,
    };
  }
}

export async function readLatestStoredJob(
  libraryId: string,
): Promise<StoredEnrichmentJobDoc | null> {
  try {
    const db = getAdminDb();
    const snap = await db
      .collection('libraries')
      .doc(libraryId)
      .collection('jobs')
      .orderBy('startedAt', 'desc')
      .limit(1)
      .get();
    if (snap.empty || snap.docs.length === 0) {
      return null;
    }
    const docSnap = snap.docs[0];
    return enrichmentJobConverter.fromFirestore(
      libraryId,
      docSnap.id,
      docSnap.data() || {},
    );
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
    return null;
  }
}

export async function renewJobLeaseInFirestore(
  job: InternalJobState,
  workerId: string,
): Promise<{cancelled: boolean; fenced: boolean}> {
  if (job.status !== 'running' || job.fenced || job.cancelRequested) {
    return {cancelled: job.cancelRequested, fenced: job.fenced};
  }
  try {
    const db = getAdminDb();
    const jobRef = db
      .collection('libraries')
      .doc(job.libraryId)
      .collection('jobs')
      .doc(job.jobId);

    return await db.runTransaction(async tx => {
      const snap = await tx.get(jobRef);
      if (!snap.exists) {
        return {cancelled: false, fenced: false};
      }
      const stored = enrichmentJobConverter.fromFirestore(
        job.libraryId,
        snap.id,
        snap.data() || {},
      );
      const now = Date.now();
      if (stored.cancelRequested || stored.status === 'cancelled') {
        return {cancelled: true, fenced: false};
      }
      if (
        stored.leaseOwnerId &&
        stored.leaseOwnerId !== workerId &&
        (stored.leaseExpiresAtMs ?? 0) > now
      ) {
        return {cancelled: false, fenced: true};
      }
      if (stored.status !== 'running') {
        return {cancelled: false, fenced: false};
      }

      absorbRemotePendingBookIds(job, stored, now);

      const nextLeaseExpiresAtMs = now + JOB_LEASE_TTL_MS;
      const updatedPayload = enrichmentJobConverter.toFirestoreWrite(
        job.libraryId,
        job.jobId,
        {
          ...stored,
          totalBooks: Math.max(stored.totalBooks, job.totalBooksBaseline),
          leaseOwnerId: workerId,
          leaseExpiresAtMs: nextLeaseExpiresAtMs,
          pendingBookIds: computeUnfinishedBookIdsForJob(job),
          completedBookIds: Array.from(job.completedBookIds),
          overwriteBookIds: Array.from(job.overwriteBookIds),
          queuedJobs: job.queuedJobs,
          commitSeq: Math.max(stored.commitSeq ?? 0, job.commitSeq),
          updatedAtMs: now,
        },
      );
      tx.set(jobRef, updatedPayload);
      job.leaseOwnerId = workerId;
      job.leaseExpiresAtMs = nextLeaseExpiresAtMs;
      job.updatedAt = now;
      return {cancelled: false, fenced: false};
    });
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
    return {cancelled: false, fenced: false};
  }
}

export async function checkCrossReplicaCancellationOrFence(
  job: InternalJobState,
  workerId: string,
): Promise<'active' | 'cancelled' | 'fenced'> {
  if (job.fenced) {
    return 'fenced';
  }
  if (job.cancelRequested || job.abortController.signal.aborted) {
    return 'cancelled';
  }
  try {
    const db = getAdminDb();
    const docSnap = await db
      .collection('libraries')
      .doc(job.libraryId)
      .collection('jobs')
      .doc(job.jobId)
      .get();
    if (!docSnap.exists) {
      return 'active';
    }
    const stored = enrichmentJobConverter.fromFirestore(
      job.libraryId,
      docSnap.id,
      docSnap.data() || {},
    );
    const now = Date.now();
    if (
      stored.leaseOwnerId &&
      stored.leaseOwnerId !== workerId &&
      (stored.leaseExpiresAtMs ?? 0) > now
    ) {
      return 'fenced';
    }
    if (stored.cancelRequested || stored.status === 'cancelled') {
      return 'cancelled';
    }
    absorbRemotePendingBookIds(job, stored, now);
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
  }
  return 'active';
}

export async function tryMergeBooksIntoHealthyRemoteJob(
  libraryId: string,
  jobId: string,
  incomingBookIds: string[],
  options: {
    overwrite?: boolean;
    allowAiFallback?: boolean;
    queueDifferentDimension?: QueuedEnrichmentJobSpec;
    allowUnleased?: boolean;
    allowExpired?: boolean;
  } = {},
  nowMs = Date.now(),
): Promise<StoredEnrichmentJobDoc | null> {
  try {
    const db = getAdminDb();
    const jobRef = db
      .collection('libraries')
      .doc(libraryId)
      .collection('jobs')
      .doc(jobId);

    return await db.runTransaction(async tx => {
      const snap = await tx.get(jobRef);
      if (!snap.exists) {
        return null;
      }
      const stored = enrichmentJobConverter.fromFirestore(
        libraryId,
        snap.id,
        snap.data() || {},
      );
      const isHealthyLease =
        typeof stored.leaseExpiresAtMs === 'number' &&
        stored.leaseExpiresAtMs > nowMs;
      const isPendingUnleased =
        Boolean(options.allowUnleased) &&
        !stored.leaseOwnerId &&
        (stored.leaseExpiresAtMs === undefined ||
          stored.leaseExpiresAtMs === 0);
      const isExpiredLeaseForModeA =
        Boolean(options.allowExpired) && !isHealthyLease && !isPendingUnleased;
      if (
        stored.status !== 'running' ||
        stored.cancelRequested ||
        (!isHealthyLease && !isPendingUnleased && !isExpiredLeaseForModeA)
      ) {
        return null;
      }

      const clearedLeaseOverride = isExpiredLeaseForModeA
        ? {leaseOwnerId: undefined, leaseExpiresAtMs: 0}
        : {};

      if (options.queueDifferentDimension) {
        const mergedQueued = mergeQueuedJobsList(stored.queuedJobs, [
          options.queueDifferentDimension,
        ]);
        const updatedDoc = enrichmentJobConverter.toFirestoreWrite(
          libraryId,
          jobId,
          {
            ...stored,
            ...clearedLeaseOverride,
            queuedJobs: mergedQueued,
            updatedAtMs: nowMs,
          },
        );
        tx.set(jobRef, updatedDoc);
        return updatedDoc;
      }

      const existingPending = new Set(stored.pendingBookIds ?? []);
      const existingCompleted = new Set(stored.completedBookIds ?? []);
      const existingOverwriteIds = new Set(stored.overwriteBookIds ?? []);
      const existingStates = {...(stored.perBookStates ?? {})};
      let newlyAddedCount = 0;
      let addedOverwriteIds = false;

      for (const rawId of incomingBookIds) {
        const id = rawId.trim();
        if (!id) {
          continue;
        }
        if (options.overwrite && !existingOverwriteIds.has(id)) {
          existingOverwriteIds.add(id);
          addedOverwriteIds = true;
        }
        if (
          !existingPending.has(id) &&
          !existingCompleted.has(id) &&
          !existingStates[id]
        ) {
          existingPending.add(id);
          existingStates[id] = {
            bookId: id,
            stage: 'queued',
            updatedAt: nowMs,
          };
          newlyAddedCount++;
        }
      }

      const nextAllowAi =
        options.allowAiFallback !== undefined
          ? options.allowAiFallback
          : stored.allowAiFallback;

      if (
        newlyAddedCount === 0 &&
        !addedOverwriteIds &&
        nextAllowAi === stored.allowAiFallback &&
        !isExpiredLeaseForModeA
      ) {
        return stored;
      }

      const updatedDoc = enrichmentJobConverter.toFirestoreWrite(
        libraryId,
        jobId,
        {
          ...stored,
          ...clearedLeaseOverride,
          totalBooks: stored.totalBooks + newlyAddedCount,
          // Preserve original job-wide overwrite flag; scope overwrite per-book via overwriteBookIds
          overwrite: stored.overwrite,
          overwriteBookIds: Array.from(existingOverwriteIds),
          allowAiFallback: nextAllowAi,
          pendingBookIds: Array.from(existingPending),
          perBookStates: existingStates,
          updatedAtMs: nowMs,
        },
      );
      tx.set(jobRef, updatedDoc);
      return updatedDoc;
    });
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
    return null;
  }
}

export interface ClaimedExpiredJobResult {
  claimedDoc: StoredEnrichmentJobDoc;
  unfinishedBookIds: string[];
  orderedBookIds: string[];
  completedBookIds: string[];
  overwriteBookIds: string[];
  queuedJobs: QueuedEnrichmentJobSpec[];
  completedBooksBaseline: number;
  failedBooksBaseline: number;
  skippedBooksBaseline: number;
}

export async function tryClaimExpiredRemoteJob(
  libraryId: string,
  jobId: string,
  newWorkerId: string,
  nowMs = Date.now(),
): Promise<ClaimedExpiredJobResult | null> {
  try {
    const db = getAdminDb();
    const jobRef = db
      .collection('libraries')
      .doc(libraryId)
      .collection('jobs')
      .doc(jobId);

    return await db.runTransaction(async tx => {
      const snap = await tx.get(jobRef);
      if (!snap.exists) {
        return null;
      }
      const stored = enrichmentJobConverter.fromFirestore(
        libraryId,
        snap.id,
        snap.data() || {},
      );
      const hasActiveLease =
        typeof stored.leaseExpiresAtMs === 'number' &&
        stored.leaseExpiresAtMs > nowMs;
      if (
        stored.status !== 'running' ||
        stored.cancelRequested ||
        hasActiveLease
      ) {
        return null;
      }

      const states = stored.perBookStates ?? {};
      const completedSet = new Set(stored.completedBookIds ?? []);
      const orderedSet = new Set<string>();
      const unfinishedSet = new Set<string>();

      for (const id of Object.keys(states)) {
        orderedSet.add(id);
        if (isTerminalBookStage(states[id].stage)) {
          completedSet.add(id);
        } else if (!completedSet.has(id)) {
          unfinishedSet.add(id);
        }
      }
      for (const id of stored.pendingBookIds ?? []) {
        orderedSet.add(id);
        const existingState = states[id];
        if (
          !completedSet.has(id) &&
          (!existingState || !isTerminalBookStage(existingState.stage))
        ) {
          unfinishedSet.add(id);
        }
      }

      const unfinishedBookIds = Array.from(unfinishedSet);
      const orderedBookIds = Array.from(orderedSet);
      const nextLeaseExpiresAtMs = nowMs + JOB_LEASE_TTL_MS;

      const nextStates: Record<string, BookJobTelemetryEntry> = {...states};
      for (const id of unfinishedBookIds) {
        const existing = nextStates[id];
        nextStates[id] = {
          bookId: id,
          stage: 'queued',
          winningProviders: existing?.winningProviders,
          updatedFields: existing?.updatedFields,
          updatedAt: nowMs,
        };
      }

      const boundedNextStates = trimPerBookStatesForFirestore(nextStates);
      const retainedTerminals = countTerminalBookStages(boundedNextStates);
      const completedBooksBaseline = Math.max(
        0,
        stored.completedBooks - retainedTerminals.completed,
      );
      const failedBooksBaseline = Math.max(
        0,
        stored.failedBooks - retainedTerminals.failed,
      );
      const skippedBooksBaseline = Math.max(
        0,
        stored.skippedBooks - retainedTerminals.skipped,
      );

      const claimedStatus =
        unfinishedBookIds.length > 0 ? 'running' : 'completed';
      const updatedDoc = enrichmentJobConverter.toFirestoreWrite(
        libraryId,
        jobId,
        {
          ...stored,
          status: claimedStatus,
          leaseOwnerId: claimedStatus === 'running' ? newWorkerId : undefined,
          leaseExpiresAtMs:
            claimedStatus === 'running' ? nextLeaseExpiresAtMs : undefined,
          pendingBookIds:
            claimedStatus === 'running' ? unfinishedBookIds : undefined,
          completedBookIds: Array.from(completedSet),
          activeWave:
            claimedStatus === 'running' ? stored.activeWave : undefined,
          perBookStates: boundedNextStates,
          completedAt:
            claimedStatus === 'completed' ? nowMs : stored.completedAt,
          updatedAtMs: nowMs,
        },
      );
      tx.set(jobRef, updatedDoc);

      return {
        claimedDoc: updatedDoc,
        unfinishedBookIds,
        orderedBookIds,
        completedBookIds: Array.from(completedSet),
        overwriteBookIds: [...(stored.overwriteBookIds ?? [])],
        queuedJobs: [...(stored.queuedJobs ?? [])],
        completedBooksBaseline,
        failedBooksBaseline,
        skippedBooksBaseline,
      };
    });
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
    return null;
  }
}

/**
 * Transactionally releases this worker's active Firestore lease while keeping
 * `status: 'running'` and all unfinished `pendingBookIds` intact so another
 * Cloud Run replica or Cloud Tasks retry can immediately resume without waiting
 * for the 45s lease TTL.
 */
export async function releaseJobLeaseForHandoff(
  job: InternalJobState,
  workerId: string,
  nowMs = Date.now(),
): Promise<boolean> {
  try {
    const db = getAdminDb();
    const jobRef = db
      .collection('libraries')
      .doc(job.libraryId)
      .collection('jobs')
      .doc(job.jobId);

    return await db.runTransaction(async tx => {
      const snap = await tx.get(jobRef);
      if (!snap.exists) {
        return false;
      }
      const stored = enrichmentJobConverter.fromFirestore(
        job.libraryId,
        snap.id,
        snap.data() || {},
      );
      if (stored.status !== 'running' || stored.cancelRequested) {
        return false;
      }
      if (
        stored.leaseOwnerId &&
        stored.leaseOwnerId !== workerId &&
        (stored.leaseExpiresAtMs ?? 0) > nowMs
      ) {
        return false;
      }

      absorbRemotePendingBookIds(job, stored, nowMs);

      const perBookRecord: Record<string, BookJobTelemetryEntry> = {};
      for (const [bookId, entry] of job.perBookStates.entries()) {
        perBookRecord[bookId] = entry;
      }
      const counters = computeJobProgressCounters(job);
      const unfinished = computeUnfinishedBookIdsForJob(job);

      const handoffPayload = enrichmentJobConverter.toFirestoreWrite(
        job.libraryId,
        job.jobId,
        {
          ...stored,
          status: 'running',
          leaseOwnerId: undefined,
          leaseExpiresAtMs: 0,
          totalBooks: Math.max(stored.totalBooks, counters.totalBooks),
          completedBooks: Math.max(
            stored.completedBooks,
            counters.completedBooks,
          ),
          failedBooks: Math.max(stored.failedBooks, counters.failedBooks),
          skippedBooks: Math.max(stored.skippedBooks, counters.skippedBooks),
          pendingBookIds: unfinished,
          completedBookIds: Array.from(job.completedBookIds),
          overwriteBookIds: Array.from(job.overwriteBookIds),
          queuedJobs: job.queuedJobs,
          commitSeq: Math.max(stored.commitSeq ?? 0, job.commitSeq),
          stageIndex: job.stageIndex,
          activeWave: job.activeWave,
          perBookStates: perBookRecord,
          updatedAtMs: nowMs,
        },
      );
      tx.set(jobRef, handoffPayload);
      return true;
    });
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
    return false;
  }
}
