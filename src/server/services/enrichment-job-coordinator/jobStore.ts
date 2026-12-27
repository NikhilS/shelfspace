import * as firestoreAdmin from 'firebase-admin/firestore';
import {
  SchemaValidationError,
  validateFirestoreReadPayload,
  validateFirestoreWritePayload,
} from '../../../schemas/common';
import {
  type EnrichmentTaskCounters,
  storedEnrichmentJobDocSchema,
  type StoredEnrichmentJobDoc,
} from '../../../schemas/enrichmentJob';
import {serverLogger} from '../../logging/logger';
import {normalizeFirestoreTimestamp} from '../book';
import {getAdminDb} from '../firebaseAdmin';
import {globalProviderGovernor} from '../scheduler';
import {
  type BookJobTelemetryEntry,
  type EnrichmentJobSnapshot,
  type InternalJobState,
  JOB_LEASE_TTL_MS,
} from './jobTypes';

const MAX_PERSISTED_BOOK_STATES = 500;
const MAX_PERSISTED_BOOK_ID_ARRAY = 5000;
const MAX_PERSISTED_SETTLED_TASK_KEYS = 20000;
export const ENRICHMENT_JOB_TTL_MS = 30 * 24 * 60 * 60 * 1000;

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
  return stage === 'completed' || stage === 'unchanged' || stage === 'failed';
}

function countTerminalBookStages(
  states: Record<string, BookJobTelemetryEntry>,
): {completed: number; checked: number; failed: number} {
  let completed = 0;
  let checked = 0;
  let failed = 0;
  for (const entry of Object.values(states)) {
    if (entry.stage === 'completed') {
      completed++;
    } else if (entry.stage === 'unchanged') {
      checked++;
    } else if (entry.stage === 'failed') {
      failed++;
    }
  }
  return {completed, checked, failed};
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

export function isLegacyPreCutoverJobDoc(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') {
    return true;
  }
  const rec = raw as Record<string, unknown>;
  return !Array.isArray(rec.enrichmentTypes);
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
    const boundedLocked = input.lockedBookIds
      ? input.lockedBookIds.slice(0, MAX_PERSISTED_BOOK_ID_ARRAY)
      : undefined;
    const boundedOverwriteIds = input.overwriteBookIds
      ? input.overwriteBookIds.slice(0, MAX_PERSISTED_BOOK_ID_ARRAY)
      : undefined;
    const boundedSettledTaskKeys = input.settledTaskKeys
      ? input.settledTaskKeys.slice(0, MAX_PERSISTED_SETTLED_TASK_KEYS)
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
      enrichmentTypes: input.enrichmentTypes,
      status: input.status,
      totalBooks: input.totalBooks,
      completedBooks: input.completedBooks,
      ...(input.checkedBooks !== undefined
        ? {checkedBooks: input.checkedBooks}
        : {}),
      failedBooks: input.failedBooks,
      ...(input.settledBooks !== undefined
        ? {settledBooks: input.settledBooks}
        : {}),
      taskCounters: {...input.taskCounters},
      dagStages: input.dagStages.map(s => ({...s, kinds: [...s.kinds]})),
      ...(boundedLocked && boundedLocked.length > 0
        ? {lockedBookIds: boundedLocked}
        : {}),
      ...(input.backpressure && input.backpressure.length > 0
        ? {backpressure: input.backpressure.map(b => ({...b}))}
        : {}),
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
      ...(boundedSettledTaskKeys && boundedSettledTaskKeys.length > 0
        ? {settledTaskKeys: boundedSettledTaskKeys}
        : {}),
      ...(input.customGenres && input.customGenres.length > 0
        ? {customGenres: input.customGenres.slice(0, 100)}
        : {}),
      ...(input.allowAiFallback !== undefined
        ? {allowAiFallback: input.allowAiFallback}
        : {}),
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
  const checkedBooks = doc.checkedBooks ?? 0;
  const settledBooks =
    doc.settledBooks ?? doc.completedBooks + checkedBooks + doc.failedBooks;
  return {
    jobId: doc.id || 'unknown_job',
    libraryId: doc.libraryId,
    status: doc.status,
    enrichmentTypes: [...doc.enrichmentTypes],
    totalBooks: doc.totalBooks,
    completedBooks: doc.completedBooks,
    checkedBooks,
    failedBooks: doc.failedBooks,
    settledBooks,
    taskCounters: {...doc.taskCounters},
    dagStages: doc.dagStages.map(s => ({...s, kinds: [...s.kinds]})),
    lockedBookIds:
      doc.status === 'running' ? [...(doc.lockedBookIds ?? [])] : [],
    backpressure: (doc.backpressure ?? []).map(b => ({...b})),
    overwrite: doc.overwrite,
    cancelRequested: Boolean(doc.cancelRequested),
    commitSeq: doc.commitSeq ?? 0,
    stageIndex: doc.stageIndex ?? 0,
    ...(doc.lastError ? {lastError: doc.lastError} : {}),
    ...(doc.leaseOwnerId ? {leaseOwnerId: doc.leaseOwnerId} : {}),
    ...(doc.leaseExpiresAtMs !== undefined
      ? {leaseExpiresAtMs: doc.leaseExpiresAtMs}
      : {}),
    startedAt: doc.startedAt,
    updatedAt: doc.updatedAtMs,
    ...(doc.completedAt !== undefined ? {completedAt: doc.completedAt} : {}),
    perBookStates: doc.perBookStates ? {...doc.perBookStates} : {},
    providerTelemetry: globalProviderGovernor.getTelemetrySummary('BATCH'),
    results: [],
  };
}

export function computeUnfinishedBookIdsForJob(
  job: InternalJobState,
): string[] {
  const unfinished: string[] = [];
  for (const id of job.bookIds) {
    if (job.completedBookIds.has(id)) {
      continue;
    }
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
  checkedBooks: number;
  failedBooks: number;
  settledBooks: number;
} {
  let countedCompleted = 0;
  let countedChecked = 0;
  let countedFailed = 0;
  let unfinishedInMap = 0;

  for (const entry of job.perBookStates.values()) {
    if (entry.stage === 'completed') {
      countedCompleted++;
    } else if (entry.stage === 'unchanged') {
      countedChecked++;
    } else if (entry.stage === 'failed') {
      countedFailed++;
    } else {
      unfinishedInMap++;
    }
  }

  const completedBooks = job.completedBooksBaseline + countedCompleted;
  const checkedBooks = job.checkedBooksBaseline + countedChecked;
  const failedBooks = job.failedBooksBaseline + countedFailed;
  const settledBooks = completedBooks + checkedBooks + failedBooks;
  const totalBooks = Math.max(
    job.totalBooksBaseline,
    job.bookIds.length,
    settledBooks + unfinishedInMap,
  );
  return {
    totalBooks,
    completedBooks,
    checkedBooks,
    failedBooks,
    settledBooks,
  };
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
  const {totalBooks, completedBooks, checkedBooks, failedBooks, settledBooks} =
    computeJobProgressCounters(job);
  const perBookRecord: Record<string, BookJobTelemetryEntry> = {};
  for (const [bookId, entry] of job.perBookStates.entries()) {
    perBookRecord[bookId] = entry;
  }

  return {
    jobId: job.jobId,
    libraryId: job.libraryId,
    status: job.status,
    enrichmentTypes: [...job.enrichmentTypes],
    totalBooks,
    completedBooks,
    checkedBooks,
    failedBooks,
    settledBooks,
    taskCounters: {...job.taskCounters},
    dagStages: job.dagStages.map(s => ({...s, kinds: [...s.kinds]})),
    lockedBookIds:
      job.status === 'running' ? Array.from(job.lockedBookIds) : [],
    backpressure: job.backpressure.map(b => ({...b})),
    overwrite: job.overwrite,
    cancelRequested: job.cancelRequested,
    commitSeq: job.commitSeq,
    stageIndex: job.stageIndex,
    ...(job.lastError ? {lastError: job.lastError} : {}),
    ...(job.status === 'running' && job.leaseOwnerId
      ? {
          leaseOwnerId: job.leaseOwnerId,
          leaseExpiresAtMs: job.leaseExpiresAtMs,
        }
      : {}),
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
    ...(job.completedAt !== undefined ? {completedAt: job.completedAt} : {}),
    perBookStates: perBookRecord,
    providerTelemetry: globalProviderGovernor.getTelemetrySummary('BATCH'),
    results: [...job.accumulatedResults],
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
  pendingBookIds?: string[];
  completedBookIds?: string[];
  lockedBookIds?: string[];
  overwriteBookIds?: string[];
  settledTaskKeys?: string[];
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
  commitSeq: number;
}

/**
 * Atomically persists multi-kind DAG job progress, per-book lock state, lease
 * heartbeat renewal, and `commitSeq` inside a single Firestore transaction,
 * fencing stale workers whose lease was claimed by another replica.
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
      const rawExisting = existingSnap.exists
        ? existingSnap.data() || {}
        : null;
      const existing =
        rawExisting && !isLegacyPreCutoverJobDoc(rawExisting)
          ? enrichmentJobConverter.fromFirestore(
              snapshot.libraryId,
              existingSnap.id,
              rawExisting,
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
      const settledTaskSet = new Set<string>([
        ...(existing?.settledTaskKeys ?? []),
        ...(meta.settledTaskKeys ?? []),
      ]);

      const pendingIds = (meta.pendingBookIds ?? []).filter(
        id => !completedSet.has(id),
      );
      const lockedIds =
        nonIdleStatus === 'running'
          ? (meta.lockedBookIds ?? snapshot.lockedBookIds).filter(
              id => !completedSet.has(id),
            )
          : [];

      const effectiveLeaseOwnerId =
        nonIdleStatus === 'running' && !meta.unleased
          ? (meta.verifyLeaseOwnerId ?? snapshot.leaseOwnerId)
          : undefined;
      const effectiveLeaseExpiresAtMs =
        nonIdleStatus === 'running'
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
          enrichmentTypes: snapshot.enrichmentTypes,
          status: nonIdleStatus,
          totalBooks: snapshot.totalBooks,
          completedBooks: snapshot.completedBooks,
          checkedBooks: snapshot.checkedBooks,
          failedBooks: snapshot.failedBooks,
          settledBooks: snapshot.settledBooks,
          taskCounters: snapshot.taskCounters,
          dagStages: snapshot.dagStages,
          lockedBookIds: lockedIds,
          backpressure:
            nonIdleStatus === 'running' ? snapshot.backpressure : [],
          overwrite: snapshot.overwrite,
          cancelRequested: Boolean(snapshot.cancelRequested),
          commitSeq: nextCommitSeq,
          stageIndex: meta.stageIndex ?? snapshot.stageIndex,
          lastError: meta.lastError ?? snapshot.lastError,
          pendingBookIds: nonIdleStatus === 'running' ? pendingIds : undefined,
          completedBookIds: Array.from(completedSet),
          overwriteBookIds: Array.from(overwriteSet),
          settledTaskKeys: Array.from(settledTaskSet),
          customGenres: meta.customGenres ?? existing?.customGenres,
          allowAiFallback: meta.allowAiFallback ?? existing?.allowAiFallback,
          perBookStates: snapshot.perBookStates,
          startedAt: snapshot.startedAt,
          completedAt:
            nonIdleStatus === 'running' ? undefined : snapshot.completedAt,
          updatedAtMs: Math.max(now, snapshot.updatedAt),
        },
      );

      tx.set(jobRef, docPayload);
      return {
        fenced: false,
        cancelled: false,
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
    const raw = docSnap.data() || {};
    if (isLegacyPreCutoverJobDoc(raw)) {
      return null;
    }
    return enrichmentJobConverter.fromFirestore(libraryId, docSnap.id, raw);
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
    return null;
  }
}

export async function readRecentRunningStoredJobs(
  libraryId: string,
  options?: {allowUnleased?: boolean; nowMs?: number},
): Promise<StoredEnrichmentJobDoc[]> {
  const nowMs = options?.nowMs ?? Date.now();
  try {
    const db = getAdminDb();
    const snap = await db
      .collection('libraries')
      .doc(libraryId)
      .collection('jobs')
      .orderBy('startedAt', 'desc')
      .limit(5)
      .get();
    if (snap.empty || snap.docs.length === 0) {
      return [];
    }
    const active: StoredEnrichmentJobDoc[] = [];
    for (const docSnap of snap.docs) {
      const raw = docSnap.data() || {};
      if (isLegacyPreCutoverJobDoc(raw)) {
        continue;
      }
      const parsed = enrichmentJobConverter.fromFirestore(
        libraryId,
        docSnap.id,
        raw,
      );
      if (parsed.status !== 'running' || parsed.cancelRequested) {
        continue;
      }
      const hasHealthyLease =
        typeof parsed.leaseExpiresAtMs === 'number' &&
        parsed.leaseExpiresAtMs > nowMs;
      const isPendingUnleased =
        Boolean(options?.allowUnleased) &&
        !parsed.leaseOwnerId &&
        (parsed.leaseExpiresAtMs === undefined ||
          parsed.leaseExpiresAtMs === 0);
      if (hasHealthyLease || isPendingUnleased) {
        active.push(parsed);
      }
    }
    return active;
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
    const latest = await readLatestStoredJob(libraryId);
    if (!latest || latest.status !== 'running' || latest.cancelRequested) {
      return [];
    }
    const hasHealthyLease =
      typeof latest.leaseExpiresAtMs === 'number' &&
      latest.leaseExpiresAtMs > nowMs;
    const isPendingUnleased =
      Boolean(options?.allowUnleased) &&
      !latest.leaseOwnerId &&
      (latest.leaseExpiresAtMs === undefined || latest.leaseExpiresAtMs === 0);
    return hasHealthyLease || isPendingUnleased ? [latest] : [];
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
      const raw = snap.data() || {};
      if (isLegacyPreCutoverJobDoc(raw)) {
        return {cancelled: false, fenced: false};
      }
      const stored = enrichmentJobConverter.fromFirestore(
        job.libraryId,
        snap.id,
        raw,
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

      const nextLeaseExpiresAtMs = now + JOB_LEASE_TTL_MS;
      const updatedPayload = enrichmentJobConverter.toFirestoreWrite(
        job.libraryId,
        job.jobId,
        {
          ...stored,
          leaseOwnerId: workerId,
          leaseExpiresAtMs: nextLeaseExpiresAtMs,
          pendingBookIds: computeUnfinishedBookIdsForJob(job),
          completedBookIds: Array.from(job.completedBookIds),
          lockedBookIds: Array.from(job.lockedBookIds),
          overwriteBookIds: Array.from(job.overwriteBookIds),
          settledTaskKeys: Array.from(job.settledTaskKeys),
          taskCounters: job.taskCounters,
          dagStages: job.dagStages,
          backpressure: job.backpressure,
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
    const raw = docSnap.data() || {};
    if (isLegacyPreCutoverJobDoc(raw)) {
      return 'active';
    }
    const stored = enrichmentJobConverter.fromFirestore(
      job.libraryId,
      docSnap.id,
      raw,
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
  } catch (err) {
    if (err instanceof SchemaValidationError) {
      throw err;
    }
  }
  return 'active';
}

export interface ClaimedExpiredJobResult {
  claimedDoc: StoredEnrichmentJobDoc;
  unfinishedBookIds: string[];
  orderedBookIds: string[];
  completedBookIds: string[];
  overwriteBookIds: string[];
  settledTaskKeys: string[];
  taskCounters: EnrichmentTaskCounters;
  completedBooksBaseline: number;
  checkedBooksBaseline: number;
  failedBooksBaseline: number;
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
      const raw = snap.data() || {};
      if (isLegacyPreCutoverJobDoc(raw)) {
        return null;
      }
      const stored = enrichmentJobConverter.fromFirestore(
        libraryId,
        snap.id,
        raw,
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
      for (const id of stored.lockedBookIds ?? []) {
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
          locked: true,
          ...(existing?.completedKinds
            ? {completedKinds: existing.completedKinds}
            : {}),
          ...(existing?.winningProviders
            ? {winningProviders: existing.winningProviders}
            : {}),
          ...(existing?.updatedFields
            ? {updatedFields: existing.updatedFields}
            : {}),
          updatedAt: nowMs,
        };
      }

      const boundedNextStates = trimPerBookStatesForFirestore(nextStates);
      const retainedTerminals = countTerminalBookStages(boundedNextStates);
      const completedBooksBaseline = Math.max(
        0,
        stored.completedBooks - retainedTerminals.completed,
      );
      const checkedBooksBaseline = Math.max(
        0,
        (stored.checkedBooks ?? 0) - retainedTerminals.checked,
      );
      const failedBooksBaseline = Math.max(
        0,
        stored.failedBooks - retainedTerminals.failed,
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
          lockedBookIds:
            claimedStatus === 'running' ? unfinishedBookIds : undefined,
          completedBookIds: Array.from(completedSet),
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
        settledTaskKeys: [...(stored.settledTaskKeys ?? [])],
        taskCounters: {...stored.taskCounters},
        completedBooksBaseline,
        checkedBooksBaseline,
        failedBooksBaseline,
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
 * `status: 'running'`, `lockedBookIds`, `settledTaskKeys`, and `pendingBookIds`
 * intact so another Cloud Run replica or Cloud Tasks retry resumes immediately.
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
      const raw = snap.data() || {};
      if (isLegacyPreCutoverJobDoc(raw)) {
        return false;
      }
      const stored = enrichmentJobConverter.fromFirestore(
        job.libraryId,
        snap.id,
        raw,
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
          checkedBooks: Math.max(
            stored.checkedBooks ?? 0,
            counters.checkedBooks,
          ),
          failedBooks: Math.max(stored.failedBooks, counters.failedBooks),
          settledBooks: Math.max(
            stored.settledBooks ?? 0,
            counters.settledBooks,
          ),
          taskCounters: job.taskCounters,
          dagStages: job.dagStages,
          pendingBookIds: unfinished,
          lockedBookIds: unfinished,
          completedBookIds: Array.from(job.completedBookIds),
          overwriteBookIds: Array.from(job.overwriteBookIds),
          settledTaskKeys: Array.from(job.settledTaskKeys),
          commitSeq: Math.max(stored.commitSeq ?? 0, job.commitSeq),
          stageIndex: job.stageIndex,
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
