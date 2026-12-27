import type {
  EnrichmentBookStage,
  EnrichmentTaskCounters,
  ProviderBackpressureSummary,
  StoredDagStageTelemetry,
} from '../../../schemas/enrichmentJob';
import type {EnrichmentKind} from '../../../types';
import type {ProviderTelemetrySummary} from '../scheduler';

export const JOB_LEASE_TTL_MS = 45_000;
export const JOB_HEARTBEAT_INTERVAL_MS = 15_000;
export const JOB_TELEMETRY_INTERVAL_MS = 1_000;
export const SSE_TELEMETRY_DEBOUNCE_MS = 300;

export type EnrichmentJobStatus =
  'idle' | 'running' | 'cancelling' | 'completed' | 'cancelled' | 'failed';

export interface BookJobTelemetryEntry {
  bookId: string;
  stage: EnrichmentBookStage;
  locked?: boolean;
  activeKinds?: EnrichmentKind[];
  completedKinds?: EnrichmentKind[];
  winningProviders?: Record<string, string>;
  updatedFields?: string[];
  error?: string;
  updatedAt: number;
}

export interface EnrichmentJobSnapshot {
  jobId: string;
  libraryId: string;
  status: EnrichmentJobStatus;
  enrichmentTypes: EnrichmentKind[];
  totalBooks: number;
  completedBooks: number;
  checkedBooks: number;
  failedBooks: number;
  settledBooks: number;
  taskCounters: EnrichmentTaskCounters;
  dagStages: StoredDagStageTelemetry[];
  lockedBookIds: string[];
  skippedLockedBookIds?: string[];
  backpressure: ProviderBackpressureSummary[];
  overwrite: boolean;
  cancelRequested?: boolean;
  commitSeq: number;
  stageIndex: number;
  lastError?: string;
  leaseOwnerId?: string;
  leaseExpiresAtMs?: number;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  perBookStates: Record<string, BookJobTelemetryEntry>;
  providerTelemetry: ProviderTelemetrySummary;
  results: Array<Record<string, unknown>>;
}

export type EnrichmentSseEvent =
  | {type: 'job:snapshot'; payload: EnrichmentJobSnapshot}
  | {
      type: 'batch:committed';
      payload: {
        jobId: string;
        libraryId: string;
        kind: EnrichmentKind;
        stageIndex: number;
        commitSeq: number;
        previewPatches: Array<Record<string, unknown>>;
        releasedBookIds: string[];
        bookUpdates: BookJobTelemetryEntry[];
        totalBooks: number;
        completedBooks: number;
        checkedBooks: number;
        failedBooks: number;
        settledBooks: number;
        taskCounters: EnrichmentTaskCounters;
        dagStages: StoredDagStageTelemetry[];
        backpressure: ProviderBackpressureSummary[];
      };
    }
  | {
      type: 'job:telemetry';
      payload: {
        jobId: string;
        libraryId: string;
        backpressure: ProviderBackpressureSummary[];
        providerTelemetry: ProviderTelemetrySummary;
      };
    }
  | {
      type: 'job:completed';
      payload: EnrichmentJobSnapshot;
    };

export type JobLoopExitReason =
  'completed' | 'cancelled' | 'failed' | 'fenced' | 'draining' | 'time_budget';

export interface InternalJobState {
  jobId: string;
  uid: string;
  userEmail?: string;
  libraryId: string;
  enrichmentTypes: EnrichmentKind[];
  status: EnrichmentJobStatus;
  bookIds: string[];
  totalBooksBaseline: number;
  completedBooksBaseline: number;
  checkedBooksBaseline: number;
  failedBooksBaseline: number;
  completedBookIds: Set<string>;
  lockedBookIds: Set<string>;
  overwriteBookIds: Set<string>;
  settledTaskKeys: Set<string>;
  taskCounters: EnrichmentTaskCounters;
  dagStages: StoredDagStageTelemetry[];
  backpressure: ProviderBackpressureSummary[];
  overwrite: boolean;
  cancelRequested: boolean;
  fenced: boolean;
  draining?: boolean;
  stopReason?: 'draining' | 'time_budget';
  commitSeq: number;
  stageIndex: number;
  lastError?: string;
  leaseOwnerId: string;
  leaseExpiresAtMs: number;
  customGenres?: string[];
  allowAiFallback?: boolean;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  perBookStates: Map<string, BookJobTelemetryEntry>;
  accumulatedResults: Array<Record<string, unknown>>;
  abortController: AbortController;
  txChain: Promise<unknown>;
  completionPromise?: Promise<JobLoopExitReason>;
}
