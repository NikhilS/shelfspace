import {EventEmitter} from 'node:events';
import type {StoredEnrichmentJobDoc} from '../../../schemas/enrichmentJob';
import type {EnrichmentKind} from '../../../types';
import {getAdminDb} from '../firebaseAdmin';
import {verifyLibraryAccess} from '../library';
import {compileEnrichmentDag} from '../metadata';
import {globalProviderGovernor} from '../scheduler';
import {
  type CloudTasksConfig,
  type CloudTasksDispatcher,
  defaultCloudTasksDispatcher,
  getCloudTasksConfig,
} from './cloudTasksDispatcher';
import {runEnrichmentDagJobLoop} from './jobRunner';
import {
  buildJobSnapshot,
  type ClaimedExpiredJobResult,
  computeUnfinishedBookIdsForJob,
  enrichmentJobConverter,
  isLegacyPreCutoverJobDoc,
  persistJobSnapshotToFirestore,
  type PersistJobResult,
  readLatestStoredJob,
  readRecentRunningStoredJobs,
  releaseJobLeaseForHandoff,
  serializeJobTx,
  storedDocToSnapshot,
  tryClaimExpiredRemoteJob,
} from './jobStore';
import {
  type BookJobTelemetryEntry,
  type EnrichmentJobSnapshot,
  type EnrichmentSseEvent,
  type InternalJobState,
  JOB_LEASE_TTL_MS,
  type JobLoopExitReason,
} from './jobTypes';

export interface ActiveEnrichmentJobLeaseSummary {
  jobId: string;
  libraryId: string;
  enrichmentTypes: EnrichmentKind[];
  completedBooks: number;
  totalBooks: number;
  lockedCount: number;
  stageIndex: number;
  leaseOwnerId: string;
  leaseExpiresAtMs: number;
}

export interface StartMultiKindEnrichmentInput {
  libraryId: string;
  enrichmentTypes: readonly EnrichmentKind[];
  bookIds: readonly string[];
  overwrite?: boolean;
  customGenres?: string[];
  allowAiFallback?: boolean;
}

export interface RunEnrichmentAndWaitResult {
  status: 'success';
  jobId: string;
  enrichmentTypes: EnrichmentKind[];
  processedCount: number;
  checkedCount: number;
  failedCount: number;
  skippedLockedBookIds: string[];
  results: Array<Record<string, unknown>>;
  snapshot: EnrichmentJobSnapshot;
}

export interface WorkerTaskExecutionResult {
  outcome:
    | 'completed'
    | 'cancelled'
    | 'failed'
    | 'fenced'
    | 'draining'
    | 'continued'
    | 'noop_terminal'
    | 'already_leased';
  jobId: string;
  libraryId: string;
  continuationCount?: number;
}

function generateWorkerId(): string {
  const randomSuffix = Math.random()
    .toString(36)
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 8);
  return `worker_${process.pid}_${randomSuffix || '0'}`;
}

export class EnrichmentJobCoordinatorService {
  private readonly activeJobsByLibrary = new Map<
    string,
    Map<string, InternalJobState>
  >();
  private readonly latestJobByLibrary = new Map<string, InternalJobState>();
  private readonly emitter = new EventEmitter();
  private taskDispatcher: CloudTasksDispatcher = defaultCloudTasksDispatcher;

  constructor(readonly workerId = generateWorkerId()) {
    this.emitter.setMaxListeners(200);
  }

  setTaskDispatcherForTesting(dispatcher?: CloudTasksDispatcher): void {
    this.taskDispatcher = dispatcher ?? defaultCloudTasksDispatcher;
  }

  private getActiveCloudTasksConfig(): CloudTasksConfig | null {
    return getCloudTasksConfig(process.env);
  }

  private emitLibraryEvent(libraryId: string, event: EnrichmentSseEvent): void {
    this.emitter.emit(`library:${libraryId}`, event);
  }

  private registerActiveJob(job: InternalJobState): void {
    let bucket = this.activeJobsByLibrary.get(job.libraryId);
    if (!bucket) {
      bucket = new Map<string, InternalJobState>();
      this.activeJobsByLibrary.set(job.libraryId, bucket);
    }
    bucket.set(job.jobId, job);
    this.latestJobByLibrary.set(job.libraryId, job);
  }

  private unregisterActiveJob(job: InternalJobState): void {
    const bucket = this.activeJobsByLibrary.get(job.libraryId);
    if (bucket) {
      if (bucket.get(job.jobId) === job) {
        bucket.delete(job.jobId);
      }
      if (bucket.size === 0) {
        this.activeJobsByLibrary.delete(job.libraryId);
      }
    }
  }

  private isJobActiveLocally(job: InternalJobState): boolean {
    return this.activeJobsByLibrary.get(job.libraryId)?.get(job.jobId) === job;
  }

  private getPrimaryActiveLocalJob(
    libraryId: string,
  ): InternalJobState | undefined {
    const bucket = this.activeJobsByLibrary.get(libraryId);
    if (!bucket || bucket.size === 0) {
      return undefined;
    }
    let newest: InternalJobState | undefined;
    for (const candidate of bucket.values()) {
      if (candidate.status === 'running' && !candidate.fenced) {
        if (!newest || candidate.startedAt >= newest.startedAt) {
          newest = candidate;
        }
      }
    }
    return newest;
  }

  getLockedBookIdsForLibrary(libraryId: string): ReadonlySet<string> {
    const locked = new Set<string>();
    const bucket = this.activeJobsByLibrary.get(libraryId);
    if (!bucket) {
      return locked;
    }
    for (const job of bucket.values()) {
      if (job.status === 'running' && !job.fenced && !job.cancelRequested) {
        for (const bookId of job.lockedBookIds) {
          locked.add(bookId);
        }
      }
    }
    return locked;
  }

  private async collectAllLockedBookIds(
    libraryId: string,
    allowUnleased: boolean,
  ): Promise<{
    lockedIds: Set<string>;
    activeRemoteJob?: StoredEnrichmentJobDoc;
  }> {
    const lockedIds = new Set<string>(
      this.getLockedBookIdsForLibrary(libraryId),
    );
    const localIds = new Set<string>(
      Array.from(this.activeJobsByLibrary.get(libraryId)?.keys() ?? []),
    );

    const remoteRunning = await readRecentRunningStoredJobs(libraryId, {
      allowUnleased,
    });
    let activeRemoteJob: StoredEnrichmentJobDoc | undefined;
    for (const doc of remoteRunning) {
      if (doc.id && localIds.has(doc.id)) {
        continue;
      }
      if (!activeRemoteJob) {
        activeRemoteJob = doc;
      }
      const remoteLocks =
        doc.lockedBookIds && doc.lockedBookIds.length > 0
          ? doc.lockedBookIds
          : (doc.pendingBookIds ?? []);
      for (const id of remoteLocks) {
        lockedIds.add(id);
      }
    }

    return {lockedIds, activeRemoteJob};
  }

  private markJobCancelledInMemory(job: InternalJobState): void {
    job.cancelRequested = true;
    job.status = 'cancelled';
    job.lockedBookIds.clear();
    job.backpressure = [];
    job.abortController.abort();
    job.updatedAt = Date.now();
    job.completedAt = job.updatedAt;

    for (const [bookId, entry] of job.perBookStates.entries()) {
      if (entry.stage === 'queued' || entry.stage === 'running') {
        job.completedBookIds.add(bookId);
        job.perBookStates.set(bookId, {
          ...entry,
          stage: 'unchanged',
          locked: false,
          activeKinds: undefined,
          updatedAt: job.updatedAt,
        });
      } else if (entry.locked) {
        job.perBookStates.set(bookId, {
          ...entry,
          locked: false,
          activeKinds: undefined,
        });
      }
    }
  }

  private markJobFencedInMemory(job: InternalJobState): void {
    job.fenced = true;
    job.lockedBookIds.clear();
    job.backpressure = [];
    job.abortController.abort();
    this.unregisterActiveJob(job);
    if (this.latestJobByLibrary.get(job.libraryId) === job) {
      this.latestJobByLibrary.delete(job.libraryId);
    }
  }

  private async persistJobState(
    job: InternalJobState,
    snapshot: EnrichmentJobSnapshot,
    options?: {
      incrementCommitSeq?: boolean;
      allowCancelOverride?: boolean;
      unleased?: boolean;
    },
  ): Promise<PersistJobResult> {
    const res = await persistJobSnapshotToFirestore(snapshot, {
      ownerUid: job.uid,
      ownerEmail: job.userEmail,
      pendingBookIds: computeUnfinishedBookIdsForJob(job),
      completedBookIds: Array.from(job.completedBookIds),
      lockedBookIds: Array.from(job.lockedBookIds),
      overwriteBookIds: Array.from(job.overwriteBookIds),
      settledTaskKeys: Array.from(job.settledTaskKeys),
      customGenres: job.customGenres,
      allowAiFallback: job.allowAiFallback,
      verifyLeaseOwnerId: options?.unleased ? undefined : this.workerId,
      incrementCommitSeq: options?.incrementCommitSeq,
      stageIndex: job.stageIndex,
      lastError: job.lastError,
      allowCancelOverride: options?.allowCancelOverride,
      unleased: options?.unleased,
    });
    if (res.fenced) {
      this.markJobFencedInMemory(job);
    } else {
      job.commitSeq = res.commitSeq;
    }
    return res;
  }

  private hydrateClaimedJobState(
    libraryId: string,
    fallbackJobId: string,
    fallbackOwnerUid: string,
    claimed: ClaimedExpiredJobResult,
    nowMs: number,
  ): InternalJobState {
    const perBookStates = new Map<string, BookJobTelemetryEntry>();
    for (const [bookId, entry] of Object.entries(
      claimed.claimedDoc.perBookStates ?? {},
    )) {
      perBookStates.set(bookId, entry);
    }

    return {
      jobId: claimed.claimedDoc.id || fallbackJobId,
      uid: claimed.claimedDoc.ownerUid || fallbackOwnerUid,
      userEmail: claimed.claimedDoc.ownerEmail,
      libraryId,
      enrichmentTypes: [...claimed.claimedDoc.enrichmentTypes],
      status: 'running',
      bookIds: claimed.orderedBookIds,
      totalBooksBaseline: claimed.claimedDoc.totalBooks,
      completedBooksBaseline: claimed.completedBooksBaseline,
      checkedBooksBaseline: claimed.checkedBooksBaseline,
      failedBooksBaseline: claimed.failedBooksBaseline,
      completedBookIds: new Set(claimed.completedBookIds),
      lockedBookIds: new Set(claimed.unfinishedBookIds),
      overwriteBookIds: new Set(claimed.overwriteBookIds),
      settledTaskKeys: new Set(claimed.settledTaskKeys),
      taskCounters: {...claimed.taskCounters},
      dagStages: claimed.claimedDoc.dagStages.map(s => ({
        ...s,
        kinds: [...s.kinds],
      })),
      backpressure: [],
      overwrite: claimed.claimedDoc.overwrite,
      cancelRequested: false,
      fenced: false,
      commitSeq: claimed.claimedDoc.commitSeq ?? 0,
      stageIndex: claimed.claimedDoc.stageIndex ?? 0,
      lastError: claimed.claimedDoc.lastError,
      leaseOwnerId: this.workerId,
      leaseExpiresAtMs:
        claimed.claimedDoc.leaseExpiresAtMs ?? nowMs + JOB_LEASE_TTL_MS,
      customGenres: claimed.claimedDoc.customGenres,
      allowAiFallback: claimed.claimedDoc.allowAiFallback,
      startedAt: claimed.claimedDoc.startedAt,
      updatedAt: claimed.claimedDoc.updatedAtMs,
      perBookStates,
      accumulatedResults: [],
      abortController: new AbortController(),
      txChain: Promise.resolve(),
    };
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

    const resumedJob = this.hydrateClaimedJobState(
      libraryId,
      storedJob.id,
      'system_recovery',
      claimed,
      now,
    );

    this.registerActiveJob(resumedJob);
    const snapshot = buildJobSnapshot(resumedJob);
    this.emitLibraryEvent(libraryId, {
      type: 'job:snapshot',
      payload: snapshot,
    });
    resumedJob.completionPromise = this.launchJobLoop(resumedJob);
    return resumedJob;
  }

  async claimExpiredJob(
    libraryId: string,
  ): Promise<EnrichmentJobSnapshot | null> {
    const localJob = this.getPrimaryActiveLocalJob(libraryId);
    if (localJob) {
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
        lastDeliveredCommitSeq = Math.max(
          lastDeliveredCommitSeq,
          event.payload.commitSeq,
        );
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

      unsubscribeFirestore = jobsQuery.onSnapshot(
        snap => {
          if (snap.empty || snap.docs.length === 0) {
            return;
          }
          const docSnap = snap.docs[0];
          const localActive = this.activeJobsByLibrary
            .get(libraryId)
            ?.get(docSnap.id);
          if (localActive && !localActive.fenced) {
            return;
          }
          try {
            const raw = docSnap.data() || {};
            if (isLegacyPreCutoverJobDoc(raw)) {
              return;
            }
            const parsed = enrichmentJobConverter.fromFirestore(
              libraryId,
              docSnap.id,
              raw,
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
          // Quietly detach Firestore listener if unavailable in test sandbox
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

  async getJobStatus(libraryId: string): Promise<EnrichmentJobSnapshot | null> {
    const activeLocal = this.getPrimaryActiveLocalJob(libraryId);
    if (activeLocal) {
      const mergedLocks = Array.from(
        this.getLockedBookIdsForLibrary(libraryId),
      );
      const snap = buildJobSnapshot(activeLocal);
      snap.lockedBookIds = mergedLocks;
      return snap;
    }

    const storedJob = await readLatestStoredJob(libraryId);
    const latestLocal = this.latestJobByLibrary.get(libraryId);
    if (storedJob) {
      if (
        latestLocal &&
        !latestLocal.fenced &&
        latestLocal.jobId === storedJob.id &&
        latestLocal.updatedAt >= storedJob.updatedAtMs
      ) {
        return buildJobSnapshot(latestLocal);
      }
      return storedDocToSnapshot(storedJob);
    }

    if (!latestLocal || latestLocal.fenced) {
      return null;
    }
    return buildJobSnapshot(latestLocal);
  }

  private async prepareAndLaunchJob(
    uid: string,
    userEmail: string | undefined,
    input: StartMultiKindEnrichmentInput,
    options?: {
      skipAccessCheck?: boolean;
      forceInProcess?: boolean;
    },
  ): Promise<{
    job: InternalJobState | null;
    snapshot: EnrichmentJobSnapshot;
    skippedLockedBookIds: string[];
  }> {
    const {
      libraryId,
      enrichmentTypes,
      bookIds,
      overwrite = false,
      customGenres,
      allowAiFallback,
    } = input;

    if (!options?.skipAccessCheck) {
      await verifyLibraryAccess(uid, userEmail, libraryId, 'editor');
    }

    const cleanKinds = Array.from(new Set(enrichmentTypes));
    const cleanBookIds = Array.from(
      new Set((bookIds || []).map(id => String(id).trim()).filter(Boolean)),
    );

    const cloudTasksConfig = options?.forceInProcess
      ? null
      : this.getActiveCloudTasksConfig();

    // Opportunistically claim any expired crashed worker lease in in-process mode
    // before evaluating locks so dead worker locks self-heal immediately.
    if (!cloudTasksConfig && !this.getPrimaryActiveLocalJob(libraryId)) {
      const latestStored = await readLatestStoredJob(libraryId);
      if (
        latestStored &&
        latestStored.status === 'running' &&
        !latestStored.cancelRequested &&
        typeof latestStored.leaseExpiresAtMs === 'number' &&
        latestStored.leaseExpiresAtMs > 0 &&
        latestStored.leaseExpiresAtMs <= Date.now()
      ) {
        await this.maybeClaimAndResumeStoredJob(libraryId, latestStored);
      }
    }

    const {lockedIds, activeRemoteJob} = await this.collectAllLockedBookIds(
      libraryId,
      Boolean(cloudTasksConfig),
    );

    const unlockedBookIds: string[] = [];
    const skippedLockedBookIds: string[] = [];
    for (const id of cleanBookIds) {
      if (lockedIds.has(id)) {
        skippedLockedBookIds.push(id);
      } else {
        unlockedBookIds.push(id);
      }
    }

    if (unlockedBookIds.length === 0 && skippedLockedBookIds.length > 0) {
      const activeLocal = this.getPrimaryActiveLocalJob(libraryId);
      const baseSnapshot = activeLocal
        ? buildJobSnapshot(activeLocal)
        : activeRemoteJob
          ? storedDocToSnapshot(activeRemoteJob)
          : {
              jobId: `locked_${libraryId}_${Date.now()}`,
              libraryId,
              status: 'running' as const,
              enrichmentTypes: cleanKinds,
              totalBooks: 0,
              completedBooks: 0,
              checkedBooks: 0,
              failedBooks: 0,
              settledBooks: 0,
              taskCounters: {
                totalTasks: 0,
                settledTasks: 0,
                enrichedTasks: 0,
                notApplicableTasks: 0,
                unresolvedTasks: 0,
                failedTasks: 0,
              },
              dagStages: [],
              lockedBookIds: Array.from(lockedIds),
              backpressure: [],
              overwrite,
              commitSeq: 0,
              stageIndex: 0,
              startedAt: Date.now(),
              updatedAt: Date.now(),
              perBookStates: {},
              providerTelemetry: globalProviderGovernor.getTelemetrySummary(),
              results: [],
            };

      return {
        job: null,
        snapshot: {
          ...baseSnapshot,
          skippedLockedBookIds,
        },
        skippedLockedBookIds,
      };
    }

    const now = Date.now();
    const jobId = `job_${libraryId}_${now}_${Math.random().toString(36).slice(2, 7)}`;
    const compiledInitialStages = compileEnrichmentDag(cleanKinds);
    const initialDagStages = compiledInitialStages.map(stage => ({
      stageIndex: stage.stageIndex,
      kinds: [...stage.kinds],
      status:
        unlockedBookIds.length === 0
          ? ('completed' as const)
          : ('pending' as const),
      totalTasks: 0,
      settledTasks: 0,
      enrichedTasks: 0,
    }));

    const perBookStates = new Map<string, BookJobTelemetryEntry>();
    for (const id of unlockedBookIds) {
      perBookStates.set(id, {
        bookId: id,
        stage: 'queued',
        locked: true,
        updatedAt: now,
      });
    }

    const newJob: InternalJobState = {
      jobId,
      uid,
      userEmail,
      libraryId,
      enrichmentTypes: cleanKinds,
      status: unlockedBookIds.length > 0 ? 'running' : 'completed',
      bookIds: [...unlockedBookIds],
      totalBooksBaseline: unlockedBookIds.length,
      completedBooksBaseline: 0,
      checkedBooksBaseline: 0,
      failedBooksBaseline: 0,
      completedBookIds: new Set<string>(),
      lockedBookIds: new Set<string>(unlockedBookIds),
      overwriteBookIds: new Set<string>(overwrite ? unlockedBookIds : []),
      settledTaskKeys: new Set<string>(),
      taskCounters: {
        totalTasks: 0,
        settledTasks: 0,
        enrichedTasks: 0,
        notApplicableTasks: 0,
        unresolvedTasks: 0,
        failedTasks: 0,
      },
      dagStages: initialDagStages,
      backpressure: [],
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
      completedAt: unlockedBookIds.length === 0 ? now : undefined,
      perBookStates,
      accumulatedResults: [],
      abortController: new AbortController(),
      txChain: Promise.resolve(),
    };

    if (unlockedBookIds.length > 0 && cloudTasksConfig) {
      newJob.leaseOwnerId = '';
      newJob.leaseExpiresAtMs = 0;
      const initialSnapshot = buildJobSnapshot(newJob);
      delete initialSnapshot.leaseOwnerId;
      delete initialSnapshot.leaseExpiresAtMs;
      await this.persistJobState(newJob, initialSnapshot, {unleased: true});
      await this.taskDispatcher.dispatchEnrichmentTask(
        {libraryId, jobId, continuationCount: 0},
        cloudTasksConfig,
      );
      const returnSnap: EnrichmentJobSnapshot = {
        ...initialSnapshot,
        ...(skippedLockedBookIds.length > 0 ? {skippedLockedBookIds} : {}),
      };
      this.emitLibraryEvent(libraryId, {
        type: 'job:snapshot',
        payload: returnSnap,
      });
      return {
        job: null,
        snapshot: returnSnap,
        skippedLockedBookIds,
      };
    }

    if (unlockedBookIds.length > 0) {
      this.registerActiveJob(newJob);
    } else {
      this.latestJobByLibrary.set(libraryId, newJob);
    }

    const initialSnapshot = buildJobSnapshot(newJob);
    await this.persistJobState(newJob, initialSnapshot);
    const returnSnap: EnrichmentJobSnapshot = {
      ...initialSnapshot,
      ...(skippedLockedBookIds.length > 0 ? {skippedLockedBookIds} : {}),
    };
    this.emitLibraryEvent(libraryId, {
      type: 'job:snapshot',
      payload: returnSnap,
    });

    if (unlockedBookIds.length > 0) {
      newJob.completionPromise = this.launchJobLoop(newJob);
    }

    return {
      job: newJob,
      snapshot: returnSnap,
      skippedLockedBookIds,
    };
  }

  async startJob(
    uid: string,
    userEmail: string | undefined,
    input: StartMultiKindEnrichmentInput,
    options?: {skipAccessCheck?: boolean},
  ): Promise<EnrichmentJobSnapshot> {
    const {snapshot} = await this.prepareAndLaunchJob(
      uid,
      userEmail,
      input,
      options,
    );
    return snapshot;
  }

  /**
   * Executes a multi-kind DAG enrichment synchronously through the exact same
   * per-book lock registry, `/jobs` ledger, and SSE broadcaster as `startJob`,
   * resolving once the launched job reaches a terminal state.
   */
  async runAndWait(
    uid: string,
    userEmail: string | undefined,
    input: StartMultiKindEnrichmentInput,
    options?: {skipAccessCheck?: boolean},
  ): Promise<RunEnrichmentAndWaitResult> {
    const {job, snapshot, skippedLockedBookIds} =
      await this.prepareAndLaunchJob(uid, userEmail, input, {
        ...options,
        forceInProcess: true,
      });

    if (!job) {
      return {
        status: 'success',
        jobId: snapshot.jobId,
        enrichmentTypes: [...input.enrichmentTypes],
        processedCount: 0,
        checkedCount: 0,
        failedCount: 0,
        skippedLockedBookIds,
        results: [],
        snapshot,
      };
    }

    if (job.completionPromise) {
      await job.completionPromise;
    }

    const finalSnapshot = buildJobSnapshot(job);
    return {
      status: 'success',
      jobId: job.jobId,
      enrichmentTypes: [...job.enrichmentTypes],
      processedCount: finalSnapshot.completedBooks,
      checkedCount: finalSnapshot.checkedBooks,
      failedCount: finalSnapshot.failedBooks,
      skippedLockedBookIds,
      results: [...job.accumulatedResults],
      snapshot: {
        ...finalSnapshot,
        ...(skippedLockedBookIds.length > 0 ? {skippedLockedBookIds} : {}),
      },
    };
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
      await verifyLibraryAccess(uid, userEmail, libraryId, 'editor');
    }

    const bucket = this.activeJobsByLibrary.get(libraryId);
    const matchingLocalJobs: InternalJobState[] = [];
    if (bucket) {
      for (const candidate of bucket.values()) {
        if (!candidate.fenced && (!jobId || candidate.jobId === jobId)) {
          matchingLocalJobs.push(candidate);
        }
      }
    }

    if (matchingLocalJobs.length > 0) {
      let lastSnapshot: EnrichmentJobSnapshot | null = null;
      for (const job of matchingLocalJobs) {
        if (job.status === 'running' || job.status === 'cancelling') {
          this.markJobCancelledInMemory(job);
          this.unregisterActiveJob(job);
          const snapshot = buildJobSnapshot(job);
          await persistJobSnapshotToFirestore(snapshot, {
            ownerUid: job.uid,
            ownerEmail: job.userEmail,
            completedBookIds: Array.from(job.completedBookIds),
            lockedBookIds: [],
            settledTaskKeys: Array.from(job.settledTaskKeys),
            incrementCommitSeq: true,
            allowCancelOverride: true,
          });
          this.emitLibraryEvent(libraryId, {
            type: 'job:completed',
            payload: snapshot,
          });
          lastSnapshot = snapshot;
        } else {
          lastSnapshot = buildJobSnapshot(job);
        }
      }
      return lastSnapshot;
    }

    const remoteJob = await readLatestStoredJob(libraryId);
    if (!remoteJob) {
      const latestLocal = this.latestJobByLibrary.get(libraryId);
      return latestLocal && !latestLocal.fenced
        ? buildJobSnapshot(latestLocal)
        : null;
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
        lockedBookIds: [],
        backpressure: [],
        leaseOwnerId: undefined,
        leaseExpiresAtMs: undefined,
        updatedAt: now,
        completedAt: now,
      };
      await persistJobSnapshotToFirestore(cancelledSnapshot, {
        ownerUid: remoteJob.ownerUid,
        ownerEmail: remoteJob.ownerEmail,
        lockedBookIds: [],
        incrementCommitSeq: true,
        allowCancelOverride: true,
      });
      this.emitLibraryEvent(libraryId, {
        type: 'job:completed',
        payload: cancelledSnapshot,
      });
      return cancelledSnapshot;
    }
    return storedDocToSnapshot(remoteJob);
  }

  getActiveJobLeases(): ActiveEnrichmentJobLeaseSummary[] {
    const summaries: ActiveEnrichmentJobLeaseSummary[] = [];
    for (const bucket of this.activeJobsByLibrary.values()) {
      for (const job of bucket.values()) {
        if (job.fenced || job.status !== 'running') {
          continue;
        }
        const snapshot = buildJobSnapshot(job);
        summaries.push({
          jobId: job.jobId,
          libraryId: job.libraryId,
          enrichmentTypes: [...job.enrichmentTypes],
          completedBooks: snapshot.completedBooks,
          totalBooks: snapshot.totalBooks,
          lockedCount: job.lockedBookIds.size,
          stageIndex: job.stageIndex,
          leaseOwnerId: job.leaseOwnerId,
          leaseExpiresAtMs: job.leaseExpiresAtMs,
        });
      }
    }
    return summaries;
  }

  getTrackedLibraryCountForTesting(): number {
    return this.activeJobsByLibrary.size;
  }

  clearLocalJobsForTesting(): void {
    for (const bucket of this.activeJobsByLibrary.values()) {
      for (const job of bucket.values()) {
        job.fenced = true;
        job.lockedBookIds.clear();
        job.abortController.abort();
      }
    }
    this.activeJobsByLibrary.clear();
    this.latestJobByLibrary.clear();
  }

  async releaseActiveLeasesForShutdown(): Promise<{
    releasedJobIds: string[];
  }> {
    const activeJobs: InternalJobState[] = [];
    for (const bucket of this.activeJobsByLibrary.values()) {
      for (const job of bucket.values()) {
        if (!job.fenced && job.status === 'running') {
          activeJobs.push(job);
        }
      }
    }

    for (const job of activeJobs) {
      job.draining = true;
      job.stopReason = 'draining';
      job.abortController.abort();
      this.unregisterActiveJob(job);
    }

    const releasedJobIds: string[] = [];
    await Promise.allSettled(
      activeJobs.map(async job => {
        const released = await serializeJobTx(job, () =>
          releaseJobLeaseForHandoff(job, this.workerId),
        );
        if (released) {
          releasedJobIds.push(job.jobId);
        }
      }),
    );

    return {releasedJobIds};
  }

  async executeDispatchedWorkerTask(params: {
    libraryId: string;
    jobId: string;
    continuationCount?: number;
    maxRunMs?: number;
    isDraining?: () => boolean;
  }): Promise<WorkerTaskExecutionResult> {
    const {libraryId, jobId, continuationCount = 0, isDraining} = params;
    if (isDraining?.()) {
      return {outcome: 'draining', jobId, libraryId};
    }

    const db = getAdminDb();
    const jobRef = db
      .collection('libraries')
      .doc(libraryId)
      .collection('jobs')
      .doc(jobId);
    const snap = await jobRef.get();
    if (!snap.exists) {
      return {outcome: 'noop_terminal', jobId, libraryId};
    }
    const raw = snap.data() || {};
    if (isLegacyPreCutoverJobDoc(raw)) {
      return {outcome: 'noop_terminal', jobId, libraryId};
    }
    const stored = enrichmentJobConverter.fromFirestore(
      libraryId,
      snap.id,
      raw,
    );
    if (stored.status !== 'running' || stored.cancelRequested) {
      return {outcome: 'noop_terminal', jobId, libraryId};
    }

    const now = Date.now();
    if (
      stored.leaseOwnerId &&
      stored.leaseOwnerId !== this.workerId &&
      typeof stored.leaseExpiresAtMs === 'number' &&
      stored.leaseExpiresAtMs > now
    ) {
      return {outcome: 'already_leased', jobId, libraryId};
    }

    const claimed = await tryClaimExpiredRemoteJob(
      libraryId,
      jobId,
      this.workerId,
      now,
    );
    if (!claimed) {
      return {outcome: 'already_leased', jobId, libraryId};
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
      return {outcome: 'completed', jobId, libraryId};
    }

    const workerJob = this.hydrateClaimedJobState(
      libraryId,
      jobId,
      'system_worker',
      claimed,
      now,
    );

    this.registerActiveJob(workerJob);
    const cloudTasksConfig = this.getActiveCloudTasksConfig();
    const effectiveMaxRunMs =
      params.maxRunMs ?? cloudTasksConfig?.maxRunMs ?? 20 * 60 * 1000;

    const exitReason = await this.launchJobLoop(workerJob, {
      maxRunMs: effectiveMaxRunMs,
    });

    if (exitReason === 'draining' || workerJob.draining || isDraining?.()) {
      this.unregisterActiveJob(workerJob);
      await serializeJobTx(workerJob, () =>
        releaseJobLeaseForHandoff(workerJob, this.workerId),
      );
      return {outcome: 'draining', jobId, libraryId};
    }

    if (exitReason === 'time_budget') {
      this.unregisterActiveJob(workerJob);
      await serializeJobTx(workerJob, () =>
        releaseJobLeaseForHandoff(workerJob, this.workerId),
      );
      const nextContinuation = continuationCount + 1;
      if (cloudTasksConfig) {
        await this.taskDispatcher.dispatchEnrichmentTask(
          {libraryId, jobId, continuationCount: nextContinuation},
          cloudTasksConfig,
        );
      }
      return {
        outcome: 'continued',
        jobId,
        libraryId,
        continuationCount: nextContinuation,
      };
    }

    return {outcome: exitReason, jobId, libraryId};
  }

  private async launchJobLoop(
    job: InternalJobState,
    options?: {maxRunMs?: number},
  ): Promise<JobLoopExitReason> {
    return runEnrichmentDagJobLoop(job, {
      workerId: this.workerId,
      maxRunMs: options?.maxRunMs,
      isJobActiveLocally: candidate => this.isJobActiveLocally(candidate),
      emitLibraryEvent: (libraryId, event) =>
        this.emitLibraryEvent(libraryId, event),
      markJobFencedInMemory: candidate => this.markJobFencedInMemory(candidate),
      markJobCancelledInMemory: candidate =>
        this.markJobCancelledInMemory(candidate),
      persistJobState: (candidate, snapshot, persistOptions) =>
        this.persistJobState(candidate, snapshot, persistOptions),
      onJobTerminal: finishedJob => {
        this.unregisterActiveJob(finishedJob);
      },
    });
  }
}

export const enrichmentJobCoordinator = new EnrichmentJobCoordinatorService();
