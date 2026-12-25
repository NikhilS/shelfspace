import {EventEmitter} from 'events';
import type {
  CanonicalEnrichmentType,
  StoredEnrichmentJobDoc,
} from '../../../schemas/libraryApi';
import {getAdminDb} from '../firebaseAdmin';
import {LibraryService} from '../library';
import {runEnrichmentJobWaveLoop} from './jobRunner';
import {
  buildJobSnapshot,
  computeUnfinishedBookIdsForJob,
  enrichmentJobConverter,
  mergeQueuedJobsList,
  persistJobSnapshotToFirestore,
  type PersistJobResult,
  readLatestStoredJob,
  storedDocToSnapshot,
  tryClaimExpiredRemoteJob,
  tryMergeBooksIntoHealthyRemoteJob,
} from './jobStore';
import {
  type ActiveEnrichmentWave,
  type BookJobTelemetryEntry,
  type EnrichmentJobSnapshot,
  type EnrichmentSseEvent,
  type InternalJobState,
  JOB_LEASE_TTL_MS,
  type QueuedEnrichmentJobSpec,
} from './jobTypes';

export interface ActiveEnrichmentJobLeaseSummary {
  jobId: string;
  libraryId: string;
  enrichmentType: CanonicalEnrichmentType;
  completedBooks: number;
  totalBooks: number;
  pendingCount: number;
  activeWave?: ActiveEnrichmentWave;
  leaseOwnerId: string;
  leaseExpiresAtMs: number;
}

function generateWorkerId(): string {
  const randomSuffix = Math.random()
    .toString(36)
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 8);
  return `worker_${process.pid}_${randomSuffix || '0'}`;
}

export class EnrichmentJobCoordinatorService {
  readonly workerId: string;
  private readonly jobsByLibrary = new Map<string, InternalJobState>();
  private readonly emitter = new EventEmitter();

  constructor(workerId = generateWorkerId()) {
    this.workerId = workerId;
    this.emitter.setMaxListeners(200);
  }

  private emitLibraryEvent(libraryId: string, event: EnrichmentSseEvent): void {
    this.emitter.emit(`library:${libraryId}`, event);
  }

  private markJobCancelledInMemory(job: InternalJobState): void {
    job.cancelRequested = true;
    job.status = 'cancelled';
    job.pendingQueue = [];
    job.queuedJobs = [];
    job.activeWave = undefined;
    job.abortController.abort();
    job.updatedAt = Date.now();
    job.completedAt = job.updatedAt;

    for (const [bookId, entry] of job.perBookStates.entries()) {
      if (
        entry.stage === 'queued' ||
        entry.stage === 'evaluating_decisions' ||
        entry.stage === 'fetching_catalog' ||
        entry.stage === 'fetching_ai'
      ) {
        job.completedBookIds.add(bookId);
        job.perBookStates.set(bookId, {
          ...entry,
          stage: 'skipped',
          updatedAt: job.updatedAt,
        });
      }
    }
  }

  private markJobFencedInMemory(job: InternalJobState): void {
    job.fenced = true;
    job.pendingQueue = [];
    job.queuedJobs = [];
    job.abortController.abort();
    if (this.jobsByLibrary.get(job.libraryId) === job) {
      this.jobsByLibrary.delete(job.libraryId);
    }
  }

  private async persistJobState(
    job: InternalJobState,
    snapshot: EnrichmentJobSnapshot,
    options?: {incrementCommitSeq?: boolean; allowCancelOverride?: boolean},
  ): Promise<PersistJobResult> {
    const res = await persistJobSnapshotToFirestore(snapshot, {
      ownerUid: job.uid,
      ownerEmail: job.userEmail,
      knownBookIds: job.bookIds,
      pendingBookIds: computeUnfinishedBookIdsForJob(job),
      completedBookIds: Array.from(job.completedBookIds),
      overwriteBookIds: Array.from(job.overwriteBookIds),
      queuedJobs: job.queuedJobs,
      customGenres: job.customGenres,
      allowAiFallback: job.allowAiFallback,
      verifyLeaseOwnerId: this.workerId,
      incrementCommitSeq: options?.incrementCommitSeq,
      stageIndex: job.stageIndex,
      lastError: job.lastError,
      allowCancelOverride: options?.allowCancelOverride,
    });
    if (res.fenced) {
      this.markJobFencedInMemory(job);
    } else {
      job.commitSeq = res.commitSeq;
    }
    return res;
  }

  private async maybeClaimAndResumeStoredJob(
    libraryId: string,
    storedJob: StoredEnrichmentJobDoc,
  ): Promise<InternalJobState | EnrichmentJobSnapshot | null> {
    const now = Date.now();
    if (
      storedJob.status !== 'running' ||
      storedJob.cancelRequested ||
      !storedJob.id ||
      storedJob.leaseOwnerId === this.workerId ||
      typeof storedJob.leaseExpiresAtMs !== 'number' ||
      storedJob.leaseExpiresAtMs > now
    ) {
      return null;
    }

    const claimed = await tryClaimExpiredRemoteJob(
      libraryId,
      storedJob.id,
      this.workerId,
      now,
    );
    if (!claimed) {
      return null;
    }

    if (
      claimed.claimedDoc.status !== 'running' ||
      claimed.unfinishedBookIds.length === 0
    ) {
      const completedSnap = storedDocToSnapshot(claimed.claimedDoc);
      this.emitLibraryEvent(libraryId, {
        type: 'job:completed',
        payload: completedSnap,
      });
      return completedSnap;
    }

    const perBookStates = new Map<string, BookJobTelemetryEntry>();
    for (const [bookId, entry] of Object.entries(
      claimed.claimedDoc.perBookStates ?? {},
    )) {
      perBookStates.set(bookId, entry);
    }

    const resumedJob: InternalJobState = {
      jobId: claimed.claimedDoc.id || storedJob.id,
      uid: claimed.claimedDoc.ownerUid || 'system_recovery',
      userEmail: claimed.claimedDoc.ownerEmail,
      libraryId,
      enrichmentType: claimed.claimedDoc.enrichmentType,
      status: 'running',
      bookIds: claimed.orderedBookIds,
      totalBooksBaseline: claimed.claimedDoc.totalBooks,
      completedBooksBaseline: claimed.completedBooksBaseline,
      failedBooksBaseline: claimed.failedBooksBaseline,
      skippedBooksBaseline: claimed.skippedBooksBaseline,
      completedBookIds: new Set(claimed.completedBookIds),
      overwriteBookIds: new Set(claimed.overwriteBookIds),
      pendingQueue: [...claimed.unfinishedBookIds],
      queuedJobs: [...claimed.queuedJobs],
      overwrite: claimed.claimedDoc.overwrite,
      cancelRequested: false,
      fenced: false,
      commitSeq: claimed.claimedDoc.commitSeq ?? 0,
      stageIndex: claimed.claimedDoc.stageIndex ?? 0,
      lastError: claimed.claimedDoc.lastError,
      leaseOwnerId: this.workerId,
      leaseExpiresAtMs:
        claimed.claimedDoc.leaseExpiresAtMs ?? now + JOB_LEASE_TTL_MS,
      customGenres: claimed.claimedDoc.customGenres,
      allowAiFallback: claimed.claimedDoc.allowAiFallback,
      startedAt: claimed.claimedDoc.startedAt,
      updatedAt: claimed.claimedDoc.updatedAtMs,
      activeWave: claimed.claimedDoc.activeWave,
      perBookStates,
      accumulatedResults: [],
      abortController: new AbortController(),
      txChain: Promise.resolve(),
    };

    this.jobsByLibrary.set(libraryId, resumedJob);
    const snapshot = buildJobSnapshot(resumedJob);
    this.emitLibraryEvent(libraryId, {
      type: 'job:snapshot',
      payload: snapshot,
    });
    void this.runJobLoop(resumedJob);
    return resumedJob;
  }

  /**
   * Explicitly attempts to claim and resume an expired remote worker lease for `libraryId`.
   * Kept separate from read-only `getJobStatus` so viewer status polls never mutate leases.
   */
  async claimExpiredJob(
    libraryId: string,
  ): Promise<EnrichmentJobSnapshot | null> {
    const localJob = this.jobsByLibrary.get(libraryId);
    if (localJob && localJob.status === 'running' && !localJob.fenced) {
      return buildJobSnapshot(localJob);
    }
    const storedJob = await readLatestStoredJob(libraryId);
    if (!storedJob) {
      return null;
    }
    const resumed = await this.maybeClaimAndResumeStoredJob(
      libraryId,
      storedJob,
    );
    if (!resumed) {
      return storedDocToSnapshot(storedJob);
    }
    return 'abortController' in resumed ? buildJobSnapshot(resumed) : resumed;
  }

  subscribeToLibrary(
    libraryId: string,
    listener: (event: EnrichmentSseEvent) => void,
  ): () => void {
    const channel = `library:${libraryId}`;
    let lastDeliveredVersion = 0;
    let lastDeliveredCommitSeq = -1;

    const wrappedLocalListener = (event: EnrichmentSseEvent) => {
      if (event.type === 'job:snapshot' || event.type === 'job:completed') {
        lastDeliveredVersion = Math.max(
          lastDeliveredVersion,
          event.payload.updatedAt,
        );
        if (typeof event.payload.commitSeq === 'number') {
          lastDeliveredCommitSeq = Math.max(
            lastDeliveredCommitSeq,
            event.payload.commitSeq,
          );
        }
      } else if (event.type === 'batch:committed') {
        lastDeliveredCommitSeq = Math.max(
          lastDeliveredCommitSeq,
          event.payload.commitSeq,
        );
      }
      listener(event);
    };

    this.emitter.on(channel, wrappedLocalListener);

    let unsubscribeFirestore: (() => void) | null = null;
    try {
      const db = getAdminDb();
      const jobsQuery = db
        .collection('libraries')
        .doc(libraryId)
        .collection('jobs')
        .orderBy('startedAt', 'desc')
        .limit(1);

      // Keep Firestore onSnapshot active for cross-replica leases (multi-instance Cloud Run),
      // skipping duplicate delivery only when THIS worker instance owns the active job locally.
      unsubscribeFirestore = jobsQuery.onSnapshot(
        snap => {
          if (snap.empty || snap.docs.length === 0) {
            return;
          }
          const localJob = this.jobsByLibrary.get(libraryId);
          const docSnap = snap.docs[0];
          if (localJob && localJob.jobId === docSnap.id && !localJob.fenced) {
            return;
          }
          try {
            const parsed = enrichmentJobConverter.fromFirestore(
              libraryId,
              docSnap.id,
              docSnap.data() || {},
            );
            const parsedSeq = parsed.commitSeq ?? 0;
            if (
              parsed.updatedAtMs <= lastDeliveredVersion &&
              parsedSeq <= lastDeliveredCommitSeq
            ) {
              return;
            }
            lastDeliveredVersion = Math.max(
              lastDeliveredVersion,
              parsed.updatedAtMs,
            );
            lastDeliveredCommitSeq = Math.max(
              lastDeliveredCommitSeq,
              parsedSeq,
            );
            const snapshot = storedDocToSnapshot(parsed);
            if (
              snapshot.status === 'completed' ||
              snapshot.status === 'cancelled' ||
              snapshot.status === 'failed'
            ) {
              listener({type: 'job:completed', payload: snapshot});
            } else {
              listener({type: 'job:snapshot', payload: snapshot});
            }
          } catch {
            // Ignore transient snapshot parse issue on stream listener
          }
        },
        () => {
          // Quietly detach Firestore listener if unavailable in local test sandbox
        },
      );
    } catch {
      unsubscribeFirestore = null;
    }

    return () => {
      this.emitter.off(channel, wrappedLocalListener);
      unsubscribeFirestore?.();
    };
  }

  /**
   * Read-only lookup of the latest enrichment job snapshot for a library.
   * Never mutates Firestore or claims expired leases (safe for viewer polls & SSE boot).
   */
  async getJobStatus(
    libraryIdOrUid: string,
    _userEmail?: string,
    maybeLibraryId?: string,
  ): Promise<EnrichmentJobSnapshot | null> {
    const resolvedLibraryId = maybeLibraryId || libraryIdOrUid;
    const localJob = this.jobsByLibrary.get(resolvedLibraryId);
    if (localJob && localJob.status === 'running' && !localJob.fenced) {
      return buildJobSnapshot(localJob);
    }

    const storedJob = await readLatestStoredJob(resolvedLibraryId);
    if (storedJob) {
      if (
        localJob &&
        !localJob.fenced &&
        localJob.jobId === storedJob.id &&
        localJob.updatedAt >= storedJob.updatedAtMs
      ) {
        return buildJobSnapshot(localJob);
      }
      return storedDocToSnapshot(storedJob);
    }

    if (!localJob || localJob.fenced) {
      return null;
    }
    return buildJobSnapshot(localJob);
  }

  async startOrJoinJob(
    uid: string,
    userEmail: string | undefined,
    input: {
      libraryId: string;
      enrichmentType: CanonicalEnrichmentType;
      bookIds: string[];
      overwrite?: boolean;
      customGenres?: string[];
      allowAiFallback?: boolean;
    },
    options?: {skipAccessCheck?: boolean},
  ): Promise<EnrichmentJobSnapshot> {
    return this.startJob(uid, userEmail, input, options);
  }

  async startJob(
    uid: string,
    userEmail: string | undefined,
    input: {
      libraryId: string;
      enrichmentType: CanonicalEnrichmentType;
      bookIds: string[];
      overwrite?: boolean;
      customGenres?: string[];
      allowAiFallback?: boolean;
    },
    options?: {
      skipAccessCheck?: boolean;
      initialQueuedJobs?: QueuedEnrichmentJobSpec[];
    },
  ): Promise<EnrichmentJobSnapshot> {
    const {
      libraryId,
      enrichmentType,
      bookIds,
      overwrite = false,
      customGenres,
      allowAiFallback,
    } = input;

    if (!options?.skipAccessCheck) {
      await LibraryService.verifyLibraryAccess(
        uid,
        userEmail,
        libraryId,
        'editor',
      );
    }

    const cleanBookIds = Array.from(
      new Set((bookIds || []).map(id => String(id).trim()).filter(Boolean)),
    );

    let activeLocalJob = this.jobsByLibrary.get(libraryId);
    if (
      !activeLocalJob ||
      activeLocalJob.status !== 'running' ||
      activeLocalJob.fenced
    ) {
      const remoteJob = await readLatestStoredJob(libraryId);
      if (
        remoteJob &&
        remoteJob.status === 'running' &&
        !remoteJob.cancelRequested &&
        remoteJob.id
      ) {
        if (remoteJob.enrichmentType !== enrichmentType) {
          // Queue different-dimension work behind healthy remote job instead of colliding/cancelling
          const queuedRemote = await tryMergeBooksIntoHealthyRemoteJob(
            libraryId,
            remoteJob.id,
            [],
            {
              queueDifferentDimension: {
                enrichmentType,
                bookIds: cleanBookIds,
                ...(overwrite ? {overwrite: true} : {}),
                ...(customGenres ? {customGenres} : {}),
                ...(allowAiFallback !== undefined ? {allowAiFallback} : {}),
              },
            },
          );
          if (queuedRemote) {
            return storedDocToSnapshot(queuedRemote);
          }

          // Expired remote lease: claim it (and queue our new dimension after it finishes)
          const resumed = await this.maybeClaimAndResumeStoredJob(
            libraryId,
            remoteJob,
          );
          if (resumed && 'abortController' in resumed) {
            activeLocalJob = resumed;
          }
        } else {
          const mergedHealthyRemote = await tryMergeBooksIntoHealthyRemoteJob(
            libraryId,
            remoteJob.id,
            cleanBookIds,
            {overwrite, allowAiFallback},
          );
          if (mergedHealthyRemote) {
            return storedDocToSnapshot(mergedHealthyRemote);
          }

          const resumed = await this.maybeClaimAndResumeStoredJob(
            libraryId,
            remoteJob,
          );
          if (resumed) {
            if ('abortController' in resumed) {
              activeLocalJob = resumed;
            } else {
              return resumed;
            }
          }
        }
      }
    }

    if (
      activeLocalJob &&
      activeLocalJob.status === 'running' &&
      !activeLocalJob.fenced
    ) {
      if (activeLocalJob.enrichmentType === enrichmentType) {
        if (allowAiFallback !== undefined) {
          activeLocalJob.allowAiFallback = allowAiFallback;
        }
        const now = Date.now();
        activeLocalJob.leaseExpiresAtMs = now + JOB_LEASE_TTL_MS;
        const knownPending = new Set(activeLocalJob.pendingQueue);
        const knownBookIds = new Set(activeLocalJob.bookIds);
        for (const id of cleanBookIds) {
          // Scope overwrite strictly to the newly merged IDs rather than flipping job-wide overwrite
          if (overwrite) {
            activeLocalJob.overwriteBookIds.add(id);
          }
          if (
            !activeLocalJob.completedBookIds.has(id) &&
            !activeLocalJob.perBookStates.has(id)
          ) {
            if (!knownBookIds.has(id)) {
              knownBookIds.add(id);
              activeLocalJob.bookIds.push(id);
            }
            if (!knownPending.has(id)) {
              knownPending.add(id);
              activeLocalJob.pendingQueue.push(id);
            }
            activeLocalJob.perBookStates.set(id, {
              bookId: id,
              stage: 'queued',
              updatedAt: now,
            });
          }
        }
        activeLocalJob.totalBooksBaseline = Math.max(
          activeLocalJob.totalBooksBaseline,
          activeLocalJob.bookIds.length,
        );
        activeLocalJob.updatedAt = now;
        const snapshot = buildJobSnapshot(activeLocalJob);
        await this.persistJobState(activeLocalJob, snapshot);
        this.emitLibraryEvent(libraryId, {
          type: 'job:snapshot',
          payload: snapshot,
        });
        return snapshot;
      } else {
        // Queue multi-dimension job sequentially behind the active library job
        activeLocalJob.queuedJobs = mergeQueuedJobsList(
          activeLocalJob.queuedJobs,
          [
            {
              enrichmentType,
              bookIds: cleanBookIds,
              ...(overwrite ? {overwrite: true} : {}),
              ...(customGenres ? {customGenres} : {}),
              ...(allowAiFallback !== undefined ? {allowAiFallback} : {}),
            },
          ],
        );
        activeLocalJob.updatedAt = Date.now();
        const snapshot = buildJobSnapshot(activeLocalJob);
        await this.persistJobState(activeLocalJob, snapshot);
        this.emitLibraryEvent(libraryId, {
          type: 'job:snapshot',
          payload: snapshot,
        });
        return snapshot;
      }
    }

    const now = Date.now();
    const jobId = `job_${libraryId}_${now}_${Math.random().toString(36).slice(2, 7)}`;
    const perBookStates = new Map<string, BookJobTelemetryEntry>();
    for (const id of cleanBookIds) {
      perBookStates.set(id, {
        bookId: id,
        stage: 'queued',
        updatedAt: now,
      });
    }

    const newJob: InternalJobState = {
      jobId,
      uid,
      userEmail,
      libraryId,
      enrichmentType,
      status: cleanBookIds.length > 0 ? 'running' : 'completed',
      bookIds: [...cleanBookIds],
      totalBooksBaseline: cleanBookIds.length,
      completedBooksBaseline: 0,
      failedBooksBaseline: 0,
      skippedBooksBaseline: 0,
      completedBookIds: new Set<string>(),
      overwriteBookIds: new Set<string>(overwrite ? cleanBookIds : []),
      pendingQueue: [...cleanBookIds],
      queuedJobs: mergeQueuedJobsList([], options?.initialQueuedJobs),
      overwrite,
      cancelRequested: false,
      fenced: false,
      commitSeq: 0,
      stageIndex: 0,
      leaseOwnerId: this.workerId,
      leaseExpiresAtMs: now + JOB_LEASE_TTL_MS,
      customGenres,
      allowAiFallback,
      startedAt: now,
      updatedAt: now,
      completedAt: cleanBookIds.length === 0 ? now : undefined,
      perBookStates,
      accumulatedResults: [],
      abortController: new AbortController(),
      txChain: Promise.resolve(),
    };

    if (cleanBookIds.length > 0) {
      this.jobsByLibrary.set(libraryId, newJob);
    }
    const initialSnapshot = buildJobSnapshot(newJob);
    await this.persistJobState(newJob, initialSnapshot);
    this.emitLibraryEvent(libraryId, {
      type: 'job:snapshot',
      payload: initialSnapshot,
    });

    if (cleanBookIds.length > 0) {
      void this.runJobLoop(newJob);
    }

    return initialSnapshot;
  }

  async cancelJob(
    uid: string,
    userEmail: string | undefined,
    libraryIdOrInput: string | {libraryId: string; jobId?: string},
    jobIdOrOptions?: string | {skipAccessCheck?: boolean},
    maybeOptions?: {skipAccessCheck?: boolean},
  ): Promise<EnrichmentJobSnapshot | null> {
    const libraryId =
      typeof libraryIdOrInput === 'string'
        ? libraryIdOrInput
        : libraryIdOrInput.libraryId;
    const jobId =
      typeof libraryIdOrInput === 'string'
        ? typeof jobIdOrOptions === 'string'
          ? jobIdOrOptions
          : undefined
        : libraryIdOrInput.jobId;
    const options =
      typeof jobIdOrOptions === 'object' && jobIdOrOptions !== null
        ? jobIdOrOptions
        : maybeOptions;

    if (!options?.skipAccessCheck) {
      await LibraryService.verifyLibraryAccess(
        uid,
        userEmail,
        libraryId,
        'editor',
      );
    }

    const job = this.jobsByLibrary.get(libraryId);
    if (job && !job.fenced && (!jobId || job.jobId === jobId)) {
      if (job.status === 'running' || job.status === 'cancelling') {
        this.markJobCancelledInMemory(job);
        if (this.jobsByLibrary.get(libraryId) === job) {
          this.jobsByLibrary.delete(libraryId);
        }
        const snapshot = buildJobSnapshot(job);
        await persistJobSnapshotToFirestore(snapshot, {
          ownerUid: job.uid,
          ownerEmail: job.userEmail,
          completedBookIds: Array.from(job.completedBookIds),
          incrementCommitSeq: true,
          allowCancelOverride: true,
        });
        this.emitLibraryEvent(libraryId, {
          type: 'job:completed',
          payload: snapshot,
        });
        return snapshot;
      }
      return buildJobSnapshot(job);
    }

    const remoteJob = await readLatestStoredJob(libraryId);
    if (!remoteJob) {
      return null;
    }
    if (jobId && remoteJob.id && remoteJob.id !== jobId) {
      return storedDocToSnapshot(remoteJob);
    }
    if (remoteJob.status === 'running' || remoteJob.status === 'cancelling') {
      const now = Date.now();
      const targetJobId = remoteJob.id || jobId || `job_${libraryId}`;
      const cancelledSnapshot: EnrichmentJobSnapshot = {
        ...storedDocToSnapshot(remoteJob),
        jobId: targetJobId,
        status: 'cancelled',
        cancelRequested: true,
        leaseOwnerId: undefined,
        leaseExpiresAtMs: undefined,
        activeWave: undefined,
        updatedAt: now,
        completedAt: now,
      };
      await persistJobSnapshotToFirestore(cancelledSnapshot, {
        ownerUid: remoteJob.ownerUid,
        ownerEmail: remoteJob.ownerEmail,
        incrementCommitSeq: true,
        allowCancelOverride: true,
      });
      return cancelledSnapshot;
    }
    return storedDocToSnapshot(remoteJob);
  }

  getActiveJobLeases(): ActiveEnrichmentJobLeaseSummary[] {
    const summaries: ActiveEnrichmentJobLeaseSummary[] = [];
    for (const job of this.jobsByLibrary.values()) {
      if (job.fenced || job.status !== 'running') {
        continue;
      }
      const snapshot = buildJobSnapshot(job);
      summaries.push({
        jobId: job.jobId,
        libraryId: job.libraryId,
        enrichmentType: job.enrichmentType,
        completedBooks: snapshot.completedBooks,
        totalBooks: snapshot.totalBooks,
        pendingCount: job.pendingQueue.length,
        ...(job.activeWave ? {activeWave: job.activeWave} : {}),
        leaseOwnerId: job.leaseOwnerId,
        leaseExpiresAtMs: job.leaseExpiresAtMs,
      });
    }
    return summaries;
  }

  getTrackedLibraryCountForTesting(): number {
    return this.jobsByLibrary.size;
  }

  clearLocalJobsForTesting(): void {
    for (const job of this.jobsByLibrary.values()) {
      job.fenced = true;
      job.abortController.abort();
    }
    this.jobsByLibrary.clear();
  }

  private async runJobLoop(job: InternalJobState): Promise<void> {
    await runEnrichmentJobWaveLoop(job, {
      workerId: this.workerId,
      isCurrentActiveJob: candidate =>
        this.jobsByLibrary.get(candidate.libraryId) === candidate,
      emitLibraryEvent: (libraryId, event) =>
        this.emitLibraryEvent(libraryId, event),
      markJobFencedInMemory: candidate => this.markJobFencedInMemory(candidate),
      markJobCancelledInMemory: candidate =>
        this.markJobCancelledInMemory(candidate),
      persistJobState: (candidate, snapshot, options) =>
        this.persistJobState(candidate, snapshot, options),
      onJobTerminal: (finishedJob, nextQueued) => {
        if (this.jobsByLibrary.get(finishedJob.libraryId) === finishedJob) {
          this.jobsByLibrary.delete(finishedJob.libraryId);
        }
        if (nextQueued.length > 0 && finishedJob.status !== 'cancelled') {
          const [nextSpec, ...rest] = nextQueued;
          void this.startJob(
            finishedJob.uid,
            finishedJob.userEmail,
            {
              libraryId: finishedJob.libraryId,
              enrichmentType: nextSpec.enrichmentType,
              bookIds: nextSpec.bookIds,
              overwrite: nextSpec.overwrite ?? false,
              customGenres: nextSpec.customGenres,
              allowAiFallback:
                nextSpec.allowAiFallback ?? finishedJob.allowAiFallback,
            },
            {
              skipAccessCheck: true,
              initialQueuedJobs: rest,
            },
          ).catch(err => {
            console.error(
              `[EnrichmentJobCoordinator] Failed to drain queued ${nextSpec.enrichmentType} job for ${finishedJob.libraryId}:`,
              err,
            );
          });
        }
      },
    });
  }
}

export const enrichmentJobCoordinator = new EnrichmentJobCoordinatorService();
